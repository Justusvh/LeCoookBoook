const assert = require("node:assert/strict");
const {createHash,webcrypto} = require("node:crypto");
const {readFileSync} = require("node:fs");
const {test} = require("node:test");
const vm = require("node:vm");
const path = require("node:path");
const CookbookSettings = require("../frontend/cookbookSettings.js");

const source = readFileSync(path.join(__dirname, "..", "frontend", "recipeService.js"), "utf8");
const appSource = readFileSync(path.join(__dirname, "..", "frontend", "app.js"), "utf8");
const formsSource = readFileSync(path.join(__dirname, "..", "frontend", "forms.js"), "utf8");
const configSource = readFileSync(path.join(__dirname, "..", "frontend", "config.js"), "utf8");
const htmlSource = readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const oauthCacheSource = readFileSync(path.join(__dirname, "..", "frontend", "driveOAuthCache.js"), "utf8");
const inventorySource = readFileSync(path.join(__dirname, "..", "frontend", "inventory.js"), "utf8");
const cookbookSettingsSource = readFileSync(path.join(__dirname, "..", "frontend", "cookbookSettings.js"), "utf8");
const folderType = "application/vnd.google-apps.folder";
const rootId = "family-root";
const cacheKey = "lecoookboook.recipes.v1";

function recipe(id, fields = {}) {
  return {
    id, title: id, origin: "Italy", rating: 3, cook_time: 10, meat_type: "Vegan", pot_count: 0,
    ingredients: [{name:"Apple",quantity:"1",prep:"Slice."}], steps: [], image_paths: [], ...fields
  };
}
function recipeFileName(recipeLike = {}) {
  const source = recipeLike.title || recipeLike.id || "recipe";
  const slug = String(source).trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${slug || "recipe"}.json`;
}

function unpackUpload(headers, body) {
  const contentType = headers["Content-Type"];
  const boundary = /^multipart\/related;\s*boundary=([\w-]+)$/.exec(contentType)?.[1];
  assert.ok(boundary, `Drive upload must use multipart/related, received ${contentType}`);
  const firstHeader = Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=utf-8\r\n\r\n`);
  const nextHeader = Buffer.from(`\r\n--${boundary}\r\nContent-Type: `);
  const closing = Buffer.from(`\r\n--${boundary}--\r\n`);
  assert.ok(body.subarray(0, firstHeader.length).equals(firstHeader));
  assert.ok(body.subarray(-closing.length).equals(closing));
  const nextPart = body.indexOf(nextHeader, firstHeader.length);
  assert.notEqual(nextPart, -1, "The file must follow its metadata");
  const mediaStart = body.indexOf("\r\n\r\n", nextPart + nextHeader.length);
  assert.notEqual(mediaStart, -1, "The media part needs its own Content-Type header");
  return {
    metadata: JSON.parse(body.subarray(firstHeader.length, nextPart).toString()),
    bytes: body.subarray(mediaStart + 4, body.length - closing.length)
  };
}

function fakeDrive(timers={setTimeout,clearTimeout}) {
  const entries = new Map([[rootId, {id:rootId, name:"Family", mimeType:folderType, capabilities:{canAddChildren:true}}]]);
  const uploads = [];
  const requests = [], objectURLs = {created:[],revoked:[]};
  const identity={sub:"fixture-user",email:"fixture@example.com",name:"Fixture User"};
  const identities=new Map([["fixture-token",identity]]);
  let nextId = 0;
  const faults = {root: null, list: null, upload: null, move:null,beforeRequest:null};
  class FixtureURL extends URL {
    static createObjectURL(blob) { const url=URL.createObjectURL(blob); objectURLs.created.push(url); return url; }
    static revokeObjectURL(url) { objectURLs.revoked.push(url); URL.revokeObjectURL(url); }
  }
  function add(entry) {
    const file = {...entry, id: `drive-${++nextId}`};
    entries.set(file.id, file);
    return file;
  }
  async function fetch(url, options = {}) {
    if (url.startsWith("data:image/")) {
      const [,data] = url.split(",");
      return new Response(Buffer.from(data, "base64"), {headers:{"Content-Type":"image/webp"}});
    }
    if (url === "https://www.googleapis.com/oauth2/v3/userinfo") {
      const signedIn=identities.get(options.headers.Authorization?.slice(7));
      assert.ok(signedIn,"Drive account must be signed in");
      return new Response(JSON.stringify(signedIn));
    }
    const endpoint = new URL(url);
    assert.equal(endpoint.hostname, "www.googleapis.com");
    assert.ok(identities.has(options.headers.Authorization?.slice(7)),"Drive account must be signed in");
    assert.equal(endpoint.searchParams.get("supportsAllDrives"), "true");
    requests.push(url);
    if(faults.beforeRequest) await faults.beforeRequest(endpoint,options);
    const id = endpoint.pathname.split("/").at(-1);
    if (endpoint.pathname.startsWith("/drive/v3/files")) {
      if (!options.method || options.method === "GET") {
        if (id === "files") {
          assert.equal(endpoint.searchParams.get("includeItemsFromAllDrives"),"true");
          if (faults.list) throw faults.list;
          const q=endpoint.searchParams.get("q");
          const parent=/'([^']+)' in parents/.exec(q)?.[1];
          assert.ok(parent,`Drive list requires a parent: ${q}`);
          const name=/name='([^']+)'/.exec(q)?.[1];
          const mimeType=/mimeType='([^']+)'/.exec(q)?.[1];
          const matches=[...entries.values()].filter(file=>
            !file.trashed&&file.parents?.includes(parent)&&(!name||file.name===name)&&(!mimeType||file.mimeType===mimeType)
          );
          const index=Number(endpoint.searchParams.get("pageToken"))||0;
          return new Response(JSON.stringify({
            files:matches.slice(index,index+1),
            nextPageToken:index+1<matches.length?String(index+1):undefined
          }));
        }
        if (id === rootId && faults.root) throw faults.root;
        const file=entries.get(id);
        assert.ok(file,`Unknown Drive file ${id}`);
        if(endpoint.searchParams.get("alt")==="media") {
          return new Response(file.bytes,{headers:{"Content-Type":file.mimeType}});
        }
        return new Response(JSON.stringify(file));
      }
      const resource=JSON.parse(options.body);
      if(options.method==="POST") {
        assert.equal(id,"files");
        assert.equal(resource.mimeType,folderType);
        assert.ok(entries.has(resource.parents[0]));
        return new Response(JSON.stringify({id:add(resource).id}));
      }
      assert.equal(options.method,"PATCH");
      assert.ok(entries.has(id));
      if(endpoint.searchParams.has("addParents")) {
        if(faults.move) return new Response(JSON.stringify({error:{message:"Move failed"}}),{status:403});
        const file=entries.get(id);
        file.parents=(file.parents||[]).filter(parent=>!endpoint.searchParams.get("removeParents").split(",").includes(parent));
        file.parents.push(endpoint.searchParams.get("addParents"));
      }
      Object.assign(entries.get(id),resource);
      return new Response(JSON.stringify({id}));
    }
    assert.match(endpoint.pathname,/^\/upload\/drive\/v3\/files(?:\/[^/]+)?$/);
    assert.equal(endpoint.searchParams.get("uploadType"),"multipart");
    const {metadata, bytes} = unpackUpload(options.headers,Buffer.from(await options.body.arrayBuffer()));
    uploads.push({method:options.method, name:metadata.name, bytes});
    if (metadata.name === faults.upload) {
      return new Response(JSON.stringify({error:{errors:[{reason:"insufficientFilePermissions"}]}}),{status:403});
    }
    if (options.method === "POST") {
      assert.equal(id,"files");
      assert.equal(metadata.parents.length,1);
      assert.ok(entries.has(metadata.parents[0]));
      return new Response(JSON.stringify({id:add({...metadata,bytes}).id}));
    }
    assert.equal(options.method,"PATCH");
    assert.equal(metadata.parents,undefined,"Updating a file must preserve its parent");
    assert.ok(entries.has(id));
    Object.assign(entries.get(id),metadata,{bytes});
    return new Response(JSON.stringify({id}));
  }
  function openClient(token="fixture-token",actor=identity) {
    identities.set(token,actor);
    const storage = new Map();
    const context = vm.createContext({
      window:{LECOOOKBOOOK_CONFIG:{googleDriveFolderId:rootId}},
      localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
      fetch,Blob,URL:FixtureURL,URLSearchParams,crypto:webcrypto,console,Intl,AbortController,TextEncoder,btoa,atob,
      setTimeout:timers.setTimeout,clearTimeout:timers.clearTimeout
    });
    vm.runInContext(`${inventorySource}\n${cookbookSettingsSource}\n${source}\nglobalThis.testService = RecipeService;`,context,{filename:"recipeService.js"});
    return {service:context.testService,context,storage};
  }
  const recordedRecipes = () => [...entries.values()].filter(file=>
    file.mimeType==="application/json" && String(file.name||"").endsWith(".json") && file.name!=="cookbook-settings.json" && !file.trashed
  );
  return {...openClient(),entries,uploads,faults,recordedRecipes,requests,objectURLs,openClient};
}

function requestTimers() {
  const active=new Map();
  let nextId=0;
  return {
    active,
    setTimeout(callback,delay) {
      assert.equal(delay,60000);
      const id=++nextId;
      active.set(id,callback);
      return id;
    },
    clearTimeout(id) { active.delete(id); },
    expire() {
      assert.equal(active.size,1);
      active.values().next().value();
    }
  };
}
function untilAborted(signal) {
  return new Promise((resolve,reject)=>{
    if(signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort",()=>reject(signal.reason),{once:true});
  });
}

test("stalled Drive save requests abort with a useful timeout and can be retried",async()=>{
  const timers=requestTimers();
  const {service,faults,requests,recordedRecipes}=fakeDrive(timers);
  await service.initDrive("fixture-token");
  assert.equal(timers.active.size,0,"Successful requests must release their timers");
  let signal;
  faults.beforeRequest=(endpoint,options)=>{
    signal=options.signal;
    return untilAborted(signal);
  };
  const before=requests.length;
  const saving=service.save(recipe("stalled"));
  assert.ok(signal,"The request must receive a real abort signal");
  timers.expire();
  await assert.rejects(saving,error=>error.reason==="driveRequestTimeout"&&/whether the recipe was saved/.test(error.message));
  assert.equal(signal.aborted,true);
  assert.equal(requests.length,before+1,"A timeout must not trigger an automatic retry");
  assert.equal(recordedRecipes().length,0);
  assert.equal(timers.active.size,0);
  faults.beforeRequest=null;
  await service.save(recipe("stalled"));
  assert.equal(recordedRecipes().length,1);
  assert.equal(timers.active.size,0);
  faults.list=new Error("Network unavailable");
  await assert.rejects(service.save(recipe("offline")),/Network unavailable/);
  assert.equal(timers.active.size,0,"Rejected requests must also release their timers");
});

test("Drive timeouts also cover reading metadata and upload response bodies",async()=>{
  for(const phase of ["metadata","upload"]) {
    const timers=requestTimers();
    const {service,context,recordedRecipes}=fakeDrive(timers);
    await service.initDrive("fixture-token");
    const originalFetch=context.fetch;
    let responseReady;
    const reached=new Promise(resolve=>responseReady=resolve);
    let signal;
    context.fetch=async(url,options)=>{
      const response=await originalFetch(url,options);
      const upload=url.startsWith("https://www.googleapis.com/upload/");
      if(upload!==(phase==="upload")) return response;
      signal=options.signal;
      return {
        ok:response.ok,status:response.status,
        [upload?"json":"text"]:()=>{
          responseReady();
          return untilAborted(signal);
        }
      };
    };
    const saving=service.save(recipe(`stalled-${phase}`));
    await reached;
    assert.equal(signal.aborted,false);
    timers.expire();
    await assert.rejects(saving,error=>error.reason==="driveRequestTimeout");
    assert.equal(signal.aborted,true);
    assert.equal(timers.active.size,0);
    if(phase==="upload") assert.equal(recordedRecipes().length,1,"A timed-out response may follow a completed remote write");
  }
});

test("cache write failures accurately report when a recipe was already saved to Drive",async()=>{
  for(const key of [cacheKey,"lecoookboook.local-recipes.v1"]) {
    const {service,context,recordedRecipes}=fakeDrive();
    await service.initDrive("fixture-token");
    const originalWrite=context.localStorage.setItem;
    const cause=Object.assign(new Error("Storage full"),{name:"QuotaExceededError"});
    context.localStorage.setItem=(target,value)=>{
      if(target===key) throw cause;
      originalWrite(target,value);
    };
    await assert.rejects(service.save(recipe("saved-remotely")),error=>
      error.recipeSaved===true&&error.reason==="recipeCacheWriteFailed"&&
      error.savedRecipe.id==="saved-remotely"&&error.cause===cause&&/saved to Google Drive/.test(error.message)
    );
    assert.equal(recordedRecipes().length,1);
    assert.equal(JSON.parse(recordedRecipes()[0].bytes).id,"saved-remotely");
  }
});

test("local-only storage failures retain their cause without claiming a Drive save",async()=>{
  const {service,context,recordedRecipes}=fakeDrive();
  const cause=Object.assign(new Error("Storage full"),{name:"QuotaExceededError"});
  context.localStorage.setItem=()=>{throw cause;};
  await assert.rejects(service.save(recipe("local")),error=>error===cause&&!error.recipeSaved);
  assert.equal(recordedRecipes().length,0);
});

test("shared Drive storage requests the full Drive scope", () => {
  assert.match(configSource,/googleDriveScope:\s*"https:\/\/www\.googleapis\.com\/auth\/drive"/);
  assert.match(configSource,/googleOAuthRedirectUri:\s*"https:\/\/[^"]+\/"/);
  assert.match(appSource,/googleDriveScope/);
  assert.match(appSource,/popup_failed_to_open/);
  assert.match(appSource,/accounts\.google\.com\/o\/oauth2\/v2\/auth/);
  assert.match(appSource,/consumeDriveRedirect/);
  assert.doesNotMatch(appSource,/scope:\s*"https:\/\/www\.googleapis\.com\/auth\/drive\.file"/);
  assert.match(htmlSource,/config\.js\?v=/);
  assert.match(htmlSource,/app\.js\?v=/);
  assert.match(htmlSource,/recipeService\.js\?v=/);
});

test("Drive OAuth cache preserves the original expiry when saving a cached token", () => {
  const storage = new Map();
  const context = vm.createContext({
    localStorage:{
      getItem:key=>storage.get(key)??null,
      setItem:(key,value)=>storage.set(key,value),
      removeItem:key=>storage.delete(key)
    }
  });
  vm.runInContext(oauthCacheSource + "\nglobalThis.testCache = DriveOAuthCache;",context);
  const cache=context.testCache;

  assert.equal(cache.save({access_token:"cached-token",expires_in:3600},1000),true);
  const token=cache.load();
  assert.equal(token.access_token,"cached-token");
  assert.equal(token.expires_at,3601000);
  assert.equal(cache.usable(token,1000),true);
  assert.equal(cache.usable(token,3600999),true);
  assert.equal(cache.usable(token,3601000),false);
  assert.equal(cache.save(token,3601001),true);
  assert.equal(cache.load().expires_at,3601000,"Restoring a cached token must not extend its expiry");
  cache.clear();
  assert.equal(cache.load(),null);
});

function driveAuthorization({initialize=async()=>[recipe("shared")]}={}) {
  let now=1000, nextTimer=0, oauth;
  const timers=new Map(),initializations=[],prompts=[],redirects=[];
  let disconnects=0;
  const storage=new Map();
  const localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)};
  const driveButton={},toastRegion={appendChild(){}},app={};
  const google={accounts:{oauth2:{initTokenClient(config) {
    oauth=config;
    return {requestAccessToken:options=>prompts.push(options.prompt)};
  }}}};
  const origin="https://cook.example",pathname="/cookbook/";
  const context=vm.createContext({
    Date:{now:()=>now},URL,URLSearchParams,crypto:webcrypto,localStorage,sessionStorage:localStorage,google,
    location:{protocol:"https:",origin,pathname,hash:"#/",assign:url=>redirects.push(new URL(url))},
    window:{google,addEventListener(){},LECOOOKBOOOK_CONFIG:{googleOAuthClientId:"cookbook",googleOAuthRedirectUri:origin+pathname}},
    document:{
      baseURI:origin+pathname,
      getElementById:id=>({app,"drive-auth":driveButton,"toast-region":toastRegion})[id]??null,
      querySelectorAll:()=>[],
      documentElement:{style:{setProperty(){}}},createElement:()=>({remove(){}})
    },
    Inventory:{getSettings:()=>({})},
    RecipeService:{
      async initDrive(token) { initializations.push(token);return initialize(token); },
      disconnectDrive() { disconnects++; },
      appBackgroundImageSource:()=>"",async loadAppBackgroundImage() {}
    },
    setTimeout(callback,delay) { timers.set(++nextTimer,{callback,due:now+delay});return nextTimer; },
    clearTimeout:id=>timers.delete(id)
  });
  const appForTest=appSource.replace("function route() {","function route() { return;")
    .replace("return {init,toast};",`return {restoreDriveConnection,connectDrive,driveErrorMessage,recipes:()=>recipes};`);
  assert.notEqual(appForTest,appSource);
  const {app:api,cache}=vm.runInContext(`${oauthCacheSource}\n${formsSource}\n${appForTest}\n({app:App,cache:DriveOAuthCache});`,context);
  cache.save({access_token:"cached-token",expires_at:1500});
  return {
    api,cache,driveButton,initializations,prompts,redirects,disconnects:()=>disconnects,
    popupError:type=>oauth.error_callback({type}),
    advance(milliseconds) {
      now+=milliseconds;
      for(const [id,timer] of timers) if(timer.due<=now) { timers.delete(id);timer.callback(); }
    }
  };
}

test("Drive restores a token through its last second and waits for a click after expiry",async()=>{
  assert.match(htmlSource,/driveOAuthCache\.js\?v=/);
  const drive=driveAuthorization();
  await drive.api.restoreDriveConnection();
  assert.deepEqual(drive.initializations,["cached-token"]);
  drive.advance(499);
  assert.equal(drive.driveButton.textContent,"Drive connected");
  drive.advance(1);
  assert.equal(drive.driveButton.textContent,"Reconnect Drive");
  assert.equal(drive.disconnects(),0);
  assert.deepEqual(drive.prompts,[]);
  assert.equal(drive.api.recipes()[0].id,"shared");

  drive.api.connectDrive();
  assert.deepEqual(drive.prompts,[""]);
  drive.popupError("popup_failed_to_open");
  assert.equal(drive.redirects.length,1);
  assert.equal(drive.redirects[0].searchParams.has("prompt"),false);
});

test("closing the account chooser preserves the active Drive session",async()=>{
  const drive=driveAuthorization();
  await drive.api.restoreDriveConnection();
  drive.api.connectDrive();
  assert.deepEqual(drive.prompts,["select_account"]);
  drive.popupError("popup_closed");
  assert.equal(drive.driveButton.textContent,"Drive connected");
  assert.equal(drive.cache.load().access_token,"cached-token");
  assert.equal(drive.disconnects(),0);
});

test("Drive restore keeps credentials on temporary failures and clears rejected credentials",async()=>{
  for(const status of [503,401]) {
    const drive=driveAuthorization({initialize:async()=>{throw Object.assign(new Error("Drive failed"),{status});}});
    await drive.api.restoreDriveConnection();
    assert.deepEqual(drive.initializations,["cached-token"]);
    assert.equal(drive.cache.load()?.access_token,status===503?"cached-token":undefined);
    assert.deepEqual(drive.prompts,[]);
  }
});

test("a rejected active token prompts reconnect and preserves a newer token from another tab",async()=>{
  const drive=driveAuthorization();
  await drive.api.restoreDriveConnection();
  drive.cache.save({access_token:"another-tab",expires_at:2000});
  assert.match(drive.api.driveErrorMessage({status:401}),/Connect Drive again/);
  assert.equal(drive.driveButton.textContent,"Reconnect Drive");
  assert.equal(drive.api.recipes()[0].id,"shared");
  assert.equal(drive.cache.load().access_token,"another-tab");
  assert.equal(drive.disconnects(),0);
});

test("Drive operations use authenticated REST requests directly", () => {
  assert.match(source,/async function driveJson/);
  assert.doesNotMatch(source,/\bgapi\b/);
});

test("connected saves send valid Drive multipart data and reload from the recipe folder", async () => {
  const drive = fakeDrive();
  const {service,uploads,entries,storage,recordedRecipes} = drive;
  const image = Buffer.from([0,255,13,10,128,45,54]);
  const withPhoto = recipe("recipe-one",{image_paths:[`data:image/webp;base64,${image.toString("base64")}`]});
  await service.initDrive("fixture-token");
  assert.equal(entries.size,2,"Connecting creates shared cookbook settings without moving recipes");
  await service.save(withPhoto);
  await service.save(recipe("recipe-two"));
  const file = recordedRecipes().find(entry=>JSON.parse(entry.bytes).id==="recipe-one");
  assert.ok(file);
  assert.equal(file.name,recipeFileName(withPhoto));
  const parents = [entries.get(file.parents[0]),entries.get(entries.get(file.parents[0]).parents[0])];
  assert.deepEqual(parents.map(parent=>parent.name),["recipe-one","uncategorized"]);
  assert.equal(entries.get(parents[1].parents[0]).name,"recipes");
  const storedRecipe = JSON.parse(file.bytes);
  assert.equal(storedRecipe.ingredients[0].prep,"Slice.");
  assert.match(storedRecipe.image_paths[0],/\.webp$/);
  const attachment = [...entries.values()].find(entry=>entry.name===storedRecipe.image_paths[0]);
  assert.ok(attachment.bytes.equals(image));
  assert.deepEqual(uploads.map(upload=>upload.method),["POST","POST","POST","POST"]);
  const refreshed = await service.list();
  assert.deepEqual(Array.from(refreshed,item=>item.id).sort(),["recipe-one","recipe-two"]);
  const preview = service.imageSource(withPhoto.id,storedRecipe.image_paths[0]);
  assert.match(preview,/^blob:/);
  assert.ok(Buffer.from(await (await fetch(preview)).arrayBuffer()).equals(image));
  assert.ok(!storage.get(cacheKey).includes("blob:"),"Drive preview URLs must stay out of storage");
  await service.save({...refreshed.find(item=>item.id==="recipe-one"),cook_time:25});
  assert.equal(uploads.at(-1).method,"PATCH");
  assert.equal(JSON.parse(file.bytes).cook_time,25);
  assert.equal(recordedRecipes().length,2);
  service.disconnectDrive();
});

test("parallel Drive saves share new category folders and keep colliding recipe slugs separate",{timeout:5000},async t=>{
  const {service,entries,faults,recordedRecipes}=fakeDrive();
  await service.initDrive("fixture-token");
  const first=recipe("soup-one",{title:"Fresh Soup",category:"Dinner"});
  const second=recipe("soup-two",{title:"Fresh Soup!",category:"Dinner"});
  const creatingRoot=deferred(),releaseRoot=deferred();
  const uploadingFirst=deferred(),releaseFirst=deferred();
  t.signal.addEventListener("abort",()=>{
    releaseRoot.resolve();
    releaseFirst.resolve();
  },{once:true});
  faults.beforeRequest=async(endpoint,options)=>{
    if(endpoint.pathname==="/drive/v3/files"&&options.method==="POST"&&JSON.parse(options.body).name==="recipes") {
      creatingRoot.resolve();
      await releaseRoot.promise;
    }
    if(endpoint.pathname==="/upload/drive/v3/files") {
      const {metadata,bytes}=unpackUpload(options.headers,Buffer.from(await options.body.arrayBuffer()));
      if(metadata.mimeType==="application/json"&&JSON.parse(bytes).id===first.id) {
        uploadingFirst.resolve();
        await releaseFirst.promise;
      }
    }
  };

  const firstSave=service.save(first);
  await creatingRoot.promise;
  const secondSave=service.save(second);
  // Let the second save discover the empty hierarchy before the first creates it.
  await new Promise(resolve=>setImmediate(resolve));
  releaseRoot.resolve();
  await uploadingFirst.promise;
  try {
    assert.equal((await secondSave).id,second.id);
    assert.deepEqual(Array.from(service.getCache(),item=>item.id).filter(id=>id===first.id||id===second.id),[second.id]);
  } finally { releaseFirst.resolve(); }
  assert.equal((await firstSave).id,first.id);

  const folders=[...entries.values()].filter(entry=>entry.mimeType===folderType);
  const roots=folders.filter(folder=>folder.name==="recipes");
  const categories=folders.filter(folder=>folder.appProperties?.cookbookCategory==="Dinner");
  assert.equal(roots.length,1);
  assert.equal(categories.length,1);
  assert.deepEqual(categories[0].parents,[roots[0].id]);
  const recipeFolders=recordedRecipes().map(file=>entries.get(file.parents[0]));
  assert.equal(new Set(recipeFolders.map(folder=>folder.id)).size,2);
  assert.ok(recipeFolders.every(folder=>folder.name==="fresh-soup"&&folder.parents[0]===categories[0].id));
  assert.deepEqual(Array.from(service.getCache(),item=>item.id).filter(id=>id===first.id||id===second.id).sort(),[first.id,second.id]);
  assert.deepEqual(Array.from(await service.list(),item=>item.id).sort(),[first.id,second.id]);
});

test("sectioned recipe metadata survives local and Drive saves, reloads and category moves",async()=>{
  const {service,recordedRecipes,uploads}=fakeDrive();
  const original=recipe("overnight",{category:"Dinner",advance_prep:true,cook_time_excludes_advance_wait:true,advance_prep_note:"Rest overnight.",
    ingredients:[{id:"flour",name:"Flour",quantity:"500 g",section:"Dough"},{id:"oil",name:"Olive Oil",quantity:"1 tbsp",section:"Topping"}],
    steps:[{section:"Day before",stage:"prep",action:"Mix the dough.",ingredient_ids:["flour"],heat:"none",duration:0},
      {section:"Cooking",stage:"finish",action:"Add the oil.",ingredient_ids:["oil"],heat:"none",duration:0}],
    recipe_extension:{source:"family"}
  });
  const before=JSON.stringify(original);
  const local=await service.save(original);
  assert.equal(local.schema_version,3);
  assert.equal(local.advance_prep_note,"Rest overnight.");
  assert.equal(local.cook_time_excludes_advance_wait,true);
  await service.initDrive("fixture-token");
  const shared=await service.save({...local,category:"Bread"});
  const stored=JSON.parse(recordedRecipes()[0].bytes);
  assert.equal(stored.category,"Bread");
  assert.equal(stored.advance_prep,true);
  assert.equal(stored.cook_time_excludes_advance_wait,true);
  assert.deepEqual(stored.ingredients,original.ingredients);
  assert.deepEqual(stored.steps,original.steps);
  assert.deepEqual(stored.recipe_extension,original.recipe_extension);
  const reloaded=(await service.list()).find(item=>item.id===original.id);
  assert.equal(reloaded.schema_version,3);
  assert.equal(reloaded.advance_prep_note,original.advance_prep_note);
  assert.equal(reloaded.cook_time_excludes_advance_wait,true);
  assert.deepEqual(JSON.parse(JSON.stringify(reloaded.ingredients)),original.ingredients);
  await service.save({...shared,category:"Dinner"});
  assert.equal(JSON.parse(recordedRecipes()[0].bytes).category,"Dinner");
  assert.equal(uploads.at(-1).method,"PATCH");
  assert.equal(JSON.stringify(original),before);
  service.disconnectDrive();
});

test("advance-prep timing notes clear on complete saves while partial legacy saves retain them",async()=>{
  for(const connected of [false,true]) {
    const {service,recordedRecipes,storage}=fakeDrive();
    if(connected) await service.initDrive("fixture-token");
    const original=recipe("advance-note",{advance_prep:true,cook_time_excludes_advance_wait:true,advance_prep_note:"Rest overnight.",extension:{source:"family"}});
    const before=JSON.stringify(original);
    await service.save(original);
    if(connected) {
      const cached=JSON.parse(storage.get(cacheKey));
      delete cached.find(item=>item.id===original.id).advance_prep_note;
      storage.set(cacheKey,JSON.stringify(cached));
    }
    const partial=await service.save({id:original.id,cook_time:25});
    assert.equal(partial.advance_prep_note,"Rest overnight.");
    assert.equal(partial.advance_prep,true);
    assert.equal(partial.extension.source,"family");
    const persisted=async()=>connected ? JSON.parse(recordedRecipes()[0].bytes) : service.getCache().find(item=>item.id===original.id);
    for(const advance_prep_note of [undefined,"","  \n "]) {
      await service.save({...original});
      const draft={...original,advance_prep:true};
      if(advance_prep_note===undefined) delete draft.advance_prep_note;
      else draft.advance_prep_note=advance_prep_note;
      const result=await service.save(draft);
      assert.equal(result.advance_prep,true);
      assert.equal(Object.hasOwn(result,"advance_prep_note"),false);
      assert.equal(Object.hasOwn(await persisted(),"advance_prep_note"),false);
      assert.equal(result.extension.source,"family");
    }
    await service.save(original);
    const off=await service.save({...original,advance_prep:false});
    assert.equal(off.advance_prep,false);
    assert.equal(Object.hasOwn(off,"advance_prep_note"),false);
    assert.equal(Object.hasOwn(off,"cook_time_excludes_advance_wait"),false);
    assert.equal(Object.hasOwn(await persisted(),"advance_prep_note"),false);
    assert.equal(JSON.stringify(original),before);
    if(connected) {
      const reloaded=(await service.list()).find(item=>item.id===original.id);
      assert.equal(reloaded.advance_prep,false);
      assert.equal(Object.hasOwn(reloaded,"advance_prep_note"),false);
    }
    service.disconnectDrive();
  }
});

test("a failed Drive upload leaves the saved copy intact and a retry updates the same file", async () => {
  const {service,faults,recordedRecipes,uploads} = fakeDrive();
  await service.initDrive("fixture-token");
  const original = recipe("existing");
  await service.save(original);
  const id = recordedRecipes()[0].id;
  faults.upload = recipeFileName(original);
  await assert.rejects(service.save({...original,cook_time:25}),error=>
    error.status === 403 && error.reason === "insufficientFilePermissions"
  );
  assert.equal(service.getCache()[0].cook_time,10);
  assert.equal(JSON.parse(recordedRecipes()[0].bytes).cook_time,10);
  faults.upload = null;
  await service.save({...original,cook_time:25});
  assert.equal(uploads.at(-1).method,"PATCH");
  assert.equal(recordedRecipes()[0].id,id);
  assert.equal(recordedRecipes().length,1);
});

test("replacing a photo cannot change the old recipe when its JSON upload fails", async () => {
  const {service,faults,entries,recordedRecipes,uploads} = fakeDrive();
  const photo = bytes=>`data:image/webp;base64,${Buffer.from(bytes).toString("base64")}`;
  const original = recipe("photo-replacement",{image_paths:[photo([1,2]),photo([3,4])]});
  await service.initDrive("fixture-token");
  await service.save(original);
  const shared = recordedRecipes()[0];
  const oldPaths = JSON.parse(shared.bytes).image_paths;
  faults.upload = recipeFileName(original);
  const updated = {...original,image_paths:[original.image_paths[1],photo([5,6])]};
  await assert.rejects(service.save(updated),error=>error.status===403);
  assert.deepEqual(JSON.parse(shared.bytes).image_paths,oldPaths);
  const oldPhotos=oldPaths.map(name=>{
    const file=[...entries.values()].find(entry=>entry.name===name);
    return Array.from(file.bytes);
  });
  assert.deepEqual(oldPhotos,[[1,2],[3,4]]);
  faults.upload = null;
  const requestCount = uploads.length;
  await service.save(updated);
  assert.deepEqual(uploads.slice(requestCount).map(upload=>upload.name),[recipeFileName(updated)]);
  assert.equal(JSON.parse(shared.bytes).image_paths[0],oldPaths[1]);
});

test("failed folder access or listing clears authentication and leaves the browser library intact", async () => {
  const {service,faults,uploads} = fakeDrive();
  await service.save(recipe("device-only"));
  faults.root = {status:404};
  await assert.rejects(service.initDrive("fixture-token"),error=>error.status===404);
  faults.root = null;
  faults.list = {status:403};
  await assert.rejects(service.initDrive("fixture-token"),error=>error.status===403);
  await service.save(recipe("still-local"));
  assert.deepEqual(uploads,[]);
  assert.equal(service.getCache()[0].id,"still-local");
  assert.equal(service.getCache()[1].id,"device-only");
});

test("connecting retains old and newly saved device recipes until they are explicitly shared", async () => {
  const {service,uploads,storage,recordedRecipes} = fakeDrive();
  const prior = recipe("saved-before-update");
  storage.set(cacheKey,JSON.stringify([prior]));
  const local = recipe("saved-while-disconnected");
  await service.save(local);
  const connected = await service.initDrive("fixture-token");
  assert.deepEqual(Array.from(connected,item=>item.id),[local.id,prior.id]);
  assert.equal(uploads.length,1);
  await service.save(local);
  assert.equal(uploads.length,2);
  assert.equal(JSON.parse(recordedRecipes()[0].bytes).id,local.id);
  const refreshed = await service.list();
  assert.deepEqual(Array.from(refreshed,item=>item.id),[prior.id,local.id]);
});

test("a device-only upload keeps its ID and photos and survives an interrupted direct Drive write", async () => {
  const {service,entries,faults,recordedRecipes,storage} = fakeDrive();
  const image = Buffer.from([0,255,1,2,3]);
  const imageURL = `data:image/webp;base64,${image.toString("base64")}`;
  const externalPhoto = "https://example.com/recipe.jpg";
  const local = recipe("local-potato",{image_paths:[imageURL,externalPhoto]});
  assert.equal(service.isDeviceOnlyRecipe("seed-chicken-curry"),false);
  await service.save(local);
  assert.equal(service.isDeviceOnlyRecipe(local.id),true);
  assert.equal(service.canUploadDeviceOnlyRecipe(local.id),false);
  await assert.rejects(service.uploadDeviceOnlyRecipe(local.id),{reason:"recipeUploadPermissionRequired"});

  addFolder(entries,"shared-folder","shared");
  addRecipe(entries,"shared-json","shared-folder",recipe("shared"));
  await service.initDrive("fixture-token");
  assert.equal(service.isDeviceOnlyRecipe("shared"),false);
  assert.equal(service.canUploadDeviceOnlyRecipe(local.id),true);

  faults.upload = recipeFileName(local);
  await assert.rejects(service.uploadDeviceOnlyRecipe(local.id),{status:403});
  assert.equal(service.isDeviceOnlyRecipe(local.id),true);
  assert.deepEqual(Array.from(service.getCache().find(item=>item.id===local.id).image_paths),[imageURL,externalPhoto]);

  faults.upload = null;
  const shared = await service.uploadDeviceOnlyRecipe(local.id);
  assert.equal(shared.id,local.id);
  const [filename,link] = shared.image_paths;
  assert.match(filename,/^image-.*\.webp$/);
  assert.equal(link,externalPhoto);
  const photo = [...entries.values()].find(entry=>entry.name===filename);
  assert.ok(photo.bytes.equals(image));
  const preview = service.imageSource(local.id,filename);
  assert.match(preview,/^blob:/);
  assert.ok(Buffer.from(await (await fetch(preview)).arrayBuffer()).equals(image));
  const stored = recordedRecipes().map(entry=>JSON.parse(entry.bytes)).find(item=>item.id===local.id);
  assert.deepEqual(stored.image_paths,[filename,externalPhoto]);
  assert.deepEqual(JSON.parse(storage.get("lecoookboook.local-recipes.v1")).ids,[]);
  assert.equal(service.isDeviceOnlyRecipe(local.id),false);
});

test("device-only upload cannot overwrite a direct Drive recipe added after connecting", async () => {
  const {service,entries,storage} = fakeDrive();
  const local = await service.save(recipe("same-id",{title:"Device copy"}));
  await service.initDrive("fixture-token");
  addFolder(entries,"shared-folder","shared");
  const remote = addRecipe(entries,"shared-json","shared-folder",recipe(local.id,{title:"Shared copy"}));

  await assert.rejects(service.uploadDeviceOnlyRecipe(local.id),{status:409,reason:"recipeAlreadyExists"});
  assert.equal(JSON.parse(remote.bytes).title,"Shared copy");
  assert.equal(JSON.parse(storage.get(cacheKey)).find(item=>item.id===local.id).title,"Device copy");
  assert.equal(service.isDeviceOnlyRecipe(local.id),true);
});

test("an uploaded recipe stops showing as device-only when only the browser update fails", async () => {
  const {service,context,recordedRecipes,storage} = fakeDrive();
  const local = await service.save(recipe("local-potato"));
  await service.initDrive("fixture-token");
  context.localStorage.setItem=()=>{throw new Error("Storage blocked");};

  await assert.rejects(service.uploadDeviceOnlyRecipe(local.id),{
    reason:"recipeCacheWriteFailed",recipeSaved:true
  });
  assert.equal(JSON.parse(recordedRecipes()[0].bytes).id,local.id);
  assert.equal(service.isDeviceOnlyRecipe(local.id),false);
  assert.deepEqual(JSON.parse(storage.get("lecoookboook.local-recipes.v1")).ids,[local.id]);
});

test("managed device-only upload checks contributor access and preserves the local copy until sharing succeeds", async () => {
  const {service,context,storage} = fakeDrive();
  context.window.LECOOOKBOOOK_CONFIG.appsScriptUrl="https://script.google.com/macros/s/test/exec";
  const imageURL="data:image/webp;base64,AQID";
  const local=recipe("local-potato",{image_paths:[imageURL]});
  const shared=recipe("shared");
  const pending=recipe("pending",{pending:true});
  storage.set(cacheKey,JSON.stringify([local,shared,pending,recipe("unmarked-cache")]));
  storage.set("lecoookboook.local-recipes.v1",JSON.stringify({ids:[local.id,shared.id,pending.id],reconciled:true}));
  const catalog={recipes:[shared,pending],settings:{},assets:[]};
  const uploads=[];
  let uploadError=new Error("Connection interrupted");
  context.CookbookConnection={
    loadPublicCatalog:async()=>catalog,
    async request(path,{token,method,body}) {
      assert.equal(token,"writer-session");
      if(path==="/api/cookbook") return catalog;
      assert.equal(path,"/api/recipes");
      assert.equal(method,"POST");
      uploads.push(body);
      if(uploadError) throw uploadError;
      return {...body,canModify:true,image_paths:["saved.webp"]};
    }
  };

  assert.equal(service.isDeviceOnlyRecipe(local.id),true);
  assert.equal(service.isDeviceOnlyRecipe("unmarked-cache"),false);
  await assert.rejects(service.uploadDeviceOnlyRecipe(local.id),{reason:"recipeUploadPermissionRequired"});
  await service.initManaged({token:"writer-session",actor:{role:"reader"}});
  assert.equal(service.isDeviceOnlyRecipe(shared.id),false);
  assert.equal(service.isDeviceOnlyRecipe(pending.id),false);
  assert.equal(service.canUploadDeviceOnlyRecipe(local.id),false);
  await assert.rejects(service.uploadDeviceOnlyRecipe(local.id),{reason:"recipeUploadPermissionRequired"});
  assert.equal(uploads.length,0);

  await service.initManaged({token:"writer-session",actor:{role:"writer"}});
  assert.equal(service.canUploadDeviceOnlyRecipe(local.id),true);
  await assert.rejects(service.uploadDeviceOnlyRecipe(local.id),uploadError);
  assert.equal(service.isDeviceOnlyRecipe(local.id),true);
  assert.deepEqual(Array.from(service.getCache().find(item=>item.id===local.id).image_paths),[imageURL]);

  uploadError=null;
  const saved=await service.uploadDeviceOnlyRecipe(local.id);
  assert.equal(saved.id,local.id);
  assert.deepEqual(Array.from(saved.image_paths),["saved.webp"]);
  assert.deepEqual(uploads.map(item=>[item.id,item.image_paths[0]]),[[local.id,imageURL],[local.id,imageURL]]);
  assert.equal(service.isDeviceOnlyRecipe(local.id),false);
  assert.equal(JSON.parse(storage.get("lecoookboook.managed-local-recipes.v1")).some(item=>item.id===local.id),false);
});

test("an Apps Script save reuses confirmed upload bytes until the next catalog version", async () => {
  const {service,context,objectURLs} = fakeDrive();
  context.window.LECOOOKBOOOK_CONFIG.appsScriptUrl="https://script.google.com/macros/s/test/exec";
  const bytes=Buffer.from([1,2,3]);
  const base64=bytes.toString("base64");
  const uploadedName=`image-${createHash("sha256").update(base64).digest("base64url")}.jpg`;
  const draft=recipe("saved-photo",{image_paths:[`data:image/jpeg;base64,${base64}`,"data:image/webp;base64,BAUG"]});
  const saved=recipe(draft.id,{canModify:true,image_paths:["existing.webp",uploadedName]});
  const asset={recipeId:saved.id,name:uploadedName,key:"k".repeat(43),mimeType:"image/jpeg"};
  let catalog={recipes:[],settings:{},assets:[]};
  let reads=0;
  context.CookbookConnection={
    loadPublicCatalog:async()=>catalog,
    async request(path,{method,body}) {
      if(path==="/api/cookbook") return catalog;
      assert.equal(path,"/api/recipes");
      assert.equal(method,"POST");
      assert.deepEqual(Array.from(body.image_paths),draft.image_paths);
      return saved;
    },
    async loadPublicPhoto(photo) {
      assert.equal(photo,asset);
      reads++;
      return new Blob(["changed in Drive"],{type:asset.mimeType});
    }
  };
  await service.initManaged({token:"writer-session",actor:{role:"writer"}});
  await service.save(draft);

  const preview=service.imageSource(saved.id,uploadedName);
  assert.match(preview,/^blob:/);
  assert.deepEqual(Buffer.from(await (await fetch(preview)).arrayBuffer()),bytes);
  assert.equal(await service.loadRecipeImage(saved.id,uploadedName),preview);
  assert.equal(service.imageSource(saved.id,"existing.webp"),"");
  assert.equal(reads,0);

  catalog={...catalog,recipes:[saved],assets:[asset]};
  await service.list();
  assert.equal(service.imageSource(saved.id,uploadedName),"");
  assert.ok(objectURLs.revoked.includes(preview));
  const current=await service.loadRecipeImage(saved.id,uploadedName);
  assert.notEqual(current,preview);
  assert.equal(await (await fetch(current)).text(),"changed in Drive");
  service.disconnectDrive();
  assert.ok(objectURLs.revoked.includes(current));
  assert.equal(service.imageSource(saved.id,uploadedName),"");
});

test("shared recipe JSON includes a stable author and only that author can modify or delete it", async () => {
  const {service,recordedRecipes} = fakeDrive();
  await service.initDrive("fixture-token");
  const saved=await service.save(recipe("authored"));
  assert.equal(saved.author,"fixture@example.com");
  assert.equal(JSON.parse(recordedRecipes()[0].bytes).author,"fixture@example.com");
  await assert.rejects(service.save({...saved,author:"another@example.com",rating:5}),error=>
    error.status===403&&error.reason==="recipeOwnedByAnotherAuthor"
  );
  await service.remove("authored");
  assert.equal(recordedRecipes().length,0);

  await assert.rejects(service.save(recipe("someone-elses",{author:"another@example.com"})),error=>
    error.status===403&&error.reason==="recipeOwnedByAnotherAuthor"
  );
  await assert.rejects(service.save(recipe("someone-elses",{author:"another@example.com",rating:4})),error=>
    error.status===403&&error.reason==="recipeOwnedByAnotherAuthor"
  );
});

test("the configured Drive folder owner can edit and delete recipes by another author while preserving attribution",async()=>{
  const {service,entries,faults}=fakeDrive();
  entries.get(rootId).ownedByMe=true;
  addFolder(entries,"member-folder","member");
  addFolder(entries,"keep-folder","keep");
  const author="another@example.com";
  const file=addRecipe(entries,"member-json","member-folder",recipe("member",{author}));
  const keep=addRecipe(entries,"keep-json","keep-folder",recipe("keep",{author}));
  const original=(await service.initDrive("fixture-token")).find(item=>item.id==="member");

  assert.equal(service.canManageCookbook(),true);
  assert.equal(service.isRecipeAuthor(original),false);
  assert.equal(service.canModifyRecipe(original),true);
  faults.upload=recipeFileName(original);
  await assert.rejects(service.save({...original,cook_time:20}),error=>error.status===403&&error.reason==="insufficientFilePermissions");
  assert.equal(JSON.parse(file.bytes).cook_time,original.cook_time);
  faults.upload=null;
  const saved=await service.save({...original,author:"fixture@example.com",cook_time:20});
  assert.equal(saved.author,author);
  assert.equal(JSON.parse(file.bytes).author,author);
  assert.equal(JSON.parse(file.bytes).cook_time,20);
  await assert.rejects(service.save(recipe("forged",{author})),error=>error.reason==="recipeOwnedByAnotherAuthor");
  await service.remove(original.id);
  assert.equal(file.trashed,true);
  assert.notEqual(keep.trashed,true);
});

test("device saves preserve cached Human markers and reject effective changes without an owner",async()=>{
  const {service,storage,uploads}=fakeDrive();
  const verified=recipe("verified",{human:true});
  storage.set(cacheKey,JSON.stringify([verified]));
  const edited=await service.save({id:verified.id,spicy:true});
  assert.equal(edited.human,true);
  assert.equal(edited.spicy,true);
  assert.equal((await service.save({...edited,human:true})).human,true);
  const cached=storage.get(cacheKey);
  for(const proposed of [{id:verified.id,human:false},recipe("new",{human:true})]) {
    await assert.rejects(service.save(proposed),error=>error.status===403&&error.reason==="cookbookOwnerRequired");
  }
  await assert.rejects(service.save({id:verified.id,human:"false"}),/must be a boolean/);
  assert.equal(storage.get(cacheKey),cached);
  assert.deepEqual(uploads,[]);
});

test("a recipe author cannot apply or clear the Human marker without owning the Drive folder",async()=>{
  const {service,entries,uploads,storage}=fakeDrive();
  addFolder(entries,"recipe-folder","recipe");
  const original=recipe("recipe",{author:"fixture@example.com"});
  const file=addRecipe(entries,"recipe-json","recipe-folder",original);
  await service.initDrive("fixture-token");
  const cached=storage.get(cacheKey);
  const uploadsBefore=uploads.length;
  const entriesBefore=entries.size;
  const proposed={id:original.id,origin:"Japan",human:true};
  await assert.rejects(service.save(proposed),error=>error.status===403&&error.reason==="cookbookOwnerRequired");
  assert.equal(Object.hasOwn(JSON.parse(file.bytes),"human"),false);

  // The actual Drive marker remains authoritative even when the browser lacks it.
  file.bytes=Buffer.from(JSON.stringify({...original,human:true}));
  await assert.rejects(service.save({...proposed,human:false}),error=>error.status===403&&error.reason==="cookbookOwnerRequired");
  await assert.rejects(service.save(recipe("new",{human:true})),error=>error.reason==="cookbookOwnerRequired");
  assert.equal(JSON.parse(file.bytes).human,true);
  assert.equal(storage.get(cacheKey),cached);
  assert.equal(uploads.length,uploadsBefore);
  assert.equal(entries.size,entriesBefore);
});

test("fresh Drive folder ownership is required to apply and clear the Human marker",async()=>{
  const {service,entries,requests,uploads}=fakeDrive();
  const folder=entries.get(rootId);
  folder.ownedByMe=true;
  addFolder(entries,"recipe-folder","recipe");
  const original=recipe("recipe",{author:"another@example.com"});
  const file=addRecipe(entries,"recipe-json","recipe-folder",original);
  await service.initDrive("fixture-token");
  const requestStart=requests.length;
  const applied=await service.save({id:original.id,human:true,spicy:true});
  assert.equal(applied.author,original.author);
  assert.equal(applied.human,true);
  assert.equal(applied.spicy,true);
  assert.ok(requests.slice(requestStart).some(url=>new URL(url).searchParams.get("fields")==="ownedByMe"));
  const cleared=await service.save({id:original.id,human:false});
  assert.equal(cleared.human,false);
  assert.equal(JSON.parse(file.bytes).human,false);
  const created=await service.save(recipe("new",{human:true}));
  assert.equal(created.human,true);

  folder.ownedByMe=false;
  const uploadsBefore=uploads.length;
  await assert.rejects(service.save({id:created.id,human:false}),error=>error.reason==="cookbookOwnerRequired");
  assert.equal(uploads.length,uploadsBefore);
  assert.equal(service.canManageCookbook(),false);
  assert.equal(service.getCache().find(item=>item.id===created.id).human,true);
});

test("shared saves preserve the latest Human marker through stale caches and photo uploads",async()=>{
  const {service,entries,faults}=fakeDrive();
  addFolder(entries,"recipe-folder","recipe");
  const original=recipe("recipe",{author:"fixture@example.com",human:false});
  const file=addRecipe(entries,"recipe-json","recipe-folder",original);
  await service.initDrive("fixture-token");
  file.bytes=Buffer.from(JSON.stringify({...original,human:true}));
  const edited=await service.save({id:original.id,spicy:true});
  assert.equal(edited.human,true);
  assert.equal(JSON.parse(file.bytes).human,true);

  const started=deferred(),release=deferred();
  faults.beforeRequest=async(endpoint,options)=>{
    if(endpoint.pathname.startsWith("/upload/")&&options.method==="POST") {
      started.resolve();
      await release.promise;
    }
  };
  const photo=`data:image/webp;base64,${Buffer.from([1,2,3]).toString("base64")}`;
  // The same-value input is a no-op; it must not restore a later cleared marker.
  const pending=service.save({id:original.id,human:true,image_paths:[photo]});
  await started.promise;
  file.bytes=Buffer.from(JSON.stringify({...JSON.parse(file.bytes),human:false}));
  release.resolve();
  assert.equal((await pending).human,false);
  assert.equal(JSON.parse(file.bytes).human,false);
});

test("Human marker writes stop if ownership changes while the save is preparing",async()=>{
  const {service,entries,faults,uploads}=fakeDrive();
  const folder=entries.get(rootId);
  folder.ownedByMe=true;
  addFolder(entries,"recipe-folder","recipe");
  const original=recipe("recipe",{author:"fixture@example.com"});
  const file=addRecipe(entries,"recipe-json","recipe-folder",original);
  await service.initDrive("fixture-token");
  const uploadStart=uploads.length;
  let ownerChecks=0;
  faults.beforeRequest=(endpoint,options)=>{
    if(endpoint.searchParams.get("fields")==="ownedByMe") {
      assert.equal(options.cache,"no-store");
      if(++ownerChecks===2) folder.ownedByMe=false;
    }
  };
  await assert.rejects(service.save({id:original.id,human:true}),error=>error.reason==="cookbookOwnerRequired");
  assert.equal(uploads.length,uploadStart);
  assert.deepEqual(JSON.parse(file.bytes),original);
});

test("losing ownership or changing Drive sessions clears administrator privileges",async()=>{
  const {service,entries,faults}=fakeDrive();
  const folder=entries.get(rootId);
  folder.ownedByMe=true;
  addFolder(entries,"member-folder","member");
  const file=addRecipe(entries,"member-json","member-folder",recipe("member",{author:"another@example.com"}));
  const [subject]=await service.initDrive("fixture-token");
  assert.equal(service.canManageCookbook(),true);

  folder.ownedByMe=false;
  await assert.rejects(service.remove(subject.id),error=>error.reason==="recipeOwnedByAnotherAuthor");
  assert.equal(service.canManageCookbook(),false);
  assert.notEqual(file.trashed,true);

  folder.ownedByMe=true;
  await service.initDrive("fixture-token");
  assert.equal(service.canManageCookbook(),true);
  delete folder.ownedByMe;
  await service.initDrive("fixture-token");
  assert.equal(service.canManageCookbook(),false);
  assert.equal(service.canModifyRecipe(subject),false);

  folder.ownedByMe=true;
  await service.initDrive("fixture-token");
  faults.root=new Error("Connection failed");
  await assert.rejects(service.initDrive("fixture-token"),/Connection failed/);
  assert.equal(service.canManageCookbook(),false);
  await assert.rejects(service.saveCookbookSettings(service.getCookbookSettings()),error=>error.reason==="cookbookOwnerRequired");
});

test("a former Drive session cannot continue an elevated edit after a reconnect",async()=>{
  const {service,entries,faults}=fakeDrive();
  const folder=entries.get(rootId);
  folder.ownedByMe=true;
  addFolder(entries,"member-folder","member");
  const file=addRecipe(entries,"member-json","member-folder",recipe("member",{author:"another@example.com"}));
  const [subject]=await service.initDrive("fixture-token");
  const started=deferred(),release=deferred();
  faults.beforeRequest=async endpoint=>{
    if(endpoint.searchParams.get("fields")==="ownedByMe") {
      started.resolve();
      await release.promise;
    }
  };
  const pending=service.save({...subject,cook_time:20});
  await started.promise;
  // The pending folder check returns true even though a different Drive session
  // now owns the service state.
  try { await service.initDrive("fixture-token"); }
  finally { release.resolve(); }
  await assert.rejects(pending,error=>error.reason==="driveSessionChanged");
  assert.equal(service.canManageCookbook(),true);
  assert.equal(JSON.parse(file.bytes).cook_time,subject.cook_time);
});

test("local ratings preserve the recipe and author, persist, and track the device-only copy",async()=>{
  const {service,storage,uploads}=fakeDrive();
  const original=recipe("local-rated",{author:"another@example.com",advance_prep:true,advance_prep_note:"Rest overnight.",extension:{version:9}});
  storage.set(cacheKey,JSON.stringify([original]));
  const updated=await service.rate(original.id,5);
  assert.equal(updated.rating,5);
  assert.equal(updated.ratingCount,1);
  assert.equal(updated.myRating,5);
  assert.equal(updated.author,original.author);
  assert.equal(updated.advance_prep_note,original.advance_prep_note);
  assert.deepEqual(JSON.parse(JSON.stringify(updated.extension)),original.extension);
  assert.equal(service.getCache()[0].rating,5);
  assert.equal((await service.list())[0].rating,5);
  assert.deepEqual(JSON.parse(storage.get("lecoookboook.local-recipes.v1")).ids,[original.id]);
  assert.equal(original.rating,3);
  assert.deepEqual(uploads,[]);
});

test("ratings reject invalid scores and absent recipe IDs without creating recipes or changing storage",async()=>{
  const {service,storage,uploads}=fakeDrive();
  const original=recipe("rated");
  storage.set(cacheKey,JSON.stringify([original]));
  const before=JSON.stringify([...storage]);
  for(const rating of [0,6,2.5,"4",null,NaN,Infinity,{}]) {
    await assert.rejects(service.rate(original.id,rating),/whole number from 1 to 5/);
  }
  for(const id of ["",null,42,"   "]) await assert.rejects(service.rate(id,4),/Choose a recipe/);
  await assert.rejects(service.rate("missing",4),error=>error.status===404&&error.reason==="recipeNotFound");
  assert.equal(JSON.stringify([...storage]),before);
  assert.deepEqual(uploads,[]);
});

test("sharing a device-only recipe starts its shared rating without a vote",async()=>{
  const {service,storage,uploads,recordedRecipes}=fakeDrive();
  const original=await service.save(recipe("device-only"));
  await service.initDrive("fixture-token");
  const count=uploads.length;
  const updated=await service.rate(original.id,4);
  assert.equal(updated.rating,4);
  assert.equal(updated.author,original.author);
  assert.equal(uploads.length,count);
  assert.equal(recordedRecipes().length,0);
  assert.deepEqual(JSON.parse(storage.get("lecoookboook.local-recipes.v1")).ids,[original.id]);
  assert.equal((await service.list()).find(recipe=>recipe.id===original.id).rating,4);
  const shared=await service.save(updated);
  assert.equal(Object.hasOwn(shared,"rating"),false);
  assert.equal(Object.hasOwn(shared,"ratingCount"),false);
  assert.equal(Object.hasOwn(shared,"myRating"),false);
  assert.equal(Object.hasOwn(JSON.parse(recordedRecipes()[0].bytes),"rating"),false);
});

test("a viewer can rate another author's latest shared recipe without moving files or changing any other fields",async()=>{
  const {service,entries,uploads,storage,requests}=fakeDrive();
  addFolder(entries,"legacy-rated","old-layout");
  const original=recipe("rated",{title:"Old title",author:"another@example.com",schema_version:2,category:"Dinner"});
  addRecipe(entries,"rated-json","legacy-rated",original,"legacy-name.json");
  await service.initDrive("fixture-token");
  const file=entries.get("rated-json");
  const latest={...original,title:"Changed by the author",schema_version:9,category:"Bread",advance_prep:true,advance_prep_note:"Rest overnight.",human:true,spicy:true,
    ingredients:[{id:"flour",name:"Flour",quantity:"500 g",section:"Dough",future_flag:true}],
    steps:[{section:"Day before",action:"Mix and leave overnight.",ingredient_ids:["flour"],duration:0,heat:"none"}],
    image_paths:["existing-photo.webp"],future_metadata:{revision:7}
  };
  file.bytes=JSON.stringify(latest);
  const foldersBefore=JSON.stringify([...entries.values()].filter(entry=>entry.mimeType===folderType));
  const uploadCount=uploads.length,requestCount=requests.length;
  const updated=await service.rate(original.id,5);
  assert.deepEqual(JSON.parse(file.bytes),latest);
  assert.deepEqual(JSON.parse(JSON.stringify(updated)),{...latest,rating:5,ratingCount:1,myRating:5});
  assert.equal(updated.author,"another@example.com");
  assert.equal(file.name,"legacy-name.json");
  assert.deepEqual(file.parents,["legacy-rated"]);
  assert.equal(JSON.stringify([...entries.values()].filter(entry=>entry.mimeType===folderType)),foldersBefore);
  assert.equal(uploads.length,uploadCount+1);
  assert.equal(uploads.at(-1).method,"POST");
  assert.equal(uploads.at(-1).name,"Cookbook vote");
  assert.equal(requests.slice(requestCount).filter(url=>url.includes("/upload/")).length,1);
  assert.equal(service.getCache().find(recipe=>recipe.id===original.id).title,latest.title);
  assert.equal(service.getCache().find(recipe=>recipe.id===original.id).myRating,5);
  assert.equal(JSON.parse(storage.get(cacheKey)).find(recipe=>recipe.id===original.id).myRating,undefined);
  assert.equal(JSON.parse(storage.get("lecoookboook.local-recipes.v1")).ids.includes(original.id),false);
  assert.equal((await service.list()).find(recipe=>recipe.id===original.id).rating,5);
  await assert.rejects(service.save({...updated,title:"Not allowed"}),error=>error.reason==="recipeOwnedByAnotherAuthor");
  await assert.rejects(service.remove(original.id),error=>error.reason==="recipeOwnedByAnotherAuthor");
});

test("concurrent Drive voters keep both votes and only see their own selections",async()=>{
  const {service,entries,faults,openClient,storage}=fakeDrive();
  const second=openClient("second-token",{sub:"second-user",email:"second@example.com"});
  addFolder(entries,"rated-folder","rated");
  addRecipe(entries,"rated-json","rated-folder",recipe("rated"));
  const [firstCatalog]=await Promise.all([service.initDrive("fixture-token"),second.service.initDrive("second-token")]);
  assert.equal(firstCatalog[0].rating,3);
  assert.equal(firstCatalog[0].ratingCount,undefined);
  const firstStarted=deferred(),secondStarted=deferred(),releaseFirst=deferred(),releaseSecond=deferred();
  faults.beforeRequest=async(endpoint,options)=>{
    if(endpoint.pathname!=="/upload/drive/v3/files") return;
    if(options.headers.Authorization==="Bearer fixture-token") {
      firstStarted.resolve();
      await releaseFirst.promise;
    } else {
      secondStarted.resolve();
      await releaseSecond.promise;
    }
  };
  const first=service.rate("rated",5),other=second.service.rate("rated",4);
  await Promise.all([firstStarted.promise,secondStarted.promise]);
  releaseFirst.resolve();
  try { assert.equal((await first).ratingCount,1); }
  finally { releaseSecond.resolve(); }
  const averaged=await other;
  faults.beforeRequest=null;
  assert.equal(averaged.rating,4.5);
  assert.equal(averaged.ratingCount,2);
  assert.equal(averaged.myRating,4);
  assert.equal((await service.list())[0].myRating,5);
  assert.equal((await service.list())[0].rating,4.5);
  assert.equal(storage.get(cacheKey).includes("fixture-user"),false);
  assert.equal(storage.get(cacheKey).includes("second-user"),false);

  const replacement=await second.service.rate("rated",2);
  assert.equal(replacement.ratingCount,2);
  assert.equal(replacement.rating,3.5);
  assert.equal([...entries.values()].filter(file=>file.properties?.cookbookVoteFor==="rated-json").length,2);
  service.disconnectDrive();
  const cached=service.getCache()[0];
  assert.equal(cached.myRating,undefined);
  assert.equal(service.canRateRecipe(cached),false);
  await assert.rejects(service.rate("rated",1),error=>error.reason==="driveVoterRequired");
  const switched=(await service.initDrive("second-token"))[0];
  assert.equal(switched.myRating,2);
  assert.equal(switched.rating,3.5);
});

test("Drive chooses the latest vote sidecar per account and preserves stored ratings on recipe edits",async()=>{
  const {service,entries}=fakeDrive();
  addFolder(entries,"rated-folder","rated");
  addRecipe(entries,"rated-json","rated-folder",recipe("rated",{ratings:{"fixture-user":3,"managed-user":5}}));
  for(const [id,value,modifiedTime] of [["a",4,"2026-01-02T00:00:00Z"],["z",1,"2026-01-01T00:00:00Z"]]) {
    entries.set(id,{id,name:"Cookbook vote",mimeType:"application/octet-stream",parents:["rated-folder"],modifiedTime,
      properties:{cookbookVoteFor:"rated-json",cookbookVoter:"fixture-user",cookbookVote:String(value)}});
  }
  const [rated]=await service.initDrive("fixture-token");
  assert.equal(rated.rating,4.5);
  assert.equal(rated.ratingCount,2);
  assert.equal(rated.myRating,4);
  assert.equal(rated.ratings,undefined);
  const saved=await service.save({...rated,title:"Renamed",rating:1,ratingCount:99,myRating:1,ratings:{forged:1}});
  assert.equal(saved.rating,4.5);
  assert.equal(saved.ratingCount,2);
  assert.equal(saved.myRating,4);
  assert.equal(saved.ratings,undefined);
  assert.deepEqual(JSON.parse(entries.get("rated-json").bytes).ratings,{"fixture-user":3,"managed-user":5});
  assert.equal(JSON.parse(entries.get("rated-json").bytes).myRating,undefined);
});

test("shared rating errors leave remote and cached copies intact, and missing remote IDs never create files",async()=>{
  const {service,entries,uploads,storage,faults}=fakeDrive();
  addFolder(entries,"rated-folder","rated");
  addRecipe(entries,"rated-json","rated-folder",recipe("rated",{author:"another@example.com"}));
  await service.initDrive("fixture-token");
  const cached=storage.get(cacheKey),remote=entries.get("rated-json").bytes;
  const count=uploads.length;
  await assert.rejects(service.rate("missing",4),error=>error.reason==="recipeNotFound");
  assert.equal(uploads.length,count);
  faults.upload="Cookbook vote";
  await assert.rejects(service.rate("rated",4),error=>error.status===403&&error.reason==="insufficientFilePermissions");
  assert.equal(entries.get("rated-json").bytes,remote);
  assert.equal(storage.get(cacheKey),cached);
  faults.upload=null;
  assert.equal((await service.rate("rated",4)).rating,4);
});

test("shared rating cache failures report the completed remote write with the saved recipe",async()=>{
  for(const key of [cacheKey,"lecoookboook.local-recipes.v1"]) {
    const {service,entries,context}=fakeDrive();
    addFolder(entries,"rated-folder","rated");
    addRecipe(entries,"rated-json","rated-folder",recipe("rated",{author:"another@example.com"}));
    await service.initDrive("fixture-token");
    const write=context.localStorage.setItem;
    const cause=Object.assign(new Error("Storage full"),{name:"QuotaExceededError"});
    context.localStorage.setItem=(target,value)=>{if(target===key) throw cause;write(target,value);};
    await assert.rejects(service.rate("rated",5),error=>error.recipeSaved===true&&error.reason==="recipeCacheWriteFailed"&&
      error.cause===cause&&error.savedRecipe.rating===5&&error.savedRecipe.author==="another@example.com");
    assert.equal(JSON.parse(entries.get("rated-json").bytes).rating,3);
    assert.equal([...entries.values()].find(file=>file.properties?.cookbookVoteFor==="rated-json").properties.cookbookVote,"5");
  }
});

test("pending ratings cannot replace a reconnected session's cache before or after a remote write",async()=>{
  for(const phase of ["read","upload"]) {
    const {service,entries,faults,storage}=fakeDrive();
    addFolder(entries,"rated-folder","rated");
    addRecipe(entries,"rated-json","rated-folder",recipe("rated",{author:"another@example.com"}));
    await service.initDrive("fixture-token");
    let unblock,reached;
    const gate=new Promise(resolve=>unblock=resolve),waiting=new Promise(resolve=>reached=resolve);
    let mediaReads=0;
    faults.beforeRequest=async endpoint=>{
      const selected=endpoint.pathname.endsWith("/rated-json");
      const atRead=selected&&endpoint.searchParams.get("alt")==="media"&&++mediaReads===2;
      const atUpload=endpoint.pathname==="/upload/drive/v3/files";
      if(phase==="read"?atRead:atUpload) { reached();await gate; }
    };
    const pending=service.rate("rated",5);
    await waiting;
    faults.beforeRequest=null;
    await service.initDrive("fixture-token");
    const freshCache=storage.get(cacheKey);
    unblock();
    await assert.rejects(pending,error=>error.reason==="driveSessionChanged"&&Boolean(error.recipeSaved)===(phase==="upload"));
    assert.equal(storage.get(cacheKey),freshCache);
    assert.equal(JSON.parse(entries.get("rated-json").bytes).rating,3);
    assert.equal([...entries.values()].some(file=>file.properties?.cookbookVoteFor==="rated-json"),phase==="upload");
  }
});

test("shared saves reject overwriting an existing recipe id owned by another author", async () => {
  const {service,storage} = fakeDrive();
  await service.initDrive("fixture-token");
  storage.set(cacheKey,JSON.stringify([
    recipe("creamy-tomato-pasta",{title:"Creamy Tomato Pasta",author:"another@example.com"})
  ]));
  await assert.rejects(service.save(recipe("creamy-tomato-pasta",{title:"Creamy Tomato Pasta"})),error=>
    error.status===403&&error.reason==="recipeOwnedByAnotherAuthor"
  );
});

test("listing loads legacy recipe folders directly under the shared root", async () => {
  const {service,entries,storage} = fakeDrive();
  const legacyFolder={id:"legacy-folder",name:"cream-pasta",mimeType:folderType,parents:[rootId]};
  entries.set(legacyFolder.id,legacyFolder);
  entries.set("legacy-json",{
    id:"legacy-json",name:"cream-pasta.json",mimeType:"application/json",
    parents:[legacyFolder.id],bytes:JSON.stringify(recipe("legacy-recipe",{title:"Cream Pasta"}))
  });
  storage.set(cacheKey,"[]");

  const recipes=await service.initDrive("fixture-token");

  assert.equal(recipes.length,1);
  assert.equal(recipes[0].title,"Cream Pasta");
});

test("Drive folder name uses recipe title slug and migrates legacy id folders", async () => {
  const {service,entries,recordedRecipes,uploads} = fakeDrive();
  await service.initDrive("fixture-token");
  const saved=await service.save(recipe("f47ac10b-58cc-4372-a567-0e02b2c3d479",{title:"Creamy Tomato Pasta"}));
  const record=recordedRecipes()[0];
  const folder=entries.get(record.parents[0]);
  assert.equal(folder.name,"creamy-tomato-pasta");
  assert.equal(record.name,"creamy-tomato-pasta.json");
  assert.equal(saved.id,"f47ac10b-58cc-4372-a567-0e02b2c3d479");

  await service.save({...saved,cook_time:25});
  assert.equal(recordedRecipes().length,1);
  assert.equal(uploads.at(-1).method,"PATCH");

  await service.remove(saved.id);
  assert.equal(recordedRecipes().length,0);
});

test("renaming a shared recipe also renames its Drive JSON file", async () => {
  const {service,recordedRecipes} = fakeDrive();
  await service.initDrive("fixture-token");
  const saved=await service.save(recipe("rename-me",{title:"Old Title"}));
  const previous=recordedRecipes().find(entry=>JSON.parse(entry.bytes).id===saved.id);
  assert.ok(previous);
  assert.equal(previous.name,"old-title.json");

  await service.save({...saved,title:"New Title"});
  const renamed=recordedRecipes().find(entry=>JSON.parse(entry.bytes).id===saved.id);
  assert.ok(renamed);
  assert.equal(renamed.id,previous.id);
  assert.equal(renamed.name,"new-title.json");
});

function addFolder(entries,id,name,parentId=rootId) {
  const folder={id,name,mimeType:folderType,parents:[parentId]};
  entries.set(id,folder);
  return folder;
}
function addRecipe(entries,id,folderId,value,name="recipe.json") {
  const file={id,name,mimeType:"application/json",parents:[folderId],bytes:JSON.stringify(value)};
  entries.set(id,file);
  return file;
}
function settingsFile(entries) {
  return [...entries.values()].find(file=>file.name==="cookbook-settings.json"&&!file.trashed);
}

test("connecting creates clean shared settings rather than publishing a stale device cache",async()=>{
  const {service,entries,storage,context}=fakeDrive();
  vm.runInContext('CookbookSettings.set({categories:["Stale device category"],meatTypeColors:{Fish:"#123456"},maxPotCount:9})',context);
  storage.set("lecoookboook.settings.v1",JSON.stringify({theme:"dark",defaultServings:9,originColors:{Atlantis:"#123456"}}));
  await service.initDrive("fixture-token");
  const file=settingsFile(entries);
  assert.deepEqual(file.parents,[rootId]);
  const shared=JSON.parse(file.bytes);
  assert.equal(shared.schema_version,1);
  assert.equal(shared.maxPotCount,undefined);
  assert.ok(shared.categories.includes("Dinner"));
  assert.ok(!shared.categories.includes("Stale device category"));
  assert.equal(shared.originColors,undefined);
  assert.deepEqual(shared.meatTypeColors,CookbookSettings.defaults().meatTypeColors);
  assert.equal(shared.theme,undefined);
  assert.equal(shared.defaultServings,undefined);
});

test("shared settings load before recipes and replace cached categories without dropping extension data",async()=>{
  const {service,entries,uploads,context}=fakeDrive();
  vm.runInContext('CookbookSettings.set({...CookbookSettings.get(),categories:["Old"]})',context);
  entries.set("shared-settings",{id:"shared-settings",name:"cookbook-settings.json",mimeType:"application/json",parents:[rootId],bytes:JSON.stringify({schema_version:1,categories:["Supper"],originColors:{Japan:"#112233"},maxPotCount:5,extension:{version:7}})});
  addFolder(entries,"legacy","old-recipe");
  addRecipe(entries,"old-json","legacy",recipe("supper",{category:"supper",extension:{keep:true}}));
  const recipes=await service.initDrive("fixture-token");
  assert.equal(recipes[0].category,"Supper");
  assert.equal(recipes[0].schema_version,3);
  assert.equal(recipes[0].extension.keep,true);
  const settings=service.getCookbookSettings();
  assert.equal(settings.maxPotCount,undefined);
  assert.equal(settings.originColors,undefined);
  assert.deepEqual({...settings.meatTypeColors},CookbookSettings.defaults().meatTypeColors);
  assert.equal(settings.extension.version,7);
  assert.equal(uploads.length,0);
});

test("settings saves merge nonconflicting remote edits and preserve unknown fields",async()=>{
  const {service,entries}=fakeDrive();
  entries.get(rootId).ownedByMe=true;
  await service.initDrive("fixture-token");
  const draft=service.getCookbookSettings();
  const file=settingsFile(entries),remote=JSON.parse(file.bytes);
  remote.categories.push("Lunch");
  remote.meatTypeColors.Fish="#123456";
  remote.extension={keep:"latest"};
  file.bytes=JSON.stringify(remote);
  draft.meatTypeColors.Pork="#abcdef";
  draft.theme="dark";
  const saved=await service.saveCookbookSettings(draft);
  const published=JSON.parse(file.bytes);
  assert.equal(published.maxPotCount,undefined);
  assert.ok(published.categories.includes("Lunch"));
  assert.equal(published.meatTypeColors.Fish,"#123456");
  assert.equal(published.meatTypeColors.Pork,"#ABCDEF");
  assert.equal(published.extension.keep,"latest");
  assert.equal(published.theme,undefined);
  assert.equal(saved.extension.keep,"latest");
});

test("conflicting category or color edits reject without overwriting remote or cached values",async()=>{
  const {service,entries,uploads}=fakeDrive();
  entries.get(rootId).ownedByMe=true;
  await service.initDrive("fixture-token");
  const file=settingsFile(entries),remote=JSON.parse(file.bytes);
  const categoryDraft=service.getCookbookSettings(),colorDraft=service.getCookbookSettings();
  const baselineFishColor=colorDraft.meatTypeColors.Fish;
  remote.categories.push("Remote category");
  remote.meatTypeColors.Fish="#123456";
  file.bytes=JSON.stringify(remote);
  categoryDraft.categories.push("Different category");
  colorDraft.meatTypeColors.Fish="#ABCDEF";
  const before=uploads.length;
  const isConflict=error=>error.status===409&&error.reason==="cookbookSettingsConflict";
  await assert.rejects(service.saveCookbookSettings(categoryDraft),isConflict);
  await assert.rejects(service.saveCookbookSettings(colorDraft),isConflict);
  assert.equal(uploads.length,before);
  assert.deepEqual(JSON.parse(file.bytes),remote);
  const cached=service.getCookbookSettings();
  assert.ok(!cached.categories.includes("Different category"));
  assert.equal(cached.meatTypeColors.Fish,baselineFishColor);
});

test("nonowners cannot edit shared categories or meat type colors",async()=>{
  const {service,entries,uploads}=fakeDrive();
  const draft=service.getCookbookSettings();
  draft.categories.push("Lunch");
  draft.meatTypeColors.Fish="#123456";
  await assert.rejects(service.saveCookbookSettings(draft),error=>error.reason==="cookbookOwnerRequired");
  await service.initDrive("fixture-token");
  assert.equal(service.canManageCookbook(),false);
  const file=settingsFile(entries),before=file.bytes,count=uploads.length;
  await assert.rejects(service.saveCookbookSettings(draft),error=>error.status===403&&error.reason==="cookbookOwnerRequired");
  assert.equal(file.bytes,before);
  assert.equal(uploads.length,count);
});

test("a background recipe save preserves a rating saved to a different recipe while it uploads",async()=>{
  const {service,faults,recordedRecipes,storage}=fakeDrive();
  await service.initDrive("fixture-token");
  const original=await service.save(recipe("soup"));
  const other=await service.save(recipe("stew"));
  const file=recordedRecipes().find(entry=>entry.name==="soup.json");
  const started=deferred(),release=deferred();
  faults.beforeRequest=async endpoint=>{
    if(endpoint.pathname===`/upload/drive/v3/files/${file.id}`) {
      started.resolve();
      await release.promise;
    }
  };
  const pending=service.save({...original,cook_time:25});
  await started.promise;
  try { await service.rate(other.id,5); }
  finally { release.resolve(); }
  await pending;
  const cached=JSON.parse(storage.get(cacheKey));
  assert.equal(cached.find(item=>item.id===original.id).cook_time,25);
  assert.equal(cached.find(item=>item.id===other.id).rating,5);
});

test("failed shared settings upload leaves both the previous cache and remote JSON intact",async()=>{
  const {service,entries,faults}=fakeDrive();
  entries.get(rootId).ownedByMe=true;
  await service.initDrive("fixture-token");
  const file=settingsFile(entries),before=file.bytes,draft=service.getCookbookSettings();
  draft.categories.push("Lunch");
  faults.upload="cookbook-settings.json";
  await assert.rejects(service.saveCookbookSettings(draft),error=>error.status===403);
  assert.equal(file.bytes,before);
  assert.ok(!service.getCookbookSettings().categories.includes("Lunch"));
  faults.upload=null;
  await service.saveCookbookSettings(draft);
  assert.ok(service.getCookbookSettings().categories.includes("Lunch"));
});

test("saving a recipe with a new cuisine leaves shared settings untouched",async()=>{
  const {service,entries,uploads,context}=fakeDrive();
  await service.initDrive("fixture-token");
  const file=settingsFile(entries),remote=JSON.parse(file.bytes);
  remote.meatTypeColors.Fish="#123456";
  remote.extension={keep:true};
  const before=JSON.stringify(remote),uploadCount=uploads.length;
  file.bytes=before;
  vm.runInContext('CookbookSettings.set({...CookbookSettings.get(),categories:["Unfinished local edit"]})',context);
  const saved=await service.save(recipe("sushi",{origin:"Japan",category:"Dinner"}));
  assert.equal(saved.origin,"Japan");
  assert.equal(file.bytes,before);
  assert.deepEqual(uploads.slice(uploadCount).map(upload=>upload.name),["sushi.json"]);
});

test("nested categories, flat recipes and legacy root folders remain visible together without moving on connect",async()=>{
  const {service,entries,storage}=fakeDrive();
  addFolder(entries,"recipes-root","recipes");
  addFolder(entries,"dinner-category","dinner","recipes-root");
  addFolder(entries,"nested-folder","stew","dinner-category");
  addRecipe(entries,"nested-json","nested-folder",recipe("nested",{category:"Dinner"}));
  addFolder(entries,"flat-folder","salad","recipes-root");
  addRecipe(entries,"flat-json","flat-folder",recipe("flat"));
  addFolder(entries,"legacy-root","bread");
  addRecipe(entries,"legacy-json","legacy-root",recipe("legacy"));
  storage.set(cacheKey,"[]");
  const before=[...entries.values()].map(file=>[file.id,file.name,file.parents]);
  const recipes=await service.initDrive("fixture-token");
  assert.deepEqual(Array.from(recipes,item=>item.id).sort(),["flat","legacy","nested"]);
  for(const [id,name,parents] of before) {
    assert.equal(entries.get(id).name,name);
    assert.deepEqual(entries.get(id).parents,parents);
  }
});

test("changing category moves the same recipe folder with all photos only after a successful JSON save",async()=>{
  const {service,entries,recordedRecipes}=fakeDrive();
  await service.initDrive("fixture-token");
  const saved=await service.save(recipe("move-me",{title:"Stew",category:"Dinner",image_paths:[`data:image/webp;base64,${Buffer.from([1,2,3]).toString("base64")}`],extension:{keep:true}}));
  const file=recordedRecipes()[0],folder=entries.get(file.parents[0]),oldParent=folder.parents[0];
  const photo=[...entries.values()].find(entry=>entry.name===saved.image_paths[0]);
  await service.save({...saved,category:"Starter",title:"Stew for starters"});
  assert.equal(recordedRecipes().length,1);
  assert.equal(file.id,recordedRecipes()[0].id);
  assert.equal(file.parents[0],folder.id);
  assert.notEqual(folder.parents[0],oldParent);
  assert.equal(entries.get(folder.parents[0]).name,"starter");
  assert.equal(folder.name,"stew-for-starters");
  assert.equal(file.name,"stew-for-starters.json");
  assert.deepEqual(photo.parents,[folder.id]);
  assert.deepEqual(Array.from(photo.bytes),[1,2,3]);
  assert.equal(JSON.parse(file.bytes).extension.keep,true);
  const reloaded=(await service.list()).find(item=>item.id===saved.id);
  assert.equal(reloaded.category,"Starter");
  assert.match(service.imageSource(saved.id,reloaded.image_paths[0]),/^blob:/);
  service.disconnectDrive();
});

test("a failed legacy migration leaves its old folder name, parents, JSON and photos intact",async()=>{
  const {service,entries,faults}=fakeDrive();
  addFolder(entries,"old-folder","uuid-folder");
  const original=recipe("old-id",{title:"Old Stew",author:"fixture@example.com",image_paths:["cover.webp"],futureField:{keep:true}});
  const file=addRecipe(entries,"old-file","old-folder",original);
  entries.set("old-photo",{id:"old-photo",name:"cover.webp",mimeType:"image/webp",parents:["old-folder"],bytes:Buffer.from([7,8])});
  await service.initDrive("fixture-token");
  faults.upload="renamed-stew.json";
  await assert.rejects(service.save({...original,title:"Renamed Stew",category:"Dinner"}),error=>error.status===403);
  assert.deepEqual(entries.get("old-folder").parents,[rootId]);
  assert.equal(entries.get("old-folder").name,"uuid-folder");
  assert.deepEqual(JSON.parse(file.bytes),original);
  assert.deepEqual(Array.from(entries.get("old-photo").bytes),[7,8]);
  assert.equal((await service.list()).find(item=>item.id==="old-id").title,"Old Stew");
  faults.upload=null;
  await service.save({...original,title:"Renamed Stew",category:"Dinner"});
  assert.equal(file.id,"old-file");
  assert.equal(entries.get(entries.get("old-folder").parents[0]).name,"dinner");
  assert.equal(JSON.parse(file.bytes).futureField.keep,true);
  service.disconnectDrive();
});

test("a failed folder move still leaves the newly saved recipe reachable at its old location",async()=>{
  const {service,entries,faults}=fakeDrive();
  addFolder(entries,"old-folder","old");
  addRecipe(entries,"old-json","old-folder",recipe("old",{author:"fixture@example.com"}));
  await service.initDrive("fixture-token");
  faults.move=true;
  await assert.rejects(service.save(recipe("old",{category:"Dinner",cook_time:25})),error=>
    error.status===403&&error.recipeSaved===true&&error.savedRecipe.id==="old"&&
    error.savedRecipe.cook_time===25&&/JSON was saved/.test(error.message)
  );
  assert.deepEqual(entries.get("old-folder").parents,[rootId]);
  const reloaded=(await service.list()).find(item=>item.id==="old");
  assert.equal(reloaded.cook_time,25);
  assert.equal(reloaded.category,"Dinner");
  faults.move=null;
  await service.save(reloaded);
  assert.equal(entries.get(entries.get("old-folder").parents[0]).name,"dinner");
});

test("an old recipe named after a category is not mistaken for the category folder",async()=>{
  const {service,entries,recordedRecipes}=fakeDrive();
  addFolder(entries,"recipes-root","recipes");
  addFolder(entries,"old-dinner","dinner","recipes-root");
  addRecipe(entries,"dinner-json","old-dinner",recipe("dinner-recipe",{title:"Dinner"}));
  await service.initDrive("fixture-token");
  await service.save(recipe("new-stew",{category:"Dinner"}));
  const file=recordedRecipes().find(file=>JSON.parse(file.bytes).id==="new-stew");
  const parent=entries.get(entries.get(file.parents[0]).parents[0]);
  assert.equal(parent.name,"dinner");
  assert.notEqual(parent.id,"old-dinner");
  assert.deepEqual(Array.from(await service.list(),item=>item.id).sort(),["dinner-recipe","new-stew"]);
});

test("nested and legacy documents enforce their remote author even with a forged browser cache",async()=>{
  const {service,entries,storage}=fakeDrive();
  addFolder(entries,"recipes-root","recipes");
  addFolder(entries,"category","dinner","recipes-root");
  addFolder(entries,"private-folder","private","category");
  const file=addRecipe(entries,"private-json","private-folder",recipe("private",{category:"Dinner",author:"another@example.com"}));
  addFolder(entries,"legacy-folder","legacy");
  const legacy=addRecipe(entries,"legacy-json","legacy-folder",recipe("legacy",{author:"another@example.com"}));
  await service.initDrive("fixture-token");
  storage.set(cacheKey,JSON.stringify([recipe("private",{author:"fixture@example.com"})]));
  await assert.rejects(service.save(recipe("private",{author:"fixture@example.com",rating:5})),error=>error.reason==="recipeOwnedByAnotherAuthor");
  await assert.rejects(service.remove("private"),error=>error.reason==="recipeOwnedByAnotherAuthor");
  await assert.rejects(service.remove("legacy"),error=>error.reason==="recipeOwnedByAnotherAuthor");
  assert.equal(JSON.parse(file.bytes).rating,3);
  assert.ok(!file.trashed);
  assert.ok(!legacy.trashed);
});

test("custom categories with colliding slugs retain distinct folder identities",async()=>{
  const {service,entries,recordedRecipes}=fakeDrive();
  entries.get(rootId).ownedByMe=true;
  await service.initDrive("fixture-token");
  const settings=service.getCookbookSettings();
  settings.categories.push("Café","Caf?","日本","한국");
  await service.saveCookbookSettings(settings);
  for(const [index,category] of ["Café","Caf?","日本","한국"].entries()) await service.save(recipe(`custom-${index}`,{category}));
  const parents=recordedRecipes().map(file=>entries.get(entries.get(file.parents[0]).parents[0]));
  assert.equal(new Set(parents.map(parent=>parent.id)).size,4);
  assert.equal(new Set(parents.map(parent=>parent.name)).size,4);
  assert.deepEqual(parents.map(parent=>parent.appProperties.cookbookCategory),["Café","Caf?","日本","한국"]);
  const reloaded=await service.list();
  assert.deepEqual(Array.from(reloaded,item=>item.category).sort(),["Café","Caf?","日本","한국"].sort());
});

test("saving or deleting a mixed legacy folder never moves or hides another recipe inside it",async()=>{
  const {service,entries}=fakeDrive();
  addFolder(entries,"mixed-folder","old-mixed");
  const old=addRecipe(entries,"mixed-json","mixed-folder",recipe("mixed",{author:"fixture@example.com"}));
  addFolder(entries,"nested-legacy","child","mixed-folder");
  const child=addRecipe(entries,"child-json","nested-legacy",recipe("child",{author:"another@example.com"}));
  await service.initDrive("fixture-token");
  await service.rate("mixed",5);
  await service.rate("child",4);
  const votes=[...entries.values()].filter(file=>file.properties?.cookbookVoteFor);
  await service.save(recipe("mixed",{category:"Dinner"}));
  assert.deepEqual(entries.get("mixed-folder").parents,[rootId]);
  assert.equal(entries.get("mixed-folder").name,"old-mixed");
  await service.remove("mixed");
  assert.equal(old.trashed,true);
  assert.ok(!entries.get("mixed-folder").trashed);
  assert.ok(!child.trashed);
  assert.equal(votes.find(file=>file.properties.cookbookVoteFor===old.id).trashed,true);
  assert.ok(!votes.find(file=>file.properties.cookbookVoteFor===child.id).trashed);
  const recipes=await service.list();
  assert.deepEqual(Array.from(recipes,item=>item.id),["child"]);
  assert.equal(recipes[0].rating,4);
});

test("parallel legacy recipe saves share an identical photo without moving their folder",{timeout:5000},async t=>{
  const {service,entries,faults,uploads,context}=fakeDrive();
  const folder=addFolder(entries,"shared-legacy","old-collection");
  const first=addRecipe(entries,"first-json",folder.id,recipe("first",{author:"fixture@example.com"}));
  const second=addRecipe(entries,"second-json",folder.id,recipe("second",{author:"fixture@example.com"}),"other.json");
  await service.initDrive("fixture-token");
  const image=Buffer.from([1,2,3,4]);
  const image_paths=[`data:image/webp;base64,${image.toString("base64")}`];
  const uploadingPhoto=deferred(),releasePhoto=deferred(),hashedSecondPhoto=deferred();
  t.signal.addEventListener("abort",releasePhoto.resolve,{once:true});
  let photoDigests=0;
  context.crypto={
    randomUUID:()=>webcrypto.randomUUID(),
    subtle:{
      async digest(algorithm,data) {
        const digest=await webcrypto.subtle.digest(algorithm,data);
        if(Buffer.from(data).equals(image)&&++photoDigests===2) hashedSecondPhoto.resolve();
        return digest;
      }
    }
  };
  faults.beforeRequest=async(endpoint,options)=>{
    if(endpoint.pathname==="/upload/drive/v3/files") {
      const {metadata}=unpackUpload(options.headers,Buffer.from(await options.body.arrayBuffer()));
      if(metadata.mimeType==="image/webp") {
        uploadingPhoto.resolve();
        await releasePhoto.promise;
      }
    }
  };

  const firstSave=service.save(recipe("first",{title:"First soup",category:"Dinner",image_paths}));
  await uploadingPhoto.promise;
  const secondSave=service.save(recipe("second",{title:"Second soup",category:"Breakfast",image_paths}));
  await hashedSecondPhoto.promise;
  await new Promise(resolve=>setImmediate(resolve));
  releasePhoto.resolve();
  const [firstSaved,secondSaved]=await Promise.all([firstSave,secondSave]);

  assert.equal(firstSaved.image_paths[0],secondSaved.image_paths[0]);
  assert.equal(uploads.filter(upload=>upload.name===firstSaved.image_paths[0]).length,1);
  assert.deepEqual(folder.parents,[rootId]);
  assert.equal(folder.name,"old-collection");
  assert.deepEqual(first.parents,[folder.id]);
  assert.deepEqual(second.parents,[folder.id]);
  const reloaded=new Map(Array.from(await service.list(),item=>[item.id,item]));
  assert.equal(reloaded.get("first").category,"Dinner");
  assert.equal(reloaded.get("second").category,"Breakfast");
});

function deferred() {
  let resolve;
  const promise=new Promise(done=>{resolve=done;});
  return {promise,resolve};
}
function addBackgrounds(entries) {
  addFolder(entries,"backgrounds-folder","backgrounds");
  for(const name of ["default.png","christmas.png","easter.png"]) {
    entries.set(name,{id:name,name,mimeType:"image/png",parents:["backgrounds-folder"],bytes:Buffer.from(name)});
  }
}

test("Drive backgrounds use the requested filename and cache only its matching image",async()=>{
  const {service,entries,context,requests,objectURLs}=fakeDrive();
  addBackgrounds(entries);
  context.window.LECOOOKBOOOK_CONFIG.appBackgroundFile="christmas.png";
  await service.initDrive("fixture-token");
  const christmas=await service.loadAppBackgroundImage();
  assert.equal(await (await fetch(christmas)).text(),"christmas.png");
  assert.equal(service.appBackgroundImageSource(),christmas);
  assert.equal(service.appBackgroundImageSource("default.png"),"");
  const standard=await service.loadAppBackgroundImage("default.png");
  assert.equal(await (await fetch(standard)).text(),"default.png");
  assert.notEqual(christmas,standard);
  assert.equal(service.appBackgroundImageSource("christmas.png"),christmas);
  assert.equal(service.appBackgroundImageSource("default.png"),standard);
  assert.equal(await service.loadAppBackgroundImage("christmas.png"),christmas);
  const media=requests.filter(url=>new URL(url).searchParams.get("alt")==="media");
  assert.equal(media.filter(url=>new URL(url).pathname.endsWith("/christmas.png")).length,1);
  const queries=requests.map(url=>new URL(url).searchParams.get("q")||"");
  assert.ok(queries.some(query=>query.includes("name='christmas.png'")));
  assert.ok(queries.some(query=>query.includes("name='default.png'")));
  service.disconnectDrive();
  assert.equal(service.appBackgroundImageSource("christmas.png"),"");
  assert.deepEqual(objectURLs.revoked.sort(),[christmas,standard].sort());
  await assert.rejects(fetch(christmas));
});

test("concurrent background loads stay isolated when a different image finishes first",async()=>{
  const {service,entries,faults,requests,objectURLs}=fakeDrive();
  addBackgrounds(entries);
  await service.initDrive("fixture-token");
  const started=deferred(),release=deferred();
  faults.beforeRequest=async endpoint=>{
    if(endpoint.pathname.endsWith("/christmas.png")&&endpoint.searchParams.get("alt")==="media") { started.resolve(); await release.promise; }
  };
  const first=service.loadAppBackgroundImage("christmas.png");
  const duplicate=service.loadAppBackgroundImage("christmas.png");
  await started.promise;
  const easter=await service.loadAppBackgroundImage("easter.png");
  assert.equal(await (await fetch(easter)).text(),"easter.png");
  assert.equal(service.appBackgroundImageSource("christmas.png"),"");
  release.resolve();
  const christmas=await first;
  assert.equal(await duplicate,christmas);
  assert.equal(await (await fetch(christmas)).text(),"christmas.png");
  assert.equal(service.appBackgroundImageSource("easter.png"),easter);
  assert.equal(service.appBackgroundImageSource("christmas.png"),christmas);
  assert.equal(requests.filter(url=>new URL(url).pathname.endsWith("/christmas.png")).length,1);
  assert.equal(objectURLs.created.length,2);
  service.disconnectDrive();
  assert.equal(objectURLs.revoked.length,2);
});

test("missing, empty or non-image backgrounds return no source instead of another cached image",async()=>{
  const {service,entries,objectURLs}=fakeDrive();
  addBackgrounds(entries);
  entries.get("easter.png").bytes=Buffer.alloc(0);
  entries.get("default.png").mimeType="text/plain";
  await service.initDrive("fixture-token");
  const christmas=await service.loadAppBackgroundImage("christmas.png");
  assert.equal(await service.loadAppBackgroundImage("missing.png"),"");
  assert.equal(await service.loadAppBackgroundImage("easter.png"),"");
  assert.equal(await service.loadAppBackgroundImage("default.png"),"");
  assert.equal(await service.loadAppBackgroundImage(""),"");
  assert.equal(await service.loadAppBackgroundImage("../christmas.png"),"");
  assert.equal(service.appBackgroundImageSource("missing.png"),"");
  assert.equal(service.appBackgroundImageSource("easter.png"),"");
  assert.equal(service.appBackgroundImageSource("christmas.png"),christmas);
  assert.equal(objectURLs.created.length,1);
  service.disconnectDrive();
});

test("disconnect during folder lookup stops a background request before downloading media",async()=>{
  const {service,entries,faults,requests,objectURLs}=fakeDrive();
  addBackgrounds(entries);
  await service.initDrive("fixture-token");
  const started=deferred(),release=deferred();
  faults.beforeRequest=async endpoint=>{
    if(endpoint.searchParams.get("q")?.includes("name='backgrounds'")) { started.resolve(); await release.promise; }
  };
  const loading=service.loadAppBackgroundImage("christmas.png");
  await started.promise;
  service.disconnectDrive();
  release.resolve();
  assert.equal(await loading,"");
  assert.equal(service.appBackgroundImageSource("christmas.png"),"");
  assert.ok(!requests.some(url=>new URL(url).pathname.endsWith("/christmas.png")));
  assert.equal(objectURLs.created.length,0);
});

test("a stale image cannot repopulate the cache after reconnecting with the same token",async()=>{
  const {service,entries,faults,objectURLs}=fakeDrive();
  addBackgrounds(entries);
  await service.initDrive("fixture-token");
  const started=deferred(),release=deferred();
  let paused=false;
  faults.beforeRequest=async endpoint=>{
    if(!paused&&endpoint.pathname.endsWith("/christmas.png")&&endpoint.searchParams.get("alt")==="media") {
      paused=true;started.resolve();await release.promise;
    }
  };
  const stale=service.loadAppBackgroundImage("christmas.png");
  await started.promise;
  service.disconnectDrive();
  await service.initDrive("fixture-token");
  entries.get("christmas.png").bytes=Buffer.from("new session image");
  const current=await service.loadAppBackgroundImage("christmas.png");
  release.resolve();
  assert.equal(await stale,"");
  assert.equal(service.appBackgroundImageSource("christmas.png"),current);
  assert.equal(await (await fetch(current)).text(),"new session image");
  assert.equal(objectURLs.created.length,1);
  assert.equal(objectURLs.revoked.length,0);
  service.disconnectDrive();
  assert.deepEqual(objectURLs.revoked,[current]);
});
