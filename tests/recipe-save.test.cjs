const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source=readFileSync(join(__dirname,"..","frontend","app.js"),"utf8");
const formsSource=readFileSync(join(__dirname,"..","frontend","forms.js"),"utf8");
const draft={id:"spinach",title:"Creamed Spinach",origin:"Unspecified",ingredients:[],steps:[]};
const neonConfig={neonBackendUrl:"https://cookbook-api.neon.example"};

function saveWorkflow({shared=false,records=[],save=async recipe=>recipe,approve=true,deviceCopy,upload=async recipe=>recipe,config}={}) {
  const messages=[],writes=[],uploads=[];
  let localRecipe=deviceCopy;
  const listeners=new Map();
  let reads=0,confirmations=0;
  const location={hash:"#/add"};
  const form={isConnected:true};
  const history={state:null,replaceState(state) { this.state=state; }};
  // Exercise the real private save workflow without starting the app or Drive.
  const exposed=source.replace("return {init,toast};",`return {
    saveAndOpen,renderSubmittedRecipeDrafts,retryRecipeUpload,renderRecipeSyncStatus,
    configure(connected,cached) { driveConnected=connected; recipes=cached; },
    recipes:()=>recipes,
    recovery:id=>submittedRecipeDrafts.get(id)
  };`);
  assert.notEqual(exposed,source);
  const api=runInNewContext(`${formsSource}\n${exposed}\nApp;`,{
    Error,console,location,history,confirm:()=>{confirmations++;return approve;},
    document:{
      getElementById:id=>id==="toast-region" ? {appendChild:node=>messages.push(node.textContent)} : {},
      createElement:()=>({remove(){}})
    },
    window:{LECOOOKBOOOK_CONFIG:config,addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener:type=>listeners.delete(type)},
    setTimeout:()=>0,
    Inventory:{originKey:value=>value.toLowerCase(),originName:value=>value,cuisineNames:()=>[]},
    RecipeService:{
      async save(recipe,options) { writes.push(recipe); return await save(recipe,options); },
      async list() { reads++; return records; },
      isDeviceOnlyRecipe:id=>localRecipe?.id===id,
      canUploadDeviceOnlyRecipe:id=>localRecipe?.id===id,
      async uploadDeviceOnlyRecipe(id,options) {
        assert.equal(id,localRecipe?.id);
        uploads.push(localRecipe);
        const saved=await upload(localRecipe,options);
        localRecipe=undefined;
        return saved;
      },
      canModifyRecipe:()=>true
    }
  });
  api.configure(shared,records);
  return {api,form,location,history,messages,writes,uploads,listeners,reads:()=>reads,confirmations:()=>confirmations};
}

function deleteWorkflow(recipe,remove) {
  const messages=[],removals=[],requests=[],confirmations=[];
  const listeners=new Map(),attributes=new Map();
  const location={hash:`#/recipe/${recipe.id}/edit`};
  const status={dataset:{},hidden:true,setAttribute:(name,value)=>attributes.set(name,value)};
  const header={querySelector:()=>({disabled:false})};
  const editor={isConnected:true,querySelector:selector=>selector===".recipe-editor-header"?header:status};
  const form={closest:()=>editor};
  let click,focused=false;
  const button={
    isConnected:true,setAttribute(){},
    addEventListener(_type,listener) { click=listener; },
    focus() { focused=true; }
  };
  const exposed=source.replace("return {init,toast};",`return {
    bindRecipeDelete,
    configure(recipe) { driveConnected=true; recipes=[recipe]; },
    recipes:()=>recipes
  };`);
  const api=runInNewContext(`${formsSource}\n${exposed}\nApp;`,{
    location,confirm:message=>{confirmations.push(message);return true;},
    document:{
      getElementById:id=>id==="delete-recipe"?button:{appendChild:node=>messages.push(node.textContent)},
      createElement:()=>({remove(){}})
    },
    window:{
      LECOOOKBOOOK_CONFIG:{appsScriptUrl:"https://cookbook.test/exec"},
      addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener:type=>listeners.delete(type)
    },
    setTimeout:()=>0,
    Inventory:{removeCookedRecipe:id=>removals.push(id)},
    RecipeService:{
      canModifyRecipe:()=>true,
      remove(id,{pendingRevision}) {
        requests.push({id,pendingRevision});
        return remove();
      }
    }
  });
  api.configure(recipe);
  api.bindRecipeDelete(recipe,form,()=>false);
  return {api,click,location,status,attributes,header,form,listeners,messages,removals,requests,confirmations,focused:()=>focused};
}

test("deleting shows progress, guards against repeats and reload, and leaves a retryable failure in the editor",async()=>{
  let fail;
  const pending=new Promise((_resolve,reject)=>{fail=reject;});
  let attempts=0;
  const {api,click,location,status,attributes,header,form,listeners,messages,removals,requests,confirmations,focused}=
    deleteWorkflow(draft,()=>++attempts===1?pending:Promise.resolve());
  const deletion=click();
  assert.equal(status.hidden,false);
  assert.equal(status.textContent,"Deleting recipe…");
  assert.equal(attributes.get("role"),"status");
  assert.equal(header.inert,true);
  assert.equal(form.inert,true);
  let prevented=false;
  listeners.get("beforeunload")({preventDefault(){prevented=true;}});
  assert.equal(prevented,true);
  await click();
  assert.deepEqual(requests,[{id:draft.id,pendingRevision:null}]);
  assert.equal(confirmations.length,1);
  assert.equal(api.recipes()[0],draft);

  fail(Object.assign(new Error("Publication failed"),{reason:"catalogRefreshFailed"}));
  await deletion;
  assert.match(status.textContent,/removed from Google Drive.*Delete recipe again/);
  assert.equal(attributes.get("role"),"alert");
  assert.equal(header.inert,false);
  assert.equal(form.inert,false);
  assert.equal(focused(),true);
  assert.equal(listeners.has("beforeunload"),false);
  assert.equal(location.hash,"#/recipe/spinach/edit");
  assert.equal(api.recipes()[0],draft);

  await click();
  assert.equal(requests.length,2);
  assert.equal(api.recipes().length,0);
  assert.equal(location.hash,"#/");
  assert.deepEqual(removals,[draft.id]);
  assert.deepEqual(messages,["Recipe deleted"]);
  assert.equal(listeners.has("beforeunload"),false);
});

test("withdrawing a draft sends the reviewed revision and restores the published recipe",async()=>{
  const pending={...draft,pending:true,pendingRevision:"reviewed-revision"};
  const {api,click,location,requests,removals,messages}=deleteWorkflow(pending,async()=>draft);
  await click();
  assert.deepEqual(requests,[{id:draft.id,pendingRevision:pending.pendingRevision}]);
  assert.equal(api.recipes()[0],draft);
  assert.deepEqual(removals,[]);
  assert.deepEqual(messages,["Draft withdrawn."]);
  assert.equal(location.hash,"#/");
});

test("manual save opens a submitted preview before announcing success or committing the recipe",async()=>{
  let complete;
  const pending=new Promise(resolve=>{complete=resolve;});
  const published={...draft,title:"Original Spinach",rating:5};
  const submitted={...draft,image_paths:["data:image/png;base64,photo"]};
  const {api,form,location,messages,writes,listeners}=saveWorkflow({shared:true,records:[published],save:()=>pending});
  const saving=api.saveAndOpen(submitted,"Recipe saved",form,{editingId:draft.id});
  assert.equal(writes.length,1);
  assert.equal(location.hash,"#/recipe/spinach");
  assert.equal(form.inert,true);
  assert.equal(api.recovery(draft.id).recipe.title,draft.title);
  assert.equal(api.recovery(draft.id).recipe.image_paths[0],submitted.image_paths[0]);
  assert.equal(api.recipes()[0],published);
  assert.equal(listeners.has("beforeunload"),true);
  assert.match(api.renderSubmittedRecipeDrafts(),/\/recipe\/spinach.*Saving/);
  assert.deepEqual(messages,[]);
  const authoritative={...submitted,author:"cook@example.test",rating:5,image_paths:["image-photo.png"]};
  complete(authoritative);
  assert.equal(await saving,authoritative);
  assert.equal(location.hash,"#/recipe/spinach");
  assert.equal(api.recipes()[0],authoritative);
  assert.equal(api.recovery(draft.id),undefined);
  assert.equal(listeners.has("beforeunload"),false);
  assert.deepEqual(messages,["Recipe saved to Google Drive."]);
});

test("import opens a submitted preview and keeps the entry method for adding another recipe",async()=>{
  let complete;
  const pending=new Promise(resolve=>{complete=resolve;});
  const {api,form,location,history,messages,listeners}=saveWorkflow({shared:true,save:()=>pending});
  location.hash="#/add/import";
  const saving=api.saveAndOpen(draft,"Recipe imported",form,{recipeEntryMode:"import"});
  assert.equal(location.hash,"#/recipe/spinach");
  assert.equal(history.state.recipeEntryMode,"import");
  assert.equal(form.inert,true);
  assert.equal(api.recovery(draft.id).recipe.title,draft.title);
  assert.equal(listeners.has("beforeunload"),true);
  assert.deepEqual(messages,[]);
  complete(draft);
  assert.equal(await saving,draft);
  assert.equal(location.hash,"#/recipe/spinach");
  assert.equal(history.state.recipeEntryMode,"import");
  assert.equal(api.recovery(draft.id),undefined);
  assert.equal(listeners.has("beforeunload"),false);
  assert.deepEqual(messages,["Recipe imported to Google Drive."]);
});

test("a submitted version saves without closing an editor containing newer edits",async()=>{
  let complete;
  const pending=new Promise(resolve=>{complete=resolve;});
  const {api,form,location,writes}=saveWorkflow({shared:true,save:()=>pending});
  const saving=api.saveAndOpen(draft,"Recipe saved",form,{isCurrent:()=>false});
  complete(writes[0]);
  assert.equal((await saving).title,draft.title);
  assert.equal(location.hash,"#/add");
  assert.equal(api.recipes()[0].title,draft.title);
});

test("the editor can retry a failed write with newer edits still in the form",async()=>{
  let attempt=0;
  const {api,form,location,writes}=saveWorkflow({save:async recipe=>{
    if(++attempt===1) throw new Error("Temporary failure");
    return recipe;
  }});
  await assert.rejects(api.saveAndOpen(draft,"Recipe saved",form,{isCurrent:()=>false}),/Temporary failure.*changes are still here/);
  assert.equal(location.hash,"#/add");
  assert.equal(api.recovery(draft.id).recipe.title,draft.title);
  const changed={...draft,title:"Spinach for two"};
  await api.saveAndOpen(changed,"Recipe saved",form);
  assert.equal(location.hash,"#/recipe/spinach");
  assert.equal(writes[1].title,changed.title);
  assert.equal(api.recipes()[0].title,changed.title);
  assert.equal(api.recovery(draft.id),undefined);
});

test("retrying a device-only recipe preserves its copy after failure and rejects repeated taps during an upload",async()=>{
  const local={...draft,image_paths:["data:image/png;base64,photo"]};
  const published={...local,image_paths:["saved-photo.webp"]};
  const sameTitle={...draft,id:"a-different-recipe"};
  let attempt=0, finish;
  const {api,location,messages,writes,uploads,confirmations}=saveWorkflow({
    shared:true,records:[local,sameTitle],deviceCopy:local,upload:async()=>{
      if(++attempt===1) throw new Error("Temporary upload failure");
      return new Promise(resolve=>{finish=resolve;});
    }
  });
  location.hash="#/recipe/spinach";
  await api.retryRecipeUpload(local.id);
  assert.equal(api.recipes()[0],local);
  assert.match(api.renderRecipeSyncStatus(local.id,true),/Temporary upload failure/);
  const saving=api.retryRecipeUpload(local.id);
  await api.retryRecipeUpload(local.id);
  assert.deepEqual(uploads,[local,local]);
  assert.deepEqual(writes,[]);
  assert.equal(confirmations(),0);
  finish(published);
  await saving;
  await api.retryRecipeUpload(local.id);
  assert.equal(uploads.length,2);
  assert.equal(api.recipes()[0],published);
  assert.equal(api.recipes()[1],sameTitle);
  assert.deepEqual(messages,["Recipe uploaded to Google Drive."]);
});

test("retrying a failed shared draft uploads its submitted changes and photos from the detail page",async()=>{
  let attempt=0;
  const original={...draft,title:"Original Spinach"};
  const editedRecipe={...draft,id:"previous-spinach",title:"Previous Spinach"};
  const submitted={...draft,image_paths:["data:image/png;base64,photo"]};
  const published={...submitted,image_paths:["saved-photo.webp"]};
  const {api,form,location,writes,uploads}=saveWorkflow({shared:true,records:[original,editedRecipe],save:async()=>{
    if(++attempt<=2) throw new Error(`Temporary failure ${attempt}`);
    return published;
  }});
  await assert.rejects(api.saveAndOpen(submitted,"Recipe saved",form,{editingId:editedRecipe.id}),/Temporary failure 1/);
  const firstDraft=api.recovery(draft.id);
  assert.equal(firstDraft.uploadFailed,true);
  assert.match(api.renderRecipeSyncStatus(draft.id,false,firstDraft),/Changes not uploaded/);
  await api.retryRecipeUpload(draft.id);
  assert.match(api.recovery(draft.id).error,/Temporary failure 2/);
  assert.equal(api.recovery(draft.id).editingId,editedRecipe.id);
  assert.equal(api.recipes()[0],original);
  await api.retryRecipeUpload(draft.id);
  assert.deepEqual(writes.map(item=>item.id),[draft.id,draft.id,draft.id]);
  assert.deepEqual(writes.map(item=>item.image_paths),[submitted.image_paths,submitted.image_paths,submitted.image_paths]);
  assert.deepEqual(uploads,[]);
  assert.equal(api.recipes()[0],published);
  assert.equal(api.recovery(draft.id),undefined);
  assert.equal(location.hash,"#/recipe/spinach");
});

test("a failed import after navigation retains its submitted draft and photos and points back to it",async()=>{
  let reject;
  const pending=new Promise((resolve,fail)=>{reject=fail;});
  const {api,form,location,messages,listeners}=saveWorkflow({shared:true,save:()=>pending});
  const saving=api.saveAndOpen({...draft,image_paths:["photo.png"]},"Recipe imported",form);
  location.hash="#/help";
  form.isConnected=false;
  reject(Object.assign(new Error("Unauthorized"),{status:401}));
  await assert.rejects(saving,error=>/session expired/.test(error.message)&&!/changes are still here/.test(error.message));
  assert.equal(location.hash,"#/help");
  assert.match(messages[0],/Creamed Spinach.*Could not save.*session expired.*draft from Home/);
  assert.match(api.recovery(draft.id).error,/session expired/);
  assert.equal(api.recovery(draft.id).recipe.image_paths[0],"photo.png");
  assert.match(api.renderSubmittedRecipeDrafts(),/\/recipe\/spinach.*Save needs attention/);
  assert.equal(api.recipes().length,0);
  assert.equal(listeners.has("beforeunload"),true);
});

test("a second recipe can finish saving before the first",async()=>{
  const complete=new Map();
  const {api,form,location,writes,listeners}=saveWorkflow({shared:true,save:recipe=>
    new Promise(resolve=>complete.set(recipe.id,()=>resolve(recipe)))
  });
  const first=api.saveAndOpen(draft,"Recipe saved",form);
  form.isConnected=false;
  location.hash="#/add/import";
  const other={...draft,id:"soup",title:"Soup"};
  const second=api.saveAndOpen(other,"Recipe imported",{isConnected:true});
  assert.deepEqual(writes.map(item=>item.id),["spinach","soup"]);
  complete.get("soup")();
  assert.equal((await second).id,"soup");
  assert.equal(location.hash,"#/recipe/soup");
  assert.match(api.renderSubmittedRecipeDrafts(),/\/recipe\/spinach.*Saving/);
  assert.equal(api.recipes().length,1);
  assert.equal(listeners.has("beforeunload"),true);
  complete.get("spinach")();
  await first;
  assert.equal(location.hash,"#/recipe/soup");
  assert.equal(api.renderSubmittedRecipeDrafts(),"");
  assert.equal(api.recipes().some(item=>item.id==="spinach"),true);
  assert.equal(api.recipes().some(item=>item.id==="soup"),true);
  assert.equal(listeners.has("beforeunload"),false);
});

test("the pending recipe keeps its own draft and blocks an overwrite while a different recipe saves",async()=>{
  let rejectFirst;
  const pending=new Promise((_resolve,reject)=>{rejectFirst=reject;});
  const original={...draft,title:"Original Spinach"};
  const {api,form,location,writes,listeners,confirmations}=saveWorkflow({shared:true,records:[original],save:recipe=>
    recipe.id===draft.id ? pending : recipe
  });
  const first=api.saveAndOpen(draft,"Recipe saved",form,{editingId:draft.id});
  form.isConnected=false;
  location.hash="#/add/manual";
  const secondForm={isConnected:true};
  const second=api.saveAndOpen({...draft,id:"soup",title:"Soup"},"Recipe saved",secondForm);
  assert.match(api.renderSubmittedRecipeDrafts(),/\/recipe\/spinach.*Saving.*\/recipe\/soup.*Saving/);
  await second;
  await assert.rejects(api.saveAndOpen({...original,id:"original-spinach"},"Recipe imported",secondForm),/already saving/);
  await assert.rejects(api.saveAndOpen({...draft,id:"duplicate"},"Recipe imported",secondForm),/already saving/);
  assert.equal(writes.length,2);
  assert.equal(confirmations(),0);
  rejectFirst(new Error("Temporary failure"));
  await assert.rejects(first,/Temporary failure/);
  assert.equal(location.hash,"#/recipe/soup");
  assert.match(api.renderSubmittedRecipeDrafts(),/\/recipe\/spinach.*Save needs attention/);
  assert.equal(api.recovery("soup"),undefined);
  assert.equal(listeners.has("beforeunload"),true);
});

test("an expired session leaves the existing recipe intact and prompts the contributor to sign in",async()=>{
  const failure=Object.assign(new Error("Sign in to the cookbook with Google to continue."),{status:401,reason:"sessionExpired"});
  const original={...draft,title:"Previous Recipe"};
  const {api,form,location,messages}=saveWorkflow({shared:true,config:neonConfig,records:[original],save:async()=>{throw failure;}});
  const saving=api.saveAndOpen(draft,"Recipe saved",form,{editingId:draft.id});
  form.isConnected=false;
  await assert.rejects(saving,/Could not save the recipe.*Sign in to the cookbook/);
  assert.match(api.recovery(draft.id).error,/Sign in to the cookbook/);
  assert.equal(location.hash,"#/recipe/spinach");
  assert.equal(api.recipes()[0],original);
  assert.deepEqual(messages,[]);
});

test("local save failures explain browser storage recovery",async()=>{
  for(const [name,message] of [["QuotaExceededError",/out of storage.*Free up/],["SecurityError",/blocking site storage.*Allow storage/]]) {
    const failure=Object.assign(new Error("Storage unavailable"),{name});
    const {api,form,location}=saveWorkflow({save:async()=>{throw failure;}});
    await assert.rejects(api.saveAndOpen(draft,"Recipe saved",form),message);
    assert.match(api.recovery(draft.id).error,message);
    assert.equal(location.hash,"#/recipe/spinach");
  }
});

test("timed-out saves explain that the result needs checking before retry",async()=>{
  const failure=Object.assign(new Error("Timeout"),{reason:"driveRequestTimeout"});
  const {api,form,location}=saveWorkflow({shared:true,save:async()=>{throw failure;}});
  await assert.rejects(api.saveAndOpen(draft,"Recipe saved",form),/Could not confirm the save.*whether the recipe was saved before trying again/);
  assert.equal(location.hash,"#/recipe/spinach");
});

test("an unconfirmed draft offers a check and keeps its attempt ID until the recipe is confirmed",async()=>{
  const saveId="14256e4b-18d2-48f6-b620-409c48486f73";
  const failure=Object.assign(new Error("Timeout"),{reason:"driveRequestTimeout",saveId});
  const published={...draft,canModify:true};
  const attempts=[];
  let finish;
  const {api,form,messages}=saveWorkflow({shared:true,save:async(_recipe,options)=>{
    attempts.push(options.saveId);
    if(attempts.length===1) throw failure;
    options.onConfirming();
    return new Promise(resolve=>{finish=resolve;});
  }});
  await assert.rejects(api.saveAndOpen(draft,"Recipe saved",form),/Could not confirm the save.*Check upload/);
  assert.match(api.renderSubmittedRecipeDrafts(),/Save not confirmed/);
  const banner=api.renderRecipeSyncStatus(draft.id,false,api.recovery(draft.id));
  assert.match(banner,/Save not confirmed/);
  assert.match(banner,/>Check upload<\/button>/);
  assert.doesNotMatch(banner,/Changes not uploaded/);
  const checking=api.retryRecipeUpload(draft.id);
  assert.deepEqual(attempts,[undefined,saveId]);
  assert.match(api.renderSubmittedRecipeDrafts(),/Checking whether the recipe saved/);
  finish(published);
  await checking;
  assert.equal(api.recovery(draft.id),undefined);
  assert.equal(api.renderSubmittedRecipeDrafts(),"");
  assert.equal(api.recipes()[0],published);
  assert.deepEqual(messages,["Recipe uploaded to Google Drive."]);
});

test("editing an unconfirmed draft starts a new save attempt",async()=>{
  const attempts=[];
  const {api,form,location}=saveWorkflow({shared:true,save:async(recipe,options)=>{
    attempts.push(options.saveId);
    if(attempts.length===1) throw Object.assign(new Error("Timeout"),{
      reason:"driveRequestTimeout",saveId:"14256e4b-18d2-48f6-b620-409c48486f73"
    });
    return recipe;
  }});
  await assert.rejects(api.saveAndOpen(draft,"Recipe saved",form),/Could not confirm the save/);
  location.hash="#/recipe/spinach/edit";
  const edited={...draft,title:"Spinach for two"};
  await api.saveAndOpen(edited,"Recipe saved",{isConnected:true},{recoveryId:draft.id});
  assert.deepEqual(attempts,[undefined,undefined]);
  assert.equal(api.recovery(draft.id),undefined);
  assert.equal(api.recipes()[0].title,edited.title);
});

test("an unconfirmed device upload checks the original attempt on retry",async()=>{
  const local={...draft};
  const published={...draft,canModify:true};
  const saveId="14256e4b-18d2-48f6-b620-409c48486f73";
  const attempts=[];
  const {api,location}=saveWorkflow({shared:true,records:[local],deviceCopy:local,upload:async(_recipe,options)=>{
    attempts.push(options.saveId);
    if(attempts.length===1) throw Object.assign(new Error("Timeout"),{reason:"driveRequestTimeout",saveId});
    return published;
  }});
  location.hash="#/recipe/spinach";
  await api.retryRecipeUpload(draft.id);
  const banner=api.renderRecipeSyncStatus(draft.id,true);
  assert.match(banner,/Save not confirmed/);
  assert.match(banner,/>Check upload<\/button>/);
  assert.doesNotMatch(banner,/Only on this device/);
  await api.retryRecipeUpload(draft.id);
  assert.deepEqual(attempts,[undefined,saveId]);
  assert.equal(api.recipes()[0],published);
});

test("an ID conflict keeps the draft and prompts the contributor to check for an earlier save",async()=>{
  const failure=Object.assign(new Error("A recipe with this ID already exists."),{status:409,reason:"recipeAlreadyExists"});
  const {api,form,writes}=saveWorkflow({shared:true,save:async()=>{throw failure;}});
  await assert.rejects(api.saveAndOpen(draft,"Recipe saved",form),/ID already exists.*check whether your recipe was already saved/);
  assert.equal(api.recovery(draft.id).recipe.title,draft.title);
  assert.equal(api.recipes().length,0);
  assert.equal(writes.length,1);
});

test("a recipe saved to Drive keeps a pending publication and retries the original save",async()=>{
  const saved={...draft,image_paths:["saved-photo.webp"]};
  const saveId="14256e4b-18d2-48f6-b620-409c48486f73";
  const failure=Object.assign(new Error("Public catalog refresh failed"),{
    status:503,reason:"catalogRefreshFailed",recipeSaved:true,savedRecipe:saved,saveId
  });
  for(const manual of [true,false]) {
    const attempts=[];
    const {api,form,location,messages,listeners,writes}=saveWorkflow({shared:true,save:async(_recipe,options)=>{
      attempts.push([options.saveId,options.publicationRetry]);
      if(attempts.length===1) throw failure;
      return saved;
    }});
    if(!manual) location.hash="#/add/import";
    await assert.rejects(api.saveAndOpen(draft,manual?"Recipe saved":"Recipe imported",form),/saved to Google Drive.*Retry publication/);
    assert.equal(location.hash,"#/recipe/spinach");
    assert.equal(api.recipes().length,0);
    assert.equal(api.recovery(draft.id).attemptId,saveId);
    assert.equal(api.recovery(draft.id).publicationPending,true);
    assert.match(api.renderSubmittedRecipeDrafts(),/Publication pending/);
    assert.match(api.renderRecipeSyncStatus(draft.id,false,api.recovery(draft.id)),/>Retry publication<\/button>/);
    assert.equal(listeners.has("beforeunload"),true);
    assert.deepEqual(messages,[]);

    await api.retryRecipeUpload(draft.id);
    assert.deepEqual(attempts,[[undefined,false],[saveId,true]]);
    assert.equal(api.recipes()[0],saved);
    assert.equal(api.recovery(draft.id),undefined);
    assert.equal(listeners.has("beforeunload"),false);
    assert.equal(writes.length,2);
    assert.deepEqual(messages,["Recipe published."]);
  }
});

test("a device upload whose publication failed keeps its retry action",async()=>{
  const saveId="14256e4b-18d2-48f6-b620-409c48486f73";
  const published={...draft,canModify:true};
  const attempts=[];
  const {api,location,messages}=saveWorkflow({shared:true,records:[draft],deviceCopy:draft,upload:async(_recipe,options)=>{
    attempts.push([options.saveId,options.publicationRetry]);
    if(attempts.length===1) throw Object.assign(new Error("Publication failed"),{
      reason:"catalogRefreshFailed",recipeSaved:true,savedRecipe:published,saveId
    });
    return published;
  }});
  location.hash="#/recipe/spinach";
  await api.retryRecipeUpload(draft.id);
  assert.match(api.renderRecipeSyncStatus(draft.id,true),/Publication pending.*Retry publication/s);
  await api.retryRecipeUpload(draft.id);
  assert.deepEqual(attempts,[[undefined,false],[saveId,true]]);
  assert.equal(api.recipes()[0],published);
  assert.equal(messages.at(-1),"Recipe published.");
});

test("a confirmed shared save updates the recipe when the device copy cannot be removed",async()=>{
  const saved={...draft,title:"Creamed Spinach with Garlic"};
  const failure=Object.assign(new Error("The recipe was saved, but its device-only copy could not be removed."),{
    recipeSaved:true,reason:"recipeCacheWriteFailed",savedRecipe:saved
  });
  const {api,form,location,messages,reads}=saveWorkflow({
    shared:true,config:neonConfig,records:[draft],save:async()=>{throw failure;}
  });
  await assert.rejects(api.saveAndOpen(saved,"Recipe saved",form),{message:failure.message});
  assert.equal(api.recipes()[0],saved);
  assert.equal(api.recovery(draft.id).error,failure.message);
  assert.equal(reads(),0);
  assert.equal(location.hash,"#/recipe/spinach");
  assert.deepEqual(messages,[]);
});

test("declining a recipe overwrite cancels saving without an error or write",async()=>{
  const {api,form,writes,messages}=saveWorkflow({records:[{...draft,id:"existing"}],approve:false});
  assert.equal(await api.saveAndOpen(draft,"Recipe saved",form),false);
  assert.deepEqual(writes,[]);
  assert.deepEqual(messages,[]);
});

test("new drafts with a generated ID require overwrite approval and known edits retain the latest rating",async()=>{
  const {api,form,writes}=saveWorkflow({records:[{...draft,rating:5}],approve:false});
  assert.equal(await api.saveAndOpen(draft,"Recipe saved",form),false);
  assert.deepEqual(writes,[]);
  await api.saveAndOpen({...draft,title:"Spinach for two",rating:3},"Recipe saved",form,{editingId:draft.id});
  assert.equal(writes[0].id,draft.id);
  assert.equal(writes[0].rating,5);
});

test("an import overwrite keeps the target recipe's rating summary",async()=>{
  const current={...draft,rating:3.5,ratingCount:2,myRating:3};
  const {api,form,writes}=saveWorkflow({records:[current]});
  await api.saveAndOpen(draft,"Recipe imported",form,{editingId:draft.id});
  assert.equal(writes[0].rating,3.5);
  assert.equal(writes[0].ratingCount,2);
  assert.equal(writes[0].myRating,3);
});

test("a recovered overwrite keeps its original edit identity, approval and photos",async()=>{
  const original={...draft,id:"previous",title:"Original"};
  const target={...draft,id:"target",rating:4};
  const photo="data:image/png;base64,photo";
  let attempt=0;
  const {api,form,location,writes,confirmations}=saveWorkflow({records:[original,target],save:async recipe=>{
    if(++attempt===1) throw new Error("Temporary failure");
    return recipe;
  }});
  await assert.rejects(api.saveAndOpen({...original,title:target.title,image_paths:[photo]},"Recipe saved",form,{editingId:original.id}),/Temporary failure/);
  assert.equal(location.hash,"#/recipe/target");
  const recovery=api.recovery(target.id);
  assert.equal(recovery.editingId,original.id);
  assert.equal(recovery.recipe.image_paths[0],photo);
  location.hash="#/recipe/target/edit";
  await api.saveAndOpen(recovery.recipe,"Recipe saved",{isConnected:true},{editingId:recovery.editingId,recoveryId:target.id});
  assert.equal(confirmations(),2);
  assert.equal(writes[1].id,target.id);
  assert.equal(writes[1].image_paths[0],photo);
  assert.equal(api.recovery(target.id),undefined);
});
