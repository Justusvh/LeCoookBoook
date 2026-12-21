const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");
const {randomBytes} = require("node:crypto");
const {gzipSync, gunzipSync} = require("node:zlib");

const source = ["Code.gs","Members.gs"].map(file=>readFileSync(join(__dirname,"../apps-script",file),"utf8")).join("\n");
const frontend = "https://justusvh.github.io/LeCoookBoook/";
const scriptURL = "https://script.google.com/macros/s/mock_id/exec";
const code = "c".repeat(43), token = "t".repeat(43), revision = "r".repeat(43);

function routes(t, role = "writer") {
  const user = {sub:"verified-subject",email:"cook@gmail.com",role};
  const identity = {sub:user.sub,email:user.email,authoritative:true};
  const drive = {
    list:t.mock.fn(()=>({recipes:[]})),
    create:t.mock.fn((_actor, recipe)=>recipe),
    update:t.mock.fn((_actor, _id, recipe)=>recipe),
    rate:t.mock.fn((_actor, id, rating)=>({id,rating})),
    remove:t.mock.fn((_actor, id)=>({publishedChanged:id === "published"})),
    getSettings:t.mock.fn(()=>({categories:["Soup"]})),
    settings:t.mock.fn((_actor, draft)=>draft),
    image:t.mock.fn(()=>({mimeType:"image/jpeg",base64:"bytes"})),
    background:t.mock.fn(()=>({mimeType:"image/jpeg",base64:"bytes"})),
    publish:t.mock.fn((_actor, id)=>({id})),
    exportCatalog:t.mock.fn(()=>({assets:[],recipes:[],settings:{categories:["Soup"]}})),
    exportPhoto:t.mock.fn(()=>({mimeType:"image/jpeg",base64:"bytes"}))
  };
  const cached = {};
  const cache = {
    get:key=>cached[key] ?? null,
    getAll:keys=>Object.fromEntries(keys.filter(key=>cached[key]).map(key=>[key,cached[key]])),
    putAll:entries=>Object.assign(cached,entries)
  };
  const blob = contents => {
    const bytes = Buffer.from(contents);
    return {getBytes:()=>bytes,getDataAsString:()=>bytes.toString("utf8")};
  };
  let version = 0;
  const properties = {
    COOKBOOK_DRIVE_FOLDER_ID:"public-folder",
    COOKBOOK_FRONTEND_URL:frontend, COOKBOOK_SCRIPT_URL:scriptURL,
    COOKBOOK_GOOGLE_CLIENT_ID:"cookbook.apps.googleusercontent.com", COOKBOOK_GOOGLE_CLIENT_SECRET:"fake-secret-for-test",
    COOKBOOK_AUTH_KEY:"s".repeat(43), COOKBOOK_DRAFTS_FOLDER_ID:"private-drafts"
  };
  const fake = {
    PropertiesService:{getScriptProperties:()=>({
      getProperty:name=>properties[name] ?? null,
      getProperties:()=>({...properties}),
      setProperty:(name,value)=>properties[name]=value
    })},
    CacheService:{getScriptCache:()=>cache},
    Utilities:{
      newBlob:blob,getUuid:()=>String(++version),
      gzip:value=>blob(gzipSync(value.getBytes())),
      ungzip:value=>blob(gunzipSync(value.getBytes())),
      base64Encode:bytes=>Buffer.from(bytes).toString("base64"),
      base64Decode:value=>Buffer.from(value,"base64")
    },
    ContentService:{MimeType:{JSON:"json"},createTextOutput(text){ return {text,setMimeType(){return this;}}; }},
    HtmlService:{createHtmlOutput(html){ return {html,setTitle(){return this;},addMetaTag(){return this;}}; }},
    cookbookAuthOpaqueValue:/^[A-Za-z0-9_-]{43}$/,
    cookbookAuthError_:(status, reason, message)=>Object.assign(new Error(message), {status,reason}),
    cookbookAuthEqual_:(first, second)=>first === second,
    cookbookAuthStart_:t.mock.fn((challenge,config) => { assert.equal(config.redirectUri,scriptURL); return `https://accounts.google.com/test?challenge=${challenge}`; }),
    cookbookAuthCallback_:t.mock.fn(params => params.error ? {error:"denied"} : {code}),
    cookbookAuthExchange_:t.mock.fn((handoff,verifier,config) => {
      assert.equal(handoff,code);
      assert.equal(verifier,"verifier");
      assert.ok(config.authKey);
      return {actor:user,token,expiresAt:Date.now()+1000};
    }),
    cookbookAuthSessionIdentity_:t.mock.fn(value => {
      if (value !== token) throw Object.assign(new Error("Sign in again."),{status:401,reason:"sessionExpired"});
      return identity;
    }),
    cookbookAuthActor_:t.mock.fn(value => {
      assert.equal(value,identity);
      return user;
    }),
    cookbookAuthWithLock_:operation=>operation(),
    cookbookIsAdmin_:()=>role === "admin",
    cookbookAuthLogout_:t.mock.fn(),
    AppsScriptDrive:drive
  };
  const {doGet,doPost} = runInNewContext(`${source}\n({doGet,doPost})`, fake);
  return {fake,user,drive,cached,get:(parameter,parameters)=>doGet({parameter,parameters}).html,
    post:(request,type="text/plain;charset=UTF-8")=>JSON.parse(doPost({postData:{type,contents:JSON.stringify(request)}}).text),
    raw:(postData, parameter)=>JSON.parse(doPost({postData,parameter}).text)};
}

test("Apps Script uses the configured top-level return for Google callback", t => {
  const {get,post,fake} = routes(t);
  assert.deepEqual(post({action:"probe"}),{ok:true,data:{ready:true}});
  assert.deepEqual(post({action:"start",challenge:"browser"}),{ok:true,data:{url:"https://accounts.google.com/test?challenge=browser"}});
  const result = get({state:"google-state",code:"google-code",returnTo:"https://foreign.example"});
  assert.match(result,/target="_top"/);
  assert.ok(result.includes(`${frontend}#auth=${code}`));
  assert.doesNotMatch(result,/foreign\.example/);
  assert.ok(get({state:"s",error:"access_denied"}).includes(`${frontend}#auth_error=denied`));
  assert.ok(get({state:"s",code:"google-code"},{state:["one","two"]}).includes(`${frontend}#auth_error=invalid_state`));
  assert.equal(fake.cookbookAuthCallback_.mock.callCount(),2);
  assert.equal(post({action:"exchange",code,verifier:"verifier"}).data.token,token);
});

test("contributor routes authenticate before Drive, ignore supplied identity and require admins to publish legacy drafts", t => {
  const {post,raw,fake,drive,user} = routes(t);
  assert.equal(post({action:"list"}).status,401);
  assert.equal(drive.list.mock.callCount(),0);
  assert.equal(post({action:"probe"},"application/json").status,400);
  assert.equal(raw({type:"text/plain",contents:'{"action":"probe"}',length:24*1024*1024+1}).status,413);
  const recipe = {id:"recipe",title:"Test",pending:true};
  assert.deepEqual(post({action:"create",token,recipe,role:"admin",sub:"forged"}).data,recipe);
  assert.equal(drive.create.mock.calls[0].arguments[0],user);
  assert.equal(post({action:"publish",token,id:"recipe",revision,role:"admin"}).status,403);
  assert.equal(drive.publish.mock.callCount(),0);
  assert.deepEqual(post({action:"list",token}),{ok:true,data:{recipes:[]}});
  assert.deepEqual(post({action:"logout",token}),{ok:true});
  assert.equal(fake.cookbookAuthLogout_.mock.calls[0].arguments[0],token);
});

test("anonymous readers get the sanitized Drive catalog and request only linked public photos", t => {
  const {post,fake,drive,cached} = routes(t);
  const recipe = {id:"recipe",title:"Test",image_paths:["photo.jpg","missing.jpg","https://example.test/one.jpg","http://example.test/two.jpg"]};
  const asset = {recipeId:recipe.id,name:"photo.jpg",key:revision,mimeType:"image/jpeg"};
  drive.exportCatalog.mock.mockImplementation(()=>({assets:[asset],recipes:[recipe],settings:{categories:["Soup"]}}));
  const catalog = post({action:"publicCatalog"});
  assert.deepEqual(catalog,{
    ok:true,data:{assets:[asset],recipes:[{...recipe,image_paths:["photo.jpg","https://example.test/one.jpg"]}],settings:{categories:["Soup"]}}
  });
  assert.deepEqual(post({action:"publicCatalog"}),catalog);
  assert.equal(drive.exportCatalog.mock.callCount(),1);
  const firstChunk = Object.keys(cached).find(key=>key.endsWith(":0"));
  assert.ok(firstChunk);
  delete cached[firstChunk];
  assert.deepEqual(post({action:"publicCatalog"}),catalog);
  assert.equal(drive.exportCatalog.mock.callCount(),2);
  assert.deepEqual(post({action:"publicImage",recipeId:"recipe",name:"photo.jpg",key:revision}).data,
    {mimeType:"image/jpeg",base64:"bytes"});
  const [config, ...args] = drive.exportPhoto.mock.calls[0].arguments;
  assert.equal(config.driveFolderId,"public-folder");
  assert.equal(config.draftsFolderId,"private-drafts");
  assert.deepEqual(args,["recipe","photo.jpg",revision]);
  assert.equal(fake.cookbookAuthSessionIdentity_.mock.callCount(),0);
  assert.equal(post({action:"exportCatalog",token}).reason,"invalidAction");
});

test("a signed-in reader can check their role but cannot access private Drive or the contributor list", t => {
  const {post,drive,user} = routes(t,"reader");
  assert.equal(post({action:"session"}).status,401);
  assert.deepEqual(post({action:"session",token}).data,{actor:user});
  for (const action of ["list","create","update","rate","remove","image","background","getSettings","settings","publish","contributors"]) {
    const result = post({action,token,role:"admin",sub:"forged"});
    assert.equal(result.reason,"contributorRequired",action);
  }
  assert.equal(post({action:"inviteContributor",token,email:"friend@gmail.com",role:"admin"}).reason,"contributorRequired");
  assert.equal(post({action:"removeContributor",token,id:revision}).reason,"cookbookAdminRequired");
  assert.equal(post({action:"acceptInvite",invitation:revision}).status,401);
  assert.equal(post({action:"acceptInvite",token,invitation:"missing"}).reason,"inviteUnavailable");
  assert.ok(Object.values(drive).every(method=>method.mock.callCount()===0));
});

test("a larger public catalog can be read from multiple cache entries", t => {
  const {post,drive,cached} = routes(t);
  const recipe = {id:"recipe",title:"Test",image_paths:[],
    steps:[{action:randomBytes(160 * 1024).toString("base64")}]};
  drive.exportCatalog.mock.mockImplementation(()=>({assets:[],recipes:[recipe],settings:{categories:["Soup"]}}));
  assert.deepEqual(post({action:"publicCatalog"}).data.recipes,[recipe]);
  assert.ok(Object.keys(cached).some(key=>key.endsWith(":1")));
  assert.deepEqual(post({action:"publicCatalog"}).data.recipes,[recipe]);
  assert.equal(drive.exportCatalog.mock.callCount(),1);
});

test("public catalog reads see each successful public write while private writes keep the current cache", t => {
  const {post,drive} = routes(t,"admin");
  const refresh = () => post({action:"publicCatalog"});
  refresh();
  assert.equal(post({action:"publish",token,id:"recipe"}).status,409);
  assert.equal(drive.publish.mock.callCount(),0);
  refresh();
  assert.equal(drive.exportCatalog.mock.callCount(),1);
  assert.deepEqual(post({action:"publish",token,id:"recipe",revision}).data,{id:"recipe"});
  assert.equal(drive.publish.mock.calls[0].arguments[3],revision);
  refresh();
  assert.equal(drive.exportCatalog.mock.callCount(),2);
  post({action:"update",token,id:"recipe",recipe:{id:"recipe",pending:true}});
  post({action:"remove",token,id:"draft"});
  refresh();
  assert.equal(drive.exportCatalog.mock.callCount(),2);
  const recipe = {id:"new",title:"Latest recipe",image_paths:[]};
  drive.exportCatalog.mock.mockImplementation(()=>({assets:[],recipes:[recipe],settings:{categories:["Soup"]}}));
  assert.deepEqual(post({action:"create",token,recipe}),{ok:true,data:recipe});
  assert.deepEqual(refresh().data.recipes,[recipe]);
  for (const [index, mutation] of [
    {action:"update",id:recipe.id,recipe},
    {action:"rate",id:recipe.id,rating:5},
    {action:"settings",draft:{categories:["Dinner"]}},
    {action:"remove",id:"published"}
  ].entries()) {
    assert.equal(post({token,...mutation}).ok,true);
    refresh();
    assert.equal(drive.exportCatalog.mock.callCount(),4+index,mutation.action);
  }
});

test("a contributor's published save also invalidates the anonymous catalog", t => {
  const {post,drive} = routes(t,"writer");
  post({action:"publicCatalog"});
  assert.equal(post({action:"create",token,recipe:{id:"new",title:"New recipe",image_paths:[]}}).ok,true);
  post({action:"publicCatalog"});
  assert.equal(drive.exportCatalog.mock.callCount(),2);
});

test("a recipe save still reports its saved data if the public catalog generation cannot be updated", t => {
  const {fake,post} = routes(t);
  const properties = fake.PropertiesService.getScriptProperties();
  fake.PropertiesService.getScriptProperties = () => ({
    ...properties,
    setProperty(){ throw new Error("Properties service unavailable"); }
  });
  const recipe = {id:"saved",title:"New recipe",image_paths:[]};
  const response = post({action:"create",token,recipe});
  assert.equal(response.status,503);
  assert.equal(response.reason,"catalogRefreshFailed");
  assert.match(response.message,/Your change was saved/);
  assert.deepEqual(response.savedRecipe,recipe);
});
