const App = (() => {
  const app=document.getElementById("app");
  const appInstall=typeof AppInstall==="undefined"?null:AppInstall;
  let recipes=[], layout="grid", recipeSort="title-asc", driveConnected=false, connectingDrive=false, filter={search:"",category:[],time:[],rating:[],cuisine:[],meat:[],pots:[]};
  let draftCheck=null, renderedHash=null, routeIndex=0, cookActionObserver=null;
  const pendingRatings=new Map();
  const submittedRecipeDrafts=new Map();
  const formRecipeDrafts=new WeakMap();
  const pendingRecipeSaves=new Map();
  const deviceUploadErrors=new Map();
  let publishingOrDeletingRecipeId=null;
  const DRIVE_OAUTH_STATE_KEY="lecoookboook.drive-oauth-state.v1";
  const DRIVE_OAUTH_RETURN_KEY="lecoookboook.drive-oauth-return.v1";
  const driveExpiredMessage="Your Google Drive session expired. Connect Drive again and retry.";
  const discardMessage="You have unsaved recipe changes. Leave without saving?";
  const countries=["India","France","Italy","Japan","Mexico","Spain","Thailand","United States"];
  const timeOptions=["15","30","45","60"];
  const favouriteHeart=`<svg class="favourite-heart" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.5C9.4 18.5 3 14.4 3 9.2a4.7 4.7 0 0 1 9-1.9 4.7 4.7 0 0 1 9 1.9c0 5.2-6.4 9.3-9 11.3Z"/></svg>`;
  const thresholdFilters=new Set(["time","rating","pots"]);
  const backgrounds=[
    {file:"default.png",label:"Default",src:"assets/backgrounds/default.webp",preview:"assets/backgrounds/default-preview.webp"},
    {file:"christmas.png",label:"Christmas",src:"assets/backgrounds/christmas.webp",preview:"assets/backgrounds/christmas-preview.webp"},
    {file:"easter.png",label:"Easter",src:"assets/backgrounds/easter.webp",preview:"assets/backgrounds/easter-preview.webp"}
  ];
  const cookingColorProperties={
    instructions:"--cook-instruction-color",
    ingredients:"--cook-ingredient-color",
    temperature:"--temperature-color",
    time:"--time-color"
  };
  let filtersExpanded=false, favouritesOnly=false, savingSettings=false, refreshingApp=false;
  let pendingCookbookSave=null;
  let pendingAccountPreferences=null, sendingAccountPreferences=null;
  let accountPreferencesMessage="", accountPreferencesFailed=false, accountPreferencesStored=false;
  let driveAuthorization=null, driveExpiryTimer=null;
  let managedAuthorization=null, managedExpired=false, managedCatalogStatus=null, managedWriteUnavailable=false;
  let leavingForGoogle=false, neonSessionReady=false;
  let displayedBackgroundFile="";

  function appsScriptDrive() { return Boolean(window.LECOOOKBOOOK_CONFIG?.appsScriptUrl); }
  function neonCookbook() { return !appsScriptDrive()&&Boolean(window.LECOOOKBOOOK_CONFIG?.neonBackendUrl); }
  function publicCatalogMode() { return appsScriptDrive()||neonCookbook(); }
  function managedDrive() { return publicCatalogMode()||Boolean(window.LECOOOKBOOOK_CONFIG?.googleAuthBackendUrl); }
  function publicCatalogReader() { return publicCatalogMode()&&managedAuthorization?.actor.role==="reader"; }
  function canAddRecipe() { return !managedDrive()||(driveConnected&&!driveSessionExpired()&&RecipeService.canCreateRecipe()); }
  function sessionExpiredMessage() { return managedDrive()?"Your cookbook session expired. Sign in again and retry.":driveExpiredMessage; }
  function editPermissionMessage() {
    if(managedDrive()) {
      return canAddRecipe()?"Only the recipe creator or a cookbook admin can change this recipe.":"Sign in with contributor access to change this recipe.";
    }
    return "Only the recipe author or cookbook owner can change this recipe.";
  }

  function cuisineOptions() {
    const options = new Map(countries.map(name => [Inventory.originKey(name), name]));
    Inventory.cuisineNames(recipes).forEach(name => options.set(Inventory.originKey(name), name));
    return [...options.values()].sort((a,b) => a.localeCompare(b));
  }

  async function init() {
    bindGlobal();
    const managed=managedDrive();
    const handoff=managed?CookbookConnection.takeHandoff():null;
    const cached=managed&&!handoff?CookbookConnection.load():null;
    const preferences=Inventory.cachedAccountPreferences(cached);
    if(preferences!==null) {
      Inventory.setAccountPreferences(preferences);
      accountPreferencesStored=true;
    }
    applyTheme();
    recipes=RecipeService.getCache();
    if(managed) {
      DriveOAuthCache.clear();
      managedCatalogStatus="loading";
      if(!publicCatalogMode()) route();
      const navigation=globalThis.performance?.getEntriesByType?.("navigation")?.[0];
      const forceCatalog=navigation?.type==="reload"||/(?:[?&])_dev_reload(?:=|&|$)/.test(location.search);
      await connectManagedOnLoad(handoff,{cached,forceCatalog});
      return;
    }
    loadDirectGoogleDriveClient();
    const redirected=consumeDriveRedirect();
    route();
    if(redirected?.error) toast(redirected.error);
    else if(redirected?.access_token) await completeDriveConnection(redirected);
    else await restoreDriveConnection();
  }
  function applyTheme(settings=Inventory.getSettings()) {
    const appearance=backgroundAppearance(settings);
    const theme=appearance.dark?"dark":"light";
    document.documentElement.dataset.theme=theme;
    applyBackgroundAppearance(settings,appearance);
    applyCookingTextColors(settings.cookingTextColors?.[theme]);
    const file=selectedBackgroundFile(settings);
    applyBackgroundImage(RecipeService.appBackgroundImageSource(file),file);
  }
  function normalizeBackgroundFile(file) {
    const filename=file==="default-bright.png"?"default.png":file;
    return backgrounds.some(background=>background.file===filename)?filename:null;
  }
  function selectedBackgroundFile(settings=Inventory.getSettings()) {
    const configured=window.LECOOOKBOOOK_CONFIG?.appBackgroundFile;
    return normalizeBackgroundFile(settings.backgroundFile)||normalizeBackgroundFile(configured)||"default.png";
  }
  function backgroundPercent(value,maximum) {
    return typeof value==="number"&&Number.isFinite(value)?Math.round(Math.max(0,Math.min(maximum,value))):null;
  }
  function backgroundAppearance(settings) {
    const theme=settings.theme||"system";
    const dark=theme==="dark"||(theme==="system"&&matchMedia("(prefers-color-scheme:dark)").matches);
    return {dark,saturation:backgroundPercent(settings.backgroundSaturation,150)??(dark?82:88),opacity:backgroundPercent(settings.backgroundOpacity,100)??100};
  }
  function applyBackgroundAppearance(settings,appearance) {
    const style=document.documentElement.style;
    for(const [key,value,maximum] of [["--app-bg-saturation",settings.backgroundSaturation,150],["--app-bg-opacity",settings.backgroundOpacity,100]]) {
      const percent=backgroundPercent(value,maximum);
      if(percent===null) style.removeProperty(key);
      else style.setProperty(key,String(percent/100));
    }
    const fadedLight=!appearance.dark&&(appearance.opacity<=60||selectedBackgroundFile(settings)==="easter.png");
    style.setProperty("--page-heading-color",fadedLight?"var(--text-primary)":"#FFF3DB");
    style.setProperty("--page-heading-shadow",fadedLight?"none":"0 1px 3px #1C1917");
  }
  function applyCookingTextColors(colors) {
    const style=document.documentElement.style;
    for(const [key,property] of Object.entries(cookingColorProperties)) {
      const color=colors?.[key];
      if(typeof color==="string"&&/^#[\da-f]{6}$/i.test(color)) style.setProperty(property,color);
      else style.removeProperty(property);
    }
  }
  function applyBackgroundImage(source,file=selectedBackgroundFile()) {
    displayedBackgroundFile=file;
    const background=backgrounds.find(option=>option.file===file)??backgrounds[0];
    const imageSource=source||new URL(background.src,document.baseURI).href;
    document.documentElement.style.setProperty("--app-bg-image",`url("${imageSource}")`);
  }
  async function refreshBackgroundImage(settings=Inventory.getSettings()) {
    const file=selectedBackgroundFile(settings);
    applyBackgroundImage(RecipeService.appBackgroundImageSource(file),file);
    if(!driveConnected||driveSessionExpired()) return;
    try { await RecipeService.loadAppBackgroundImage(file); } catch { /* Keep the built-in background available offline. */ }
    if(displayedBackgroundFile===file) applyBackgroundImage(RecipeService.appBackgroundImageSource(file),file);
  }
  function bindGlobal() {
    window.addEventListener("hashchange",route);
    window.addEventListener("pageshow",event=>{
      if(event.persisted&&leavingForGoogle) {
        leavingForGoogle=false;
        connectingDrive=false;
        updateDriveButton();
      }
    });
    document.addEventListener("visibilitychange",()=>{
      if(managedAuthorization&&managedAuthorization.expiresAt<=Date.now()) expireManagedConnection();
      updateDriveButton();
    });
    document.addEventListener("keydown",e=>{
      if(e.key!=="Escape") return;
      document.querySelector(".selector-modal")?.remove();
      document.querySelectorAll(".filter-select[open]").forEach(menu=>{
        menu.open=false;
        menu.querySelector("summary").focus();
      });
    });
    document.addEventListener("click",event=>{
      if(!event.target.isConnected) return;
      document.querySelectorAll(".filter-select[open]").forEach(menu=>{
        if(!menu.contains(event.target)) menu.open=false;
      });
    });
  }
  function recipeWritePending(id) {
    return pendingRecipeSaves.has(id)||publishingOrDeletingRecipeId===id;
  }
  function anyRecipeWritePending() {
    return pendingRecipeSaves.size>0||publishingOrDeletingRecipeId!==null;
  }
  function warnBeforeUnload(event) {
    if (!anyRecipeWritePending()&&!submittedRecipeDrafts.size&&!draftCheck?.()&&!pendingAccountPreferences&&!sendingAccountPreferences&&!(pendingCookbookSave&&!pendingCookbookSave.error)) return;
    event.preventDefault();
    event.returnValue="";
  }
  function syncDraftWarning() {
    if (anyRecipeWritePending()||submittedRecipeDrafts.size||draftCheck?.()||pendingAccountPreferences||sendingAccountPreferences||(pendingCookbookSave&&!pendingCookbookSave.error)) window.addEventListener("beforeunload",warnBeforeUnload);
    else window.removeEventListener("beforeunload",warnBeforeUnload);
  }
  function watchDraft(check=null) {
    draftCheck=check;
    syncDraftWarning();
  }
  function canLeaveDraft() {
    return !draftCheck?.() || confirm(discardMessage);
  }
  function navigate(hash) {
    if (hash===location.hash || !canLeaveDraft()) return;
    watchDraft();
    location.hash=hash;
  }
  function driveSessionExpired() {
    if(managedDrive()) return Boolean(managedAuthorization&&managedAuthorization.expiresAt<=Date.now());
    return driveAuthorization!==null&&!DriveOAuthCache.usable(driveAuthorization);
  }
  function canManageCookbook() { return driveConnected&&!driveSessionExpired()&&RecipeService.canManageCookbook(); }
  function canManageContributors() { return publicCatalogMode()&&managedAuthorization?.actor.role==="admin"&&canManageCookbook(); }
  function canViewNeonUsage() { return neonCookbook()&&canManageContributors(); }
  function canSignOut() { return managedDrive()&&(driveConnected||publicCatalogReader())&&!driveSessionExpired(); }
  function driveButtonLabel() {
    if(managedDrive()) {
      if(connectingDrive) return neonSessionReady?"Signed in":"Connecting…";
      if(canSignOut()) return "Sign out";
      if(managedAuthorization&&!driveSessionExpired()) return "Retry cookbook";
      return managedExpired?"Sign in again":"Sign in with Google";
    }
    if(connectingDrive) return "Connecting Drive…";
    if(driveSessionExpired()) return "Reconnect Drive";
    return driveConnected ? "Drive connected" : "Connect Drive";
  }
  function driveStatusText() {
    if(managedDrive()) {
      if(publicCatalogReader()) return `Signed in as ${managedAuthorization.actor.email}. Ask a cookbook admin for contributor access.`;
      if(driveConnected||(connectingDrive&&neonSessionReady)) {
        return `Signed in as ${managedAuthorization.actor.email} (${managedAuthorization.actor.role}).`;
      }
      if(managedWriteUnavailable) return "The public cookbook is available. Editing is temporarily unavailable.";
      if(managedAuthorization&&!connectingDrive) return "Google sign-in succeeded. The shared cookbook could not be loaded.";
      return managedCatalogNotice()||(appsScriptDrive()?"Anyone can browse recipes. Contributors can sign in to add recipes and edit their own.":"Anyone can browse recipes. Approved contributors can sign in to add recipes.");
    }
    if(!window.LECOOOKBOOOK_CONFIG?.googleOAuthClientId) return "OAuth Web Client ID is not configured in frontend/config.js.";
    if(driveSessionExpired()) return "Reconnect Drive to resume saving to the shared folder.";
    return driveConnected?"Connected. New saves go to Google Drive.":"Connect Drive to save recipes to the shared folder.";
  }
  function signInBusy() {
    return connectingDrive||savingSettings||Boolean(sendingAccountPreferences)||
      (!publicCatalogMode()&&managedCatalogStatus==="loading");
  }
  function updateDriveButton() {
    for(const id of ["drive-auth","settings-drive-auth"]) {
      const button=document.getElementById(id);
      if(button) {
        button.textContent=driveButtonLabel();
        button.disabled=signInBusy();
        if(id==="drive-auth") button.hidden=canSignOut();
      }
    }
    const addButton=document.getElementById("add-google-auth");
    if(addButton) {
      addButton.textContent=addGoogleButtonLabel();
      addButton.disabled=signInBusy();
    }
    const uploadButton=document.getElementById("recipe-upload");
    if(uploadButton?.dataset?.recipeUploadConnect!==undefined) uploadButton.disabled=signInBusy();
    const status=document.getElementById("drive-status");
    if(status) status.textContent=driveStatusText();
    const preferenceFields=document.getElementById("personal-preferences");
    if(preferenceFields) preferenceFields.inert=managedDrive()&&(connectingDrive||managedCatalogStatus==="loading");
    document.querySelectorAll("[data-favourite-recipe]").forEach(button=>{button.disabled=!canToggleFavourite();});
    const devSettings=document.getElementById("dev-settings");
    if(devSettings) devSettings.hidden=!canManageCookbook();
  }
  function shell(content) {
    const helpActive=isActive("/help");
    let privacy="";
    try {
      const url=new URL(window.LECOOOKBOOOK_CONFIG?.privacyPolicyUrl);
      if(url.protocol==="https:"&&!url.username&&!url.password) {
        privacy=`<footer class="privacy-footer small"><a href="${Forms.escapeHtml(url.href)}">Privacy policy</a></footer>`;
      }
    } catch { /* The deployment may have no public privacy policy URL configured yet. */ }
    return `<div class="app-shell"><header class="navbar"><div class="nav-inner"><button class="brand" data-nav="#/" aria-label="Le CoookBoook home"><img class="brand-mark" src="assets/app-icon-192.png" width="38" height="38" alt=""><span class="brand-name">Le CoookBoook</span></button>
      <button class="hamburger" id="menu-toggle" aria-label="Navigation" aria-controls="nav-links" aria-expanded="false">☰</button>
      <nav class="nav-links" id="nav-links">
        <button class="nav-link ${isActive("/")?"active":""}" data-nav="#/">Home</button>
        <button class="nav-link ${isActive("/shopping-list")?"active":""}" data-nav="#/shopping-list">Shopping list</button>
        <button class="nav-link ${isActive("/settings")?"active":""}" data-nav="#/settings">Settings</button>
        ${helpActive?'<span class="nav-link active help-current" aria-current="page">Help</span>':'<button type="button" class="nav-link" id="page-help" aria-haspopup="dialog">Help</button>'}
        ${appInstall?.available()?'<button class="nav-link nav-install" type="button" data-install-entry aria-haspopup="dialog">Install app</button>':""}
        <button class="button button-ghost auth-button" id="drive-auth" ${canSignOut()?"hidden":""} ${signInBusy()?"disabled":""}>${driveButtonLabel()}</button>
      </nav></div></header>${content}${privacy}</div>`;
  }
  function bindShell(helpTopic="home") {
    if(appsScriptDrive()) RecipePhotos.bindArtwork(app);
    document.querySelectorAll("[data-nav]").forEach(b=>b.addEventListener("click",()=>navigate(b.dataset.nav)));
    document.getElementById("page-help")?.addEventListener("click",()=>{
      openHelp(typeof helpTopic==="function"?helpTopic():helpTopic);
    });
    const menuToggle=document.getElementById("menu-toggle");
    const nav=document.getElementById("nav-links");
    menuToggle?.addEventListener("click",()=>{
      menuToggle.setAttribute("aria-expanded",String(nav.classList.toggle("open")));
    });
    document.querySelectorAll("[data-install-entry]").forEach(button=>button.addEventListener("click",()=>{
      if(nav.contains(button)) {
        nav.classList.remove("open");
        menuToggle.setAttribute("aria-expanded","false");
        menuToggle.focus();
      }
      appInstall.open();
    }));
    document.getElementById("drive-auth")?.addEventListener("click",connectDrive);
    document.getElementById("retry-catalog")?.addEventListener("click",()=>{
      if(!signInBusy()&&managedCatalogStatus==="error") void connectManagedOnLoad(null);
    });
  }
  function isActive(path) { const hash=location.hash||"#/"; const current=hash.slice(1).split("/")[1]||""; return path==="/"?current==="":path===`/${current}`; }
  function canModifyRecipe(recipe) {
    return Boolean(recipe&&(!managedDrive()||!driveSessionExpired())&&RecipeService.canModifyRecipe(recipe));
  }
  function recipeNameKey(name) {
    return String(name||"").trim().toLowerCase();
  }
  function recipeConflict(recipe,editingId) {
    const id=recipe.id||Forms.recipeId(recipe.title);
    const name=recipeNameKey(recipe.title);
    const others=recipes.filter(item=>item.id!==editingId);
    return others.find(item=>recipeNameKey(item.title)===name) || others.find(item=>item.id===id) || null;
  }
  function approveRecipeOverwrite(conflict, draftTitle) {
    if(!conflict) return true;
    if(!canModifyRecipe(conflict)) {
      alert(`A recipe named “${Forms.displayText(conflict.title)}” already exists and belongs to another author. You can’t overwrite it.`);
      return false;
    }
    return confirm(`A recipe named “${Forms.displayText(conflict.title)}” already exists.\n\nSaving “${Forms.displayText(draftTitle)}” will overwrite it. Continue?`);
  }
  function route() {
    const nextHash=location.hash==="#/import" ? "#/add/import" : location.hash||"#/";
    const routeChanged=nextHash!==renderedHash;
    const nextIndex=history.state?.recipeRouteIndex;
    const hasRouteIndex=Number.isInteger(nextIndex);
    if (!routeChanged && draftCheck) return;
    if (routeChanged && !canLeaveDraft()) {
      if (hasRouteIndex && nextIndex!==routeIndex) history.go(routeIndex-nextIndex);
      else history.replaceState({recipeRouteIndex:routeIndex},"",renderedHash);
      return;
    }

    applyTheme();
    EmojiPicker.close();
    const helpDialog=document.getElementById("help-dialog");
    if(helpDialog?.open) helpDialog.close();
    watchDraft();
    document.querySelector(".selector-modal")?.remove();
    cookActionObserver?.disconnect();
    cookActionObserver=null;
    CookMode.close();
    if (hasRouteIndex) routeIndex=nextIndex;
    else if (renderedHash!==null) routeIndex++;
    renderedHash=nextHash;
    history.replaceState({...history.state,recipeRouteIndex:routeIndex},"",location.hash==="#/import" ? nextHash : location.href);

    const hash=nextHash.slice(1);
    if(hash==="/add" || hash==="/add/import" || hash==="/add/manual") {
      if(canAddRecipe()) {
        renderAddRecipe(hash==="/add/manual");
        if(routeChanged&&!hasRouteIndex) {
          window.scrollTo(0,0);
          document.getElementById("add-recipe-heading").focus({preventScroll:true});
        }
      } else renderAddRecipeAccess();
    }
    else if(hash.startsWith("/recipe/")) {
      const parts=hash.split("/");
      const id=decodeURIComponent(parts[2]);
      const recipe=recipes.find(r=>r.id===id);
      const draft=submittedRecipeDrafts.get(id);
      if(parts[3]==="edit" && (recipe||draft)) {
        if(recipeWritePending(id)) {
          toast("This recipe is still saving. You can reopen its editor when the save finishes.");
          renderedHash=`#/recipe/${encodeURIComponent(id)}`;
          history.replaceState(history.state,"",renderedHash);
          renderDetail(id);
        } else if(publicCatalogMode()&&connectingDrive&&!driveConnected) renderDetail(id);
        else if(recipe?canModifyRecipe(recipe):canAddRecipe()) renderEditor(draft?.recipe||recipe,draft);
        else {
          toast(editPermissionMessage());
          renderDetail(id);
        }
      }
      else {
        renderDetail(id);
        if(routeChanged&&!hasRouteIndex&&(recipe||draft)) {
          window.scrollTo(0,0);
          if(draft||history.state?.recipeEntryMode) document.getElementById("recipe-detail-title").focus({preventScroll:true});
        }
      }
    } else if(hash.startsWith("/cook/"))renderCook(decodeURIComponent(hash.split("/")[2]));
    else if(hash==="/shopping-list")renderShoppingList();
    else if(hash==="/settings")renderSettings();
    else if(hash==="/help")renderHelp();
    else renderDashboard();
  }
  function recipePotCount(recipe) {
    const value=recipe.pot_count;
    const count=typeof value==="string"&&/^\d+$/.test(value.trim())?Number(value):value;
    return Number.isSafeInteger(count)&&count>=0?count:null;
  }
  function dashboardContent(canAdd) {
    const categories=CookbookSettings.categories(recipes);
    const potCounts=[...new Set(recipes.map(recipePotCount).filter(value=>value!==null))].sort((a,b)=>a-b);
    filter.category=[...new Set(filter.category.map(value=>CookbookSettings.categoryName(value)).filter(value=>categories.includes(value)))];
    filter.pots=filter.pots.filter(value=>potCounts.includes(Number(value)));
    const {meatTypeColors}=CookbookSettings.get();
    const cuisineNames=cuisineOptions();
    const filterGroups={
      category:{label:"Category",options:categories,matches:(item,value)=>item.category===value},
      time:{label:"Time",options:timeOptions,matches:({cookMinutes},value)=>cookMinutes<=Number(value)},
      rating:{label:"Rating",options:["3","4","5"],matches:({recipe},value)=>recipeRating(recipe)>=Number(value)},
      cuisine:{label:"Cuisine",options:cuisineNames,matches:(item,value)=>item.cuisineKey===Inventory.originKey(value)},
      meat:{label:"Meat",options:Forms.meatTypes,matches:({recipe},value)=>recipe.meat_type===value},
      pots:{label:"Pot count",options:potCounts.map(String),matches:({potCount},value)=>potCount!==null&&potCount<=Number(value)}
    };
    const activeFilters=Object.keys(filterGroups).filter(key=>filter[key].length);
    const favourites=favouriteRecipes();
    const visibleRecipes=favouritesOnly?recipes.filter(recipe=>favourites[recipe.id]===true):recipes;
    const query=filter.search.toLowerCase();
    const searchMatches=visibleRecipes.map(recipe=>{
      const cuisine=Inventory.originName(recipe.origin,cuisineNames);
      const minutes=Forms.recipeCookMinutes(recipe);
      const cookMinutes=Number.isSafeInteger(minutes)&&minutes>=0?minutes:Infinity;
      return {recipe,cuisine,cuisineKey:Inventory.originKey(cuisine),potCount:recipePotCount(recipe),category:CookbookSettings.categoryName(recipe.category),cookMinutes};
    }).filter(({recipe,cuisine,category})=>{
      if(!query) return true;
      const text=`${recipe.title} ${recipe.origin} ${cuisine} ${dietaryLabels(recipe.meat_type).join(" ")} ${category}`;
      return text.toLowerCase().includes(query)||Forms.displayText(text).toLowerCase().includes(query);
    }).map(item=>({
      ...item,
      excludedBy:activeFilters.filter(key=>!filter[key].some(value=>filterGroups[key].matches(item,value)))
    }));
    const filtered=searchMatches.filter(item=>item.excludedBy.length===0);
    const groups=categories.map(category=>({category,items:filtered.filter(item=>item.category===category)})).filter(group=>group.items.length);
    const compareTitles=(a,b)=>Forms.displayText(a.recipe.title).localeCompare(Forms.displayText(b.recipe.title));
    let compareRecipes=compareTitles;
    if(recipeSort==="time-asc") compareRecipes=(a,b)=>(a.cookMinutes-b.cookMinutes)||0;
    if(recipeSort==="rating-desc") compareRecipes=(a,b)=>recipeRating(b.recipe)-recipeRating(a.recipe)||compareTitles(a,b);
    if(recipeSort==="favourites-first") {
      const isFavourite=item=>favourites[item.recipe.id]===true;
      compareRecipes=(a,b)=>Number(isFavourite(b))-Number(isFavourite(a))||compareTitles(a,b);
    }
    for(const {items} of groups) items.sort(compareRecipes);
    const filterMenus=Object.entries(filterGroups).map(([key,{label,options,matches}])=>{
      const compatible=searchMatches.filter(item=>item.excludedBy.every(group=>group===key));
      const visible=[...new Set([...options,...filter[key]])].filter(value=>
        filter[key].includes(value)||compatible.some(item=>matches(item,value))
      );
      return filterSelect(key,label,visible);
    }).join("");
    let results="";
    if(filtered.length) {
      results=`<div class="recipe-groups">${groups.map(({category,items},index)=>`
        <section class="recipe-category-group" aria-labelledby="recipe-category-${index}">
          <h2 class="recipe-category-heading" id="recipe-category-${index}">${Forms.escapeDisplayText(category)}</h2>
          <div class="recipe-grid ${layout==="list"?"list":""}" id="${index?`recipe-grid-${index}`:"recipe-grid"}">
            ${items.map(({recipe})=>card(recipe,meatTypeColors,favourites[recipe.id]===true)).join("")}
          </div>
        </section>`).join("")}</div>`;
    } else if(recipes.length||!managedCatalogNotice()) {
      let message=canAdd?"Add your first recipe to get started.":"No recipes have been added yet.";
      if(favouritesOnly&&!visibleRecipes.length) message="Choose a heart on a recipe to add it to your favourites.";
      else if(recipes.length) message="No recipes match your search and filters.";
      results=`<div class="empty-state"><div class="empty-icon" aria-hidden="true">🥣</div><h2>${message}</h2>
        ${canAdd&&!favouritesOnly?'<button class="button button-primary" id="empty-add">Add Recipe</button>':""}</div>`;
    }
    return {activeFilterCount:activeFilters.length,filterMenus,results};
  }
  function renderDashboard() {
    const canAdd=canAddRecipe();
    const recipeCount=recipes.length;
    const {activeFilterCount,filterMenus,results}=dashboardContent(canAdd);
    const focusedSearch=document.activeElement?.id==="search"?document.activeElement:null;
    app.innerHTML=shell(`<main class="main dashboard-page">
      <header class="dashboard-head">
        <div class="dashboard-title">
          <h1><img src="assets/recipes-title.webp" alt="Recipes"></h1>
          ${recipeCount||!managedCatalogNotice()?`<p class="recipe-count">${recipeCount.toLocaleString()} ${recipeCount===1?"recipe":"recipes"} total</p>`:""}
        </div>
        ${canAdd?`<button class="button button-primary" id="add-recipe"><span aria-hidden="true">＋</span> Add Recipe</button>`:""}
      </header>
      ${renderManagedCatalogNotice()}
      ${renderSubmittedRecipeDrafts()}
      ${renderPendingReview()}
      <div class="recipe-search">
        <div class="search-toolbar">
          <div class="search"><span class="search-icon" aria-hidden="true">⌕</span><input id="search" class="input" aria-label="Search recipes" placeholder="Search recipes…" value="${Forms.escapeHtml(filter.search)}"></div>
          <div class="filter-actions">
            <button type="button" class="button button-ghost filter-toggle" id="toggle-filters" aria-controls="recipe-filters" aria-expanded="${filtersExpanded}">Filters${activeFilterCount ? ` (${activeFilterCount})` : ""}</button>
            <button type="button" class="button button-ghost favourites-filter" id="favourites-only" aria-pressed="${favouritesOnly}" aria-controls="recipe-results">${favouriteHeart}Favourites</button>
            <button type="button" class="button button-ghost filter-reset" id="clear-filters" ${activeFilterCount||favouritesOnly?"":"disabled"}>Clear filters</button>
          </div>
          <div class="layout-toggle"><button id="grid-layout" class="${layout==="grid"?"active":""}" aria-label="Grid view">▦</button><button id="list-layout" class="${layout==="list"?"active":""}" aria-label="List view">☷</button></div>
          <select class="input recipe-sort" id="recipe-sort" aria-label="Sort recipes">
            <option value="title-asc" ${recipeSort==="title-asc"?"selected":""}>Alphabetical</option>
            <option value="time-asc" ${recipeSort==="time-asc"?"selected":""}>Shortest cook time</option>
            <option value="rating-desc" ${recipeSort==="rating-desc"?"selected":""}>Highest rated</option>
            <option value="favourites-first" ${recipeSort==="favourites-first"?"selected":""}>Favourites first</option>
          </select>
        </div>
        <div class="filter-options" id="recipe-filters" role="group" aria-label="Recipe filters" ${filtersExpanded?"":"hidden"}>
          ${filterMenus}
        </div>
      </div>
      <div id="recipe-results">${results}</div></main>`);
    bindShell();
    document.getElementById("add-recipe")?.addEventListener("click",()=>location.hash="#/add");
    document.getElementById("search").addEventListener("input",e=>{
      // Keep native text editing state by updating only what depends on the query.
      filter.search=e.target.value;
      const {filterMenus,results}=dashboardContent(canAddRecipe());
      document.getElementById("recipe-filters").innerHTML=filterMenus;
      const resultsRegion=document.getElementById("recipe-results");
      resultsRegion.innerHTML=results;
      if(appsScriptDrive()) RecipePhotos.bindArtwork(resultsRegion);
      bindDashboardResults();
    });
    document.getElementById("recipe-sort").addEventListener("change",e=>{
      recipeSort=e.target.value;
      renderDashboard();
      document.getElementById("recipe-sort").focus({preventScroll:true});
    });
    const filterToggle=document.getElementById("toggle-filters");
    filterToggle.addEventListener("click",()=>{
      filtersExpanded=!filtersExpanded;
      filterToggle.setAttribute("aria-expanded",String(filtersExpanded));
      document.getElementById("recipe-filters").hidden=!filtersExpanded;
      if(!filtersExpanded) document.querySelectorAll(".filter-select[open]").forEach(menu=>{menu.open=false;});
    });
    document.getElementById("favourites-only").addEventListener("click",()=>{
      favouritesOnly=!favouritesOnly;
      renderDashboard();
      document.getElementById("favourites-only").focus({preventScroll:true});
    });
    document.getElementById("clear-filters").addEventListener("click",()=>{
      favouritesOnly=false;
      Object.keys(filter).filter(key=>key!=="search").forEach(key=>{filter[key]=[];});
      renderDashboard();
      document.getElementById("toggle-filters").focus();
    });
    document.getElementById("grid-layout").addEventListener("click",()=>{layout="grid";renderDashboard();});
    document.getElementById("list-layout").addEventListener("click",()=>{layout="list";renderDashboard();});
    bindDashboardResults();
    if(focusedSearch) {
      const search=document.getElementById("search");
      search.focus({preventScroll:true});
      search.setSelectionRange(focusedSearch.selectionStart,focusedSearch.selectionEnd,focusedSearch.selectionDirection);
    }
  }
  function bindDashboardResults() {
    document.getElementById("empty-add")?.addEventListener("click",()=>location.hash="#/add");
    document.querySelectorAll("[data-filter-option]").forEach(input=>input.addEventListener("change",()=>{
      const key=input.dataset.filterOption;
      const value=input.value;
      const scrollTop=input.closest(".filter-menu").scrollTop;
      updateFilterSelection(key,value,input.checked);
      renderDashboard();
      const menu=document.querySelector(`[data-filter="${key}"]`);
      menu.open=true;
      const changedOption=[...menu.querySelectorAll("[data-filter-option]")].find(option=>option.value===value);
      (changedOption||menu.querySelector("summary")).focus({preventScroll:true});
      menu.querySelector(".filter-menu").scrollTop=scrollTop;
    }));
    document.querySelectorAll("[data-clear-filter]").forEach(button=>button.addEventListener("click",()=>{
      const key=button.dataset.clearFilter;
      filter[key]=[];
      renderDashboard();
      const menu=document.querySelector(`[data-filter="${key}"]`);
      menu.open=true;
      menu.querySelector("summary").focus({preventScroll:true});
    }));
    document.querySelectorAll(".recipe-card").forEach(c=>c.addEventListener("click",()=>location.hash=`#/recipe/${encodeURIComponent(c.dataset.id)}`));
    bindFavouriteButtons();
  }
  function updateFilterSelection(key,value,checked) {
    if(thresholdFilters.has(key)) {
      filter[key]=checked?[value]:[];
      return;
    }
    const selected=new Set(filter[key]);
    if(checked) {
      selected.add(value);
      if(key==="meat"&&value==="Vegetarian") selected.add("Vegan");
    } else selected.delete(value);
    filter[key]=[...selected];
  }
  function filterOptionLabel(key,value) {
    if(key==="time") return `Up to ${formatRecipeLength(value,{long:true})}`;
    if(key==="rating") return `At or above ${value} stars`;
    if(key==="pots") return `Up to ${value} ${Number(value)===1?"pot":"pots"}`;
    return value;
  }
  function formatRecipeLength(value,{long=false}={}) {
    const total=typeof value==="string"&&value.trim()?Number(value):value;
    if(!Number.isSafeInteger(total)||total<0) return "";
    const hours=Math.floor(total/60);
    const minutes=total%60;
    const hourLabel=long?(hours===1?"hour":"hours"):"hr";
    const minuteLabel=long?(minutes===1?"minute":"minutes"):"min";
    const parts=[];
    if(hours) parts.push(`${hours} ${hourLabel}`);
    if(minutes||!hours) parts.push(`${minutes} ${minuteLabel}`);
    return parts.join(" ");
  }
  function filterSelect(key,label,options) {
    const selected=filter[key];
    const selectedLabels=selected.map(value=>filterOptionLabel(key,value));
    const summary=`${label} (${selectedLabels.length>1?selectedLabels.length:selectedLabels[0]||"any"})`;
    const title=selectedLabels.length>1?`${label} (${selectedLabels.join(", ")})`:summary;
    const inputType=thresholdFilters.has(key)?"radio":"checkbox";
    const choices=options.map(value=>`<label class="filter-choice">
      <input type="${inputType}" name="filter-${key}" data-filter-option="${key}" value="${Forms.escapeHtml(value)}" ${selected.includes(value)?"checked":""}>
      <span>${Forms.escapeDisplayText(filterOptionLabel(key,value))}</span>
    </label>`).join("");
    return `<details class="filter-select" data-filter="${key}">
      <summary class="input filter-summary" title="${Forms.escapeDisplayText(title)}"><span class="filter-summary-text">${Forms.escapeDisplayText(summary)}</span></summary>
      <div class="filter-menu">
        ${choices?`<fieldset class="filter-choices"><legend class="sr-only">${Forms.escapeHtml(label)}</legend>${choices}</fieldset>`:`<p class="filter-empty">No matching options.</p>`}
        <button type="button" class="filter-clear" data-clear-filter="${key}" ${selected.length?"":"disabled"}>Clear selection</button>
      </div>
    </details>`;
  }
  function recipeArtwork(recipe,fallbackClass,{lazy=false}={}) {
    const pending=appsScriptDrive()?RecipePhotos.deferredCover(recipe):"";
    const thumbnail=neonCookbook()&&lazy?RecipePhotos.thumbnail(recipe):"";
    const source=pending?"":thumbnail||RecipePhotos.cover(recipe);
    if(source) return `<img src="${Forms.escapeHtml(source)}" alt="${Forms.escapeDisplayText(recipe.title)}" referrerpolicy="no-referrer"${thumbnail?' width="384" height="288"':""}${lazy?' loading="lazy"':""}>`;
    const deferred=pending?` data-photo-path="${Forms.escapeHtml(pending)}" data-photo-recipe="${Forms.escapeHtml(recipe.id)}" data-photo-alt="${Forms.escapeDisplayText(recipe.title)}"${lazy?" data-lazy-photo":""}`:"";
    return `<span class="${fallbackClass}"${deferred}>${Forms.escapeDisplayText(recipe.imageEmoji||"🍽️")}</span>`;
  }
  function dietaryLabels(meatType) { return meatType==="Vegan"?["Vegan","Vegetarian"]:[meatType]; }
  function advancePrepText(recipe,system) {
    const note=typeof recipe.advance_prep_note==="string"?recipe.advance_prep_note.trim():"";
    return Forms.highlightRecipeText(note||"Some steps need to be done hours or a day before cooking. Check the step sections before starting.",system);
  }
  function advancePrepNotice(recipe,system) {
    if(recipe.advance_prep!==true) return "";
    return `<div class="advance-prep-notice" role="note"><strong><span aria-hidden="true">◷</span> Advance prep required</strong><p id="recipe-advance-prep-note">${advancePrepText(recipe,system)}</p></div>`;
  }
  function canToggleFavourite() {
    return !connectingDrive&&(!managedDrive()||!driveSessionExpired());
  }
  function favouriteButton(recipe,selected,{card=false}={}) {
    const title=selected?"Remove from favourites":"Add to favourites";
    const placement=card?" card-favourite":"";
    return `<button type="button" class="button button-ghost favourite-button${placement}" data-favourite-recipe="${Forms.escapeHtml(recipe.id)}" aria-label="Favourite ${Forms.escapeDisplayText(recipe.title)}" aria-pressed="${selected}" title="${title}" ${canToggleFavourite()?"":"disabled"}>${favouriteHeart}${card?"":"Favourite"}</button>`;
  }
  function refreshFavouriteView(button=null) {
    if(isActive("/")&&(favouritesOnly||recipeSort==="favourites-first")) {
      const active=button||document.activeElement;
      const id=active?.dataset?.favouriteRecipe;
      renderDashboard();
      if(id!==undefined) {
        const replacement=[...document.querySelectorAll("[data-favourite-recipe]")].find(item=>item.dataset.favouriteRecipe===id);
        (replacement||document.getElementById("favourites-only")).focus({preventScroll:true});
      } else if(["favourites-only","recipe-sort"].includes(active?.id)) {
        document.getElementById(active.id).focus({preventScroll:true});
      }
      return;
    }
    const favourites=favouriteRecipes();
    const buttons=button?[button]:document.querySelectorAll("[data-favourite-recipe]");
    buttons.forEach(item=>{
      const selected=favourites[item.dataset.favouriteRecipe]===true;
      item.setAttribute("aria-pressed",String(selected));
      item.title=selected?"Remove from favourites":"Add to favourites";
    });
  }
  function bindFavouriteButtons() {
    document.querySelectorAll("[data-favourite-recipe]").forEach(button=>button.addEventListener("click",event=>{
      event.stopPropagation();
      if(!canToggleFavourite()) return;
      const id=button.dataset.favouriteRecipe;
      const selected=favouriteRecipes()[id]!==true;
      if(saveFavourite(id,selected)) refreshFavouriteView(button);
    }));
  }
  function card(r, meatTypeColors, selected=favouriteRecipes()[r.id]===true) {
    const stripeColor=Object.hasOwn(meatTypeColors,r.meat_type)?meatTypeColors[r.meat_type]:"var(--border)";
    const length=formatRecipeLength(Forms.recipeCookMinutes(r));
    const rating=recipeRatingLabel(r);
    const note=typeof r.advance_prep_note==="string"?r.advance_prep_note.trim():"";
    const badge=r.advance_prep===true?`<span class="advance-prep-badge" title="${Forms.escapeDisplayText(note||"Prepare some steps hours or a day before cooking.")}"><span aria-hidden="true">◷</span> Advance prep</span>`:"";
    const spicy=r.spicy===true?`<span class="recipe-card-markers" role="img" aria-label="Spicy" title="Spicy">🌶️</span>`:"";
    return `<article class="card recipe-card" data-id="${Forms.escapeHtml(r.id)}"><div class="meat-type-stripe" style="background:${Forms.escapeHtml(stripeColor)}"></div><div class="card-image">${recipeArtwork(r,"card-placeholder",{lazy:true})}${badge}${favouriteButton(r,selected,{card:true})}</div><div class="card-body"><div class="card-title-row"><h3>${Forms.escapeDisplayText(r.title)}</h3>${rating?`<span class="rating" title="${recipeRatingSource(r)}">${rating}</span>`:""}</div><div class="card-meta">${length?`<span class="time-mention">${length}</span>`:""}<span class="card-diets">${Forms.escapeHtml(r.meat_type)}</span>${spicy}</div></div></article>`;
  }
  function detailStep(step,index,instruction,componentNotes) {
    const number=index+1;
    const time=Forms.formatStepDuration(Forms.stepDurationSeconds(step));
    const duration=time?` <span class="recipe-step-duration">${time}</span>`:"";
    return `<div class="step-item" id="recipe-step-${number}"><div class="step-number">${number}</div><div><strong class="recipe-step-instruction cook-step-instruction">${instruction}</strong>${duration}${componentNotes}</div></div>`;
  }
  function detailIngredient(ingredient,index,system,scale,steps) {
    const name=Forms.escapeDisplayText(ingredient.name);
    const linked=steps?.length>0;
    const tag=linked?"button":"div";
    const toggle=linked
      ? ` type="button" aria-pressed="false" aria-controls="${steps.map(number=>`recipe-step-${number}`).join(" ")}"`
      : "";
    const stepLabel=linked ? `<span class="sr-only">, ${steps.length===1?"step":"steps"} ${steps.join(", ")}</span>` : "";
    const prep=ingredient.prep ? `<small class="ingredient-prep" data-prep-index="${index}">${Forms.highlightRecipeText(ingredient.prep,system)}</small>` : "";
    return `<${tag} class="ingredient-row${linked?" ingredient-step-toggle":""}"${toggle}>
      <span>${name}${prep}</span>
      <strong class="ingredient-amount" data-ingredient-index="${index}">${Forms.escapeDisplayText(RecipeUnits.formatRecipeQuantity(ingredient.quantity,system,scale,ingredient))}</strong>${stepLabel}
    </${tag}>`;
  }
  function ingredientRows(recipe,system,scale,ingredientSteps=new Map()) {
    const groups=new Map();
    const ingredients=Array.isArray(recipe.ingredients)?recipe.ingredients:[];
    ingredients.forEach((ingredient,index)=>{
      const section=Forms.sectionName(ingredient.section);
      const row=detailIngredient(ingredient,index,system,scale,ingredientSteps.get(ingredient));
      groups.set(section,(groups.get(section)||"")+row);
    });
    const hasSections=[...groups.keys()].some(Boolean);
    return [...groups].map(([title,rows])=>{
      return hasSections?`<section class="recipe-ingredient-section"><h3>${Forms.escapeDisplayText(title||"Other ingredients")}</h3>${rows}</section>`:rows;
    }).join("");
  }
  function detailSteps(recipe,system) {
    const ingredients=Array.isArray(recipe.ingredients)?recipe.ingredients:[];
    const permanent=Forms.permanentIngredients();
    const ingredientSteps=new Map();
    const instructions=[];
    const groups=Forms.sectionGroups(recipe.steps);
    const components=Forms.preparedComponents(recipe.steps);
    const hasSections=groups.some(group=>group.title);
    const html=groups.map(group=>{
      const rows=group.items.map(({item,index})=>{
        const linked=Forms.stepIngredients(item,ingredients);
        const prepared=Forms.stepPreparedInputs(item,components,index);
        const output=Forms.stepOutput(item,components,index);
        const action=Forms.stepInstruction(item,[...linked,...prepared],{expandShortActions:true});
        const knownLinks=new Set(linked.map(({ingredient})=>ingredient).filter(Boolean));
        const preparedMentions=output?[...prepared,output]:prepared;
        const used=Forms.mentionedIngredients(action,ingredients,knownLinks,preparedMentions);
        for(const ingredient of used) {
          if(!ingredientSteps.has(ingredient)) ingredientSteps.set(ingredient,[]);
          ingredientSteps.get(ingredient).push(index+1);
        }
        const mentions=[...ingredients,...linked.filter(({ingredient})=>!ingredient),...preparedMentions];
        const componentNotes=[
          ...prepared.map(({name,stepNumber})=>`Uses <strong>${Forms.escapeDisplayText(name)}</strong> from step ${stepNumber}`),
          ...(output?[`Makes <strong>${Forms.escapeDisplayText(output.name)}</strong>`]:[])
        ].map(note=>`<p class="step-component-note">${note}</p>`).join("");
        const instruction=units=>Forms.highlightIngredients(action,mentions,permanent,units);
        instructions.push(instruction);
        return detailStep(item,index,instruction(system),componentNotes);
      }).join("");
      return hasSections?`<section class="recipe-step-section"><h3>${Forms.escapeDisplayText(group.title||"Other steps")}</h3>${rows}</section>`:rows;
    }).join("");
    return {html,ingredientSteps,instructions};
  }
  function unitSwapLabel(recipe) {
    const target=RecipeUnits.recipeSwapTarget(recipe);
    return target==="metric" ? "Show metric units" : target==="imperial" ? "Show imperial units" : "Show original units";
  }
  function renderIngredientCard(recipe,ingredientSteps,locked=false) {
    const settings=Inventory.getSettings();
    const alternate=RecipeUnits.recipeSwapTarget(recipe);
    const system=RecipeUnits.recipeSystem(recipe);
    const servings=RecipeUnits.recipeServings(recipe,settings);
    const scale=RecipeUnits.servingScale(recipe,settings);
    const note=recipeQuantityNote(servings,system);
    const rows=ingredientRows(recipe,system,scale,ingredientSteps);
    return `<div class="card ingredients-card">
      <div class="ingredients-heading">
        <div class="ingredients-title-row">
          <h2>Ingredients</h2>
          <button type="button" class="button button-ghost" id="add-shopping-list" aria-live="polite" ${locked?"disabled":""}>Add to shopping list</button>
        </div>
        <div class="recipe-quantity-controls">
          ${servings?`<div class="recipe-servings-controls">
            <label class="recipe-units-control">Servings
              <input id="recipe-target-servings" class="input recipe-servings-input" type="number" min="1" step="1" value="${servings}" aria-describedby="recipe-units-note">
            </label>
            <button type="button" class="button button-ghost button-icon recipe-servings-reset" id="reset-recipe-servings" aria-label="Reset servings" title="Reset servings" ${RecipeUnits.servingOverride(recipe.id,settings)?"":"hidden"}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4v6h6M3.5 10A9 9 0 1 1 4 16"/></svg>
            </button>
          </div>`:""}
          ${alternate?`<button type="button" class="button button-ghost recipe-unit-swap" id="recipe-unit-swap" aria-describedby="recipe-units-note">${unitSwapLabel(recipe)}</button>`:""}
        </div>
      </div>
      <p class="small recipe-units-note" id="recipe-units-note" ${note?"":"hidden"}>${note}</p>
      <div id="recipe-ingredient-list">${rows}</div>
    </div>`;
  }
  function recipeQuantityNote(servings,system) {
    const notes=[];
    if(!servings) notes.push("Set the recipe’s serving count in Edit to scale quantities.");
    if(system!=="original") notes.push("Converted measurements are approximate.");
    return notes.join(" ");
  }
  function bindRecipeUnits(recipe,instructions) {
    const swap=document.getElementById("recipe-unit-swap");
    const servingInput=document.getElementById("recipe-target-servings");
    const resetServings=document.getElementById("reset-recipe-servings");
    const note=document.getElementById("recipe-units-note");
    const ingredientList=document.getElementById("recipe-ingredient-list");
    const shoppingButton=document.getElementById("add-shopping-list");
    const amounts=ingredientList.querySelectorAll("[data-ingredient-index]");
    function updateAmounts() {
      const settings=Inventory.getSettings();
      const system=RecipeUnits.recipeSystem(recipe);
      const scale=RecipeUnits.servingScale(recipe,settings);
      const servings=RecipeUnits.recipeServings(recipe,settings);
      note.textContent=recipeQuantityNote(servings,system);
      note.hidden=!note.textContent;
      if(swap) swap.textContent=unitSwapLabel(recipe);
      if(servingInput) {
        servingInput.value=servings;
        resetServings.hidden=!RecipeUnits.servingOverride(recipe.id,settings);
      }
      amounts.forEach(amount=>{
        const ingredient=recipe.ingredients[Number(amount.dataset.ingredientIndex)];
        amount.textContent=Forms.displayText(RecipeUnits.formatRecipeQuantity(ingredient.quantity,system,scale,ingredient));
      });
      syncShoppingButton(shoppingButton,ShoppingList.hasRecipe(recipe,servings));
    }
    swap?.addEventListener("click",()=>{
      RecipeUnits.swapSystem(recipe);
      const system=RecipeUnits.recipeSystem(recipe);
      updateAmounts();
      const advancePrep=document.getElementById("recipe-advance-prep-note");
      if(advancePrep) advancePrep.innerHTML=advancePrepText(recipe,system);
      ingredientList.querySelectorAll("[data-prep-index]").forEach(note=>{
        const ingredient=recipe.ingredients[Number(note.dataset.prepIndex)];
        note.innerHTML=Forms.highlightRecipeText(ingredient.prep,system);
      });
      document.querySelectorAll(".recipe-step-instruction").forEach((step,index)=>{
        step.innerHTML=instructions[index](system);
      });
    });
    function saveServings(value) {
      try { RecipeUnits.saveServingOverride(recipe.id,value); }
      catch { toast("Could not save servings."); }
      updateAmounts();
    }
    servingInput?.addEventListener("change",()=>{
      if(!servingInput.reportValidity()) return;
      if(servingInput.value&&!RecipeUnits.servingCount(servingInput.value)) {
        toast("Enter a whole number above zero.");
        return;
      }
      saveServings(servingInput.value);
    });
    resetServings?.addEventListener("click",()=>{
      saveServings(null);
      servingInput.focus();
    });
    syncShoppingButton(shoppingButton,ShoppingList.hasRecipe(recipe));
  }
  function bindIngredientSteps() {
    const buttons=document.querySelectorAll(".ingredient-step-toggle");
    const steps=document.querySelectorAll(".steps-card .step-item");
    let selected=null,hovered=null,focused=null;
    function updateHighlights() {
      const preview=(hovered||focused)?.getAttribute("aria-controls").split(" ")||[];
      const selection=selected?.getAttribute("aria-controls").split(" ")||[];
      steps.forEach(step=>{
        step.classList.toggle("is-ingredient-preview",preview.includes(step.id));
        step.classList.toggle("is-ingredient-selected",selection.includes(step.id));
      });
    }
    buttons.forEach(button=>{
      button.addEventListener("pointerenter",event=>{
        if(event.pointerType!=="mouse") return;
        hovered=button;
        updateHighlights();
      });
      button.addEventListener("pointerleave",()=>{
        if(hovered!==button) return;
        hovered=null;
        updateHighlights();
      });
      button.addEventListener("focus",()=>{
        if(!button.matches(":focus-visible")) return;
        focused=button;
        updateHighlights();
      });
      button.addEventListener("blur",()=>{
        if(focused!==button) return;
        focused=null;
        updateHighlights();
      });
      button.addEventListener("click",()=>{
        selected?.setAttribute("aria-pressed","false");
        selected=selected===button?null:button;
        selected?.setAttribute("aria-pressed","true");
        updateHighlights();
      });
    });
  }
  function syncShoppingButton(button,added) {
    button.innerHTML=added?'Added <span aria-hidden="true">✓</span>':"Add to shopping list";
    button.classList.toggle("is-added",added);
    button.title=added?"Open shopping list":"Add to shopping list";
    button.setAttribute("aria-label",added?"Added to shopping list. Open shopping list":"Add to shopping list");
  }
  function personalRecipeRating(recipe) {
    const vote=recipe.myRating;
    return Number.isInteger(vote)&&vote>=1&&vote<=5 ? vote : 0;
  }
  function recipeRating(recipe) {
    const personal=personalRecipeRating(recipe);
    if(personal) return personal;
    const rating=Number(recipe.rating);
    return Number.isInteger(rating*2)&&rating>=1&&rating<=5 ? rating : 0;
  }
  function recipeRatingLabel(recipe) {
    const rating=recipeRating(recipe);
    const count=recipe.ratingCount;
    const showCount=!personalRecipeRating(recipe)&&Number.isSafeInteger(count)&&count>0;
    return rating ? `★ ${rating}${showCount?` (${count})`:""}` : "";
  }
  function recipeRatingSource(recipe) {
    if(personalRecipeRating(recipe)) return "Your rating";
    return recipeRating(recipe)?"Average rating":"";
  }
  function selectedRecipeRating(recipe) {
    return pendingRatings.get(recipe.id)??personalRecipeRating(recipe);
  }
  function renderRecipeRating(recipe,locked=false) {
    const current=selectedRecipeRating(recipe);
    const busy=pendingRatings.has(recipe.id);
    return `<span class="tag" id="recipe-rating-summary" title="${recipeRatingSource(recipe)}">${recipeRatingLabel(recipe)||"Not rated"}</span>
    ${locked?"":`<div class="recipe-rating-control" id="recipe-rating" role="radiogroup" aria-label="Your rating" data-recipe-id="${Forms.escapeHtml(recipe.id)}">
      ${[1,2,3,4,5].map(rating=>`<button type="button" class="recipe-rating-star" role="radio" data-rating="${rating}" data-filled="${rating<=current}" aria-checked="${rating===current}" aria-label="Rate ${rating} out of 5 stars" title="Rate ${rating} out of 5 stars" tabindex="${rating===(current||1)?0:-1}">${rating<=current?"★":"☆"}</button>`).join("")}
      <span class="sr-only" id="recipe-rating-status" aria-live="polite">${busy?"Saving rating…":current?`${current} out of 5 stars`:"You haven’t rated this recipe"}</span>
    </div>`}`;
  }
  function setRatingControls(recipe) {
    const group=document.getElementById("recipe-rating");
    if(group?.dataset.recipeId!==recipe.id) return;
    const current=selectedRecipeRating(recipe);
    const busy=pendingRatings.has(recipe.id);
    const locked=recipeWritePending(recipe.id)||submittedRecipeDrafts.has(recipe.id)||!RecipeService.canRateRecipe(recipe);
    group.querySelectorAll("[data-rating]").forEach(button=>{
      const rating=Number(button.dataset.rating);
      button.dataset.filled=String(rating<=current);
      button.textContent=rating<=current?"★":"☆";
      button.setAttribute("aria-checked",String(rating===current));
      button.tabIndex=rating===(current||1)?0:-1;
      button.disabled=locked;
    });
    const summary=document.getElementById("recipe-rating-summary");
    summary.textContent=recipeRatingLabel(recipe)||"Not rated";
    summary.title=recipeRatingSource(recipe);
    document.getElementById("recipe-rating-status").textContent=busy?"Saving rating…":current?`${current} out of 5 stars`:"You haven’t rated this recipe";
    const edit=document.getElementById("edit-detail");
    if(edit) edit.disabled=busy;
  }
  function bindRecipeRating(id) {
    const group=document.getElementById("recipe-rating");
    if(!group) return;
    const buttons=[...group.querySelectorAll("[data-rating]")];
    async function rate(rating) {
      const recipe=recipes.find(item=>item.id===id);
      if(!recipe||!RecipeService.canRateRecipe(recipe)) return;
      if(managedDrive()&&driveSessionExpired()) { toast(sessionExpiredMessage()); return; }
      if(rating<1||rating>5||!Number.isInteger(rating)||rating===selectedRecipeRating(recipe)) return;
      if(recipeWritePending(id)||submittedRecipeDrafts.has(id)) { toast("Finish saving the recipe before rating it."); return; }
      if(connectingDrive) { toast(neonCookbook()?"Wait for the cookbook connection, then try again.":"Wait for Google Drive to finish connecting, then try again."); return; }
      if(refreshingApp) return;
      const busy=pendingRatings.has(id);
      pendingRatings.set(id,rating);
      setRatingControls(recipe);
      if(busy) return;

      const authorization=managedAuthorization;
      let savingRating,message;
      try {
        // Keep writes in order and skip any selections replaced while a write was in flight.
        do {
          savingRating=pendingRatings.get(id);
          try {
            rememberSavedRecipe(await RecipeService.rate(id,savingRating));
            message="Rating saved.";
          } catch(error) {
            if(error?.reason==="driveSessionChanged") {
              message=error.message;
              break;
            }
            if(managedAuthorization?.token!==authorization?.token) {
              message="The cookbook connection changed before the rating finished. Check the saved rating before trying again.";
              break;
            }
            if(error?.recipeSaved&&error.savedRecipe) {
              rememberSavedRecipe(error.savedRecipe);
              message=error.reason==="recipeCacheWriteFailed"
                ? "Rating saved to Google Drive, but the browser copy could not be updated. Reload the cookbook."
                : error.message;
            } else message=driveConnected ? `Could not save your rating. ${driveErrorMessage(error)}` : "Could not save your rating. Try again.";
            void reconcileContributorError(error,authorization);
            const status=driveErrorStatus(error);
            // A timed-out request may still be writing to Drive.
            if(error?.reason==="driveRequestTimeout"||status===401||status===403) break;
          }
        } while(pendingRatings.get(id)!==savingRating);
        toast(message);
      } finally {
        pendingRatings.delete(id);
        const saved=recipes.find(item=>item.id===id);
        if(saved) setRatingControls(saved);
        refreshDashboardIfVisible();
      }
    }
    buttons.forEach(button=>{
      button.addEventListener("click",()=>rate(Number(button.dataset.rating)));
      button.addEventListener("keydown",event=>{
        const key=event.key;
        if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End"].includes(key)) return;
        event.preventDefault();
        if(button.disabled) return;
        const index=Number(button.dataset.rating)-1;
        const next=key==="Home"?0:key==="End"?4:(index+(["ArrowRight","ArrowUp"].includes(key)?1:4))%5;
        buttons[next].focus();
        void rate(next+1);
      });
    });
  }
  function renderSubmittedRecipeDrafts() {
    if(!submittedRecipeDrafts.size) return "";
    return `<section class="recipe-save-status recipe-save-drafts" aria-labelledby="recipe-save-drafts-heading">
      <h2 id="recipe-save-drafts-heading">Recipe drafts</h2>
      <ul>${[...submittedRecipeDrafts].map(([id,{recipe,error,attemptId,publicationPending}])=>{
        const routeId=encodeURIComponent(id);
        const status=publicationPending?"Publication pending":attemptId?"Save not confirmed":error?"Save needs attention":pendingRecipeSaves.get(id)?.status||"Saving…";
        return `<li><a href="#/recipe/${routeId}">${Forms.escapeDisplayText(recipe.title)}</a> <span id="recipe-draft-status-${routeId}">${status}</span></li>`;
      }).join("")}</ul>
    </section>`;
  }
  function renderPendingReview() {
    if(!publicCatalogMode()||!driveConnected) return "";
    const pending=recipes.filter(recipe=>recipe.pending===true);
    if(!pending.length) return "";
    return `<section class="card recipe-save-status recipe-save-drafts" aria-labelledby="pending-review-heading">
      <h2 id="pending-review-heading">Pending review</h2>
      <ul>${pending.map(recipe=>`<li><a href="#/recipe/${encodeURIComponent(recipe.id)}">${Forms.escapeDisplayText(recipe.title)}</a></li>`).join("")}</ul>
    </section>`;
  }
  function canRetryRecipeUpload(id,draft) {
    if(!driveConnected||driveSessionExpired()||!canAddRecipe()) return false;
    if(!draft) return RecipeService.canUploadDeviceOnlyRecipe(id);
    const saved=recipes.find(recipe=>recipe.id===id);
    return !saved||canModifyRecipe(saved);
  }
  function renderRecipeSyncStatus(id,deviceOnly,draft) {
    const ready=canRetryRecipeUpload(id,draft);
    const reader=managedAuthorization?.actor.role==="reader"&&!driveSessionExpired();
    const connect=!draft&&!reader&&!ready;
    const {error,attemptId,publicationPending}=draft||deviceUploadErrors.get(id)||{};
    const retryLabel=publicationPending?"Retry publication":attemptId?"Check upload":"Retry upload";
    const uploadLabel=ready?retryLabel:managedDrive()?"Sign in to upload":"Connect Drive to upload";
    const disabled=signInBusy()||recipeWritePending(id);
    return `<section class="recipe-save-status recipe-sync-status" aria-labelledby="recipe-sync-heading">
      <div class="recipe-sync-description">
        <svg class="recipe-sync-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 3 18 18M20.5 16a4 4 0 0 0-2.5-7h-1a6 6 0 0 0-9.4-3.1M5.2 9a4 4 0 0 0 .8 8h11"/></svg>
        <div>
          <h2 id="recipe-sync-heading">${publicationPending?"Publication pending":attemptId?"Save not confirmed":deviceOnly?"Only on this device":"Changes not uploaded"}</h2>
          ${error?`<p role="alert">${Forms.escapeDisplayText(error)}</p>`:""}
          ${reader?"<p>Ask a cookbook admin for contributor access to upload this recipe.</p>":""}
        </div>
      </div>
      ${ready||connect||draft?`<div class="recipe-sync-actions">
        ${ready||connect?`<button type="button" class="button button-ghost" id="recipe-upload" ${connect?"data-recipe-upload-connect":""} ${disabled?"disabled":""}>${uploadLabel}</button>`:""}
        ${draft?'<button type="button" class="button button-ghost" id="discard-recipe-draft">Discard draft</button>':""}
      </div>`:""}
    </section>`;
  }
  function renderDetail(id) {
    const saved=recipes.find(x=>x.id===id);
    const draft=submittedRecipeDrafts.get(id);
    const r=draft?.recipe||saved;
    if(!r){renderMissingRecipe();return;}
    const canModify=saved?canModifyRecipe(saved):Boolean(draft&&canAddRecipe());
    const locked=Boolean(draft);
    const saving=pendingRecipeSaves.get(id);
    const entryMode=history.state?.recipeEntryMode;
    const author=managedAuthorization?.actor.role==="admin"&&canManageCookbook()&&typeof saved?.author==="string"?saved.author.trim():"";
    const pendingReview=publicCatalogMode()&&saved?.pending===true;
    const deviceOnly=Boolean(saved&&!saved.pending&&RecipeService.isDeviceOnlyRecipe(id));
    const showSyncStatus=draft?draft.uploadFailed:deviceOnly&&!saving;
    const canPublish=pendingReview&&!locked&&RecipeService.canManageCookbook()&&typeof saved.pendingRevision==="string";
    const cuisine=Inventory.originName(r.origin,cuisineOptions());
    const potCount=recipePotCount(r);
    const length=formatRecipeLength(Forms.recipeCookMinutes(r));
    const photo=RecipePhotos.cover(r)||(appsScriptDrive()&&RecipePhotos.deferredCover(r));
    const system=RecipeUnits.recipeSystem(r);
    const steps=detailSteps(r,system);
    app.innerHTML=shell(`<main class="main recipe-detail-page">
      <div class="detail-header">
        <button class="button button-ghost recipe-back" id="back-detail" aria-label="Back to recipes">
          <span aria-hidden="true">←</span><span class="recipe-back-label">Recipes</span>
        </button>
        <div class="detail-actions">
          ${saved?favouriteButton(r,favouriteRecipes()[id]===true):""}
          ${canPublish?`<button type="button" class="button button-primary" id="publish-recipe" ${recipeWritePending(id)?"disabled":""}>Publish recipe</button>`:""}
          ${(entryMode==="manual"||entryMode==="import")&&canAddRecipe()?`<a class="button button-ghost" id="add-another-recipe" href="#/add/${entryMode}">Add another recipe</a>`:""}
          <button class="button button-ghost" id="edit-detail" ${recipeWritePending(id)||!canModify?"hidden":""} ${pendingRatings.has(id)?"disabled":""}>${draft?.error?"Edit draft":"Edit"}</button>
        </div>
      </div>
      ${showSyncStatus?renderRecipeSyncStatus(id,deviceOnly,draft):draft?.error?`<section class="recipe-save-status" data-state="error" aria-label="Recipe draft">
        <p role="alert">${Forms.escapeDisplayText(draft.error)}</p>
        <p>Your submitted draft is available here, including its photos.</p>
        <button type="button" class="button button-ghost" id="discard-recipe-draft">Discard draft</button>
      </section>`:""}
      ${saving?`<div class="recipe-save-status recipe-save-pending" role="status"><span class="save-spinner" aria-hidden="true"></span><span id="recipe-save-pending">${saving.status}</span></div>`:""}
      ${pendingReview?'<p class="recipe-save-status" role="status">Pending review. Visitors will see this version after it is approved and published.</p>':""}
      <header class="card recipe-overview ${photo?"with-photo":""}">
        <div class="recipe-summary">
          ${photo?"":`<span class="recipe-mark" aria-hidden="true">${Forms.escapeDisplayText(r.imageEmoji||"🍽️")}</span>`}
          <div class="recipe-summary-text">
            <h1 id="recipe-detail-title" tabindex="-1">${Forms.escapeDisplayText(r.title)}</h1>
            <div class="recipe-facts">
              <span class="tag">${Forms.escapeDisplayText(CookbookSettings.categoryName(r.category))}</span>
              ${length?`<span class="tag time-mention">${length}</span>`:""}
              <span class="tag">${Forms.escapeDisplayText(cuisine)}</span>
              <span class="tag">${Forms.escapeHtml(r.meat_type)}</span>
              ${potCount===null?"":`<span class="tag">${potCount} ${potCount===1?"pot":"pots"}</span>`}
              ${renderRecipeRating(r,locked||recipeWritePending(id)||!RecipeService.canRateRecipe(r))}
            </div>
            ${author?`<p class="recipe-author">Created by ${Forms.escapeHtml(author)}</p>`:""}
            ${advancePrepNotice(r,system)}
          </div>
        </div>
        <div class="recipe-cook-action">
          <button class="button button-primary recipe-cook-button" id="cook-detail" ${locked?"disabled":""}>Start coooking</button>
        </div>
        ${photo?`<div class="gallery">${recipeArtwork(r,"recipe-mark")}</div>`:""}
      </header>
      <div class="recipe-detail-content${steps.html?"":" prep-only"}">
        ${renderIngredientCard(r,steps.ingredientSteps,locked)}
        ${steps.html?`<section class="card steps-card">
          <h2>Steps</h2>
          ${steps.html}
        </section>`:""}
      </div>
    </main>`);
    bindShell(draft?.error?"draft":"recipe");
    bindRecipeRating(id);
    bindFavouriteButtons();
    document.getElementById("publish-recipe")?.addEventListener("click",event=>void publishReviewedRecipe(saved,event.currentTarget));
    document.getElementById("recipe-upload")?.addEventListener("click",()=>void retryRecipeUpload(id));
    bindRecipeUnits(r,steps.instructions);
    bindIngredientSteps();
    document.getElementById("add-shopping-list").addEventListener("click",event=>{
      if(locked) return;
      try {
        if(ShoppingList.hasRecipe(r)) { navigate("#/shopping-list"); return; }
        ShoppingList.setRecipe(r,RecipeUnits.recipeServings(r));
        syncShoppingButton(event.currentTarget,true);
      } catch { toast("Could not save your shopping list in this browser."); }
    });
    document.getElementById("back-detail").addEventListener("click",()=>location.hash="#/");
    document.getElementById("edit-detail").addEventListener("click",()=>location.hash=`#/recipe/${encodeURIComponent(id)}/edit`);
    document.getElementById("discard-recipe-draft")?.addEventListener("click",()=>{
      if(!confirm("Discard this recipe draft?")) return;
      submittedRecipeDrafts.delete(id);
      syncDraftWarning();
      if(saved) route();
      else location.hash="#/";
    });
    const cookButton=document.getElementById("cook-detail");
    cookButton.addEventListener("click",()=>{
      if(locked) return;
      history.pushState({fromRecipeDetail:id},"",`#/cook/${encodeURIComponent(id)}`);
      route();
    });
    const stickyTop=document.querySelector(".navbar").offsetHeight+document.querySelector(".detail-header").offsetHeight;
    if("IntersectionObserver" in window) {
      cookActionObserver=new IntersectionObserver(([entry])=>{
        cookButton.classList.toggle("is-docked",entry.boundingClientRect.top<(entry.rootBounds?.top??stickyTop));
      },{rootMargin:`-${stickyTop}px 0px 0px 0px`,threshold:1});
      cookActionObserver.observe(cookButton.parentElement);
    }
  }
  async function publishReviewedRecipe(recipe,button) {
    if(anyRecipeWritePending()||savingSettings||pendingRatings.has(recipe.id)) return;
    if(driveSessionExpired()) { toast(sessionExpiredMessage()); return; }
    if(!confirm(`Publish “${Forms.displayText(recipe.title)}” to the public cookbook?`)) return;
    publishingOrDeletingRecipeId=recipe.id;
    syncDraftWarning();
    button.disabled=true;
    try {
      const published=await RecipeService.publishRecipe(recipe);
      rememberSavedRecipe(published);
      toast("Recipe approved and available in the public cookbook.");
    } catch(error) {
      toast(`Could not publish the recipe. ${driveErrorMessage(error)}`);
      void reconcileContributorError(error);
      if(driveErrorStatus(error)===409) {
        try { recipes=await RecipeService.list(); }
        catch { toast("Reload the cookbook to see the latest draft."); }
      }
    } finally {
      publishingOrDeletingRecipeId=null;
      syncDraftWarning();
      void flushCookbookSave();
      if(button.isConnected) { button.disabled=false; route(); }
      else refreshDashboardIfVisible();
    }
  }
  function renderEditor(recipe,draft) {
    const cuisineNames=cuisineOptions();
    const savedRecipe=recipes.find(item=>item.id===recipe.id)??null;
    if(draft) recipe={...recipe,spicy:recipe.spicy??savedRecipe?.spicy};
    app.innerHTML=shell(`<main class="main recipe-editor-page">
      <header class="recipe-editor-header">
        <div class="recipe-editor-summary">
          <div class="recipe-editor-heading">
            <h1>${draft?"Edit recipe draft":"Edit Recipe"}</h1>
            ${draft?"":`<button type="button" class="icon-button" id="delete-recipe" aria-label="Delete recipe" title="Delete recipe">
              ${Forms.deleteIcon}
            </button>`}
          </div>
          <p class="recipe-editor-title" hidden></p>
        </div>
        ${Forms.renderEditorActions()}
      </header>
      ${draft?.error?`<p class="recipe-save-status" data-state="error">${Forms.escapeDisplayText(draft.error)}</p>`:""}
      ${Forms.renderEditor(recipe,cuisineNames)}
    </main>`);
    bindShell(()=>!driveSessionExpired()&&(savedRecipe?canModifyRecipe(savedRecipe):canAddRecipe())?"editor":"access");
    const form=document.getElementById("recipe-form");
    const isDirty=Forms.bindEditor(recipe,{
      ...(draft?{savedRecipe}:{}),
      onCancel:()=>navigate(`#/recipe/${encodeURIComponent(recipe.id)}`),
      onSave:(out,isCurrent,editingId)=>saveAndOpen(out,"Recipe saved",form,{
        isCurrent,editingId:draft?draft.editingId:editingId,recoveryId:draft?recipe.id:undefined
      }),
      onDraftStateChange:syncDraftWarning
    });
    watchDraft(isDirty);
    if(!draft) bindRecipeDelete(recipe,form,isDirty);
  }
  function bindRecipeDelete(recipe,form,isDirty) {
    const button=document.getElementById("delete-recipe");
    const editor=form.closest(".recipe-editor-page");
    const header=editor.querySelector(".recipe-editor-header");
    const saveButton=header.querySelector("[data-save-recipe]");
    const status=editor.querySelector("#recipe-save-status");
    const withdrawing=publicCatalogMode()&&recipe.pending===true;
    if(withdrawing) {
      button.setAttribute("aria-label","Withdraw draft");
      button.title="Withdraw draft";
    }
    button.addEventListener("click",async()=>{
      if(!canModifyRecipe(recipe)) {
        toast(editPermissionMessage());
        return;
      }
      if(form.inert || saveButton.disabled) return;
      if(anyRecipeWritePending()||savingSettings||pendingRatings.has(recipe.id)) {
        toast("Wait for the current save to finish, then delete the recipe.");
        return;
      }
      if(connectingDrive) { toast(neonCookbook()?"Wait for the cookbook connection, then try again.":"Wait for Google Drive to finish connecting, then try again."); return; }
      if(driveSessionExpired()) { toast(sessionExpiredMessage()); return; }
      const warnings=[withdrawing?`Withdraw the draft for “${Forms.displayText(recipe.title)}”?`:`Are you sure you want to delete “${Forms.displayText(recipe.title)}”?`];
      if(driveConnected&&!withdrawing) warnings.push(neonCookbook()
        ?"This removes the recipe from the shared cookbook."
        :"This removes the recipe from the shared Google Drive collection.");
      if(isDirty()) warnings.push("Your unsaved changes will also be lost.");
      if(!confirm(warnings.join("\n\n"))) return;
      const startHash=location.hash;
      const authorization=managedAuthorization;
      publishingOrDeletingRecipeId=recipe.id;
      header.inert=form.inert=true;
      syncDraftWarning();
      status.dataset.state="deleting";
      status.setAttribute("role","status");
      status.setAttribute("aria-live","polite");
      status.textContent=withdrawing?"Withdrawing draft…":"Deleting recipe…";
      status.hidden=false;
      status.scrollIntoView?.({block:"nearest"});
      let restored;
      try {
        restored=await RecipeService.remove(recipe.id,{
          pendingRevision:withdrawing?(recipe.pendingRevision??""):null,
          ...(neonCookbook()&&{contentVersion:recipe.contentVersion})
        });
      } catch(error) {
        header.inert=form.inert=false;
        let message;
        if(error?.reason==="catalogRefreshFailed") {
          message="The recipe was removed from Google Drive. Choose Delete recipe again to update the public cookbook.";
        } else if(error?.reason==="recipeRemovalUnconfirmed") {
          message=withdrawing?"Could not confirm the withdrawal. Reload the cookbook to check the draft."
            :"Could not confirm the deletion. Wait a moment, then try again.";
        } else {
          message=`${withdrawing?"Could not withdraw the draft.":"Could not delete the recipe."} ${driveErrorMessage(error)}`;
        }
        if(editor.isConnected&&location.hash===startHash) {
          status.dataset.state="error";
          status.setAttribute("role","alert");
          status.setAttribute("aria-live","assertive");
          status.textContent=Forms.displayText(message);
          if(button.isConnected) button.focus({preventScroll:true});
          status.scrollIntoView?.({block:"nearest"});
        } else toast(message);
        void reconcileContributorError(error,authorization);
        return;
      } finally {
        publishingOrDeletingRecipeId=null;
        syncDraftWarning();
        void flushCookbookSave();
      }
      if(restored) rememberSavedRecipe(restored);
      else {
        if(!withdrawing) {
          try { Inventory.removeCookedRecipe(recipe.id); }
          catch { toast("Recipe deleted, but cooking history could not be updated."); }
        }
        recipes=recipes.filter(item=>item.id!==recipe.id);
      }
      toast(withdrawing?"Draft withdrawn.":"Recipe deleted");
      if(editor.isConnected&&location.hash===startHash) {
        watchDraft();
        location.hash="#/";
      } else refreshRecipeSaveView(`#/recipe/${encodeURIComponent(recipe.id)}`);
    });
  }
  function addGoogleButtonLabel() {
    if(connectingDrive||managedAuthorization) return driveButtonLabel();
    return "Continue with Google";
  }
  function renderAddRecipeAccess() {
    const reader=publicCatalogReader()||(driveConnected&&managedAuthorization?.actor.role==="reader");
    app.innerHTML=shell(`<main class="main recipe-editor-page add-recipe-page">
      <header class="recipe-editor-header"><h1>Add Recipe</h1></header>
      <section class="card recipe-save-status">
        <p>${appsScriptDrive()?(reader?"Ask a cookbook admin to add you as a contributor.":"Sign in with Google, then ask a cookbook admin for contributor access."):(reader?"Your account has read-only access. Ask a cookbook admin for contributor access.":"Sign in with an approved Google account to add a recipe.")}</p>
        ${reader?"":`<button type="button" class="button button-primary" id="add-google-auth" ${signInBusy()?"disabled":""}>${addGoogleButtonLabel()}</button>`}
        <a class="button button-ghost" href="#/">Back to recipes</a>
      </section>
    </main>`);
    bindShell("access");
    document.getElementById("add-google-auth")?.addEventListener("click",connectDrive);
  }
  function renderAddRecipe(startManual) {
    const cuisineNames=cuisineOptions();
    app.innerHTML=shell(`<main class="main recipe-editor-page add-recipe-page">
      <header class="recipe-editor-header">
        <div class="recipe-editor-summary">
          <h1 id="add-recipe-heading" tabindex="-1">Add Recipe</h1>
          <p class="recipe-editor-title" hidden></p>
        </div>
        ${Forms.renderEditorActions()}
      </header>
      <div id="recipe-import-panel">${RecipeImport.render(recipes)}</div>
      <button type="button" class="button add-recipe-alternative" id="recipe-entry-method" aria-controls="recipe-import-panel recipe-manual-panel">Enter manually</button>
      <div id="recipe-manual-panel" hidden>${Forms.renderEditor(null,cuisineNames)}</div>
    </main>`);
    const heading=document.getElementById("add-recipe-heading");
    const editorActions=document.getElementById("recipe-editor-actions");
    const methodButton=document.getElementById("recipe-entry-method");
    const importPanel=document.getElementById("recipe-import-panel");
    const manualPanel=document.getElementById("recipe-manual-panel");
    const manualForm=document.getElementById("recipe-form");
    const importForm=document.getElementById("import-recipe-form");
    bindShell(()=>{
      if(!canAddRecipe()) return "access";
      return manualPanel.hidden?"import":"manual";
    });

    function showMethod(manual) {
      editorActions.hidden=!manual;
      importPanel.hidden=manual;
      manualPanel.hidden=!manual;
      methodButton.textContent=manual ? "Use recipe prompt" : "Enter manually";
    }

    showMethod(startManual);
    methodButton.addEventListener("click",()=>{
      const manual=manualPanel.hidden;
      showMethod(manual);
      renderedHash=manual ? "#/add/manual" : "#/add";
      history.replaceState(history.state,"",renderedHash);
      heading.focus();
    });

    const manualDirty=Forms.bindEditor(null,{
      onCancel:()=>navigate("#/"),
      onSave:(recipe,isCurrent,editingId)=>saveAndOpen(recipe,"Recipe saved",manualForm,{
        isCurrent:()=>isCurrent()&&!manualPanel.hidden&&!importDirty(),editingId,recipeEntryMode:"manual"
      }),
      onDraftStateChange:syncDraftWarning
    });
    const importDirty=RecipeImport.bind(
      (recipe,isCurrent,editingId)=>saveAndOpen(recipe,"Recipe imported",importForm,{
        isCurrent:()=>isCurrent()&&!importPanel.hidden&&!manualDirty(),editingId,recipeEntryMode:"import"
      }),
      toast,syncDraftWarning,()=>recipes
    );
    watchDraft(()=>manualDirty() || importDirty());
  }
  function renderShoppingList() {
    app.innerHTML=shell(ShoppingList.render(recipes));
    bindShell("shopping");
    ShoppingList.bind(recipes,{toast});
  }
  function helpCard(title,content) {
    return `<section class="card help-card"><h2>${title}</h2>${content}</section>`;
  }
  function helpTopicContent(topic,{shortcuts=false}={}) {
    switch(topic) {
      case "home":
        return helpCard("Finding recipes",`<p>Search by recipe name, cuisine, or category. Open <strong>Filters</strong> to narrow results by time, rating, or other details. Use <strong>Clear filters</strong> to remove the selected filters. Choose a heart on a recipe to save it to your favourites. Turn on <strong>Favourites</strong> to see those recipes together, or change the sort order within each category.</p>
          <p>Switch between <strong>Grid view</strong> and <strong>List view</strong> next to the search box. Select a recipe to see its ingredients and steps.</p>
          ${canAddRecipe()?"<p>Choose <strong>Add Recipe</strong> to import a recipe or enter one manually.</p>":""}
          ${appInstall?.available()?'<button class="button button-ghost" type="button" data-install-entry aria-haspopup="dialog">Add to Home Screen</button>':""}`);
      case "recipe":
        return helpCard("Reading a recipe",`<p>When available, adjust <strong>Servings</strong> to scale ingredient quantities or use the units button to change how amounts are displayed.</p>
          <p>Select an ingredient to highlight the steps that use it. Choose <strong>Add to shopping list</strong> to add amounts for the current servings, or <strong>Start coooking</strong> to follow the steps one at a time.</p>`);
      case "draft":
        return canAddRecipe()?helpCard("Recovering a recipe draft",`<p>Choose <strong>Edit draft</strong> to reopen your submitted changes and photos. Review the error before trying <strong>Save Recipe</strong> again.</p>`):helpTopicContent("access");
      case "shopping":
        return helpCard("Using the shopping list",`<p>Search for recipes to add and adjust their servings. The list combines compatible ingredient amounts and saves in this browser.</p>
          <p>Check off items as you shop. Use <strong>Show relevant recipe</strong> to see which recipes use each ingredient. Choose <strong>Copy list</strong> for unchecked items or <strong>Print</strong> for a paper list.</p>`);
      case "cooking":
        return helpCard("Coooking mode",`<p>Check off prep tasks, then choose <strong>Next</strong> to begin coooking. Each step shows its ingredients when they’re linked to the instructions.</p>
          <p>On a timed step, tap the timer to start or pause it. Adjust the countdown with the minute and second buttons. Use <strong>Screen awake</strong> to keep the screen on when supported.</p>
          <p>Choose <strong>Finish</strong> at the end to record the recipe in coooking history on this device.</p>`);
      case "settings": {
        const preferenceScope=!managedDrive()?"Your preferences are saved in this browser."
          :managedAuthorization&&!driveSessionExpired()?"Changes sync to your Google account."
          :"Sign in with Google to sync your preferences across devices.";
        return helpCard("Your preferences",`<p>Set your default units and servings, change the background, or customize how ingredients, times, and temperatures are highlighted.</p>
          <p>${preferenceScope}</p>`)
          +(canManageContributors()?helpCard("Contributors",`<p>Ask the person to sign in with Google. Find them under <strong>Signed-in readers</strong> and choose <strong>Add as contributor</strong>. Ask them to reload the cookbook. Use <strong>Remove</strong> to revoke contributor access.</p>`):"")
          +(canManageCookbook()?helpCard("Shared cookbook settings",`<p>Open <strong>Cookbook</strong> at the bottom of Settings to manage categories and meat type colors. Drag category handles or use the arrow keys to reorder them on Home.</p>`):"");
      }
      case "import":
        return helpCard("Import a recipe with AI",`<ol>
          <li>Select <strong>Copy prompt</strong> and send it to your AI tool with the recipe link, text, or photos. If clipboard access is unavailable, copy the selected prompt and choose <strong>I’ve copied the prompt</strong>.</li>
          <li>Copy the complete JSON from the reply and choose <strong>Paste output</strong>. Use <strong>Paste manually or upload a file</strong> if needed, or <strong>I already have JSON</strong> to skip the prompt.</li>
          <li>Check ingredient amounts, servings, and timing against the source. Add photos if you like, then select <strong>Import recipe</strong>. Correct any JSON errors and try again. The recipe opens while it saves.</li>
        </ol>${shortcuts?'<a class="button button-ghost" href="#/add">Open recipe import</a>':""}`);
      case "manual":
      case "editor":
        return helpCard(topic==="manual"?"Add a recipe manually":"Editing a recipe",`<ul>
          <li>Set the original servings so quantities can scale. Record waits like overnight marinating under <strong>Requires advance prep</strong>.</li>
          <li>Give ingredients a quantity and unit, such as <em>200 g</em>. Add prep notes for the coooking checklist and use section names to group ingredients.</li>
          <li>Set the cooking time to the total elapsed time, counting overlapping work once. Set a timer for any step that needs a countdown. Use <strong>Choose ingredients</strong> to link ingredients. If a step makes a component you’ll use later, name it in <strong>Prepares (optional)</strong> and link it from the later step.</li>
          <li>Upload, paste, or link a photo under <strong>Photos</strong>, then choose <strong>Save Recipe</strong>.</li>
        </ul>${shortcuts?'<a class="button button-ghost" href="#/add/manual">Enter a recipe manually</a>':""}`);
      case "access":
        return helpCard("Recipe access",appsScriptDrive()?`<p>Sign in with Google and ask a cookbook admin for contributor access.</p>`:`<p>To change the shared cookbook, sign in with an account that has permission to edit it.</p>`);
    }
  }
  function openHelp(topic) {
    const dialog=document.getElementById("help-dialog");
    document.getElementById("help-dialog-content").innerHTML=helpTopicContent(topic);
    dialog.querySelector("[data-install-entry]")?.addEventListener("click",()=>appInstall.open());
    dialog.showModal();
  }
  function renderHelp() {
    const topics=["home","recipe","shopping","cooking","settings"];
    if(canAddRecipe()) topics.push("import","manual");
    app.innerHTML=shell(`<main class="main help-page">
      <h1>Help</h1>
      ${topics.map(topic=>helpTopicContent(topic,{shortcuts:true})).join("")}
    </main>`);
    bindShell();
  }
  function categorySettingRow(name="") {
    return `<div class="cookbook-category-row"${name?"":" data-new-category"}>
      <button type="button" class="category-drag-handle" data-category-drag draggable="true" aria-label="Reorder ${Forms.escapeDisplayText(name||"new category")}" aria-describedby="category-reorder-help" title="Reorder category">⋮⋮</button>
      <input class="input cookbook-category-name" value="${Forms.escapeHtml(name)}" placeholder="Category name" aria-label="Category name" maxlength="80" required>
      <button type="button" class="icon-button" data-remove-category aria-label="${Forms.escapeDisplayText(name?`Remove ${name} category option`:"Remove category option")}" title="Remove category option">
        ${Forms.deleteIcon}
      </button>
    </div>`;
  }
  function meatTypeColorRow(name,color) {
    const label=Forms.escapeDisplayText(name);
    return `<label class="meat-type-color-row">
      <span>${label}</span>
      <input type="color" class="meat-type-color" data-meat-type="${label}" value="${Forms.escapeHtml(color)}" aria-label="${label} color">
    </label>`;
  }
  function renderCookbookSettings(cookbook) {
    return `<section class="card settings-card" id="cookbook-settings" aria-labelledby="cookbook-settings-heading">
      <h2 id="cookbook-settings-heading">Cookbook</h2>
      <p class="settings-scope">Shared with everyone using this cookbook.</p>
      <div class="cookbook-settings-layout">
        <section aria-labelledby="cookbook-categories-heading">
          <div class="settings-section-heading">
            <h3 id="cookbook-categories-heading">Categories</h3>
            <button type="button" class="button button-ghost" id="add-category">＋ Add category</button>
          </div>
          <p class="section-help" id="category-reorder-help">Drag a handle or focus it and press Up or Down.</p>
          <div id="cookbook-categories">${cookbook.categories.map(categorySettingRow).join("")}</div>
          <p class="sr-only" id="category-reorder-status" role="status"></p>
        </section>
        <section aria-labelledby="meat-type-colors-heading">
          <div class="settings-section-heading">
            <h3 id="meat-type-colors-heading">Meat type colors</h3>
          </div>
          <p class="section-help">Choose a swatch to change the stripe on recipe cards for that meat type.</p>
          <div class="meat-type-color-list" id="meat-type-colors">${Object.entries(cookbook.meatTypeColors).map(([name,color])=>meatTypeColorRow(name,color)).join("")}</div>
        </section>
      </div>
      <p class="small" id="cookbook-save-status" role="status"></p>
      <button type="button" class="button button-ghost" id="retry-cookbook-save" hidden>Retry saving cookbook settings</button>
    </section>`;
  }
  function bindCookbookSettings(cookbook,markEdited) {
    let draft=cookbook;
    function commit(changes) {
      const next=CookbookSettings.normalize({...draft,...changes});
      queueCookbookSave(draft,next);
      draft=next;
    }
    const categoryList=document.getElementById("cookbook-categories");
    const addCategory=document.getElementById("add-category");
    const categoryInputs=()=>[...categoryList.querySelectorAll(".cookbook-category-name")];
    const reorderStatus=document.getElementById("category-reorder-status");
    Forms.bindRowReordering(categoryList,{rowSelector:".cookbook-category-row",handleSelector:"[data-category-drag]"},row=>{
      const inputs=categoryInputs();
      const input=row.querySelector(".cookbook-category-name");
      const name=input.value.trim()||"New category";
      reorderStatus.textContent=`${Forms.displayText(name)} moved to position ${inputs.indexOf(input)+1} of ${inputs.length}.`;
      markEdited();
      saveCategories();
    });
    addCategory.addEventListener("click",()=>{
      markEdited();
      categoryList.insertAdjacentHTML("beforeend",categorySettingRow());
      categoryList.lastElementChild.querySelector("input").focus();
    });
    categoryList.addEventListener("input",event=>{
      categoryInputs().forEach(input=>input.setCustomValidity(""));
      if(event.target.matches(".cookbook-category-name")) {
        const name=event.target.value.trim();
        const row=event.target.closest(".cookbook-category-row");
        row.querySelector("[data-category-drag]").setAttribute("aria-label",`Reorder ${name||"new category"}`);
        row.querySelector("[data-remove-category]").setAttribute("aria-label",name?`Remove ${name} category option`:"Remove category option");
      }
    });
    categoryList.addEventListener("change",saveCategories);
    categoryList.addEventListener("click",event=>{
      const remove=event.target.closest("[data-remove-category]");
      if(!remove) return;
      markEdited();
      const row=remove.closest(".cookbook-category-row");
      const next=row.nextElementSibling?.querySelector("input")||row.previousElementSibling?.querySelector("input")||addCategory;
      row.remove();
      categoryInputs().forEach(input=>input.setCustomValidity(""));
      next.focus();
      saveCategories();
    });
    function saveCategories() {
      const inputs=categoryInputs().filter(input=>input.value.trim()||!input.closest("[data-new-category]"));
      const seenCategories=new Set();
      inputs.forEach(input=>input.setCustomValidity(""));
      for(const input of inputs) {
        try {
          if(!input.value.trim()) throw new Error("Enter a category name or remove this row.");
          const name=CookbookSettings.categoryName(input.value);
          if(name==="Uncategorized") throw new Error("Uncategorized is included automatically. Choose another name.");
          const key=name.normalize("NFKC").trim().replace(/\s+/g," ").toLocaleLowerCase("en");
          if(seenCategories.has(key)) throw new Error("This category already exists. Choose another name.");
          seenCategories.add(key);
        } catch(error) { input.setCustomValidity(error.message); }
        if(!input.reportValidity()) return;
      }
      inputs.forEach(input=>input.closest(".cookbook-category-row").removeAttribute("data-new-category"));
      commit({categories:inputs.map(input=>input.value)});
    }
    document.getElementById("meat-type-colors").addEventListener("change",({target})=>{
      const name=target.dataset.meatType;
      if(!Object.hasOwn(draft.meatTypeColors,name)) return;
      commit({meatTypeColors:{...draft.meatTypeColors,[name]:target.value}});
    });
    document.getElementById("retry-cookbook-save").addEventListener("click",()=>{
      if(!pendingCookbookSave) return;
      pendingCookbookSave.error="";
      syncDraftWarning();
      void flushCookbookSave();
    });
    updateCookbookSaveStatus();
  }
  function permanentIngredientRows(ingredients) {
    return ingredients.map((name,index)=>{
      const label=Forms.escapeDisplayText(name);
      return `<li class="permanent-ingredient-row"><span>${label}</span>
        <button type="button" class="permanent-ingredient-remove" data-remove-permanent-ingredient="${index}" aria-label="Remove ${label}">${Forms.deleteIcon}</button>
      </li>`;
    }).join("");
  }
  function renderPermanentIngredients(ingredients) {
    const catalogue=Inventory.ingredients.map(({name})=>name).sort((a,b)=>a.localeCompare(b));
    return `<section class="permanent-ingredients-field" aria-labelledby="permanent-ingredients-heading">
      <h4 id="permanent-ingredients-heading">Permanent ingredients</h4>
      <p class="small" id="permanent-ingredients-help">Highlight these words wherever they appear in recipe instructions and Coooking mode.</p>
      <ul class="permanent-ingredient-list" id="permanent-ingredients" role="list">${permanentIngredientRows(ingredients)}</ul>
      <p class="small" id="permanent-ingredients-empty"${ingredients.length?" hidden":""}>No permanent ingredients.</p>
      <form class="permanent-ingredient-add" id="permanent-ingredient-form">
        <input type="text" class="input" id="permanent-ingredient-name" list="permanent-ingredient-options" placeholder="Ingredient name" aria-label="Permanent ingredient name" aria-describedby="permanent-ingredients-help" autocomplete="off" required>
        <button type="submit" class="button button-ghost" aria-label="Add ingredient">Add</button>
        <datalist id="permanent-ingredient-options">${catalogue.map(name=>`<option value="${Forms.escapeHtml(name)}"></option>`).join("")}</datalist>
      </form>
    </section>`;
  }
  function bindPermanentIngredients(initialIngredients,save) {
    let ingredients=[...initialIngredients];
    const list=document.getElementById("permanent-ingredients");
    const empty=document.getElementById("permanent-ingredients-empty");
    const form=document.getElementById("permanent-ingredient-form");
    const input=document.getElementById("permanent-ingredient-name");
    const removeSelector="[data-remove-permanent-ingredient]";
    function updateList() {
      list.innerHTML=permanentIngredientRows(ingredients);
      empty.hidden=ingredients.length>0;
      save([...ingredients]);
    }
    function addIngredient() {
      const terms=Forms.ingredientTerms(input.value);
      const next=Forms.ingredientTerms([...ingredients,...terms]);
      input.setCustomValidity(terms.length!==1?"Enter one ingredient name at a time."
        :next.length===ingredients.length?"This ingredient is already on the list.":"");
      if(!input.reportValidity()) return false;
      ingredients=next;
      input.value="";
      updateList();
      return true;
    }
    input.addEventListener("input",()=>input.setCustomValidity(""));
    form.addEventListener("submit",event=>{
      event.preventDefault();
      if(addIngredient()) input.focus();
    });
    list.addEventListener("click",event=>{
      const button=event.target.closest(removeSelector);
      if(!button) return;
      const index=Number(button.dataset.removePermanentIngredient);
      const [removed]=ingredients.splice(index,1);
      const [name,extra]=Forms.ingredientTerms(input.value);
      if(name&&!extra&&name.toLowerCase()===removed.toLowerCase()) input.value="";
      input.setCustomValidity("");
      updateList();
      const next=list.children[Math.min(index,ingredients.length-1)]?.querySelector(removeSelector)||input;
      next.focus();
    });
  }
  const sameSetting=(first,second)=>JSON.stringify(first)===JSON.stringify(second);
  function updateCookbookSaveStatus(message="") {
    const status=document.getElementById("cookbook-save-status");
    if(!status) return;
    const pending=pendingCookbookSave;
    status.textContent=pending?.error||(pending?"Saving cookbook settings…":message);
    document.getElementById("retry-cookbook-save").hidden=!pending?.error||driveSessionExpired();
  }
  function queueCookbookSave(before,draft) {
    if(sameSetting(before,draft)) return;
    pendingCookbookSave={baseline:pendingCookbookSave?.baseline||before,draft,error:""};
    syncDraftWarning();
    void flushCookbookSave();
  }
  async function flushCookbookSave() {
    const submission=pendingCookbookSave;
    if(!submission||submission.error||savingSettings) return;
    updateCookbookSaveStatus();
    if(connectingDrive||anyRecipeWritePending()) return;
    savingSettings=true;
    updateDriveButton();
    try {
      if(driveSessionExpired()) throw new Error(sessionExpiredMessage());
      const {baseline,draft}=submission;
      const current=RecipeService.getCookbookSettings();
      const shared={...current,meatTypeColors:{...current.meatTypeColors}};
      if(!sameSetting(baseline.categories,draft.categories)) shared.categories=draft.categories;
      for(const [name,color] of Object.entries(draft.meatTypeColors)) {
        if(color!==baseline.meatTypeColors[name]) shared.meatTypeColors[name]=color;
      }
      if(!sameSetting(shared,current)) await RecipeService.saveCookbookSettings(shared);
      if(pendingCookbookSave===submission) pendingCookbookSave=null;
      else pendingCookbookSave.baseline=draft;
    } catch(error) {
      const message=`Could not save cookbook settings. ${driveErrorMessage(error)}`;
      pendingCookbookSave.error=message;
      if(!document.getElementById("cookbook-save-status")) toast(message);
      void reconcileContributorError(error);
    } finally {
      savingSettings=false;
      updateDriveButton();
      syncDraftWarning();
    }
    updateCookbookSaveStatus("Cookbook settings saved.");
    if(pendingCookbookSave&&!pendingCookbookSave.error) void flushCookbookSave();
  }
  function localFavouriteScope() {
    const config=window.LECOOOKBOOOK_CONFIG;
    const cookbook=config?.appsScriptUrl||(neonCookbook()&&config?.previousAppsScript)||
      config?.neonBackendUrl||config?.googleAuthBackendUrl||config?.googleDriveFolderId||"";
    const subject=!managedDrive()&&driveConnected?RecipeService.getDriveAccountId():null;
    return [cookbook,subject];
  }
  function favouriteRecipes() {
    const saved=Inventory.accountFavouriteRecipes();
    if(managedAuthorization||saved!==null) {
      return {...saved,...sendingAccountPreferences?.favouriteRecipes,...pendingAccountPreferences?.favouriteRecipes};
    }
    return Inventory.deviceFavouriteRecipes(...localFavouriteScope());
  }
  function saveFavourite(recipeId,isFavourite) {
    if(!canToggleFavourite()) return false;
    if(managedAuthorization) {
      queueAccountPreferences({favouriteRecipes:{[recipeId]:isFavourite}});
    } else {
      try { Inventory.saveDeviceFavourite(...localFavouriteScope(),recipeId,isFavourite); }
      catch(error) {
        toast("Could not save your favourite. "+localSaveErrorMessage(error));
        return false;
      }
    }
    return true;
  }
  function preferenceSnapshot(settings) {
    return {
      theme:["system","light","dark"].includes(settings.theme)?settings.theme:"system",
      backgroundFile:normalizeBackgroundFile(settings.backgroundFile),
      backgroundSaturation:backgroundPercent(settings.backgroundSaturation,150),
      backgroundOpacity:backgroundPercent(settings.backgroundOpacity,100),
      cookingTextColors:settings.cookingTextColors||{},
      permanentIngredients:Forms.permanentIngredients(settings),
      defaultUnitSystem:RecipeUnits.defaultSystem(settings),
      defaultServings:RecipeUnits.servingCount(settings.defaultServings)
    };
  }
  function mergePreferenceChanges(previous,changes) {
    const merged={...previous,...changes};
    if(changes?.cookingTextColors) merged.cookingTextColors={...previous?.cookingTextColors,...changes.cookingTextColors};
    if(changes?.favouriteRecipes) merged.favouriteRecipes={...previous?.favouriteRecipes,...changes.favouriteRecipes};
    return merged;
  }
  function previewPreferences(settings,changes) {
    const updated=mergePreferenceChanges(settings,changes);
    if(updated.cookingTextColors) {
      updated.cookingTextColors=Object.fromEntries(Object.entries(updated.cookingTextColors).filter(([,colors])=>colors!==null));
      if(!Object.keys(updated.cookingTextColors).length) delete updated.cookingTextColors;
    }
    for(const key of Object.keys(changes)) {
      if(updated[key]===null) delete updated[key];
    }
    return updated;
  }
  function updateAccountPreferencesStatus() {
    const status=document.getElementById("preferences-save-status");
    if(!status) return;
    status.textContent=sendingAccountPreferences?"Saving preferences to your Google account…":accountPreferencesMessage;
    document.getElementById("retry-preferences-save").hidden=!pendingAccountPreferences||!accountPreferencesFailed;
  }
  async function flushAccountPreferences() {
    const authorization=managedAuthorization;
    if(!authorization||!pendingAccountPreferences||sendingAccountPreferences||accountPreferencesFailed) return;
    const submission=pendingAccountPreferences;
    pendingAccountPreferences=null;
    sendingAccountPreferences=submission;
    updateAccountPreferencesStatus();
    updateDriveButton();
    syncDraftWarning();
    const previousUnitSystem=RecipeUnits.defaultSystem();
    let previousFavourites;
    try {
      const body={preferences:submission};
      if(!accountPreferencesStored) {
        body.initialPreferences=preferenceSnapshot(Inventory.getSettings());
        for(const key of Object.keys(submission)) {
          if(key!=="cookingTextColors") delete body.initialPreferences[key];
        }
      }
      const result=await CookbookConnection.request("/api/preferences",{token:authorization.token,method:"PUT",body});
      if(managedAuthorization?.token!==authorization.token) return;
      const favouritesBeforeSave=favouriteRecipes();
      useAccountPreferences(result,authorization);
      previousFavourites=favouritesBeforeSave;
      accountPreferencesMessage="Preferences saved to your Google account.";
      if(previousUnitSystem!==RecipeUnits.defaultSystem()) {
        try { ShoppingList.resetUnitsToDefault(); }
        catch { accountPreferencesMessage="Preferences saved. Could not update shopping list units."; }
      }
      if(location.hash!=="#/settings") {
        applyTheme();
        void refreshBackgroundImage();
      }
    } catch(error) {
      if(managedAuthorization?.token!==authorization.token) return;
      if(driveErrorStatus(error)===401) {
        void expireManagedConnection(authorization.token);
        toast("Your preferences could not sync. Sign in again to continue.");
        return;
      }
      pendingAccountPreferences=mergePreferenceChanges(submission,pendingAccountPreferences);
      accountPreferencesFailed=true;
      accountPreferencesMessage=`Could not sync your preferences. ${error.message}`;
      if(submission.favouriteRecipes&&location.hash!=="#/settings") {
        toast("Could not sync your favourites. Open Settings to retry.");
      }
    } finally {
      if(sendingAccountPreferences===submission) sendingAccountPreferences=null;
      updateAccountPreferencesStatus();
      updateDriveButton();
      syncDraftWarning();
    }
    if(pendingAccountPreferences&&!accountPreferencesFailed) void flushAccountPreferences();
    if(previousFavourites) {
      const nextFavourites=favouriteRecipes();
      const changed=Object.keys({...previousFavourites,...nextFavourites}).some(id=>
        (previousFavourites[id]===true)!==(nextFavourites[id]===true));
      if(changed) refreshFavouriteView();
    }
  }
  function queueAccountPreferences(changes) {
    pendingAccountPreferences=mergePreferenceChanges(pendingAccountPreferences,changes);
    accountPreferencesFailed=false;
    void flushAccountPreferences();
  }
  function useAccountPreferences({preferences},authorization) {
    if(preferences!==null&&(!preferences||typeof preferences!=="object"||Array.isArray(preferences))) {
      throw new Error("The cookbook returned invalid account preferences.");
    }
    Inventory.setAccountPreferences(preferences,authorization);
    accountPreferencesStored=preferences!==null;
  }
  function renderContributorSettings() {
    if(!canManageContributors()) return "";
    return `<section class="card settings-card contributor-settings" id="contributor-settings" aria-labelledby="contributor-settings-heading">
      <div class="settings-section-heading">
        <h2 id="contributor-settings-heading">Contributors</h2>
        <button type="button" class="button button-ghost" id="refresh-contributors" aria-label="Refresh contributors and signed-in readers">Refresh</button>
      </div>
      <div class="contributors-layout">
        <section aria-labelledby="current-contributors-heading">
          <h3 id="current-contributors-heading">Current contributors</h3>
          <div id="contributor-list"></div>
        </section>
        <section aria-labelledby="signed-in-readers-heading">
          <h3 id="signed-in-readers-heading">Signed-in readers</h3>
          <div id="signed-in-reader-list"></div>
        </section>
      </div>
      <p class="contributor-status small" id="contributor-status" role="status" aria-live="polite"></p>
    </section>`;
  }
  function bindContributorSettings() {
    const panel=document.getElementById("contributor-settings");
    if(!panel||!canManageContributors()) return;
    const authorization=managedAuthorization;
    const isCurrent=()=>panel.isConnected&&managedAuthorization?.token===authorization.token&&canManageContributors();
    const list=document.getElementById("contributor-list");
    const readerList=document.getElementById("signed-in-reader-list");
    const refreshButton=document.getElementById("refresh-contributors");
    const status=document.getElementById("contributor-status");
    let busy=false;
    function draw({contributors,signedInReaders}) {
      list.innerHTML=contributors.length?`<ul class="contributor-roster" role="list">${contributors.map(entry=>{
        const address=Forms.escapeHtml(entry.email);
        const admin=entry.role==="admin";
        return `<li class="contributor-entry">
          <div><span class="contributor-email">${address}</span><small class="contributor-meta">${admin?"Administrator":"Contributor"}</small></div>
          ${admin?"":`<button type="button" class="button button-ghost" aria-label="Remove contributor ${address}" data-remove-contributor="${Forms.escapeHtml(entry.id)}">Remove</button>`}
        </li>`;
      }).join("")}</ul>`:'<p class="small">No contributors to show.</p>';

      readerList.innerHTML=signedInReaders.length?`<ul class="contributor-roster" role="list">${signedInReaders.map(entry=>{
        const address=Forms.escapeHtml(entry.email);
        const signedInAt=Forms.escapeHtml(new Date(entry.signedInAt).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"}));
        return `<li class="contributor-entry">
          <div><span class="contributor-email">${address}</span>
            <small class="contributor-meta">Signed in ${signedInAt}</small>
          </div>
          <button type="button" class="button button-ghost" aria-label="Add as contributor (${address})" data-add-contributor="${Forms.escapeHtml(entry.id)}">Add as contributor</button>
        </li>`;
      }).join("")}</ul>`:'<p class="small">No readers are signed in. Ask them to sign in, then refresh this list.</p>';
    }
    async function refresh() {
      if(!isCurrent()) return;
      const entries=await CookbookConnection.contributorRequest("contributors",authorization);
      if(isCurrent()) draw(entries);
    }
    async function run(message,action) {
      if(busy||!isCurrent()) return;
      busy=true;
      panel.setAttribute("aria-busy","true");
      refreshButton.disabled=true;
      status.textContent=message;
      try { await action(); }
      catch(error) {
        if(isCurrent()) status.textContent=error.message;
        await reconcileContributorError(error,authorization);
      } finally {
        busy=false;
        panel.removeAttribute("aria-busy");
        refreshButton.disabled=false;
      }
    }
    void run("Loading contributors…",async()=>{await refresh(); status.textContent="";});
    refreshButton.addEventListener("click",()=>{
      void run("Refreshing contributors…",async()=>{await refresh(); status.textContent="";});
    });
    readerList.addEventListener("click",event=>{
      const button=event.target.closest("[data-add-contributor]");
      if(!button||busy) return;
      void run("Adding contributor…",async()=>{
        await CookbookConnection.contributorRequest("addContributor",authorization,{id:button.dataset.addContributor});
        if(!isCurrent()) return;
        button.disabled=true;
        const message="Contributor added. Ask them to reload the cookbook to add recipes and edit their own.";
        status.textContent=message;
        try { await refresh(); }
        catch(error) {
          status.textContent=`${message} Could not refresh the contributor list. ${error.message}`;
          await reconcileContributorError(error,authorization);
        }
      });
    });
    list.addEventListener("click",event=>{
      const button=event.target.closest("[data-remove-contributor]");
      if(!button||busy||!isCurrent()) return;
      const name=button.closest(".contributor-entry").querySelector(".contributor-email").textContent;
      if(!confirm(`Remove contributor access for ${name}?`)) return;
      void run("Removing contributor…",async()=>{
        const id=button.dataset.removeContributor;
        await CookbookConnection.contributorRequest("removeContributor",authorization,{id});
        await refresh();
        status.textContent="Contributor removed.";
      });
    });
  }
  function renderVisitorSettings() {
    if(!canManageContributors()) return "";
    return `<section class="card settings-card visitor-settings" id="visitor-settings" aria-labelledby="visitor-settings-heading">
      <div class="settings-section-heading">
        <h2 id="visitor-settings-heading">Unique visitors</h2>
        <button type="button" class="button button-ghost" id="refresh-visitor-count" aria-label="Refresh visitor count">Refresh</button>
      </div>
      <p class="small">All-time estimate based on a visitor ID saved in each browser.</p>
      <p class="visitor-count" role="status" aria-label="Visitor count">
        <strong id="visitor-total"></strong><span id="visitor-status">Loading visitor count…</span>
      </p>
    </section>`;
  }
  function bindVisitorSettings() {
    const panel=document.getElementById("visitor-settings");
    if(!panel||!canManageContributors()) return;
    const authorization=managedAuthorization;
    const total=document.getElementById("visitor-total");
    const status=document.getElementById("visitor-status");
    const refreshButton=document.getElementById("refresh-visitor-count");
    const isCurrent=()=>panel.isConnected&&location.hash==="#/settings"&&managedAuthorization?.token===authorization.token&&canManageContributors();
    let busy=false;
    async function refresh() {
      if(busy||!isCurrent()) return;
      busy=true;
      refreshButton.setAttribute("aria-disabled","true");
      status.textContent=total.textContent?"Refreshing…":"Loading visitor count…";
      try {
        const {uniqueVisitors}=await CookbookConnection.loadVisitorStats(authorization);
        if(!isCurrent()) return;
        total.textContent=uniqueVisitors.toLocaleString();
        status.textContent="";
      } catch(error) {
        if(!isCurrent()) return;
        total.textContent="";
        status.textContent="Could not load the visitor count. Use Refresh to try again.";
        void reconcileContributorError(error,authorization);
      } finally {
        busy=false;
        refreshButton.removeAttribute("aria-disabled");
      }
    }
    refreshButton.addEventListener("click",refresh);
    void refresh();
  }
  function renderNeonUsageMetrics({databaseBytes,databaseScope,computeSeconds,transferBytes}={}) {
    function metric(label,usage,limit,unit) {
      const available=Number.isFinite(usage)&&usage>=0;
      const value=available?`${usage>0&&usage<0.01?"&lt;0.01":usage.toLocaleString(undefined,{maximumFractionDigits:2})} ${unit}`:"";
      const allowance=limit?`${limit.toLocaleString()} ${unit}`:"";
      return `<div>
        <dt>${label}</dt>
        <dd>${available?`<strong>${value}</strong>${limit?` of ${allowance}`:""}`:`${allowance} included`}
          ${available&&limit?`<meter aria-label="${label} used" min="0" max="${limit}" low="${limit*0.8}" high="${limit*0.95}" optimum="0" value="${Math.min(usage,limit)}"></meter>`:""}
        </dd>
      </div>`;
    }
    const databaseOnly=databaseScope==="database";
    return metric(databaseOnly?"Postgres storage · current database":"Postgres storage · current branch",databaseBytes/1024**2,databaseOnly?null:1024,"MiB")+
      metric("Postgres compute · monthly",computeSeconds/3600,100,"CU-hours")+
      metric("Network transfer · monthly",transferBytes/1e9,5,"GB");
  }
  function renderNeonUsageSettings() {
    if(!canViewNeonUsage()) return "";
    return `<section class="card settings-card neon-usage-settings" id="neon-usage-settings" aria-labelledby="neon-usage-heading">
      <div class="settings-section-heading">
        <h2 id="neon-usage-heading">Neon Free plan usage</h2>
        <button type="button" class="button button-ghost" id="refresh-neon-usage" aria-label="Refresh Neon usage">Refresh</button>
      </div>
      <dl class="neon-usage-metrics" id="neon-usage-metrics">${renderNeonUsageMetrics()}</dl>
      <p class="small" id="neon-usage-status" role="status">Loading usage…</p>
      <p class="small">Each project includes 5 GB of Object Storage. Monthly Function allowances are 1 million invocations, 10 active capacity-hours, and 400 waiting capacity-hours.</p>
      <a id="neon-usage-console" href="https://console.neon.tech/app/projects" target="_blank" rel="noopener">Open Neon Console</a>
    </section>`;
  }
  function bindNeonUsageSettings() {
    const panel=document.getElementById("neon-usage-settings");
    if(!panel||!canViewNeonUsage()) return;
    const authorization=managedAuthorization;
    const metrics=document.getElementById("neon-usage-metrics");
    const status=document.getElementById("neon-usage-status");
    const refreshButton=document.getElementById("refresh-neon-usage");
    const consoleLink=document.getElementById("neon-usage-console");
    const isCurrent=()=>panel.isConnected&&isActive("/settings")&&managedAuthorization?.token===authorization.token&&canViewNeonUsage();
    async function refresh() {
      if(refreshButton.disabled||!isCurrent()) return;
      refreshButton.disabled=true;
      status.textContent="Loading usage…";
      try {
        const usage=await CookbookConnection.request("/api/admin/usage",{token:authorization.token,timeout:15000});
        if(!isCurrent()) return;
        if(!Number.isSafeInteger(usage?.databaseBytes)||usage.databaseBytes<0) throw new Error("Invalid Neon usage response.");
        metrics.innerHTML=renderNeonUsageMetrics(usage);
        if(typeof usage.projectId==="string"&&/^[a-z0-9-]+$/.test(usage.projectId)) {
          consoleLink.href=`https://console.neon.tech/app/projects/${usage.projectId}`;
        }
        const dateOptions={dateStyle:"medium",timeZone:"UTC"};
        if(usage.projectUsageUnavailable) status.textContent="Monthly usage is temporarily unavailable. Use Refresh to try again.";
        else if(usage.periodEnd) status.textContent=`Monthly estimates reset ${new Date(usage.periodEnd).toLocaleDateString(undefined,dateOptions)} UTC.`;
        else if(usage.periodStart) status.textContent=`Monthly estimates since ${new Date(usage.periodStart).toLocaleDateString(undefined,dateOptions)} UTC.`;
        else if(Number.isFinite(usage.computeSeconds)||Number.isFinite(usage.transferBytes)) status.textContent="Monthly project estimates from Neon.";
        else status.textContent="See Neon Console for monthly usage.";
      } catch(error) {
        if(!isCurrent()) return;
        metrics.innerHTML=renderNeonUsageMetrics();
        status.textContent="Could not load usage. Use Refresh to try again.";
        void reconcileContributorError(error,authorization);
      } finally {
        refreshButton.disabled=false;
      }
    }
    refreshButton.addEventListener("click",refresh);
    void refresh();
  }
  function renderSettings() {
    const settings=managedAuthorization
      ? previewPreferences(Inventory.getSettings(),mergePreferenceChanges(sendingAccountPreferences,pendingAccountPreferences))
      : Inventory.getSettings();
    const permanentIngredients=Forms.permanentIngredients(settings);
    const background=backgroundAppearance(settings);
    const showCookbook=canManageCookbook();
    const cookbook=showCookbook?(pendingCookbookSave?.draft||RecipeService.getCookbookSettings()):null;
    const configuredFolder=window.LECOOOKBOOOK_CONFIG?.googleDriveFolderId||"";
    app.innerHTML=shell(`<main class="main settings-page">
      <div class="settings-head"><h1 class="page-title-art"><img src="assets/settings.webp" alt="Settings"></h1></div>
      <div class="settings-grid" id="settings-fields">
        <section class="card settings-card" aria-labelledby="personal-settings-heading">
          <h2 id="personal-settings-heading">Your preferences</h2>
          <p class="settings-scope">${!managedDrive()?"Saved in this browser.":managedAuthorization?"Changes sync to your Google account.":"Sign in with Google to sync preferences across devices."}</p>
          <div class="settings-preferences" id="personal-preferences" ${managedDrive()&&(connectingDrive||managedCatalogStatus==="loading")?"inert":""}>
            <div>
              <div class="field"><label for="theme">Color mode</label><select id="theme" class="input">${[["system","System"],["light","Light"],["dark","Dark"]].map(([value,label])=>`<option value="${value}" ${settings.theme===value?"selected":""}>${label}</option>`).join("")}</select></div>
              <section class="background-settings" aria-labelledby="background-settings-heading">
                <div class="settings-section-heading"><h3 id="background-settings-heading">Background</h3><button type="button" class="button button-ghost" id="reset-background" aria-label="Reset background">Reset</button></div>
                <div class="background-picker" role="radiogroup" aria-labelledby="background-settings-heading">${backgrounds.map(({file,label,preview})=>`<label class="background-option"><input type="radio" name="background-file" value="${file}" ${selectedBackgroundFile(settings)===file?"checked":""}><img src="${preview}" alt="" loading="lazy" width="360" height="156"><span>${label}</span><svg class="background-selected" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg></label>`).join("")}</div>
                <div class="field"><div class="background-range-label"><label for="background-opacity">Visibility</label><output id="background-opacity-value" for="background-opacity">${background.opacity}%</output></div><input class="background-range" id="background-opacity" type="range" min="0" max="100" step="1" value="${background.opacity}" aria-valuetext="${background.opacity}% visibility"></div>
                <div class="field"><div class="background-range-label"><label for="background-saturation">Saturation</label><output id="background-saturation-value" for="background-saturation">${background.saturation}%</output></div><input class="background-range" id="background-saturation" type="range" min="0" max="150" step="1" value="${background.saturation}" aria-valuetext="${background.saturation}% saturation"></div>
              </section>
            </div>
            <div>
              <section class="cooking-text-settings" aria-labelledby="cooking-text-settings-heading">
                <div class="settings-section-heading"><h3 id="cooking-text-settings-heading">Coooking text</h3><button type="button" class="button button-ghost" id="reset-cooking-text" aria-label="Reset coooking text colors">Reset</button></div>
                <div class="cooking-color-fields">
                  <label class="cook-step-instruction">Instructions<input type="color" id="cook-color-instructions"></label>
                  <label class="cook-ingredient-mention">Ingredients<input type="color" id="cook-color-ingredients"></label>
                  <label class="temperature-mention">Temperature<input type="color" id="cook-color-temperature"></label>
                  <label class="time-mention">Time<input type="color" id="cook-color-time"></label>
                </div>
                <p class="cooking-text-preview cook-step-instruction">${Forms.highlightIngredients("Roast the garlic at 180°C for 20 minutes.",[{name:"Garlic"}],[])}</p>
                ${renderPermanentIngredients(permanentIngredients)}
              </section>
              <div class="form-grid settings-defaults">
                <div class="field"><label for="default-unit-system">Default units</label><select id="default-unit-system" class="input">${[["original","Recipe default"],["metric","Metric"],["imperial","Imperial"]].map(([value,label])=>`<option value="${value}" ${RecipeUnits.defaultSystem(settings)===value?"selected":""}>${label}</option>`).join("")}</select></div>
                <div class="field"><label for="default-target-servings">Default servings</label><input id="default-target-servings" class="input" type="number" min="1" step="1" value="${RecipeUnits.servingCount(settings.defaultServings)||""}" placeholder="Recipe default" title="Leave blank to use each recipe’s serving count"></div>
              </div>
            </div>
          </div>
          <p class="small" id="preferences-save-status" role="status"></p>
          <button type="button" class="button button-ghost" id="retry-preferences-save" hidden>Retry sync</button>
          <h3>${managedDrive()?"Google sign-in":"Google Drive"}</h3>${managedDrive()?"":`<p class="small">${configuredFolder?"Folder configured: "+Forms.escapeHtml(configuredFolder):"No Google Drive folder configured."}</p>`}<p class="small" id="drive-status">${Forms.escapeHtml(driveStatusText())}</p>
          <button type="button" class="button button-primary" id="settings-drive-auth" ${signInBusy()?"disabled":""}>${driveButtonLabel()}</button>
        </section>
        ${renderContributorSettings()}
        ${renderVisitorSettings()}
        ${renderNeonUsageSettings()}
        <section class="card settings-card" id="dev-settings" aria-labelledby="dev-settings-heading" ${showCookbook?"":"hidden"}>
          <h2 id="dev-settings-heading">Developer</h2>
          <p class="small">Reload the latest app files. Saved recipes, preferences, shopping lists, and your Drive sign-in are kept.</p>
          <button type="button" class="button button-ghost" id="dev-refresh">Dev: Refresh app</button>
          <p class="dev-refresh-status" id="dev-refresh-status" role="status" aria-live="polite" hidden></p>
        </section>
        ${cookbook?renderCookbookSettings(cookbook):""}
      </div>
    </main>`);
    bindShell("settings");
    document.getElementById("settings-drive-auth")?.addEventListener("click",connectDrive);
    bindContributorSettings();
    bindVisitorSettings();
    bindNeonUsageSettings();
    bindDevRefresh();
    const fields=document.getElementById("settings-fields");
    const markEdited=()=>{fields.dataset.edited="true";};
    if(cookbook) {
      document.getElementById("cookbook-settings").addEventListener("input",markEdited);
      bindCookbookSettings(cookbook,markEdited);
    }
    const preferenceStatus=document.getElementById("preferences-save-status");
    document.getElementById("retry-preferences-save").addEventListener("click",()=>{
      accountPreferencesFailed=false;
      void flushAccountPreferences();
    });
    if(managedAuthorization) updateAccountPreferencesStatus();
    let pendingPreferences={};
    function savePreferences(changes) {
      if(managedAuthorization) {
        queueAccountPreferences(changes);
        return;
      }
      pendingPreferences=mergePreferenceChanges(pendingPreferences,changes);
      const current=Inventory.getSettings();
      const updated=previewPreferences(current,pendingPreferences);
      try {
        if(!sameSetting(current,updated)) Inventory.saveSettings(updated);
      } catch(error) {
        preferenceStatus.textContent=`Could not save your preferences. ${localSaveErrorMessage(error)}`;
        return;
      }
      pendingPreferences={};
      preferenceStatus.textContent="Preferences saved on this device.";
      if(RecipeUnits.defaultSystem(current)!==RecipeUnits.defaultSystem(updated)) {
        try { ShoppingList.resetUnitsToDefault(); }
        catch { preferenceStatus.textContent="Preferences saved. Could not update shopping list units."; }
      }
    }
    bindPermanentIngredients(permanentIngredients,permanentIngredients=>savePreferences({permanentIngredients}));
    const backgroundDraft={backgroundFile:normalizeBackgroundFile(settings.backgroundFile),backgroundSaturation:backgroundPercent(settings.backgroundSaturation,150),backgroundOpacity:backgroundPercent(settings.backgroundOpacity,100)};
    const cookingColors={...settings.cookingTextColors};
    const colorInputs=Object.entries(cookingColorProperties).map(([key,property])=>({key,property,input:document.getElementById(`cook-color-${key}`)}));
    const themeInput=document.getElementById("theme");
    const opacitySlider=document.getElementById("background-opacity");
    const saturationSlider=document.getElementById("background-saturation");
    function showCookingColorValues() {
      const styles=getComputedStyle(document.documentElement);
      for(const {property,input} of colorInputs) input.value=styles.getPropertyValue(property).trim();
    }
    function previewAppearance() {
      const draft={...settings,...backgroundDraft,cookingTextColors:cookingColors,theme:themeInput.value};
      const appearance=backgroundAppearance(draft);
      applyTheme(draft);
      showCookingColorValues();
      document.querySelectorAll('[name="background-file"]').forEach(input=>{input.checked=input.value===selectedBackgroundFile(draft);});
      for(const [name,value] of [["opacity",appearance.opacity],["saturation",appearance.saturation]]) {
        document.getElementById(`background-${name}`).value=value;
        document.getElementById(`background-${name}-value`).value=`${value}%`;
        document.getElementById(`background-${name}`).setAttribute("aria-valuetext",`${value}% ${name==="opacity"?"visibility":"saturation"}`);
      }
    }
    document.querySelectorAll('[name="background-file"]').forEach(input=>input.addEventListener("change",()=>{
      backgroundDraft.backgroundFile=input.value;
      previewAppearance();
      savePreferences({backgroundFile:backgroundDraft.backgroundFile});
      void refreshBackgroundImage({...settings,...backgroundDraft});
    }));
    for(const [slider,key] of [[opacitySlider,"backgroundOpacity"],[saturationSlider,"backgroundSaturation"]]) {
      function previewSlider() {
        backgroundDraft[key]=Number(slider.value);
        previewAppearance();
      }
      slider.addEventListener("input",previewSlider);
      slider.addEventListener("change",()=>{
        previewSlider();
        savePreferences({[key]:backgroundDraft[key]});
      });
    }
    themeInput.addEventListener("change",()=>{
      previewAppearance();
      savePreferences({theme:themeInput.value});
    });
    document.getElementById("reset-background").addEventListener("click",()=>{
      backgroundDraft.backgroundFile=null;backgroundDraft.backgroundSaturation=null;backgroundDraft.backgroundOpacity=null;
      previewAppearance();
      savePreferences(backgroundDraft);
      void refreshBackgroundImage({...settings,...backgroundDraft});
    });
    for(const {key,input} of colorInputs) {
      function previewColor() {
        const mode=document.documentElement.dataset.theme;
        cookingColors[mode]={...cookingColors[mode],[key]:input.value};
        applyCookingTextColors(cookingColors[mode]);
      }
      input.addEventListener("input",previewColor);
      input.addEventListener("change",()=>{
        previewColor();
        const mode=document.documentElement.dataset.theme;
        savePreferences({cookingTextColors:{[mode]:cookingColors[mode]}});
      });
    }
    document.getElementById("reset-cooking-text").addEventListener("click",()=>{
      const mode=document.documentElement.dataset.theme;
      delete cookingColors[mode];
      applyCookingTextColors();
      showCookingColorValues();
      savePreferences({cookingTextColors:{[mode]:null}});
    });
    showCookingColorValues();
    const unitInput=document.getElementById("default-unit-system");
    unitInput.addEventListener("change",()=>savePreferences({defaultUnitSystem:unitInput.value}));
    const servingInput=document.getElementById("default-target-servings");
    servingInput.addEventListener("input",()=>servingInput.setCustomValidity(""));
    servingInput.addEventListener("change",()=>{
      const count=RecipeUnits.servingCount(servingInput.value);
      servingInput.setCustomValidity(servingInput.value&&!count?"Enter a whole number above zero for default servings.":"");
      if(servingInput.reportValidity()) savePreferences({defaultServings:count});
    });
  }
  function bindDevRefresh() {
    const button=document.getElementById("dev-refresh");
    const status=document.getElementById("dev-refresh-status");
    button.addEventListener("click",async()=>{
      if(!canManageCookbook()||refreshingApp||button.disabled) return;
      if(savingSettings||sendingAccountPreferences||anyRecipeWritePending()||pendingRatings.size||connectingDrive) {
        toast("Wait for the current save or Drive connection to finish, then refresh the app.");
        return;
      }
      const startHash=location.hash;
      refreshingApp=true;
      button.disabled=true;
      button.setAttribute("aria-busy","true");
      button.textContent="Refreshing app…";
      status.setAttribute("role","status");
      status.textContent="Loading the latest app files…";
      status.hidden=false;
      app.inert=true;
      try {
        await DevRefresh.refresh({navigate:url=>{
          if(canManageCookbook()&&button.isConnected&&location.hash===startHash) location.replace(url);
        }});
      } catch(error) {
        if(status.isConnected) {
          status.setAttribute("role","alert");
          status.textContent=`Could not refresh the app. ${error?.message||"Check your connection and try again."}`;
        } else toast("Could not refresh the app. Check your connection and try again.");
      } finally {
        refreshingApp=false;
        app.inert=false;
        if(button.isConnected) {
          button.disabled=false;
          button.removeAttribute("aria-busy");
          button.textContent="Dev: Refresh app";
        }
      }
    });
  }
  function managedCatalogNotice() {
    if(managedCatalogStatus==="loading") return publicCatalogMode()&&recipes.length?"Updating shared recipes…":"Loading shared recipes…";
    if(managedCatalogStatus==="private") return "Sign in with Google to open the shared cookbook.";
    if(managedCatalogStatus==="error") return publicCatalogMode()&&recipes.length?"Could not refresh shared recipes.":"Could not load shared recipes.";
    return "";
  }
  function renderManagedCatalogNotice() {
    const notice=managedCatalogNotice();
    return notice?`<div class="card recipe-save-status"><p role="status">${notice}</p>
      ${managedCatalogStatus==="error"?'<button type="button" class="button button-ghost" id="retry-catalog">Retry</button>':""}
    </div>`:"";
  }
  function renderMissingRecipe() {
    const notice=renderManagedCatalogNotice()||(publicCatalogMode()&&connectingDrive
      ? '<div class="card recipe-save-status"><p role="status">Loading contributor recipes…</p></div>' : "");
    if(!notice) { renderDashboard(); return; }
    app.innerHTML=shell(`<main class="main">${notice}</main>`);
    bindShell();
  }
  function renderCook(id) {
    if(submittedRecipeDrafts.has(id)) {
      history.replaceState({recipeRouteIndex:routeIndex},"",`#/recipe/${encodeURIComponent(id)}`);
      route();
      return;
    }
    const r=recipes.find(x=>x.id===id);
    const goHome=()=>{
      history.replaceState({recipeRouteIndex:routeIndex},"","#/");
      route();
    };
    if(!r){if(managedCatalogNotice()||(publicCatalogMode()&&connectingDrive)) renderMissingRecipe(); else goHome(); return;}
    const leaveCooking=()=>{
      if(history.state?.fromRecipeDetail===id) history.back();
      else {
        history.replaceState({recipeRouteIndex:routeIndex},"",`#/recipe/${encodeURIComponent(id)}`);
        route();
      }
    };
    app.replaceChildren();
    CookMode.open(r,leaveCooking,()=>openHelp("cooking"));
  }
  async function persistRecipe(recipe,options) {
    const names=cuisineOptions();
    const cuisine=Inventory.originName(recipe.origin,names)||"Unspecified";
    return await RecipeService.save({...recipe,origin:cuisine},options);
  }
  function rememberSavedRecipe(saved) {
    if (recipes.some(item=>item.id===saved.id)) recipes=recipes.map(item=>item.id===saved.id?saved:item);
    else recipes=[saved,...recipes];
  }
  function refreshDashboardIfVisible() {
    if(renderedHash!=="#/"||(location.hash&&location.hash!=="#/")) return;
    renderDashboard();
  }
  function refreshRecipeSaveView(hash) {
    if(renderedHash===hash&&location.hash===hash) {
      const focusedId=document.activeElement?.id;
      route();
      if(focusedId) document.getElementById(focusedId)?.focus({preventScroll:true});
    } else refreshDashboardIfVisible();
  }
  async function retryRecipeUpload(id) {
    if(signInBusy()||recipeWritePending(id)) return;
    const draft=submittedRecipeDrafts.get(id);
    const recipe=draft?.recipe||recipes.find(item=>item.id===id);
    if(!recipe||(draft?!draft.uploadFailed:!RecipeService.isDeviceOnlyRecipe(id))) return;
    if(!canRetryRecipeUpload(id,draft)) {
      if(!draft&&(managedAuthorization?.actor.role!=="reader"||driveSessionExpired())) connectDrive();
      return;
    }
    try {
      await saveAndOpen(recipe,"Recipe uploaded",null,{
        editingId:draft?draft.editingId:id,recoveryId:draft?id:undefined,retryUpload:true
      });
    } catch(error) { toast(error.message); }
  }
  function openRecipeAfterSubmission(id,recipeEntryMode) {
    location.hash=`#/recipe/${encodeURIComponent(id)}`;
    if(recipeEntryMode) history.replaceState({recipeEntryMode},"",location.hash);
  }
  async function saveAndOpen(recipe,message,form,{isCurrent=()=>true,editingId,recoveryId,retryUpload=false,recipeEntryMode}={}) {
    if(connectingDrive) throw new Error(neonCookbook()?"Wait for the cookbook connection, then save again.":"Wait for Google Drive to finish connecting, then save again.");
    if(driveSessionExpired()) throw new Error(sessionExpiredMessage());
    if(publishingOrDeletingRecipeId!==null||savingSettings) throw new Error("Wait for the current change to finish, then try again.");
    const deviceUpload=retryUpload&&recoveryId===undefined;
    const conflict=retryUpload?null:recipeConflict(recipe,editingId);
    const saveId=conflict?.id || recipe.id || Forms.recipeId(recipe.title);
    const name=recipeNameKey(recipe.title);
    if(pendingRecipeSaves.has(saveId)||[...pendingRecipeSaves.values()].some(save=>save.name===name)) {
      throw new Error("This recipe is already saving. Wait for it to finish, then try again.");
    }
    if(!approveRecipeOverwrite(conflict,recipe.title)) return false;
    const shared=driveConnected;
    const authorization=managedAuthorization;
    if(pendingRatings.has(saveId)) throw new Error("Wait for this recipe’s rating to finish saving, then try again.");
    const previousDraft=formRecipeDrafts.get(form);
    const recovery=submittedRecipeDrafts.get(saveId);
    const previousAttempt=deviceUpload?deviceUploadErrors.get(saveId):recovery;
    const retryAttemptId=retryUpload?previousAttempt?.attemptId:undefined;
    const publicationRetry=Boolean(retryAttemptId&&previousAttempt?.publicationPending);
    if(recovery&&recovery!==previousDraft&&recoveryId!==saveId) throw new Error("Open this recipe’s submitted draft from Home to finish its save first.");
    const startHash=location.hash;
    const onStartingPage=()=>form?.isConnected&&location.hash===startHash;
    const submitted={...recipe,id:saveId};
    if(neonCookbook()&&conflict?.contentVersion!==undefined) submitted.contentVersion=conflict.contentVersion;
    const current=recipes.find(item=>item.id===saveId);
    if(current&&!deviceUpload&&!canModifyRecipe(current)) throw new Error(editPermissionMessage());
    for(const field of ["rating","ratingCount","myRating"]) {
      if(current&&Object.hasOwn(current,field)) submitted[field]=current[field];
      else delete submitted[field];
    }
    const showPreview=onStartingPage()&&isCurrent();
    const detailHash=`#/recipe/${encodeURIComponent(saveId)}`;
    const draft=deviceUpload?null:{recipe:submitted,editingId,error:""};
    const confirmationStatus=publicationRetry?"Publishing recipe…":"Checking whether the recipe saved…";
    const saving={name,status:retryAttemptId?confirmationStatus:retryUpload?"Uploading recipe…":"Saving recipe…"};
    pendingRecipeSaves.set(saveId,saving);
    if(deviceUpload) deviceUploadErrors.delete(saveId);
    if(draft) {
      const previousId=previousDraft?.recipe.id;
      if(previousId&&submittedRecipeDrafts.get(previousId)===previousDraft) submittedRecipeDrafts.delete(previousId);
      if(recoveryId!==undefined) submittedRecipeDrafts.delete(recoveryId);
      submittedRecipeDrafts.set(saveId,draft);
      if(form) formRecipeDrafts.set(form,draft);
    }
    if(showPreview) {
      form.inert=true;
      watchDraft();
      openRecipeAfterSubmission(saveId,recipeEntryMode);
    } else syncDraftWarning();
    if(retryUpload) refreshRecipeSaveView(detailHash);
    let saved;
    try {
      const setSaveStatus=message=>{
        saving.status=message;
        const statusId=onStartingPage()?(form.id==="import-recipe-form"?"import-recipe-status":"recipe-save-status")
          : location.hash===detailHash?"recipe-save-pending":`recipe-draft-status-${encodeURIComponent(saveId)}`;
        const status=document.getElementById(statusId);
        if(status) status.textContent=message;
      };
      const options={
        saveId:retryAttemptId,
        publicationRetry,
        onConfirming:()=>setSaveStatus(confirmationStatus),
        onWriting:()=>setSaveStatus("Uploading recipe…")
      };
      saved=await (deviceUpload?RecipeService.uploadDeviceOnlyRecipe(saveId,options):persistRecipe(submitted,options));
    } catch(error) {
      const confirmedRecipe=managedAuthorization===authorization&&error?.savedRecipe?.id===saveId?error.savedRecipe:undefined;
      const attemptId=error?.saveId;
      const publicationPending=Boolean(attemptId&&(publicationRetry||
        (error?.reason==="catalogRefreshFailed"&&confirmedRecipe)));
      let explanation;
      if(publicationPending) {
        explanation=error.reason==="publicationRecipeMissing"?error.message:
          "Recipe saved to Google Drive. Choose Retry publication to share it.";
      } else if(error?.recipeSaved) {
        if(confirmedRecipe) rememberSavedRecipe(confirmedRecipe);
        explanation=driveErrorMessage(error);
      } else {
        const accessError=[401,403].includes(driveErrorStatus(error));
        const details=attemptId&&!accessError?"Choose Check upload to try again."
          : shared?driveErrorMessage(error):localSaveErrorMessage(error);
        const unconfirmed=attemptId||error?.reason==="driveRequestTimeout"||error?.reason==="recipeSaveUnconfirmed";
        const summary=unconfirmed ? "Could not confirm the save." : "Could not save the recipe.";
        explanation=`${summary} ${details}`;
      }
      const uploadFailed=shared&&(publicationPending||!error?.recipeSaved);
      if(draft) Object.assign(draft,{error:explanation,attemptId,publicationPending,uploadFailed});
      if(deviceUpload&&uploadFailed) deviceUploadErrors.set(saveId,{error:explanation,attemptId,publicationPending});
      const hasInlineError=draft||(deviceUpload&&uploadFailed);
      if(!onStartingPage()&&(location.hash!==detailHash||!hasInlineError)) {
        const recoveryHint=draft?(attemptId?" Open its draft from Home.":" Open its draft from Home to retry."):"";
        toast(`“${recipe.title}” — ${explanation}${recoveryHint}`);
      }
      void reconcileContributorError(error);
      if(retryUpload) return false;
      throw new Error(explanation+(!error?.recipeSaved&&form?.isConnected?" Your changes are still here.":""));
    } finally {
      if(saved) {
        rememberSavedRecipe(saved);
        deviceUploadErrors.delete(saveId);
        if(draft) submittedRecipeDrafts.delete(saveId);
      }
      pendingRecipeSaves.delete(saveId);
      syncDraftWarning();
      void flushCookbookSave();
      if(!saved) refreshRecipeSaveView(detailHash);
    }
    toast(publicCatalogMode()&&saved.pending?"Recipe submitted for review.":publicationRetry?"Recipe published.":
      shared?`${message} to ${neonCookbook()?"the shared cookbook":"Google Drive"}.`:`${message} on this device.`);
    if (onStartingPage()&&isCurrent()) {
      watchDraft();
      openRecipeAfterSubmission(saved.id,recipeEntryMode);
    } else refreshRecipeSaveView(detailHash);
    return saved;
  }
  function localSaveErrorMessage(error) {
    if(error?.name==="QuotaExceededError") return "This browser is out of storage. Free up some space and try again.";
    if(error?.name==="SecurityError") return "This browser is blocking site storage. Allow storage for this site and try again.";
    return error?.message || "Try again.";
  }
  function driveErrorStatus(error) {
    return Number(error?.status??error?.result?.error?.code);
  }
  function driveErrorMessage(error) {
    if(error?.reason==="recipeAlreadyExists") return "A recipe with this ID already exists. Open the cookbook in a new tab and check whether your recipe was already saved before trying again.";
    if(error?.reason==="recipeSaveUnconfirmed") return "Open the cookbook in a new tab and check whether your recipe was already saved before trying again.";
    const status=driveErrorStatus(error);
    if(managedDrive()) {
      if(status===401&&managedAuthorization) { void expireManagedConnection(); return sessionExpiredMessage(); }
      return error?.message||"The cookbook could not complete the request. Try again.";
    }
    if(status===401&&driveAuthorization) {
      DriveOAuthCache.clear(driveAuthorization.access_token);
      driveAuthorization.expires_at=0;
      clearTimeout(driveExpiryTimer);
      updateDriveButton();
    }
    if(error?.recipeSaved && error.reason==="recipeCacheWriteFailed") return "The recipe was saved to Google Drive, but this browser could not update its local copy. Check that site storage is allowed and has free space, then reload.";
    if(error?.recipeSaved) return "The recipe was saved, but its folder could not be moved to the category. It is still available in its previous folder. Save again to finish organizing it.";
    const reason=error?.reason??error?.result?.error?.errors?.[0]?.reason;
    if(reason==="driveRequestTimeout") return "Google Drive did not respond in time. Check your connection and whether the recipe was saved before trying again.";
    if(status===401) return driveExpiredMessage;
    if(reason==="recipeOwnedByAnotherAuthor") return "Sign in as the recipe author or cookbook owner to save changes.";
    if(reason==="cookbookOwnerRequired") return "Sign in as the owner of the configured Google Drive folder.";
    if(reason==="appNotAuthorizedToFile") return "This app hasn’t been granted access to the shared recipe folder.";
    if(reason==="storageQuotaExceeded") return "Google Drive is out of storage. Free up space and try again.";
    if(status===429||reason==="rateLimitExceeded"||reason==="userRateLimitExceeded") return "Google Drive is busy. Wait a moment and try again.";
    if(status>=500) return "Google Drive is temporarily unavailable. Try again in a moment.";
    if(status===403||status===404) return "Check that the signed-in Google account can edit the shared recipe folder and that the app has access to it.";
    if(error?.name==="TypeError"&&/fetch|network|load/i.test(error.message||"")) return "Could not reach Google Drive. Check your internet connection and try again.";
    return error instanceof Error ? error.message : "Google Drive could not complete the request. Try again.";
  }
  function consumeDriveRedirect() {
    const fragment=new URLSearchParams(location.hash.slice(1));
    if(!fragment.has("access_token")&&!fragment.has("error")) return null;
    const expectedState=sessionStorage.getItem(DRIVE_OAUTH_STATE_KEY);
    const returnRoute=sessionStorage.getItem(DRIVE_OAUTH_RETURN_KEY)||"#/";
    sessionStorage.removeItem(DRIVE_OAUTH_STATE_KEY);
    sessionStorage.removeItem(DRIVE_OAUTH_RETURN_KEY);
    history.replaceState(history.state,"",`${location.pathname}${location.search}${returnRoute}`);
    if(!expectedState||fragment.get("state")!==expectedState) {
      return {error:"Google Drive sign-in could not be verified. Try again."};
    }
    if(fragment.has("error")) return {error:"Google Drive sign-in did not complete. Try again."};
    return {
      access_token:fragment.get("access_token"),
      expires_in:Number(fragment.get("expires_in"))||3600
    };
  }
  function redirectDriveAuthorization(clientId,scope,prompt) {
    const redirectUri=window.LECOOOKBOOOK_CONFIG?.googleOAuthRedirectUri;
    if(!redirectUri||`${location.origin}${location.pathname}`!==redirectUri) return false;
    const state=crypto.randomUUID();
    sessionStorage.setItem(DRIVE_OAUTH_STATE_KEY,state);
    sessionStorage.setItem(DRIVE_OAUTH_RETURN_KEY,location.hash||"#/");
    const params=new URLSearchParams({
      client_id:clientId,
      redirect_uri:redirectUri,
      response_type:"token",
      scope:`${scope} openid email profile`,
      include_granted_scopes:"true",
      state
    });
    if(prompt) params.set("prompt",prompt);
    location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
    return true;
  }
  function refreshViewAfterDriveConnection() {
    void flushCookbookSave();
    const cookbookPanel=document.getElementById("cookbook-settings");
    if(cookbookPanel) cookbookPanel.hidden=!canManageCookbook();
    if(!canManageContributors()) {
      document.getElementById("contributor-settings")?.remove();
      document.getElementById("visitor-settings")?.remove();
      document.getElementById("neon-usage-settings")?.remove();
    }
    const settingsEdited=document.getElementById("settings-fields")?.dataset?.edited==="true";
    if(location.hash===renderedHash&&(settingsEdited||draftCheck?.())) {
      document.querySelector("#help-dialog[open]")?.close();
      return;
    }
    if(managedDrive()&&location.hash===renderedHash&&document.getElementById("cooking-overlay")) {
      const id=decodeURIComponent(renderedHash.split("/")[2]);
      if(managedCatalogStatus==="loading"||recipes.some(recipe=>recipe.id===id)) return;
    }
    route();
  }
  async function completeDriveConnection(response,{silent=false}={}) {
    const authorization={access_token:response.access_token,expires_at:DriveOAuthCache.expiresAt(response)};
    connectingDrive=true;
    clearTimeout(driveExpiryTimer);
    updateDriveButton();
    try {
      recipes=await RecipeService.initDrive(authorization.access_token);
      driveConnected=true;
      driveAuthorization=authorization;
      if(!DriveOAuthCache.save(authorization)&&!silent) toast("Connected, but this browser could not remember the Drive session.");
      const remaining=authorization.expires_at-Date.now();
      if(remaining>0) driveExpiryTimer=setTimeout(updateDriveButton,remaining);
      await refreshBackgroundImage();
      if(!silent) toast("Connected to Google Drive");
      return true;
    } catch(error) {
      if(driveErrorStatus(error)===401) DriveOAuthCache.clear(authorization.access_token);
      clearTimeout(driveExpiryTimer);
      driveAuthorization=null;
      RecipeService.disconnectDrive();
      driveConnected=false;
      applyBackgroundImage("");
      if(!silent) toast(`Could not connect to Google Drive. ${driveErrorMessage(error)}`);
      return false;
    } finally {
      connectingDrive=false;
      updateDriveButton();
      refreshViewAfterDriveConnection();
    }
  }
  async function restoreDriveConnection() {
    const cached=DriveOAuthCache.load();
    if(DriveOAuthCache.usable(cached)) await completeDriveConnection(cached,{silent:true});
  }
  function loadDirectGoogleDriveClient() {
    const script=document.createElement("script");
    script.src="https://accounts.google.com/gsi/client";
    script.async=true;
    script.onerror=()=>{ script.remove(); };
    document.head.appendChild(script);
  }
  async function loadAccountPreferences(authorization,restored) {
    try {
      const result=restored===undefined?await CookbookConnection.request("/api/preferences",{token:authorization.token}):restored;
      if(result===null) throw new Error("Could not load preferences.");
      if(managedAuthorization?.token!==authorization.token) return;
      useAccountPreferences(result,authorization);
      applyTheme();
      accountPreferencesMessage="";
    } catch(error) {
      if(managedAuthorization?.token!==authorization.token) return;
      if(driveErrorStatus(error)===401) return error;
      accountPreferencesMessage="Could not load preferences from your Google account. Reload the page to try again.";
    }
  }
  async function connectManagedOnLoad(handoff,{cached=handoff?null:(managedAuthorization||CookbookConnection.load()),forceCatalog=false}={}) {
    if(handoff?.error) {
      toast(handoff.error);
      return loadManagedGuest(null,{forceCatalog});
    }
    if(!handoff&&!cached) return loadManagedGuest(null,{forceCatalog});
    if(cached?.expiresAt<=Date.now()) return expireManagedConnection(cached.token);
    neonSessionReady=false;
    connectingDrive=true;
    updateDriveButton();
    const loadingPublic=publicCatalogMode()&&managedCatalogStatus==="loading";
    const cachedNeonCatalog=loadingPublic&&neonCookbook()&&cached&&CookbookConnection.cachedPublicCatalog();
    const publicCatalog=loadingPublic&&(cachedNeonCatalog?Promise.resolve(cachedNeonCatalog):
      CookbookConnection.loadPublicCatalog({force:forceCatalog}));
    const browsing=publicCatalog&&loadManagedGuest(publicCatalog);
    let guestFallback=false, writeUnavailable=false, reader=false, preferencesLoad;
    try {
      let authorization=cached, bootstrap;
      if(publicCatalogMode()) {
        managedAuthorization=cached;
        if(cached) bootstrap=await CookbookConnection.restoreContributor(cached);
        else bootstrap=await CookbookConnection.exchange(handoff,{bootstrap:true});
        if(cached&&managedAuthorization!==cached) return;
        authorization=bootstrap.authorization;
      } else if(!authorization) authorization=await CookbookConnection.exchange(handoff);
      managedAuthorization=authorization;
      reader=publicCatalogReader();
      if(neonCookbook()) {
        neonSessionReady=true;
        updateDriveButton();
        if(handoff) toast("Signed in to the cookbook.");
      }
      preferencesLoad=loadAccountPreferences(authorization,bootstrap?.preferences);
      if(reader&&!neonCookbook()) {
        if(!browsing) resetManagedCatalog();
      } else {
        recipes=await RecipeService.initManaged(authorization,{
          publicCatalog:browsing&&browsing.then(()=>cachedNeonCatalog
            ? CookbookConnection.cachedNeonCatalogAt(bootstrap?.overlay?.catalogRevision)||CookbookConnection.loadPublicCatalog({force:true})
            : publicCatalog),
          overlay:bootstrap?.overlay
        });
        driveConnected=true;
        managedCatalogStatus="available";
      }
      const preferencesError=await preferencesLoad;
      if(managedAuthorization?.token!==authorization.token) return;
      if(preferencesError) throw preferencesError;
      if(driveConnected) void refreshBackgroundImage();
      managedExpired=false;
      managedWriteUnavailable=false;
      clearTimeout(driveExpiryTimer);
      driveExpiryTimer=setTimeout(expireManagedConnection,Math.max(0,authorization.expiresAt-Date.now()));
      if(handoff&&!neonCookbook()) toast("Signed in to the cookbook.");
    } catch(error) {
      if(error.reason==="driveSessionChanged") return;
      guestFallback=!managedAuthorization||driveErrorStatus(error)===401;
      if(!guestFallback&&publicCatalogMode()) {
        writeUnavailable=true;
        managedWriteUnavailable=true;
        if(!browsing) resetManagedCatalog();
        toast(`Could not connect to recipe editing. ${error.message}`);
      } else if(!guestFallback) {
        managedCatalogStatus="error";
        toast(`Could not open the shared cookbook. ${error.message}`);
      } else if(!managedAuthorization) toast(error.message);
    } finally {
      await preferencesLoad;
      connectingDrive=false;
      updateDriveButton();
    }
    if(browsing) {
      if(guestFallback&&managedAuthorization) {
        if(cachedNeonCatalog) return expireManagedConnection(managedAuthorization.token,{
          publicCatalog:CookbookConnection.loadPublicCatalog({force:forceCatalog})
        });
        if(driveConnected) return expireManagedConnection(managedAuthorization.token,{publicCatalog});
        expireManagedConnection(managedAuthorization.token,{keepPublished:true});
      }
      await browsing;
      refreshViewAfterDriveConnection();
    } else if(guestFallback) {
      if(managedAuthorization) await expireManagedConnection();
      else await loadManagedGuest();
    } else if(writeUnavailable||(reader&&!neonCookbook())) await loadManagedGuest();
    else refreshViewAfterDriveConnection();
  }
  async function loadManagedGuest(publicCatalog=null,{forceCatalog=false}={}) {
    managedCatalogStatus="loading";
    if(!publicCatalog&&forceCatalog&&neonCookbook()) publicCatalog=CookbookConnection.loadPublicCatalog({force:true});
    const loading=RecipeService.initManaged(null,{publicCatalog});
    if(publicCatalogMode()) recipes=RecipeService.getCache();
    updateDriveButton();
    refreshViewAfterDriveConnection();
    try {
      recipes=await loading;
      managedCatalogStatus="available";
    } catch(error) {
      if(error.reason==="driveSessionChanged") return;
      managedCatalogStatus=driveErrorStatus(error)===401?"private":"error";
    }
    if(publicCatalogMode()) void CookbookConnection.recordVisit();
    updateDriveButton();
    refreshViewAfterDriveConnection();
  }
  async function reconcileContributorError(error,authorization=managedAuthorization) {
    if(!publicCatalogMode()||!authorization||managedAuthorization?.token!==authorization.token) return;
    if(driveErrorStatus(error)===401) await expireManagedConnection(authorization.token);
    else if(driveErrorStatus(error)===403&&["contributorRequired","cookbookAdminRequired","contributorRosterAdminRequired"].includes(error.reason)) {
      document.getElementById("contributor-settings")?.remove();
      document.getElementById("visitor-settings")?.remove();
      document.getElementById("neon-usage-settings")?.remove();
      await connectManagedOnLoad(null);
    }
  }
  function resetManagedCatalog() {
    driveConnected=false;
    RecipeService.disconnectDrive();
    recipes=RecipeService.getCache();
    applyBackgroundImage("");
  }
  function resetManagedConnection({keepPublished=false}={}) {
    clearTimeout(driveExpiryTimer);
    managedAuthorization=null;
    neonSessionReady=false;
    pendingAccountPreferences=null;
    sendingAccountPreferences=null;
    accountPreferencesFailed=false;
    accountPreferencesStored=false;
    accountPreferencesMessage="";
    Inventory.setAccountPreferences(null);
    managedWriteUnavailable=false;
    if(!keepPublished) resetManagedCatalog();
    applyTheme();
  }
  function expireManagedConnection(token=managedAuthorization?.token,{keepPublished=false,publicCatalog=null}={}) {
    CookbookConnection.clear(token);
    managedExpired=true;
    resetManagedConnection({keepPublished});
    if(!keepPublished) {
      const cached=neonCookbook()&&!publicCatalog&&CookbookConnection.cachedPublicCatalog();
      return loadManagedGuest(cached?Promise.resolve(cached):publicCatalog);
    }
  }
  async function connectManaged() {
    if(canSignOut()) {
      if(!canLeaveDraft()) return;
      if(pendingAccountPreferences&&!confirm("Discard your unsynced preferences and sign out?")) return;
      if(submittedRecipeDrafts.size&&!confirm("Discard your unsaved recipe drafts and sign out?")) return;
      submittedRecipeDrafts.clear();
      const token=managedAuthorization.token;
      resetManagedConnection();
      watchDraft();
      const browsing=loadManagedGuest();
      try { await CookbookConnection.logout(token); toast("Signed out of the cookbook."); }
      catch { toast("Signed out in this tab. The server session will expire automatically."); }
      await browsing;
      return;
    }
    if(managedAuthorization&&!driveSessionExpired()) { await connectManagedOnLoad(null); return; }
    if(!canLeaveDraft()||(submittedRecipeDrafts.size&&!confirm("Signing in leaves this page and discards unsaved recipe drafts. Continue?"))) return;
    connectingDrive=true;
    leavingForGoogle=true;
    updateDriveButton();
    try { await CookbookConnection.start(); }
    catch(error) { leavingForGoogle=false; connectingDrive=false; updateDriveButton(); toast(error.message); }
  }
  function connectDrive() {
    if(connectingDrive||(!publicCatalogMode()&&managedCatalogStatus==="loading")) return;
    if(pendingRatings.size||savingSettings||sendingAccountPreferences||anyRecipeWritePending()) {
      toast("Wait for the current save to finish, then connect to Google Drive.");
      return;
    }
    if(location.protocol!=="http:"&&location.protocol!=="https:") {
      toast("Google Drive sign-in requires an http(s) app URL. Open the hosted app URL (for example GitHub Pages) instead of file://.");
      return;
    }
    if(managedDrive()) { void connectManaged(); return; }
    const clientId=window.LECOOOKBOOOK_CONFIG?.googleOAuthClientId;
    if(!clientId){
      toast("Configure googleOAuthClientId in frontend/config.js.");
      navigate("#/settings");
      return;
    }
    if(!window.google?.accounts?.oauth2){
      if(!document.querySelector('script[src="https://accounts.google.com/gsi/client"]')) loadDirectGoogleDriveClient();
      toast("Google sign-in is still loading. Try again.");
      return;
    }
    const prompt=driveConnected&&!driveSessionExpired()?"select_account":"";
    connectingDrive=true;
    updateDriveButton();
    const signInFailed=()=>{
      connectingDrive=false;
      updateDriveButton();
      toast("Google Drive sign-in didn’t complete. Try again.");
    };
    const driveScope=window.LECOOOKBOOOK_CONFIG?.googleDriveScope||"https://www.googleapis.com/auth/drive";
    try {
      const tokenClient=google.accounts.oauth2.initTokenClient({
        client_id:clientId,
        scope:`${driveScope} openid email profile`,
        error_callback:error=>{
          if(error?.type==="popup_failed_to_open"&&redirectDriveAuthorization(clientId,driveScope,prompt)) return;
          signInFailed();
        },
        callback:async response=>{
          if(response.error||!response.access_token){signInFailed();return;}
          await completeDriveConnection(response);
        }
      });
      tokenClient.requestAccessToken({prompt});
    } catch { signInFailed(); }
  }
  function toast(message) {
    const region=document.getElementById("toast-region");
    const el=document.createElement("div");el.className="toast";el.textContent=Forms.displayText(message);region.appendChild(el);
    setTimeout(()=>el.remove(),3500);
  }
  return {init,toast};
})();

window.addEventListener("DOMContentLoaded",()=>App.init());
