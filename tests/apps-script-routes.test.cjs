const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");
const {createHash, randomBytes} = require("node:crypto");
const {gzipSync, gunzipSync} = require("node:zlib");

const source = ["Code.gs","Members.gs"].map(file=>readFileSync(join(__dirname,"../apps-script",file),"utf8")).join("\n");
const frontend = "https://justusvh.github.io/LeCoookBoook/";
const state = "s".repeat(43), token = "t".repeat(43), revision = "r".repeat(43);
const catalogRevisionProperty = "COOKBOOK_PUBLIC_REVISION";
const sessionMilliseconds = 7 * 24 * 60 * 60 * 1000;

function recipeWrite(implementation) {
  return (...args) => {
    const afterWrite = args.find(arg => typeof arg === "function");
    const result = implementation(...args);
    afterWrite(result);
    return result;
  };
}

function routes(t, role = "writer") {
  const user = {sub:"verified-subject",email:"cook@gmail.com",role};
  const identity = {sub:user.sub,email:user.email,authoritative:true};
  const snapshots = new Map();
  const drive = {
    list:t.mock.fn(()=>({recipes:[]})),
    sessionDetails:t.mock.fn(actor=>({
      preferences:{preferences:null},
      overlay:actor.role === "reader" ? null : {recipes:[{id:"soup",canModify:true}],drafts:[]}
    })),
    create:t.mock.fn(recipeWrite((_actor, recipe)=>recipe)),
    update:t.mock.fn(recipeWrite((_actor, _id, recipe)=>recipe)),
    confirmSave:t.mock.fn(()=>null),
    rate:t.mock.fn(recipeWrite((_actor, id, rating)=>({id,title:"Latest recipe",rating,ratingCount:1,myRating:rating,image_paths:[]}))),
    remove:t.mock.fn(recipeWrite((_actor, id)=>({publishedChanged:id === "published"}))),
    getSettings:t.mock.fn(()=>({categories:["Soup"]})),
    settings:t.mock.fn((_actor, draft)=>draft),
    getPreferences:t.mock.fn(()=>({preferences:null})),
    savePreferences:t.mock.fn((_actor, preferences)=>({preferences})),
    recordVisitor:t.mock.fn(()=>({recorded:true})),
    visitorStats:t.mock.fn(()=>({uniqueVisitors:7})),
    image:t.mock.fn(()=>({mimeType:"image/jpeg",base64:"bytes"})),
    background:t.mock.fn(()=>({mimeType:"image/jpeg",base64:"bytes"})),
    publish:t.mock.fn(recipeWrite((_actor, id)=>({id,title:"Approved recipe",image_paths:[]}))),
    exportCatalog:t.mock.fn(()=>({assets:[],recipes:[],settings:{categories:["Soup"]}})),
    readPublicSnapshot:t.mock.fn((_config,slot)=>{
      assert.match(slot,/^[ab]$/);
      return structuredClone(snapshots.get(slot) ?? null);
    }),
    writePublicSnapshot:t.mock.fn((_config,slot,snapshot)=>{
      assert.match(slot,/^[ab]$/);
      assert.ok(snapshot.revision.startsWith(slot+":"));
      snapshots.set(slot,structuredClone(snapshot));
    }),
    withPublicSnapshotWrite:t.mock.fn((_config,operation)=>operation()),
    exportPhoto:t.mock.fn(()=>({mimeType:"image/jpeg",base64:"bytes"}))
  };
  const cached = {};
  const cache = {
    get:key=>cached[key] ?? null,
    getAll:keys=>Object.fromEntries(keys.filter(key=>cached[key]).map(key=>[key,cached[key]])),
    putAll:entries=>Object.assign(cached,entries),
    remove:key=>delete cached[key]
  };
  const blob = contents => {
    const bytes = Buffer.from(contents);
    return {getBytes:()=>bytes,getDataAsString:()=>bytes.toString("utf8")};
  };
  let version = 0;
  let now = Date.now();
  const properties = {
    COOKBOOK_DRIVE_FOLDER_ID:"public-folder",
    COOKBOOK_FRONTEND_URL:frontend,
    COOKBOOK_GOOGLE_CLIENT_ID:"cookbook.apps.googleusercontent.com", COOKBOOK_GOOGLE_CLIENT_SECRET:"fake-secret-for-test",
    COOKBOOK_AUTH_KEY:"s".repeat(43), COOKBOOK_DRAFTS_FOLDER_ID:"private-drafts"
  };
  const fake = {
    PropertiesService:{getScriptProperties:()=>({
      getProperty:name=>properties[name] ?? null,
      getProperties:()=>({...properties}),
      setProperty:(name,value)=>properties[name]=value,
      deleteProperty:name=>delete properties[name]
    })},
    CacheService:{getScriptCache:()=>cache},
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
    Date:class extends Date { static now() { return now; } },
    Utilities:{
      newBlob:blob,getUuid:()=>String(++version),
      Charset:{UTF_8:"utf8"}, DigestAlgorithm:{SHA_256:"sha256"},
      computeDigest:(algorithm,value,encoding)=>createHash(algorithm).update(value,encoding).digest(),
      base64EncodeWebSafe:bytes=>Buffer.from(bytes).toString("base64url"),
      gzip:value=>blob(gzipSync(value.getBytes())),
      ungzip:value=>blob(gunzipSync(value.getBytes())),
      base64Encode:bytes=>Buffer.from(bytes).toString("base64"),
      base64Decode:value=>Buffer.from(value,"base64")
    },
    ContentService:{MimeType:{JSON:"json"},createTextOutput(text){ return {text,setMimeType(){return this;}}; }},
    HtmlService:{createHtmlOutput(html){ return {html,setTitle(){return this;},addMetaTag(){return this;}}; }},
    cookbookAuthOpaqueValue:/^[A-Za-z0-9_-]{43}$/,
    cookbookAuthSessionMilliseconds:sessionMilliseconds,
    cookbookSessionPrefix:"cookbook-session:v1:",
    cookbookSessionRecord_:value=>{
      const session = JSON.parse(value);
      return session.expiresAt > now ? session : null;
    },
    cookbookAuthChallenge_:()=>revision,
    cookbookAuthError_:(status, reason, message)=>Object.assign(new Error(message), {status,reason}),
    cookbookAuthEqual_:(first, second)=>first === second,
    cookbookAuthStart_:t.mock.fn((challenge,config) => {
      assert.equal(config.frontendURL,frontend);
      return `https://accounts.google.com/test?challenge=${challenge}`;
    }),
    cookbookAuthExchange_:t.mock.fn((attempt,code,verifier,config) => {
      assert.equal(config.frontendURL,frontend);
      if (attempt !== state) throw Object.assign(new Error("Start sign-in again from the cookbook."),{status:400,reason:"invalidSignIn"});
      assert.equal(code,"google-code");
      assert.equal(verifier,"verifier");
      assert.ok(config.authKey);
      return {actor:user,token,expiresAt:Date.now()+1000};
    }),
    cookbookAuthSession_:t.mock.fn(value => {
      if (value !== token) throw Object.assign(new Error("Sign in again."),{status:401,reason:"sessionExpired"});
      return {identity};
    }),
    cookbookRestoreSession_:t.mock.fn(value => {
      if (value !== token) throw Object.assign(new Error("Sign in again."),{status:401,reason:"sessionExpired"});
      return {actor:user};
    }),
    cookbookAuthActor_:t.mock.fn(value => {
      assert.equal(value,identity);
      return user;
    }),
    cookbookAuthWithLock_:operation=>operation(),
    cookbookIsAdmin_:value=>role === "admin" && value.sub === identity.sub,
    cookbookAuthLogout_:t.mock.fn(),
    AppsScriptDrive:drive
  };
  const {doGet,doPost,refreshPublishedCatalog} = runInNewContext(`${source}\n({doGet,doPost,refreshPublishedCatalog})`, fake);
  return {fake,user,drive,cached,properties,snapshots,refreshPublishedCatalog,
    evict:()=>{for(const key of Object.keys(cached)) delete cached[key];},
    tick:milliseconds=>{now+=milliseconds;},get:parameter=>doGet({parameter}).html,
    post:(request,type="text/plain;charset=UTF-8")=>JSON.parse(doPost({postData:{type,contents:JSON.stringify(request)}}).text),
    raw:(postData, parameter)=>JSON.parse(doPost({postData,parameter}).text)};
}

test("Apps Script processes Google sign-in through POST and serves a cookbook link for GET", t => {
  const {get,post,fake} = routes(t);
  assert.deepEqual(post({action:"probe"}),{ok:true,data:{ready:true}});
  assert.deepEqual(post({action:"start",challenge:"browser"}),{ok:true,data:{url:"https://accounts.google.com/test?challenge=browser"}});
  const result = get();
  assert.ok(result.includes(`href="${frontend}"`));
  assert.equal(get({state,code:"google-code"}),result);
  assert.equal(fake.cookbookAuthExchange_.mock.callCount(),0);
  assert.deepEqual(post({action:"exchange"}),{
    ok:false,status:400,reason:"invalidSignIn",message:"Start sign-in again from the cookbook."
  });
  assert.equal(post({action:"exchange",state,code:"google-code",verifier:"verifier"}).data.token,token);
});

test("Apps Script requires the exact HTTPS cookbook directory URL", t => {
  const {post,properties} = routes(t);
  for (const invalid of [frontend.slice(0,-1), `${frontend}?query=1`, `${frontend}#/`, `${frontend}../`, frontend.replace("https:","http:")]) {
    properties.COOKBOOK_FRONTEND_URL = invalid;
    assert.equal(post({action:"probe"}).reason,"setupRequired");
  }
  properties.COOKBOOK_FRONTEND_URL = "https://cookbook.example.org/";
  assert.deepEqual(post({action:"probe"}),{ok:true,data:{ready:true}});
});

test("the Drive cutover pause keeps public reads available and blocks old write requests", t => {
  const {post,properties,drive,refreshPublishedCatalog} = routes(t,"admin");
  refreshPublishedCatalog();
  properties.COOKBOOK_CUTOVER_READ_ONLY = "true";
  assert.deepEqual(post({action:"probe"}).data,{ready:true,writesPaused:true});
  assert.equal(post({action:"publicCatalog"}).ok,true);
  for (const action of ["recordVisitor", "savePreferences", "addContributor", "removeContributor", "create", "update",
    "confirmSave", "rate", "remove", "settings", "publish"]) {
    assert.equal(post({action,token}).reason,"cookbookReadOnly",action);
  }
  assert.equal(drive.confirmSave.mock.callCount(),0);
  delete properties.COOKBOOK_CUTOVER_READ_ONLY;
  assert.deepEqual(post({action:"probe"}).data,{ready:true});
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
  assert.deepEqual(post({action:"list",token,authoritative:false}),{ok:true,data:{recipes:[]}});
  assert.deepEqual({...drive.list.mock.calls[0].arguments[0]},{...user,authoritative:true});
  for (const action of ["contributors","addContributor","removeContributor"]) {
    const request = {action,id:revision,role:"admin",sub:"forged"};
    assert.equal(post(request).status,401,action);
    const reason = action === "contributors" ? "contributorRosterAdminRequired" : "cookbookAdminRequired";
    assert.equal(post({...request,token}).reason,reason,action);
  }
  assert.deepEqual(post({action:"logout",token}),{ok:true});
  assert.equal(fake.cookbookAuthLogout_.mock.calls[0].arguments[0],token);
});

test("recipe writes and their authenticated confirmation carry the browser save ID", t => {
  const {post,drive,user,refreshPublishedCatalog} = routes(t);
  const recipe = {id:"recipe",title:"Soup",image_paths:[]};
  const saveId = "93a89ee8-44ed-4db4-b000-640574d0d480";
  const confirmation = {action:"confirmSave",id:recipe.id,saveId};
  assert.equal(post(confirmation).status,401);
  const reader = routes(t,"reader");
  assert.equal(reader.post({...confirmation,token}).status,403);
  assert.equal(reader.drive.confirmSave.mock.callCount(),0);
  assert.deepEqual(post({...confirmation,token}),{ok:true,data:null});
  assert.equal(drive.list.mock.callCount(),0);
  const [actor,id,receivedSaveId,config,afterWrite] = drive.confirmSave.mock.calls[0].arguments;
  assert.deepEqual({...actor},{...user,authoritative:true});
  assert.equal(id,recipe.id);
  assert.equal(receivedSaveId,saveId);
  assert.equal(config.driveFolderId,"public-folder");
  assert.equal(typeof afterWrite,"function");
  refreshPublishedCatalog();
  assert.ok(post({action:"create",token,recipe,saveId}).ok);
  assert.equal(drive.create.mock.calls[0].arguments.at(-1),saveId);
  assert.ok(post({action:"update",token,id:recipe.id,recipe,saveId}).ok);
  assert.equal(drive.update.mock.calls[0].arguments.at(-1),saveId);
});

test("anonymous readers get the sanitized Drive catalog and request only linked public photos", t => {
  const {post,fake,drive,cached,refreshPublishedCatalog} = routes(t);
  const recipe = {id:"recipe",title:"Test",image_paths:["photo.jpg","missing.jpg","https://example.test/one.jpg","http://example.test/two.jpg"]};
  const asset = {recipeId:recipe.id,name:"photo.jpg",key:revision,mimeType:"image/jpeg"};
  drive.exportCatalog.mock.mockImplementation(()=>({assets:[asset],recipes:[recipe],settings:{categories:["Soup"]}}));
  refreshPublishedCatalog();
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
  assert.equal(drive.exportCatalog.mock.callCount(),1);
  assert.deepEqual(post({action:"publicImage",recipeId:"recipe",name:"photo.jpg",key:revision}).data,
    {mimeType:"image/jpeg",base64:"bytes"});
  const [config, ...args] = drive.exportPhoto.mock.calls[0].arguments;
  assert.equal(config.driveFolderId,"public-folder");
  assert.equal(config.draftsFolderId,"private-drafts");
  assert.deepEqual(args,["recipe","photo.jpg",revision]);
  assert.equal(fake.cookbookAuthSession_.mock.callCount(),0);
  assert.equal(fake.cookbookRestoreSession_.mock.callCount(),0);
  assert.equal(post({action:"exportCatalog",token}).reason,"invalidAction");
});

test("a signed-in reader can check their role but cannot access private Drive or the contributor list", t => {
  const {post,drive,user,fake} = routes(t,"reader");
  assert.equal(post({action:"session"}).status,401);
  assert.deepEqual(post({action:"session",token}).data,{actor:user});
  assert.equal(fake.cookbookRestoreSession_.mock.calls[1].arguments[0],token);
  for (const action of ["list","create","update","rate","remove","image","background","getSettings","settings","publish"]) {
    const result = post({action,token,role:"admin",sub:"forged"});
    assert.equal(result.reason,"contributorRequired",action);
  }
  for (const action of ["contributors","addContributor","removeContributor"]) {
    const reason = action === "contributors" ? "contributorRosterAdminRequired" : "cookbookAdminRequired";
    assert.equal(post({action,token,role:"admin",sub:"forged"}).reason,reason,action);
  }
  assert.ok(Object.values(drive).every(method=>method.mock.callCount()===0));
});

test("an admin can add and remove a signed-in reader and see full email addresses in Settings", t => {
  const {post,user,properties} = routes(t,"admin");
  const email = "friend@gmail.com";
  const signedInAt = Date.now() - 1000;
  properties["cookbook-session:v1:reader"] = JSON.stringify({
    identity:{sub:"reader-subject",email,authoritative:true},
    expiresAt:signedInAt + sessionMilliseconds
  });
  const id = revision;
  assert.deepEqual(post({action:"contributors",token}),{ok:true,data:{
    contributors:[{email:user.email,role:"admin"}],
    signedInReaders:[{id,email,signedInAt}]
  }});
  assert.deepEqual(post({action:"addContributor",token,id}),{ok:true,data:{added:true}});
  const {contributors,signedInReaders} = post({action:"contributors",token}).data;
  assert.equal(contributors.find(contributor=>contributor.id===id).email,email);
  assert.deepEqual(signedInReaders,[]);
  assert.deepEqual(post({action:"removeContributor",token,id}),{ok:true,data:{removed:true}});
  assert.deepEqual(post({action:"contributors",token}).data.signedInReaders,[{id,email,signedInAt}]);
});

test("preference routes use the signed-in reader's identity and preserve the warm public catalog", t => {
  const {post, raw, user, drive, refreshPublishedCatalog} = routes(t,"reader");
  refreshPublishedCatalog();
  const catalog = post({action:"publicCatalog"});
  const initialPreferences = {defaultUnitSystem:"metric"};
  const preferences = {theme:"dark"};
  assert.equal(post({action:"getPreferences"}).status,401);
  assert.equal(post({action:"savePreferences",preferences}).status,401);
  assert.equal(raw({type:"text/plain",contents:'{"action":"savePreferences"}',length:65537}).status,413);
  assert.deepEqual(post({action:"getPreferences",token,sub:"other-account"}),{ok:true,data:{preferences:null}});
  assert.deepEqual(post({action:"savePreferences",token,sub:"other-account",preferences,initialPreferences}),
    {ok:true,data:{preferences}});
  assert.equal(drive.getPreferences.mock.calls[0].arguments[0],user);
  const [actor, patch, initial] = drive.savePreferences.mock.calls[0].arguments;
  assert.equal(actor,user);
  assert.deepEqual(JSON.parse(JSON.stringify(patch)),preferences);
  assert.deepEqual(JSON.parse(JSON.stringify(initial)),initialPreferences);
  assert.equal(drive.savePreferences.mock.callCount(),1);
  assert.deepEqual(post({action:"publicCatalog"}),catalog);
  assert.equal(drive.exportCatalog.mock.callCount(),1);
});

test("session bootstrap resolves account preferences and contributor access in one verified request", t => {
  const {post, drive} = routes(t);
  const restored = post({action:"session", token, bootstrap:true, actor:{role:"admin"}});
  assert.equal(restored.data.actor.role, "writer");
  assert.deepEqual(restored.data.preferences, {preferences:null});
  assert.deepEqual(restored.data.overlay, {recipes:[{id:"soup",canModify:true}],drafts:[],catalogRevision:"initial"});
  assert.equal(drive.sessionDetails.mock.calls[0].arguments[0].sub, "verified-subject");
  assert.equal(drive.sessionDetails.mock.calls[0].arguments[0].authoritative, true);
  assert.equal(drive.list.mock.callCount(), 0);

  assert.equal(post({action:"session", token:"invalid", bootstrap:true}).status, 401);
  assert.equal(drive.sessionDetails.mock.callCount(), 1);
  drive.sessionDetails.mock.mockImplementation(() => { throw new Error("Drive unavailable"); });
  const withoutDrive = post({action:"session", token, bootstrap:true}).data;
  assert.equal(withoutDrive.actor.role, "writer");
  assert.equal(withoutDrive.preferences, null);
  assert.equal(withoutDrive.overlay, null);

  const reader = routes(t, "reader");
  assert.equal(reader.post({action:"session", token, bootstrap:true}).data.overlay, null);
});

test("visitor submissions are anonymous and totals use the verified session", t => {
  const {post, user, drive, fake, refreshPublishedCatalog} = routes(t,"admin");
  const visitorId = "93a89ee8-44ed-4db4-b000-640574d0d480";
  refreshPublishedCatalog();
  const catalog = post({action:"publicCatalog"});
  assert.deepEqual(post({action:"recordVisitor",visitorId}),{ok:true,data:{recorded:true}});
  assert.equal(drive.recordVisitor.mock.calls[0].arguments[0],visitorId);
  assert.equal(fake.cookbookAuthSession_.mock.callCount(),0);
  assert.deepEqual(post({action:"publicCatalog"}),catalog);
  assert.equal(drive.exportCatalog.mock.callCount(),1);

  assert.equal(post({action:"visitorStats",role:"admin"}).status,401);
  assert.equal(drive.visitorStats.mock.callCount(),0);
  assert.deepEqual(post({action:"visitorStats",token,sub:"forged"}),{ok:true,data:{uniqueVisitors:7}});
  assert.equal(drive.visitorStats.mock.calls[0].arguments[0],user);
});

test("a larger public catalog can be read from multiple cache entries", t => {
  const {post,drive,cached,refreshPublishedCatalog} = routes(t);
  const recipe = {id:"recipe",title:"Test",image_paths:[],
    steps:[{action:randomBytes(160 * 1024).toString("base64")}]};
  drive.exportCatalog.mock.mockImplementation(()=>({assets:[],recipes:[recipe],settings:{categories:["Soup"]}}));
  refreshPublishedCatalog();
  assert.deepEqual(post({action:"publicCatalog"}).data.recipes,[recipe]);
  assert.ok(Object.keys(cached).some(key=>key.endsWith(":1")));
  assert.deepEqual(post({action:"publicCatalog"}).data.recipes,[recipe]);
  assert.equal(drive.exportCatalog.mock.callCount(),1);
});

test("the public snapshot version tracks recipe saves even after a long idle period", t => {
  const {post,drive,tick,evict,refreshPublishedCatalog} = routes(t);
  const refresh = (snapshotVersion = null) => {
    const response = post({action:"publicCatalog", snapshotVersion});
    assert.equal(response.ok,true);
    return response.data;
  };
  const recipe = {id:"new",title:"New recipe",image_paths:[]};
  refreshPublishedCatalog();
  const initial = refresh();
  assert.match(initial.snapshotVersion,/^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(initial.recipes,[]);
  assert.deepEqual(refresh(initial.snapshotVersion),{unchanged:true,snapshotVersion:initial.snapshotVersion,
    catalogRevision:initial.catalogRevision});
  assert.equal(drive.exportCatalog.mock.callCount(),1);

  tick(7*24*60*60*1000);
  assert.ok(post({action:"create",token,recipe}).ok);
  const saved = refresh(initial.snapshotVersion);
  assert.notEqual(saved.catalogRevision,initial.catalogRevision);
  assert.notEqual(saved.snapshotVersion,initial.snapshotVersion);
  assert.deepEqual(saved.recipes,[{...recipe,canModify:false}]);
  tick(7*24*60*60*1000);
  evict();
  assert.deepEqual(refresh(saved.snapshotVersion),{unchanged:true,snapshotVersion:saved.snapshotVersion,
    catalogRevision:saved.catalogRevision});
  assert.equal(drive.exportCatalog.mock.callCount(),1);
});

test("direct Drive changes appear only when the owner republishes the catalog", t => {
  const {post, drive, tick, evict, refreshPublishedCatalog} = routes(t);
  const recipe = {id:"recipe",title:"Original",image_paths:[],canModify:false};
  drive.exportCatalog.mock.mockImplementation(()=>({assets:[],recipes:[recipe],settings:{}}));
  refreshPublishedCatalog();
  assert.equal(drive.exportCatalog.mock.callCount(),1);
  evict();
  const first = post({action:"publicCatalog",snapshotVersion:null}).data;
  assert.deepEqual(first.recipes,[recipe]);
  const edited = {...recipe,title:"Edited in Drive"};
  drive.exportCatalog.mock.mockImplementation(()=>({assets:[],recipes:[edited],settings:{}}));
  tick(30*24*60*60*1000);
  evict();
  assert.deepEqual(post({action:"publicCatalog",snapshotVersion:null}).data,first);
  assert.equal(drive.exportCatalog.mock.callCount(),1);
  assert.equal(post({action:"refreshPublishedCatalog",token}).reason,"invalidAction");

  refreshPublishedCatalog();
  assert.equal(drive.exportCatalog.mock.callCount(),2);
  assert.deepEqual(post({action:"publicCatalog",snapshotVersion:first.snapshotVersion}).data.recipes,[edited]);
});

test("a manual rebuild cannot replace a newer acknowledged recipe save", t => {
  const {post,drive,evict,refreshPublishedCatalog} = routes(t);
  const initial = {id:"initial",title:"Initial",image_paths:[],canModify:false};
  const saved = {id:"saved",title:"Saved during rebuild",image_paths:[]};
  const initialCatalog = {assets:[],recipes:[initial],settings:{}};
  drive.exportCatalog.mock.mockImplementation(()=>initialCatalog);
  refreshPublishedCatalog();
  drive.exportCatalog.mock.mockImplementationOnce(()=>{
    assert.ok(post({action:"create",token,recipe:saved}).ok);
    return initialCatalog;
  });
  assert.throws(refreshPublishedCatalog);
  evict();
  assert.deepEqual(post({action:"publicCatalog"}).data.recipes,[initial,{...saved,canModify:false}]);
  assert.equal(drive.exportCatalog.mock.callCount(),2);
});

test("public catalog reads never scan Drive when no valid snapshot is committed", t => {
  const {post,drive,properties,snapshots} = routes(t);
  const assertUnavailable = () => {
    const response = post({action:"publicCatalog"});
    assert.equal(response.status,503);
    assert.equal(response.reason,"catalogUnavailable");
  };
  assertUnavailable();
  properties[catalogRevisionProperty] = "a:first";
  assertUnavailable();
  snapshots.set("a",{revision:"a:wrong"});
  assertUnavailable();
  assert.equal(drive.exportCatalog.mock.callCount(),0);
});

test("public catalog reads see each successful public write without rescanning a warm catalog", t => {
  const {post,drive,user,refreshPublishedCatalog} = routes(t,"admin");
  const refresh = () => post({action:"publicCatalog"});
  refreshPublishedCatalog();
  refresh();
  assert.equal(post({action:"publish",token,id:"recipe"}).status,409);
  assert.equal(drive.publish.mock.callCount(),0);
  refresh();
  assert.equal(drive.exportCatalog.mock.callCount(),1);
  const approved = {id:"recipe",title:"Approved recipe",image_paths:[]};
  assert.deepEqual(post({action:"publish",token,id:"recipe",revision}).data,approved);
  assert.equal(drive.publish.mock.calls[0].arguments[3],revision);
  assert.deepEqual(refresh().data.recipes,[{...approved,canModify:false}]);
  post({action:"update",token,id:"recipe",recipe:{id:"recipe",pending:true}});
  post({action:"remove",token,id:"draft",pendingRevision:revision});
  assert.equal(drive.remove.mock.calls[0].arguments[4],revision);
  assert.deepEqual(refresh().data.recipes,[{...approved,canModify:false}]);
  const recipe = {id:"published",title:"Latest recipe",image_paths:[],author:"private@example.test",creatorSub:"private-subject",
    cook_time:20,advance_prep:true,advance_prep_note:"Marinate overnight.",cook_time_excludes_advance_wait:true};
  assert.deepEqual(post({action:"create",token,recipe}),{ok:true,data:recipe});
  const visible = {id:recipe.id,title:recipe.title,image_paths:[],canModify:false,
    cook_time:20,advance_prep:true,advance_prep_note:"Marinate overnight.",cook_time_excludes_advance_wait:true};
  assert.deepEqual(refresh().data.recipes.at(-1),visible);
  assert.ok(post({action:"update",token,id:recipe.id,recipe:{...recipe,title:"Updated recipe",cook_time:25}}).ok);
  const updated = {...visible,title:"Updated recipe",cook_time:25};
  assert.deepEqual(refresh().data.recipes.at(-1),updated);
  drive.rate.mock.mockImplementationOnce(recipeWrite(()=>({...updated,rating:5,ratingCount:1,myRating:5})));
  const vote = post({action:"rate",token,id:recipe.id,rating:5,sub:"forged"});
  assert.equal(vote.data.myRating,5);
  assert.equal(drive.rate.mock.calls[0].arguments[0].sub,user.sub);
  assert.deepEqual(refresh().data.recipes.at(-1),{...updated,rating:5,ratingCount:1});
  const settings = {categories:["Dinner"], meatTypeColors:{Vegetarian:"#225522"}};
  assert.ok(post({action:"settings",token,draft:settings}).ok);
  assert.deepEqual(refresh().data.settings,settings);
  assert.ok(post({action:"remove",token,id:recipe.id}).ok);
  assert.deepEqual(refresh().data.recipes,[{...approved,canModify:false}]);
  assert.equal(drive.exportCatalog.mock.callCount(),1);
});

test("a transient catalog error retries publication without deleting the Drive recipe twice", t => {
  const {post,drive,evict,refreshPublishedCatalog} = routes(t);
  const recipe = {id:"published",title:"Soup",image_paths:["soup.png"],canModify:false};
  const asset = {recipeId:recipe.id,name:"soup.png"};
  drive.exportCatalog.mock.mockImplementation(()=>({assets:[asset],recipes:[recipe],settings:{}}));
  refreshPublishedCatalog();
  const before = post({action:"publicCatalog",snapshotVersion:null}).data;
  drive.writePublicSnapshot.mock.mockImplementationOnce(()=>{ throw new Error("Temporary Drive error"); });

  assert.deepEqual(post({action:"remove",token,id:recipe.id,pendingRevision:null}),
    {ok:true,data:{publishedChanged:true}});
  assert.equal(drive.remove.mock.callCount(),1);
  assert.equal(drive.remove.mock.calls[0].arguments[4],null);
  assert.equal(drive.writePublicSnapshot.mock.callCount(),3);
  assert.equal(drive.exportCatalog.mock.callCount(),1);
  evict();
  const after = post({action:"publicCatalog",snapshotVersion:before.snapshotVersion}).data;
  assert.notEqual(after.snapshotVersion,before.snapshotVersion);
  assert.deepEqual(after.recipes,[]);
  assert.deepEqual(after.assets,[]);
});

test("an unexpected removal failure reports an unconfirmed outcome without exposing private error details", t => {
  const {post,drive,fake} = routes(t,"admin");
  fake.console = {error:t.mock.fn()};
  drive.remove.mock.mockImplementationOnce(() => {
    const error = new Error("Private Drive exception details");
    error.stack = `${error}\n    at private file details\n    at remove (Drive:950:12)\n    at doPost (Code.gs:320:18)`;
    throw error;
  });

  assert.deepEqual(post({action:"remove",token,id:"published",pendingRevision:null}), {
    ok:false,status:500,reason:"recipeRemovalUnconfirmed",
    message:"The cookbook could not confirm the removal. Check the cookbook before trying again."
  });
  assert.equal(fake.console.error.mock.callCount(),1);
  const [log] = fake.console.error.mock.calls[0].arguments;
  assert.equal(log,"Unexpected cookbook removal failure.\nDrive:950:12\nCode.gs:320:18");
});

test("a save can publish uploaded photos without rescanning a warm catalog", t => {
  const {post,drive,refreshPublishedCatalog} = routes(t);
  refreshPublishedCatalog();
  const recipe = {id:"new",title:"New recipe",image_paths:["new.jpg", "https://example.test/other.jpg"]};
  const asset = {recipeId:recipe.id,name:"new.jpg",key:revision,mimeType:"image/jpeg"};
  drive.create.mock.mockImplementation((_actor, saved, _config, afterWrite) => {
    afterWrite(saved,[asset]);
    return saved;
  });
  assert.deepEqual(post({action:"create",token,recipe}).data,recipe);
  assert.deepEqual(post({action:"publicCatalog"}).data,{
    assets:[asset], recipes:[{...recipe,canModify:false}], settings:{categories:["Soup"]}
  });
  assert.ok(post({action:"update",token,id:recipe.id,recipe:{...recipe,image_paths:[]}}).ok);
  assert.deepEqual(post({action:"publicCatalog"}).data.assets,[]);
  assert.equal(drive.exportCatalog.mock.callCount(),1);
});

test("saves with an unindexed photo or a concurrent revision refresh directly from Drive", t => {
  const {post,drive,fake,refreshPublishedCatalog} = routes(t);
  const catalog = {assets:[],recipes:[],settings:{categories:["Soup"]}};
  drive.exportCatalog.mock.mockImplementation(()=>catalog);
  refreshPublishedCatalog();
  const recipe = {id:"new",title:"New recipe",image_paths:["new.jpg"]};
  const asset = {recipeId:recipe.id,name:"new.jpg",key:revision,mimeType:"image/jpeg"};
  catalog.recipes = [recipe];
  catalog.assets = [asset];
  assert.ok(post({action:"create",token,recipe}).ok);
  assert.equal(drive.exportCatalog.mock.callCount(),2);
  assert.deepEqual(post({action:"publicCatalog"}).data.assets,[asset]);
  assert.equal(drive.exportCatalog.mock.callCount(),2);
  assert.ok(post({action:"update",token,id:recipe.id,recipe:{...recipe,title:"Updated recipe"}}).ok);
  assert.deepEqual(post({action:"publicCatalog"}).data.assets,[asset]);
  assert.equal(drive.exportCatalog.mock.callCount(),2);
  const another = {id:"concurrent",title:"Concurrent write",image_paths:[]};
  drive.create.mock.mockImplementation(recipeWrite(()=> {
    fake.PropertiesService.getScriptProperties().setProperty("COOKBOOK_PUBLIC_REVISION","another-request");
    catalog.recipes.push(another);
    return another;
  }));
  assert.ok(post({action:"create",token,recipe:another}).ok);
  assert.ok(post({action:"publicCatalog"}).data.recipes.some(item=>item.id===another.id));
  assert.equal(drive.exportCatalog.mock.callCount(),3);
});

test("five overlapping uploads publish all their recipes without rebuilding the catalog", t => {
  const {post,drive,evict,refreshPublishedCatalog} = routes(t);
  const uploads = Array.from({length:5}, (_,index)=>{
    const id = `recipe-${index}`;
    const name = `photo-${index}.jpg`;
    return {
      recipe:{id,title:`Recipe ${index}`,image_paths:[name]},
      asset:{recipeId:id,name,key:revision,mimeType:"image/jpeg"},
      saveId:`93a89ee8-44ed-4db4-b000-640574d0d48${index}`
    };
  });
  const upload = ({recipe,saveId})=>post({action:"create",token,recipe,saveId});
  const saved = [];
  const results = [];
  drive.create.mock.mockImplementation((_actor,recipe,_config,afterWrite,saveId)=>{
    const current = uploads.find(item=>item.saveId===saveId);
    assert.equal(current?.recipe.id,recipe.id);
    saved.push(recipe);
    const next = uploads[saved.length];
    if (next) results.push(upload(next));
    afterWrite(recipe,[current.asset]);
    return recipe;
  });
  drive.exportCatalog.mock.mockImplementation(() => ({assets:[],recipes:saved,settings:{categories:["Soup"]}}));
  refreshPublishedCatalog();
  assert.deepEqual(post({action:"publicCatalog"}).data.recipes, []);

  results.push(upload(uploads[0]));
  assert.equal(results.length,uploads.length);
  assert.ok(results.every(result=>result.ok === true));
  assert.equal(drive.create.mock.callCount(),uploads.length);
  evict();
  const catalog = post({action:"publicCatalog"}).data;
  assert.deepEqual(catalog.recipes.map(recipe=>recipe.id).sort(),uploads.map(({recipe})=>recipe.id));
  assert.deepEqual(catalog.assets.sort((left,right)=>left.name.localeCompare(right.name)),uploads.map(({asset})=>asset));
  assert.equal(drive.exportCatalog.mock.callCount(), 1);
});

test("a cold reader sees the previous committed catalog during a republish", t => {
  const {post,drive,evict,snapshots,properties,refreshPublishedCatalog} = routes(t);
  refreshPublishedCatalog();
  const committed = properties[catalogRevisionProperty];
  const oldCatalog = post({action:"publicCatalog",snapshotVersion:null});
  let whileStaging;
  drive.writePublicSnapshot.mock.mockImplementationOnce((_config,slot,snapshot)=>{
    snapshots.set(slot,structuredClone(snapshot));
    assert.equal(properties[catalogRevisionProperty],committed);
    evict();
    whileStaging = post({action:"publicCatalog",snapshotVersion:null});
  });
  const recipe = {id:"new",title:"New recipe",image_paths:[]};
  drive.exportCatalog.mock.mockImplementation(()=>({assets:[],recipes:[{...recipe,canModify:false}],settings:{}}));
  refreshPublishedCatalog();
  assert.deepEqual(whileStaging,oldCatalog);
  assert.deepEqual(post({action:"publicCatalog"}).data.recipes,[{...recipe,canModify:false}]);
  assert.notEqual(properties[catalogRevisionProperty],committed);
  assert.equal(drive.exportCatalog.mock.callCount(),2);
});

test("a cold reader retries when the selected slot is reused during its read", t => {
  const {post,drive,evict,snapshots,properties,refreshPublishedCatalog} = routes(t);
  refreshPublishedCatalog();
  const before = properties[catalogRevisionProperty];
  evict();
  const first = {id:"first",title:"First recipe",image_paths:[]};
  const second = {id:"second",title:"Second recipe",image_paths:[]};
  drive.readPublicSnapshot.mock.mockImplementationOnce((_config,slot)=>{
    assert.equal(slot,before.split(":")[0]);
    assert.ok(post({action:"create",token,recipe:first}).ok);
    assert.ok(post({action:"create",token,recipe:second}).ok);
    assert.equal(properties[catalogRevisionProperty].split(":")[0],slot);
    assert.notEqual(snapshots.get(slot).revision,before);
    return structuredClone(snapshots.get(slot));
  });
  const read = post({action:"publicCatalog",snapshotVersion:null}).data;
  assert.equal(read.catalogRevision,properties[catalogRevisionProperty]);
  assert.deepEqual(read.recipes.map(recipe=>recipe.id),[first.id,second.id]);
  assert.equal(drive.exportCatalog.mock.callCount(),1);
});

test("a failed publication preserves the committed snapshot and confirmation can retry it", t => {
  const {fake,post,drive,evict,properties,snapshots,refreshPublishedCatalog} = routes(t);
  refreshPublishedCatalog();
  const committed = properties[catalogRevisionProperty];
  const oldCatalog = post({action:"publicCatalog",snapshotVersion:null});
  const getProperties = fake.PropertiesService.getScriptProperties;
  const oldProperties = getProperties();
  fake.PropertiesService.getScriptProperties = () => ({
    ...oldProperties,
    setProperty(name,value) {
      if (name === catalogRevisionProperty) throw new Error("Properties service unavailable");
      oldProperties.setProperty(name,value);
    }
  });
  const recipe = {id:"saved",title:"New recipe",image_paths:[]};
  const saveId = "93a89ee8-44ed-4db4-b000-640574d0d480";
  const response = post({action:"create",token,recipe,saveId});
  assert.equal(response.status,503);
  assert.equal(response.reason,"catalogRefreshFailed");
  assert.match(response.message,/Your change was saved/);
  assert.deepEqual(response.savedRecipe,recipe);
  assert.equal(properties[catalogRevisionProperty],committed);
  assert.equal(snapshots.size,2);
  evict();
  assert.deepEqual(post({action:"publicCatalog",snapshotVersion:null}),oldCatalog);

  fake.PropertiesService.getScriptProperties = getProperties;
  drive.confirmSave.mock.mockImplementation((_actor,id,receivedSaveId,_config,afterWrite)=>{
    assert.equal(id,recipe.id);
    assert.equal(receivedSaveId,saveId);
    afterWrite(recipe);
    return recipe;
  });
  assert.deepEqual(post({action:"confirmSave",token,id:recipe.id,saveId}),{ok:true,data:recipe});
  evict();
  assert.deepEqual(post({action:"publicCatalog"}).data.recipes,[{...recipe,canModify:false}]);
  assert.equal(drive.create.mock.callCount(),1);
  assert.equal(drive.exportCatalog.mock.callCount(),1);
});
