const assert = require("node:assert/strict");
const {createHash, webcrypto} = require("node:crypto");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source = name => readFileSync(join(__dirname,"..","frontend",name),"utf8");
const code = "c".repeat(43), token = "t".repeat(43);
const frontend = "https://justusvh.github.io/LeCoookBoook/";
const response = data => new Response(JSON.stringify(data),{headers:{"Content-Type":"application/json"}});
const plain = value => JSON.parse(JSON.stringify(value));

function storage() {
  const entries = new Map();
  return {getItem:key=>entries.get(key)??null,setItem:(key,value)=>entries.set(key,String(value)),removeItem:key=>entries.delete(key)};
}

function page({path="", hash="#/recipe/a%20b", neonBackendUrl="", legacyGuestFavouritesScope="", sessionStorage=storage(), localStorage=storage(), render, settingsPage=false, recipePage=false, Notification, now=Date.now, navigationType="navigate",
  recordVisitor=async()=>response({recorded:true}), fetchImpl=async()=>{throw new Error("Unexpected request");}, navigator={onLine:true}}={}) {
  const navigations = [];
  const location = new URL(frontend+path+hash);
  location.assign = url => navigations.push(url);
  const window = Object.assign(new EventTarget(),{LECOOOKBOOOK_CONFIG:{neonBackendUrl,legacyGuestFavouritesScope},isSecureContext:true,navigator,setInterval(){}});
  const scripts = ["inventory.js","cookbookSettings.js","cookbookConnection.js","recipeSchedule.js","recipeService.js"].map(source);
  const browser = {document:Object.assign(new EventTarget(),{baseURI:location.href,querySelector:()=>null}),EmojiPicker:{close(){}},CookMode:{close(){}}};
  if(render) {
    const appSource=source("app.js").replace("return {init,toast};",recipePage ? `
      renderDetail=id=>render({id,recipes,recipe:recipeById(id),draft:submittedRecipeDrafts.has(id)});
      renderDashboard=()=>render({recipes});
      renderStLuciaStatus=()=>{};
      return {init,route,refreshStLucia,toggleRecipeStatus,saveAndOpen,submit:recipe=>submittedRecipeDrafts.set(recipe.id,{recipe})};
    ` : `
      route=()=>{
        ${settingsPage ? "renderSettings();" : ""}
        render({recipes,canAdd:canAddRecipe(),signInLabel:connectionButtonLabel()});
      };
      return {init,toast,connectManaged,queueAccountPreferences,favouriteRecipes,saveFavourite};
    `);
    scripts.push(source("recipeUnits.js"),source("forms.js"),source("planningSync.js"),source("shoppingList.js"),source("cookSession.js"),appSource);
    if(recipePage) browser.confirm=()=>true;
    window.scrollTo=()=>{};
    browser.render = render;
    browser.setTimeout = ()=>0;
    browser.matchMedia = ()=>({matches:false});
    Object.assign(browser.document,{
      getElementById:id=>id==="toast-region"?{appendChild(){}}:id==="recipe-detail-title"?{focus(){}}:null,
      querySelectorAll:()=>[],
      createElement:()=>({}),
      documentElement:{dataset:{},style:{setProperty(){},removeProperty(){}}}
    });
    if(settingsPage) {
      scripts.unshift(source("timerAlerts.js"));
      Object.assign(browser,{isSecureContext:true,Notification});
      const elements=new Map();
      const lookup=browser.document.getElementById;
      const app={set innerHTML(markup) {
        elements.clear();
        for(const [,id,attributes] of markup.matchAll(/\bid="([^"]+)"([^>]*)>/g)) {
          elements.set(id,Object.assign(new EventTarget(),{
            dataset:{},hidden:/\bhidden\b/.test(attributes),disabled:/\bdisabled\b/.test(attributes)
          }));
        }
      }};
      browser.document.getElementById=id=>id==="app"?app:elements.get(id)??lookup(id);
      browser.getComputedStyle=()=>({getPropertyValue:()=>""});
    }
  }
  const context = runInNewContext(`${scripts.join("\n")}\n({connection:CookbookConnection,recipes:RecipeService,inventory:Inventory,app:typeof App==="undefined"?null:App})`,{
    window,location,navigator,history:{state:{},replaceState(_state,_title,url){ location.href=new URL(url,location).href; }},
    performance:{getEntriesByType:type=>type==="navigation"?[{type:navigationType}]:[]},
    Date:class extends Date { static now() { return now(); } },
    crypto:webcrypto,btoa,atob,Blob,Response,TextEncoder,URL,URLSearchParams,AbortController,AbortSignal,setTimeout,clearTimeout,sessionStorage,localStorage,
    fetch:(url,options)=>{
      if (new URL(url).pathname==="/api/visitors" && options.method==="POST") {
        return recordVisitor(url,options,JSON.parse(options.body));
      }
      return fetchImpl(url,options);
    },
    ...browser
  });
  return {...context,location,navigations,sessionStorage,localStorage,document:browser.document,window};
}

const legacyGuestFavouritesScope = "https://script.google.com/macros/s/fixture-deployment/exec";
const neonBackendUrl = "https://cookbook-api.neon.example";
const neonSoup = {id:"soup",title:"Public soup",canModify:false,contentVersion:"1",
  image_paths:["https://photos.example/soup.webp"],coverThumbnail:"https://photos.example/soup-cover.webp"};
const neonSalad = {id:"salad",title:"Salad",canModify:false,contentVersion:"1"};
const showManifest = (revision,recipes) => ({revision,entries:recipes.map(
  ({id,contentVersion:version})=>({id,version}))});
const legacyPalette = {schema_version:1,meatTypeColors:{Fish:"#123456"}};
const nextTurn = () => new Promise(resolve=>setImmediate(resolve));

test("St Lucia loads its scoped catalog anonymously without touching the family cache",async()=>{
  const localStorage=storage();
  const requests=[];
  let guestResponse=response({revision:"guest-1",recipes:[neonSoup],settings:legacyPalette});
  const {connection}=page({neonBackendUrl,localStorage,fetchImpl:async(url,options)=>{
    requests.push({url,headers:options.headers,cache:options.cache,credentials:options.credentials});
    return guestResponse;
  }});
  assert.deepEqual(plain(await connection.loadStLucia()),{revision:"guest-1",recipes:[neonSoup]});
  guestResponse=response({revision:"guest-1",unchanged:true});
  assert.deepEqual(plain(await connection.loadStLucia("guest-1")),{revision:"guest-1",unchanged:true});
  guestResponse=response({revision:"guest-2",recipes:[]});
  assert.deepEqual(plain(await connection.loadStLucia("guest-1")),{revision:"guest-2",recipes:[]});
  assert.deepEqual(plain(requests),["","?since=guest-1","?since=guest-1"].map(query=>({
    url:`${neonBackendUrl}/api/guest/st-lucia${query}`,headers:{},cache:"no-store",credentials:"omit"
  })));
  assert.equal(connection.cachedPublicCatalog(),null);
  guestResponse=response({recipes:[neonSoup]});
  assert.deepEqual(plain(await connection.loadStLucia()),{revision:null,recipes:[neonSoup]});
  for (const invalid of [
    {revision:"guest-2",unchanged:true},
    {revision:"guest-1",unchanged:true,recipes:[]},
    {revision:"",recipes:[neonSoup]},
    {revision:42,recipes:[neonSoup]},
    {revision:"guest-2",recipes:[{...neonSoup,canModify:true}]}
  ]) {
    guestResponse=response(invalid);
    await assert.rejects(connection.loadStLucia("guest-1"),/invalid format/);
  }
  guestResponse=response({revision:"guest-1",unchanged:true});
  await assert.rejects(connection.loadStLucia(),/invalid format/);
  guestResponse=new Response(JSON.stringify({reason:"cookbookUnavailable"}),{status:503});
  await assert.rejects(connection.loadStLucia(),{status:503,reason:"cookbookUnavailable"});
});

test("opening St Lucia skips a warm family catalog and the normal administrator session",async()=>{
  const localStorage=storage(), sessionStorage=storage();
  const normalSession={token,origin:neonBackendUrl,expiresAt:Date.now()+60000,
    actor:{role:"admin",email:"admin@example.com",sub:"admin"}};
  localStorage.setItem("lecoookboook.neon-session.v1",JSON.stringify(normalSession));
  localStorage.setItem("lecoookboook.neon-public-catalog.v1",JSON.stringify({
    origin:neonBackendUrl,...showManifest("1",[neonSalad]),recipes:[neonSalad],settings:legacyPalette
  }));
  const visits=[],requests=[],renders=[];
  const {app,connection}=page({path:"stLucia",hash:"",neonBackendUrl,localStorage,sessionStorage,
    render:view=>renders.push({ids:[...view.recipes].map(recipe=>recipe.id),canAdd:view.canAdd}),
    recordVisitor:async(...args)=>{visits.push(args);return response({recorded:true});},
    fetchImpl:async(url,options)=>{
      requests.push(new URL(url).pathname);
      assert.equal(options.headers.Authorization,undefined);
      return response({recipes:[neonSoup]});
    }
  });
  await app.init();
  assert.deepEqual(requests,["/api/guest/st-lucia"]);
  assert.deepEqual(visits,[]);
  assert.deepEqual(renders,[{ids:[],canAdd:false},{ids:["soup"],canAdd:false}]);
  assert.deepEqual(plain(connection.load()),normalSession);
  assert.deepEqual(plain(connection.cachedPublicCatalog().recipes),[neonSalad]);
  assert.equal(Object.hasOwn(connection.cachedPublicCatalog(),"settings"),false);
});

test("St Lucia shares a stable path and only sends credentials for admin recipe controls",async()=>{
  const requests=[];
  const state={recipeIds:["soup & pasta"],enabledRecipeIds:["hidden","soup & pasta"]};
  const {connection}=page({neonBackendUrl,path:"?preview=1",hash:"#/settings",fetchImpl:async(url,options)=>{
    requests.push({path:new URL(url).pathname,method:options.method,authorization:options.headers.Authorization,
      body:options.body && JSON.parse(options.body)});
    return response(options.method==="GET" ? state : {enabled:true,visible:false});
  }});
  assert.equal(connection.stLuciaUrl(),`${frontend}stLucia`);
  assert.deepEqual(plain(await connection.loadStLuciaAdmin({token})),state);
  assert.deepEqual(plain(await connection.setStLuciaRecipe({token},"soup & pasta",true)),{enabled:true,visible:false});
  assert.deepEqual(requests,[
    {path:"/api/admin/st-lucia",method:"GET",authorization:`Bearer ${token}`,body:undefined},
    {path:"/api/admin/st-lucia/recipes/soup%20%26%20pasta",method:"PUT",authorization:`Bearer ${token}`,body:{enabled:true}}
  ]);
});

test("St Lucia controls reject contradictory or incomplete sharing responses",async()=>{
  let result;
  const {connection}=page({neonBackendUrl,fetchImpl:async()=>response(result)});
  for(const invalid of [
    {recipeIds:["soup"]},
    {recipeIds:["soup"],enabledRecipeIds:[]},
    {recipeIds:[],enabledRecipeIds:[null]}
  ]) {
    result=invalid;
    await assert.rejects(connection.loadStLuciaAdmin({token}),/valid St Lucia settings/);
  }
  for(const invalid of [{enabled:true},{enabled:true,visible:"yes"},{enabled:false,visible:true}]) {
    result=invalid;
    await assert.rejects(connection.setStLuciaRecipe({token},"soup",invalid.enabled),/confirm the St Lucia tag/);
  }
});

test("the public cookbook share URL keeps the deployment path and drops page state",()=>{
  for (const [path,hash] of [["",""],["?refresh=1","#/experimental"],["index.html","#/recipe/a%20b"]]) {
    assert.equal(page({path,hash}).connection.cookbookUrl(),frontend);
  }
});

test("optional guest sign-in keeps its own tab session and skips the full-cookbook bootstrap",async()=>{
  const normalSession={token,origin:neonBackendUrl,expiresAt:Date.now()+60000,
    actor:{role:"admin",email:"admin@example.com",sub:"admin"}};
  const guestSession={token:"g".repeat(43),expiresAt:normalSession.expiresAt,
    actor:{role:"reader",email:"guest@example.com",sub:"guest"}};
  const localStorage=storage(), sessionStorage=storage();
  localStorage.setItem("lecoookboook.neon-session.v1",JSON.stringify(normalSession));
  const {connection}=page({neonBackendUrl,localStorage,sessionStorage,fetchImpl:async(url,options)=>{
    if (new URL(url).pathname==="/auth/exchange") {
      assert.deepEqual(JSON.parse(options.body),{code,verifier:token});
      return response(guestSession);
    }
    assert.equal(new URL(url).pathname,"/auth/logout");
    assert.equal(options.headers.Authorization,`Bearer ${guestSession.token}`);
    return new Response(null,{status:204});
  }});
  await connection.exchange({code,verifier:token},{guest:true,bootstrap:true});
  assert.deepEqual(plain(connection.load()),normalSession);
  assert.deepEqual(plain(connection.loadStLuciaAccount()),{...guestSession,origin:neonBackendUrl});
  await connection.logout(guestSession.token,{guest:true});
  assert.equal(connection.loadStLuciaAccount(),null);
  assert.deepEqual(plain(connection.load()),normalSession);
});

test("a guest visit is recorded on each app load with the same browser ID",async()=>{
  const pending=Promise.withResolvers();
  const visits=[];
  const localStorage=storage();
  const setup={neonBackendUrl,localStorage,render:()=>{},recordVisitor:async(url,options,visit)=>{
    assert.equal(url,`${neonBackendUrl}/api/visitors`);
    assert.equal(options.credentials,"omit");
    visits.push(visit);
    return pending.promise;
  },fetchImpl:async(url,options)=>{
    assert.equal(new URL(url).pathname,"/api/catalog/manifest");
    assert.equal(options.headers.Authorization,undefined);
    return response({...showManifest("1",[neonSoup]),recipes:[neonSoup]});
  }};

  const guest=page(setup);
  await guest.app.init();
  assert.equal(visits.length,1);
  assert.match(visits[0].visitorId,/^[0-9a-f-]{36}$/);
  assert.deepEqual(Object.keys(visits[0]),["visitorId"]);
  pending.resolve(response({recorded:true}));
  await guest.connection.recordVisit();

  await page(setup).app.init();
  assert.equal(visits.length,2);
});

test("an unconfirmed visit retries with the same ID and storage-free browsers skip registration",async()=>{
  const localStorage=storage();
  const ids=[];
  const setup={neonBackendUrl,localStorage,recordVisitor:async(_url,_options,{visitorId})=>{
    ids.push(visitorId);
    return ids.length===1 ? new Response("",{status:503}) : response({recorded:true});
  }};
  await page(setup).connection.recordVisit();
  await page(setup).connection.recordVisit();
  assert.equal(ids.length,2);
  assert.equal(ids[0],ids[1]);

  const blockedStorage={...localStorage,getItem:()=>null,setItem(){ throw new Error("Storage blocked"); }};
  await page({...setup,localStorage:blockedStorage}).connection.recordVisit();
  await page({...setup,neonBackendUrl:""}).connection.recordVisit();
  assert.equal(ids.length,2);
});

test("visitor totals fetch admin sign-in history when Neon returns just the browser count or list",async()=>{
  const admin={token,expiresAt:Date.now()+60000,actor:{email:"admin@example.org",role:"admin"}};
  let result={visitorCount:2,googleAccountCount:3,recipeAuthorCount:1};
  let rosterRequests=0;
  const {connection}=page({neonBackendUrl,fetchImpl:async(url,options)=>{
    assert.equal(options.headers.Authorization,`Bearer ${token}`);
    assert.equal(options.method,"GET");
    if (url===`${neonBackendUrl}/api/contributors`) {
      rosterRequests++;
      return response({contributors:[],signInHistory:[{},{}]});
    }
    assert.equal(url,`${neonBackendUrl}/api/visitors`);
    return response(result);
  }});
  assert.deepEqual(plain(await connection.loadVisitorStats(admin)),result);
  assert.equal(rosterRequests,0);

  for (const visitorCount of [7,0]) {
    result={uniqueVisitors:visitorCount};
    assert.deepEqual(plain(await connection.loadVisitorStats(admin)),{visitorCount,googleAccountCount:2});
  }
  result={visitors:[
    {id:"browser-1",lastVisited:"2026-01-02T03:04:05.000Z"},
    {id:"browser-2",lastVisited:"2026-01-02T04:05:06.000Z"}
  ]};
  assert.deepEqual(plain(await connection.loadVisitorStats(admin)),{visitorCount:2,googleAccountCount:2});
  assert.equal(rosterRequests,3);

  for (const invalid of [
    {visitorCount:-1,googleAccountCount:3,recipeAuthorCount:1},
    {visitorCount:2,googleAccountCount:3,recipeAuthorCount:-1},
    {uniqueVisitors:-1},{uniqueVisitors:"7"},{uniqueVisitors:null},{uniqueVisitors:1.5}
  ]) {
    result=invalid;
    await assert.rejects(connection.loadVisitorStats(admin),/invalid visitor totals/);
  }
  assert.equal(rosterRequests,3);
});

test("a rejected session leaves the public catalog open",async()=>{
  const actor={sub:"writer-account",email:"writer@example.org",role:"writer"};
  const localStorage=storage();
  localStorage.setItem("lecoookboook.neon-session.v1",JSON.stringify({
    token,origin:neonBackendUrl,expiresAt:Date.now()+60000,actor
  }));
  const requests=[];
  const renders=[];
  const {app,connection,recipes}=page({neonBackendUrl,localStorage,render:view=>renders.push(plain(view)),
    fetchImpl:async(url,options)=>{
      const {pathname}=new URL(url);
      requests.push(pathname);
      if(pathname==="/api/catalog/manifest") return response({...showManifest("1",[neonSoup]),recipes:[neonSoup]});
      assert.equal(pathname,"/api/session");
      assert.equal(options.headers.Authorization,`Bearer ${token}`);
      return new Response(JSON.stringify({reason:"sessionExpired"}),{status:401});
    }});
  await app.init();

  assert.equal(connection.load(),null);
  assert.equal(renders.at(-1).signInLabel,"Sign in again");
  assert.equal(recipes.canCreateRecipe(),false);
  assert.deepEqual(renders.at(-1).recipes.map(recipe=>recipe.title),[neonSoup.title]);
  assert.equal(requests.filter(path=>path==="/api/session").length,1);
  assert.ok(requests.every(path=>["/api/catalog/manifest","/api/session"].includes(path)));
});

test("Neon sign-in returns to recipe import with browser cookies disabled",async()=>{
  const startup = page({neonBackendUrl,hash:"#/add/import"});
  await startup.connection.start();
  const [navigation] = startup.navigations;
  const target = new URL(navigation);
  assert.equal(target.origin,neonBackendUrl);
  assert.equal(target.pathname,"/auth/start");
  const calls = [];
  const returning = page({neonBackendUrl,hash:`#auth=${code}`,sessionStorage:startup.sessionStorage,fetchImpl:async(url,settings)=>{
    calls.push({url,settings});
    return response({token,expiresAt:Date.now()+60000,actor:{email:"ordinary@gmail.com",role:"reader"}});
  }});
  const handoff = returning.connection.takeHandoff();
  assert.equal(handoff.code,code);
  assert.equal(target.searchParams.get("challenge"),createHash("sha256").update(handoff.verifier).digest("base64url"));
  assert.equal(returning.location.hash,"#/add/import");
  assert.equal(returning.connection.takeHandoff(),null);
  await returning.connection.exchange(handoff);
  assert.equal(calls[0].url,`${neonBackendUrl}/auth/exchange`);
  assert.equal(calls[0].settings.credentials,"omit");
  assert.equal(calls[0].settings.redirect,"error");
  assert.deepEqual(JSON.parse(calls[0].settings.body),plain(handoff));
  assert.equal(returning.connection.load().token,token);
});

test("Neon clears the handoff fragment after denied consent or a return in another tab",async()=>{
  const startup = page({neonBackendUrl});
  await startup.connection.start();
  const denied = page({neonBackendUrl,hash:"#auth_error=denied",sessionStorage:startup.sessionStorage});
  assert.match(denied.connection.takeHandoff().error,/declined|cancelled/i);
  assert.equal(denied.location.hash,"#/recipe/a%20b");
  const otherTab = page({neonBackendUrl,hash:`#auth=${code}`});
  assert.match(otherTab.connection.takeHandoff().error,/expired/i);
  assert.equal(otherTab.location.hash,"#/");
});

const recipeSaveIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

test("retrying an unconfirmed save checks the same receipt before uploading again",async()=>{
  let saveId, saved, commitVisible=false;
  const requests=[];
  const draft={id:"tagine",title:"Tagine",ingredients:[],steps:[{action:"Brown the lamb"}],image_paths:[]};
  const {recipes}=page({neonBackendUrl,fetchImpl:async(url,options)=>{
    const {pathname,searchParams}=new URL(url);
    if(pathname==="/api/catalog/manifest") return response({...showManifest("1",[]),recipes:[]});
    if(pathname==="/api/overlay") return response({catalogRevision:"1",editableIds:[],ratings:{}});
    assert.equal(options.headers.Authorization,`Bearer ${token}`);
    requests.push([options.method,pathname]);
    if(pathname==="/api/recipes/tagine/save-status") {
      assert.equal(searchParams.get("saveId"),saveId);
      return response(commitVisible?saved:null);
    }
    assert.equal(pathname,"/api/recipes");
    assert.equal(options.method,"POST");
    assert.equal(saveId,undefined,"A retry of a confirmed operation must not upload again");
    const {saveId:id,...content}=JSON.parse(options.body);
    assert.match(id,recipeSaveIdPattern);
    saveId=id;
    saved={...content,contentVersion:"2",version:"2",canModify:true};
    return new Response("Connection lost before the recipe result arrived");
  }});
  await recipes.init({token,actor:{role:"writer"}});
  await assert.rejects(recipes.save(draft),error=>
    error.reason==="recipeSaveUnconfirmed"&&Boolean(saveId)&&error.saveId===saveId);
  assert.deepEqual(plain(recipes.getCache()),[]);
  assert.deepEqual(requests,[["POST","/api/recipes"],["GET","/api/recipes/tagine/save-status"]]);

  commitVisible=true;
  const recovered=await recipes.save(draft,{saveId});
  assert.equal(recovered.id,draft.id);
  assert.equal(recovered.contentVersion,"2");
  assert.equal(recipes.getCache()[0].title,draft.title);
  assert.deepEqual(requests,[["POST","/api/recipes"],["GET","/api/recipes/tagine/save-status"],["GET","/api/recipes/tagine/save-status"]]);
});

test("Neon signs out without retaining account permissions or losing device recipes",async()=>{
  const localStorage = storage();
  localStorage.setItem("lecoookboook.managed-local-recipes.v1",JSON.stringify([{id:"local",title:"Local"}]));
  const {recipes} = page({neonBackendUrl,localStorage,fetchImpl:async(url,{headers})=>{
    const {pathname} = new URL(url);
    if(pathname==="/api/overlay") {
      assert.equal(headers.Authorization,`Bearer ${token}`);
      return response({catalogRevision:"1",editableIds:["soup"],drafts:[],ratings:{soup:5}});
    }
    assert.equal(pathname,"/api/catalog/manifest");
    assert.equal(headers.Authorization,undefined);
    return response({...showManifest("1",[neonSoup]),recipes:[neonSoup]});
  }});
  const cachedRecipe = id => recipes.getCache().find(recipe=>recipe.id===id);
  await recipes.init({token,actor:{role:"writer"}});
  assert.equal(cachedRecipe("soup").myRating,5);
  assert.equal(recipes.canModifyRecipe(cachedRecipe("soup")),true);

  const guest = recipes.init();
  assert.equal(cachedRecipe("soup").myRating,undefined);
  assert.equal(recipes.canCreateRecipe(),false);
  await guest;
  assert.equal(recipes.canModifyRecipe(cachedRecipe("soup")),false);
  assert.equal(recipes.canRateRecipe(cachedRecipe("soup")),false);
  await assert.rejects(recipes.save({...cachedRecipe("soup"),title:"Forbidden edit"}),{status:403});
  await assert.rejects(recipes.rate("soup",5),{status:403});
  await assert.rejects(recipes.remove("soup"),{status:403});
  assert.equal(recipes.canModifyRecipe(cachedRecipe("local")),true);
  await recipes.save({...cachedRecipe("local"),title:"Edited locally"});
  assert.equal(cachedRecipe("local").title,"Edited locally");
});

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

  assert.deepEqual((await recipes.init()).map(r=>r.id).join(","),"my-copy,soup,salad");
  assert.equal(connection.cachedPublicCatalog().recipes[0].coverThumbnail,neonSoup.coverThumbnail);
  await recipes.init(null,{publicCatalog:connection.loadPublicCatalog({force:true})});
  assert.deepEqual(requests.splice(0),[
    ["/api/catalog/manifest",null,undefined],
    ["/api/catalog/batch",null,{revision:"1",ids:["soup","salad"]}],
    ["/api/catalog/manifest","1",undefined]
  ]);

  revision="2";
  published=[{...neonSoup,title:"Updated soup",contentVersion:"2"}];
  const updated=await recipes.init(null,{publicCatalog:connection.loadPublicCatalog({force:true})});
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
  await recipes.init(null,{publicCatalog:connection.loadPublicCatalog({force:true})});

  revision="2";
  race=true;
  await recipes.init(null,{publicCatalog:connection.loadPublicCatalog({force:true})});
  assert.equal(connection.cachedPublicCatalog().catalogRevision,"3");
  assert.deepEqual(requests.slice(-4),["/api/catalog/manifest?changes=1&revision=1","/api/catalog/batch",
    "/api/catalog/manifest?changes=1","/api/catalog/batch"]);

  revision="4";
  corrupt=true;
  await assert.rejects(recipes.init(null,{publicCatalog:connection.loadPublicCatalog({force:true})}), /invalid format/);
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
      return response({revision:"2",entries:[{id:"soup",version:"2"}],batchContentType:"text/plain"});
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
    if(pathname==="/api/catalog/manifest") return response({...showManifest("1",initial),recipes:initial,changesSupported:true,settings:legacyPalette});
    if(search==="?since=1") return response({revision:"5",recipes:[bread],removed:["salad"],
      ratings:[{id:"soup",version:"4",contentVersion:"1",rating:4,ratingCount:2}]});
    assert.equal(search,"?since=5");
    return response({revision:"5",unchanged:true});
  }}).connection;

  const firstCatalog=await open().loadPublicCatalog();
  assert.equal(Object.hasOwn(firstCatalog,"settings"),false);
  const secondTab=open();
  assert.equal((await secondTab.loadPublicCatalog()).catalogRevision,"1");
  assert.equal(requests.length,1);

  const updated=await secondTab.loadPublicCatalog({force:true});
  assert.deepEqual(plain(updated.recipes),[{...neonSoup,version:"4",rating:4,ratingCount:2},bread]);
  assert.equal(Object.hasOwn(updated,"settings"),false);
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
    if(pathname==="/api/catalog/manifest") return response({revision,
      entries:[{id:published.id,version:published.version??published.contentVersion}]});
    assert.deepEqual(JSON.parse(options.body),{revision,ids:["soup"]});
    return response({revision,recipes:[published]});
  }});
  await connection.loadPublicCatalog();
  published={...neonSoup,version:"2",rating:5};
  revision="2";
  connection.rememberNeonRecipe({...published,canModify:true,author:"author@example.org",myRating:5,
    createdAt:"2026-12-01T10:00:00Z",isOwner:true});
  const publicRecipe=(await connection.loadPublicCatalog()).recipes[0];
  assert.equal(publicRecipe.rating,5);
  assert.equal(publicRecipe.canModify,false);
  assert.equal(publicRecipe.author,undefined);
  assert.equal(publicRecipe.myRating,undefined);
  assert.equal(publicRecipe.createdAt,undefined);
  assert.equal(publicRecipe.isOwner,undefined);

  published={...neonSoup,version:"4",rating:4};
  revision="4";
  connection.rememberNeonRecipe({...published,version:"3",rating:3});
  assert.equal((await connection.loadPublicCatalog()).recipes[0].rating,4);
  assert.deepEqual(requests,["/api/catalog/manifest","/api/catalog/batch","/api/catalog/manifest",
    "/api/catalog/manifest","/api/catalog/batch"]);
});

test("the public catalog and St Lucia reject ghost recipes and private account fields",async()=>{
  for(const field of [{ghosted:true},{isOwner:false},{createdAt:"2026-12-01T10:00:00Z"}]) {
    const recipes=[{...neonSoup,...field}];
    const {connection}=page({neonBackendUrl,fetchImpl:async()=>response({...showManifest("1",recipes),recipes})});
    await assert.rejects(connection.loadPublicCatalog(),/invalid format/);
    await assert.rejects(connection.loadStLucia(),/invalid format/);
    assert.equal(connection.cachedPublicCatalog(),null);
  }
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
  await recipes.init(authorization,{publicCatalog:connection.loadPublicCatalog(),overlay:staleOverlay});
  assert.deepEqual(requests,["/api/catalog/manifest","/api/overlay"]);
  assert.equal(recipes.getCache()[0].myRating,5);

  const staleCatalog={catalogRevision:"1",recipes:[neonSoup]};
  await recipes.init(authorization,{publicCatalog:Promise.resolve(staleCatalog)});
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
  await recipes.init(authorization,{overlay});
  const refreshing=recipes.init(authorization,{publicCatalog:connection.loadPublicCatalog({force:true})});
  await recipes.rate("soup",5);
  pendingOverlay.resolve(response(overlay));
  await refreshing;
  assert.equal(recipes.getCache()[0].myRating,5);
  assert.equal(recipes.getCache()[0].contentVersion,"1");
  assert.deepEqual(requests,["/api/catalog/manifest","/api/catalog/manifest","/api/overlay","/api/recipes/soup/rating"]);
});

test("a cold ghost link waits for the public catalog and leaves it intact",async()=>{
  const manifest=Promise.withResolvers();
  const views=[], requests=[];
  const {app,connection,location}=page({neonBackendUrl,hash:"#/recipe/hidden",recipePage:true,
    render:view=>views.push(plain(view)),fetchImpl:async url=>{
      const {pathname}=new URL(url);
      requests.push(pathname);
      if(pathname==="/api/catalog/manifest") return manifest.promise;
      if(pathname==="/api/recipes/hidden") return response({...neonSalad,id:"hidden",ghosted:true});
      throw new Error("Unexpected request "+pathname);
    }});
  const startup=app.init();
  await nextTurn();
  assert.deepEqual(requests,["/api/catalog/manifest"]);
  manifest.resolve(response({...showManifest("1",[neonSoup]),recipes:[neonSoup]}));
  await startup;
  await nextTurn();
  assert.equal(views.at(-1).id,"hidden");
  assert.equal(views.at(-1).recipe.ghosted,true);
  assert.deepEqual(views.at(-1).recipes.map(recipe=>recipe.id),["soup"]);
  assert.deepEqual(plain(connection.cachedPublicCatalog().recipes),[neonSoup]);
  location.hash="#/recipe/soup";
  await app.route();
  assert.equal(views.at(-1).id,"soup");
  app.submit({id:"pending",title:"Still saving"});
  location.hash="#/recipe/pending";
  await app.route();
  assert.equal(views.at(-1).draft,true);
  assert.deepEqual(requests,["/api/catalog/manifest","/api/recipes/hidden"]);
});

test("guest tabs skip redraws on unchanged checks and update on a sharing change",async()=>{
  const requests=[],views=[];
  const replies=[{revision:"guest-1",recipes:[neonSoup]},{revision:"guest-1",unchanged:true},
    {revision:"guest-2",recipes:[neonSalad]}];
  const {app}=page({neonBackendUrl,hash:"#/guest/st-lucia",recipePage:true,
    render:view=>views.push(plain(view.recipes)),fetchImpl:async url=>{
      requests.push(new URL(url).search);
      return response(replies.shift());
    }});
  await app.init();
  const rendered=views.length;
  assert.equal(views.at(-1)[0].id,"soup");
  await app.refreshStLucia();
  assert.equal(views.length,rendered);
  await app.refreshStLucia();
  assert.equal(views.length,rendered+1);
  assert.deepEqual(views.at(-1).map(item=>item.id),["salad"]);
  assert.deepEqual(requests,["","?since=guest-1","?since=guest-1"]);
});

test("a missing St Lucia link never falls back to the main cookbook’s ghost endpoint",async()=>{
  const requests=[],views=[];
  const {app}=page({neonBackendUrl,hash:"#/guest/st-lucia/recipe/hidden",recipePage:true,
    render:view=>views.push(plain(view)),fetchImpl:async url=>{
      requests.push(new URL(url).pathname);
      return response({recipes:[neonSoup]});
    }});
  await app.init();
  assert.deepEqual(requests,["/api/guest/st-lucia"]);
  assert.equal(views.at(-1).id,"hidden");
  assert.equal(views.at(-1).recipe,undefined);
  assert.deepEqual(views.at(-1).recipes.map(recipe=>recipe.id),["soup"]);
});

test("a reader’s own ghosts stay selectable and editable when the account reopens",async()=>{
  const localStorage=storage(),requests=[];
  const actor={role:"reader",email:"owner@example.org",sub:"owner"};
  localStorage.setItem("lecoookboook.neon-session.v1",JSON.stringify({
    token,origin:neonBackendUrl,expiresAt:Date.now()+60000,actor
  }));
  const owned={...neonSalad,ghosted:true,isOwner:true,canModify:true};
  for(let load=0;load<2;load++) {
    const views=[];
    const {app,recipes,connection}=page({neonBackendUrl,localStorage,hash:"#/recipe/salad",recipePage:true,
      render:view=>views.push(plain(view)),fetchImpl:async url=>{
        const {pathname}=new URL(url);
        requests.push(pathname);
        if(pathname==="/api/catalog/manifest") return response({...showManifest("1",[neonSoup]),recipes:[neonSoup]});
        if(pathname==="/api/my-ghost-recipes") return response({recipes:[owned]});
        if(pathname==="/api/session") return response({actor,preferences:{preferences:null},
          overlay:{catalogRevision:"1",editableIds:["soup","salad"],ratings:{}}});
        throw new Error("Unexpected request "+pathname);
      }});
    await app.init();
    const view=views.at(-1);
    assert.equal(view.recipe.isOwner,true);
    assert.deepEqual(view.recipes.map(recipe=>recipe.id).sort(),["salad","soup"]);
    for(const recipe of view.recipes) {
      assert.equal(recipes.canModifyRecipe(recipe),true);
      assert.equal(recipes.canDeleteRecipe(recipe),false);
      assert.equal(recipes.canRateRecipe(recipe),false);
    }
    assert.deepEqual(plain(connection.cachedPublicCatalog().recipes),[neonSoup]);
  }
  assert.equal(requests.includes("/api/recipes/salad"),false);
});

test("ghosting and unghosting preserve the latest visibility and version on same-title imports",async()=>{
  const localStorage=storage(),writes=[],views=[];
  const actor={role:"admin",email:"admin@example.org",sub:"admin"};
  localStorage.setItem("lecoookboook.neon-session.v1",JSON.stringify({
    token,origin:neonBackendUrl,expiresAt:Date.now()+60000,actor
  }));
  let current={...neonSoup,canModify:true};
  const open=()=>page({neonBackendUrl,localStorage,hash:"#/recipe/soup",recipePage:true,
    render:view=>views.push(plain(view)),fetchImpl:async(url,options)=>{
      const {pathname}=new URL(url);
      if(pathname==="/api/catalog/manifest") {
        const published=current.ghosted?[]:[{...neonSoup,contentVersion:current.contentVersion}];
        return response({...showManifest(current.contentVersion,published),recipes:published});
      }
      if(pathname==="/api/session") return response({actor,preferences:{preferences:null},
        overlay:{catalogRevision:current.contentVersion,editableIds:["soup"],ratings:{}}});
      if(pathname==="/api/my-ghost-recipes") return response({recipes:[]});
      if(pathname==="/api/recipes/soup"&&options.method==="GET"&&current.ghosted) return response({...current,isOwner:false});
      if(options.method!=="PUT") throw new Error("Unexpected request "+pathname);
      const body=JSON.parse(options.body);
      writes.push([pathname,body]);
      if(pathname==="/api/admin/ghost-recipes/soup") current.ghosted=body.ghosted;
      current={...current,contentVersion:String(Number(current.contentVersion)+1)};
      return response(current.ghosted?{...current,isOwner:false}:current);
    }});
  const {app,recipes,connection}=open();
  await app.init();
  for(const hidden of [true,false]) {
    await app.toggleRecipeStatus("soup","ghosted");
    assert.equal(views.at(-1).recipe.ghosted,hidden);
    assert.equal(views.at(-1).recipes.length,hidden?0:1);
    const saved=await app.saveAndOpen({id:"new-id",title:neonSoup.title,servings:4},"Imported",null,{recipeEntryMode:"import"});
    assert.equal(saved.id,"soup");
    assert.equal(saved.ghosted,hidden);
    assert.equal(Object.hasOwn(writes.at(-1)[1],"ghosted"),false);
    assert.equal(Object.hasOwn(writes.at(-1)[1],"isOwner"),false);
    assert.equal(recipes.getCache().length,hidden?0:1);
    if(hidden) assert.deepEqual(plain(connection.cachedPublicCatalog().recipes),[]);

    const reopened=open();
    await reopened.app.init();
    await nextTurn();
    assert.equal(views.at(-1).recipe.ghosted===true,hidden);
    assert.equal(views.at(-1).recipe.contentVersion,current.contentVersion);
    assert.equal(views.at(-1).recipes.length,hidden?0:1);
    assert.equal(reopened.recipes.getCache().length,hidden?0:1);
  }
  assert.deepEqual(writes.map(([path,body])=>[path,body.contentVersion]),[
    ["/api/admin/ghost-recipes/soup","1"],["/api/recipes/soup","2"],
    ["/api/admin/ghost-recipes/soup","3"],["/api/recipes/soup","4"]
  ]);
});

test("late ghost responses, misses and errors cannot replace a newer route or populate its cache",async()=>{
  for(const outcome of ["found","missing","offline"]) {
    const lookup=Promise.withResolvers();
    const views=[], requests=[];
    const {app,location,recipes}=page({neonBackendUrl,hash:"#/recipe/old",recipePage:true,
      render:view=>views.push(plain(view)),fetchImpl:url=>{
        requests.push(new URL(url).pathname);
        return lookup.promise;
      }});
    const old=app.route();
    assert.deepEqual(requests,["/api/recipes/old"]);
    location.hash="#/";
    await app.route();
    if(outcome==="offline") lookup.reject(new Error("Offline"));
    else lookup.resolve(outcome==="found" ? response({...neonSalad,id:"old",ghosted:true}) : new Response(null,{status:404}));
    await old;
    assert.deepEqual(views,[{recipes:[]}]);
    assert.equal(recipes.getCache().length,0);
  }
});

test("a submitted draft takes priority over an earlier lookup for the same URL",async()=>{
  const lookup=Promise.withResolvers();
  const views=[], requests=[];
  const {app,recipes}=page({neonBackendUrl,hash:"#/recipe/soup",recipePage:true,
    render:view=>views.push(plain(view)),fetchImpl:url=>{
      requests.push(new URL(url).pathname);
      return lookup.promise;
    }});
  const old=app.route();
  app.submit(neonSoup);
  await app.route();
  lookup.resolve(response({...neonSoup,ghosted:true}));
  await old;
  assert.deepEqual(requests,["/api/recipes/soup"]);
  assert.deepEqual(views,[{id:"soup",recipes:[],draft:true}]);
  assert.equal(recipes.getCache().length,0);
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
    if(pathname==="/api/my-ghost-recipes") return response({recipes:[]});
    throw new Error(`Unexpected request ${pathname}`);
  }});
  const signInButton = {};
  const status = {};
  const defaultElement = document.getElementById;
  document.getElementById = id => id === "cookbook-auth" ? signInButton : id === "cookbook-connection-status" ? status : defaultElement(id);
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
    if(pathname==="/api/my-ghost-recipes") return response({recipes:[]});
    if(pathname==="/api/session") return response({actor,preferences:{preferences:{defaultServings:6}},
      overlay:{catalogRevision:"3",editableIds:["soup"],drafts:[],ratings:{soup:5}}});
    throw new Error(`Unexpected request ${pathname}`);
  }});
  await app.init();
  assert.deepEqual(requests,["/api/session?bootstrap=1","/api/my-ghost-recipes"]);
  assert.equal(inventory.getSettings().defaultServings,6);
  assert.equal(recipes.getCache()[0].myRating,5);
  assert.equal(recipes.canModifyRecipe({id:"soup"}),true);
});

const favouriteReader={sub:"reader-account",email:"reader@example.org",role:"reader"};

function neonFavouriteSession({localStorage,origin=neonBackendUrl,actor=favouriteReader,sessionToken=token,
  legacyGuestFavouritesScope="",settingsPage=false,preferences,navigator,Notification,verifiedActor=actor,write=async()=>{}}) {
  const published=[neonSoup,neonSalad,{id:"toast",title:"Toast",contentVersion:"1"}];
  const requests=[];
  localStorage.setItem("lecoookboook.neon-session.v1",JSON.stringify({
    token:sessionToken,origin,expiresAt:Date.now()+60000,actor
  }));
  const ui=page({neonBackendUrl:origin,legacyGuestFavouritesScope,localStorage,settingsPage,navigator,Notification,hash:settingsPage?"#/settings":"#/",render:()=>{},
    fetchImpl:async(url,options)=>{
      const {pathname,search}=new URL(url);
      if(pathname==="/api/visitors") return response({recorded:true});
      if(pathname==="/api/catalog/manifest") return response({...showManifest("1",published),recipes:published});
      assert.equal(options.headers.Authorization,`Bearer ${sessionToken}`);
      if(pathname==="/api/my-ghost-recipes") return response({recipes:[]});
      requests.push([pathname+search,options.method,options.body&&JSON.parse(options.body)]);
      if(pathname==="/api/session") return response({actor:verifiedActor,preferences:{preferences},
        overlay:{catalogRevision:"1",editableIds:[],drafts:[],ratings:{}}});
      assert.equal(pathname,"/api/preferences");
      assert.equal(options.method,"PUT");
      const {preferences:patch,initialPreferences}=JSON.parse(options.body);
      const failure=await write(patch,initialPreferences);
      if(failure instanceof Response) return failure;
      const previous=preferences??initialPreferences??{};
      const favouriteRecipes={...previous.favouriteRecipes,...patch.favouriteRecipes};
      preferences={...previous,...patch,favouriteRecipes:Object.fromEntries(
        Object.entries(favouriteRecipes).filter(([,selected])=>selected===true)
      )};
      return response({preferences});
    }});
  return {...ui,requests};
}

test("Settings toggles timer notifications in this browser without syncing account preferences",async()=>{
  const key="lecoookboook.timer-alerts.v1";
  const localStorage=storage(),calls=[];
  localStorage.setItem(key,"off");
  const Notification={permission:"default",async requestPermission(){
    calls.push("permission");
    return Notification.permission="granted";
  }};
  const navigator={onLine:true,serviceWorker:{async register(script){calls.push(script);},ready:Promise.resolve({})}};
  const open=()=>neonFavouriteSession({localStorage,settingsPage:true,Notification,navigator,preferences:{}});
  const first=open();
  await first.app.init();
  const toggle=first.document.getElementById("timer-alert-toggle");
  assert.equal(toggle.checked,false);
  assert.deepEqual(calls,[]);
  toggle.checked=true;
  toggle.dispatchEvent(new Event("change"));
  await nextTurn();
  assert.equal(toggle.checked,true);
  assert.equal(localStorage.getItem(key),"on");
  assert.deepEqual(calls,["permission","./timer-worker.js"]);
  const second=open();
  await second.app.init();
  const restored=second.document.getElementById("timer-alert-toggle");
  assert.equal(restored.checked,true);
  restored.checked=false;
  restored.dispatchEvent(new Event("change"));
  await nextTurn();
  assert.equal(localStorage.getItem(key),"off");
  assert.equal(restored.checked,false);
  assert.ok([...first.requests,...second.requests].every(([,method])=>method==="GET"));
  Notification.permission="denied";
  const blocked=open();
  await blocked.app.init();
  assert.equal(blocked.document.getElementById("timer-alert-toggle").disabled,true);
  assert.match(blocked.document.getElementById("timer-alert-note").textContent,/browser or device settings/);
});

test("importing existing guest favourites from Settings sends only missing hearts in one preferences patch",async()=>{
  const localStorage=storage();
  const guestKey=`lecoookboook.favourites.v1.${JSON.stringify([legacyGuestFavouritesScope,null])}`;
  localStorage.setItem(guestKey,JSON.stringify({soup:true,salad:true}));
  const guest=page({neonBackendUrl,legacyGuestFavouritesScope,localStorage,render:()=>{}});
  assert.deepEqual(plain(guest.app.favouriteRecipes()),{soup:true,salad:true});
  guest.app.saveFavourite("toast",true);
  const {app,document,requests}=neonFavouriteSession({localStorage,legacyGuestFavouritesScope,settingsPage:true,
    preferences:{theme:"dark",favouriteRecipes:{soup:true,bread:true}}});
  await app.init();
  const bootstrap=["/api/session?bootstrap=1","GET",undefined];
  assert.deepEqual(requests,[bootstrap]);
  assert.deepEqual(plain(app.favouriteRecipes()),{soup:true,bread:true});

  const importButton=document.getElementById("import-guest-favourites");
  assert.ok(importButton);
  assert.equal(importButton.hidden,false);
  assert.equal(importButton.disabled,false);
  importButton.dispatchEvent(new Event("click"));
  await nextTurn();
  assert.deepEqual(requests,[bootstrap,["/api/preferences","PUT",{preferences:{favouriteRecipes:{salad:true,toast:true}}}]]);
  assert.deepEqual(plain(app.favouriteRecipes()),{soup:true,bread:true,salad:true,toast:true});
  assert.deepEqual(plain(guest.app.favouriteRecipes()),{soup:true,salad:true,toast:true});

  const remainingImportButton=document.getElementById("import-guest-favourites");
  assert.ok(!remainingImportButton||remainingImportButton.disabled||remainingImportButton.hidden);
  remainingImportButton?.dispatchEvent(new Event("click"));
  await nextTurn();
  assert.equal(requests.length,2);
  assert.deepEqual(JSON.parse(localStorage.getItem(guestKey)),{soup:true,salad:true,toast:true});
});

test("a failed favourite save replays the latest patch once for the same account and cookbook after reload",async()=>{
  const localStorage=storage();
  const request=Promise.withResolvers();
  const initial=neonFavouriteSession({localStorage,preferences:{favouriteRecipes:{soup:true}},write:()=>request.promise});
  await initial.app.init();
  initial.app.saveFavourite("salad",true);
  initial.app.saveFavourite("salad",false);
  initial.app.saveFavourite("soup",false);
  initial.app.saveFavourite("toast",true);
  request.reject(new Error("The network dropped before the save was confirmed."));
  await nextTurn();
  const bootstrap=["/api/session?bootstrap=1","GET",undefined];
  assert.deepEqual(initial.requests,[bootstrap,["/api/preferences","PUT",{preferences:{favouriteRecipes:{salad:true}}}]]);
  assert.deepEqual(plain(initial.app.favouriteRecipes()),{soup:false,salad:false,toast:true});

  const otherAccount=neonFavouriteSession({localStorage,actor:{...favouriteReader,sub:"other-account"},preferences:{}});
  await otherAccount.app.init();
  assert.deepEqual(otherAccount.requests,[bootstrap]);
  assert.deepEqual(plain(otherAccount.app.favouriteRecipes()),{});

  const otherCookbook=neonFavouriteSession({localStorage,origin:"https://other.neon.example",preferences:{}});
  await otherCookbook.app.init();
  assert.deepEqual(otherCookbook.requests,[bootstrap]);
  assert.deepEqual(plain(otherCookbook.app.favouriteRecipes()),{});

  const restored=neonFavouriteSession({localStorage,sessionToken:"u".repeat(43),preferences:{favouriteRecipes:{salad:true,soup:true,bread:true}}});
  await restored.app.init();
  await nextTurn();
  assert.deepEqual(restored.requests,[bootstrap,["/api/preferences","PUT",{preferences:{favouriteRecipes:{salad:false,soup:false,toast:true}}}]]);
  assert.deepEqual(plain(restored.app.favouriteRecipes()),{bread:true,toast:true});

  const confirmed=neonFavouriteSession({localStorage,preferences:{favouriteRecipes:{bread:true,toast:true}}});
  await confirmed.app.init();
  await nextTurn();
  assert.deepEqual(confirmed.requests,[bootstrap]);
});

test("the first account save carries browser defaults and batches subsequent preference edits",async()=>{
  const localStorage=storage();
  const settingsKey="lecoookboook.settings.v1";
  const settings={theme:"light",backgroundFile:"StLucia.png",permanentIngredients:["Salt"],recipeServingCounts:{soup:6}};
  localStorage.setItem(settingsKey,JSON.stringify(settings));
  const firstWrite=Promise.withResolvers();
  const {app,inventory,requests}=neonFavouriteSession({localStorage,preferences:null,
    write:patch=>patch.theme==="dark"?firstWrite.promise:undefined});
  await app.init();
  app.queueAccountPreferences({theme:"dark"});
  app.queueAccountPreferences({defaultServings:3});
  app.saveFavourite("soup",true);
  app.saveFavourite("salad",true);

  assert.equal(requests.length,2);
  const firstBody=requests[1][2];
  assert.deepEqual(firstBody.preferences,{theme:"dark"});
  assert.equal(firstBody.initialPreferences.backgroundFile,"StLucia.png");
  assert.deepEqual(firstBody.initialPreferences.permanentIngredients,["Salt"]);
  assert.equal(Object.hasOwn(firstBody.initialPreferences,"recipeServingCounts"),false);
  assert.equal(Object.hasOwn(firstBody.initialPreferences,"favouriteRecipes"),false);
  firstWrite.resolve();
  await nextTurn();

  assert.deepEqual(requests[2],["/api/preferences","PUT",{preferences:{
    defaultServings:3,favouriteRecipes:{soup:true,salad:true}
  }}]);
  assert.equal(inventory.getSettings().theme,"dark");
  assert.equal(inventory.getSettings().backgroundFile,"StLucia.png");
  assert.equal(inventory.getSettings().recipeServingCounts.soup,6);
  assert.deepEqual(JSON.parse(localStorage.getItem(settingsKey)),settings);
  assert.deepEqual(plain(app.favouriteRecipes()),{soup:true,salad:true});
});

test("a rejected background never blocks valid changes in the same patch or a newer selection",async()=>{
  const navigator={onLine:true};
  const rejection=Promise.withResolvers();
  const {app,window,requests,inventory}=neonFavouriteSession({localStorage:storage(),navigator,
    preferences:{backgroundFile:"default.png"},write:patch=>patch.backgroundFile==="unknown.png"?rejection.promise:undefined});
  await app.init();
  navigator.onLine=false;
  app.queueAccountPreferences({backgroundFile:"unknown.png",defaultServings:2});
  app.saveFavourite("soup",true);
  navigator.onLine=true;
  window.dispatchEvent(new Event("online"));
  app.queueAccountPreferences({backgroundFile:"StLucia.png"});
  rejection.resolve(Response.json({reason:"invalidPreferences",invalidFields:["backgroundFile"]},{status:400}));
  await nextTurn();
  assert.deepEqual(requests.slice(1).map(([,,body])=>body.preferences),[
    {backgroundFile:"unknown.png",defaultServings:2,favouriteRecipes:{soup:true}},
    {backgroundFile:"StLucia.png",defaultServings:2,favouriteRecipes:{soup:true}}
  ]);
  assert.equal(inventory.getSettings().backgroundFile,"StLucia.png");
  assert.deepEqual(plain(app.favouriteRecipes()),{soup:true});
});

test("a rejected browser default is left out when retrying the first favourite save",async()=>{
  const localStorage=storage();
  localStorage.setItem("lecoookboook.settings.v1",JSON.stringify({backgroundFile:"StLucia.png",theme:"dark"}));
  const {app,requests,inventory}=neonFavouriteSession({localStorage,preferences:null,
    write:(_patch,initial)=>initial?.backgroundFile==="StLucia.png"
      ?Response.json({reason:"invalidPreferences",invalidFields:["backgroundFile"]},{status:400}):undefined});
  await app.init();
  app.saveFavourite("soup",true);
  await nextTurn();
  assert.equal(requests.length,3);
  assert.equal(requests[1][2].initialPreferences.backgroundFile,"StLucia.png");
  assert.equal(Object.hasOwn(requests[2][2].initialPreferences,"backgroundFile"),false);
  assert.deepEqual(requests[2][2].preferences,{favouriteRecipes:{soup:true}});
  assert.equal(inventory.getSettings().theme,"dark");
  assert.deepEqual(plain(app.favouriteRecipes()),{soup:true});
});

test("offline hearts wait and send one batch per reconnect until acknowledged",async()=>{
  const navigator={onLine:true};
  let attempts=0;
  const {app,window,requests}=neonFavouriteSession({localStorage:storage(),navigator,
    preferences:{favouriteRecipes:{salad:true}},write:async()=>{
      if(++attempts===1) throw new Error("The network is still unavailable.");
    }});
  await app.init();
  navigator.onLine=false;
  app.saveFavourite("salad",false);
  app.saveFavourite("toast",true);
  await nextTurn();
  const bootstrap=["/api/session?bootstrap=1","GET",undefined];
  assert.deepEqual(requests,[bootstrap]);
  assert.deepEqual(plain(app.favouriteRecipes()),{salad:false,toast:true});
  assert.equal(window.dispatchEvent(new Event("beforeunload",{cancelable:true})),true);

  navigator.onLine=true;
  window.dispatchEvent(new Event("online"));
  await nextTurn();
  const put=["/api/preferences","PUT",{preferences:{favouriteRecipes:{salad:false,toast:true}}}];
  assert.deepEqual(requests,[bootstrap,put]);

  window.dispatchEvent(new Event("online"));
  await nextTurn();
  assert.deepEqual(requests,[bootstrap,put,put]);
  assert.deepEqual(plain(app.favouriteRecipes()),{toast:true});
  window.dispatchEvent(new Event("online"));
  await nextTurn();
  assert.equal(requests.length,3);
});

test("a favourite acknowledgement skips repeated values and keeps newer changes queued",async()=>{
  const navigator={onLine:true};
  const firstWrite=Promise.withResolvers(), secondWrite=Promise.withResolvers();
  let attempts=0;
  const {app,window,requests,inventory,connection}=neonFavouriteSession({localStorage:storage(),navigator,preferences:{},
    write:()=>++attempts===1?firstWrite.promise:secondWrite.promise});
  await app.init();
  navigator.onLine=false;
  app.saveFavourite("salad",true);
  app.saveFavourite("soup",true);
  navigator.onLine=true;
  window.dispatchEvent(new Event("online"));
  app.saveFavourite("salad",false);
  app.saveFavourite("salad",true);
  app.saveFavourite("soup",false);
  firstWrite.resolve();
  await nextTurn();

  assert.deepEqual(requests,[
    ["/api/session?bootstrap=1","GET",undefined],
    ["/api/preferences","PUT",{preferences:{favouriteRecipes:{salad:true,soup:true}}}],
    ["/api/preferences","PUT",{preferences:{favouriteRecipes:{soup:false}}}]
  ]);
  assert.deepEqual(plain(inventory.pendingFavouriteChanges(connection.load())),{soup:false});
  secondWrite.resolve();
  await nextTurn();
  assert.deepEqual(plain(inventory.pendingFavouriteChanges(connection.load())),{});
  assert.deepEqual(plain(app.favouriteRecipes()),{salad:true});
});

test("an account mismatch during session restore leaves queued hearts with the original account",async()=>{
  const wrongAccount=neonFavouriteSession({localStorage:storage(),preferences:{},
    verifiedActor:{...favouriteReader,sub:"other-account"}});
  const cached=wrongAccount.connection.load();
  wrongAccount.inventory.savePendingFavouriteChanges(cached,{soup:true});
  await wrongAccount.app.init();
  wrongAccount.window.dispatchEvent(new Event("online"));
  await nextTurn();
  assert.deepEqual(wrongAccount.requests,[["/api/session?bootstrap=1","GET",undefined]]);
  assert.equal(wrongAccount.connection.load(),null);
  assert.deepEqual(plain(wrongAccount.inventory.pendingFavouriteChanges(cached)),{soup:true});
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
  await recipes.init({token,actor:{role:"writer"}});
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
  await recipes.init({token,actor:{role:"writer"}});
  await assert.rejects(recipes.save({id:"soup",title:"New soup"}),{status:409,reason:"recipeAlreadyExists"});
  assert.deepEqual(writes,[["/api/recipes","POST"]]);
  assert.equal(recipes.getCache()[0].title,neonSoup.title);
});

test("Neon sign-in persists across tabs without using the Apps Script session",async()=>{
  const localStorage=storage();
  const actor={sub:"google-user",email:"writer@example.org",role:"writer"};
  const expiresAt=Date.now()+60_000;
  const previousSession=JSON.stringify({token:"s".repeat(43),expiresAt,actor,origin:legacyGuestFavouritesScope});
  localStorage.setItem("lecoookboook.apps-script-session.v1",previousSession);
  const connected=page({neonBackendUrl,localStorage,fetchImpl:async(url,options)=>{
    assert.equal(url,`${neonBackendUrl}/auth/exchange`);
    assert.equal(options.method,"POST");
    return response({token,expiresAt,actor});
  }});
  await connected.connection.exchange({code,verifier:token});

  const newTab=page({neonBackendUrl,localStorage});
  assert.equal(newTab.connection.load().token,token);
  assert.equal(page({neonBackendUrl:"https://another-project.example",localStorage}).connection.load(),null);
  newTab.connection.clear(token);
  assert.equal(newTab.connection.load(),null);
  assert.equal(localStorage.getItem("lecoookboook.apps-script-session.v1"),previousSession);
});

test("an expired remembered Neon session is cleared on open",()=>{
  const localStorage=storage();
  localStorage.setItem("lecoookboook.neon-session.v1",JSON.stringify({
    token,expiresAt:10,origin:neonBackendUrl,actor:{sub:"google-user",email:"reader@example.org",role:"reader"}
  }));
  assert.equal(page({neonBackendUrl,localStorage,now:()=>11}).connection.load(),null);
  assert.equal(localStorage.getItem("lecoookboook.neon-session.v1"),null);
});
