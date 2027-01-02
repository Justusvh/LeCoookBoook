const RecipeService = (() => {
  const CACHE_KEY = "lecoookboook.recipes.v1";
  const LOCAL_RECIPES_KEY = "lecoookboook.local-recipes.v1";
  const DEVICE_RECIPES_KEY = "lecoookboook.managed-local-recipes.v1";
  const pendingRemovals = new Map();
  // Direct links and per-account ghost lists never populate the public recipe list.
  const ghostRecipes = new Map();
  let session = null, sessionGeneration = 0;
  let sharedRecipes = [];
  let appliedCatalog = null, appliedOverlayKey = null, catalogMutation = 0;

  function neonMode() { return Boolean(window.LECOOOKBOOOK_CONFIG?.neonBackendUrl); }

  const seed = [
    {id:"seed-chicken-curry",title:"Chicken Curry",origin:"India",cook_time:45,servings:4,meat_type:"Poultry",pot_count:1,
      ingredients:[
        {name:"Chicken",quantity:"500 g",prep:"Cut into bite-sized pieces."},
        {name:"Onion",quantity:"1",prep:"Finely chop."},
        {name:"Garlic",quantity:"3 cloves",prep:"Mince."},
        {name:"Tomato",quantity:"2",prep:"Dice."}
      ],
      steps:[
        {action:"Cook",ingredient_ids:["chicken","onion","garlic"],heat:"high",duration:15},
        {action:"Simmer",ingredient_ids:["tomato"],heat:"medium",duration:25}
      ],
      image_paths:[""],imageEmoji:"🍛"},
    {id:"seed-pasta",title:"Creamy Tomato Pasta",origin:"Italy",cook_time:30,servings:4,meat_type:"Vegetarian",pot_count:2,
      ingredients:[
        {name:"Pasta",quantity:"400 g"},
        {name:"Tomato",quantity:"4",prep:"Dice."},
        {name:"Cream",quantity:"200 ml"},
        {name:"Parmesan",quantity:"50 g",prep:"Finely grate."}
      ],
      steps:[
        {action:"Boil",ingredient_ids:["pasta"],heat:"high",duration:10},
        {action:"Cook",ingredient_ids:["tomato"],heat:"medium",duration:12},
        {action:"Add",ingredient_ids:["cream","parmesan"],heat:"low",duration:5}
      ],
      image_paths:[""],imageEmoji:"🍝"},
    {id:"seed-ratatouille",title:"Garden Ratatouille",origin:"France",cook_time:50,servings:4,meat_type:"Vegan",pot_count:2,
      ingredients:[
        {name:"Bell Pepper",quantity:"2",prep:"Remove the seeds and dice."},
        {name:"Tomato",quantity:"5",prep:"Dice."},
        {name:"Onion",quantity:"1",prep:"Slice."},
        {name:"Garlic",quantity:"2 cloves",prep:"Mince."}
      ],
      steps:[
        {action:"Fry",ingredient_ids:["onion","garlic","bell-pepper"],heat:"medium",duration:15},
        {action:"Simmer",ingredient_ids:["tomato"],heat:"low",duration:25}
      ],image_paths:[""],imageEmoji:"🥘"}
  ];
  function readRecipes(key) {
    try {
      const recipes=JSON.parse(localStorage.getItem(key));
      return Array.isArray(recipes)?recipes:null;
    } catch { return null; }
  }
  function localRecipeState() {
    try {
      const state=JSON.parse(localStorage.getItem(LOCAL_RECIPES_KEY));
      return {ids:new Set(state?.ids||[]),reconciled:state?.reconciled===true};
    } catch { return {ids:new Set(),reconciled:false}; }
  }
  function deviceRecipes() {
    const saved=readRecipes(DEVICE_RECIPES_KEY);
    if(saved) return saved;
    // Older builds stored device drafts, including their photos, in the marked portion of the recipe cache.
    const {ids}=localRecipeState();
    return (readRecipes(CACHE_KEY)||[]).filter(recipe=>ids.has(recipe.id));
  }
  function saveDeviceRecipes(recipes) {
    localStorage.setItem(DEVICE_RECIPES_KEY,JSON.stringify(recipes));
  }
  function saveBrowserRecipes(recipes,state) {
    const cache=recipes.map(recipe=>{
      const {myRating,...visible}=publicRecipe(recipe);
      return state.ids.has(recipe.id)&&isVote(myRating)?{...visible,myRating}:visible;
    });
    localStorage.setItem(CACHE_KEY,JSON.stringify(cache));
    localStorage.setItem(LOCAL_RECIPES_KEY,JSON.stringify({ids:[...state.ids],reconciled:state.reconciled}));
  }
  function isVote(rating) { return Number.isInteger(rating)&&rating>=1&&rating<=5; }
  function legacyRating(recipe) {
    const raw=recipe?.rating;
    const rating=typeof raw==="string"?Number(raw):raw;
    return isVote(rating)?rating:undefined;
  }
  function recipeContent(recipe) {
    const {rating,ratingCount,myRating,ratings,ghosted,isOwner,...content}=recipe;
    return content;
  }
  function publicRecipe({ratings,isOwner,...recipe}) { return recipe; }
  function withDeviceRating(recipe,existing,vote=existing?.myRating) {
    const content=recipeContent(recipe);
    if(isVote(vote)) return {...content,rating:vote,ratingCount:1,myRating:vote};
    const previous=legacyRating(existing);
    if(previous!==undefined&&!existing.ratingCount) content.rating=previous;
    return content;
  }
  function getCache() {
    if(neonMode()) {
      const sharedIds=new Set(sharedRecipes.map(recipe=>recipe.id));
      const recipes=[...deviceRecipes().filter(recipe=>!sharedIds.has(recipe.id)),...sharedRecipes];
      return recipes.filter(recipe=>recipe.ghosted!==true&&!ghostRecipes.has(recipe.id))
        .map(recipe=>CookbookSettings.normalizeRecipe(publicRecipe(recipe)));
    }
    const {ids}=localRecipeState();
    return (readRecipes(CACHE_KEY)||seed).map(recipe=>{
      const {myRating,...visible}=publicRecipe(recipe);
      return CookbookSettings.normalizeRecipe(ids.has(recipe.id)&&isVote(myRating)?{...visible,myRating}:visible);
    });
  }
  function disconnect() {
    sessionGeneration++;
    session=null;
    sharedRecipes=[];
    appliedCatalog=null;
    appliedOverlayKey=null;
    pendingRemovals.clear();
    ghostRecipes.clear();
  }
  function assertSession(generation) {
    if(generation!==sessionGeneration) {
      throw Object.assign(new Error("The cookbook connection changed. Check the last change before retrying."),{reason:"cookbookSessionChanged"});
    }
  }
  async function request(path,options,authorization=session) {
    const generation=sessionGeneration;
    try {
      return await CookbookConnection.request(path,{...options,token:authorization?.token});
    } finally { assertSession(generation); }
  }
  async function init(authorization=null,{publicCatalog=null,overlay=null}={}) {
    // Serve cached public recipes while the live result or the signed-in catalog loads.
    if(!authorization||!publicCatalog||(session&&session.token!==authorization.token)) disconnect();
    if(!authorization&&neonMode()) {
      const cached=CookbookConnection.cachedPublicCatalog();
      if(cached) {
        try {
          sharedRecipes=cached.recipes.map(recipe=>CookbookSettings.normalizeRecipe(publicRecipe(recipe)));
          appliedCatalog=cached;
        } catch { /* A newer catalog will replace an unreadable browser copy. */ }
      }
    }
    return list(authorization,publicCatalog,overlay);
  }
  function validateOverlay(overlay) {
    if(typeof overlay?.catalogRevision!=="string"||!/^[1-9]\d{0,18}$/.test(overlay.catalogRevision)||
        !Array.isArray(overlay.editableIds)||!overlay.ratings||
        typeof overlay.ratings!=="object"||Array.isArray(overlay.ratings)) {
      throw new Error("The cookbook returned invalid account recipe details.");
    }
    return overlay;
  }
  async function list(authorization=session,publicCatalog=null,initialOverlay=null) {
    if(!neonMode()) return getCache();
    const generation=sessionGeneration, mutation=catalogMutation;
    const loadOverlay=()=>request("/api/overlay",{timeout:30000},authorization).then(validateOverlay);
    let [snapshot,overlay]=await Promise.all([
      publicCatalog||CookbookConnection.cachedNeonCatalogAt(initialOverlay?.catalogRevision)||
        CookbookConnection.loadPublicCatalog({force:Boolean(initialOverlay)}),
      authorization&&(initialOverlay ? validateOverlay(initialOverlay) : loadOverlay())
    ]);
    for(let retry=0; authorization&&overlay.catalogRevision!==snapshot.catalogRevision&&retry<2; retry++) {
      assertSession(generation);
      if(mutation!==catalogMutation) return getCache();
      if(BigInt(snapshot.catalogRevision)<BigInt(overlay.catalogRevision)) snapshot=await CookbookConnection.loadPublicCatalog({force:true});
      else overlay=await loadOverlay();
    }
    assertSession(generation);
    if(mutation!==catalogMutation) return getCache();
    if(authorization&&overlay.catalogRevision!==snapshot.catalogRevision) {
      throw new Error("The shared cookbook changed while loading your account. Reload to try again.");
    }
    const overlayKey=authorization?JSON.stringify(overlay):null;
    if(snapshot===appliedCatalog&&overlayKey===appliedOverlayKey&&session===authorization) return getCache();
    const editable=new Set(overlay?.editableIds);
    const loaded=snapshot.recipes.map(recipe=>{
      const visible=publicRecipe(recipe);
      if(authorization) {
        const {id}=recipe;
        visible.canModify=editable.has(id);
        if(isVote(overlay.ratings[id])) visible.myRating=overlay.ratings[id];
        if(typeof overlay.authors?.[id]==="string") visible.author=overlay.authors[id];
        if(typeof overlay.createdAt?.[id]==="string") visible.createdAt=overlay.createdAt[id];
      }
      return CookbookSettings.normalizeRecipe(visible);
    });
    if(session?.token!==authorization?.token) ghostRecipes.clear();
    else if(ghostRecipes.size) {
      for(const recipe of loaded) ghostRecipes.delete(recipe.id);
    }
    sharedRecipes=loaded;
    session=authorization;
    appliedCatalog=snapshot;
    appliedOverlayKey=overlayKey;
    return getCache();
  }
  function getGhostRecipe(id) { return ghostRecipes.get(id); }
  function getGhostRecipes() { return [...ghostRecipes.values()]; }
  function cacheDirectRecipe(recipe) {
    if(recipe?.ghosted!==true||!recipe.id) throw new Error("The cookbook returned an invalid ghost recipe.");
    const {ratings,...visible}=recipe;
    const updated=CookbookSettings.normalizeRecipe(visible);
    ghostRecipes.set(updated.id,updated);
    return updated;
  }
  function updateSharedRecipe(recipe) {
    catalogMutation++;
    sharedRecipes=sharedRecipes.filter(item=>item.id!==recipe.id);
    if(recipe.ghosted===true) {
      CookbookConnection.forgetPublicRecipe(recipe.id);
      return cacheDirectRecipe(recipe);
    }
    ghostRecipes.delete(recipe.id);
    const updated=CookbookSettings.normalizeRecipe(publicRecipe(recipe));
    sharedRecipes.unshift(updated);
    CookbookConnection.rememberNeonRecipe(recipe);
    return updated;
  }
  function mergeRecipe(existing,recipe,changes=recipe) {
    const merged={...existing,...recipe};
    // Keep an explicit note deletion intact when merging saved recipe fields.
    if(Object.hasOwn(changes,"advance_prep") && typeof changes.advance_prep==="boolean") {
      const note=changes.advance_prep===true && typeof changes.advance_prep_note==="string" ? changes.advance_prep_note.trim() : "";
      if(note) merged.advance_prep_note=note;
      else delete merged.advance_prep_note;
      if(!changes.advance_prep) delete merged.cook_time_excludes_advance_wait;
    }
    if(merged.schema_version===RecipeSchedule.scheduleVersion) delete merged.cook_time_excludes_advance_wait;
    return merged;
  }
  function changesHumanMarker(requested,existing) {
    return typeof requested==="boolean"&&requested!==(existing?.human===true);
  }
  function preserveHumanMarker(recipe,existing) {
    if(existing&&Object.hasOwn(existing,"human")) recipe.human=existing.human;
    else delete recipe.human;
  }
  function sharedRecipe(id) { return getGhostRecipe(id)||sharedRecipes.find(recipe=>recipe.id===id); }
  function existingRecipe(id) { return sharedRecipe(id)||getCache().find(recipe=>recipe.id===id); }
  function deviceOnlyRecipe(id) {
    if(neonMode()&&sharedRecipe(id)) return undefined;
    if(!neonMode()&&!localRecipeState().ids.has(id)) return undefined;
    const recipe=(neonMode()?deviceRecipes():getCache()).find(item=>item.id===id);
    return recipe?.pending===true?undefined:recipe;
  }
  function isDeviceOnlyRecipe(id) { return Boolean(deviceOnlyRecipe(id)); }
  function canUploadDeviceOnlyRecipe(id) {
    return Boolean(session&&canCreateRecipe()&&(session.expiresAt===undefined||session.expiresAt>Date.now())&&isDeviceOnlyRecipe(id));
  }
  async function uploadDeviceOnlyRecipe(id,options) {
    const recipe=deviceOnlyRecipe(id);
    if(!recipe) throw Object.assign(new Error("This recipe is no longer saved only on this device. Check the shared cookbook."),{status:409,reason:"recipeNotDeviceOnly"});
    if(!canUploadDeviceOnlyRecipe(id)) {
      throw Object.assign(new Error("Sign in to upload this recipe."),{status:403,reason:"recipeUploadPermissionRequired"});
    }
    return save(recipe,options);
  }
  function canManageCookbook() { return session?.actor.role==="admin"; }
  function canCreateRecipe() { return !neonMode()||Boolean(session&&["reader","writer","admin"].includes(session.actor.role)); }
  function canModifyRecipe(recipe) {
    if(!neonMode()) return true;
    const shared=sharedRecipe(recipe?.id);
    if(shared) return canCreateRecipe()&&shared.canModify===true;
    if(recipe?.ghosted===true) return false;
    return canCreateRecipe()||(!session&&deviceRecipes().some(item=>item.id===recipe?.id));
  }
  function contributorAccess() { return ["writer","admin"].includes(session?.actor.role); }
  function canDeleteRecipe(recipe) {
    return Boolean(recipe&&canModifyRecipe(recipe)&&(!neonMode()||contributorAccess()||isDeviceOnlyRecipe(recipe.id)));
  }
  function canRateRecipe(recipe) {
    if(neonMode()) return contributorAccess()&&Boolean(sharedRecipe(recipe?.id)||canModifyRecipe(recipe));
    const {ids,reconciled}=localRecipeState();
    return ids.has(recipe?.id)||!reconciled;
  }
  function cookbookOwnerError(message) {
    return Object.assign(new Error(message),{reason:"cookbookOwnerRequired",status:403});
  }
  function recipePermissionError(action) {
    if(session?.actor.role==="reader"&&(action==="delete"||action==="rate")) {
      return Object.assign(new Error("Only contributors and cookbook admins can delete or rate shared recipes."),{
        status:403,reason:"contributorRequired"
      });
    }
    return Object.assign(new Error(`Only the recipe creator or a cookbook admin can ${action} this recipe.`),{
      status:403,reason:"recipeOwnedByAnotherAuthor"
    });
  }
  function recipeNotFoundError() {
    return Object.assign(new Error("Could not find this recipe. Reload the cookbook and try again."),{status:404,reason:"recipeNotFound"});
  }
  function saveDeviceRecipe(recipe,existing,vote) {
    if(changesHumanMarker(recipe.human,existing)) throw cookbookOwnerError("Only a cookbook administrator can change the Human marker.");
    const merged=mergeRecipe(existing,recipe);
    preserveHumanMarker(merged,existing);
    if(!existing) merged.experimental=true;
    else if(existing.experimental===undefined) delete merged.experimental;
    else merged.experimental=existing.experimental;
    const saved=CookbookSettings.normalizeRecipe(withDeviceRating(merged,existing,vote));
    if(neonMode()) saveDeviceRecipes([saved,...deviceRecipes().filter(item=>item.id!==saved.id)]);
    else {
      const recipes=getCache();
      const index=recipes.findIndex(item=>item.id===saved.id);
      if(index===-1) recipes.unshift(saved);
      else recipes[index]=saved;
      const state=localRecipeState();
      state.ids.add(saved.id);
      saveBrowserRecipes(recipes,state);
    }
    return saved;
  }
  async function rate(id,rating) {
    if(typeof id!=="string"||!id.trim()) throw new TypeError("Choose a recipe to rate.");
    if(!isVote(rating)) throw new RangeError("Choose a whole number from 1 to 5 stars.");
    const existing=existingRecipe(id);
    if(!existing) throw recipeNotFoundError();
    if(!canRateRecipe(existing)) throw recipePermissionError("rate");
    if(sharedRecipe(id)) {
      return updateSharedRecipe(await request(`${recipePath(id)}/rating`,{method:"PATCH",body:{rating}}));
    }
    return saveDeviceRecipe(existing,existing,rating);
  }
  function recipePath(id) { return `/api/recipes/${encodeURIComponent(id)}`; }
  async function confirmSave(id,saveId,onConfirming) {
    onConfirming?.();
    const path=`${recipePath(id)}/save-status?${new URLSearchParams({saveId})}`;
    const saved=await request(path,{timeout:75000});
    if(saved===null||(saved?.id===id&&saved.canModify===true)) return saved;
    throw new Error("The cookbook returned an invalid save status.");
  }
  async function writeRecipe(path,method,body,{saveId,onConfirming,onWriting}) {
    const generation=sessionGeneration;
    if(saveId) {
      try {
        const saved=await confirmSave(body.id,saveId,onConfirming);
        if(saved) return saved;
      } catch(error) {
        throw Object.assign(error,{saveId});
      }
      onWriting?.();
    } else saveId=crypto.randomUUID();

    try {
      const saved=await request(path,{method,body,saveId});
      if(saved?.id===body.id) return saved;
      throw Object.assign(new Error("The cookbook returned an invalid save result."),{reason:"recipeSaveUnconfirmed"});
    } catch(error) {
      if(generation!==sessionGeneration||error.savedRecipe||![
        "cookbookRequestTimeout","recipeSaveUnconfirmed","cookbookUnavailable"
      ].includes(error.reason)) throw error;

      // The server may have committed the recipe before the browser lost the response.
      try {
        const saved=await confirmSave(body.id,saveId,onConfirming);
        if(saved) return saved;
      } catch { /* Keep the same save ID for the next recovery attempt. */ }
      throw Object.assign(error,{saveId});
    }
  }
  async function save(recipe,options={}) {
    const existing=existingRecipe(recipe.id);
    if(existing?!canModifyRecipe(existing):!canCreateRecipe()) throw recipePermissionError("save");
    if(recipe.human!==undefined&&typeof recipe.human!=="boolean") throw new TypeError("The Human marker must be a boolean when provided.");
    if(!session) return saveDeviceRecipe(recipe,existing);

    const creating=recipe.contentVersion===undefined;
    const path=creating?"/api/recipes":recipePath(recipe.id);
    const merged=mergeRecipe(existing,recipe);
    const body=CookbookSettings.normalizeRecipe(recipeContent(merged));
    // The version the editor opened is the comparison baseline, even if a refresh loaded a newer copy.
    if(creating) delete body.contentVersion;
    else body.contentVersion=recipe.contentVersion;
    delete body.version;
    delete body.coverThumbnail;
    delete body.experimental;
    if(recipe.advance_prep===true&&!Object.hasOwn(merged,"advance_prep_note")) body.advance_prep_note=null;
    const generation=sessionGeneration;
    const saved=await writeRecipe(path,creating?"POST":"PUT",body,options);
    assertSession(generation);
    const updated=updateSharedRecipe(saved);
    const local=deviceRecipes();
    if(local.some(item=>item.id===updated.id)) {
      try { saveDeviceRecipes(local.filter(item=>item.id!==updated.id)); }
      catch(cause) { throw Object.assign(new Error("The recipe was saved, but its device-only copy could not be removed."),{recipeSaved:true,savedRecipe:updated,reason:"recipeCacheWriteFailed",cause}); }
    }
    return updated;
  }
  async function setRecipeExperimental(id,experimental,contentVersion) {
    if(!canManageCookbook()) throw cookbookOwnerError("Only a cookbook administrator can change recipe approval status.");
    const recipe=sharedRecipe(id);
    if(!recipe) throw recipeNotFoundError();
    const generation=sessionGeneration;
    const body={id,title:recipe.title,contentVersion,experimental};
    const saved=await writeRecipe(recipePath(id),"PUT",body,{});
    assertSession(generation);
    return updateSharedRecipe(saved);
  }
  async function setRecipeGhosted(id,ghosted,contentVersion) {
    if(!canManageCookbook()) throw cookbookOwnerError("Only a cookbook administrator can change recipe visibility.");
    if(!sharedRecipe(id)) throw recipeNotFoundError();
    const generation=sessionGeneration;
    const saved=await CookbookConnection.setRecipeGhosted(session,{id,contentVersion},ghosted);
    assertSession(generation);
    if(saved?.id!==id||saved.ghosted!==ghosted||!saved.contentVersion) {
      throw new Error("The cookbook did not confirm the recipe visibility change.");
    }
    return updateSharedRecipe(saved);
  }
  async function remove(id,{contentVersion}={}) {
    const existing=existingRecipe(id);
    if(!existing) throw recipeNotFoundError();
    if(!canDeleteRecipe(existing)) throw recipePermissionError("delete");
    if(!neonMode()) {
      const state=localRecipeState();
      state.ids.delete(id);
      saveBrowserRecipes(getCache().filter(recipe=>recipe.id!==id),state);
      return;
    }
    if(!sharedRecipe(id)) {
      saveDeviceRecipes(deviceRecipes().filter(recipe=>recipe.id!==id));
      return;
    }
    contentVersion??=existing.contentVersion;
    const pending=pendingRemovals.get(id);
    const saveId=pending&&pending.contentVersion===contentVersion?pending.saveId:crypto.randomUUID();
    pendingRemovals.set(id,{saveId,contentVersion});
    const result=await request(recipePath(id),{method:"DELETE",body:{contentVersion},saveId});
    if(typeof result?.publishedChanged!=="boolean") {
      throw Object.assign(new Error("The cookbook returned an invalid removal result."),{reason:"recipeRemovalUnconfirmed"});
    }
    pendingRemovals.delete(id);
    if(result.publishedChanged) CookbookConnection.forgetPublicRecipe(id);
    catalogMutation++;
    ghostRecipes.delete(id);
    sharedRecipes=sharedRecipes.filter(recipe=>recipe.id!==id);
    if(result.recipe) return updateSharedRecipe(result.recipe);
  }

  return {
    list,save,rate,setRecipeExperimental,setRecipeGhosted,remove,init,disconnect,getCache,
    cacheDirectRecipe,getGhostRecipe,getGhostRecipes,
    isDeviceOnlyRecipe,canUploadDeviceOnlyRecipe,uploadDeviceOnlyRecipe,
    canModifyRecipe,canDeleteRecipe,canCreateRecipe,canRateRecipe,canManageCookbook
  };
})();
