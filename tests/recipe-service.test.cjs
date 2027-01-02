const assert = require("node:assert/strict");
const {webcrypto} = require("node:crypto");
const {readFileSync} = require("node:fs");
const {test} = require("node:test");
const vm = require("node:vm");
const path = require("node:path");

const source = readFileSync(path.join(__dirname, "..", "frontend", "recipeService.js"), "utf8");
const inventorySource = readFileSync(path.join(__dirname, "..", "frontend", "inventory.js"), "utf8");
const cookbookSettingsSource = readFileSync(path.join(__dirname, "..", "frontend", "cookbookSettings.js"), "utf8");
const recipeScheduleSource = readFileSync(path.join(__dirname, "..", "frontend", "recipeSchedule.js"), "utf8");
const cacheKey = "lecoookboook.recipes.v1";

function recipe(id, fields = {}) {
  return {
    id, title: id, origin: "Italy", rating: 3, cook_time: 10, meat_type: "Vegan", pot_count: 0,
    ingredients: [{name:"Apple",quantity:"1",prep:"Slice."}], steps: [], image_paths: [], ...fields
  };
}

function recipeClient(config = {}, storage = new Map()) {
  const context = vm.createContext({
    window:{LECOOOKBOOOK_CONFIG:config},
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    fetch:async url=>assert.fail(`Unexpected request: ${url}`),
    URLSearchParams,crypto:webcrypto
  });
  vm.runInContext(`${inventorySource}\n${cookbookSettingsSource}\n${recipeScheduleSource}\n${source}\nglobalThis.testService = RecipeService;`,context,{filename:"recipeService.js"});
  return {service:context.testService,context,storage};
}

test("local-only storage failures retain their cause without reporting a shared save",async()=>{
  const {service,context}=recipeClient();
  const cause=Object.assign(new Error("Storage full"),{name:"QuotaExceededError"});
  context.localStorage.setItem=()=>{throw cause;};
  await assert.rejects(service.save(recipe("local")),error=>error===cause&&!error.recipeSaved);
});

test("new browser recipes start experimental and local edits preserve existing approval status",async()=>{
  const legacy=recipe("legacy");
  const storage=new Map([[cacheKey,JSON.stringify([legacy])]]);
  const {service}=recipeClient({},storage);
  const saved=await service.save(recipe("trial",{experimental:false}));
  assert.equal(saved.experimental,true);
  assert.equal((await service.save({id:saved.id,title:"Revised trial",experimental:false})).experimental,true);
  assert.equal((await service.save({id:legacy.id,title:"Revised legacy recipe",experimental:true})).experimental,undefined);
  assert.equal(recipeClient({},storage).service.getCache().find(item=>item.id===saved.id).experimental,true);
});

test("reading a direct ghost link leaves a pending public catalog load and write receipts alone",async()=>{
  const {service,context}=recipeClient({neonBackendUrl:"https://neon.example"});
  const catalog=Promise.withResolvers();
  context.CookbookConnection={
    rememberNeonRecipe:()=>assert.fail("A direct read must not create a write receipt"),
    invalidateNeonCatalog:()=>assert.fail("A direct read must not invalidate the public catalog")
  };
  const loading=service.list(null,catalog.promise);
  const ghost=service.cacheDirectRecipe(recipe("ghost",{ghosted:true,canModify:false,contentVersion:"1",category:"Dinner"}));
  assert.equal(ghost.category,"Main");
  assert.equal(service.getCache().length,0);
  catalog.resolve({catalogRevision:"2",recipes:[recipe("public",{canModify:false,contentVersion:"2"})]});
  assert.deepEqual(Array.from(await loading,item=>item.id),["public"]);
  assert.deepEqual(Array.from(service.getCache(),item=>item.id),["public"]);
  assert.equal(service.getGhostRecipe("ghost"),ghost);
  service.disconnect();
  assert.equal(service.getGhostRecipes().length,0);
});

test("writers can rate a direct ghost and delete their own without publishing either recipe",async()=>{
  const {service,context}=recipeClient({neonBackendUrl:"https://neon.example"});
  const catalog={publicCatalog:{catalogRevision:"1",recipes:[]},overlay:{catalogRevision:"1",editableIds:[],ratings:{}}};
  const other=recipe("other",{ghosted:true,canModify:false,isOwner:false,contentVersion:"1"});
  const requests=[];
  context.CookbookConnection={
    rememberNeonRecipe:()=>assert.fail("Ghost writes cannot create public receipts"),
    forgetPublicRecipe() {},
    async request(path,{method,body}) {
      requests.push([path,method]);
      if(method==="PATCH") return {...other,myRating:body.rating};
      if(method==="PUT") {
        assert.equal(Object.hasOwn(body,"ghosted"),false);
        assert.equal(Object.hasOwn(body,"isOwner"),false);
        return {...mine,contentVersion:"2"};
      }
      return {publishedChanged:false};
    }
  };
  await service.init({token:"writer",actor:{role:"writer"}},catalog);
  const mine=service.cacheDirectRecipe(recipe("mine",{ghosted:true,canModify:true,isOwner:true,contentVersion:"1"}));
  service.cacheDirectRecipe(other);
  assert.equal(service.canModifyRecipe({...other,canModify:true}),false);
  await assert.rejects(service.save({...other,canModify:true}),{status:403});
  await assert.rejects(service.remove(other.id),{status:403});
  await service.rate(other.id,5);
  assert.equal(service.getGhostRecipe(other.id).myRating,5);
  await service.save({...mine,ghosted:false,isOwner:false});
  assert.equal(service.getGhostRecipe(mine.id).isOwner,true);
  assert.equal(service.canDeleteRecipe(mine),true);
  await service.remove(mine.id);
  assert.deepEqual(requests,[["/api/recipes/other/rating","PATCH"],["/api/recipes/mine","PUT"],["/api/recipes/mine","DELETE"]]);
  assert.deepEqual(Array.from(service.getGhostRecipes(),item=>item.id),["other"]);
  assert.equal(service.getCache().length,0);
  await service.init({token:"another",actor:{role:"writer"}},catalog);
  assert.equal(service.getGhostRecipes().length,0);
});

test("only confirmed visibility changes from the current admin session update the cache",async()=>{
  const {service,context}=recipeClient({neonBackendUrl:"https://neon.example"});
  const soup=recipe("soup",{canModify:false,contentVersion:"1"});
  const catalog={publicCatalog:{catalogRevision:"1",recipes:[soup]},overlay:{catalogRevision:"1",editableIds:["soup"],ratings:{}}};
  const pending=Promise.withResolvers();
  let requests=0;
  context.CookbookConnection={
    setRecipeGhosted() { return ++requests===1?{...soup,ghosted:false}:pending.promise; },
    forgetPublicRecipe:()=>assert.fail("An unconfirmed change must not remove the public recipe")
  };
  await service.init({token:"writer",actor:{role:"writer"}},catalog);
  await assert.rejects(service.setRecipeGhosted("soup",true,"1"),{status:403});
  assert.equal(requests,0);
  await service.init({token:"admin",actor:{role:"admin"}},catalog);
  await assert.rejects(service.setRecipeGhosted("soup",true,"1"),/did not confirm/);
  assert.equal(service.getCache()[0].id,"soup");
  const changing=service.setRecipeGhosted("soup",true,"1");
  service.disconnect();
  pending.resolve({...soup,ghosted:true,contentVersion:"2"});
  await assert.rejects(changing,{reason:"cookbookSessionChanged"});
  assert.equal(service.getGhostRecipes().length,0);
});

test("recipe approval sends a versioned status-only write for an admin",async()=>{
  const {service,context}=recipeClient({neonBackendUrl:"https://neon.example"});
  const trial=recipe("trial",{version:"3",contentVersion:"2",experimental:true,image_paths:["https://photos.example/trial.webp"]});
  const requests=[];
  context.CookbookConnection={
    rememberNeonRecipe() {},
    async request(path,options) {
      requests.push([path,options.method,JSON.parse(JSON.stringify(options.body))]);
      return {...trial,version:"4",contentVersion:"4",canModify:true,experimental:false};
    }
  };
  const catalog={
    publicCatalog:{catalogRevision:"1",recipes:[trial]},
    overlay:{catalogRevision:"1",editableIds:[trial.id],ratings:{}}
  };
  await service.init({token:"writer-session",actor:{role:"writer"}},catalog);
  await assert.rejects(service.setRecipeExperimental(trial.id,false,"2"),{status:403});
  assert.deepEqual(requests,[]);
  await service.init({token:"admin-session",actor:{role:"admin"}},catalog);
  const approved=await service.setRecipeExperimental(trial.id,false,"2");
  assert.deepEqual(requests,[["/api/recipes/trial","PUT",{id:"trial",title:"trial",contentVersion:"2",experimental:false}]]);
  assert.equal(approved.experimental,false);
  assert.deepEqual(Array.from(approved.image_paths),trial.image_paths);
  assert.equal(service.getCache()[0].experimental,false);
});

test("reading a Dinner recipe leaves storage intact and saving an edit writes Main",async()=>{
  const original=recipe("curry",{category:"Dinner",schema_version:4});
  const stored=JSON.stringify([original]);
  const storage=new Map([[cacheKey,stored]]);
  const {service}=recipeClient({},storage);
  const [loaded]=await service.list();
  assert.equal(loaded.category,"Main");
  assert.equal(loaded.schema_version,4);
  assert.equal(storage.get(cacheKey),stored);
  await service.save({...loaded,title:"Green curry"});
  assert.equal(JSON.parse(storage.get(cacheKey))[0].category,"Main");
});

test("sectioned recipe metadata survives device saves and reloads",async()=>{
  const {service,storage}=recipeClient();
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
  await service.save({...local,category:"Bread"});
  const stored = JSON.parse(storage.get(cacheKey)).find(item=>item.id===original.id);
  assert.equal(stored.category,"Bread and Toppings");
  assert.equal(stored.advance_prep,true);
  assert.equal(stored.cook_time_excludes_advance_wait,true);
  assert.deepEqual(stored.ingredients,original.ingredients);
  assert.deepEqual(stored.steps,original.steps);
  assert.deepEqual(stored.recipe_extension,original.recipe_extension);
  const reloaded = (await service.list()).find(item=>item.id===original.id);
  assert.equal(reloaded.schema_version,3);
  assert.equal(reloaded.advance_prep_note,original.advance_prep_note);
  assert.equal(reloaded.cook_time_excludes_advance_wait,true);
  assert.deepEqual(JSON.parse(JSON.stringify(reloaded.ingredients)),original.ingredients);
  assert.equal(JSON.stringify(original),before);
});

test("advance-prep timing notes clear on complete device saves while partial saves retain them",async()=>{
  const {service}=recipeClient();
  const original=recipe("advance-note",{advance_prep:true,cook_time_excludes_advance_wait:true,advance_prep_note:"Rest overnight.",extension:{source:"family"}});
  const before=JSON.stringify(original);
  await service.save(original);
  const partial=await service.save({id:original.id,cook_time:25});
  assert.equal(partial.advance_prep_note,"Rest overnight.");
  assert.equal(partial.advance_prep,true);
  assert.equal(partial.extension.source,"family");
  const persisted=()=>service.getCache().find(item=>item.id===original.id);
  for(const advance_prep_note of [undefined,"","  \n "]) {
    await service.save({...original});
    const draft={...original,advance_prep:true};
    if(advance_prep_note===undefined) delete draft.advance_prep_note;
    else draft.advance_prep_note=advance_prep_note;
    const result=await service.save(draft);
    assert.equal(result.advance_prep,true);
    assert.equal(Object.hasOwn(result,"advance_prep_note"),false);
    assert.equal(Object.hasOwn(persisted(),"advance_prep_note"),false);
    assert.equal(result.extension.source,"family");
  }
  await service.save(original);
  const off=await service.save({...original,advance_prep:false});
  assert.equal(off.advance_prep,false);
  assert.equal(Object.hasOwn(off,"advance_prep_note"),false);
  assert.equal(Object.hasOwn(off,"cook_time_excludes_advance_wait"),false);
  assert.equal(Object.hasOwn(persisted(),"advance_prep_note"),false);
  assert.equal(JSON.stringify(original),before);
});

test("Neon reader upload preserves the local copy until sharing succeeds", async () => {
  const {service,context,storage} = recipeClient({neonBackendUrl:"https://neon.example"});
  const imageURL="data:image/webp;base64,AQID";
  const savedImageURL="https://photos.example/local-potato.webp";
  const local=recipe("local-potato",{image_paths:[imageURL],rating:4,ratingCount:1,myRating:4});
  const shared=recipe("shared");
  const pending=recipe("pending",{pending:true});
  storage.set(cacheKey,JSON.stringify([local,shared,pending,recipe("unmarked-cache")]));
  storage.set("lecoookboook.local-recipes.v1",JSON.stringify({ids:[local.id,shared.id,pending.id],reconciled:true}));
  const catalog={catalogRevision:"1",recipes:[shared],assets:[]};
  const overlay={catalogRevision:"1",editableIds:[],drafts:[],ratings:{}};
  const uploads=[];
  let uploadError=new Error("Connection interrupted");
  context.CookbookConnection={
    rememberNeonRecipe() {},
    async request(path,{token,method,body}) {
      assert.equal(token,"writer-session");
      assert.equal(path,"/api/recipes");
      assert.equal(method,"POST");
      uploads.push(body);
      if(uploadError) throw uploadError;
      return {...body,canModify:true,version:"2",contentVersion:"2",image_paths:[savedImageURL]};
    }
  };

  assert.equal(service.isDeviceOnlyRecipe(local.id),true);
  assert.equal(service.isDeviceOnlyRecipe("unmarked-cache"),false);
  await assert.rejects(service.uploadDeviceOnlyRecipe(local.id),{reason:"recipeUploadPermissionRequired"});
  await service.init({token:"writer-session",actor:{role:"reader"}},{publicCatalog:catalog,overlay});
  assert.equal(service.isDeviceOnlyRecipe(shared.id),false);
  assert.equal(service.isDeviceOnlyRecipe(pending.id),false);
  assert.equal(service.canUploadDeviceOnlyRecipe(local.id),true);
  await assert.rejects(service.uploadDeviceOnlyRecipe(local.id),uploadError);
  assert.equal(service.isDeviceOnlyRecipe(local.id),true);
  assert.equal(uploads.length,1);

  await service.init({token:"writer-session",actor:{role:"writer"}},{publicCatalog:catalog,overlay});
  assert.equal(service.canUploadDeviceOnlyRecipe(local.id),true);
  await assert.rejects(service.uploadDeviceOnlyRecipe(local.id),uploadError);
  assert.equal(service.isDeviceOnlyRecipe(local.id),true);
  assert.deepEqual(Array.from(service.getCache().find(item=>item.id===local.id).image_paths),[imageURL]);

  uploadError=null;
  const saved=await service.uploadDeviceOnlyRecipe(local.id);
  assert.equal(saved.id,local.id);
  assert.deepEqual(Array.from(saved.image_paths),[savedImageURL]);
  assert.deepEqual(uploads.map(item=>[item.id,item.image_paths[0]]),[[local.id,imageURL],[local.id,imageURL],[local.id,imageURL]]);
  assert.ok(uploads.every(item=>["rating","ratingCount","myRating"].every(key=>!Object.hasOwn(item,key))));
  assert.equal(service.isDeviceOnlyRecipe(local.id),false);
  assert.equal(JSON.parse(storage.get("lecoookboook.managed-local-recipes.v1")).some(item=>item.id===local.id),false);
});

test("a confirmed Neon upload leaves the shared recipe visible when local storage cleanup fails", async () => {
  const {service,context,storage} = recipeClient({neonBackendUrl:"https://neon.example"});
  const local = recipe("local-potato");
  const localKey = "lecoookboook.managed-local-recipes.v1";
  storage.set(localKey,JSON.stringify([local]));
  const catalog = {catalogRevision:"1",recipes:[],assets:[]};
  const overlay = {catalogRevision:"1",editableIds:[],ratings:{}};
  context.CookbookConnection = {
    rememberNeonRecipe() {},
    async request(path,{method,body}) {
      assert.equal(path,"/api/recipes");
      assert.equal(method,"POST");
      return {...body,canModify:true,version:"2",contentVersion:"2"};
    }
  };
  await service.init({token:"writer-session",actor:{role:"writer"}},{publicCatalog:catalog,overlay});
  const cause = new Error("Storage blocked");
  context.localStorage.setItem = () => { throw cause; };

  await assert.rejects(service.uploadDeviceOnlyRecipe(local.id),error=>
    error.reason==="recipeCacheWriteFailed"&&error.recipeSaved===true&&error.savedRecipe.id===local.id&&error.cause===cause);
  assert.equal(service.isDeviceOnlyRecipe(local.id),false);
  assert.equal(service.getCache().filter(item=>item.id===local.id).length,1);
  assert.equal(service.getCache().find(item=>item.id===local.id).contentVersion,"2");
  assert.deepEqual(JSON.parse(storage.get(localKey)),[local]);
});

test("legacy device drafts keep their fields and photos after an edit and reload",async()=>{
  const config={neonBackendUrl:"https://neon.example"};
  const {service,storage}=recipeClient(config);
  const legacy=recipe("old-local-draft",{image_paths:["data:image/webp;base64,AQID"],advance_prep:true,
    advance_prep_note:"Rest overnight.",myRating:4,rating:4,ratingCount:1});
  storage.set(cacheKey,JSON.stringify([legacy,recipe("old-shared-cache")]));
  storage.set("lecoookboook.local-recipes.v1",JSON.stringify({ids:[legacy.id],reconciled:true}));

  const updated=await service.save({id:legacy.id,title:"Edited local draft"});
  const reloaded=recipeClient(config,storage).service;
  assert.deepEqual(JSON.parse(JSON.stringify(reloaded.getCache())),[JSON.parse(JSON.stringify(updated))]);
  assert.deepEqual(Array.from(updated.image_paths),legacy.image_paths);
  assert.equal(updated.advance_prep_note,legacy.advance_prep_note);
  assert.equal(updated.myRating,legacy.myRating);
  assert.equal(reloaded.isDeviceOnlyRecipe(legacy.id),true);

  await reloaded.remove(legacy.id);
  assert.equal(recipeClient(config,storage).service.getCache().length,0);
});

test("readers edit only their own shared recipes before and after reload and can still delete device copies",async()=>{
  const {service,context,storage}=recipeClient({neonBackendUrl:"https://neon.example"});
  const reader={token:"reader",actor:{role:"reader"}};
  const requests=[];
  context.CookbookConnection={
    rememberNeonRecipe() {},
    async request(path,{method,body}) {
      requests.push([path,method]);
      return {...body,canModify:true,contentVersion:String(requests.length+1)};
    }
  };
  await service.init(reader,{
    publicCatalog:{catalogRevision:"1",recipes:[]},
    overlay:{catalogRevision:"1",editableIds:[],ratings:{}}
  });
  const created=await service.save(recipe("soup"));
  async function checkPermissions(mine) {
    assert.equal(service.canModifyRecipe(mine),true);
    assert.equal(service.canDeleteRecipe(mine),false);
    assert.equal(service.canRateRecipe(mine),false);
    await assert.rejects(service.remove(mine.id),{status:403,reason:"contributorRequired"});
    await assert.rejects(service.rate(mine.id,4),{status:403,reason:"contributorRequired"});
  }
  await checkPermissions(created);
  const publicCatalog={catalogRevision:"2",recipes:[{...created,canModify:false}]};
  const [mine]=await service.init(reader,{publicCatalog,overlay:{catalogRevision:"2",editableIds:["soup"],ratings:{}}});
  await checkPermissions(mine);
  await service.save({...mine,title:"Tomato soup"});
  await service.init({...reader,token:"other"},{publicCatalog,overlay:{catalogRevision:"2",editableIds:[],ratings:{}}});
  await assert.rejects(service.save(mine),{status:403});
  storage.set("lecoookboook.managed-local-recipes.v1",JSON.stringify([recipe("device")]));
  assert.equal(service.canDeleteRecipe({id:"device"}),true);
  await service.remove("device");
  assert.equal(service.isDeviceOnlyRecipe("device"),false);
  assert.deepEqual(requests,[["/api/recipes","POST"],["/api/recipes/soup","PUT"]]);
});

test("a reader recovers a lost create response with their own receipt without a second upload",async()=>{
  const {service,context}=recipeClient({neonBackendUrl:"https://neon.example"});
  const draft=recipe("reader-soup",{servings:4});
  const requests=[];
  let saveId;
  context.CookbookConnection={
    rememberNeonRecipe() {},
    async request(path,options) {
      requests.push([path,options.token]);
      if(options.method==="POST") {
        saveId=options.saveId;
        throw Object.assign(new Error("Response lost"),{reason:"cookbookRequestTimeout"});
      }
      return {...draft,experimental:true,canModify:true,version:"2",contentVersion:"2"};
    }
  };
  await service.init({token:"reader-session",actor:{role:"reader"}},{
    publicCatalog:{catalogRevision:"1",recipes:[]},
    overlay:{catalogRevision:"1",editableIds:[],ratings:{}}
  });
  const saved=await service.save(draft);
  assert.equal(saved.contentVersion,"2");
  assert.ok(saveId);
  assert.deepEqual(requests,[
    ["/api/recipes","reader-session"],
    [`/api/recipes/reader-soup/save-status?saveId=${saveId}`,"reader-session"]
  ]);
});

test("a reader retries a create that never reached the cookbook using the original save ID",async()=>{
  const {service,context}=recipeClient({neonBackendUrl:"https://neon.example"});
  const draft=recipe("reader-soup",{servings:4});
  const requests=[];
  let saveId;
  context.CookbookConnection={
    rememberNeonRecipe() {},
    async request(path,options) {
      requests.push(path);
      if(options.method!=="POST") return null;
      if(!saveId) {
        saveId=options.saveId;
        throw Object.assign(new Error("Offline"),{reason:"cookbookUnavailable"});
      }
      assert.equal(options.saveId,saveId);
      return {...draft,experimental:true,canModify:true,version:"2",contentVersion:"2"};
    }
  };
  await service.init({token:"reader-session",actor:{role:"reader"}},{
    publicCatalog:{catalogRevision:"1",recipes:[]},
    overlay:{catalogRevision:"1",editableIds:[],ratings:{}}
  });
  await assert.rejects(service.save(draft),error=>Boolean(saveId)&&error.saveId===saveId);
  await service.save(draft,{saveId});
  const lookup=`/api/recipes/reader-soup/save-status?saveId=${saveId}`;
  assert.deepEqual(requests,["/api/recipes",lookup,lookup,"/api/recipes"]);
  assert.deepEqual(Array.from(service.getCache(),item=>item.id),[draft.id]);
});

test("retrying a Neon recipe save reuses the receipt before uploading photos again",async()=>{
  const {service,context}=recipeClient({neonBackendUrl:"https://neon.example"});
  const draft=recipe("local-potato",{image_paths:["data:image/webp;base64,AQID"]});
  const committed={...draft,canModify:true,version:"2",contentVersion:"2",image_paths:["https://photos.example/local-potato.webp"]};
  const requests=[];
  let photoRequestId;
  let receipt=null;
  context.CookbookConnection={
    rememberNeonRecipe() {},
    async request(path,options) {
      requests.push(path);
      if(path==="/api/recipes") {
        photoRequestId=options.saveId;
        throw Object.assign(new Error("Response not received"),{reason:"cookbookRequestTimeout"});
      }
      assert.equal(path,`/api/recipes/local-potato/save-status?saveId=${photoRequestId}`);
      return receipt;
    }
  };
  await service.init({token:"writer-session",actor:{role:"writer"}},{
    publicCatalog:{catalogRevision:"1",recipes:[]},
    overlay:{catalogRevision:"1",editableIds:[],ratings:{}}
  });
  await assert.rejects(service.save(draft),error=>error.reason==="cookbookRequestTimeout"&&error.saveId===photoRequestId);
  receipt=committed;
  const saved=await service.save(draft,{saveId:photoRequestId});
  assert.deepEqual(Array.from(saved.image_paths),committed.image_paths);
  const confirmation=`/api/recipes/local-potato/save-status?saveId=${photoRequestId}`;
  assert.deepEqual(requests,["/api/recipes",confirmation,confirmation]);
});

test("device saves preserve cached Human markers and reject effective changes without an owner",async()=>{
  const {service,storage}=recipeClient();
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
});

test("local ratings preserve the recipe and author, persist, and track the device-only copy",async()=>{
  const {service,storage}=recipeClient();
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
});

test("ratings reject invalid scores and absent recipe IDs without creating recipes or changing storage",async()=>{
  const {service,storage}=recipeClient();
  const original=recipe("rated");
  storage.set(cacheKey,JSON.stringify([original]));
  const before=JSON.stringify([...storage]);
  for(const rating of [0,6,2.5,"4",null,NaN,Infinity,{}]) {
    await assert.rejects(service.rate(original.id,rating),/whole number from 1 to 5/);
  }
  for(const id of ["",null,42,"   "]) await assert.rejects(service.rate(id,4),/Choose a recipe/);
  await assert.rejects(service.rate("missing",4),error=>error.status===404&&error.reason==="recipeNotFound");
  assert.equal(JSON.stringify([...storage]),before);
});
