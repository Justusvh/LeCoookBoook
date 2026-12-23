const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {join}=require("node:path");
const {test}=require("node:test");
const {runInNewContext}=require("node:vm");

const source=readFileSync(join(__dirname,"..","frontend","devRefresh.js"),"utf8");
const html=`<!doctype html>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="frontend/styles.css?v=latest&amp;theme=all">
<link rel="stylesheet" href="https://fonts.googleapis.com/css?family=Inter">
<link rel="icon" href="favicon.png">
<script src="version.js?v=latest"></script>
<script src="https://accounts.google.com/gsi/client"></script>
<script src="frontend/app.js?v=latest"></script>
<script src="frontend/app.js?v=latest#duplicate"></script>
<img src="assets/backgrounds/default.png">
`;

// Node has no DOMParser. This test double supplies the DOM attribute-reading
// interface; browser coverage verifies parsing against a real HTML document.
class Parser {
  parseFromString(value,type) {
    assert.equal(type,"text/html");
    const elements=Array.from(value.matchAll(/<(script|link|base)\b([^>]*)>/gi),match=>{
      const attributes=new Map(Array.from(match[2].matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g),item=>[
        item[1].toLowerCase(),(item[2]??item[3]).replaceAll("&amp;","&")
      ]));
      return {tagName:match[1].toUpperCase(),getAttribute:name=>attributes.get(name)??null};
    });
    return {
      querySelector:()=>elements.find(item=>item.tagName==="BASE"&&item.getAttribute("href"))??null,
      querySelectorAll:()=>elements.filter(item=>item.tagName==="SCRIPT"&&item.getAttribute("src")!==null||item.tagName==="LINK"&&item.getAttribute("href")!==null)
    };
  }
}

function fixture(options={}) {
  const href=options.href??"https://cook.example/cookbook/?keep=1&_dev_reload=old#/settings";
  const index=new URL(href);
  index.hash="";
  index.searchParams.delete("_dev_reload");
  const calls=[],navigations=[],storageCalls=[];
  const local=new Map([
    ["lecoookboook.neon-session.v1",JSON.stringify({token:"t".repeat(43),expiresAt:9999999999999,
      origin:"https://cookbook-api.neon.example",actor:{role:"admin",email:"cook@example.com"}})],
    ["lecoookboook.settings.v1",JSON.stringify({theme:"dark",defaultServings:4})],
    ["lecoookboook.recipes.v1",JSON.stringify([{id:"soup",ingredients:[{quantity:"1 tsp"}]}])],
    ["lecoookboook.shopping-list.v1",JSON.stringify({checked:["onion"]})],
    ["lecoookboook.cooking-history.v1",JSON.stringify(["soup"])]
  ]);
  const session=new Map([["lecoookboook.google-handoff.v1",JSON.stringify({verifier:"v".repeat(43),route:"#/settings",
    target:"https://cookbook-api.neon.example"})],["unrelated-state","keep"]]);
  function storage(data) {
    return {
      getItem(key) {storageCalls.push(["get",key]);return data.get(key)??null;},
      setItem(key,value) {storageCalls.push(["set",key]);data.set(key,value);},
      removeItem(key) {storageCalls.push(["remove",key]);data.delete(key);},
      clear() {storageCalls.push(["clear"]);data.clear();}
    };
  }
  const fetch=async(url,settings)=>{
    const call={url,settings,consumed:false};
    calls.push(call);
    const override=await options.respond?.(url,settings,call);
    if(override) return override;
    return {
      ok:true,status:200,url,
      async text() {call.consumed=true;return options.html??html;},
      async arrayBuffer() {call.consumed=true;return new ArrayBuffer(0);}
    };
  };
  const location={href,replace:url=>navigations.push(url)};
  const api=runInNewContext(source+"\nDevRefresh;",{
    URL,DOMParser:Parser,location,fetch,caches:options.caches,performance:options.performance,
    localStorage:storage(local),sessionStorage:storage(session),
    navigator:{serviceWorker:{unregister(){throw new Error("Do not unregister workers");}}}
  });
  const originalLocal=[...local],originalSession=[...session];
  return {
    api,calls,navigations,local,session,storageCalls,index,
    assertDataPreserved() {
      assert.deepEqual([...local],originalLocal);
      assert.deepEqual([...session],originalSession);
      assert.deepEqual(storageCalls,[],"Refresh does not access browser account or app storage");
    }
  };
}

test("refresh discovers newly deployed assets, skips external services and downloads bodies before navigation",async()=>{
  const fixtureState=fixture();
  const target=await fixtureState.api.refresh({now:()=>12345});
  assert.deepEqual(fixtureState.calls.map(({url})=>url),[
    "https://cook.example/cookbook/?keep=1",
    "https://cook.example/cookbook/frontend/styles.css?v=latest&theme=all",
    "https://cook.example/cookbook/version.js?v=latest",
    "https://cook.example/cookbook/frontend/app.js?v=latest"
  ]);
  assert.equal(fixtureState.calls[0].settings.cache,"no-store");
  assert.ok(fixtureState.calls.slice(1).every(call=>call.settings.cache==="reload"));
  assert.ok(fixtureState.calls.every(call=>call.settings.credentials==="same-origin"&&call.consumed));
  assert.deepEqual(fixtureState.navigations,[target]);
  const url=new URL(target);
  assert.equal(url.searchParams.get("keep"),"1");
  assert.equal(url.searchParams.get("_dev_reload"),"12345-1");
  assert.equal(url.hash,"#/settings");
  fixtureState.assertDataPreserved();
});

test("refresh also reloads already loaded app backgrounds and modules without fetching external, API or unused assets",async()=>{
  const resources=[
    "https://cook.example/cookbook/assets/backgrounds/default.png",
    "https://cook.example/cookbook/vendor/emoji/database.js?v=old#one",
    "https://cook.example/cookbook/vendor/emoji/database.js?v=old#two",
    "https://cook.example/cookbook/vendor/emoji/en.json",
    "https://cook.example/cookbook/fonts/inter.woff2",
    "https://cook.example/cookbook/frontend/app.js?v=latest#loaded",
    "https://cook.example/cookbook/modules/feature.mjs",
    "https://cook.example/cookbook/photos/cover.JPEG",
    "https://cook.example/cookbook/api/recipe.json",
    "https://cook.example/cookbook/graphql/result.json",
    "https://cook.example/cookbook/recipes/123",
    "https://cook.example/another-app/backgrounds/default.png",
    "https://cook.example/cookbook-backup/app.js",
    "https://accounts.google.com/gsi/client",
    "https://elsewhere.example/cookbook/photo.webp",
    "blob:https://cook.example/photo.png",
    "data:image/svg+xml,<svg></svg>"
  ];
  const performance={getEntriesByType(type){assert.equal(type,"resource");return resources.map(name=>({name}));}};
  const fixtureState=fixture({performance});
  await fixtureState.api.refresh();
  assert.deepEqual(fixtureState.calls.slice(1).map(call=>call.url),[
    "https://cook.example/cookbook/frontend/styles.css?v=latest&theme=all",
    "https://cook.example/cookbook/version.js?v=latest",
    "https://cook.example/cookbook/frontend/app.js?v=latest",
    "https://cook.example/cookbook/assets/backgrounds/default.png",
    "https://cook.example/cookbook/vendor/emoji/database.js?v=old",
    "https://cook.example/cookbook/vendor/emoji/en.json",
    "https://cook.example/cookbook/fonts/inter.woff2",
    "https://cook.example/cookbook/modules/feature.mjs",
    "https://cook.example/cookbook/photos/cover.JPEG"
  ]);
  assert.ok(fixtureState.calls.slice(1).every(call=>call.settings.cache==="reload"&&call.consumed));
  assert.equal(fixtureState.navigations.length,1);
  fixtureState.assertDataPreserved();
});

test("removed assets from the previous build cannot block loading the newly deployed app",async()=>{
  const fixtureState=fixture({
    performance:{getEntriesByType:()=>[{name:"https://cook.example/cookbook/app.js?v=old"}]},
    respond:async(url)=>url.endsWith("/app.js?v=old")?{ok:false,status:404,url}:undefined
  });
  await fixtureState.api.refresh();
  assert.ok(fixtureState.calls.some(call=>call.url==="https://cook.example/cookbook/frontend/app.js?v=latest"));
  assert.ok(fixtureState.calls.some(call=>call.url==="https://cook.example/cookbook/app.js?v=old"));
  assert.equal(fixtureState.navigations.length,1);
  fixtureState.assertDataPreserved();
});

test("an unavailable resource timing API still refreshes the current HTML assets",async()=>{
  const fixtureState=fixture({performance:{getEntriesByType(){throw new Error("Unavailable");}}});
  await fixtureState.api.refresh();
  assert.equal(fixtureState.calls.length,4);
  assert.equal(fixtureState.navigations.length,1);
  fixtureState.assertDataPreserved();
});

test("refresh preserves repeated query values and encoded route while replacing old refresh parameters",async()=>{
  const fixtureState=fixture({href:"https://cook.example/cookbook/index.html?a=1&a=2&name=Tom%20%26%20Jerry&_dev_reload=first&_dev_reload=second#/recipe/soup%20with%20rice"});
  const target=new URL(await fixtureState.api.refresh({now:()=>12345}));
  assert.equal(target.pathname,"/cookbook/index.html");
  assert.deepEqual(target.searchParams.getAll("a"),["1","2"]);
  assert.equal(target.searchParams.get("name"),"Tom & Jerry");
  assert.equal(target.hash,"#/recipe/soup%20with%20rice");
  assert.deepEqual(target.searchParams.getAll("_dev_reload"),["12345-1"]);
  assert.equal(new URL(fixtureState.calls[0].url).searchParams.has("_dev_reload"),false);
  fixtureState.assertDataPreserved();
});

test("cache cleanup deletes only matching app requests and preserves shared cache names and other apps",async()=>{
  const entries=new Map([
    ["shared-cache",new Set([
      "https://cook.example/cookbook/?_dev_reload=old",
      "https://cook.example/cookbook/app.js?v=old",
      "https://cook.example/another-app/app.js",
      "https://cook.example/cookbook-backup/styles.css",
      "https://elsewhere.example/cookbook/app.js",
      "https://accounts.google.com/gsi/client"
    ])],
    ["other-cache",new Set(["https://cook.example/another-app/index.html"])]
  ]);
  const removed=[];
  const caches={
    async keys() {return [...entries.keys()];},
    async open(name) {return {
      async keys() {return [...entries.get(name)].map(url=>({url}));},
      async delete(request) {removed.push(request.url);return entries.get(name).delete(request.url);}
    };},
    async delete() {throw new Error("Do not delete entire shared caches");}
  };
  const fixtureState=fixture({caches});
  await fixtureState.api.refresh();
  assert.deepEqual(removed,["https://cook.example/cookbook/?_dev_reload=old","https://cook.example/cookbook/app.js?v=old"]);
  assert.deepEqual([...entries.keys()],["shared-cache","other-cache"]);
  assert.deepEqual([...entries.get("shared-cache")],[
    "https://cook.example/another-app/app.js",
    "https://cook.example/cookbook-backup/styles.css",
    "https://elsewhere.example/cookbook/app.js",
    "https://accounts.google.com/gsi/client"
  ]);
  fixtureState.assertDataPreserved();
});

test("asset discovery respects the latest HTML base and deduplicates URL fragments",async()=>{
  const fixtureState=fixture({html:`<base href="/cookbook/build/"><script src="scripts/new.js?v=2#one"></script><script src="scripts/new.js?v=2#two"></script><link href="../new.css" rel="alternate stylesheet">`});
  await fixtureState.api.refresh();
  assert.deepEqual(fixtureState.calls.slice(1).map(({url})=>url),[
    "https://cook.example/cookbook/build/scripts/new.js?v=2",
    "https://cook.example/cookbook/new.css"
  ]);
});

for(const failure of ["network","status","body"]) {
  test(`an index ${failure} failure keeps the current page and account data`,async()=>{
    const fixtureState=fixture({respond:async(url,settings)=>{
      if(settings.cache!=="no-store") return;
      if(failure==="network") throw new Error("Offline");
      return {ok:failure!=="status",status:503,url,text:async()=>{throw new Error("Connection interrupted");}};
    }});
    await assert.rejects(fixtureState.api.refresh(),/latest app page.*Try again/);
    assert.equal(fixtureState.calls.length,1);
    assert.deepEqual(fixtureState.navigations,[]);
    fixtureState.assertDataPreserved();
  });
}

for(const failure of ["network","status","body"]) {
  test(`an asset ${failure} failure does not navigate or clear saved data`,async()=>{
    const fixtureState=fixture({respond:async(url,settings)=>{
      if(settings.cache!=="reload"||!url.includes("app.js")) return;
      if(failure==="network") throw new Error("Offline");
      return {ok:failure!=="status",status:503,url,arrayBuffer:async()=>{throw new Error("Connection interrupted");}};
    }});
    await assert.rejects(fixtureState.api.refresh(),/latest app files.*Try again/);
    assert.deepEqual(fixtureState.navigations,[]);
    fixtureState.assertDataPreserved();
  });
}

test("cache cleanup failures are retryable and do not navigate or touch account data",async()=>{
  let attempts=0;
  const fixtureState=fixture({caches:{async keys(){if(++attempts===1) throw new Error("Cache unavailable");return [];}}});
  await assert.rejects(fixtureState.api.refresh(),/cached files.*Try again/);
  assert.deepEqual(fixtureState.navigations,[]);
  assert.equal(fixtureState.calls.length,0);
  await fixtureState.api.refresh();
  assert.equal(fixtureState.navigations.length,1);
  fixtureState.assertDataPreserved();
});

test("an unexpected page or external redirect is rejected before navigation",async()=>{
  const empty=fixture({html:"<title>Unavailable</title>"});
  await assert.rejects(empty.api.refresh(),/read the latest app page/);
  assert.deepEqual(empty.navigations,[]);
  const redirect=fixture({respond:async(url,settings)=>settings.cache==="no-store"?{ok:true,status:200,url:"https://elsewhere.example/login",text:async()=>html}:undefined});
  await assert.rejects(redirect.api.refresh(),/download the latest app page/);
  assert.equal(redirect.calls.length,1);
  assert.deepEqual(redirect.navigations,[]);
});

test("concurrent requests share one refresh and wait for complete asset bodies",async()=>{
  let bodyReady,completeBody;
  const started=new Promise(resolve=>{bodyReady=resolve;});
  const body=new Promise(resolve=>{completeBody=resolve;});
  const fixtureState=fixture({respond:async(url,settings)=>{
    if(settings.cache==="reload"&&url.includes("app.js")) return {ok:true,status:200,url,arrayBuffer:()=>{bodyReady();return body;}};
  }});
  const first=fixtureState.api.refresh({now:()=>500});
  const second=fixtureState.api.refresh({now:()=>500});
  assert.equal(first,second);
  await started;
  assert.deepEqual(fixtureState.navigations,[]);
  completeBody(new ArrayBuffer(0));
  const target=await first;
  assert.equal(new URL(target).searchParams.get("_dev_reload"),"500-1");
  assert.equal(fixtureState.calls.length,4);
  const next=await fixtureState.api.refresh({now:()=>500});
  assert.equal(new URL(next).searchParams.get("_dev_reload"),"500-2");
  fixtureState.assertDataPreserved();
});
