const RecipeService = (() => {
  const CACHE_KEY = "lecoookboook.recipes.v1";
  const LOCAL_RECIPES_KEY = "lecoookboook.local-recipes.v1";
  const MANAGED_LOCAL_KEY = "lecoookboook.managed-local-recipes.v1";
  const SETTINGS_FILE = "cookbook-settings.json";
  const VOTE_FILE = "Cookbook vote";
  const FOLDER_TYPE = "application/vnd.google-apps.folder";
  const DRIVE_REQUEST_TIMEOUT = 60000;
  const photoExtensions = {
    "image/webp":"webp", "image/jpeg":"jpg", "image/png":"png", "image/gif":"gif", "image/avif":"avif"
  };
  let token = null;
  let rootFolderId = null;
  let currentAuthor = null;
  let currentVoter = null;
  let ownsCookbook = false;
  let settingsFileId = null, settingsBaseline = null;
  const imageURLs = new Map();
  const viewerVotes = new Map();
  // A Drive write can succeed even when updating this browser's storage fails.
  const confirmedDeviceUploads = new Set();
  const backgroundImageURLs = new Map(), backgroundLoads = new Map();
  let driveSession = 0;
  let recipeFolderAllocation = Promise.resolve();
  const reservedRecipeFolders = new Map();
  const recipePhotoUploads = new Map();
  let managedSession = null;
  let managedRecipes = [];
  let neonAppliedCatalog = null, neonAppliedOverlay = null, neonCatalogMutation = 0;
  let publicPhotoAssets = new Map();
  const scriptPhotos = new Map();
  const neonRemovals = new Map();

  function appsScriptMode() { return Boolean(window.LECOOOKBOOOK_CONFIG?.appsScriptUrl); }
  function neonMode() { return !appsScriptMode()&&Boolean(window.LECOOOKBOOOK_CONFIG?.neonBackendUrl); }
  function publicCatalogMode() { return appsScriptMode()||neonMode(); }
  function managedMode() { return publicCatalogMode()||Boolean(window.LECOOOKBOOOK_CONFIG?.googleAuthBackendUrl); }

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
  function readCache() {
    try {
      const cached=JSON.parse(localStorage.getItem(CACHE_KEY));
      return Array.isArray(cached)?cached:null;
    } catch { return null; }
  }
  function managedLocalRecipes() {
    try {
      const saved=JSON.parse(localStorage.getItem(MANAGED_LOCAL_KEY));
      if(Array.isArray(saved)) return saved;
    } catch { /* Known device-only recipes may still be in the legacy cache. */ }
    const local=localRecipeState();
    return (readCache()||[]).filter(recipe=>local.ids.has(recipe.id));
  }
  function isVote(rating) { return Number.isInteger(rating)&&rating>=1&&rating<=5; }
  function legacyRating(recipe) {
    const raw=recipe?.rating;
    const rating=typeof raw==="string"?Number(raw):raw;
    return isVote(rating)?rating:undefined;
  }
  function recipeContent(recipe) {
    const {rating,ratingCount,myRating,ratings,...content}=recipe;
    return content;
  }
  function publicRecipe({ratings,...recipe}) { return recipe; }
  function withDeviceRating(recipe,existing,vote=existing?.myRating) {
    const content=recipeContent(recipe);
    if(isVote(vote)) return {...content,rating:vote,ratingCount:1,myRating:vote};
    const previous=legacyRating(existing);
    if(previous!==undefined&&!existing.ratingCount) content.rating=previous;
    return content;
  }
  function getCache() {
    if(managedMode()) {
      const local=managedLocalRecipes();
      const sharedIds=new Set(managedRecipes.map(recipe=>recipe.id));
      const recipes=[...local.filter(recipe=>!sharedIds.has(recipe.id)),...managedRecipes];
      const settings=CookbookSettings.get();
      return recipes.map(recipe=>CookbookSettings.normalizeRecipe(publicRecipe(recipe),settings));
    }
    const {ids}=localRecipeState();
    return (readCache()||seed).map(recipe=>{
      const {myRating,...visible}=publicRecipe(recipe);
      const vote=ids.has(recipe.id)?myRating:viewerVotes.get(recipe.id);
      return CookbookSettings.normalizeRecipe(isVote(vote)?{...visible,myRating:vote}:visible);
    });
  }
  function setCache(recipes,state=localRecipeState()) {
    const cache=recipes.map(recipe=>{
      const {myRating,...visible}=publicRecipe(recipe);
      return state.ids.has(recipe.id)&&isVote(myRating)?{...visible,myRating}:visible;
    });
    localStorage.setItem(CACHE_KEY,JSON.stringify(cache));
  }
  function localRecipeState() {
    try {
      const state=JSON.parse(localStorage.getItem(LOCAL_RECIPES_KEY));
      return {ids:new Set(state?.ids||[]),reconciled:state?.reconciled===true};
    } catch { return {ids:new Set(),reconciled:false}; }
  }
  function saveLocalRecipeState(state) {
    localStorage.setItem(LOCAL_RECIPES_KEY,JSON.stringify({ids:[...state.ids],reconciled:state.reconciled}));
  }
  async function list() {
    if(managedMode()) return listManaged();
    if(!token) return getCache();
    const session=driveSession;
    const shared=await listFromDrive();
    assertDriveSession(session);
    const state=localRecipeState();
    if(!state.reconciled) {
      const sharedIds=new Set(shared.map(recipe=>recipe.id));
      const defaultSeeds=new Set(seed.map(recipe=>JSON.stringify(CookbookSettings.normalizeRecipe(recipe))));
      for(const recipe of readCache()||[]) {
        if(!sharedIds.has(recipe.id)&&!defaultSeeds.has(JSON.stringify(CookbookSettings.normalizeRecipe(recipeContent(recipe))))) state.ids.add(recipe.id);
      }
      state.reconciled=true;
    }
    const local=(readCache()||[]).filter(recipe=>state.ids.has(recipe.id)).map(recipe=>CookbookSettings.normalizeRecipe(publicRecipe(recipe)));
    const recipes=[...local,...shared.filter(recipe=>!state.ids.has(recipe.id))];
    viewerVotes.clear();
    for(const recipe of shared) if(isVote(recipe.myRating)) viewerVotes.set(recipe.id,recipe.myRating);
    setCache(recipes,state);
    saveLocalRecipeState(state);
    return recipes;
  }
  function mergeRecipe(existing,recipe,changes=recipe) {
    const merged={...existing,...recipe};
    // Keep an explicit note deletion intact through both cache and Drive merges.
    if(Object.hasOwn(changes,"advance_prep") && typeof changes.advance_prep==="boolean") {
      const note=changes.advance_prep===true && typeof changes.advance_prep_note==="string" ? changes.advance_prep_note.trim() : "";
      if(note) merged.advance_prep_note=note;
      else delete merged.advance_prep_note;
      if(!changes.advance_prep) delete merged.cook_time_excludes_advance_wait;
    }
    return merged;
  }
  function changesHumanMarker(requested,existing) {
    return typeof requested==="boolean"&&requested!==(existing?.human===true);
  }
  function preserveHumanMarker(recipe,existing) {
    if(existing&&Object.hasOwn(existing,"human")) recipe.human=existing.human;
    else delete recipe.human;
  }
  function deviceOnlyRecipe(id) {
    let recipe;
    if(managedMode()) {
      if(!managedRecipes.some(item=>item.id===id)) recipe=managedLocalRecipes().find(item=>item.id===id);
    } else if(!confirmedDeviceUploads.has(id)&&localRecipeState().ids.has(id)) {
      recipe=readCache()?.find(item=>item.id===id);
    }
    return recipe?.pending===true?undefined:recipe;
  }
  function isDeviceOnlyRecipe(id) { return Boolean(deviceOnlyRecipe(id)); }
  function canUploadDeviceCopy(recipe) {
    if(managedMode()) {
      return canCreateRecipe()&&(managedSession.expiresAt===undefined||managedSession.expiresAt>Date.now());
    }
    return Boolean(token&&rootFolderId&&currentAuthor&&(!recipe.author||recipe.author===currentAuthor));
  }
  function canUploadDeviceOnlyRecipe(id) {
    const recipe=deviceOnlyRecipe(id);
    return Boolean(recipe&&canUploadDeviceCopy(recipe));
  }
  async function uploadDeviceOnlyRecipe(id,options) {
    const recipe=deviceOnlyRecipe(id);
    if(!recipe) throw Object.assign(new Error("This recipe is no longer saved only on this device. Check the shared cookbook."),{status:409,reason:"recipeNotDeviceOnly"});
    if(!canUploadDeviceCopy(recipe)) {
      const message=managedMode()?"Sign in with contributor access to upload this recipe.":"Connect the recipe author's Google Drive account to upload this recipe.";
      throw Object.assign(new Error(message),{status:403,reason:"recipeUploadPermissionRequired"});
    }
    return managedMode()?saveManaged(recipe,options):saveDirect(recipe,{deviceUpload:true});
  }
  async function save(recipe,options) {
    return managedMode()?saveManaged(recipe,options):saveDirect(recipe);
  }
  async function saveDirect(recipe,{deviceUpload=false}={}) {
    const shared=Boolean(token);
    const existing=getCache().find(item=>item.id===recipe.id);
    const requestedHuman=Object.hasOwn(recipe,"human")?recipe.human:undefined;
    if(requestedHuman!==undefined&&typeof requestedHuman!=="boolean") throw new TypeError("The Human marker must be a boolean when provided.");
    if(!shared&&changesHumanMarker(requestedHuman,existing)) throw humanMarkerPermissionError();
    const merged=mergeRecipe(existing,recipe);
    if(!shared) preserveHumanMarker(merged,existing);
    const normalized=CookbookSettings.normalizeRecipe(shared?recipeContent(merged):withDeviceRating(merged,existing));
    const saved=shared ? await saveToDrive(normalized,recipe,requestedHuman,{deviceUpload}) : normalized;
    const recipes=getCache();
    const index=recipes.findIndex(r=>r.id===saved.id);
    if(index>=0) recipes[index]=saved; else recipes.unshift(saved);
    try {
      const state=localRecipeState();
      if(shared) {
        state.ids.delete(saved.id);
        if(isVote(saved.myRating)) viewerVotes.set(saved.id,saved.myRating);
        else viewerVotes.delete(saved.id);
      } else state.ids.add(saved.id);
      setCache(recipes,state);
      saveLocalRecipeState(state);
      if(!shared) confirmedDeviceUploads.delete(saved.id);
    } catch(cause) {
      if(!shared) throw cause;
      if(deviceUpload) confirmedDeviceUploads.add(saved.id);
      const error=new Error("The recipe was saved to Google Drive, but its browser copy could not be updated. Check browser storage and reload the cookbook.");
      error.recipeSaved=true;
      error.reason="recipeCacheWriteFailed";
      error.savedRecipe=saved;
      error.cause=cause;
      throw error;
    }
    return saved;
  }
  function recipeNotFoundError() {
    const error=new Error("Could not find this recipe. Reload the cookbook and try again.");
    error.reason="recipeNotFound";
    error.status=404;
    return error;
  }
  function readDriveRecipe(fileId) {
    return driveJson(`files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,{cache:"no-store"});
  }
  async function rate(id,rating) {
    if(typeof id!=="string"||!id.trim()) throw new TypeError("Choose a recipe to rate.");
    if(!isVote(rating)) throw new RangeError("Choose a whole number from 1 to 5 stars.");
    if(managedMode()) {
      const existing=getCache().find(recipe=>recipe.id===id);
      if(!existing) throw recipeNotFoundError();
      if(!canRateRecipe(existing)) throw recipePermissionError("rate");
      if(managedRecipes.some(recipe=>recipe.id===id)) {
        return updateManagedRecipe(await managedRequest(`${managedRecipePath(id)}/rating`,{method:"PATCH",body:{rating}}));
      }
      return saveManaged(existing,{deviceVote:rating});
    }
    const session=driveSession,sessionToken=token,sessionRoot=rootFolderId;
    const shared=Boolean(sessionToken)&&!localRecipeState().ids.has(id);
    const assertSession=savedRecipe=>{
      if(session===driveSession&&sessionToken===token&&sessionRoot===rootFolderId) return;
      const error=new Error("The Google Drive connection changed before the rating finished. Reload the cookbook to check the saved rating.");
      error.reason="driveSessionChanged";
      if(savedRecipe) { error.recipeSaved=true;error.savedRecipe=savedRecipe; }
      throw error;
    };
    let updated;
    if(shared) {
      const voter=currentVoter;
      if(!voter) throw driveVoterError();
      const location=(await recipeLocations()).find(location=>location.file.recipe.id===id);
      assertSession();
      if(!location) throw recipeNotFoundError();
      const {file,folder,votes}=location;
      const latest=await readDriveRecipe(file.id);
      assertSession();
      if(latest?.id!==id||typeof latest.title!=="string") throw recipeNotFoundError();
      const prior=votes.get(voter);
      const nextVotes=new Map(votes).set(voter,{rating});
      updated=driveRecipeView(latest,nextVotes);
      if(prior?.rating!==rating) {
        const mimeType="application/octet-stream";
        const properties={cookbookVoteFor:file.id,cookbookVoter:voter,cookbookVote:String(rating)};
        await uploadDriveFile({name:VOTE_FILE,mimeType,properties,parents:prior?undefined:[folder.id]},new Blob([],{type:mimeType}),prior?.file.id);
        assertSession(updated);
        const files=await recipeFolderFiles(folder.id).catch(()=>null);
        assertSession(updated);
        if(files) {
          const savedVotes=recipeVotes(file.id,files);
          if(!savedVotes.has(voter)) savedVotes.set(voter,{rating});
          updated=driveRecipeView(latest,savedVotes);
        }
      }
      viewerVotes.set(id,updated.myRating);
    } else {
      const existing=getCache().find(recipe=>recipe.id===id);
      if(!existing) throw recipeNotFoundError();
      if(!canRateRecipe(existing)) throw driveVoterError();
      updated=withDeviceRating(existing,existing,rating);
    }
    const recipes=[...getCache()];
    const index=recipes.findIndex(recipe=>recipe.id===id);
    if(index>=0) recipes[index]=updated; else recipes.unshift(updated);
    try {
      const state=localRecipeState();
      if(shared) state.ids.delete(id); else state.ids.add(id);
      setCache(recipes,state);
      saveLocalRecipeState(state);
    } catch(cause) {
      if(!shared) throw cause;
      const error=new Error("The rating was saved to Google Drive, but its browser copy could not be updated. Check browser storage and reload the cookbook.");
      error.recipeSaved=true;
      error.reason="recipeCacheWriteFailed";
      error.savedRecipe=updated;
      error.cause=cause;
      throw error;
    }
    return updated;
  }
  async function removeScriptRecipe(existing,pendingRevision) {
    const {id}=existing;
    const revision=pendingRevision===undefined?(existing.pending?existing.pendingRevision:null):pendingRevision;
    if(revision!==null&&(typeof revision!=="string"||!revision)) {
      throw new Error("Reload the cookbook and open the current draft before withdrawing it.");
    }
    const session=driveSession;
    let result;
    try { result=await managedRequest(managedRecipePath(id),{method:"DELETE",body:{pendingRevision:revision}}); }
    catch(error) {
      if(session!==driveSession||revision!==null||!["catalogRefreshFailed","recipeNotFound"].includes(error.reason)) throw error;
      // Drive has no live recipe to remove. Check whether visitors still see a copy.
      const absent=await CookbookConnection.confirmPublicRemoval(id).catch(()=>false);
      assertDriveSession(session);
      if(!absent) throw error;
      result={publishedChanged:true,recipe:null};
    }
    if(typeof result?.publishedChanged!=="boolean") {
      throw Object.assign(new Error("The cookbook returned an invalid removal result."),{reason:"recipeRemovalUnconfirmed"});
    }
    if(result.publishedChanged) CookbookConnection.forgetPublicRecipe(id);
    return result;
  }
  async function removeNeonRecipe(recipe,{pendingRevision,contentVersion=recipe.contentVersion}) {
    const {id}=recipe;
    const pending=neonRemovals.get(id);
    const saveId=pending&&pending.contentVersion===contentVersion&&pending.pendingRevision===pendingRevision
      ? pending.saveId : crypto.randomUUID();
    neonRemovals.set(id,{saveId,contentVersion,pendingRevision});
    const result=await managedRequest(managedRecipePath(id),{
      method:"DELETE",body:{contentVersion,pendingRevision},saveId
    });
    if(typeof result?.publishedChanged!=="boolean") {
      throw Object.assign(new Error("The cookbook returned an invalid removal result."),{reason:"recipeRemovalUnconfirmed"});
    }
    neonRemovals.delete(id);
    if(result.publishedChanged) CookbookConnection.forgetPublicRecipe(id);
    return result;
  }
  async function remove(id,{pendingRevision,contentVersion}={}) {
    if(managedMode()) {
      const existing=getCache().find(recipe=>recipe.id===id);
      if(!existing) throw recipeNotFoundError();
      if(!canModifyRecipe(existing)) throw recipePermissionError("delete");
      let restored;
      const shared=managedRecipes.some(recipe=>recipe.id===id);
      if(shared) {
        let result;
        if(appsScriptMode()) result=await removeScriptRecipe(existing,pendingRevision);
        else if(neonMode()) result=await removeNeonRecipe(existing,{pendingRevision,contentVersion});
        else result=await managedRequest(managedRecipePath(id),{method:"DELETE"});
        if(neonMode()) neonCatalogMutation++;
        managedRecipes=managedRecipes.filter(recipe=>recipe.id!==id);
        if(publicCatalogMode()&&result?.recipe) restored=updateManagedRecipe(result.recipe);
      }
      const local=managedLocalRecipes();
      if(local.some(recipe=>recipe.id===id)&&(!neonMode()||!shared)) {
        localStorage.setItem(MANAGED_LOCAL_KEY,JSON.stringify(local.filter(recipe=>recipe.id!==id)));
      }
      releaseRecipeImages(id);
      pruneScriptPhotos(id);
      if(restored) await loadManagedRecipeImages([restored]);
      return restored;
    }
    if(token) await deleteFromDrive(id);
    viewerVotes.delete(id);
    releaseRecipeImages(id);
    setCache(getCache().filter(r=>r.id!==id));
    const state=localRecipeState();
    state.ids.delete(id);
    saveLocalRecipeState(state);
    confirmedDeviceUploads.delete(id);
  }

  async function initDrive(accessToken) {
    disconnectDrive();
    const folderId=window.LECOOOKBOOOK_CONFIG?.googleDriveFolderId;
    if(!folderId) throw new Error("The shared Google Drive folder is not configured.");
    token=accessToken;
    const session=driveSession;
    try {
      const fields=encodeURIComponent("id,mimeType,ownedByMe,capabilities(canAddChildren)");
      const folder=await driveJson(`files/${encodeURIComponent(folderId)}?fields=${fields}&supportsAllDrives=true`);
      assertDriveSession(session);
      if(folder?.mimeType!==FOLDER_TYPE) throw new Error("The configured Google Drive destination is not a folder.");
      if(!folder.capabilities?.canAddChildren) throw new Error("Your Google account needs edit access to the shared recipe folder.");
      rootFolderId=folderId;
      await loadDriveAuthor();
      await loadCookbookSettings();
      const recipes=await list();
      assertDriveSession(session);
      ownsCookbook=folder.ownedByMe===true;
      return recipes;
    } catch(error) {
      if(session===driveSession) disconnectDrive();
      throw error;
    }
  }
  function disconnectDrive() {
    driveSession++;
    recipeFolderAllocation=Promise.resolve();
    reservedRecipeFolders.clear();
    recipePhotoUploads.clear();
    token=null;
    rootFolderId=null;
    currentAuthor=null;
    currentVoter=null;
    viewerVotes.clear();
    ownsCookbook=false;
    settingsFileId=null;
    settingsBaseline=null;
    managedSession=null;
    managedRecipes=[];
    neonAppliedCatalog=null;
    neonAppliedOverlay=null;
    publicPhotoAssets.clear();
    for(const entry of scriptPhotos.values()) if(entry.source) URL.revokeObjectURL(entry.source);
    scriptPhotos.clear();
    neonRemovals.clear();
    for (const id of imageURLs.keys()) releaseRecipeImages(id);
    releaseBackgroundImage();
  }
  function scriptPhotoRequest(recipeId,path) {
    if(!appsScriptMode()||!managedImageName(path)) return null;
    const recipe=managedRecipes.find(item=>item.id===recipeId);
    if(!recipe?.image_paths?.includes(path)) return null;
    const id=JSON.stringify([recipeId,path]);
    const asset=recipe.pending?null:publicPhotoAssets.get(id);
    return asset||managedSession ? {id,asset,version:asset?.key||recipe} : null;
  }
  function canLoadRecipeImage(recipeId,path) { return Boolean(scriptPhotoRequest(recipeId,path)); }
  function loadRecipeImage(recipeId,path) {
    const request=scriptPhotoRequest(recipeId,path);
    if(!request) return Promise.resolve("");
    const {id,asset,version}=request;
    const cached=scriptPhotos.get(id);
    if(cached?.version===version) return cached.pending;
    if(cached?.source) URL.revokeObjectURL(cached.source);
    const entry={version,source:"",pending:null};
    const image=asset?CookbookConnection.loadPublicPhoto(asset):managedRequest(managedImagePath(recipeId,path),{binary:true});
    entry.pending=image.then(blob=>{
      if(scriptPhotos.get(id)!==entry||scriptPhotoRequest(recipeId,path)?.version!==version||
        !blob.size||!blob.type.startsWith("image/")||blob.type==="image/svg+xml") return "";
      entry.source=URL.createObjectURL(blob);
      return entry.source;
    }).catch(()=> "").finally(()=>{
      if(!entry.source&&scriptPhotos.get(id)===entry) scriptPhotos.delete(id);
    });
    scriptPhotos.set(id,entry);
    return entry.pending;
  }
  function imageSource(recipeId, path) {
    if(neonMode()) return "";
    if(appsScriptMode()) {
      const request=scriptPhotoRequest(recipeId,path);
      const entry=request&&scriptPhotos.get(request.id);
      return entry?.version===request?.version ? entry?.source||"" : "";
    }
    const source=imageURLs.get(recipeId)?.get(path);
    if(source) return source;
    if(!managedSession&&managedImageName(path)&&managedRecipes.some(item=>item.id===recipeId&&item.image_paths?.includes(path))) {
      return CookbookConnection.endpoint(managedImagePath(recipeId,path));
    }
    return "";
  }
  function setPublicPhotoAssets(assets) {
    publicPhotoAssets=new Map(assets.filter(asset=>typeof asset?.recipeId==="string"&&managedImageName(asset.name)&&
      /^[A-Za-z0-9_-]{43}$/.test(asset.key||"")).map(asset=>[JSON.stringify([asset.recipeId,asset.name]),asset]));
  }
  function pruneScriptPhotos(recipeId) {
    for(const [id,entry] of scriptPhotos) {
      const [idForPhoto,path]=JSON.parse(id);
      if(recipeId!==undefined&&recipeId!==idForPhoto) continue;
      if(scriptPhotoRequest(idForPhoto,path)?.version===entry.version) continue;
      if(entry.source) URL.revokeObjectURL(entry.source);
      scriptPhotos.delete(id);
    }
  }
  function releaseRecipeImages(recipeId) {
    for (const url of imageURLs.get(recipeId)?.values() || []) URL.revokeObjectURL(url);
    imageURLs.delete(recipeId);
  }
  function releaseBackgroundImage() {
    for(const url of backgroundImageURLs.values()) URL.revokeObjectURL(url);
    backgroundImageURLs.clear();
    backgroundLoads.clear();
  }
  function backgroundFilename(file) {
    const name=file===undefined?(window.LECOOOKBOOOK_CONFIG?.appBackgroundFile||"default.png"):file;
    return typeof name==="string"&&name.trim()&&!/[\\/\u0000-\u001f]/.test(name)?name:"";
  }
  function appBackgroundImageSource(file) {
    return backgroundImageURLs.get(backgroundFilename(file))||"";
  }
  function queryValue(value) {
    return String(value).replace(/\\/g,"\\\\").replace(/'/g,"\\'");
  }
  function getCookbookSettings() { return CookbookSettings.get(); }
  async function loadCookbookSettings() {
    settingsFileId=await findDriveFileId(SETTINGS_FILE,rootFolderId);
    let settings;
    if(settingsFileId) settings=CookbookSettings.normalize(await driveJson(`files/${encodeURIComponent(settingsFileId)}?alt=media&supportsAllDrives=true`),{strict:true});
    else {
      // A new shared collection starts from defaults, never from an unrelated
      // browser's cached or unfinished settings edits.
      settings=CookbookSettings.normalize({});
      const saved=await uploadDriveFile({name:SETTINGS_FILE,mimeType:"application/json",parents:[rootFolderId]},new Blob([JSON.stringify(settings,null,2)],{type:"application/json"}));
      settingsFileId=saved.id;
    }
    CookbookSettings.set(settings);
    settingsBaseline=JSON.parse(JSON.stringify(settings));
    return getCookbookSettings();
  }
  function settingsConflict() {
    const error=new Error("The shared cookbook settings changed in Google Drive. Reconnect Drive and review the latest settings before saving again.");
    error.reason="cookbookSettingsConflict";
    error.status=409;
    return error;
  }
  async function readSharedCookbookSettings() {
    if(!settingsFileId||!settingsBaseline) await loadCookbookSettings();
    return CookbookSettings.normalize(await driveJson(`files/${encodeURIComponent(settingsFileId)}?alt=media&supportsAllDrives=true`),{strict:true});
  }
  async function publishCookbookSettings(settings) {
    const session=driveSession;
    await uploadDriveFile({name:SETTINGS_FILE,mimeType:"application/json"},new Blob([JSON.stringify(settings,null,2)],{type:"application/json"}),settingsFileId);
    assertDriveSession(session);
    CookbookSettings.set(settings);
    settingsBaseline=JSON.parse(JSON.stringify(settings));
    return getCookbookSettings();
  }
  async function saveCookbookSettings(draft) {
    if(managedMode()) {
      if(!canManageCookbook()) throw cookbookOwnerError("Only a cookbook administrator can change shared settings.");
      const settings=await managedRequest("/api/settings",{method:"PUT",body:{draft:CookbookSettings.normalize(draft,{strict:true}),baseline:settingsBaseline}});
      if(neonMode()) {
        neonCatalogMutation++;
        CookbookConnection.invalidateNeonCatalog();
      }
      applyManagedSettings(CookbookSettings.normalize(settings,{strict:true}));
      return getCookbookSettings();
    }
    const session=driveSession;
    if(!await verifyCookbookOwnership()) {
      throw cookbookOwnerError("Only the owner of the configured Google Drive folder can change shared cookbook settings.");
    }
    const proposed=CookbookSettings.normalize(draft,{strict:true});
    const remote=await readSharedCookbookSettings();
    assertDriveSession(session);
    const same=(first,second)=>JSON.stringify(first)===JSON.stringify(second);
    const merged={...remote,meatTypeColors:{...remote.meatTypeColors}};
    if(!same(proposed.categories,settingsBaseline.categories)) {
      if(!same(remote.categories,settingsBaseline.categories)&&!same(remote.categories,proposed.categories)) throw settingsConflict();
      merged.categories=proposed.categories;
    }
    for(const [name,after] of Object.entries(proposed.meatTypeColors)) {
      const before=settingsBaseline.meatTypeColors[name];
      if(before===after) continue;
      if(remote.meatTypeColors[name]!==before&&remote.meatTypeColors[name]!==after) throw settingsConflict();
      merged.meatTypeColors[name]=after;
    }
    return await publishCookbookSettings(CookbookSettings.normalize(merged,{strict:true}));
  }
  function recipeStorageName(recipe={}) {
    const source=recipe.title || recipe.id || "recipe";
    const slug=String(source).trim().toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
    return slug || "recipe";
  }
  function recipeStorageFileName(recipe={}) {
    return `${recipeStorageName(recipe)}.json`;
  }
  async function listFiles(q,fields,{cache}={}) {
    const files=[];
    let pageToken;
    do {
      const params=new URLSearchParams({
        q,fields:`nextPageToken,files(${fields})`,supportsAllDrives:"true",includeItemsFromAllDrives:"true"
      });
      if(pageToken) params.set("pageToken",pageToken);
      const response=await driveJson(`files?${params}`,{cache});
      files.push(...(response.files||[]));
      pageToken=response.nextPageToken;
    } while(pageToken);
    return files;
  }
  function listFolders(parentId,name) {
    const nameFilter=name===undefined ? "" : ` and name='${queryValue(name)}'`;
    return listFiles(`mimeType='${FOLDER_TYPE}' and '${queryValue(parentId)}' in parents and trashed=false${nameFilter}`,"id,name,appProperties",{cache:"no-store"});
  }
  async function findOrCreateFolder(name,parentId) {
    const session=driveSession;
    const [existing]=await listFolders(parentId,name);
    assertDriveSession(session);
    if(existing) return existing.id;
    const created=await driveJson("files?supportsAllDrives=true&fields=id",{
      method:"POST",body:{name,mimeType:FOLDER_TYPE,parents:[parentId]}
    });
    return created.id;
  }
  async function createFolder(name,parentId,appProperties) {
    return (await driveJson("files?supportsAllDrives=true&fields=id",{
      method:"POST",body:{name,mimeType:FOLDER_TYPE,parents:[parentId],...(appProperties?{appProperties}:{})}
    })).id;
  }
  async function categoryFolder(recipe,recipesFolderId,locations) {
    const session=driveSession;
    const category=CookbookSettings.categoryName(recipe.category);
    const name=recipeStorageName({title:category});
    const digest=await crypto.subtle.digest("SHA-256",await new Blob([category]).arrayBuffer());
    const suffix=Array.from(new Uint8Array(digest).slice(0,8),byte=>byte.toString(16).padStart(2,"0")).join("");
    let collision=false;
    for(const candidate of [name,`${name}-${suffix}`]) {
      for(const folder of await listFolders(recipesFolderId,candidate)) {
        // An old recipe called Dinner is a recipe folder, not a category.
        if((await recipeFilesInFolder(folder.id)).length) continue;
        const marker=folder.appProperties?.cookbookCategory;
        const nested=locations.filter(location=>location.ancestorIds.includes(folder.id));
        if((marker&&marker!==category)||(!marker&&nested.some(location=>CookbookSettings.categoryName(location.file.recipe.category)!==category))) {
          collision=true;
          continue;
        }
        assertDriveSession(session);
        if(!marker) await driveJson(`files/${encodeURIComponent(folder.id)}?supportsAllDrives=true`,{method:"PATCH",body:{appProperties:{...folder.appProperties,cookbookCategory:category}}});
        return folder.id;
      }
    }
    assertDriveSession(session);
    return createFolder(collision?`${name}-${suffix}`:name,recipesFolderId,{cookbookCategory:category});
  }
  function allocateRecipeFolders(recipe,existing,locations,session) {
    // Folder discovery and creation share the Drive hierarchy. Uploads can run independently.
    const allocation=recipeFolderAllocation.then(async()=>{
      assertDriveSession(session);
      const recipesFolderId=await findOrCreateFolder("recipes",rootFolderId);
      assertDriveSession(session);
      const categoryFolderId=await categoryFolder(recipe,recipesFolderId,locations);
      assertDriveSession(session);
      if(existing) return {categoryFolderId,folderId:existing.folder.id};

      const name=recipeStorageName(recipe);
      let folderId;
      for(const folder of await listFolders(categoryFolderId,name)) {
        const reservedFor=reservedRecipeFolders.get(folder.id);
        if(reservedFor!==undefined&&reservedFor!==recipe.id) continue;
        const files=await recipeFolderFiles(folder.id);
        if(files.some(file=>file.mimeType===FOLDER_TYPE)) continue;
        if(!(await recipeFilesInFolder(folder.id,files)).length) { folderId=folder.id; break; }
      }
      assertDriveSession(session);
      folderId=folderId||await createFolder(name,categoryFolderId);
      assertDriveSession(session);
      // A failed or timed-out upload leaves the folder available to retry this recipe.
      reservedRecipeFolders.set(folderId,recipe.id);
      return {categoryFolderId,folderId};
    });
    recipeFolderAllocation=allocation.catch(()=>{});
    return allocation;
  }
  async function findDriveFileId(name, folderId) {
    const [file]=await listFiles(`name='${queryValue(name)}' and '${queryValue(folderId)}' in parents and trashed=false`,"id",{cache:"no-store"});
    return file?.id;
  }
  function ensureDriveRecipePhoto(name,blob,folderId,session) {
    assertDriveSession(session);
    // Legacy folders can contain photos for more than one recipe.
    const key=JSON.stringify([folderId,name]);
    const pending=recipePhotoUploads.get(key);
    if(pending) return pending;
    const upload=(async()=>{
      const fileId=await findDriveFileId(name,folderId);
      assertDriveSession(session);
      if(!fileId) await uploadDriveFile({name,mimeType:blob.type||"image/webp",parents:[folderId]},blob);
    })().finally(()=>{
      if(recipePhotoUploads.get(key)===upload) recipePhotoUploads.delete(key);
    });
    recipePhotoUploads.set(key,upload);
    return upload;
  }
  async function recipeFilesInFolder(folderId,files) {
    files=files||await listFiles(`'${queryValue(folderId)}' in parents and trashed=false`,"id,name,mimeType");
    const jsonFiles=files.filter(file=>
      file.mimeType==="application/json" || /\.json$/i.test(file.name||"")
    );
    const prioritized=jsonFiles.sort((a,b)=>{
      if(a.name==="recipe.json") return -1;
      if(b.name==="recipe.json") return 1;
      return String(a.name||"").localeCompare(String(b.name||""));
    });
    const recipes=[];
    for(const file of prioritized) {
      const recipe=await readDriveRecipe(file.id);
      if(typeof recipe?.id==="string"&&typeof recipe?.title==="string") recipes.push({id:file.id,name:file.name,recipe});
    }
    return recipes;
  }
  function recipeVotes(fileId,files) {
    const votes=new Map();
    for(const file of files) {
      const {cookbookVoteFor,cookbookVoter,cookbookVote}=file.properties||{};
      const rating=Number(cookbookVote);
      if(cookbookVoteFor!==fileId||!cookbookVoter||!isVote(rating)) continue;
      const prior=votes.get(cookbookVoter)?.file;
      const time=Date.parse(file.modifiedTime)||0;
      const previousTime=Date.parse(prior?.modifiedTime)||0;
      if(!prior||time>previousTime||time===previousTime&&file.id>prior.id) {
        votes.set(cookbookVoter,{file,rating});
      }
    }
    return votes;
  }
  function driveRecipeView(recipe,votes) {
    const content=recipeContent(recipe);
    const stored=recipe.ratings;
    const ratings=stored&&typeof stored==="object"&&!Array.isArray(stored)?stored:{};
    const scores=new Map(Object.entries(ratings).filter(([,vote])=>isVote(vote)));
    for(const [voter,{rating}] of votes) scores.set(voter,rating);
    if(scores.size) {
      let total=0;
      for(const vote of scores.values()) total+=vote;
      content.rating=Math.round(total/scores.size*2)/2;
      content.ratingCount=scores.size;
      if(scores.has(currentVoter)) content.myRating=scores.get(currentVoter);
    } else {
      const previous=legacyRating(recipe);
      if(previous!==undefined) content.rating=previous;
    }
    return content;
  }
  function recipeFolderFiles(folderId) {
    return listFiles(`'${queryValue(folderId)}' in parents and trashed=false`,"id,name,mimeType,properties,modifiedTime",{cache:"no-store"});
  }
  async function recipeLocations() {
    const locations=[],visited=new Set();
    async function visit(folder,parentId,ancestors=[]) {
      if(visited.has(folder.id)) return;
      visited.add(folder.id);
      const files=await recipeFolderFiles(folder.id);
      const ancestorIds=[...ancestors,folder.id];
      for(const file of await recipeFilesInFolder(folder.id,files)) {
        locations.push({folder,parentId,file,ancestorIds,votes:recipeVotes(file.id,files)});
      }
      for(const child of files.filter(file=>file.mimeType===FOLDER_TYPE)) await visit(child,folder.id,ancestorIds);
    }
    for(const folder of await listFolders(rootFolderId)) {
      if(folder.name!=="backgrounds") await visit(folder,rootFolderId);
    }
    return locations;
  }
  async function driveRequest(url, options, readResponse) {
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),DRIVE_REQUEST_TIMEOUT);
    try {
      const response=await fetch(url,{...options,signal:controller.signal});
      return await readResponse(response);
    } catch(cause) {
      if(!controller.signal.aborted) throw cause;
      const error=new Error("Google Drive did not respond in time. Check your connection and whether the recipe was saved before trying again.");
      error.reason="driveRequestTimeout";
      error.cause=cause;
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
  async function uploadDriveFile(metadata, media, fileId) {
    const metadataPart=new Blob([JSON.stringify(metadata)],{type:"application/json; charset=UTF-8"});
    const boundary=`lecoookboook-${crypto.randomUUID()}`;
    const contentType=`multipart/related; boundary=${boundary}`;
    const body=new Blob([
      `--${boundary}\r\nContent-Type: ${metadataPart.type}\r\n\r\n`,metadataPart,
      `\r\n--${boundary}\r\nContent-Type: ${media.type||"application/octet-stream"}\r\n\r\n`,media,
      `\r\n--${boundary}--\r\n`
    ],{type:contentType});
    const path=fileId?`/${encodeURIComponent(fileId)}`:"";
    return driveRequest(`https://www.googleapis.com/upload/drive/v3/files${path}?uploadType=multipart&supportsAllDrives=true`,{
      method:fileId?"PATCH":"POST",
      headers:{Authorization:`Bearer ${token}`,"Content-Type":contentType},
      body
    },async response=>{
      if(!response.ok) {
        let reason;
        try { reason=(await response.json()).error?.errors?.[0]?.reason; } catch {}
        const error=new Error(`Could not save ${metadata.name} to Google Drive (${response.status}${reason?`: ${reason}`:""}).`);
        error.status=response.status;
        error.reason=reason;
        throw error;
      }
      return await response.json();
    });
  }
  async function driveJson(path,{method="GET",body,cache}={}) {
    return driveRequest(`https://www.googleapis.com/drive/v3/${path}`,{
      method,
      headers:{
        Authorization:`Bearer ${token}`,
        ...(body?{"Content-Type":"application/json"}:{})
      },
      ...(body?{body:JSON.stringify(body)}:{}),
      ...(cache?{cache}:{})
    },async response=>{
      let result;
      const text=await response.text();
      if(text) {
        try { result=JSON.parse(text); } catch { result=null; }
      }
      if(!response.ok) {
        const detail=result?.error;
        const reason=detail?.errors?.[0]?.reason;
        const error=new Error(detail?.message||`Google Drive request failed (${response.status}).`);
        error.status=response.status;
        error.reason=reason;
        error.result=result;
        throw error;
      }
      return result||{};
    });
  }
  async function loadDriveAuthor() {
    const session=driveSession;
    const response=await fetch("https://www.googleapis.com/oauth2/v3/userinfo",{
      headers:{Authorization:`Bearer ${token}`}
    });
    if(!response.ok) return;
    let identity;
    try { identity=await response.json(); } catch { return; }
    assertDriveSession(session);
    currentAuthor=identity.email||identity.id||identity.name||null;
    currentVoter=typeof identity.sub==="string"&&identity.sub ? identity.sub : null;
  }
  function assertDriveSession(session) {
    if(session===driveSession) return;
    const error=new Error("The Google Drive connection changed. Reconnect Drive and check the last change before retrying.");
    error.reason="driveSessionChanged";
    throw error;
  }
  function canManageCookbook() {
    if(managedMode()) return managedSession?.actor.role==="admin";
    return Boolean(token&&rootFolderId&&ownsCookbook);
  }
  async function verifyCookbookOwnership() {
    if(!canManageCookbook()) return false;
    const session=driveSession;
    const folder=await driveJson(`files/${encodeURIComponent(rootFolderId)}?fields=ownedByMe&supportsAllDrives=true`,{cache:"no-store"});
    assertDriveSession(session);
    ownsCookbook=folder.ownedByMe===true;
    return ownsCookbook;
  }
  function recipePermissionError(action) {
    const error=new Error(managedMode()
      ?`Only the recipe creator or a cookbook admin can ${action} this recipe.`
      :`Only the recipe author or cookbook owner can ${action} this recipe.`);
    error.status=403;
    error.reason="recipeOwnedByAnotherAuthor";
    return error;
  }
  function cookbookOwnerError(message) {
    const error=new Error(message);
    error.reason="cookbookOwnerRequired";
    error.status=403;
    return error;
  }
  function humanMarkerPermissionError() {
    return cookbookOwnerError("Only the owner of the configured Google Drive folder can change the Human marker.");
  }
  function isRecipeAuthor(recipe) {
    if(managedMode()) return managedSession?.actor.role==="writer"&&canModifyRecipe(recipe);
    if(!token) return true;
    if(!recipe?.author) return true;
    return Boolean(currentAuthor&&recipe.author===currentAuthor);
  }
  function canModifyRecipe(recipe) {
    if(managedMode()) {
      const shared=managedRecipes.find(item=>item.id===recipe?.id);
      if(shared) return canCreateRecipe()&&shared.canModify===true;
      return canCreateRecipe()||(!managedSession&&managedLocalRecipes().some(item=>item.id===recipe?.id));
    }
    return canManageCookbook()||isRecipeAuthor(recipe);
  }
  function canCreateRecipe() {
    return !managedMode()||["writer","admin"].includes(managedSession?.actor.role);
  }
  function canRateRecipe(recipe) {
    if(publicCatalogMode()&&managedRecipes.some(item=>item.id===recipe?.id)) return canCreateRecipe();
    if(managedMode()) return canModifyRecipe(recipe);
    const local=localRecipeState();
    return local.ids.has(recipe?.id)||Boolean(token?currentVoter:!local.reconciled);
  }
  function driveVoterError() {
    const error=new Error("Connect with a Google account to rate this shared recipe.");
    error.status=403;
    error.reason="driveVoterRequired";
    return error;
  }
  async function withRecipeAuthor(recipe,existing,verifiedOwner) {
    const author=existing?.author;
    const needsOwner=existing&&(!isRecipeAuthor(existing)||(recipe.author&&recipe.author!==currentAuthor&&recipe.author!==author));
    if(needsOwner&&!verifiedOwner&&!await verifyCookbookOwnership()) throw recipePermissionError("modify");
    if(!existing&&recipe.author&&recipe.author!==currentAuthor) throw recipePermissionError("modify");
    if(!currentAuthor&&!author) throw new Error("Could not verify the signed-in Google account.");
    return {...recipe,author:author||currentAuthor};
  }
  async function readSelectedDriveRecipe(fileId,id,session) {
    const latest=await readDriveRecipe(fileId);
    assertDriveSession(session);
    if(latest?.id!==id||typeof latest.title!=="string") throw recipeNotFoundError();
    return latest;
  }
  async function saveToDrive(recipe,changes,requestedHuman,{deviceUpload}) {
    const session=driveSession;
    const locations=await recipeLocations();
    assertDriveSession(session);
    const existing=locations.find(location=>location.file.recipe.id===recipe.id);
    if(deviceUpload&&existing) {
      throw Object.assign(new Error("A recipe with this ID already exists."),{status:409,reason:"recipeAlreadyExists"});
    }
    // Validate the actual shared document too, even when the browser cache has
    // stale author data or the caller omits its author field.
    const fileId=existing?.file.id;
    const remote=fileId&&typeof requestedHuman==="boolean"?await readSelectedDriveRecipe(fileId,recipe.id,session):existing?.file.recipe;
    const changeHuman=changesHumanMarker(requestedHuman,remote);
    if(changeHuman&&!await verifyCookbookOwnership()) throw humanMarkerPermissionError();
    const merged=mergeRecipe(remote,recipe,changes);
    if(!changeHuman) preserveHumanMarker(merged,remote);
    recipe=CookbookSettings.normalizeRecipe(await withRecipeAuthor(merged,remote,changeHuman));
    assertDriveSession(session);
    const {categoryFolderId,folderId}=await allocateRecipeFolders(recipe,existing,locations,session);
    assertDriveSession(session);
    const driveRecipe={...recipeContent(recipe),image_paths:[...(recipe.image_paths||[])]};
    const uploadedPhotos=deviceUpload?new Map():null;
    for(let i=0;i<(recipe.image_paths||[]).length;i++){
      const image=recipe.image_paths[i];
      if(!image?.startsWith("data:image/")) continue;
      const blob=await (await fetch(image)).blob();
      const digest=await crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
      const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
      const filename=`image-${hash}.${photoExtensions[blob.type]||"webp"}`;
      await ensureDriveRecipePhoto(filename,blob,folderId,session);
      uploadedPhotos?.set(filename,blob);
      driveRecipe.image_paths[i]=filename;
    }
    assertDriveSession(session);
    if(changeHuman) {
      if(!await verifyCookbookOwnership()) throw humanMarkerPermissionError();
    }
    if(fileId) {
      // Ratings and the Human marker can change while this save prepares photos.
      const latest=await readSelectedDriveRecipe(fileId,recipe.id,session);
      if(!changeHuman) preserveHumanMarker(driveRecipe,latest);
      if(Object.hasOwn(latest,"rating")) driveRecipe.rating=latest.rating;
      if(Object.hasOwn(latest,"ratings")) driveRecipe.ratings=latest.ratings;
    }
    const filename=recipeStorageFileName(recipe);
    const blob=new Blob([JSON.stringify(driveRecipe,null,2)],{type:"application/json"});
    assertDriveSession(session);
    await uploadDriveFile({name:filename,mimeType:"application/json",parents:fileId?undefined:[folderId]},blob,fileId);
    assertDriveSession(session);
    if(reservedRecipeFolders.get(folderId)===recipe.id) reservedRecipeFolders.delete(folderId);
    const saved=driveRecipeView(driveRecipe,existing?.votes||new Map());
    // The recipe and its photographs remain reachable at their old location
    // until the new JSON has been safely uploaded. Move the same folder last.
    const sharedLegacyFolder=existing&&locations.some(location=>location.file.recipe.id!==recipe.id&&location.ancestorIds.includes(existing.folder.id));
    if(existing&&!sharedLegacyFolder&&(existing.parentId!==categoryFolderId||existing.folder.name!==recipeStorageName(recipe))) {
      const params=new URLSearchParams({supportsAllDrives:"true"});
      if(existing.parentId!==categoryFolderId) {
        params.set("addParents",categoryFolderId);
        params.set("removeParents",existing.parentId);
      }
      try {
        await driveJson(`files/${encodeURIComponent(folderId)}?${params}`,{method:"PATCH",body:{name:recipeStorageName(recipe)}});
      } catch(error) {
        error.recipeSaved=true;
        error.savedRecipe=saved;
        error.message=`The recipe JSON was saved, but its folder could not be moved or renamed. It is still available at its previous location. Save again to finish organizing it. ${error.message}`;
        throw error;
      }
    }
    assertDriveSession(session);
    if(uploadedPhotos?.size) {
      releaseRecipeImages(recipe.id);
      const urls=new Map();
      for(const [name,blob] of uploadedPhotos) {
        try { urls.set(name,URL.createObjectURL(blob)); }
        catch { /* The saved photo can be loaded from Drive on refresh. */ }
      }
      imageURLs.set(recipe.id,urls);
    }
    return saved;
  }
  async function loadRecipeImages(recipe, folderId) {
    const names=(recipe.image_paths||[]).filter(path=>
      typeof path==="string" && /^[^/:\\]+\.(?:webp|png|jpe?g|gif|avif)$/i.test(path)
    );
    if(!names.length) return;
    const files=await listFiles(`'${queryValue(folderId)}' in parents and trashed=false`,"id,name");
    const downloaded=new Map();
    const sessionToken=token;
    await Promise.allSettled([...new Set(names)].map(async name=>{
      const file=files.find(candidate=>candidate.name===name);
      if(!file) return;
      const response=await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`,{
        headers:{Authorization:`Bearer ${sessionToken}`}
      });
      if(!response.ok) return;
      const blob=await response.blob();
      if(blob.type.startsWith("image/") && blob.type!=="image/svg+xml") downloaded.set(name,URL.createObjectURL(blob));
    }));
    if(token!==sessionToken) {
      for(const src of downloaded.values()) URL.revokeObjectURL(src);
      return;
    }
    releaseRecipeImages(recipe.id);
    imageURLs.set(recipe.id,downloaded);
  }
  async function loadAppBackgroundImage(file) {
    if(neonMode()) return "";
    const filename=backgroundFilename(file);
    if(managedSession) return managedImage(filename,`/api/background?${new URLSearchParams({name:filename})}`);
    if(!filename||!token||!rootFolderId) return "";
    if(backgroundImageURLs.has(filename)) return backgroundImageURLs.get(filename);
    if(backgroundLoads.has(filename)) return backgroundLoads.get(filename);
    const session=driveSession,sessionToken=token,sessionRoot=rootFolderId;
    const active=()=>driveSession===session&&token===sessionToken&&rootFolderId===sessionRoot;
    const request=(async()=>{
      const [backgroundsFolder]=await listFolders(sessionRoot,"backgrounds");
      if(!active()||!backgroundsFolder) return "";
      const [imageFile]=await listFiles(`name='${queryValue(filename)}' and '${queryValue(backgroundsFolder.id)}' in parents and trashed=false`,"id");
      if(!active()||!imageFile) return "";
      const response=await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(imageFile.id)}?alt=media&supportsAllDrives=true`,{
        headers:{Authorization:`Bearer ${sessionToken}`}
      });
      if(!active()||!response.ok) return "";
      const blob=await response.blob();
      if(!active()||!blob.size||!blob.type.startsWith("image/")||blob.type==="image/svg+xml") return "";
      const objectURL=URL.createObjectURL(blob);
      if(!active()) { URL.revokeObjectURL(objectURL); return ""; }
      backgroundImageURLs.set(filename,objectURL);
      return objectURL;
    })();
    backgroundLoads.set(filename,request);
    try { return await request; }
    finally { if(backgroundLoads.get(filename)===request) backgroundLoads.delete(filename); }
  }
  async function listFromDrive() {
    const recipes=[];
    const photos=[];
    const seen=new Set();
    for(const {folder,file,votes} of await recipeLocations()) {
      const recipe=CookbookSettings.normalizeRecipe(driveRecipeView(file.recipe,votes));
      if(seen.has(recipe.id)) continue;
      seen.add(recipe.id);
      recipes.push(recipe);
      photos.push(loadRecipeImages(recipe,folder.id));
    }
    await Promise.allSettled(photos);
    return recipes;
  }
  async function deleteFromDrive(id) {
    const session=driveSession;
    const locations=(await recipeLocations()).filter(location=>location.file.recipe.id===id);
    assertDriveSession(session);
    // Authorize every matching document before deleting any copy.
    if(locations.some(({file})=>!isRecipeAuthor(file.recipe))&&!await verifyCookbookOwnership()) {
      throw recipePermissionError("delete");
    }
    for(const {folder,file:recipeFile} of locations) {
      const otherRecipes=(await recipeFilesInFolder(folder.id)).filter(file=>file.id!==recipeFile.id&&file.recipe.id!==id);
      const folderFiles=await recipeFolderFiles(folder.id);
      const votes=folderFiles.filter(file=>file.properties?.cookbookVoteFor===recipeFile.id);
      if(otherRecipes.length||folderFiles.some(file=>file.mimeType===FOLDER_TYPE)) {
        await trashDriveFile(recipeFile.id,session);
      } else {
        for(const file of folderFiles) {
          if(!file.properties?.cookbookVoteFor) await trashDriveFile(file.id,session);
        }
        await trashDriveFile(folder.id,session);
      }
      // A voter may own their vote file. If it cannot be trashed, it remains
      // linked to the removed file ID and cannot count toward a recreated recipe.
      await Promise.allSettled(votes.map(file=>trashDriveFile(file.id,session)));
    }
    assertDriveSession(session);
  }
  function trashDriveFile(id,session) {
    assertDriveSession(session);
    return driveJson(`files/${encodeURIComponent(id)}?supportsAllDrives=true`,{method:"PATCH",body:{trashed:true}});
  }
  function managedRecipePath(id) { return `/api/recipes/${encodeURIComponent(id)}`; }
  function managedImagePath(id,name) {
    return `${managedRecipePath(id)}/image?${new URLSearchParams({name})}`;
  }
  function managedImageName(path) {
    return typeof path==="string"&&/^[^/:\\]+\.(?:webp|png|jpe?g|gif|avif)$/i.test(path);
  }
  async function managedRequest(path,options,authorization=managedSession) {
    const session=driveSession;
    const result=await CookbookConnection.request(path,{...options,token:authorization?.token});
    assertDriveSession(session);
    return result;
  }
  function applyManagedSettings(settings,authorization=managedSession) {
    CookbookSettings.set(settings,{persist:Boolean(authorization)&&!neonMode()});
    settingsBaseline=settings;
  }
  async function initManaged(authorization=null,{publicCatalog=null,overlay=null}={}) {
    // Serve cached public recipes while the live result or the signed-in catalog loads.
    if(!authorization||!publicCatalog) disconnectDrive();
    if(!authorization&&publicCatalogMode()) {
      const cached=CookbookConnection.cachedPublicCatalog();
      if(cached) {
        try {
          const settings=CookbookSettings.normalize(cached.settings);
          const recipes=cached.recipes.map(recipe=>CookbookSettings.normalizeRecipe(publicRecipe(recipe),settings));
          applyManagedSettings(settings,null);
          setPublicPhotoAssets(cached.assets);
          managedRecipes=recipes;
          if(neonMode()) neonAppliedCatalog=cached;
        } catch { /* A newer catalog will replace an unreadable browser copy. */ }
      }
    }
    return listManaged(authorization,publicCatalog,overlay);
  }
  function applyContributorOverlay(snapshot,overlay) {
    const recipes=new Map(snapshot.recipes.map(recipe=>[recipe.id,recipe]));
    for(const entry of overlay.recipes) {
      const recipe=recipes.get(entry.id);
      if(recipe) recipes.set(entry.id,{...recipe,...entry});
    }
    for(const draft of overlay.drafts) recipes.set(draft.id,draft);
    return {recipes:[...recipes.values()],settings:snapshot.settings};
  }
  async function listManaged(authorization=managedSession,publicCatalog=null,overlay=null) {
    if(neonMode()) {
      await listNeon(authorization,publicCatalog,overlay);
      return getCache();
    }
    const session=driveSession;
    const photoCatalog=appsScriptMode()&&authorization
      ? (publicCatalog||CookbookConnection.loadPublicCatalog()).catch(()=>null) : null;
    const load=()=>managedRequest("/api/cookbook",{},authorization);
    let catalog;
    if(publicCatalog&&!authorization) catalog=publicCatalog;
    else if(photoCatalog&&Array.isArray(overlay?.recipes)&&Array.isArray(overlay?.drafts)) {
      catalog=photoCatalog.then(snapshot=>{
        assertDriveSession(session);
        const sameRevision=snapshot&&snapshot.catalogRevision===overlay.catalogRevision;
        return sameRevision?applyContributorOverlay(snapshot,overlay):load();
      });
    } else catalog=load();
    const [result,snapshot]=await Promise.all([catalog,photoCatalog]);
    assertDriveSession(session);
    const checked=CookbookSettings.normalize(result.settings,{strict:true});
    const loaded=result.recipes.map(recipe=>CookbookSettings.normalizeRecipe(publicRecipe(recipe),checked));
    const albums=authorization&&!appsScriptMode()?await fetchManagedRecipeImages(loaded,authorization):[];
    try {
      assertDriveSession(session);
      applyManagedSettings(checked,authorization);
    } catch(error) {
      storeManagedRecipeImages(albums,false);
      throw error;
    }
    const assets=(authorization?snapshot:result)?.assets;
    if(Array.isArray(assets)) setPublicPhotoAssets(assets);
    managedRecipes=loaded;
    managedSession=authorization;
    pruneScriptPhotos();
    storeManagedRecipeImages(albums,true);
    return getCache();
  }
  function validateNeonOverlay(overlay) {
    if(typeof overlay?.catalogRevision!=="string"||!/^[1-9]\d{0,18}$/.test(overlay.catalogRevision)||
        !Array.isArray(overlay.editableIds)||!Array.isArray(overlay.drafts)||!overlay.ratings||
        typeof overlay.ratings!=="object"||Array.isArray(overlay.ratings)) {
      throw new Error("The cookbook returned invalid account recipe details.");
    }
    return overlay;
  }
  async function listNeon(authorization=managedSession,publicCatalog=null,initialOverlay=null) {
    const session=driveSession, mutation=neonCatalogMutation;
    const loadOverlay=()=>managedRequest("/api/overlay",{timeout:30000},authorization).then(validateNeonOverlay);
    let [snapshot,overlay]=await Promise.all([
      publicCatalog||CookbookConnection.cachedNeonCatalogAt(initialOverlay?.catalogRevision)||
        CookbookConnection.loadPublicCatalog({force:Boolean(initialOverlay)}),
      authorization&&(initialOverlay ? validateNeonOverlay(initialOverlay) : loadOverlay())
    ]);
    for(let retry=0; authorization&&overlay.catalogRevision!==snapshot.catalogRevision&&retry<2; retry++) {
      assertDriveSession(session);
      if(mutation!==neonCatalogMutation) return false;
      if(BigInt(snapshot.catalogRevision)<BigInt(overlay.catalogRevision)) snapshot=await CookbookConnection.loadPublicCatalog({force:true});
      else overlay=await loadOverlay();
    }
    assertDriveSession(session);
    if(mutation!==neonCatalogMutation) return false;
    if(authorization&&overlay.catalogRevision!==snapshot.catalogRevision) {
      throw new Error("The shared cookbook changed while loading your account. Reload to try again.");
    }
    const overlayKey=authorization?JSON.stringify(overlay):null;
    if(snapshot===neonAppliedCatalog&&overlayKey===neonAppliedOverlay&&managedSession===authorization) return false;
    let recipes=snapshot.recipes;
    if(authorization) {
      const editable=new Set(overlay.editableIds);
      const metadata=recipes.map(({id})=>({
        id,canModify:editable.has(id),
        ...(isVote(overlay.ratings[id])&&{myRating:overlay.ratings[id]}),
        ...(typeof overlay.authors?.[id]==="string"&&{author:overlay.authors[id]})
      }));
      recipes=applyContributorOverlay(snapshot,{recipes:metadata,drafts:overlay.drafts}).recipes;
    }
    const settings=CookbookSettings.normalize(snapshot.settings,{strict:true});
    const loaded=recipes.map(recipe=>CookbookSettings.normalizeRecipe(publicRecipe(recipe),settings));
    applyManagedSettings(settings,authorization);
    managedRecipes=loaded;
    managedSession=authorization;
    neonAppliedCatalog=snapshot;
    neonAppliedOverlay=overlayKey;
    return true;
  }
  function updateManagedRecipe(recipe,{photosChanged=false,photoUploads=null}={}) {
    const updated=CookbookSettings.normalizeRecipe(publicRecipe(recipe));
    if(neonMode()) {
      neonCatalogMutation++;
      CookbookConnection.rememberNeonRecipe(recipe);
    }
    if(photosChanged) {
      for(const path of updated.image_paths||[]) publicPhotoAssets.delete(JSON.stringify([updated.id,path]));
    }
    managedRecipes=[updated,...managedRecipes.filter(item=>item.id!==updated.id)];
    pruneScriptPhotos(updated.id);
    if(photoUploads) rememberScriptPhotoUploads(updated,photoUploads);
    return updated;
  }
  async function publishRecipe(recipe) {
    if(!publicCatalogMode()||!canManageCookbook()||!recipe.pending||typeof recipe.pendingRevision!=="string") {
      throw recipePermissionError("publish");
    }
    const result=await managedRequest(`${managedRecipePath(recipe.id)}/publish`,{method:"POST",body:{revision:recipe.pendingRevision}});
    return updateManagedRecipe(result,{photosChanged:true});
  }
  async function scriptPhotoPaths(paths) {
    return Promise.all((paths||[]).filter(Boolean).map(async path=>{
      const upload=/^data:(image\/(?:png|jpeg|gif|webp|avif));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(path);
      if(!upload) return {name:path};
      const [,type,base64]=upload;
      const mimeType=type.toLowerCase();
      // Apps Script derives each uploaded filename from the base64 data.
      const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(base64));
      const key=btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
      return {name:`image-${key}.${photoExtensions[mimeType]}`,mimeType,base64};
    }));
  }
  function rememberScriptPhotoUploads(recipe,photoUploads) {
    for(const {name,mimeType,base64} of photoUploads) {
      if(!base64) continue;
      const request=scriptPhotoRequest(recipe.id,name);
      if(!request||scriptPhotos.has(request.id)) continue;
      try {
        const bytes=Uint8Array.from(atob(base64),character=>character.charCodeAt(0));
        const source=URL.createObjectURL(new Blob([bytes],{type:mimeType}));
        scriptPhotos.set(request.id,{version:request.version,source,pending:Promise.resolve(source)});
      } catch { /* The photo can still be fetched from Drive when it is displayed. */ }
    }
  }
  async function confirmManagedSave(id,saveId,onConfirming) {
    onConfirming?.();
    const path=`${managedRecipePath(id)}/save-status?${new URLSearchParams({saveId})}`;
    const session=driveSession;
    for(const delay of [1000,2000,0]) {
      assertDriveSession(session);
      try {
        const saved=await managedRequest(path,{timeout:75000});
        if(saved===null||(saved?.id===id&&saved.canModify===true)) return saved;
        throw new Error("The cookbook returned an invalid save status.");
      } catch(error) {
        if(error.reason!=="busy"||!delay) throw error;
        await new Promise(resolve=>setTimeout(resolve,delay));
      }
    }
  }
  async function writeManagedRecipe(path,method,body,{saveId,publicationRetry,onConfirming,onWriting}) {
    const session=driveSession;
    if(saveId) {
      try {
        const saved=await confirmManagedSave(body.id,saveId,onConfirming);
        assertDriveSession(session);
        if(saved) return saved;
        if(publicationRetry) {
          throw Object.assign(new Error("Could not find the saved recipe. Check the shared cookbook before trying again."),{reason:"publicationRecipeMissing"});
        }
      } catch(error) {
        throw Object.assign(error,{saveId});
      }
      onWriting?.();
    } else saveId=crypto.randomUUID();

    try {
      const saved=await managedRequest(path,{method,body,saveId});
      if(saved?.id===body.id) return saved;
      throw Object.assign(new Error("The cookbook returned an invalid save result."),{reason:"recipeSaveUnconfirmed"});
    } catch(error) {
      if(session!==driveSession) throw error;
      if(error.reason==="catalogRefreshFailed"&&error.savedRecipe?.id===body.id) throw Object.assign(error,{saveId});
      if(neonMode()&&error.reason==="recipeAlreadyExists") throw error;
      if(error.savedRecipe||![
        "driveRequestTimeout","recipeSaveUnconfirmed","recipeAlreadyExists","cookbookUnavailable","busy"
      ].includes(error.reason)) throw error;

      // The server may have committed the recipe before the browser lost the response.
      let saved;
      try { saved=await confirmManagedSave(body.id,saveId,onConfirming); }
      catch(confirmationError) {
        if(confirmationError.reason==="catalogRefreshFailed"&&confirmationError.savedRecipe?.id===body.id) {
          throw Object.assign(confirmationError,{saveId});
        }
      }
      if(saved) return saved;
      if(saved!==null||error.reason!=="recipeAlreadyExists") error.saveId=saveId;
      throw error;
    }
  }
  async function saveManaged(recipe,{deviceVote,saveId,publicationRetry,onConfirming,onWriting}={}) {
    const existing=getCache().find(item=>item.id===recipe.id);
    if(existing?!canModifyRecipe(existing):!canCreateRecipe()) throw recipePermissionError("save");
    const merged=mergeRecipe(existing,recipe);
    if(!managedSession||deviceVote!==undefined) {
      if(changesHumanMarker(recipe.human,existing)) throw humanMarkerPermissionError();
      preserveHumanMarker(merged,existing);
      const updated=CookbookSettings.normalizeRecipe(withDeviceRating(merged,existing,deviceVote));
      localStorage.setItem(MANAGED_LOCAL_KEY,JSON.stringify([updated,...managedLocalRecipes().filter(item=>item.id!==updated.id)]));
      return updated;
    }
    const creating=neonMode()?recipe.contentVersion===undefined:!managedRecipes.some(item=>item.id===recipe.id);
    const path=creating?"/api/recipes":managedRecipePath(recipe.id);
    const session=driveSession;
    const body=CookbookSettings.normalizeRecipe(recipeContent(merged));
    if(neonMode()) {
      // The version the editor opened is the comparison baseline, even if a refresh loaded a newer copy.
      if(creating) delete body.contentVersion;
      else body.contentVersion=recipe.contentVersion;
      delete body.version;
      delete body.coverThumbnail;
    }
    const method=creating?"POST":"PUT";
    const script=appsScriptMode();
    const write=publicCatalogMode()?writeManagedRecipe(path,method,body,{saveId,publicationRetry,onConfirming,onWriting}):managedRequest(path,{method,body});
    const photoUploads=script?scriptPhotoPaths(body.image_paths).catch(()=>null):null;
    let saved;
    try { saved=await write; }
    catch(error) {
      if(error.savedRecipe&&error.reason!=="catalogRefreshFailed"&&session===driveSession) {
        const photos=await photoUploads;
        if(session===driveSession) error.savedRecipe=updateManagedRecipe(error.savedRecipe,{photosChanged:true,photoUploads:photos});
      }
      throw error;
    }
    const photos=await photoUploads;
    assertDriveSession(session);
    const updated=updateManagedRecipe(saved,{photosChanged:true,photoUploads:photos});
    const localRecipes=managedLocalRecipes();
    if(localRecipes.some(item=>item.id===updated.id)) {
      try { localStorage.setItem(MANAGED_LOCAL_KEY,JSON.stringify(localRecipes.filter(item=>item.id!==updated.id))); }
      catch(cause) { throw Object.assign(new Error("The recipe was saved, but its device-only copy could not be removed."),{recipeSaved:true,savedRecipe:updated,reason:"recipeCacheWriteFailed",cause}); }
    }
    await loadManagedRecipeImages([updated]);
    assertDriveSession(session,updated);
    return updated;
  }
  async function fetchManagedRecipeImages(recipes,authorization) {
    const albums=recipes.map(recipe=>({recipe,images:new Map()}));
    const requests=albums.flatMap(({recipe,images})=>[...new Set(recipe.image_paths||[])]
      .filter(managedImageName)
      .map(name=>({id:recipe.id,name,images})));
    await Promise.allSettled(requests.map(async ({id,name,images})=>{
      const blob=await managedRequest(managedImagePath(id,name),{binary:true},authorization);
      if(blob.type.startsWith("image/")&&blob.type!=="image/svg+xml") images.set(name,URL.createObjectURL(blob));
    }));
    return albums;
  }
  function storeManagedRecipeImages(albums,active) {
    for(const {recipe,images} of albums) {
      if(active) {
        releaseRecipeImages(recipe.id);
        imageURLs.set(recipe.id,images);
      } else {
        for(const url of images.values()) URL.revokeObjectURL(url);
      }
    }
  }
  async function loadManagedRecipeImages(recipes) {
    if(publicCatalogMode()) return;
    const session=driveSession;
    const albums=await fetchManagedRecipeImages(recipes,managedSession);
    storeManagedRecipeImages(albums,session===driveSession);
  }
  function managedImage(name,path) {
    if(!name) return "";
    if(backgroundImageURLs.has(name)) return backgroundImageURLs.get(name);
    if(backgroundLoads.has(name)) return backgroundLoads.get(name);
    const session=driveSession;
    const pending=managedRequest(path,{binary:true}).then(blob=>{
      if(session!==driveSession||!blob.size||!blob.type.startsWith("image/")||blob.type==="image/svg+xml") return "";
      const source=URL.createObjectURL(blob);
      backgroundImageURLs.set(name,source);
      return source;
    }).catch(error=>{ if(error.status===404) return ""; throw error; }).finally(()=>{
      if(backgroundLoads.get(name)===pending) backgroundLoads.delete(name);
    });
    backgroundLoads.set(name,pending);
    return pending;
  }
  return {
    list,save,rate,remove,publishRecipe,initDrive,initManaged,disconnectDrive,getCache,imageSource,canLoadRecipeImage,loadRecipeImage,
    isDeviceOnlyRecipe,canUploadDeviceOnlyRecipe,uploadDeviceOnlyRecipe,
    isRecipeAuthor,canModifyRecipe,canCreateRecipe,canRateRecipe,canManageCookbook,getAuthor:()=>managedSession?.actor.email||currentAuthor,loadAppBackgroundImage,appBackgroundImageSource,
    getDriveAccountId:()=>currentVoter,getCookbookSettings,saveCookbookSettings
  };
})();
