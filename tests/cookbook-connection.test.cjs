const assert = require("node:assert/strict");
const {createHash, webcrypto} = require("node:crypto");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source = name => readFileSync(join(__dirname,"..","frontend",name),"utf8");
const code = "c".repeat(43), token = "t".repeat(43);
const frontend = "https://justusvh.github.io/LeCoookBoook/";
const backend = "https://cookbook-api.example.com";
const response = data => new Response(JSON.stringify(data),{headers:{"Content-Type":"application/json"}});
const ok = data => response({ok:true,data});
const plain = value => JSON.parse(JSON.stringify(value));

function storage() {
  const entries = new Map();
  return {getItem:key=>entries.get(key)??null,setItem:(key,value)=>entries.set(key,String(value)),removeItem:key=>entries.delete(key)};
}

function page({search="", hash="#/recipe/a%20b", appsScriptUrl="", neonBackendUrl="", sessionStorage=storage(), localStorage=storage(), caches, render, now=Date.now, navigationType="navigate",
  recordVisitor=async()=>ok({recorded:true}), fetchImpl=async()=>{throw new Error("Unexpected request");}}={}) {
  const navigations = [];
  const location = new URL(frontend+search+hash);
  location.assign = url => navigations.push(url);
  const window = Object.assign(new EventTarget(),{LECOOOKBOOOK_CONFIG:{googleAuthBackendUrl:backend,appsScriptUrl,neonBackendUrl},caches,isSecureContext:true});
  const scripts = ["inventory.js","cookbookSettings.js","cookbookConnection.js","recipeService.js"].map(source);
  const browser = {document:new EventTarget()};
  if(render) {
    scripts.push(source("driveOAuthCache.js"),source("recipeUnits.js"),source("forms.js"),source("app.js").replace("  function route() {",`  function route() {
    render({recipes,canAdd:canAddRecipe(),signInLabel:driveButtonLabel()});
  }
  function browserRoute() {`).replace("return {init,toast};","return {init,toast,connectManaged,queueAccountPreferences,favouriteRecipes,saveFavourite};"));
    browser.render = render;
    browser.setTimeout = ()=>0;
    browser.matchMedia = ()=>({matches:false});
    Object.assign(browser.document,{
      baseURI:location.href,
      getElementById:id=>id==="toast-region"?{appendChild(){}}:null,
      querySelectorAll:()=>[],
      createElement:()=>({}),
      documentElement:{dataset:{},style:{setProperty(){},removeProperty(){}}}
    });
  }
  const context = runInNewContext(`${scripts.join("\n")}\n({connection:CookbookConnection,recipes:RecipeService,inventory:Inventory,app:typeof App==="undefined"?null:App})`,{
    window,location,history:{state:{},replaceState(_state,_title,url){ location.href=new URL(url,location).href; }},
    performance:{getEntriesByType:type=>type==="navigation"?[{type:navigationType}]:[]},
    Date:class extends Date { static now() { return now(); } },
    crypto:webcrypto,btoa,atob,Blob,Response,TextEncoder,URL,URLSearchParams,AbortController,AbortSignal,setTimeout,clearTimeout,sessionStorage,localStorage,
    fetch:(url,options)=>{
      const request=options.body && JSON.parse(options.body);
      return request?.action==="recordVisitor" ? recordVisitor(url,options,request) : fetchImpl(url,options);
    },
    ...browser
  });
  return {...context,location,navigations,sessionStorage,localStorage,document:browser.document};
}

const appsScriptUrl = "https://script.google.com/macros/s/fixture-deployment/exec";
const googleState = "s".repeat(43), googleCode = "4/fixture-google-code";
const scriptLoginURL = redirect_uri => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
  redirect_uri,scope:"openid email profile",response_type:"code",state:googleState
})}`;
const soup = {id:"soup",title:"Public soup",canModify:false,image_paths:["soup.png"]};
const soupPhoto = {recipeId:"soup",name:"soup.png",key:"p".repeat(43),mimeType:"image/png"};
const photoBytes = {mimeType:"image/png",base64:"AQID"};
const publicCatalog = (recipes=[soup],assets=[soupPhoto]) => ({recipes,settings:{},assets});

function contributorStartup(preferencesReply={ok:true,data:{preferences:null}},localStorage=storage(),cachedRole="writer") {
  const actor = {sub:"contributor-account",email:"writer@example.org",role:"writer"};
  localStorage.setItem("lecoookboook.apps-script-session.v1",JSON.stringify({
    token,origin:appsScriptUrl,expiresAt:Date.now()+60000,actor:{...actor,role:cachedRole}
  }));
  const requests = [], renders = [];
  const catalog = Promise.withResolvers(), session = Promise.withResolvers();
  const list = Promise.withResolvers(), image = Promise.withResolvers();
  const ui = page({hash:"#/",appsScriptUrl,localStorage,render:view=>renders.push(plain(view)),fetchImpl:async(url,options)=>{
    assert.equal(url,appsScriptUrl);
    assert.equal(options.credentials,"omit");
    const request = JSON.parse(options.body);
    requests.push(request.action);
    if(request.action==="publicCatalog") {
      assert.deepEqual(request,{action:"publicCatalog",snapshotVersion:null});
      return catalog.promise;
    }
    if(request.action==="publicImage") {
      assert.deepEqual(request,{action:"publicImage",recipeId:soup.id,name:soupPhoto.name,key:soupPhoto.key});
      return ok(photoBytes);
    }
    assert.equal(request.token,token);
    if(request.action==="session") return session.promise;
    if(request.action==="getPreferences") return response(preferencesReply);
    if(request.action==="list") return list.promise;
    if(request.action==="image") {
      assert.deepEqual(request,{action:"image",token,id:"soup",name:"draft.png"});
      return image.promise;
    }
    if(request.action==="background") return response({ok:false,status:404});
    assert.fail(`Unexpected operation ${request.action}`);
  }});
  return {...ui,actor,requests,renders,catalog,session,list,image,startup:ui.app.init()};
}

const nextTurn = () => new Promise(resolve=>setImmediate(resolve));

test("a guest visit is recorded in the background and acknowledged across app reloads",async()=>{
  const pending=Promise.withResolvers();
  const visits=[];
  const localStorage=storage();
  const setup={appsScriptUrl,localStorage,render:()=>{},recordVisitor:async(url,options,request)=>{
    assert.equal(url,appsScriptUrl);
    assert.equal(options.credentials,"omit");
    visits.push(request);
    return pending.promise;
  },fetchImpl:async(_url,options)=>{
    assert.deepEqual(JSON.parse(options.body),{action:"publicCatalog",snapshotVersion:null});
    return ok(publicCatalog());
  }};

  const guest=page(setup);
  await guest.app.init();
  assert.equal(visits.length,1);
  assert.match(visits[0].visitorId,/^[0-9a-f-]{36}$/);
  assert.deepEqual(Object.keys(visits[0]),["action","visitorId"]);
  pending.resolve(ok({recorded:true}));
  await guest.connection.recordVisit();

  await page(setup).app.init();
  assert.equal(visits.length,1);
});

test("an unconfirmed visit retries with the same ID and storage-free browsers skip registration",async()=>{
  const localStorage=storage();
  const ids=[];
  const setup={appsScriptUrl,localStorage,recordVisitor:async(_url,_options,{visitorId})=>{
    ids.push(visitorId);
    return response(ids.length===1 ? {ok:false,status:503} : {ok:true,data:{recorded:true}});
  }};
  await page(setup).connection.recordVisit();
  await page(setup).connection.recordVisit();
  assert.equal(ids.length,2);
  assert.equal(ids[0],ids[1]);

  const blockedStorage={...localStorage,getItem:()=>null,setItem(){ throw new Error("Storage blocked"); }};
  await page({...setup,localStorage:blockedStorage}).connection.recordVisit();
  await page({...setup,appsScriptUrl:""}).connection.recordVisit();
  assert.equal(ids.length,2);
});

test("the visitor total is requested with the admin session and checked before display",async()=>{
  const admin={token,expiresAt:Date.now()+60000,actor:{email:"admin@example.org",role:"admin"}};
  let result={uniqueVisitors:0};
  const {connection}=page({appsScriptUrl,fetchImpl:async(url,options)=>{
    assert.equal(url,appsScriptUrl);
    assert.deepEqual(JSON.parse(options.body),{action:"visitorStats",token});
    return ok(result);
  }});
  assert.deepEqual(plain(await connection.loadVisitorStats(admin)),result);
  result={uniqueVisitors:null};
  await assert.rejects(connection.loadVisitorStats(admin),/invalid visitor count/);
});

test("a signed-in refresh renders public recipes first and restores contributor tools in one request",async()=>{
  const {actor,recipes,requests,renders,catalog,session,image,startup} = contributorStartup();
  await nextTurn();
  assert.deepEqual([...requests].sort(),["publicCatalog","session"]);

  catalog.resolve(ok({...publicCatalog(),catalogRevision:"public-revision"}));
  await nextTurn();
  assert.deepEqual(renders.at(-1).recipes.map(recipe=>recipe.title),[soup.title]);
  assert.equal(renders.at(-1).canAdd,false);
  assert.equal(recipes.canCreateRecipe(),false);
  assert.equal(recipes.imageSource(soup.id,soupPhoto.name),"");
  assert.equal(recipes.canLoadRecipeImage(soup.id,soupPhoto.name),true);
  const publicSource=await recipes.loadRecipeImage(soup.id,soupPhoto.name);
  assert.match(publicSource,/^blob:/);

  assert.equal(recipes.canModifyRecipe(soup),false);
  session.resolve(ok({actor,preferences:{preferences:null},overlay:{
    catalogRevision:"public-revision",
    recipes:[],
    drafts:[{id:soup.id,title:"Soup draft",pending:true,canModify:true,image_paths:["draft.png"]}]
  }}));
  await startup;
  assert.deepEqual([...requests].sort(),["background","publicCatalog","publicImage","session"]);
  const view = renders.at(-1);
  assert.deepEqual(view.recipes.map(recipe=>[recipe.title,recipe.pending]),[["Soup draft",true]]);
  assert.equal(view.canAdd,true);
  assert.equal(recipes.canModifyRecipe(view.recipes[0]),true);
  assert.equal(recipes.imageSource(soup.id,soupPhoto.name),"");
  assert.equal(recipes.imageSource(soup.id,"draft.png"),"");
  assert.equal(requests.includes("image"),false);
  const draftPhoto=recipes.loadRecipeImage(soup.id,"draft.png");
  assert.equal(requests.at(-1),"image");
  image.resolve(ok(photoBytes));
  assert.match(await draftPhoto,/^blob:/);
  assert.equal(requests.filter(action=>action==="publicCatalog").length,1);
  recipes.disconnectDrive();
});

test("a save between the catalog and session responses does not mix photo paths from different revisions",async()=>{
  const {actor, requests, renders, catalog, session, list, startup} = contributorStartup();
  catalog.resolve(ok({...publicCatalog(),catalogRevision:"latest"}));
  session.resolve(ok({actor,preferences:{preferences:null},overlay:{catalogRevision:"previous",
    recipes:[{id:soup.id,canModify:true,image_paths:["deleted.png"]}],drafts:[]}}));
  list.resolve(ok({recipes:[{...soup,canModify:true}],settings:{}}));
  await startup;
  assert.ok(requests.includes("list"));
  assert.deepEqual(renders.at(-1).recipes[0].image_paths,[soupPhoto.name]);
});

test("a session rejected on refresh leaves the live public cookbook open",async()=>{
  const {connection,recipes,requests,renders,catalog,session,startup} = contributorStartup();
  catalog.resolve(ok(publicCatalog()));
  await nextTurn();
  assert.deepEqual(renders.at(-1).recipes.map(recipe=>recipe.title),[soup.title]);

  session.resolve(response({ok:false,status:401,reason:"sessionExpired"}));
  await startup;
  assert.equal(connection.load(),null);
  assert.equal(renders.at(-1).signInLabel,"Sign in again");
  assert.equal(recipes.canCreateRecipe(),false);
  assert.deepEqual(renders.at(-1).recipes.map(recipe=>recipe.title),[soup.title]);
  assert.deepEqual([...requests].sort(),["publicCatalog","session"]);
});

test("a signed-in refresh applies cached preferences before Google loads and then applies the latest preferences",async()=>{
  const first=contributorStartup({ok:true,data:{preferences:{theme:"dark",backgroundFile:"easter.png",defaultServings:4,favouriteRecipes:{soup:true}}}});
  first.catalog.resolve(ok(publicCatalog()));
  first.session.resolve(ok({actor:first.actor}));
  first.list.resolve(ok({recipes:[soup],settings:{}}));
  await first.startup;

  const refreshed=contributorStartup({ok:true,data:{preferences:{theme:"light"}}},first.localStorage);
  assert.equal(refreshed.document.documentElement.dataset.theme,"dark");
  assert.equal(refreshed.inventory.getSettings().backgroundFile,"easter.png");
  assert.equal(refreshed.inventory.getSettings().defaultServings,4);
  assert.equal(refreshed.app.favouriteRecipes().soup,true);
  assert.equal(refreshed.recipes.canCreateRecipe(),false);
  assert.equal(refreshed.requests.includes("getPreferences"),false);

  refreshed.session.resolve(ok({actor:refreshed.actor}));
  await nextTurn();
  assert.equal(refreshed.document.documentElement.dataset.theme,"light");
  assert.equal(refreshed.inventory.getSettings().backgroundFile,undefined);
  assert.equal(refreshed.inventory.getSettings().defaultServings,undefined);
  assert.equal(refreshed.app.favouriteRecipes().soup,undefined);
  refreshed.catalog.resolve(ok(publicCatalog()));
  refreshed.list.resolve(ok({recipes:[soup],settings:{}}));
  await refreshed.startup;
});

test("a signed-in reader becomes a contributor on refresh after an administrator grants contributor access",async()=>{
  const {actor,connection,requests,renders,catalog,session,list,startup} = contributorStartup(undefined,undefined,"reader");
  assert.equal(connection.load().actor.role,"reader");
  catalog.resolve(ok(publicCatalog()));
  await nextTurn();
  assert.deepEqual([...requests].sort(),["publicCatalog","session"]);
  assert.deepEqual(renders.at(-1).recipes.map(recipe=>recipe.title),[soup.title]);
  assert.equal(renders.at(-1).canAdd,false);

  session.resolve(ok({actor}));
  list.resolve(ok({recipes:[soup],settings:{}}));
  await startup;
  assert.equal(connection.load().actor.role,"writer");
  assert.equal(renders.at(-1).canAdd,true);
});

test("an expired preferences session removes contributor recipes even if their load succeeded",async()=>{
  const {actor,connection,recipes,renders,catalog,session,list,startup}=contributorStartup({ok:false,status:401,reason:"sessionExpired"});
  catalog.resolve(ok(publicCatalog()));
  session.resolve(response({ok:true,data:{actor}}));
  list.resolve(response({ok:true,data:{recipes:[{id:"soup",title:"Private soup draft",pending:true,canModify:true}],settings:{}}}));
  await startup;
  assert.equal(connection.load(),null);
  assert.equal(recipes.canCreateRecipe(),false);
  assert.equal(renders.at(-1).signInLabel,"Sign in again");
  assert.deepEqual(renders.at(-1).recipes.map(recipe=>recipe.title),[soup.title]);
});

test("an Apps Script reader loads saved account preferences across browsers without overwriting device settings",async()=>{
  const reader={sub:"reader-account",email:"reader@example.org",role:"reader"};
  const secondSessionToken="u".repeat(43);
  const otherAccountToken="v".repeat(43);
  const preferences={theme:"dark",defaultUnitSystem:"metric",permanentIngredients:[],favouriteRecipes:{soup:true}};
  const storedPreferences=new Map([[token,preferences],[secondSessionToken,preferences],[otherAccountToken,{theme:"system"}]]);
  const otherActor={...reader,sub:"other-account",email:"other@example.org"};
  const requests=[];
  const fetchImpl=async(url,options)=>{
    assert.equal(url,appsScriptUrl);
    const request=JSON.parse(options.body);
    if(request.action==="publicCatalog") return ok(publicCatalog());
    assert.ok(storedPreferences.has(request.token));
    requests.push(request);
    if(request.action==="logout") return response({ok:true});
    if(request.action==="session") return ok({actor:request.token===otherAccountToken?otherActor:reader});
    assert.equal(request.action,"getPreferences");
    return response({ok:true,data:{preferences:storedPreferences.get(request.token)}});
  };
  const settingsKey="lecoookboook.settings.v1";
  function signIn(localStorage,sessionToken,actor=reader) {
    localStorage.setItem("lecoookboook.apps-script-session.v1",JSON.stringify({
      token:sessionToken,origin:appsScriptUrl,expiresAt:Date.now()+60000,actor
    }));
    return page({hash:"#/",appsScriptUrl,localStorage,render:()=>{},fetchImpl});
  }

  const deviceStorage=storage();
  const deviceSettings={theme:"light",backgroundFile:"easter.png",recipeServingCounts:{soup:6}};
  deviceStorage.setItem(settingsKey,JSON.stringify(deviceSettings));
  const firstBrowser=signIn(deviceStorage,token);
  firstBrowser.app.saveFavourite("toast",true);
  await firstBrowser.app.init();
  const signedIn=firstBrowser.inventory.getSettings();
  assert.equal(signedIn.theme,"dark");
  assert.equal(signedIn.defaultUnitSystem,"metric");
  assert.deepEqual(plain(signedIn.permanentIngredients),[]);
  assert.equal(signedIn.backgroundFile,undefined);
  assert.equal(signedIn.recipeServingCounts.soup,6);
  assert.equal(firstBrowser.recipes.canCreateRecipe(),false);
  assert.deepEqual(plain(firstBrowser.app.favouriteRecipes()),{soup:true});
  assert.deepEqual(JSON.parse(deviceStorage.getItem(settingsKey)),deviceSettings);

  const secondBrowser=signIn(storage(),secondSessionToken);
  await secondBrowser.app.init();
  const onNewDevice=secondBrowser.inventory.getSettings();
  assert.equal(onNewDevice.theme,"dark");
  assert.equal(onNewDevice.defaultUnitSystem,"metric");
  assert.equal(onNewDevice.recipeServingCounts,undefined);
  assert.deepEqual(plain(secondBrowser.app.favouriteRecipes()),{soup:true});
  assert.equal(secondBrowser.localStorage.getItem(settingsKey),null);

  await firstBrowser.app.connectManaged();
  assert.equal(firstBrowser.connection.load(),null);
  assert.equal(firstBrowser.inventory.getSettings().theme,"light");
  assert.equal(firstBrowser.inventory.getSettings().backgroundFile,"easter.png");
  assert.equal(firstBrowser.inventory.getSettings().defaultUnitSystem,undefined);
  assert.deepEqual(plain(firstBrowser.app.favouriteRecipes()),{toast:true});

  const otherAccount=signIn(deviceStorage,otherAccountToken,otherActor);
  const otherStartup=otherAccount.app.init();
  assert.equal(otherAccount.document.documentElement.dataset.theme,"light");
  assert.equal(otherAccount.inventory.getSettings().backgroundFile,"easter.png");
  await otherStartup;
  assert.equal(otherAccount.inventory.getSettings().theme,"system");
  assert.equal(otherAccount.inventory.getSettings().defaultUnitSystem,undefined);
  assert.deepEqual(plain(otherAccount.app.favouriteRecipes()),{});
  assert.deepEqual(requests,[
    {action:"session",token,bootstrap:true},
    {action:"getPreferences",token},
    {action:"session",token:secondSessionToken,bootstrap:true},
    {action:"getPreferences",token:secondSessionToken},
    {action:"logout",token},
    {action:"session",token:otherAccountToken,bootstrap:true},
    {action:"getPreferences",token:otherAccountToken}
  ]);
});

test("preference autosave carries over browser defaults once and queues edits during a save",async()=>{
  const localStorage=storage();
  const settingsKey="lecoookboook.settings.v1";
  const deviceSettings={theme:"light",permanentIngredients:["Salt","Paprika"],recipeServingCounts:{soup:6}};
  const actor={sub:"reader-account",email:"reader@example.org",role:"reader"};
  localStorage.setItem(settingsKey,JSON.stringify(deviceSettings));
  localStorage.setItem("lecoookboook.apps-script-session.v1",JSON.stringify({
    token,origin:appsScriptUrl,expiresAt:Date.now()+60000,actor
  }));
  const firstSave=Promise.withResolvers();
  const saves=[];
  let preferences=null;
  const setup={hash:"#/settings",appsScriptUrl,localStorage,render:()=>{},fetchImpl:async(url,options)=>{
    assert.equal(url,appsScriptUrl);
    const request=JSON.parse(options.body);
    if(request.action==="publicCatalog") return ok(publicCatalog([],[]));
    if(request.action==="session") return ok({actor});
    if(request.action==="getPreferences") return ok({preferences});
    assert.equal(request.action,"savePreferences");
    saves.push(request);
    if(saves.length===1) return firstSave.promise;
    preferences={theme:"dark",permanentIngredients:["Salt","Paprika"],...request.preferences};
    preferences.favouriteRecipes=Object.fromEntries(Object.entries(preferences.favouriteRecipes).filter(([,saved])=>saved));
    return ok({preferences});
  }};
  const {app,inventory}=page(setup);
  app.saveFavourite("browser-only",true);
  await app.init();
  app.queueAccountPreferences({theme:"dark"});
  app.queueAccountPreferences({backgroundOpacity:50});
  app.queueAccountPreferences({defaultServings:3});
  app.saveFavourite("soup",true);
  app.saveFavourite("rice",true);
  app.saveFavourite("soup",false);
  assert.equal(saves.length,1);
  assert.deepEqual(saves[0].preferences,{theme:"dark"});
  assert.deepEqual(saves[0].initialPreferences.permanentIngredients,["Salt","Paprika"]);
  assert.equal(Object.hasOwn(saves[0].initialPreferences,"recipeServingCounts"),false);
  assert.equal(Object.hasOwn(saves[0].initialPreferences,"favouriteRecipes"),false);
  assert.deepEqual(plain(app.favouriteRecipes()),{soup:false,rice:true});

  firstSave.resolve(response({ok:true,data:{preferences:{theme:"dark",permanentIngredients:["Salt","Paprika"]}}}));
  await nextTurn();
  assert.deepEqual(saves[1],{action:"savePreferences",token,preferences:{backgroundOpacity:50,defaultServings:3,favouriteRecipes:{soup:false,rice:true}}});
  assert.equal(inventory.getSettings().theme,"dark");
  assert.equal(inventory.getSettings().defaultServings,3);
  assert.equal(inventory.getSettings().recipeServingCounts.soup,6);
  assert.deepEqual(JSON.parse(localStorage.getItem(settingsKey)),deviceSettings);
  assert.deepEqual(plain(app.favouriteRecipes()),{rice:true});

  const refreshed=page(setup);
  const startup=refreshed.app.init();
  assert.equal(refreshed.document.documentElement.dataset.theme,"dark");
  assert.equal(refreshed.inventory.getSettings().defaultServings,3);
  assert.deepEqual(plain(refreshed.app.favouriteRecipes()),{rice:true});
  await startup;
});

test("account preferences use signed-in Apps Script actions for reads and writes",async()=>{
  const calls=[];
  const {connection}=page({appsScriptUrl,fetchImpl:async(url,options)=>{
    assert.equal(url,appsScriptUrl);
    const request=JSON.parse(options.body);
    calls.push(request);
    return response({ok:true,data:{preferences:request.preferences??null}});
  }});
  const preferences={theme:"dark",backgroundFile:null};
  const initialPreferences={theme:"light",defaultUnitSystem:"metric"};
  await assert.rejects(connection.request("/api/preferences"),{status:401});
  assert.deepEqual(plain(await connection.request("/api/preferences",{token})),{preferences:null});
  const result=await connection.request("/api/preferences",{token,method:"PUT",body:{preferences,initialPreferences}});
  assert.deepEqual(plain(result),{preferences});
  assert.deepEqual(calls,[{action:"getPreferences",token},{action:"savePreferences",token,preferences,initialPreferences}]);
});

test("a remembered contributor role can be downgraded authoritatively without changing the saved expiry",async()=>{
  const localStorage=storage();
  const actor={sub:"same-account",email:"writer@example.org",role:"writer"};
  const session={token,origin:appsScriptUrl,expiresAt:Date.now()+60000,actor};
  localStorage.setItem("lecoookboook.apps-script-session.v1",JSON.stringify(session));
  const {connection}=page({appsScriptUrl,localStorage,fetchImpl:async(url,options)=>{
    assert.equal(url,appsScriptUrl);
    assert.deepEqual(JSON.parse(options.body),{action:"session",token,bootstrap:true});
    return response({ok:true,data:{actor:{...actor,role:"reader"}}});
  }});
  const {authorization:verified}=await connection.restoreContributor(connection.load());
  assert.equal(verified.actor.role,"reader");
  assert.equal(verified.expiresAt,session.expiresAt);
  assert.equal(connection.load().actor.role,"reader");
});

test("Apps Script guests refresh the live catalog and reuse the browser's last public recipes while it loads",async()=>{
  const localStorage=storage(), renders=[];
  const live=Promise.withResolvers();
  const requests=[];
  const fetchCatalog=(result)=>async(url,options)=>{
    assert.equal(url,appsScriptUrl);
    assert.equal(options.method,"POST");
    assert.equal(options.credentials,"omit");
    const request=JSON.parse(options.body);
    assert.deepEqual(request,{action:"publicCatalog",snapshotVersion:null});
    requests.push(request);
    return result;
  };
  const initial=page({appsScriptUrl,localStorage,fetchImpl:fetchCatalog(ok(publicCatalog()))});
  await initial.connection.loadPublicCatalog();
  const refreshed=page({appsScriptUrl,localStorage,render:view=>renders.push(plain(view)),fetchImpl:fetchCatalog(live.promise)});
  const startup=refreshed.app.init();
  assert.deepEqual(renders.at(-1).recipes.map(recipe=>recipe.title),[soup.title]);
  assert.equal(renders.at(-1).canAdd,false);

  const latest={...soup,title:"Today's soup"};
  live.resolve(ok(publicCatalog([latest])));
  await startup;
  const [recipe]=refreshed.recipes.getCache();
  assert.equal(recipe.title,latest.title);
  assert.deepEqual(renders.at(-1).recipes.map(item=>item.title),[latest.title]);
  assert.equal(refreshed.connection.cachedPublicCatalog().recipes[0].title,latest.title);
  assert.equal(refreshed.recipes.canCreateRecipe(),false);
  assert.equal(refreshed.recipes.canModifyRecipe(recipe),false);
  assert.equal(refreshed.recipes.canRateRecipe(recipe),false);
  await assert.rejects(refreshed.recipes.save({id:"new",title:"New recipe"}),{status:403});
  await assert.rejects(refreshed.recipes.save({...recipe,title:"Guess"}),{status:403});
  await assert.rejects(refreshed.recipes.remove(recipe.id),{status:403});
  assert.equal(requests.length,2);
});

test("the public catalog cache rejects private data and a different Apps Script deployment",async()=>{
  const localStorage=storage();
  const privateData=[
    {...soup,pending:true},
    {...soup,author:"author@example.test"},
    {...soup,creatorSub:"private-account-id"},
    {...soup,canModify:true}
  ];
  let catalog=publicCatalog();
  const {connection}=page({appsScriptUrl,localStorage,fetchImpl:async()=>ok(catalog)});
  await connection.loadPublicCatalog();
  for(const recipe of privateData) {
    catalog=publicCatalog([recipe]);
    await assert.rejects(connection.loadPublicCatalog(),/public cookbook has an invalid format/);
    assert.deepEqual(plain(connection.cachedPublicCatalog()),publicCatalog());
  }
  const differentDeployment=page({appsScriptUrl:appsScriptUrl.replace("fixture","other"),localStorage});
  assert.equal(differentDeployment.connection.cachedPublicCatalog(),null);
});

test("an unchanged public catalog reuses a complete cached snapshot for the same deployment",async()=>{
  const localStorage=storage(), snapshotVersion="v".repeat(43), requests=[];
  const snapshot={...publicCatalog(),snapshotVersion};
  const full=page({appsScriptUrl,localStorage,fetchImpl:async(_url,options)=>{
    requests.push(JSON.parse(options.body));
    return ok(snapshot);
  }}).connection;
  assert.deepEqual(plain(await full.loadPublicCatalog()),snapshot);
  const originalSet=localStorage.setItem;
  const writes=[];
  localStorage.setItem=(key,value)=>{writes.push(key); originalSet(key,value);};

  const pending=Promise.withResolvers();
  const refreshed=page({appsScriptUrl,localStorage,fetchImpl:async(_url,options)=>{
    requests.push(JSON.parse(options.body));
    return pending.promise;
  }}).connection;
  const loading=refreshed.loadPublicCatalog();
  assert.equal(refreshed.loadPublicCatalog(),loading);
  pending.resolve(ok({unchanged:true,snapshotVersion}));
  assert.deepEqual(plain(await loading),{...snapshot,unchanged:true});
  assert.deepEqual(plain(refreshed.cachedPublicCatalog()),snapshot);
  assert.deepEqual(writes,[]);
  assert.deepEqual(requests,[{action:"publicCatalog",snapshotVersion:null},{action:"publicCatalog",snapshotVersion}]);

  const differentDeployment=page({appsScriptUrl:appsScriptUrl.replace("fixture","other"),localStorage,fetchImpl:async(_url,options)=>{
    assert.deepEqual(JSON.parse(options.body),{action:"publicCatalog",snapshotVersion:null});
    return ok({unchanged:true,snapshotVersion});
  }}).connection;
  await assert.rejects(differentDeployment.loadPublicCatalog(),/public cookbook has an invalid format/);
});

test("uncached public photos wait for the in-flight catalog even when the catalog fails",async()=>{
  const pending=Promise.withResolvers(), requests=[];
  const cachedPhoto={...soupPhoto,key:"b".repeat(43)};
  const caches={open:async()=>({
    match:async address=>address.endsWith(cachedPhoto.key) ? new Response(new Blob(["cached"])) : null
  })};
  const {connection}=page({appsScriptUrl,caches,fetchImpl:async(_url,options)=>{
    const {action}=JSON.parse(options.body);
    requests.push(action);
    return action==="publicCatalog" ? pending.promise : ok(photoBytes);
  }});
  const catalog=connection.loadPublicCatalog();
  const uncached=connection.loadPublicPhoto(soupPhoto);
  assert.equal(await (await connection.loadPublicPhoto(cachedPhoto)).text(),"cached");
  assert.deepEqual(requests,["publicCatalog"]);
  pending.resolve(response({ok:false,status:503,reason:"driveUnavailable"}));
  await assert.rejects(catalog,{reason:"driveUnavailable"});
  assert.equal((await uncached).size,3);
  assert.deepEqual(requests,["publicCatalog","publicImage"]);
});

test("guest photos are lazy, deduplicated and reused after a refresh, and only cataloged assets are requested",async()=>{
  const requests=[], stored=new Map([
    [`${frontend}?public-recipe-photo=${soupPhoto.key}`, new Response(new Blob(["old original"]))]
  ]);
  const caches={open:async()=>({
    match:async key=>stored.get(key)?.clone(),
    put:async (key,photo)=>{stored.set(key,photo);},
    keys:async()=>[...stored.keys()]
  })};
  const setup={appsScriptUrl,caches,fetchImpl:async(url,options)=>{
    assert.equal(url,appsScriptUrl);
    assert.equal(options.credentials,"omit");
    const request=JSON.parse(options.body);
    requests.push(request);
    if(request.action==="publicCatalog") {
      return ok(publicCatalog([{...soup,image_paths:[soupPhoto.name,"unlisted.png","../private.png"]}]));
    }
    assert.deepEqual(request,{action:"publicImage",recipeId:soup.id,name:soupPhoto.name,key:soupPhoto.key});
    return ok(photoBytes);
  }};
  const {recipes}=page(setup);
  await recipes.initManaged();
  assert.deepEqual(requests,[{action:"publicCatalog",snapshotVersion:null}]);
  assert.equal(recipes.canLoadRecipeImage(soup.id,soupPhoto.name),true);
  assert.equal(recipes.canLoadRecipeImage(soup.id,"unlisted.png"),false);
  assert.equal(await recipes.loadRecipeImage(soup.id,"unlisted.png"),"");
  assert.equal(await recipes.loadRecipeImage(soup.id,"../private.png"),"");
  const [first,second]=await Promise.all([
    recipes.loadRecipeImage(soup.id,soupPhoto.name),
    recipes.loadRecipeImage(soup.id,soupPhoto.name)
  ]);
  assert.match(first,/^blob:/);
  assert.equal(second,first);
  assert.equal(recipes.imageSource(soup.id,soupPhoto.name),first);
  recipes.disconnectDrive();
  const refreshed=page(setup);
  await refreshed.recipes.initManaged();
  assert.match(await refreshed.recipes.loadRecipeImage(soup.id,soupPhoto.name),/^blob:/);
  assert.deepEqual(requests.map(request=>request.action),["publicCatalog","publicImage","publicCatalog"]);
  refreshed.recipes.disconnectDrive();
});

test("the Google redirect signs in on the original cookbook route and saves the session across tabs",async()=>{
  const calls=[];
  const expiresAt=Date.now()+60000;
  const setup={appsScriptUrl,fetchImpl:async(url,options)=>{
    assert.equal(url,appsScriptUrl);
    assert.equal(options.method,"POST");
    assert.equal(options.headers["Content-Type"],"text/plain;charset=UTF-8");
    assert.equal(options.redirect,"follow");
    assert.equal(options.credentials,"omit");
    const data=JSON.parse(options.body);
    calls.push(data);
    if(data.action==="start") return ok({url:scriptLoginURL(frontend)});
    if(data.action==="exchange") return ok({token,expiresAt,actor:{sub:"contributor-account",email:"contributor@example.com",role:"writer"},
      preferences:{preferences:null},overlay:{recipes:[{id:soup.id,canModify:true}],drafts:[]}});
    if(data.action==="publicCatalog") return ok(publicCatalog());
    if(data.action==="background") return response({ok:false,status:404});
    assert.equal(data.action,"logout");
    return response({ok:true});
  }};
  const initial=page({...setup,hash:"#/add/import"});
  await initial.connection.start();
  const authorization=new URL(initial.navigations[0]);
  assert.equal(authorization.origin,"https://accounts.google.com");
  assert.equal(authorization.searchParams.get("redirect_uri"),frontend);
  const search=`?${new URLSearchParams({code:googleCode,state:googleState,scope:"openid email profile"})}`;
  const views=[];
  const callback=page({...setup,search,hash:"",sessionStorage:initial.sessionStorage,localStorage:initial.localStorage,
    render:view=>views.push(view)});
  await callback.app.init();
  assert.equal(callback.location.href,`${frontend}#/add/import`);
  assert.equal(views.at(-1).canAdd,true);
  const exchange=calls.find(call=>call.action==="exchange");
  assert.deepEqual(exchange,{action:"exchange",state:googleState,code:googleCode,verifier:exchange.verifier,bootstrap:true});
  assert.equal(calls[0].challenge,createHash("sha256").update(exchange.verifier).digest("base64url"));
  assert.equal(callback.connection.takeHandoff(),null);
  const newTab=page({...setup,localStorage:initial.localStorage});
  assert.equal(newTab.connection.load().token,token);
  assert.equal(newTab.connection.load().expiresAt,expiresAt);
  assert.equal(page({sessionStorage:initial.sessionStorage,localStorage:initial.localStorage}).connection.load(),null);
  await newTab.connection.logout(token);
  assert.equal(callback.connection.load(),null);
  assert.deepEqual(calls.map(call=>call.action).sort(),["background","exchange","logout","publicCatalog","start"]);
});

test("Apps Script sign-in requires Google to return to the cookbook homepage",async()=>{
  const {connection,navigations}=page({appsScriptUrl,fetchImpl:async()=>ok({url:scriptLoginURL(appsScriptUrl)})});
  await assert.rejects(connection.start(),/open the hosted cookbook/i);
  assert.deepEqual(navigations,[]);
});

test("the Apps Script callback clears the query on cancelled or invalid sign-in",async()=>{
  const setup={appsScriptUrl,fetchImpl:async(_url,options)=>{
    assert.equal(JSON.parse(options.body).action,"start");
    return ok({url:scriptLoginURL(frontend)});
  }};
  const cases=[
    {query:{state:googleState,error:"access_denied"},message:/declined|cancelled/i},
    {query:{state:"w".repeat(43),code:googleCode},message:/expired/i},
    {query:[["state",googleState],["code",googleCode],["code",googleCode]],message:/expired/i},
    {query:{state:googleState,code:googleCode},message:/expired/i,newTab:true}
  ];
  for(const {query,message,newTab} of cases) {
    const initial=page({...setup,hash:"#/settings"});
    await initial.connection.start();
    const callback=page({...setup,search:`?${new URLSearchParams(query)}`,hash:"",
      sessionStorage:newTab?storage():initial.sessionStorage});
    assert.match(callback.connection.takeHandoff().error,message);
    assert.equal(callback.location.href,`${frontend}${newTab?"#/":"#/settings"}`);
    assert.equal(callback.connection.takeHandoff(),null);
    assert.equal(callback.connection.load(),null);
  }
});

test("Apps Script writers publish new recipes directly and admins send the reviewed revision for legacy drafts",async()=>{
  const calls=[];
  const draft={id:"stew",title:"Stew",pending:true,pendingRevision:"reviewed-revision",canModify:true};
  const {recipes}=page({appsScriptUrl,fetchImpl:async(url,options)=>{
    assert.equal(url,appsScriptUrl);
    const data=JSON.parse(options.body);
    if(data.action==="publicCatalog") return ok(publicCatalog([],[]));
    assert.equal(data.token,token);
    calls.push(data);
    if(data.action==="list") return response({ok:true,data:{recipes:[draft],settings:{}}});
    if(data.action==="update") return response({ok:true,data:{...draft,title:data.recipe.title}});
    if(data.action==="create") return ok({...data.recipe,canModify:true});
    if(data.action==="publish") return ok({id:draft.id,title:draft.title,canModify:true});
    if(data.action==="remove") return response({ok:true,data:{publishedChanged:false,recipe:{id:draft.id,title:"Published stew",canModify:true}}});
    assert.fail(`Unexpected operation ${data.action}`);
  }});
  const [loaded]=await recipes.initManaged({token,actor:{role:"writer"}});
  const created=await recipes.save({id:"new",title:"New public recipe"});
  assert.equal(created.pending,undefined);
  assert.equal(recipes.canModifyRecipe(created),true);
  await assert.rejects(recipes.publishRecipe(loaded),{status:403});
  const updated=await recipes.save({...loaded,title:"My latest stew"});
  assert.equal(updated.pending,true);
  const restored=await recipes.remove(loaded.id);
  assert.equal(restored.title,"Published stew");
  assert.deepEqual(calls.at(-1),{action:"remove",token,id:draft.id,pendingRevision:draft.pendingRevision});
  assert.equal(recipes.getCache().find(recipe=>recipe.id===loaded.id).pending,undefined);
  const [reviewed]=await recipes.initManaged({token,actor:{role:"admin"}});
  assert.equal((await recipes.publishRecipe(reviewed)).pending,undefined);
  assert.equal(calls.at(-1).revision,reviewed.pendingRevision);
  assert.equal(recipes.getCache().find(recipe=>recipe.id===reviewed.id).pending,undefined);
});

test("a published deletion removes the recipe and its photos from the next cached view",async()=>{
  const second={...soup,id:"stew",title:"Stew"};
  const secondPhoto={...soupPhoto,recipeId:second.id};
  const snapshot={...publicCatalog([soup,second],[soupPhoto,secondPhoto]),snapshotVersion:"v".repeat(43),catalogRevision:"a:before"};
  const updated=publicCatalog([second],[secondPhoto]);
  let published=snapshot;
  const setup={appsScriptUrl,localStorage:storage(),fetchImpl:async(_url,options)=>{
    const request=JSON.parse(options.body);
    if(request.action==="publicCatalog") {
      assert.equal(request.snapshotVersion,null);
      return ok(published);
    }
    if(request.action==="list") return ok({recipes:[{...soup,canModify:true},second],settings:{}});
    assert.deepEqual(request,{action:"remove",token,id:soup.id,pendingRevision:null});
    published=updated;
    return ok({publishedChanged:true,recipe:null});
  }};
  const {connection,recipes}=page(setup);
  await recipes.initManaged({token,actor:{role:"writer"}});
  await recipes.remove(soup.id);
  assert.deepEqual(Array.from(recipes.getCache(),recipe=>recipe.id),[second.id]);
  assert.deepEqual(plain(connection.cachedPublicCatalog()),updated);
  const refreshed=page(setup).recipes;
  const loading=refreshed.initManaged();
  assert.deepEqual(Array.from(refreshed.getCache(),recipe=>recipe.id),[second.id]);
  assert.deepEqual(Array.from(await loading,recipe=>recipe.id),[second.id]);
});

test("an interrupted deletion requires a retry and confirms that a missing Drive recipe is gone from public view",async()=>{
  let attempts=0, published=true;
  const requests=[];
  const {recipes}=page({appsScriptUrl,fetchImpl:async(_url,options)=>{
    const {action}=JSON.parse(options.body);
    requests.push(action);
    if(action==="publicCatalog") return ok(published?publicCatalog():publicCatalog([],[]));
    if(action==="list") return ok({recipes:[{...soup,canModify:true}],settings:{}});
    assert.equal(action,"remove");
    if(++attempts===1) return new Response(null,{status:502});
    return response({ok:false,status:404,reason:"recipeNotFound"});
  }});
  await recipes.initManaged({token,actor:{role:"writer"}});
  await assert.rejects(recipes.remove(soup.id),{reason:"recipeRemovalUnconfirmed"});
  assert.deepEqual(requests,["publicCatalog","list","remove"]);
  await assert.rejects(recipes.remove(soup.id),{reason:"recipeNotFound"});
  assert.equal(recipes.getCache()[0].id,soup.id);
  published=false;
  await recipes.remove(soup.id);
  assert.deepEqual(requests.slice(3),["remove","publicCatalog","remove","publicCatalog"]);
  assert.equal(recipes.getCache().length,0);
});

test("Apps Script contributors request public photos without credentials and legacy draft photos with credentials",async()=>{
  const actions=[];
  const {name,key}=soupPhoto;
  const {recipes}=page({appsScriptUrl,fetchImpl:async(url,options)=>{
    assert.equal(url,appsScriptUrl);
    const data=JSON.parse(options.body);
    actions.push(data);
    if(data.action==="publicCatalog") return ok(publicCatalog());
    if(data.action==="list") return ok({recipes:[
      {...soup,canModify:true},
      {id:"draft",title:"Salad",pending:true,image_paths:[name]}
    ],settings:{}});
    return ok(photoBytes);
  }});
  await recipes.initManaged({token,actor:{role:"writer"}});
  assert.deepEqual(actions,[{action:"publicCatalog",snapshotVersion:null},{action:"list",token}]);
  assert.match(await recipes.loadRecipeImage(soup.id,name),/^blob:/);
  assert.match(await recipes.loadRecipeImage("draft",name),/^blob:/);
  assert.deepEqual(actions.slice(2),[
    {action:"publicImage",recipeId:soup.id,name,key},
    {action:"image",token,id:"draft",name}
  ]);
  recipes.disconnectDrive();
});

test("Apps Script contributors can rate a shared recipe they cannot edit or remove",async()=>{
  const actions=[];
  const {recipes}=page({appsScriptUrl,fetchImpl:async(_url,options)=>{
    const request=JSON.parse(options.body);
    if(request.action==="publicCatalog") return ok(publicCatalog());
    if(request.action==="list") return ok({recipes:[soup],settings:{}});
    actions.push(request);
    return ok({...soup,rating:4.5,ratingCount:2,myRating:request.rating});
  }});
  const [shared]=await recipes.initManaged({token,actor:{role:"writer"}});
  assert.equal(recipes.canModifyRecipe(shared),false);
  assert.equal(recipes.canRateRecipe(shared),true);
  await assert.rejects(recipes.save({...shared,canModify:true,title:"Changed"}),{status:403});
  await assert.rejects(recipes.remove(shared.id),{status:403});
  const rated=await recipes.rate(shared.id,5);
  assert.equal(rated.rating,4.5);
  assert.equal(rated.ratingCount,2);
  assert.equal(rated.myRating,5);
  assert.equal(recipes.getCache().find(recipe=>recipe.id===shared.id).myRating,5);
  assert.equal(recipes.canModifyRecipe(rated),false);
  assert.deepEqual(actions,[{action:"rate",token,id:shared.id,rating:5}]);
});

test("redirect-only sign-in returns to recipe import with browser cookies disabled",async()=>{
  const startup = page({hash:"#/add/import"});
  await startup.connection.start();
  const [navigation] = startup.navigations;
  const target = new URL(navigation);
  assert.equal(target.origin,backend);
  assert.equal(target.pathname,"/auth/start");
  const calls = [];
  const returning = page({hash:`#auth=${code}`,sessionStorage:startup.sessionStorage,fetchImpl:async(url,settings)=>{
    calls.push({url,settings});
    return response({token,expiresAt:Date.now()+60000,actor:{email:"ordinary@gmail.com",role:"reader"}});
  }});
  const handoff = returning.connection.takeHandoff();
  assert.equal(handoff.code,code);
  assert.equal(target.searchParams.get("challenge"),createHash("sha256").update(handoff.verifier).digest("base64url"));
  assert.equal(returning.location.hash,"#/add/import");
  assert.equal(returning.connection.takeHandoff(),null);
  await returning.connection.exchange(handoff);
  assert.equal(calls[0].url,`${backend}/auth/exchange`);
  assert.equal(calls[0].settings.credentials,"omit");
  assert.equal(calls[0].settings.redirect,"error");
  assert.deepEqual(JSON.parse(calls[0].settings.body),plain(handoff));
  assert.equal(page({sessionStorage:startup.sessionStorage}).connection.load().token,token);
});

test("denied consent and lost original tab remove the handoff fragment without sending a request",async()=>{
  const startup = page();
  await startup.connection.start();
  const denied = page({hash:"#auth_error=denied",sessionStorage:startup.sessionStorage});
  assert.match(denied.connection.takeHandoff().error,/declined|cancelled/i);
  assert.equal(denied.location.hash,"#/recipe/a%20b");
  const otherTab = page({hash:`#auth=${code}`});
  assert.match(otherTab.connection.takeHandoff().error,/expired/i);
  assert.equal(otherTab.location.hash,"#/");
});

test("managed guests load recipes and photos without authorization and cannot change shared recipes",async()=>{
  const requests = [];
  const localStorage = storage();
  localStorage.setItem = () => { throw new Error("Local storage writes are blocked"); };
  const {recipes} = page({localStorage,fetchImpl:async(url,options)=>{
    requests.push({url,options});
    return response({
      recipes:[{id:"soup lunch",title:"Soup",image_paths:["lunch photo.jpg"],canModify:true}],
      settings:{categories:["Lunch"]}
    });
  }});
  assert.deepEqual(plain(recipes.getCache()),[]);
  const [shared] = await recipes.initManaged();
  assert.equal(shared.title,"Soup");
  assert.equal(recipes.getCookbookSettings().categories.includes("Lunch"),true);
  assert.equal(recipes.imageSource(shared.id,"lunch photo.jpg"),`${backend}/api/recipes/soup%20lunch/image?name=lunch+photo.jpg`);
  assert.equal(recipes.imageSource(shared.id,"another.jpg"),"");
  assert.equal(recipes.canCreateRecipe(),false);
  assert.equal(recipes.canModifyRecipe(shared),false);
  assert.equal(recipes.canRateRecipe(shared),false);
  assert.equal(recipes.canManageCookbook(),false);
  await assert.rejects(recipes.save({id:"new",title:"New recipe"}),{status:403});
  await assert.rejects(recipes.save({...shared,title:"Changed"}),{status:403});
  await assert.rejects(recipes.rate(shared.id,5),{status:403});
  await assert.rejects(recipes.remove(shared.id),{status:403});
  await assert.rejects(recipes.saveCookbookSettings({}));
  assert.equal(requests.length,1);
  assert.equal(requests[0].url,`${backend}/api/cookbook`);
  assert.equal(requests[0].options.credentials,"omit");
  assert.equal(Object.hasOwn(requests[0].options.headers,"Authorization"),false);
});

test("starting a guest catalog clears signed-in recipes and permissions before loading the public copy",async()=>{
  const {recipes} = page({fetchImpl:async(_url,{headers})=>response({
    recipes:headers.Authorization
      ? [{id:"shared",title:"Shared",author:"writer@example.com",canModify:true}]
      : [{id:"shared",title:"Shared",canModify:false}],
    settings:{}
  })});
  const [sessionRecipe] = await recipes.initManaged({token,actor:{role:"writer"}});
  assert.equal(recipes.canModifyRecipe(sessionRecipe),true);
  const guest = recipes.initManaged();
  assert.deepEqual(plain(recipes.getCache()),[]);
  assert.equal(recipes.canCreateRecipe(),false);
  const [publicRecipe] = await guest;
  assert.equal(publicRecipe.author,undefined);
  assert.equal(recipes.canModifyRecipe(publicRecipe),false);
});

test("managed reader loads and forgets shared recipes, while device-only recipes remain editable",async()=>{
  const localStorage = storage();
  localStorage.setItem("lecoookboook.recipes.v1",JSON.stringify([{id:"local",title:"Local"},{id:"old-shared",title:"Legacy cache"}]));
  localStorage.setItem("lecoookboook.local-recipes.v1",JSON.stringify({ids:["local"],reconciled:true}));
  const requests = [];
  const {recipes} = page({localStorage,fetchImpl:async(url,options)=>{
    requests.push({url,options});
    return response({recipes:[{id:"shared",title:"Shared",canModify:false}],settings:{}});
  }});
  assert.equal(recipes.getCache().some(recipe=>recipe.id==="old-shared"),false);
  const shared = await recipes.initManaged({token,actor:{role:"reader"}});
  assert.equal(recipes.canCreateRecipe(),false);
  assert.equal(recipes.canModifyRecipe(shared.find(recipe=>recipe.id==="shared")),false);
  assert.equal(recipes.canRateRecipe(shared.find(recipe=>recipe.id==="shared")),false);
  assert.equal(requests[0].options.headers.Authorization,`Bearer ${token}`);
  recipes.disconnectDrive();
  assert.equal(recipes.getCache().some(recipe=>recipe.id==="shared"),false);
  assert.equal(recipes.canModifyRecipe(recipes.getCache().find(recipe=>recipe.id==="local")),true);
  await recipes.save({id:"local",title:"Edited locally"});
  assert.equal(recipes.getCache().find(recipe=>recipe.id==="local").title,"Edited locally");
  assert.equal(requests.length,1);
});

const recipeSaveIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

test("an interrupted recipe save confirms its Drive commit while another recipe saves independently",async()=>{
  let time=Date.now(), saved, writeSignal, saveId, receiptChecks=0;
  const requests=[];
  const firstWrite=Promise.withResolvers();
  const originalSoup={...soup,schema_version:3,category:"Uncategorized",canModify:true};
  const photo="AQID";
  const {recipes,document}=page({appsScriptUrl,now:()=>time,fetchImpl:async(_url,options)=>{
    const request=JSON.parse(options.body);
    requests.push(request);
    if(request.action==="publicCatalog") return ok(publicCatalog([],[]));
    assert.equal(request.token,token);
    if(request.action==="list") return ok(publicCatalog([originalSoup],[]));
    if(request.action==="confirmSave") {
      assert.deepEqual(request,{action:"confirmSave",token,id:"tagine",saveId});
      if(++receiptChecks===1) return response({ok:false,status:503,reason:"busy",message:"The recipe is still saving."});
      return ok(saved);
    }
    assert.match(request.saveId,recipeSaveIdPattern);
    if(request.action==="update") {
      assert.equal(request.id,originalSoup.id);
      assert.notEqual(request.saveId,saveId);
      return ok(request.recipe);
    }
    assert.equal(request.action,"create");
    saveId=request.saveId;
    const {pot_count,...content}=request.recipe;
    saved={...content,title:content.title.trim(),canModify:true,rating:5,
      ingredients:[{name:"Lamb",quantity:"500 g",tags:["Meat"]}],
      image_paths:[`image-${createHash("sha256").update(photo).digest("base64url")}.jpg`]};
    assert.equal(pot_count,null);
    writeSignal=options.signal;
    return new Promise((_resolve,reject)=>{
      writeSignal.addEventListener("abort",()=>reject(writeSignal.reason),{once:true});
      firstWrite.resolve();
    });
  }});
  await recipes.initManaged({token,actor:{role:"writer"}});
  requests.length=0;
  const draft={id:"tagine",title:" Tagine ",pot_count:null,ingredients:[{name:"Lamb",quantity:"500 g",ingredient:{tags:["Meat"]}}],
    steps:[{action:"Brown the lamb"}],image_paths:[`data:image/jpeg;base64,${photo}`]};
  let checks=0;
  const saving=recipes.save(draft,{onConfirming:()=>checks++});
  await Promise.race([firstWrite.promise,saving]);
  const editedSoup=plain(await recipes.save({...originalSoup,title:"Edited soup"}));
  assert.equal(editedSoup.title,"Edited soup");
  assert.deepEqual(plain(recipes.getCache()),[editedSoup]);
  time+=60000;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(writeSignal.aborted,false);
  time+=31000;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(writeSignal.aborted,true);
  assert.deepEqual(plain(await saving),saved);
  assert.deepEqual(plain(recipes.getCache()),[saved,editedSoup]);
  assert.deepEqual(requests.map(request=>request.action),["create","update","confirmSave","confirmSave"]);
  assert.equal(checks,1);
});

test("publication retry checks the original save receipt without resending the recipe",async()=>{
  const draft={id:"tagine",title:"Tagine",ingredients:[],steps:[{action:"Brown the lamb"}],image_paths:[]};
  for(const interrupted of [false,true]) {
    let saveId,saved;
    let confirmation="failed";
    const calls=[];
    const publicationFailure=()=>response({ok:false,status:503,reason:"catalogRefreshFailed",savedRecipe:saved});
    const {recipes}=page({appsScriptUrl,fetchImpl:async(_url,options)=>{
      const request=JSON.parse(options.body);
      if(request.action==="publicCatalog"||request.action==="list") return ok(publicCatalog([],[]));
      calls.push(request.action);
      if(request.action==="confirmSave") {
        assert.deepEqual(request,{action:"confirmSave",token,id:draft.id,saveId});
        if(confirmation==="failed") return publicationFailure();
        return ok(confirmation==="missing"?null:saved);
      }
      assert.equal(request.action,"create");
      assert.equal(saveId,undefined,"Publication retry must not upload again.");
      assert.match(request.saveId,recipeSaveIdPattern);
      saveId=request.saveId;
      saved={...request.recipe,canModify:true};
      return interrupted?new Response("Connection lost before the recipe result arrived"):publicationFailure();
    }});
    await recipes.initManaged({token,actor:{role:"writer"}});
    await assert.rejects(recipes.save(draft),error=>
      error.reason==="catalogRefreshFailed"&&error.saveId===saveId&&error.savedRecipe.id===draft.id);
    assert.deepEqual(plain(recipes.getCache()),[]);

    confirmation="missing";
    const retry={saveId,publicationRetry:true};
    await assert.rejects(recipes.save(draft,retry),{reason:"publicationRecipeMissing",saveId});
    confirmation="ready";
    assert.equal((await recipes.save(draft,retry)).id,draft.id);
    assert.deepEqual(calls,interrupted?["create","confirmSave","confirmSave","confirmSave"]:["create","confirmSave","confirmSave"]);
  }
});

test("retrying an unconfirmed save checks the same operation before uploading again",async()=>{
  let saveId, saved, commitVisible=false;
  const requests=[];
  const draft={id:"tagine",title:"Tagine",ingredients:[],steps:[{action:"Brown the lamb"}],image_paths:[]};
  const {recipes}=page({appsScriptUrl,fetchImpl:async(_url,options)=>{
    const request=JSON.parse(options.body);
    requests.push(request);
    if(request.action==="publicCatalog"||request.action==="list") return ok(publicCatalog([],[]));
    if(request.action==="confirmSave") {
      assert.deepEqual(request,{action:"confirmSave",token,id:draft.id,saveId});
      return ok(commitVisible?saved:null);
    }
    assert.equal(request.action,"create");
    assert.equal(saveId,undefined,"A retry of the same confirmed operation must not upload again");
    assert.match(request.saveId,recipeSaveIdPattern);
    saveId=request.saveId;
    saved={...request.recipe,canModify:true};
    return new Response("Connection lost before the recipe result arrived");
  }});
  await recipes.initManaged({token,actor:{role:"writer"}});
  requests.length=0;
  let firstError;
  await assert.rejects(recipes.save(draft),error=>{
    firstError=error;
    assert.equal(error.reason,"recipeSaveUnconfirmed");
    assert.equal(error.saveId,saveId);
    return true;
  });
  assert.deepEqual(plain(recipes.getCache()),[]);
  assert.deepEqual(requests.map(request=>request.action),["create","confirmSave"]);

  commitVisible=true;
  assert.deepEqual(plain(await recipes.save(draft,{saveId:firstError.saveId})),saved);
  assert.deepEqual(plain(recipes.getCache()),[saved]);
  assert.deepEqual(requests.map(request=>request.action),["create","confirmSave","confirmSave"]);
});

test("retrying a save after an Apps Script error resends the same operation when no commit is found",async()=>{
  let saveId, saved;
  const activity=[];
  const draft={id:"tagine",title:"Tagine",ingredients:[],steps:[{action:"Brown the lamb"}],image_paths:[]};
  const {recipes}=page({appsScriptUrl,fetchImpl:async(_url,options)=>{
    const request=JSON.parse(options.body);
    if(request.action==="publicCatalog"||request.action==="list") return ok(publicCatalog([],[]));
    activity.push(request.action);
    if(request.action==="confirmSave") {
      assert.deepEqual(request,{action:"confirmSave",token,id:draft.id,saveId});
      return ok(null);
    }
    assert.equal(request.action,"create");
    if(saveId===undefined) {
      assert.match(request.saveId,recipeSaveIdPattern);
      saveId=request.saveId;
      return response({ok:false,status:500,reason:"cookbookUnavailable",message:"The cookbook could not complete this request."});
    }
    assert.equal(request.saveId,saveId);
    saved={...request.recipe,canModify:true};
    return ok(saved);
  }});
  await recipes.initManaged({token,actor:{role:"writer"}});
  await assert.rejects(recipes.save(draft),error=>{
    assert.equal(error.reason,"cookbookUnavailable");
    assert.equal(error.saveId,saveId);
    return true;
  });
  assert.deepEqual(activity,["create","confirmSave"]);

  const result=await recipes.save(draft,{saveId,onWriting:()=>activity.push("uploading")});
  assert.deepEqual(plain(result),saved);
  assert.deepEqual(activity,["create","confirmSave","confirmSave","uploading","create"]);
});

test("an ID conflict without a matching save operation stays a conflict",async()=>{
  let saveId;
  const requests=[];
  const draft={id:"tagine",title:"Tagine",ingredients:[],steps:[{action:"Brown the lamb"}],image_paths:[]};
  const {recipes}=page({appsScriptUrl,fetchImpl:async(_url,options)=>{
    const request=JSON.parse(options.body);
    requests.push(request);
    if(request.action==="publicCatalog"||request.action==="list") return ok(publicCatalog([],[]));
    if(request.action==="confirmSave") {
      assert.deepEqual(request,{action:"confirmSave",token,id:draft.id,saveId});
      return ok(null);
    }
    assert.equal(request.action,"create");
    assert.match(request.saveId,recipeSaveIdPattern);
    saveId=request.saveId;
    return response({ok:false,status:409,reason:"recipeAlreadyExists",message:"A recipe with this ID already exists."});
  }});
  await recipes.initManaged({token,actor:{role:"writer"}});
  requests.length=0;
  await assert.rejects(recipes.save(draft),{status:409,reason:"recipeAlreadyExists"});
  assert.deepEqual(plain(recipes.getCache()),[]);
  assert.deepEqual(requests.map(request=>request.action),["create","confirmSave"]);
});

test("managed save uses explicit create and update routes and preserves backend authorization errors",async()=>{
  const requests = [];
  const {recipes} = page({fetchImpl:async(url,options)=>{
    requests.push([new URL(url).pathname,options.method]);
    if(options.method==="GET") return response({recipes:[],settings:{}});
    if(options.method==="POST") return response({...JSON.parse(options.body),canModify:true});
    return new Response(JSON.stringify({reason:"recipeOwnedByAnotherAuthor",message:"Only the creator can change this recipe."}),{status:403});
  }});
  await recipes.initManaged({token,actor:{role:"writer"}});
  const created = await recipes.save({id:"new recipe",title:"New recipe"});
  assert.equal(recipes.canModifyRecipe(created),true);
  await assert.rejects(recipes.save({...created,title:"Edited"}),{status:403,reason:"recipeOwnedByAnotherAuthor"});
  assert.deepEqual(requests,[["/api/cookbook","GET"],["/api/recipes","POST"],["/api/recipes/new%20recipe","PUT"]]);
});

const neonBackendUrl = "https://cookbook-api.neon.example";
const neonSoup = {...soup,contentVersion:"1",image_paths:["https://photos.example/soup.webp"],
  coverThumbnail:"https://photos.example/soup-cover.webp"};
const neonSalad = {id:"salad",title:"Salad",canModify:false,contentVersion:"1"};
const showManifest = (revision,recipes) => ({revision,settings:{},entries:recipes.map(
  ({id,contentVersion:version})=>({id,version}))});

test("Neon hydrates changed recipes once, removes only published deletions, and skips unchanged batches", async()=>{
  const requests = [];
  const localStorage = storage();
  localStorage.setItem("lecoookboook.managed-local-recipes.v1",JSON.stringify([{id:"my-copy",title:"Device recipe"}]));
  let published = [neonSoup,neonSalad], revision = "1";
  const {recipes,connection} = page({neonBackendUrl,localStorage,fetchImpl:async(url,options)=>{
    const {pathname,searchParams} = new URL(url);
    const cached = searchParams.get("revision");
    const body = options.body && JSON.parse(options.body);
    requests.push([pathname,cached,body]);
    assert.equal(new URL(url).origin,neonBackendUrl);
    assert.deepEqual(plain(options.headers),{...body&&{"Content-Type":"application/json"}});
    if(pathname==="/api/catalog/manifest") {
      return response(cached===revision?{revision,unchanged:true}:showManifest(revision,published));
    }
    assert.equal(pathname,"/api/catalog/batch");
    assert.equal(body.revision,revision);
    return response({revision,recipes:published.filter(recipe=>body.ids.includes(recipe.id))});
  }});

  assert.deepEqual((await recipes.initManaged()).map(r=>r.id).join(","),"my-copy,soup,salad");
  assert.equal(connection.cachedPublicCatalog().recipes[0].coverThumbnail,neonSoup.coverThumbnail);
  await recipes.initManaged(null,{publicCatalog:connection.loadPublicCatalog({force:true})});
  assert.deepEqual(requests.splice(0),[
    ["/api/catalog/manifest",null,undefined],
    ["/api/catalog/batch",null,{revision:"1",ids:["soup","salad"]}],
    ["/api/catalog/manifest","1",undefined]
  ]);

  revision="2";
  published=[{...neonSoup,title:"Updated soup",contentVersion:"2"}];
  const updated=await recipes.initManaged(null,{publicCatalog:connection.loadPublicCatalog({force:true})});
  assert.deepEqual(updated.map(r=>r.title).join(","),"Device recipe,Updated soup");
  assert.deepEqual(requests,[
    ["/api/catalog/manifest","1",undefined],
    ["/api/catalog/batch",null,{revision:"2",ids:["soup"]}]
  ]);
});

test("Neon refresh retries a publication race and keeps a complete snapshot when a batch is invalid", async()=>{
  const requests = [];
  let revision = "1", race = false, corrupt = false;
  const {connection,recipes} = page({neonBackendUrl,fetchImpl:async(url,options)=>{
    const {pathname,search} = new URL(url);
    requests.push(pathname+search);
    if(pathname==="/api/catalog/manifest") {
      return response(showManifest(revision,[{...neonSoup,contentVersion:revision}]));
    }
    const body = JSON.parse(options.body);
    if(race) {
      race=false;
      revision="3";
      return new Response(JSON.stringify({reason:"catalogChanged"}),{status:409});
    }
    return response({revision:body.revision,recipes:corrupt?[]:[{...neonSoup,contentVersion:revision}]});
  }});
  await recipes.initManaged(null,{publicCatalog:connection.loadPublicCatalog({force:true})});

  revision="2";
  race=true;
  await recipes.initManaged(null,{publicCatalog:connection.loadPublicCatalog({force:true})});
  assert.equal(connection.cachedPublicCatalog().catalogRevision,"3");
  assert.deepEqual(requests.slice(-4),["/api/catalog/manifest?changes=1&revision=1","/api/catalog/batch",
    "/api/catalog/manifest?changes=1","/api/catalog/batch"]);

  revision="4";
  corrupt=true;
  await assert.rejects(recipes.initManaged(null,{publicCatalog:connection.loadPublicCatalog({force:true})}), /invalid format/);
  assert.equal(connection.cachedPublicCatalog().catalogRevision,"3");
  assert.equal(recipes.getCache()[0].contentVersion,"3");
});

test("Neon loads a small catalog inline and keeps warm revision checks when storage is full",async()=>{
  const localStorage=storage(), requests=[];
  localStorage.setItem=()=>{throw new Error("Quota exceeded");};
  const newer={...neonSoup,title:"A revised soup",contentVersion:"1",version:"2"};
  const {connection}=page({neonBackendUrl,localStorage,fetchImpl:async(url,options)=>{
    const {pathname,search,searchParams}=new URL(url);
    requests.push(pathname+search);
    if(searchParams.get("includeRecipes")==="1") {
      return response({...showManifest("1",[neonSoup]),recipes:[neonSoup]});
    }
    if(searchParams.get("revision")==="1"&&requests.length===2) return response({revision:"1",unchanged:true});
    if(searchParams.get("revision")==="1") {
      return response({revision:"2",settings:{},entries:[{id:"soup",version:"2"}],batchContentType:"text/plain"});
    }
    assert.equal(pathname,"/api/catalog/batch");
    assert.deepEqual(plain(options.headers),{"Content-Type":"text/plain"});
    assert.deepEqual(JSON.parse(options.body),{revision:"2",ids:["soup"]});
    return response({revision:"2",recipes:[newer]});
  }});
  const first=await connection.loadPublicCatalog();
  assert.equal(await connection.loadPublicCatalog(),first);
  assert.equal((await connection.loadPublicCatalog()).recipes[0].title,newer.title);
  assert.deepEqual(requests,["/api/catalog/manifest?changes=1&includeRecipes=1","/api/catalog/manifest?changes=1&revision=1",
    "/api/catalog/manifest?changes=1&revision=1","/api/catalog/batch"]);
});

test("Neon shares recent checks across tabs and applies a compact catalog delta on reload",async()=>{
  const localStorage=storage(), requests=[];
  const bread={id:"bread",title:"Fresh Bread",contentVersion:"3",version:"3",canModify:false};
  const initial=[{...neonSoup,rating:3,ratingCount:1},neonSalad];
  let time=100;
  const open=()=>page({neonBackendUrl,localStorage,now:()=>time,fetchImpl:async url=>{
    const {pathname,search}=new URL(url);
    requests.push(pathname+search);
    if(pathname==="/api/catalog/manifest") return response({...showManifest("1",initial),recipes:initial,changesSupported:true});
    if(search==="?since=1") return response({revision:"5",recipes:[bread],removed:["salad"],
      ratings:[{id:"soup",version:"4",contentVersion:"1",rating:4,ratingCount:2}],settings:{categories:["Bakes"]}});
    assert.equal(search,"?since=5");
    return response({revision:"5",unchanged:true});
  }}).connection;

  await open().loadPublicCatalog();
  const secondTab=open();
  assert.equal((await secondTab.loadPublicCatalog()).catalogRevision,"1");
  assert.equal(requests.length,1);

  const updated=await secondTab.loadPublicCatalog({force:true});
  assert.deepEqual(plain(updated.recipes),[{...neonSoup,version:"4",rating:4,ratingCount:2},bread]);
  assert.deepEqual(plain(updated.settings),{categories:["Bakes"]});
  assert.deepEqual(plain(updated.entries),[{id:"soup",version:"4"},{id:"bread",version:"3"}]);
  assert.equal(secondTab.cachedNeonCatalogAt("5"),updated);
  assert.equal(secondTab.cachedNeonCatalogAt("1"),null);

  time+=59_999;
  assert.equal((await open().loadPublicCatalog()).catalogRevision,"5");
  assert.equal(requests.length,2);
  time++;
  assert.equal((await open().loadPublicCatalog()).catalogRevision,"5");
  secondTab.invalidateNeonCatalog();
  assert.equal((await open().loadPublicCatalog()).catalogRevision,"5");
  assert.deepEqual(requests,["/api/catalog/manifest?changes=1&includeRecipes=1","/api/catalog/changes?since=1",
    "/api/catalog/changes?since=5","/api/catalog/changes?since=5"]);
});

test("Neon protects a complete cache from an invalid rating delta and handles an expired history cursor",async()=>{
  const requests=[];
  let reset=false;
  const {connection}=page({neonBackendUrl,fetchImpl:async url=>{
    const {pathname,search}=new URL(url);
    requests.push(pathname+search);
    if(pathname==="/api/catalog/changes") return response(reset ? {revision:"4",reset:true}
      : {revision:"4",recipes:[],removed:[],ratings:[{id:"soup",version:"4",contentVersion:"3",rating:5}]});
    const published=reset ? [{...neonSoup,title:"A different soup",contentVersion:"4"}] : [neonSoup];
    return response({...showManifest(reset ? "4" : "1",published),recipes:published,changesSupported:true});
  }});
  const initial=await connection.loadPublicCatalog();
  await assert.rejects(connection.loadPublicCatalog({force:true}),/invalid format/);
  assert.equal(connection.cachedPublicCatalog(),initial);
  reset=true;
  assert.equal((await connection.loadPublicCatalog({force:true})).recipes[0].title,"A different soup");
  assert.deepEqual(requests,["/api/catalog/manifest?changes=1&includeRecipes=1","/api/catalog/changes?since=1",
    "/api/catalog/changes?since=1","/api/catalog/manifest?changes=1&revision=1"]);
});

test("Neon reuses a saved recipe at its exact public version without sharing account details",async()=>{
  const requests=[];
  let published=neonSoup, revision="1";
  const {connection}=page({neonBackendUrl,fetchImpl:async(url,options)=>{
    const {pathname}=new URL(url);
    requests.push(pathname);
    if(pathname==="/api/catalog/manifest") return response({revision,settings:{},
      entries:[{id:published.id,version:published.version??published.contentVersion}]});
    assert.deepEqual(JSON.parse(options.body),{revision,ids:["soup"]});
    return response({revision,recipes:[published]});
  }});
  await connection.loadPublicCatalog();
  published={...neonSoup,version:"2",rating:5};
  revision="2";
  connection.rememberNeonRecipe({...published,canModify:true,author:"author@example.org",myRating:5});
  const publicRecipe=(await connection.loadPublicCatalog()).recipes[0];
  assert.equal(publicRecipe.rating,5);
  assert.equal(publicRecipe.canModify,false);
  assert.equal(publicRecipe.author,undefined);
  assert.equal(publicRecipe.myRating,undefined);

  published={...neonSoup,version:"4",rating:4};
  revision="4";
  connection.rememberNeonRecipe({...published,version:"3",rating:3});
  assert.equal((await connection.loadPublicCatalog()).recipes[0].rating,4);
  assert.deepEqual(requests,["/api/catalog/manifest","/api/catalog/batch","/api/catalog/manifest",
    "/api/catalog/manifest","/api/catalog/batch"]);
});

test("Neon rejects a batch with the wrong version even when the recipe ID matches",async()=>{
  const {connection}=page({neonBackendUrl,fetchImpl:async url=>{
    const {pathname}=new URL(url);
    if(pathname==="/api/catalog/manifest") return response(showManifest("3",[{...neonSoup,contentVersion:"3"}]));
    return response({revision:"3",recipes:[neonSoup]});
  }});
  await assert.rejects(connection.loadPublicCatalog(),/invalid format/);
  assert.equal(connection.cachedPublicCatalog(),null);
});

test("a confirmed Neon deletion invalidates a concurrent manifest check",async()=>{
  const requests=[];
  const old=Promise.withResolvers();
  const {connection}=page({neonBackendUrl,fetchImpl:async url=>{
    const {search,searchParams}=new URL(url);
    requests.push(search);
    if(searchParams.get("includeRecipes")==="1") {
      return response({...showManifest("1",[neonSoup,neonSalad]),recipes:[neonSoup,neonSalad]});
    }
    if(searchParams.get("revision")==="1") return old.promise;
    return response(showManifest("2",[neonSalad]));
  }});
  await connection.loadPublicCatalog();
  const loading=connection.loadPublicCatalog({force:true});
  connection.forgetPublicRecipe("soup");
  assert.deepEqual(plain(connection.cachedPublicCatalog().recipes),[neonSalad]);
  old.resolve(response({revision:"1",unchanged:true}));
  const catalog=await loading;
  assert.equal(catalog.catalogRevision,"2");
  assert.deepEqual(plain(catalog.recipes),[neonSalad]);
  assert.deepEqual(requests,["?changes=1&includeRecipes=1","?changes=1&revision=1","?changes=1"]);
});

test("Neon only retries the catalog or overlay that is behind",async()=>{
  const requests=[];
  const {connection,recipes}=page({neonBackendUrl,fetchImpl:async url=>{
    const {pathname}=new URL(url);
    requests.push(pathname);
    if(pathname==="/api/overlay") return response({catalogRevision:"2",editableIds:["soup"],drafts:[],ratings:{soup:5}});
    return response({...showManifest("2",[neonSoup]),recipes:[neonSoup]});
  }});
  const authorization={token,actor:{role:"writer"}};
  const staleOverlay={catalogRevision:"1",editableIds:[],drafts:[],ratings:{}};
  await recipes.initManaged(authorization,{publicCatalog:connection.loadPublicCatalog(),overlay:staleOverlay});
  assert.deepEqual(requests,["/api/catalog/manifest","/api/overlay"]);
  assert.equal(recipes.getCache()[0].myRating,5);

  const staleCatalog={catalogRevision:"1",recipes:[neonSoup],settings:{}};
  await recipes.initManaged(authorization,{publicCatalog:Promise.resolve(staleCatalog)});
  assert.deepEqual(requests.slice(2),["/api/overlay","/api/catalog/manifest"]);
  assert.equal(recipes.getCache()[0].myRating,5);
});

test("a stale Neon refresh leaves a rating that finished during the refresh visible",async()=>{
  const pendingOverlay=Promise.withResolvers();
  const requests=[];
  const overlay={catalogRevision:"1",editableIds:["soup"],drafts:[],ratings:{}};
  const {recipes,connection}=page({neonBackendUrl,fetchImpl:async url=>{
    const {pathname,searchParams}=new URL(url);
    requests.push(pathname);
    if(pathname==="/api/catalog/manifest") return response(searchParams.get("revision")==="1"
      ? {revision:"1",unchanged:true}
      : {...showManifest("1",[neonSoup]),recipes:[neonSoup]});
    if(pathname==="/api/overlay") return pendingOverlay.promise;
    assert.equal(pathname,"/api/recipes/soup/rating");
    return response({...neonSoup,version:"2",canModify:true,rating:5,myRating:5});
  }});
  const authorization={token,actor:{role:"writer"}};
  await recipes.initManaged(authorization,{overlay});
  const refreshing=recipes.initManaged(authorization,{publicCatalog:connection.loadPublicCatalog({force:true})});
  await recipes.rate("soup",5);
  pendingOverlay.resolve(response(overlay));
  await refreshing;
  assert.equal(recipes.getCache()[0].myRating,5);
  assert.equal(recipes.getCache()[0].contentVersion,"1");
  assert.deepEqual(requests,["/api/catalog/manifest","/api/catalog/manifest","/api/overlay","/api/recipes/soup/rating"]);
});

test("an open Neon page keeps its snapshot until reload",async()=>{
  const requests=[], views=[];
  const localStorage=storage();
  const options={hash:"#/",neonBackendUrl,localStorage,render:view=>views.push(plain(view)),fetchImpl:async url=>{
    const {pathname,searchParams}=new URL(url);
    if(pathname==="/api/visitors") return response({recorded:true});
    requests.push([pathname,searchParams.get("revision")]);
    if(searchParams.get("includeRecipes")==="1") return response({...showManifest("1",[neonSoup]),recipes:[neonSoup]});
    if(pathname==="/api/catalog/manifest") return response(showManifest("2",[neonSalad]));
    return response({revision:"2",recipes:[neonSalad]});
  }};
  const {app,document}=page(options);
  await app.init();
  document.visibilityState="hidden";
  document.dispatchEvent(new Event("visibilitychange"));
  document.visibilityState="visible";
  document.dispatchEvent(new Event("visibilitychange"));
  await nextTurn();
  assert.equal(requests.length,1);
  assert.deepEqual(views.at(-1).recipes.map(recipe=>recipe.id),["soup"]);
  await page({...options,navigationType:"reload"}).app.init();
  assert.deepEqual(views.at(-1).recipes.map(recipe=>recipe.id),["salad"]);
  assert.deepEqual(requests,[["/api/catalog/manifest",null],["/api/catalog/manifest","1"],["/api/catalog/batch",null]]);
});

test("Neon restores a session separately and applies account permissions without caching private fields", async()=>{
  const actor = {sub:"writer-account",email:"writer@example.org",role:"writer"};
  const localStorage = storage();
  localStorage.setItem("lecoookboook.neon-session.v1",JSON.stringify({
    token,origin:neonBackendUrl,expiresAt:Date.now()+60000,actor
  }));
  const requests = [];
  const overlay = Promise.withResolvers();
  const {app,connection,document,recipes} = page({neonBackendUrl,localStorage,render:()=>{},fetchImpl:async(url,options)=>{
    const {pathname} = new URL(url);
    requests.push(pathname);
    if(pathname.startsWith("/api/catalog/")||pathname==="/api/visitors") assert.equal(options.headers.Authorization,undefined);
    else assert.equal(options.headers.Authorization,`Bearer ${token}`);
    if(pathname==="/api/session") return response({actor});
    if(pathname==="/api/preferences") return response({preferences:null});
    if(pathname==="/api/visitors") return response({recorded:true});
    if(pathname==="/api/catalog/manifest") return response(showManifest("3",[neonSoup,neonSalad]));
    if(pathname==="/api/catalog/batch") return response({revision:"3",recipes:[neonSoup,neonSalad]});
    if(pathname==="/api/overlay") return overlay.promise;
    throw new Error(`Unexpected request ${pathname}`);
  }});
  const signInButton = {};
  const status = {};
  const defaultElement = document.getElementById;
  document.getElementById = id => id === "drive-auth" ? signInButton : id === "drive-status" ? status : defaultElement(id);
  const startup = app.init();
  await nextTurn();
  assert.equal(signInButton.textContent, "Signed in");
  assert.equal(signInButton.disabled, true);
  assert.equal(status.textContent, "Signed in as writer@example.org (writer).");
  assert.equal(recipes.canModifyRecipe({id:"soup"}), false);
  overlay.resolve(response({catalogRevision:"3",editableIds:["soup"],drafts:[],ratings:{salad:4}}));
  await startup;

  assert.equal(requests.filter(path=>path==="/api/catalog/manifest").length,1);
  assert.equal(requests.filter(path=>path==="/api/catalog/batch").length,1);
  assert.ok(requests.includes("/api/overlay"));
  assert.equal(recipes.canModifyRecipe({id:"soup"}),true);
  assert.equal(recipes.canModifyRecipe({id:"salad"}),false);
  assert.equal(signInButton.textContent, "Sign out");
  assert.equal(signInButton.disabled, false);
  assert.equal(recipes.canRateRecipe({id:"salad"}),true);
  assert.equal(recipes.getCache().find(recipe=>recipe.id==="salad").myRating,4);
  assert.equal(connection.cachedPublicCatalog().recipes.some(recipe=>recipe.canModify||recipe.myRating),false);
});

test("Neon session bootstrap validates a warm public catalog in the same request", async()=>{
  const actor = {sub:"writer-account",email:"writer@example.org",role:"writer"};
  const localStorage = storage();
  localStorage.setItem("lecoookboook.neon-session.v1",JSON.stringify({
    token,origin:neonBackendUrl,expiresAt:Date.now()+60000,actor
  }));
  localStorage.setItem("lecoookboook.neon-public-catalog.v1",JSON.stringify({
    origin:neonBackendUrl,...showManifest("3",[neonSoup]),recipes:[neonSoup]
  }));
  const requests = [];
  const {app,recipes,inventory} = page({neonBackendUrl,localStorage,render:()=>{},fetchImpl:async(url,options)=>{
    const {pathname,search} = new URL(url);
    if(pathname==="/api/visitors") return response({recorded:true});
    requests.push(pathname+search);
    assert.equal(options.headers.Authorization,`Bearer ${token}`);
    if(pathname==="/api/session") return response({actor,preferences:{preferences:{defaultServings:6}},
      overlay:{catalogRevision:"3",editableIds:["soup"],drafts:[],ratings:{soup:5}}});
    throw new Error(`Unexpected request ${pathname}`);
  }});
  await app.init();
  assert.deepEqual(requests,["/api/session?bootstrap=1"]);
  assert.equal(inventory.getSettings().defaultServings,6);
  assert.equal(recipes.getCache()[0].myRating,5);
  assert.equal(recipes.canModifyRecipe({id:"soup"}),true);
});

test("Neon sends the editor's version on update and deletion", async()=>{
  const requests = [];
  const {recipes} = page({neonBackendUrl,fetchImpl:async(url,options)=>{
    const {pathname} = new URL(url);
    const body = options.body && JSON.parse(options.body);
    if(pathname==="/api/catalog/manifest") return response(showManifest("3",[{...neonSoup,contentVersion:"3"}]));
    if(pathname==="/api/catalog/batch") return response({revision:"3",recipes:[{...neonSoup,contentVersion:"3"}]});
    if(pathname==="/api/overlay") return response({catalogRevision:"3",editableIds:["soup"],drafts:[],ratings:{}});
    assert.equal(pathname,"/api/recipes/soup");
    requests.push([options.method,body]);
    if(options.method==="PUT") {
      return new Response(JSON.stringify({reason:"recipeConflict",message:"This recipe changed."}),{status:409});
    }
    if(requests.length===2) return new Response("Connection lost before the removal receipt arrived");
    return response({publishedChanged:true,recipe:null});
  }});
  await recipes.initManaged({token,actor:{role:"writer"}});
  await assert.rejects(recipes.save({...neonSoup,title:"Unsynced edit"}),{status:409,reason:"recipeConflict"});
  assert.equal(recipes.getCache()[0].title,neonSoup.title);
  await assert.rejects(recipes.remove("soup",{contentVersion:"2",pendingRevision:null}),{reason:"recipeRemovalUnconfirmed"});
  assert.equal(recipes.getCache()[0].title,neonSoup.title);
  await recipes.remove("soup",{contentVersion:"2",pendingRevision:null});
  assert.equal(requests[0][1].contentVersion,"1");
  assert.match(requests[0][1].saveId,recipeSaveIdPattern);
  assert.equal(requests[0][1].coverThumbnail,undefined);
  assert.equal(requests[1][1].contentVersion,"2");
  assert.equal(requests[1][1].saveId,requests[2][1].saveId);
});

test("Neon does not turn a new recipe into an edit or check a definitive create conflict", async()=>{
  const writes = [];
  const {recipes} = page({neonBackendUrl,fetchImpl:async(url,options)=>{
    const {pathname} = new URL(url);
    if(pathname==="/api/catalog/manifest") return response(showManifest("3",[neonSoup]));
    if(pathname==="/api/catalog/batch") return response({revision:"3",recipes:[neonSoup]});
    if(pathname==="/api/overlay") return response({catalogRevision:"3",editableIds:["soup"],drafts:[],ratings:{}});
    writes.push([pathname,options.method]);
    return new Response(JSON.stringify({reason:"recipeAlreadyExists"}),{status:409});
  }});
  await recipes.initManaged({token,actor:{role:"writer"}});
  await assert.rejects(recipes.save({id:"soup",title:"New soup"}),{status:409,reason:"recipeAlreadyExists"});
  assert.deepEqual(writes,[["/api/recipes","POST"]]);
  assert.equal(recipes.getCache()[0].title,neonSoup.title);
});

test("Neon sign-in persists across tabs without using the Apps Script session",async()=>{
  const localStorage=storage();
  const actor={sub:"google-user",email:"writer@example.org",role:"writer"};
  const scriptToken="s".repeat(43);
  const expiresAt=Date.now()+60_000;
  localStorage.setItem("lecoookboook.apps-script-session.v1",JSON.stringify({token:scriptToken,expiresAt,actor,origin:appsScriptUrl}));
  const connected=page({neonBackendUrl,localStorage,fetchImpl:async(url,options)=>{
    assert.equal(url,`${neonBackendUrl}/auth/exchange`);
    assert.equal(options.method,"POST");
    return response({token,expiresAt,actor});
  }});
  await connected.connection.exchange({code,verifier:token});

  const newTab=page({neonBackendUrl,localStorage});
  assert.equal(newTab.connection.load().token,token);
  assert.equal(page({neonBackendUrl:"https://another-project.example",localStorage}).connection.load(),null);
  const appsScript=page({appsScriptUrl,localStorage});
  assert.equal(appsScript.connection.load().token,scriptToken);
  newTab.connection.clear(token);
  assert.equal(newTab.connection.load(),null);
  assert.equal(appsScript.connection.load().token,scriptToken);
});

test("an expired remembered Neon session is cleared on open",()=>{
  const localStorage=storage();
  localStorage.setItem("lecoookboook.neon-session.v1",JSON.stringify({
    token,expiresAt:10,origin:neonBackendUrl,actor:{sub:"google-user",email:"reader@example.org",role:"reader"}
  }));
  assert.equal(page({neonBackendUrl,localStorage,now:()=>11}).connection.load(),null);
  assert.equal(localStorage.getItem("lecoookboook.neon-session.v1"),null);
});
