const assert = require("node:assert/strict");
const {webcrypto} = require("node:crypto");
const {readFileSync} = require("node:fs");
const {test} = require("node:test");
const vm = require("node:vm");
const path = require("node:path");

const source = readFileSync(path.join(__dirname, "..", "recipeService.js"), "utf8");
const appSource = readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
const configSource = readFileSync(path.join(__dirname, "..", "config.js"), "utf8");
const htmlSource = readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const oauthCacheSource = readFileSync(path.join(__dirname, "..", "driveOAuthCache.js"), "utf8");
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

function fakeDrive() {
  const storage = new Map();
  const entries = new Map([[rootId, {id:rootId, name:"Family", mimeType:folderType, capabilities:{canAddChildren:true}}]]);
  const uploads = [];
  let nextId = 0;
  const faults = {root: null, list: null, upload: null};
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
      assert.equal(options.headers.Authorization, "Bearer fixture-token");
      return new Response(JSON.stringify({id:"fixture-user",email:"fixture@example.com",name:"Fixture User"}));
    }
    const endpoint = new URL(url);
    assert.equal(endpoint.hostname, "www.googleapis.com");
    assert.equal(options.headers.Authorization, "Bearer fixture-token");
    assert.equal(endpoint.searchParams.get("supportsAllDrives"), "true");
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
  const context = vm.createContext({
    window:{LECOOOKBOOOK_CONFIG:{googleDriveFolderId:rootId}},
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    fetch,Blob,URL,URLSearchParams,crypto:webcrypto,console
  });
  vm.runInContext(source + "\nglobalThis.testService = RecipeService;",context,{filename:"recipeService.js"});
  const recordedRecipes = () => [...entries.values()].filter(file=>
    file.mimeType==="application/json" && String(file.name||"").endsWith(".json") && !file.trashed
  );
  return {service:context.testService, entries, uploads, storage, faults, recordedRecipes};
}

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

test("Drive OAuth cache stores expiry and only restores sufficiently fresh tokens", () => {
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
  assert.equal(cache.usable(token,3541001),false);
  assert.equal(cache.save(token,1000),true);
  assert.equal(cache.load().expires_at,3601000,"Restoring a cached token must not extend its expiry");
  cache.clear();
  assert.equal(cache.load(),null);
});

test("app restores and silently renews remembered Drive OAuth sessions", () => {
  assert.match(htmlSource,/driveOAuthCache\.js\?v=/);
  assert.match(appSource,/restoreDriveConnection\(\)/);
  assert.match(appSource,/DriveOAuthCache\.usable/);
  assert.match(appSource,/requestDriveAccess\(false\)/);
  assert.match(appSource,/requestAccessToken\(\s*interactive\?{prompt:"consent"}:{prompt:""}\s*\)/);
  assert.match(appSource,/expires_in:Number\(fragment\.get\("expires_in"\)\)\|\|3600/);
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
  assert.equal(entries.size,1,"Connecting should only read Drive");
  await service.save(withPhoto);
  await service.save(recipe("recipe-two"));
  const file = recordedRecipes().find(entry=>JSON.parse(entry.bytes).id==="recipe-one");
  assert.ok(file);
  assert.equal(file.name,recipeFileName(withPhoto));
  const parents = [entries.get(file.parents[0]),entries.get(entries.get(file.parents[0]).parents[0])];
  assert.deepEqual(parents.map(parent=>parent.name),["recipe-one","recipes"]);
  const storedRecipe = JSON.parse(file.bytes);
  assert.equal(storedRecipe.ingredients[0].prep,"Slice.");
  assert.match(storedRecipe.image_paths[0],/\.webp$/);
  const attachment = [...entries.values()].find(entry=>entry.name===storedRecipe.image_paths[0]);
  assert.ok(attachment.bytes.equals(image));
  assert.deepEqual(uploads.map(upload=>upload.method),["POST","POST","POST"]);
  const refreshed = await service.list();
  assert.deepEqual(Array.from(refreshed,item=>item.id).sort(),["recipe-one","recipe-two"]);
  const preview = service.imageSource(withPhoto.id,storedRecipe.image_paths[0]);
  assert.match(preview,/^blob:/);
  assert.ok(Buffer.from(await (await fetch(preview)).arrayBuffer()).equals(image));
  assert.ok(!storage.get(cacheKey).includes("blob:"),"Drive preview URLs must stay out of storage");
  await service.save({...refreshed.find(item=>item.id==="recipe-one"),rating:5});
  assert.equal(uploads.at(-1).method,"PATCH");
  assert.equal(JSON.parse(file.bytes).rating,5);
  assert.equal(recordedRecipes().length,2);
  service.disconnectDrive();
});

test("a failed Drive upload leaves the saved copy intact and a retry updates the same file", async () => {
  const {service,faults,recordedRecipes,uploads} = fakeDrive();
  await service.initDrive("fixture-token");
  const original = recipe("existing");
  await service.save(original);
  const id = recordedRecipes()[0].id;
  faults.upload = recipeFileName(original);
  await assert.rejects(service.save({...original,rating:5}),error=>
    error.status === 403 && error.reason === "insufficientFilePermissions"
  );
  assert.equal(service.getCache()[0].rating,3);
  assert.equal(JSON.parse(recordedRecipes()[0].bytes).rating,3);
  faults.upload = null;
  await service.save({...original,rating:5});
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
  assert.equal(uploads.length,0);
  await service.save(local);
  assert.equal(uploads.length,1);
  assert.equal(JSON.parse(recordedRecipes()[0].bytes).id,local.id);
  const refreshed = await service.list();
  assert.deepEqual(Array.from(refreshed,item=>item.id),[prior.id,local.id]);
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

  await service.save({...saved,rating:5});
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
