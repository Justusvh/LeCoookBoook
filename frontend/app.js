const App = (() => {
  const app=document.getElementById("app");
  const appInstall=typeof AppInstall==="undefined"?null:AppInstall;
  let recipes=[], ghostRecipes=[], layout="grid", recipeSort="title-asc", searchScope="all", searchMode="all", catalogConnected=false, connectingCookbook=false, filter={search:"",category:[],time:[],rating:[],cuisine:[],meat:[],pots:[]};
  let draftCheck=null, renderedHash=null, routeIndex=0, routeGeneration=0, cookActionObserver=null;
  const dashboardSearches=new WeakMap();
  const searchModes={all:"Name or ingredient",name:"Name only",ingredient:"Ingredient only"};
  const pendingRatings=new Map();
  const submittedRecipeDrafts=new Map();
  const formRecipeDrafts=new WeakMap();
  const pendingRecipeSaves=new Map();
  const deviceUploadErrors=new Map();
  let deletingRecipeId=null;
  const discardMessage="You have unsaved recipe changes. Leave without saving?";
  const countries=["India","France","Italy","Japan","Mexico","Spain","Thailand","United States"];
  const timeOptions=["15","30","45","60"];
  const favouriteHeart=`<svg class="favourite-heart" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.5C9.4 18.5 3 14.4 3 9.2a4.7 4.7 0 0 1 9-1.9 4.7 4.7 0 0 1 9 1.9c0 5.2-6.4 9.3-9 11.3Z"/></svg>`;
  const shareIcon=`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V3m-4 4 4-4 4 4M7 11H5v10h14V11h-2"/></svg>`;
  const downloadIcon=`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v6h16v-6"/></svg>`;
  const navIcon=path=>`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  const bookIcon=navIcon('<path d="M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15"/>');
  const panIcon=navIcon('<ellipse cx="9" cy="13" rx="7" ry="3"/><path d="M2 13l1 4c1 4 11 4 12 0l1-4m-1-1.6 5-5a1.4 1.4 0 0 1 2 2l-6 5M7 7c1-1.5-1-2.5 0-4m4 4c1-1.5-1-2.5 0-4"/>');
  const plannerIcon=navIcon('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01"/>');
  const settingsIcon=navIcon('<path d="M9.5 4.5 10 2h4l.5 2.5 2.5 1.4 2.4-.8 2 3.5-1.9 1.7v3.4l1.9 1.7-2 3.5-2.4-.8-2.5 1.4L14 22h-4l-.5-2.5L7 18.1l-2.4.8-2-3.5 1.9-1.7v-3.4L2.6 8.6l2-3.5 2.4.8Z"/><circle cx="12" cy="12" r="3.5"/>');
  const adminModeIcon=navIcon('<path d="m12 2 2.2 4.4 4.9.7-3.5 3.4.8 4.8-4.4-2.3-4.4 2.3.8-4.8-3.5-3.4 4.9-.7L12 2Z"/><path d="M5 21c.7-3.2 3-4.8 7-4.8s6.3 1.6 7 4.8"/>');
  const readerModeIcon=navIcon('<circle cx="12" cy="8" r="4"/><path d="M4 21c.8-4.1 3.5-6.2 8-6.2s7.2 2.1 8 6.2"/>');
  const recipeTabs=[
    {hash:"#/favourites",label:"Favourites",icon:favouriteHeart},
    {hash:"#/",label:"Recipes",icon:bookIcon},
    {hash:"#/experimental",label:"Experimental",icon:panIcon}
  ];
  const ST_LUCIA_COLLECTION="st-lucia";
  const ST_LUCIA_ROOT="#/guest/st-lucia";
  const stLuciaTabs=[
    {hash:`${ST_LUCIA_ROOT}/favourites`,label:"Favourites",icon:favouriteHeart},
    {hash:ST_LUCIA_ROOT,label:"St Lucia recipes",icon:bookIcon}
  ];
  const thresholdFilters=new Set(["time","rating","pots"]);
  const backgrounds=CookbookSettings.backgrounds;
  const cookingColorProperties={
    instructions:"--cook-instruction-color",
    ingredients:"--cook-ingredient-color",
    temperature:"--temperature-color",
    time:"--time-color"
  };
  let refreshingApp=false;
  let pendingAccountPreferences=null, sendingAccountPreferences=null, favouriteChangesStored=true;
  let accountPreferencesMessage="", accountPreferencesFailed=false, accountPreferencesStored=false;
  let sessionExpiryTimer=null, planningAccount=null;
  let viewAsNonAdmin=false;
  let managedAuthorization=null, managedExpired=false, managedCatalogStatus=null, managedWriteUnavailable=false;
  let leavingForGoogle=false, neonSessionReady=false;
  let stLuciaMode=false, stLuciaStatus=null, stLuciaRequest=null, stLuciaSnapshot=null;
  let stLuciaAccountFavourites=null;
  let stLuciaRecipeIds=null, stLuciaAdminRequest=null;

  function neonCookbook() { return Boolean(window.LECOOOKBOOOK_CONFIG?.neonBackendUrl); }
  function canInstallCookbook() { return !stLuciaMode&&appInstall?.available(); }
  function signedInReader() { return managedAuthorization?.actor.role==="reader"; }
  function canAddRecipe() { return !stLuciaMode&&(!neonCookbook()||(catalogConnected&&!sessionExpired()&&RecipeService.canCreateRecipe())); }
  function sessionExpiredMessage() { return "Your cookbook session expired. Sign in again and retry."; }
  function editPermissionMessage() {
    return canAddRecipe()?"Only the recipe creator or a cookbook admin can change this recipe.":"Sign in to edit recipes you created.";
  }

  function cuisineOptions(source=recipes) {
    const options = new Map(countries.map(name => [Inventory.originKey(name), name]));
    Inventory.cuisineNames(source).forEach(name => options.set(Inventory.originKey(name), name));
    return [...options.values()].sort((a,b) => a.localeCompare(b));
  }

  function isStLuciaPath() {
    return /\/stLucia(?:\.html)?$/.test(location.pathname);
  }
  function isStLuciaHash(hash) {
    return hash===ST_LUCIA_ROOT||hash.startsWith(`${ST_LUCIA_ROOT}/`);
  }
  function isStLuciaRoute() {
    return isStLuciaPath()||isStLuciaHash(location.hash);
  }
  function locationHash() {
    return location.hash||(stLuciaMode?ST_LUCIA_ROOT:"#/");
  }
  function appHash(hash) {
    if(!stLuciaMode||isStLuciaHash(hash)) return hash;
    return hash==="#/"?ST_LUCIA_ROOT:`${ST_LUCIA_ROOT}${hash.slice(1)}`;
  }
  function stLuciaPagePath(hash) {
    const path=hash.slice(ST_LUCIA_ROOT.length);
    if(!/^\/(?:favourites|planning|shopping-list|settings|help|(?:recipe|cook)\/[^/]+)$/.test(path)) return "/";
    try { decodeURIComponent(path); return path; }
    catch { return "/"; }
  }
  async function loadStLucia() {
    try {
      const snapshot=await CookbookConnection.loadStLucia();
      const signature=JSON.stringify(snapshot);
      if(signature===stLuciaSnapshot) return;
      recipes=snapshot.recipes.map(recipe=>CookbookSettings.normalizeRecipe(recipe));
      ShoppingList.setGuestRecipes(recipes);
      stLuciaStatus="available";
      stLuciaSnapshot=signature;
      if(managedAuthorization) retryAccountPreferences();
      if(document.getElementById("cooking-overlay")) return;
    } catch {
      if(document.getElementById("cooking-overlay")) return;
      stLuciaStatus="error";
      stLuciaSnapshot=null;
      recipes=[];
    } finally {
      stLuciaRequest=null;
    }
    route();
  }
  function refreshStLucia() {
    return stLuciaRequest??=loadStLucia();
  }
  function renderStLuciaStatus() {
    const message=stLuciaStatus==="loading"?"Loading guest recipes…":"Could not load the guest recipes.";
    app.innerHTML=`<div class="app-shell"><main class="main">
      <section class="card recipe-save-status"><h1>St Lucia recipes</h1><p role="status">${message}</p>
        ${stLuciaStatus==="error"?'<button type="button" class="button button-ghost" id="retry-st-lucia">Retry</button>':""}
      </section>
    </main></div>`;
    document.getElementById("retry-st-lucia")?.addEventListener("click",()=>{
      stLuciaStatus="loading";
      route();
      void refreshStLucia();
    });
  }
  function refreshStLuciaAccountView() {
    updateConnectionControls();
    if(stLuciaStatus!=="available"||document.getElementById("cooking-overlay")) return;
    if(isActive("/settings")||isActive("/help")||isActive("/planning")||isActive("/shopping-list")||isActive("/recipe")) route();
    else refreshFavouriteView();
  }
  async function connectStLuciaOnLoad(handoff) {
    if(handoff?.error) {
      toast(handoff.error);
      return;
    }
    const cached=handoff?null:CookbookConnection.loadStLuciaAccount();
    if(!handoff&&!cached) return;
    connectingCookbook=true;
    updateConnectionControls();
    try {
      const authorization=cached||await CookbookConnection.exchange(handoff,{guest:true});
      managedAuthorization=authorization;
      const error=await loadAccountPreferences(authorization);
      if(error) throw error;
      if(managedAuthorization?.token!==authorization.token) return;
      if(authorization.actor.role==="admin") await RecipeService.init(authorization);
      startPlanningAccount(authorization);
      restorePendingFavouriteChanges(authorization);
      managedExpired=false;
      sessionExpiryTimer=setTimeout(()=>expireManagedConnection(authorization.token),Math.max(0,authorization.expiresAt-Date.now()));
      if(handoff) toast("Signed in to the cookbook.");
    } catch(error) {
      if(managedAuthorization) expireManagedConnection(managedAuthorization.token);
      else toast(error.message);
    } finally {
      connectingCookbook=false;
      refreshStLuciaAccountView();
      retryAccountPreferences();
    }
  }
  async function initStLucia(handoff) {
    Inventory.setGuestCollection(ST_LUCIA_COLLECTION);
    ShoppingList.setGuestCollection(ST_LUCIA_COLLECTION);
    applyTheme();
    stLuciaStatus="loading";
    route();
    const revalidate=()=>{
      if(!document.hidden) void refreshStLucia();
    };
    document.addEventListener("visibilitychange",revalidate);
    window.addEventListener("pageshow",event=>{ if(event.persisted) revalidate(); });
    window.addEventListener("online",revalidate);
    window.setInterval(revalidate,60000);
    await Promise.all([refreshStLucia(),connectStLuciaOnLoad(handoff)]);
  }
  async function init() {
    bindGlobal();
    const connectedCookbook=neonCookbook();
    const handoff=connectedCookbook&&!isStLuciaRoute()?CookbookConnection.takeHandoff():null;
    stLuciaMode=isStLuciaRoute();
    if(stLuciaMode) return initStLucia(handoff);
    const cached=connectedCookbook&&!handoff?CookbookConnection.load():null;
    const preferences=Inventory.cachedAccountPreferences(cached);
    if(preferences!==null) {
      Inventory.setAccountPreferences(preferences);
      accountPreferencesStored=true;
    }
    applyTheme();
    recipes=RecipeService.getCache();
    if(!connectedCookbook) { route(); return; }
    managedCatalogStatus="loading";
    const navigation=globalThis.performance?.getEntriesByType?.("navigation")?.[0];
    const forceCatalog=navigation?.type==="reload"||/(?:[?&])_dev_reload(?:=|&|$)/.test(location.search);
    await connectManagedOnLoad(handoff,{cached,forceCatalog});
  }
  function applyTheme(settings=Inventory.getSettings()) {
    const appearance=backgroundAppearance(settings);
    const theme=appearance.dark?"dark":"light";
    document.documentElement.dataset.theme=theme;
    applyBackgroundAppearance(settings,appearance);
    applyCookingTextColors(settings.cookingTextColors?.[theme]);
    const file=selectedBackgroundFile(settings);
    const background=backgrounds.find(option=>option.file===file);
    const imageSource=new URL(background.src,document.baseURI).href;
    document.documentElement.style.setProperty("--app-bg-image",`url("${imageSource}")`);
  }
  function normalizeBackgroundFile(file) {
    const filename=file==="default-bright.png"?"default.png":file;
    return backgrounds.some(background=>background.file===filename)?filename:null;
  }
  function selectedBackgroundFile(settings=Inventory.getSettings()) {
    const configured=window.LECOOOKBOOOK_CONFIG?.appBackgroundFile;
    return normalizeBackgroundFile(settings.backgroundFile)||(stLuciaMode?"StLucia.png":normalizeBackgroundFile(configured))||"default.png";
  }
  function backgroundPercent(value,maximum) {
    return typeof value==="number"&&Number.isFinite(value)?Math.round(Math.max(0,Math.min(maximum,value))):null;
  }
  function backgroundAppearance(settings) {
    const theme=settings.theme||"system";
    const dark=theme==="dark"||(theme==="system"&&matchMedia("(prefers-color-scheme:dark)").matches);
    const stLuciaDefault=stLuciaMode?50:null;
    return {dark,saturation:backgroundPercent(settings.backgroundSaturation,150)??stLuciaDefault??(dark?82:88),opacity:backgroundPercent(settings.backgroundOpacity,100)??stLuciaDefault??100};
  }
  function applyBackgroundAppearance(settings,appearance) {
    const style=document.documentElement.style;
    for(const [key,value,maximum,fallback] of [["--app-bg-saturation",settings.backgroundSaturation,150,appearance.saturation],["--app-bg-opacity",settings.backgroundOpacity,100,appearance.opacity]]) {
      const percent=backgroundPercent(value,maximum)??fallback;
      style.setProperty(key,String(percent/100));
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
  function bindGlobal() {
    window.addEventListener("hashchange",route);
    window.addEventListener("online",retryAccountPreferences);
    window.addEventListener("online",()=>planningAccount?.retry());
    window.addEventListener("pageshow",event=>{
      if(event.persisted&&leavingForGoogle) {
        leavingForGoogle=false;
        connectingCookbook=false;
        updateConnectionControls();
      }
    });
    document.addEventListener("visibilitychange",()=>{
      if(managedAuthorization&&managedAuthorization.expiresAt<=Date.now()) expireManagedConnection();
      else if(!document.hidden) planningAccount?.retry();
      updateConnectionControls();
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
      const more=document.querySelector(".nav-more.open");
      if(more&&!event.target.closest("#menu-toggle, .nav-more")) {
        more.classList.remove("open");
        document.getElementById("menu-toggle").setAttribute("aria-expanded","false");
      }
      document.querySelectorAll(".filter-select[open]").forEach(menu=>{
        if(!menu.contains(event.target)) menu.open=false;
      });
    });
  }
  function recipeWritePending(id) {
    return pendingRecipeSaves.has(id)||deletingRecipeId===id;
  }
  function anyRecipeWritePending() {
    return pendingRecipeSaves.size>0||deletingRecipeId!==null;
  }
  function hasVolatileAccountPreferences() {
    return Object.keys({...sendingAccountPreferences,...pendingAccountPreferences}).some(key=>
      key!=="favouriteRecipes"||!favouriteChangesStored);
  }
  function volatilePlanning() {
    return planningAccount?.pending().some(entry=>entry.volatile);
  }
  function warnBeforeUnload(event) {
    if (!anyRecipeWritePending()&&!submittedRecipeDrafts.size&&!draftCheck?.()&&!hasVolatileAccountPreferences()&&!volatilePlanning()) return;
    event.preventDefault();
    event.returnValue="";
  }
  function syncDraftWarning() {
    if (anyRecipeWritePending()||submittedRecipeDrafts.size||draftCheck?.()||hasVolatileAccountPreferences()||volatilePlanning()) window.addEventListener("beforeunload",warnBeforeUnload);
    else window.removeEventListener("beforeunload",warnBeforeUnload);
  }
  function watchDraft(check=null) {
    draftCheck=check;
    syncDraftWarning();
  }
  function canLeaveDraft() {
    return !draftCheck?.() || confirm(renderedHash===appHash("#/planning")?"Discard unsaved changes to this plan?":discardMessage);
  }
  function navigate(hash) {
    hash=appHash(hash);
    if (hash===locationHash() || !canLeaveDraft()) return;
    watchDraft();
    if(hash===recipeListOrigin()) history.back();
    else location.hash=hash;
  }
  function sessionExpired() {
    return Boolean(managedAuthorization&&managedAuthorization.expiresAt<=Date.now());
  }
  function isCookbookAdmin() { return neonCookbook()&&!stLuciaMode&&catalogConnected&&!sessionExpired()&&RecipeService.canManageCookbook(); }
  function canManageCookbook() { return isCookbookAdmin()&&!viewAsNonAdmin; }
  function canManageContributors() { return neonCookbook()&&managedAuthorization?.actor.role==="admin"&&canManageCookbook(); }
  function canSignOut() {
    return (stLuciaMode?Boolean(managedAuthorization):(catalogConnected||signedInReader()))&&!sessionExpired();
  }
  function connectionButtonLabel() {
    if(connectingCookbook) return neonSessionReady?"Signed in":"Connecting…";
    if(canSignOut()) return "Sign out";
    if(managedAuthorization&&!sessionExpired()) return "Retry cookbook";
    return managedExpired?"Sign in again":"Sign in with Google";
  }
  function connectionStatusText() {
    if(stLuciaMode) return managedAuthorization ? `Signed in as ${managedAuthorization.actor.email}.` : "";
    if(signedInReader()) return `Signed in as ${managedAuthorization.actor.email}. You can add recipes and edit recipes you created.`;
    if(catalogConnected||(connectingCookbook&&neonSessionReady)) {
      return `Signed in as ${managedAuthorization.actor.email} (${managedAuthorization.actor.role}).`;
    }
    if(managedWriteUnavailable) return "The public cookbook is available. Editing is temporarily unavailable.";
    if(managedAuthorization&&!connectingCookbook) return "Google sign-in succeeded. The shared cookbook could not be loaded.";
    return managedCatalogNotice()||"Anyone can browse recipes. Sign in with Google to add recipes and edit your own.";
  }
  function signInBusy() {
    return connectingCookbook||Boolean(sendingAccountPreferences);
  }
  function updateConnectionControls() {
    for(const id of ["cookbook-auth","settings-cookbook-auth"]) {
      const button=document.getElementById(id);
      if(button) {
        button.textContent=connectionButtonLabel();
        button.disabled=signInBusy();
        if(id==="cookbook-auth") button.hidden=canSignOut();
      }
    }
    const addButton=document.getElementById("add-google-auth");
    if(addButton) {
      addButton.textContent=addGoogleButtonLabel();
      addButton.disabled=signInBusy();
    }
    const uploadButton=document.getElementById("recipe-upload");
    if(uploadButton?.dataset?.recipeUploadConnect!==undefined) uploadButton.disabled=signInBusy();
    const status=document.getElementById("cookbook-connection-status");
    if(status) status.textContent=connectionStatusText();
    const preferenceFields=document.getElementById("personal-preferences");
    if(preferenceFields) preferenceFields.inert=connectingCookbook||managedCatalogStatus==="loading";
    document.querySelectorAll("[data-favourite-recipe]").forEach(button=>{button.disabled=!canToggleFavourite();});
    const adminSettings=document.getElementById("admin-settings");
    if(adminSettings) adminSettings.hidden=!canManageContributors();
    const importButton=document.getElementById("import-guest-favourites");
    if(importButton) importButton.disabled=!canToggleFavourite();
  }
  function cookbookRecipeTabs() { return stLuciaMode?stLuciaTabs:(canManageCookbook()?[...recipeTabs,{hash:"#/ghosted",label:"Ghost recipes",icon:panIcon}]:recipeTabs); }
  function recipeTab(hash=locationHash()) {
    return cookbookRecipeTabs().find(tab=>tab.hash===hash);
  }
  function recipeListOrigin() {
    const origin=history.state?.fromRecipeList;
    if(origin===appHash("#/planning")) return origin;
    return recipeTab(origin===true?"#/":origin??null)?.hash;
  }
  function pendingCooking() {
    const saved=CookSession.read(planningCollection());
    if(!saved) return null;
    if(stLuciaMode&&saved.dishes.some(dish=>!recipes.some(r=>r.id===dish.recipe.id))) return null;
    return saved;
  }
  function cookingReminder() {
    const saved=pendingCooking();
    if(!saved) return "";
    const titles=saved.dishes.map(dish=>Forms.escapeDisplayText(dish.recipe.title)).join(" · ");
    return `<aside class="meal-reminder"><strong>${titles}</strong>
      <button class="button button-primary" id="resume-meal">Resume coooking</button>
      <button class="button button-ghost" id="discard-meal">Discard</button>
      <small>Reopen coooking mode to hear timer alarms.</small>
    </aside>`;
  }
  function shell(content) {
    return `<div class="app-shell">${shellHeader()}${content}</div>`;
  }
  function shellHeader() {
    const helpActive=isActive("/help");
    const planner={hash:appHash(`#/${lastPlanningPage()}`),label:"Planner",icon:plannerIcon};
    const activeTab=isActive("/planning")||isActive("/shopping-list")?planner:recipeTab();
    return `<header class="navbar"><div class="nav-inner"><button class="brand" data-nav="${appHash("#/")}" aria-label="${stLuciaMode?"St Lucia recipes":"Le CoookBoook home"}"><img class="brand-mark" src="assets/app-icon-192.png" width="38" height="38" alt=""><span class="brand-name">Le CoookBoook</span></button>
      <nav class="recipe-tabs" aria-label="Main">
        ${[...cookbookRecipeTabs(),planner].map(tab=>`<a class="recipe-tab" href="${tab.hash}" data-nav="${tab.hash}" ${tab===activeTab?'aria-current="page"':""}>${tab.icon}${tab.label}</a>`).join("")}
      </nav>
      <nav class="nav-links" aria-label="Cookbook tools">
        ${isCookbookAdmin()?`<button type="button" class="nav-link admin-mode-toggle${viewAsNonAdmin?" is-preview":""}" id="admin-mode-toggle" aria-label="${viewAsNonAdmin?"Non-admin preview. Switch to admin view":"Admin mode. Switch to non-admin view"}" title="${viewAsNonAdmin?"Non-admin preview · switch to admin view":"Admin mode · switch to non-admin view"}" aria-pressed="${viewAsNonAdmin}">${viewAsNonAdmin?readerModeIcon:adminModeIcon}</button>`:""}
        <button class="nav-link ${isActive("/settings")?"active":""}" data-nav="${appHash("#/settings")}" aria-label="Settings" title="Settings">${settingsIcon}<span>Settings</span></button>
        ${helpActive?`<span class="nav-link active help-current" aria-current="page">${Forms.helpIcon}<span>Help</span></span>`:`<button type="button" class="nav-link" id="page-help" aria-label="Help" title="Help" aria-haspopup="dialog">${Forms.helpIcon}<span>Help</span></button>`}
        <button class="hamburger" id="menu-toggle" aria-label="More options" aria-controls="nav-more" aria-expanded="false">☰</button>
        <div class="nav-more" id="nav-more">
          ${canInstallCookbook()?'<button class="nav-link nav-install" type="button" data-install-entry aria-haspopup="dialog">Install app</button>':""}
          ${!stLuciaMode&&neonCookbook()?`<button class="button button-ghost auth-button" id="cookbook-auth" ${canSignOut()?"hidden":""} ${signInBusy()?"disabled":""}>${connectionButtonLabel()}</button>`:""}
        </div>
      </nav></div></header>
      ${planningAccount?'<div id="planning-sync" class="card shopping-warning" role="status" hidden></div>':""}
      ${cookingReminder()}`;
  }
  function bindShell(helpTopic="home",context) {
    if(planningAccount) updatePlanningStatus();
    document.getElementById("resume-meal")?.addEventListener("click",()=>{
      const saved=pendingCooking();
      if(saved&&canLeaveDraft()) startCooking(saved.anchor);
    });
    document.getElementById("discard-meal")?.addEventListener("click",event=>{
      if(!confirm("Discard the saved coooking progress and timers for this meal?")) return;
      CookSession.discard(planningCollection());
      event.currentTarget.closest(".meal-reminder").remove();
    });
    document.querySelectorAll("[data-nav]").forEach(link=>link.addEventListener("click",event=>{
      if(link.tagName==="A"&&(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)) return;
      event.preventDefault();
      navigate(link.dataset.nav);
    }));
    document.getElementById("page-help")?.addEventListener("click",()=>{
      openHelp(typeof helpTopic==="function"?helpTopic():helpTopic,context);
    });
    document.getElementById("admin-mode-toggle")?.addEventListener("click",toggleAdminPreview);
    document.getElementById("toggle-admin-preview")?.addEventListener("click",toggleAdminPreview);
    const menuToggle=document.getElementById("menu-toggle");
    const nav=document.getElementById("nav-more");
    function closeMenu() {
      nav.classList.remove("open");
      menuToggle.setAttribute("aria-expanded","false");
    }
    nav?.parentElement?.addEventListener("keydown",event=>{
      if(event.key==="Escape"&&nav.classList.contains("open")) { closeMenu(); menuToggle.focus(); }
    });
    nav?.parentElement?.addEventListener("focusout",event=>{
      if(event.relatedTarget&&event.relatedTarget!==menuToggle&&!nav.contains(event.relatedTarget)) closeMenu();
    });
    menuToggle?.addEventListener("click",()=>{
      menuToggle.setAttribute("aria-expanded",String(nav.classList.toggle("open")));
    });
    document.querySelectorAll("[data-install-entry]").forEach(button=>button.addEventListener("click",()=>{
      if(nav.contains(button)) {
        closeMenu();
        menuToggle.focus();
      }
      appInstall.open();
    }));
    document.getElementById("cookbook-auth")?.addEventListener("click",connectCookbook);
    document.getElementById("retry-catalog")?.addEventListener("click",()=>{
      if(!signInBusy()&&managedCatalogStatus==="error") void connectManagedOnLoad(null);
    });
  }
  function isActive(path) {
    const hash=locationHash();
    const current=(stLuciaMode?stLuciaPagePath(hash):hash.slice(1)).split("/")[1]||"";
    return path==="/"?current==="":path===`/${current}`;
  }
  function toggleAdminPreview() {
    if(!isCookbookAdmin()) return;
    viewAsNonAdmin=!viewAsNonAdmin;
    route();
  }
  function canModifyRecipe(recipe) {
    if(viewAsNonAdmin&&isCookbookAdmin()) {
      const owner=typeof recipe?.author==="string"?recipe.author.trim().toLowerCase():"";
      return Boolean(recipe&&owner&&owner===managedAuthorization?.actor.email?.toLowerCase());
    }
    return Boolean(recipe&&!sessionExpired()&&RecipeService.canModifyRecipe(recipe));
  }
  function canDeleteRecipe(recipe) {
    return !stLuciaMode&&canModifyRecipe(recipe)&&RecipeService.canDeleteRecipe(recipe);
  }
  // The main collection includes the signed-in cook's own ghosts. Other ghosts
  // are available by direct link or in the admin tab only.
  function inRecipeCollection(recipe) {
    return recipe.ghosted!==true||(!stLuciaMode&&recipe.isOwner===true);
  }
  function recipeById(id) {
    return recipes.find(item=>item.id===id)||
      (!stLuciaMode&&neonCookbook()?RecipeService.getGhostRecipe(id):undefined);
  }
  function cacheGhostRecipes(records) {
    const ghosts=records.map(RecipeService.cacheDirectRecipe);
    const ids=new Set(ghosts.map(recipe=>recipe.id));
    recipes=[...recipes.filter(recipe=>!ids.has(recipe.id)),...ghosts.filter(inRecipeCollection)];
    return ghosts;
  }
  function recipeNameKey(name) {
    return String(name||"").trim().toLowerCase();
  }
  function recipeConflict(recipe,editingId) {
    const id=recipe.id||Forms.recipeId(recipe.title);
    const name=recipeNameKey(recipe.title);
    // An admin can overwrite an unlisted recipe they just ghosted, even when
    // it belongs to another cook and has left the main collection.
    const candidates=canManageCookbook()?[...recipes,...RecipeService.getGhostRecipes()]:recipes;
    const others=candidates.filter(item=>item.id!==editingId);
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
  async function route() {
    if(stLuciaMode!==isStLuciaRoute()) {
      if(!canLeaveDraft()) history.replaceState(history.state,"",renderedHash);
      else {
        CookMode.close();
        app.replaceChildren();
        location.reload();
      }
      return;
    }
    const nextHash=stLuciaMode?appHash(`#${stLuciaPagePath(locationHash())}`)
      :location.hash==="#/import"?"#/add/import":locationHash();
    const routeChanged=nextHash!==renderedHash;
    const nextIndex=history.state?.recipeRouteIndex;
    const hasRouteIndex=Number.isInteger(nextIndex);
    const listReturn=history.state?.recipeListReturn;
    const returningToRecipeList=listReturn?.hash===renderedHash&&nextIndex===routeIndex-1;
    if (!routeChanged && draftCheck) return;
    if (routeChanged && !canLeaveDraft()) {
      if (hasRouteIndex && nextIndex!==routeIndex) history.go(routeIndex-nextIndex);
      else history.replaceState({recipeRouteIndex:routeIndex},"",renderedHash);
      return;
    }

    const generation=++routeGeneration;
    const authorization=managedAuthorization;
    const isCurrent=()=>generation===routeGeneration&&locationHash()===nextHash&&authorization===managedAuthorization;
    applyTheme();
    EmojiPicker.close();
    const helpDialog=document.getElementById("help-dialog");
    if(helpDialog?.open) helpDialog.close();
    if(routeChanged) document.querySelector("#cookbook-share-dialog[open]")?.close();
    watchDraft();
    document.querySelector(".selector-modal")?.remove();
    cookActionObserver?.disconnect();
    cookActionObserver=null;
    CookMode.close();
    if (hasRouteIndex) routeIndex=nextIndex;
    else if (renderedHash!==null) routeIndex++;
    renderedHash=nextHash;
    const url=new URL(location.href);
    if(stLuciaMode||location.hash==="#/import") {
      url.hash=isStLuciaPath()&&nextHash===ST_LUCIA_ROOT?"":nextHash;
    }
    history.replaceState({...history.state,recipeRouteIndex:routeIndex},"",url.href);

    if(stLuciaMode&&stLuciaStatus!=="available") {
      renderStLuciaStatus();
      return;
    }
    const hash=stLuciaMode?stLuciaPagePath(nextHash):nextHash.slice(1);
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
      const [encodedId,query]=parts[2].split("?");
      const id=decodeURIComponent(encodedId);
      const plannedServings=query && RecipeUnits.servingCount(new URLSearchParams(query).get("servings"));
      const draft=stLuciaMode?null:submittedRecipeDrafts.get(id);
      let recipe=recipeById(id);
      // Loading the catalog or restoring a session routes here again with the correct access.
      if(!recipe&&!draft&&!stLuciaMode&&neonCookbook()&&managedCatalogStatus!=="loading"&&!connectingCookbook) {
        let ghost;
        try {
          ghost=await CookbookConnection.request(`/api/recipes/${encodeURIComponent(id)}`,{token:authorization?.token});
        } catch { /* Missing direct links use the regular not found view. */ }
        if(!isCurrent()) return;
        if(ghost?.id===id&&ghost.ghosted===true) {
          recipe=RecipeService.cacheDirectRecipe(ghost);
          rememberSavedRecipe(recipe);
        }
      }
      if(parts[3]==="edit" && (recipe||draft)) {
        if(recipeWritePending(id)) {
          toast("This recipe is still saving. You can reopen its editor when the save finishes.");
          renderedHash=`#/recipe/${encodeURIComponent(id)}`;
          history.replaceState(history.state,"",renderedHash);
          renderDetail(id);
        } else if(connectingCookbook&&!catalogConnected) renderDetail(id);
        else if(recipe?canModifyRecipe(recipe):canAddRecipe()) renderEditor(draft?.recipe||recipe,draft);
        else {
          toast(editPermissionMessage());
          renderDetail(id);
        }
      }
      else {
        renderDetail(id,plannedServings);
        if(routeChanged&&!hasRouteIndex&&(recipe||draft)) {
          window.scrollTo(0,0);
          if(draft||history.state?.recipeEntryMode) document.getElementById("recipe-detail-title").focus({preventScroll:true});
        }
      }
    } else if(hash.startsWith("/cook/"))renderCook(decodeURIComponent(hash.split("/")[2]));
    else if(hash==="/planning"||hash==="/shopping-list") {
      try { localStorage.setItem("lecoookboook.planner-page",hash.slice(1)); } catch { /* The default remains the shopping list. */ }
      renderPlanning(hash==="/planning",returningToRecipeList?listReturn.scrollY:undefined);
      if(routeChanged&&!hasRouteIndex) window.scrollTo(0,0);
    }
    else if(hash==="/settings")renderSettings();
    else if(hash==="/help")renderHelp();
    else {
      if(nextHash==="#/ghosted"&&canManageCookbook()) {
        try {
          const ghosts=await CookbookConnection.loadGhostRecipes(authorization);
          if(!isCurrent()) return;
          ghostRecipes=cacheGhostRecipes(ghosts);
        } catch(error) {
          if(!isCurrent()) return;
          toast(error.message);
          ghostRecipes=[];
        }
      }
      renderDashboard();
      // Restore after the browser finishes traversing history and the list is rendered.
      if(returningToRecipeList) requestAnimationFrame(()=>{
        if(history.state?.recipeRouteIndex===nextIndex) window.scrollTo(0,listReturn.scrollY);
      });
      else if(routeChanged&&!hasRouteIndex&&recipeTab(nextHash)) {
        window.scrollTo(0,0);
        document.querySelector('.recipe-tab[aria-current="page"]')?.focus({preventScroll:true});
      }
    }
  }
  function recipePotCount(recipe) {
    const value=recipe.pot_count;
    const count=typeof value==="string"&&/^\d+$/.test(value.trim())?Number(value):value;
    return Number.isSafeInteger(count)&&count>=0?count:null;
  }
  function dashboardContent(canAdd,query=filter.search) {
    const categories=CookbookSettings.categories();
    const collection=recipeTab()?.hash;
    const ghostOnly=collection==="#/ghosted";
    const sourceRecipes=ghostOnly?ghostRecipes:recipes;
    const potCounts=[...new Set(sourceRecipes.map(recipePotCount).filter(value=>value!==null))].sort((a,b)=>a-b);
    filter.category=CookbookSettings.categoryFilter(filter.category);
    filter.pots=filter.pots.filter(value=>potCounts.includes(Number(value)));
    const cuisineNames=cuisineOptions(sourceRecipes);
    const filterGroups={
      category:{label:"Category",options:categories,matches:(item,value)=>item.category===value},
      time:{label:"Time",options:timeOptions,matches:({cookMinutes},value)=>cookMinutes<=Number(value)},
      rating:{label:"Rating",options:["3","4","5"],matches:({recipe},value)=>recipeRating(recipe)>=Number(value)},
      cuisine:{label:"Cuisine",options:cuisineNames,matches:(item,value)=>item.cuisineKey===Inventory.originKey(value)},
      meat:{label:"Meat",options:CookbookSettings.meatTypes,matches:({recipe},value)=>recipe.meat_type===value},
      pots:{label:"Pot count",options:potCounts.map(String),matches:({potCount},value)=>potCount!==null&&potCount<=Number(value)}
    };
    const activeFilters=Object.keys(filterGroups).filter(key=>filter[key].length);
    const favourites=favouriteRecipes();
    const favouritesOnly=collection===appHash("#/favourites");
    const experimentalOnly=collection==="#/experimental";
    const matchesSearch=Forms.recipeSearch(query,searchMode);
    const searching=Boolean(query.trim());
    const visibleRecipes=sourceRecipes.filter(recipe=>favouritesOnly
      ? favourites[recipe.id]===true
      : ghostOnly?true:stLuciaMode?true:searching
        ? searchScope==="all"||searchScope===(recipe.experimental===true?"experimental":"approved")
        : (recipe.experimental===true)===experimentalOnly);
    const searchMatches=visibleRecipes.map(recipe=>{
      const cuisine=Inventory.originName(recipe.origin,cuisineNames);
      const cookMinutes=Forms.recipeFilterMinutes(recipe);
      return {recipe,cuisine,cuisineKey:Inventory.originKey(cuisine),potCount:recipePotCount(recipe),category:CookbookSettings.categoryName(recipe.category),cookMinutes};
    }).filter(({recipe,cuisine,category})=>{
      const text=`${recipe.title} ${recipe.origin} ${cuisine} ${dietaryLabels(recipe.meat_type).join(" ")} ${CookbookSettings.categorySearchText(category)}`;
      return matchesSearch(recipe,text);
    }).map(item=>({
      ...item,
      excludedBy:activeFilters.filter(key=>!filter[key].some(value=>filterGroups[key].matches(item,value)))
    }));
    const filtered=searchMatches.filter(item=>item.excludedBy.length===0);
    const groups=categories.map((category,index)=>({category,index,items:filtered.filter(item=>item.category===category)})).filter(group=>group.items.length);
    const compareTitles=(a,b)=>Forms.displayText(a.recipe.title).localeCompare(Forms.displayText(b.recipe.title));
    let compareRecipes=compareTitles;
    if(recipeSort==="time-asc") compareRecipes=(a,b)=>(a.cookMinutes-b.cookMinutes)||0;
    if(recipeSort==="rating-desc") compareRecipes=(a,b)=>recipeRating(b.recipe)-recipeRating(a.recipe)||compareTitles(a,b);
    if(recipeSort==="favourites-first"&&!favouritesOnly) {
      const isFavourite=item=>favourites[item.recipe.id]===true;
      compareRecipes=(a,b)=>Number(isFavourite(b))-Number(isFavourite(a))||compareTitles(a,b);
    }
    for(const {items} of groups) items.sort(compareRecipes);
    const filterMenus=Object.entries(filterGroups).map(([key,{label,options,matches}])=>{
      const compatible=searchMatches.filter(item=>item.excludedBy.every(group=>group===key));
      const visible=[...new Set([...options,...filter[key]])].filter(value=>
        filter[key].includes(value)||compatible.some(item=>matches(item,value))
      );
      return dashboardFilterGroup(key,label,visible);
    }).join("");
    let empty="";
    const catalogReady=sourceRecipes.length>0||!managedCatalogNotice();
    if(!filtered.length&&catalogReady) {
      let message=canAdd?"Add your first recipe to get started.":"No recipes have been added yet.";
      if(visibleRecipes.length) message="No recipes made the cut. Try a different search or fewer filters.";
      else if(favouritesOnly) message="Love at first bite? Tap the heart on a recipe to save it here.";
      else if(stLuciaMode) message="No recipes have been shared with St Lucia yet.";
      else if(ghostOnly) message="No ghosted recipes.";
      else if(experimentalOnly) message="No experimental recipes yet.";
      else if(recipes.length) message="No approved recipes yet.";
      empty=`<div class="empty-state"><div class="empty-icon" aria-hidden="true">🥣</div><h2>${message}</h2>
        ${canAdd&&!favouritesOnly?'<button class="button button-primary" id="empty-add">Add Recipe</button>':""}</div>`;
    }
    const chips=activeFilters.flatMap(key=>filter[key].map(value=>{
      const label=filterOptionLabel(key,value);
      return `<button type="button" class="filter-chip" data-remove-filter="${key}" value="${Forms.escapeHtml(value)}" aria-label="Remove ${Forms.escapeHtml(label)}">${Forms.escapeDisplayText(shortFilterLabel(key,value))} <span aria-hidden="true">×</span></button>`;
    })).join("");
    const countLabel=activeFilters.length?` (${activeFilters.length})`:"";
    const matches=`${filtered.length} ${filtered.length===1?"recipe":"recipes"}`;
    const status=catalogReady&&(searching||activeFilters.length)?`${matches} found`:"";
    const renderCard=({recipe})=>card(recipe,favourites[recipe.id]===true,favouritesOnly);
    return {chips,countLabel,showLabel:`Show ${matches}`,status,filterMenus,groups,renderCard,empty,recipeCount:visibleRecipes.length};
  }
  function searchStatus(message) {
    const mode=searchModes[searchMode];
    return message?`${message} · ${mode}`:mode;
  }
  function searchPlaceholder() {
    if(searchMode==="name") return "Search recipe names…";
    if(searchMode==="ingredient") return "Search ingredients…";
    return "Search recipes or ingredients…";
  }
  function dashboardGroup({category,items,index},renderCard) {
    return `<section class="recipe-category-group" data-id="${Forms.escapeHtml(category)}" aria-labelledby="recipe-category-${index}">
      <h2 class="recipe-category-heading" id="recipe-category-${index}">${Forms.escapeDisplayText(category)}</h2>
      <div class="recipe-grid ${layout==="list"?"list":""}" id="${index?`recipe-grid-${index}`:"recipe-grid"}">
        ${items.map(renderCard).join("")}
      </div>
    </section>`;
  }
  function dashboardResults({groups,renderCard,empty}) {
    if(!groups.length) return empty;
    return `<div class="recipe-groups">${groups.map(group=>dashboardGroup(group,renderCard)).join("")}</div>`;
  }
  // Remove missing siblings first so narrowing a search never moves retained photos.
  function syncDashboardItems(parent,items,key,render,update) {
    const wanted=new Set(items.map(key));
    const existing=new Map();
    for(const child of [...parent.children]) {
      if(wanted.has(child.dataset.id)) existing.set(child.dataset.id,child);
      else child.remove();
    }
    let next=parent.firstElementChild;
    for(const item of items) {
      const child=existing.get(key(item));
      if(!child) {
        if(next) next.insertAdjacentHTML("beforebegin",render(item));
        else parent.insertAdjacentHTML("beforeend",render(item));
        continue;
      }
      if(child!==next) parent.insertBefore(child,next);
      next=child.nextElementSibling;
      update(child,item);
    }
  }
  function updateDashboardResults(results,content,background) {
    const list=results.querySelector(".recipe-groups");
    if(!list||!content.groups.length) {
      results.innerHTML=dashboardResults(content);
      return;
    }
    const {groups,renderCard}=content;
    const template=background?document.createElement("template"):null;
    syncDashboardItems(list,groups,group=>group.category,group=>dashboardGroup(group,renderCard),(section,group)=>{
      syncDashboardItems(section.querySelector(".recipe-grid"),group.items,item=>item.recipe.id,renderCard,(element,item)=>{
        // Only a catalog or account refresh can change an existing card's contents.
        if(!background) return;
        template.innerHTML=renderCard(item);
        const replacement=template.content.firstElementChild;
        if(!element.isEqualNode(replacement)) element.replaceWith(replacement);
      });
    });
  }
  function recipeTotal(count) {
    return `${count.toLocaleString()} ${count===1?"recipe":"recipes"} total`;
  }
  function dashboardHeader(canAdd,recipeCount) {
    return `
      <header class="dashboard-head">
        <div class="dashboard-title">
          <h1><img src="assets/recipes-title.webp" alt="${stLuciaMode?"St Lucia recipes":"Recipes"}"></h1>
          ${recipeCount||!managedCatalogNotice()?`<p class="recipe-count">${recipeTotal(recipeCount)}</p>`:""}
        </div>
        ${canAdd?`<button class="button button-primary" id="add-recipe"><span aria-hidden="true">＋</span> Add Recipe</button>`:""}
      </header>
      ${renderManagedCatalogNotice()}
      ${stLuciaMode?"":renderSubmittedRecipeDrafts()}`;
  }
  function bindDashboardHeader() {
    bindShell();
    document.getElementById("add-recipe")?.addEventListener("click",()=>location.hash="#/add");
  }
  function renderDashboard({preserveSearch=true}={}) {
    const active=dashboardSearches.get(document.activeElement);
    if(preserveSearch&&active?.hash===locationHash()) {
      active.refreshBackground();
      refreshStLuciaAdminMarkers();
      return;
    }
    const canAdd=canAddRecipe();
    const showFavouritesSort=!isActive("/favourites");
    const visibleSort=!showFavouritesSort&&recipeSort==="favourites-first"?"title-asc":recipeSort;
    const content=dashboardContent(canAdd);
    const {chips,countLabel,showLabel,filterMenus,recipeCount,status}=content;
    app.innerHTML=shell(`<main class="main dashboard-page">
      ${dashboardHeader(canAdd,recipeCount)}
      <div class="recipe-search">
        <div class="search-toolbar">
          <div class="search"><span class="search-icon" aria-hidden="true">${navIcon('<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>')}</span><input id="search" class="input" type="search" enterkeyhint="search" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" aria-label="Search recipes" aria-controls="recipe-results" aria-describedby="recipe-search-status" placeholder="${searchPlaceholder()}" title="Try sugar or !sugar to exclude it" value="${Forms.escapeHtml(filter.search)}"></div>
          ${!stLuciaMode&&!isActive("/favourites")&&!isActive("/ghosted")?`<select class="input recipe-search-scope" id="recipe-search-scope" aria-label="Search recipe collection"><option value="all" ${searchScope==="all"?"selected":""}>Search all</option><option value="approved" ${searchScope==="approved"?"selected":""}>Search approved</option><option value="experimental" ${searchScope==="experimental"?"selected":""}>Search experimental</option></select>`:""}
          <div class="quick-picks" role="group" aria-label="Quick picks">
            <button type="button" id="pick-meat" aria-controls="filter-panel" aria-expanded="false">${navIcon('<path d="M9 15c-3-3-1-8 3-11a6 6 0 0 1 8 8c-3 4-8 6-11 3Zm0 0-3 3a2 2 0 1 0-2 2 2 2 0 1 0 2-2"/>')}Meat</button>
            <button type="button" id="toggle-filters" aria-controls="filter-panel" aria-expanded="false">${navIcon('<path d="M3 7h3m5 0h10M3 17h10m5 0h3"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/>')}<span>Filters<span id="filter-count">${countLabel}</span></span></button>
          </div>
          <details class="sort-menu"><summary aria-label="Sort recipes" title="Sort recipes">${navIcon('<path d="M4 6h16M7 12h10m-7 6h4"/><path d="M6 4v4m12 4v4m-6 4v4"/>')}</summary><div class="sort-options">
            <select class="input recipe-sort" id="recipe-sort" aria-label="Sort recipes">
              <option value="title-asc" ${visibleSort==="title-asc"?"selected":""}>Alphabetical</option>
              <option value="time-asc" ${visibleSort==="time-asc"?"selected":""}>Shortest cook time</option>
              <option value="rating-desc" ${visibleSort==="rating-desc"?"selected":""}>Highest rated</option>
              ${showFavouritesSort?`<option value="favourites-first" ${visibleSort==="favourites-first"?"selected":""}>Favourites first</option>`:""}
            </select>
          </div></details>
          <button type="button" id="switch-layout" aria-label="${layout==="grid"?"List view":"Grid view"}">${layout==="grid"
            ?navIcon('<path d="M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13"/>')
            :navIcon('<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/>')}</button>
          <p id="recipe-search-status" role="status" aria-atomic="true">${searchStatus(status)}</p>
        </div>
        <dialog id="filter-panel" aria-label="Recipe filters">
          <div class="filter-sheet-heading"><strong>Filters</strong><button type="button" id="close-filters" aria-label="Close filters">×</button></div>
          <label class="filter-search-mode"><span>Search by</span><select class="input recipe-search-mode" id="recipe-search-mode" aria-label="Search by">${Object.entries(searchModes).map(([value,label])=>`<option value="${value}" ${searchMode===value?"selected":""}>${label}</option>`).join("")}</select></label>
          <div id="recipe-filters">${filterMenus}</div>
          <div class="filter-footer">
            <button type="button" id="reset-panel" ${chips?"":"disabled"}>Clear filters</button>
            <button type="button" id="show-recipes" aria-live="polite">${showLabel}</button>
          </div>
        </dialog>
        <div class="active-filters">
          <div id="filter-chips">${chips}</div>
          <button type="button" id="clear-filters" ${chips?"":"hidden"}>Clear filters</button>
        </div>
      </div>
      <div id="recipe-results">${dashboardResults(content)}</div></main>`);
    bindDashboardHeader();
    bindDashboardFilters(status);
    document.getElementById("recipe-sort").addEventListener("change",event=>{
      recipeSort=event.target.value;
      renderDashboard({preserveSearch:false});
      document.getElementById("recipe-sort")?.focus({preventScroll:true});
    });
    document.getElementById("switch-layout").addEventListener("click",()=>{
      layout=layout==="grid"?"list":"grid";
      renderDashboard({preserveSearch:false});
      document.getElementById("switch-layout").focus({preventScroll:true});
    });
    bindDashboardResults();
    refreshStLuciaAdminMarkers();
  }
  function refreshStLuciaAdminMarkers() {
    if(!canManageCookbook()||!managedAuthorization||stLuciaRecipeIds!==null||stLuciaAdminRequest||typeof CookbookConnection==="undefined") return;
    const authorization=managedAuthorization;
    const hash=location.hash;
    stLuciaAdminRequest=CookbookConnection.loadStLuciaAdmin(authorization).then(({recipeIds})=>{
      if(managedAuthorization?.token!==authorization.token) return;
      stLuciaRecipeIds=new Set(recipeIds);
      if(location.hash===hash&&!stLuciaMode) renderDashboard();
    }).catch(()=>{}).finally(()=>{stLuciaAdminRequest=null;});
  }
  function replaceBefore(anchor,html) {
    while(anchor.previousSibling) anchor.previousSibling.remove();
    anchor.insertAdjacentHTML("beforebegin",html);
  }
  function bindDashboardFilters(displayedStatus) {
    const hash=locationHash();
    const search=document.getElementById("search");
    const status=document.getElementById("recipe-search-status");
    const results=document.getElementById("recipe-results");
    let timer=null,composing=false,displayedQuery=filter.search;
    const panel=document.getElementById("filter-panel");
    const groups=document.getElementById("recipe-filters");
    const chips=document.getElementById("filter-chips");
    const clear=document.getElementById("clear-filters");
    const reset=document.getElementById("reset-panel");
    const show=document.getElementById("show-recipes");
    const triggers={
      meat:document.getElementById("pick-meat"),
      all:document.getElementById("toggle-filters")
    };
    function closePanel() {
      const trigger=triggers[panel.dataset.mode];
      panel.close();
      trigger.setAttribute("aria-expanded","false");
      trigger.focus({preventScroll:true});
    }
    for(const [mode,button] of Object.entries(triggers)) {
      button.addEventListener("click",()=>{
        if(panel.open) {
          const same=panel.dataset.mode===mode;
          closePanel();
          if(same) return;
        }
        if(timer!==null) refresh();
        panel.dataset.mode=mode;
        button.setAttribute("aria-expanded","true");
        if(mode==="all"&&window.matchMedia("(max-width: 767px)").matches) panel.showModal();
        else panel.show();
        groups.scrollTop=0;
      });
    }
    panel.addEventListener("cancel",event=>{event.preventDefault();closePanel();});
    panel.addEventListener("keydown",event=>{
      if(event.key==="Escape"&&!panel.matches(":modal")) closePanel();
    });
    document.getElementById("close-filters").addEventListener("click",closePanel);
    show.addEventListener("click",closePanel);
    function setStatus(message,busy=false) {
      const text=searchStatus(message);
      if(status.textContent!==text) status.textContent=text;
      results.setAttribute("aria-busy",String(busy));
    }
    function cancelSearch() {
      if(timer!==null) clearTimeout(timer);
      timer=null;
    }
    function refresh(background=false) {
      if(!background) {
        cancelSearch();
        displayedQuery=filter.search;
      }
      const canAdd=canAddRecipe();
      const content=dashboardContent(canAdd,displayedQuery);
      if(background) {
        // Keep the focused input connected, including its native selection and IME session.
        const toolbar=search.closest(".recipe-search");
        replaceBefore(toolbar.parentElement,shellHeader());
        replaceBefore(toolbar,dashboardHeader(canAdd,content.recipeCount));
        bindDashboardHeader();
      } else {
        const total=document.querySelector(".recipe-count");
        const label=recipeTotal(content.recipeCount);
        if(total&&total.textContent!==label) total.textContent=label;
      }
      const scroll=panel.open?groups.scrollTop:0;
      groups.innerHTML=content.filterMenus;
      if(scroll) groups.scrollTop=scroll;
      chips.innerHTML=content.chips;
      clear.hidden=reset.disabled=!content.chips;
      show.textContent=content.showLabel;
      document.getElementById("filter-count").textContent=content.countLabel;
      updateDashboardResults(results,content,background);
      displayedStatus=content.status;
      if(timer===null) setStatus(displayedStatus);
    }
    dashboardSearches.set(search,{hash,refreshBackground:()=>refresh(true)});
    function scheduleSearch(isComposing=false) {
      if(!search.isConnected||locationHash()!==hash) return;
      cancelSearch();
      filter.search=search.value;
      if(filter.search===displayedQuery) {
        setStatus(displayedStatus);
        return;
      }
      if(!isComposing&&!filter.search.trim()) {
        refresh();
        return;
      }
      setStatus("Searching…",true);
      // Some mobile keyboards keep the whole last word composing until the next space.
      timer=setTimeout(()=>{
        if(search.isConnected&&locationHash()===hash) refresh();
      },isComposing?500:200);
    }
    search.addEventListener("compositionstart",()=>{
      composing=true;
      if(timer!==null) scheduleSearch(true);
    });
    search.addEventListener("input",event=>scheduleSearch(composing||event.isComposing));
    function finishComposition() {
      composing=false;
      scheduleSearch();
    }
    search.addEventListener("compositionend",finishComposition);
    search.addEventListener("blur",()=>{ if(composing) finishComposition(); });
    search.addEventListener("keydown",event=>{
      if(event.key==="Enter"&&!composing&&!event.isComposing&&timer!==null) refresh();
    });
    document.getElementById("recipe-search-scope")?.addEventListener("change",event=>{
      searchScope=event.target.value;
      refresh();
    });
    document.getElementById("recipe-search-mode")?.addEventListener("change",event=>{
      searchMode=event.target.value;
      search.placeholder=searchPlaceholder();
      refresh();
    });
    groups.addEventListener("change",event=>{
      const input=event.target;
      const key=input.dataset.filterOption;
      updateFilterSelection(key,input.value,input.checked);
      refresh();
      const options=groups.querySelectorAll(`[data-filter-option="${key}"]`);
      ([...options].find(option=>option.value===input.value)||show).focus({preventScroll:true});
    });
    groups.addEventListener("click",event=>{
      const key=event.target.dataset.clearFilter;
      if(!key) return;
      filter[key]=[];
      refresh();
      (groups.querySelector(`[data-filter-option="${key}"]`)||show).focus({preventScroll:true});
    });
    chips.addEventListener("click",event=>{
      const chip=event.target.closest("[data-remove-filter]");
      if(!chip) return;
      updateFilterSelection(chip.dataset.removeFilter,chip.value,false);
      refresh();
      (chips.querySelector("button")||triggers.all).focus({preventScroll:true});
    });
    function clearFilters() {
      for(const key of Object.keys(filter)) if(key!=="search") filter[key]=[];
      refresh();
      (panel.open?show:triggers.all).focus({preventScroll:true});
    }
    clear.addEventListener("click",clearFilters);
    reset.addEventListener("click",clearFilters);
  }
  function bindDashboardResults() {
    document.getElementById("recipe-results").addEventListener("click",event=>{
      const favourite=event.target.closest("[data-favourite-recipe]");
      if(favourite) {
        toggleFavourite(favourite,event);
        return;
      }
      const card=event.target.closest(".recipe-card");
      if(card) openRecipe(appHash(`#/recipe/${encodeURIComponent(card.dataset.id)}`),recipeTab()?.hash);
      else if(event.target.closest("#empty-add")) location.hash="#/add";
    });
  }
  function openRecipe(hash,origin) {
    history.replaceState({...history.state,recipeListReturn:{hash,scrollY:Math.max(0,window.scrollY)}},"");
    history.pushState({fromRecipeList:origin},"",hash);
    route();
  }
  function updateFilterSelection(key,value,checked,selection=filter) {
    if(thresholdFilters.has(key)) {
      selection[key]=checked?[value]:[];
      return;
    }
    const selected=new Set(selection[key]);
    if(checked) {
      selected.add(value);
      if(key==="meat"&&value==="Vegetarian") selected.add("Vegan");
    } else selected.delete(value);
    selection[key]=[...selected];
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
  function shortFilterLabel(key,value) {
    if(key==="time") return `≤ ${value} min`;
    if(key==="rating") return `${value} ★${value==="5"?"":"+"}`;
    if(key==="pots") return `≤ ${value} ${value==="1"?"pot":"pots"}`;
    return value;
  }
  function filterChoices(key,options,selection) {
    const inputType=thresholdFilters.has(key)?"radio":"checkbox";
    return options.map(value=>`<label class="filter-choice">
      <input type="${inputType}" name="filter-${key}" aria-label="${Forms.escapeDisplayText(filterOptionLabel(key,value))}" data-filter-option="${key}" value="${Forms.escapeHtml(value)}" ${selection[key].includes(value)?"checked":""}>
      <span>${Forms.escapeDisplayText(shortFilterLabel(key,value))}</span>
    </label>`).join("");
  }
  function dashboardFilterGroup(key,label,options) {
    const choices=filterChoices(key,options,filter);
    return `<fieldset data-filter="${key}">
      <legend>${label}</legend>
      <div class="pick-options">${choices||'<span class="filter-empty">No matching options.</span>'}
        ${filter[key].length?`<button type="button" data-clear-filter="${key}" aria-label="Clear ${label}">Clear</button>`:""}
      </div>
    </fieldset>`;
  }
  function filterSelect(key,label,options,selection) {
    const selected=selection[key];
    const selectedLabels=selected.map(value=>filterOptionLabel(key,value));
    const summary=`${label} (${selectedLabels.length>1?selectedLabels.length:selectedLabels[0]||"any"})`;
    const title=selectedLabels.length>1?`${label} (${selectedLabels.join(", ")})`:summary;
    const choices=filterChoices(key,options,selection);
    return `<details class="filter-select" data-filter="${key}">
      <summary class="input filter-summary" title="${Forms.escapeDisplayText(title)}"><span class="filter-summary-text">${Forms.escapeDisplayText(summary)}</span></summary>
      <div class="filter-menu">
        ${choices?`<fieldset class="filter-choices"><legend class="sr-only">${Forms.escapeHtml(label)}</legend>${choices}</fieldset>`:`<p class="filter-empty">No matching options.</p>`}
        <button type="button" class="filter-clear" data-clear-filter="${key}" ${selected.length?"":"disabled"}>Clear selection</button>
      </div>
    </details>`;
  }
  function recipeArtwork(recipe,fallbackClass,{lazy=false}={}) {
    const thumbnail=RecipePhotos.thumbnail(recipe);
    const source=thumbnail||RecipePhotos.cover(recipe);
    if(source) return `<img src="${Forms.escapeHtml(source)}" alt="${Forms.escapeDisplayText(recipe.title)}" referrerpolicy="no-referrer"${thumbnail?' width="384" height="288"':""}${lazy?' loading="lazy"':""}>`;
    return `<span class="${fallbackClass}">${Forms.escapeDisplayText(recipe.imageEmoji||"🍽️")}</span>`;
  }
  function dietaryLabels(meatType) { return meatType==="Vegan"?["Vegan","Vegetarian"]:[meatType]; }
  function advancePrepText(recipe,system) {
    const note=typeof recipe.advance_prep_note==="string"?recipe.advance_prep_note.trim():"";
    return Forms.highlightRecipeText(note||"Some steps need to be done hours or a day before cooking. Check the step sections before starting.",system);
  }
  function advancePrepNotice(recipe,system) {
    if(recipe.advance_prep!==true) return "";
    return `<div class="advance-prep-notice" role="note"><strong><span aria-hidden="true">◷</span> Advanced prep</strong><p id="recipe-advance-prep-note">${advancePrepText(recipe,system)}</p></div>`;
  }
  function canToggleFavourite() {
    return !connectingCookbook&&!sessionExpired();
  }
  function favouriteButton(recipe,selected,{card=false}={}) {
    const title=selected?"Remove from favourites":"Add to favourites";
    const placement=card?" card-favourite":"";
    if(!inRecipeCollection(recipe)) return "";
    return `<button type="button" class="button button-ghost favourite-button${placement}" data-favourite-recipe="${Forms.escapeHtml(recipe.id)}" aria-label="Favourite ${Forms.escapeDisplayText(recipe.title)}" aria-pressed="${selected}" title="${title}" ${canToggleFavourite()?"":"disabled"}>${favouriteHeart}${card?"":"Favourite"}</button>`;
  }
  function refreshFavouriteView(button=null) {
    if(isActive("/favourites")||(recipeTab()&&recipeSort==="favourites-first")) {
      const active=button||document.activeElement;
      const id=active?.dataset?.favouriteRecipe;
      renderDashboard();
      if(id!==undefined) {
        const replacement=[...document.querySelectorAll("[data-favourite-recipe]")].find(item=>item.dataset.favouriteRecipe===id);
        (replacement||document.querySelector('.recipe-tab[aria-current="page"]'))?.focus({preventScroll:true});
      } else if(active?.id) document.getElementById(active.id)?.focus({preventScroll:true});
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
  function toggleFavourite(button,event) {
    event.stopPropagation();
    if(!canToggleFavourite()) return;
    const id=button.dataset.favouriteRecipe;
    const selected=favouriteRecipes()[id]!==true;
    if(saveFavourite(id,selected)) refreshFavouriteView(button);
  }
  function bindFavouriteButtons() {
    document.querySelectorAll("[data-favourite-recipe]").forEach(button=>button.addEventListener("click",event=>toggleFavourite(button,event)));
  }
  function card(r, selected=favouriteRecipes()[r.id]===true, showExperimental=false) {
    const {meatTypeColors}=CookbookSettings;
    const stripeColor=Object.hasOwn(meatTypeColors,r.meat_type)?meatTypeColors[r.meat_type]:"var(--border)";
    const length=formatRecipeLength(Forms.recipeCookMinutes(r));
    const rating=recipeRatingLabel(r);
    const note=typeof r.advance_prep_note==="string"?r.advance_prep_note.trim():"";
    const badge=r.advance_prep===true?`<span class="advance-prep-badge" title="${Forms.escapeDisplayText(note||"Prepare some steps hours or a day before cooking.")}"><span aria-hidden="true">◷</span> Advanced prep</span>`:"";
    const experimental=showExperimental&&r.experimental===true?'<span class="card-experimental">Experimental</span>':"";
    const spicy=r.spicy===true?`<span class="recipe-card-markers" role="img" aria-label="Spicy" title="Spicy">🌶️</span>`:"";
    const stLuciaMarker=canManageCookbook()&&r.ghosted!==true&&stLuciaRecipeIds?.has(r.id)?'<span class="st-lucia-card-marker" role="img" aria-label="Available on St Lucia version" title="Available on St Lucia version"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 21V10m0 2c-2-3-4-4-7-4 1 3 3 5 7 5m0-4c1-3 3-5 6-6 0 3-2 6-6 7m0-2c-1-3-3-4-6-5 0 3 2 5 6 6m0 0c2-2 4-2 6-2-1 2-3 3-6 3M8 21h8"/></svg></span>':"";
    return `<article class="card recipe-card" data-id="${Forms.escapeHtml(r.id)}"><div class="meat-type-stripe" style="background:${Forms.escapeHtml(stripeColor)}"></div><div class="card-image">${recipeArtwork(r,"card-placeholder",{lazy:true})}${badge}${stLuciaMarker}${favouriteButton(r,selected,{card:true})}</div><div class="card-body"><div class="card-title-row"><h3>${Forms.escapeDisplayText(r.title)}</h3>${rating?`<span class="rating" title="${recipeRatingSource(r)}">${rating}</span>`:""}</div><div class="card-meta">${length?`<span class="time-mention">${length}</span>`:""}<span class="card-diets">${Forms.escapeHtml(r.meat_type)}</span>${experimental}${spicy}</div></div></article>`;
  }
  function detailStep(index,instruction,componentNotes,time) {
    const number=index+1;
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
    const initialScale=RecipeUnits.servingScale(recipe);
    const ingredients=Array.isArray(recipe.ingredients)?recipe.ingredients:[];
    const permanent=Forms.permanentIngredients();
    const ingredientSteps=new Map();
    const instructions=[];
    const groups=Forms.sectionGroups(recipe.steps);
    const components=Forms.preparedComponents(recipe.steps);
    const stepNumbers=new Map(groups.flatMap(group=>group.items.map(({item,index})=>[item.id,index+1])));
    const sideSteps=new Map();
    for(const {items} of groups) {
      for(const {item,index} of items) {
        const host=item.meanwhile&&stepNumbers.get(item.meanwhile.step_id);
        if(!host||host>index) continue;
        if(!sideSteps.has(host)) sideSteps.set(host,[]);
        sideSteps.get(host).push(index+1);
      }
    }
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
        const host=item.meanwhile&&stepNumbers.get(item.meanwhile.step_id);
        const componentNotes=[
          ...(sideSteps.has(index+1)?[`<strong>Meanwhile</strong> · Start this timer to work on ${sideSteps.get(index+1).length===1?"step":"steps"} ${sideSteps.get(index+1).join(", ")}.`]:[]),
          ...(host&&host<=index?[`Meanwhile during step ${host} with at least ${Forms.formatStepDuration(item.meanwhile.minimum_seconds)} left.`]:[]),
          ...prepared.map(({name,stepNumber})=>`Uses <strong>${Forms.escapeDisplayText(name)}</strong> from step ${stepNumber}`),
          ...(output?[`Makes <strong>${Forms.escapeDisplayText(output.name)}</strong>`]:[])
        ].map(note=>`<p class="step-component-note">${note}</p>`).join("");
        const instruction=(units,scale)=>{
          const count=RecipeSchedule.scaledYield(recipe,scale);
          const scaled=RecipeSchedule.instruction({...item,action},recipe,count);
          return {html:Forms.highlightIngredients(scaled,mentions,permanent,units),time:Forms.timerLabel(item,count)};
        };
        instructions.push(instruction);
        const initial=instruction(system,initialScale);
        return detailStep(index,initial.html,componentNotes,initial.time);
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
          ${inRecipeCollection(recipe)?`<button type="button" class="button button-ghost" id="add-shopping-list" aria-live="polite" ${locked?"disabled":""}>Add to shopping list</button>`:""}
        </div>
        <div class="recipe-quantity-controls">
          ${servings?`<div class="recipe-servings-controls">
            <label class="recipe-units-control">Servings
              <input id="recipe-target-servings" class="input recipe-servings-input" type="number" min="1" step="1" value="${servings}" aria-describedby="recipe-units-note">
            </label>
            <button type="button" class="button button-ghost button-icon recipe-servings-reset" id="reset-recipe-servings" aria-label="Reset servings" title="Reset servings" ${!recipe.plannedServings && RecipeUnits.servingOverride(recipe.id,settings)?"":"hidden"}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4v6h6M3.5 10A9 9 0 1 1 4 16"/></svg>
            </button>
          </div>`:""}
          ${RecipeSchedule.baseYield(recipe)?`<strong id="recipe-pieces">Makes ${RecipeSchedule.scaledYield(recipe,scale)} pieces</strong>`:""}
          ${alternate?`<button type="button" class="button button-ghost recipe-unit-swap" id="recipe-unit-swap" aria-describedby="recipe-units-note">${unitSwapLabel(recipe)}</button>`:""}
        </div>
      </div>
      <p class="small recipe-units-note" id="recipe-units-note" ${note?"":"hidden"}>${note}</p>
      <div id="recipe-ingredient-list">${rows}</div>
    </div>`;
  }
  function recipeQuantityNote(servings,system) {
    const notes=[];
    if(!servings) notes.push("This recipe has no serving count, so quantities stay at their original scale.");
    if(system!=="original") notes.push("Converted measurements are approximate.");
    return notes.join(" ");
  }
  function bindRecipeUnits(recipe,instructions) {
    const planned=recipe.plannedServings;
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
        resetServings.hidden=planned ? recipe.plannedServings===planned : !RecipeUnits.servingOverride(recipe.id,settings);
      }
      amounts.forEach(amount=>{
        const ingredient=recipe.ingredients[Number(amount.dataset.ingredientIndex)];
        amount.textContent=Forms.displayText(RecipeUnits.formatRecipeQuantity(ingredient.quantity,system,scale,ingredient));
      });
      document.querySelectorAll(".recipe-step-instruction").forEach((step,index)=>{
        const {html,time}=instructions[index](system,scale);
        step.innerHTML=html;
        const duration=step.parentElement?.querySelector(".recipe-step-duration");
        if(duration) duration.textContent=time;
      });
      const pieces=document.getElementById("recipe-pieces");
      if(pieces) pieces.textContent=`Makes ${RecipeSchedule.scaledYield(recipe,scale)} pieces`;
      if(shoppingButton) syncShoppingButton(shoppingButton,ShoppingList.hasRecipe(recipe,servings));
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
    });
    function saveServings(value) {
      if(planned) {
        recipe.plannedServings=RecipeUnits.servingCount(value)||planned;
        updateAmounts();
        return;
      }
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
    if(shoppingButton&&!connectingCookbook&&!managedAuthorization) syncShoppingButton(shoppingButton,ShoppingList.hasRecipe(recipe));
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
    for(const id of ["edit-detail","recipe-approval","recipe-ghost"]) {
      const button=document.getElementById(id);
      if(button) button.disabled=busy;
    }
  }
  function bindRecipeRating(id) {
    const group=document.getElementById("recipe-rating");
    if(!group) return;
    const buttons=[...group.querySelectorAll("[data-rating]")];
    async function rate(rating) {
      const recipe=recipeById(id);
      if(!recipe||!RecipeService.canRateRecipe(recipe)) return;
      if(sessionExpired()) { toast(sessionExpiredMessage()); return; }
      if(rating<1||rating>5||!Number.isInteger(rating)||rating===selectedRecipeRating(recipe)) return;
      if(recipeWritePending(id)||submittedRecipeDrafts.has(id)) { toast("Finish saving the recipe before rating it."); return; }
      if(connectingCookbook) { toast("Wait for the cookbook connection, then try again."); return; }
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
            if(error?.reason==="cookbookSessionChanged") {
              message=error.message;
              break;
            }
            if(managedAuthorization?.token!==authorization?.token) {
              message="The cookbook connection changed before the rating finished. Check the saved rating before trying again.";
              break;
            }
            if(error?.recipeSaved&&error.savedRecipe) {
              rememberSavedRecipe(error.savedRecipe);
              message=error.message;
            } else message=catalogConnected ? `Could not save your rating. ${cookbookErrorMessage(error)}` : "Could not save your rating. Try again.";
            void reconcileContributorError(error,authorization);
            const status=cookbookErrorStatus(error);
            // A timed-out request may still reach the server.
            if(error?.reason==="cookbookRequestTimeout"||status===401||status===403) break;
          }
        } while(pendingRatings.get(id)!==savingRating);
        toast(message);
      } finally {
        pendingRatings.delete(id);
        const saved=recipeById(id);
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
      <ul>${[...submittedRecipeDrafts].map(([id,{recipe,error,attemptId}])=>{
        const routeId=encodeURIComponent(id);
        const status=attemptId?"Save not confirmed":error?"Save needs attention":pendingRecipeSaves.get(id)?.status||"Saving…";
        return `<li><a href="#/recipe/${routeId}">${Forms.escapeDisplayText(recipe.title)}</a> <span id="recipe-draft-status-${routeId}">${status}</span></li>`;
      }).join("")}</ul>
    </section>`;
  }
  function canRetryRecipeUpload(id,draft) {
    if(!catalogConnected||sessionExpired()||!canAddRecipe()) return false;
    if(!draft) return RecipeService.canUploadDeviceOnlyRecipe(id);
    const saved=recipeById(id);
    return !saved||canModifyRecipe(saved);
  }
  function renderRecipeSyncStatus(id,deviceOnly,draft) {
    const ready=canRetryRecipeUpload(id,draft);
    const reader=managedAuthorization?.actor.role==="reader"&&!sessionExpired();
    const connect=neonCookbook()&&!draft&&!reader&&!ready;
    const {error,attemptId}=draft||deviceUploadErrors.get(id)||{};
    const uploadLabel=ready?(attemptId?"Check upload":"Retry upload"):"Sign in to upload";
    const disabled=signInBusy()||recipeWritePending(id);
    return `<section class="recipe-save-status recipe-sync-status" aria-labelledby="recipe-sync-heading">
      <div class="recipe-sync-description">
        <svg class="recipe-sync-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 3 18 18M20.5 16a4 4 0 0 0-2.5-7h-1a6 6 0 0 0-9.4-3.1M5.2 9a4 4 0 0 0 .8 8h11"/></svg>
        <div>
          <h2 id="recipe-sync-heading">${attemptId?"Save not confirmed":deviceOnly?"Only on this device":"Changes not uploaded"}</h2>
          ${error?`<p role="alert">${Forms.escapeDisplayText(error)}</p>`:""}
          ${reader?"<p>Sign in to share this recipe with the cookbook.</p>":""}
        </div>
      </div>
      ${ready||connect||draft?`<div class="recipe-sync-actions">
        ${ready||connect?`<button type="button" class="button button-ghost" id="recipe-upload" ${connect?"data-recipe-upload-connect":""} ${disabled?"disabled":""}>${uploadLabel}</button>`:""}
        ${draft?'<button type="button" class="button button-ghost" id="discard-recipe-draft">Discard draft</button>':""}
      </div>`:""}
    </section>`;
  }
  function canReviewRecipe(recipe) {
    return Boolean(recipe?.contentVersion&&canManageCookbook()&&canModifyRecipe(recipe)&&
      !submittedRecipeDrafts.has(recipe.id)&&!RecipeService.isDeviceOnlyRecipe(recipe.id));
  }
  async function toggleRecipeStatus(id,field) {
    const recipe=recipeById(id);
    if(!canReviewRecipe(recipe)||connectingCookbook||refreshingApp||deletingRecipeId!==null||
        recipeWritePending(id)||pendingRatings.has(id)) return;
    const ghost=field==="ghosted";
    const next=recipe[field]!==true;
    const buttonId=ghost?"recipe-ghost":"recipe-approval";
    const authorization=managedAuthorization;
    const hash=locationHash();
    const hadFocus=document.activeElement?.id===buttonId;
    pendingRecipeSaves.set(id,{
      name:recipeNameKey(recipe.title),
      status:ghost?"Changing recipe visibility…":next?"Moving to Experimental…":"Approving recipe…"
    });
    syncDraftWarning();
    refreshRecipeSaveView(hash);
    try {
      const saved=ghost
        ?await RecipeService.setRecipeGhosted(id,next,recipe.contentVersion)
        :await RecipeService.setRecipeExperimental(id,next,recipe.contentVersion);
      if(managedAuthorization!==authorization) return;
      rememberSavedRecipe(saved);
      if((saved[field]===true)!==next) throw new Error("The cookbook did not confirm the recipe status change.");
      if(ghost) {
        stLuciaRecipeIds=null;
        toast(next?"Recipe ghosted.":"Recipe unghosted.");
      }
      else toast(next?"Recipe moved to Experimental.":"Recipe approved.");
    } catch(error) {
      if(managedAuthorization!==authorization) return;
      if(error?.savedRecipe?.id===id) rememberSavedRecipe(error.savedRecipe);
      toast(error?.saveId?"Could not confirm the change. Reload the cookbook to check the recipe status.":cookbookErrorMessage(error));
      void reconcileContributorError(error,authorization);
    } finally {
      pendingRecipeSaves.delete(id);
      syncDraftWarning();
      refreshRecipeSaveView(hash);
      if(hadFocus&&location.hash===hash&&document.activeElement===document.body) {
        document.getElementById(buttonId)?.focus({preventScroll:true});
      }
    }
  }
  function renderStLuciaRecipeControl(recipe) {
    if(!recipe?.contentVersion||!canManageContributors()||RecipeService.isDeviceOnlyRecipe(recipe.id)) return "";
    if(recipe.ghosted) return '<p class="small">Ghost recipes are hidden from St Lucia.</p>';
    return `<div class="st-lucia-recipe-sharing" id="st-lucia-recipe-sharing">
      <button type="button" class="button button-ghost" id="st-lucia-recipe" disabled>Loading St Lucia…</button>
      <p class="small" id="st-lucia-recipe-status" role="status"></p>
      <button type="button" class="button button-ghost" id="st-lucia-recipe-retry" hidden>Retry</button>
    </div>`;
  }
  function bindStLuciaRecipeControl(id) {
    const panel=document.getElementById("st-lucia-recipe-sharing");
    if(!panel||!canManageContributors()) return;
    const authorization=managedAuthorization;
    const hash=location.hash;
    const toggle=document.getElementById("st-lucia-recipe");
    const status=document.getElementById("st-lucia-recipe-status");
    const retry=document.getElementById("st-lucia-recipe-retry");
    const isCurrent=()=>panel.isConnected&&location.hash===hash&&
      managedAuthorization?.token===authorization.token&&canManageContributors();
    let busy=false;
    let enabled=false;
    async function update(request,message,success="",focusFrom=null) {
      if(busy||!isCurrent()) return;
      const hadFocus=focusFrom&&document.activeElement===focusFrom;
      busy=true;
      toggle.disabled=true;
      retry.hidden=true;
      status.textContent=message;
      try {
        const confirmed=await request();
        if(!isCurrent()) return;
        enabled=confirmed;
        if(stLuciaRecipeIds instanceof Set) {
          if(enabled) stLuciaRecipeIds.add(id);
          else stLuciaRecipeIds.delete(id);
        }
        toggle.textContent=enabled?"Remove from St Lucia":"Add to St Lucia";
        toggle.setAttribute("aria-label",`${enabled?"Remove from":"Add to"} the St Lucia guest cookbook`);
        toggle.setAttribute("aria-pressed",String(enabled));
        toggle.disabled=false;
        status.textContent=typeof success==="function"?success(confirmed):success;
      } catch(error) {
        if(!isCurrent()) return;
        toggle.textContent=enabled?"Remove from St Lucia":"Add to St Lucia";
        toggle.setAttribute("aria-label",`${enabled?"Remove from":"Add to"} the St Lucia guest cookbook`);
        toggle.setAttribute("aria-pressed",String(enabled));
        status.textContent=cookbookErrorMessage(error);
        retry.hidden=false;
        void reconcileContributorError(error,authorization);
      } finally {
        busy=false;
        if(hadFocus&&isCurrent()&&document.activeElement===document.body) {
          (toggle.disabled?retry:toggle).focus({preventScroll:true});
        }
      }
    }
    function load(focusFrom) {
      return update(async()=>{
        const {recipeIds}=await CookbookConnection.loadStLuciaAdmin(authorization);
        return recipeIds.includes(id);
      },"Loading guest access…",confirmed=>confirmed?"Currently shared with St Lucia guests.":"Not currently shared with St Lucia guests.",focusFrom);
    }
    toggle.addEventListener("click",()=>{
      const requested=!enabled;
      return update(async()=>(await CookbookConnection.setStLuciaRecipe(authorization,id,requested)).enabled,
        "Saving guest access…",requested?"Recipe added to St Lucia.":"Recipe removed from St Lucia.",toggle);
    });
    retry.addEventListener("click",()=>load(retry));
    void load();
  }
  function bindRecipeCookCount(id) {
    const count=document.getElementById("recipe-people-cooked");
    const authorization=managedAuthorization;
    if(!count||!authorization||!canManageCookbook()||typeof CookbookConnection==="undefined") return;
    const hash=location.hash;
    void CookbookConnection.loadRecipeCookCount(authorization,id).then(({peopleCooked})=>{
      if(count.isConnected&&location.hash===hash&&managedAuthorization?.token===authorization.token) {
        count.textContent=`${peopleCooked} ${peopleCooked===1?"person":"people"}`;
      }
    }).catch(()=>{
      if(count.isConnected&&location.hash===hash&&managedAuthorization?.token===authorization.token) count.textContent="Unavailable";
    });
  }
  function recipeShareText(recipe) {
    const ingredients=recipe.ingredients||[];
    const servings=RecipeUnits.servingCount(recipe.servings);
    const duration=formatRecipeLength(Forms.recipeCookMinutes(recipe));
    const components=Forms.preparedComponents(recipe.steps);
    const lines=[recipe.title];
    if(servings) lines.push(`Serves ${servings}`);
    if(duration) lines.push(`Recipe time: ${duration}`);
    if(recipe.advance_prep&&recipe.advance_prep_note) lines.push(`Advanced prep: ${recipe.advance_prep_note}`);
    if(ingredients.length) lines.push("","Ingredients");
    for(const {title,items} of Forms.sectionGroups(ingredients)) {
      if(title) lines.push(title);
      for(const {item} of items) {
        const ingredient=[item.quantity,item.name].filter(Boolean).join(" ");
        lines.push(`• ${ingredient}${item.prep?` (${item.prep})`:""}`);
      }
    }
    if(recipe.steps?.length) lines.push("","Steps");
    for(const {title,items} of Forms.sectionGroups(recipe.steps)) {
      if(title) lines.push(title);
      for(const {item,index} of items) {
        const linked=Forms.stepIngredients(item,ingredients);
        const prepared=Forms.stepPreparedInputs(item,components,index);
        const count=RecipeSchedule.baseYield(recipe);
        const action=RecipeSchedule.instruction(item,recipe,count);
        const instruction=Forms.stepInstruction({...item,action},[...linked,...prepared],{expandShortActions:true});
        const time=Forms.timerLabel(item,count);
        lines.push(`${index+1}. ${instruction}${time?` (${time})`:""}`);
      }
    }
    return lines.join("\n");
  }
  function bindRecipeShare(recipe,deviceOnly) {
    const button=document.getElementById("share-recipe");
    let sharing=false;
    button.addEventListener("click",async()=>{
      if(sharing) return;
      sharing=true;
      try {
        const data={title:recipe.title};
        if(deviceOnly) data.text=recipeShareText(recipe);
        else {
          const url=stLuciaMode?new URL(".",location.href):new URL(location.href);
          url.search="";
          url.hash=`/recipe/${encodeURIComponent(recipe.id)}`;
          data.url=url.href;
        }
        if(typeof navigator.share==="function") {
          try {
            await navigator.share(data);
            return;
          } catch(error) {
            if(error?.name==="AbortError"||!button.isConnected) return;
          }
        }
        const value=data.url??data.text;
        try {
          await navigator.clipboard.writeText(value);
          if(button.isConnected) toast(deviceOnly?"Recipe copied.":"Recipe link copied.");
        } catch {
          if(!button.isConnected) return;
          const dialog=document.getElementById("recipe-share-dialog");
          const field=document.getElementById("recipe-share-value");
          field.value=value;
          dialog.showModal();
          field.focus();
          field.select();
        }
      } finally { sharing=false; }
    });
  }
  function renderDetail(id,plannedServings) {
    const saved=recipeById(id);
    const draft=stLuciaMode?null:submittedRecipeDrafts.get(id);
    const source=draft?.recipe||saved;
    const r=plannedServings && source?.servings ? {...source,plannedServings} : source;
    if(!r){renderMissingRecipe();return;}
    const canModify=saved?canModifyRecipe(saved):Boolean(draft&&canAddRecipe());
    const locked=Boolean(draft);
    const saving=pendingRecipeSaves.get(id);
    const entryMode=history.state?.recipeEntryMode;
    const showAdminInfo=Boolean(saved&&managedAuthorization?.actor.role==="admin"&&canManageCookbook());
    const author=typeof saved?.author==="string"?saved.author.trim():"";
    const deviceOnly=Boolean(!stLuciaMode&&saved&&RecipeService.isDeviceOnlyRecipe(id));
    const approvalAction=canReviewRecipe(saved);
    const showSyncStatus=draft?draft.uploadFailed:deviceOnly&&!saving;
    const cuisine=Inventory.originName(r.origin,cuisineOptions());
    const potCount=recipePotCount(r);
    const cooked=Inventory.cookCount(id);
    const length=formatRecipeLength(Forms.recipeCookMinutes(r));
    const photo=RecipePhotos.thumbnail(r)||RecipePhotos.cover(r);
    const system=RecipeUnits.recipeSystem(r);
    const steps=detailSteps(r,system);
    const fromPlanner=recipeListOrigin()===appHash("#/planning");
    app.innerHTML=shell(`<main class="main recipe-detail-page">
      <div class="detail-header">
        <button class="button button-ghost recipe-back" id="back-detail" aria-label="Back to ${fromPlanner?"week planner":"recipes"}">
          <span aria-hidden="true">←</span><span class="recipe-back-label">${fromPlanner?"Week planner":"Recipes"}</span>
        </button>
        <div class="detail-actions">
          ${saved?`${favouriteButton(r,favouriteRecipes()[id]===true)}
            <button type="button" class="button button-ghost" id="share-recipe" aria-label="Share recipe">
              ${shareIcon}Share
            </button>`:""}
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
              ${r.experimental===true?'<span class="tag">Experimental</span>':""}
              ${cooked?`<span class="tag" title="Cooking history in this browser">${Inventory.cookCountLabel(cooked)}</span>`:""}
              ${renderRecipeRating(r,stLuciaMode||locked||recipeWritePending(id)||!RecipeService.canRateRecipe(r))}
            </div>
            ${advancePrepNotice(r,system)}
          </div>
        </div>
        <div class="recipe-cook-action">
          <button class="button button-primary recipe-cook-button" id="cook-detail" ${locked?"disabled":""}>Start coooking</button>
        </div>
        ${photo?`<div class="gallery">${recipeArtwork(r,"recipe-mark")}</div>`:""}
      </header>
      ${showAdminInfo?`<section class="card recipe-admin-info" aria-labelledby="recipe-admin-info-title">
        <div class="recipe-admin-heading">
          <h2 id="recipe-admin-info-title">Info</h2>
          ${approvalAction?`<button type="button" class="button recipe-approval-button" id="recipe-approval" ${recipeWritePending(id)||pendingRatings.has(id)?"disabled":""}>${r.experimental===true?"Approve recipe":"Mark experimental"}</button>`:""}
        </div>
        <dl>
          <div><dt>Added by</dt><dd>${author?Forms.escapeHtml(author):"Unknown"}</dd></div>
          <div><dt>Added</dt><dd>${saved.createdAt&&Number.isFinite(Date.parse(saved.createdAt))?Forms.escapeHtml(new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"short"}).format(new Date(saved.createdAt))):"Unknown"}</dd></div>
          <div><dt>JSON version</dt><dd>${Number.isSafeInteger(saved.schema_version)?Forms.escapeHtml(saved.schema_version):"Not set"}</dd></div>
          <div><dt>Cooked by</dt><dd id="recipe-people-cooked">Loading…</dd></div>
        </dl>
        <p class="small recipe-cook-count-note">Counts distinct signed-in accounts that mark this recipe cooked.</p>
        <div class="recipe-admin-actions">
          ${renderStLuciaRecipeControl(saved)}
          ${approvalAction?`<button type="button" class="button button-ghost" id="recipe-ghost" ${recipeWritePending(id)||pendingRatings.has(id)?"disabled":""}>${r.ghosted===true?"UnGhost":"Ghost"}</button>`:""}
        </div>
      </section>`:""}
      <div class="recipe-detail-content${steps.html?"":" prep-only"}">
        ${renderIngredientCard(r,steps.ingredientSteps,locked)}
        ${steps.html?`<section class="card steps-card">
          <h2>Steps</h2>
          ${steps.html}
        </section>`:""}
      </div>
      ${saved?`<dialog class="recipe-share-dialog" id="recipe-share-dialog" aria-labelledby="recipe-share-heading" aria-describedby="recipe-share-help">
        <h2 id="recipe-share-heading">Share recipe</h2>
        <p id="recipe-share-help">Copy the selected ${deviceOnly?"recipe text":"link"} to share this recipe.</p>
        <textarea id="recipe-share-value" aria-label="${deviceOnly?"Recipe text":"Recipe link"}" rows="${deviceOnly?8:2}" readonly autofocus></textarea>
        <form method="dialog"><button type="submit" class="button button-ghost">Done</button></form>
      </dialog>`:""}
    </main>`);
    bindShell(draft?"draft":"recipe",{recipe:saved,draft});
    if(saved) bindRecipeShare(saved,deviceOnly);
    bindRecipeRating(id);
    bindFavouriteButtons();
    bindRecipeCookCount(id);
    document.getElementById("recipe-approval")?.addEventListener("click",()=>void toggleRecipeStatus(id,"experimental"));
    document.getElementById("recipe-ghost")?.addEventListener("click",()=>void toggleRecipeStatus(id,"ghosted"));
    bindStLuciaRecipeControl(id);
    document.getElementById("recipe-upload")?.addEventListener("click",()=>void retryRecipeUpload(id));
    bindRecipeUnits(r,steps.instructions);
    bindIngredientSteps();
    const shoppingButton=document.getElementById("add-shopping-list");
    let listReady=!managedAuthorization;
    async function prepareList() {
      shoppingButton.disabled=true;
      if(connectingCookbook) return;
      try {
        await ShoppingList.loadAccount();
        if(!shoppingButton.isConnected) return;
        listReady=true;
        syncShoppingButton(shoppingButton,ShoppingList.hasRecipe(r));
      } catch {
        if(!shoppingButton.isConnected) return;
        shoppingButton.textContent="Retry loading shopping list";
        shoppingButton.setAttribute("aria-label",shoppingButton.textContent);
      }
      shoppingButton.disabled=false;
    }
    if(shoppingButton&&!locked&&(managedAuthorization||connectingCookbook)) void prepareList();
    shoppingButton?.addEventListener("click",event=>{
      if(locked) return;
      if(!listReady) return planningAccount?prepareList():connectManagedOnLoad(null);
      try {
        if(ShoppingList.hasRecipe(r)) { navigate("#/shopping-list"); return; }
        ShoppingList.setRecipe(r,RecipeUnits.recipeServings(r));
        syncShoppingButton(event.currentTarget,true);
      } catch { toast("Could not save your shopping list. Try again."); }
    });
    document.getElementById("back-detail").addEventListener("click",()=>{
      navigate(recipeListOrigin()||(!stLuciaMode&&r.experimental===true?"#/experimental":"#/"));
    });
    document.getElementById("edit-detail")?.addEventListener("click",()=>location.hash=`#/recipe/${encodeURIComponent(id)}/edit`);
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
      // Carry the visible selection through navigation, including planner portions.
      const servings=RecipeUnits.recipeServings(r);
      const previous=pendingCooking();
      const resume=previous?.anchor===id&&previous.dishes[0]?.servings===servings;
      startCooking(id,resume?undefined:[{id,servings}]);
    });
    const stickyTop=document.querySelector(".navbar").offsetHeight+document.querySelector(".detail-header").offsetHeight;
    if("IntersectionObserver" in window) {
      cookActionObserver=new IntersectionObserver(([entry])=>{
        cookButton.classList.toggle("is-docked",entry.boundingClientRect.top<(entry.rootBounds?.top??stickyTop));
      },{rootMargin:`-${stickyTop}px 0px 0px 0px`,threshold:1});
      cookActionObserver.observe(cookButton.parentElement);
    }
  }
  function renderEditor(recipe,draft) {
    const cuisineNames=cuisineOptions();
    const savedRecipe=recipeById(recipe.id)??null;
    const deletable=!draft&&canDeleteRecipe(savedRecipe);
    if(draft) recipe={...recipe,spicy:recipe.spicy??savedRecipe?.spicy};
    app.innerHTML=shell(`<main class="main recipe-editor-page">
      <header class="recipe-editor-header">
        <div class="recipe-editor-summary">
          <div class="recipe-editor-heading">
            <h1>${draft?"Edit recipe draft":"Edit Recipe"}</h1>
            ${!deletable?"":`<button type="button" class="icon-button" id="delete-recipe" aria-label="Delete recipe" title="Delete recipe">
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
    bindShell(()=>!sessionExpired()&&(savedRecipe?canModifyRecipe(savedRecipe):canAddRecipe())?"editor":"access",{draft,recipe:savedRecipe});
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
    if(deletable) bindRecipeDelete(recipe,form,isDirty);
  }
  function bindRecipeDelete(recipe,form,isDirty) {
    const button=document.getElementById("delete-recipe");
    const editor=form.closest(".recipe-editor-page");
    const header=editor.querySelector(".recipe-editor-header");
    const saveButton=header.querySelector("[data-save-recipe]");
    const status=editor.querySelector("#recipe-save-status");
    button.addEventListener("click",async()=>{
      if(!canDeleteRecipe(recipe)) {
        toast("You don’t have permission to delete this recipe.");
        return;
      }
      if(form.inert || saveButton.disabled) return;
      if(anyRecipeWritePending()||pendingRatings.has(recipe.id)) {
        toast("Wait for the current save to finish, then delete the recipe.");
        return;
      }
      if(connectingCookbook) { toast("Wait for the cookbook connection, then try again."); return; }
      if(sessionExpired()) { toast(sessionExpiredMessage()); return; }
      const warnings=[`Are you sure you want to delete “${Forms.displayText(recipe.title)}”?`];
      if(catalogConnected&&!RecipeService.isDeviceOnlyRecipe(recipe.id)) warnings.push("This removes the recipe from the shared cookbook.");
      if(isDirty()) warnings.push("Your unsaved changes will also be lost.");
      if(!confirm(warnings.join("\n\n"))) return;
      const startHash=location.hash;
      const authorization=managedAuthorization;
      deletingRecipeId=recipe.id;
      header.inert=form.inert=true;
      syncDraftWarning();
      status.dataset.state="deleting";
      status.setAttribute("role","status");
      status.setAttribute("aria-live","polite");
      status.textContent="Deleting recipe…";
      status.hidden=false;
      status.scrollIntoView?.({block:"nearest"});
      let restored;
      try {
        restored=await RecipeService.remove(recipe.id,{contentVersion:recipe.contentVersion});
      } catch(error) {
        header.inert=form.inert=false;
        const message=error?.reason==="recipeRemovalUnconfirmed"
          ?"Could not confirm the deletion. Wait a moment, then try again."
          :`Could not delete the recipe. ${cookbookErrorMessage(error)}`;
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
        deletingRecipeId=null;
        syncDraftWarning();
      }
      if(restored) rememberSavedRecipe(restored);
      else {
        try { Inventory.removeCookedRecipe(recipe.id); }
        catch { toast("Recipe deleted, but cooking history could not be updated."); }
        recipes=recipes.filter(item=>item.id!==recipe.id);
        ghostRecipes=ghostRecipes.filter(item=>item.id!==recipe.id);
      }
      toast("Recipe deleted");
      if(editor.isConnected&&location.hash===startHash) {
        watchDraft();
        location.hash="#/";
      } else refreshRecipeSaveView(`#/recipe/${encodeURIComponent(recipe.id)}`);
    });
  }
  function addGoogleButtonLabel() {
    if(connectingCookbook||managedAuthorization) return connectionButtonLabel();
    return "Continue with Google";
  }
  function renderAddRecipeAccess() {
    const reader=signedInReader();
    app.innerHTML=shell(`<main class="main recipe-editor-page add-recipe-page">
      <header class="recipe-editor-header"><h1>Add Recipe</h1></header>
      <section class="card recipe-save-status">
        <p>${reader?"Your recipe access is temporarily unavailable. Check your connection and try again.":"Sign in with Google to add recipes."}</p>
        ${reader?"":`<button type="button" class="button button-primary" id="add-google-auth" ${signInBusy()?"disabled":""}>${addGoogleButtonLabel()}</button>`}
        <a class="button button-ghost" href="#/">Back to recipes</a>
      </section>
    </main>`);
    bindShell("access");
    document.getElementById("add-google-auth")?.addEventListener("click",connectCookbook);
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
  function planningCollection() {
    return stLuciaMode?ST_LUCIA_COLLECTION:"family";
  }
  function lastPlanningPage() {
    try { return localStorage.getItem("lecoookboook.planner-page") === "planning" ? "planning" : "shopping-list"; }
    catch { return "shopping-list"; }
  }
  function startPlanningAccount(authorization) {
    planningAccount?.close();
    planningAccount=createPlanningSync(authorization,planningCollection(),updatePlanningStatus,refreshPlanningSlot);
    ShoppingList.setAccount(planningAccount);
    planningAccount.restore();
  }
  function refreshPlanningSlot(slot) {
    if(isActive(slot==="shopping"?"/shopping-list":"/planning")||
      (slot==="shopping"&&document.getElementById("add-shopping-list"))) route();
  }
  function updatePlanningStatus() {
    syncDraftWarning();
    const status=document.getElementById("planning-sync");
    if(!status || !planningAccount) return;
    const failed=planningAccount.pending().find(entry=>entry.error);
    status.hidden=!failed;
    if(!failed) return;
    const label=failed.slot==="filters"?"planner filters":failed.slot==="planner"?"planner draft":failed.slot==="shopping"?"shopping list":"plan shopping list";
    const conflict=planningAccount.conflict(failed);
    const path=failed.slot==="shopping"?"/shopping-list":"/planning";
    if(failed.review&&!isActive(path)) {
      status.innerHTML=`<span>${Forms.escapeHtml(failed.error.message)}</span>
        <a class="button button-ghost" href="${appHash("#"+path)}">Review ${label}</a>`;
      return;
    }
    status.innerHTML=`<span>Could not sync your ${label}. ${Forms.escapeHtml(failed.error.message)}</span>
      ${conflict?'<button class="button button-ghost" id="keep-planning">Keep my changes</button>':'<button class="button button-ghost" id="retry-planning">Retry sync</button>'}
      <button class="button button-ghost" id="reload-planning">${failed.next?"Discard this copy":"Use account version"}</button>`;
    document.getElementById("retry-planning")?.addEventListener("click",()=>planningAccount.retry());
    document.getElementById("keep-planning")?.addEventListener("click",async()=>{
      if(!confirm(`Replace the account’s ${label} with your changes?`)) return;
      try { await planningAccount.replace(failed); }
      catch(error) { toast(error.message); }
    });
    document.getElementById("reload-planning").onclick=()=>{
      const action=failed.next?"review the next copy":"use the account version";
      if(!confirm(`Discard these unsynced ${label} changes and ${action}?`)) return;
      planningAccount.discard(failed);
      refreshPlanningSlot(failed.slot);
    };
  }
  async function renderPlanning(week,scrollY) {
    const tabs=`<nav class="planning-tabs" aria-label="Planning">
      <a class="recipe-tab" href="${appHash("#/shopping-list")}" ${week?"":'aria-current="page"'}>Shopping list</a>
      <a class="recipe-tab" href="${appHash("#/planning")}" ${week?'aria-current="page"':""}>Week planner</a>
    </nav>`;
    const loading=connectingCookbook||managedCatalogStatus==="loading";
    if(loading || week || managedAuthorization) {
      app.innerHTML=shell(tabs+'<main class="main planner-page" id="week-planner"><p class="card planner-message" role="status">Loading…</p></main>');
      bindShell(()=>{
        if(document.querySelector("#week-planner .planner-message [role=alert]")) return "planning-error";
        if(document.querySelector("#week-planner .plan-list")) return "plan-list";
        return week?"planner":"shopping";
      });
    }
    if(loading) return;
    const root=document.getElementById("week-planner");
    if(managedAuthorization) {
      try {
        if(!planningAccount) throw new Error("Reconnect your cookbook account to continue.");
        if(!week) await ShoppingList.loadAccount();
      } catch(error) {
        if(!root.isConnected) return;
        root.innerHTML=`<div class="card planner-message"><p role="alert">${Forms.escapeHtml(error.message)}</p>
          <button class="button button-ghost">Retry</button></div>`;
        root.querySelector("button").onclick=()=>planningAccount?renderPlanning(week,scrollY):connectManagedOnLoad(null);
        return;
      }
      if(!root.isConnected) return;
    }
    if(!week) {
      app.innerHTML=shell(tabs+ShoppingList.render(recipes));
      bindShell("shopping");
      return ShoppingList.bind(recipes,{toast,onCook:selected=>{
        if(selected.some(item=>submittedRecipeDrafts.has(item.id)||recipeWritePending(item.id))) {
          toast("Finish saving those recipes before coooking.");
          return;
        }
        startCooking(selected[0].id,selected.map(({id,servings})=>({id,servings})));
      }});
    }
    void WeekPlanner.mount(root,{
      defaultServings:RecipeUnits.servingCount(currentPreferences().defaultServings),
      saveDefaultServings(defaultServings) {
        if(managedAuthorization&&!stLuciaMode) return queueAccountPreferences({defaultServings});
        try { Inventory.saveSettings(previewPreferences(Inventory.getSettings(),{defaultServings})); }
        catch(error) { toast("Could not save default servings. "+localSaveErrorMessage(error)); }
      },
      collection:planningCollection(),token:managedAuthorization?.token,account:planningAccount,scrollY,
      openRecipe:hash=>openRecipe(hash,appHash("#/planning")),
      isSignedIn:token=>managedAuthorization?.token===token&&!sessionExpired(),
      recipes,favourites:favouriteRecipes,filterSelect,updateFilterSelection,artwork:recipeArtwork,
      recipeURL:(id,count)=>appHash(`#/recipe/${encodeURIComponent(id)}${count ? "?servings="+count : ""}`),formatTime:formatRecipeLength,toast,
      onDirty:check=>watchDraft(check()?check:null),accountEmail:managedAuthorization?.actor.email
    });
  }
  function helpCard(title,content) {
    return `<section class="card help-card"><h2>${title}</h2>${content}</section>`;
  }
  function plannerHelp(signedIn,overview) {
    return helpCard("Week planner",`<ol>
      <li>Choose <strong>New plan</strong> or open one in <strong>Your plans</strong>. New plans start today. Your recipe filters stay the same until you change them. ${signedIn?"They sync across devices.":"They stay in this tab."} Set <strong>Starts</strong> and <strong>Days</strong> for a plan of 1–90 days.</li>
      <li>Set <strong>Servings</strong> to update your default for all plans and recipes, or leave it blank to follow recipe settings. Enter a different count on any day. Clear that field to follow the plan again. Counts stay with the day when meals move. Recipes without a serving count keep their original amounts.</li>
      <li>Pick <strong>All recipes</strong> or <strong>Favourites</strong> under <strong>Source</strong>. Narrow the choices by meat or category. <strong>Max time (min)</strong> limits cooking time per recipe and excludes advanced prep waits. Leave it blank for no limit.</li>
      <li>Under <strong>Ingredients</strong>, type a name or tag and choose <strong>Add</strong>. Tap 👍 to exclude it or 👎 to include it again. You can also type <strong>!sugar</strong> to exclude sugar.</li>
      <li>Choose <strong>Generate plan</strong> for one recipe per day, or use <strong>Choose recipe…</strong> on an empty day. On mobile, type part of a recipe name to narrow the list. If there are too few matches, broaden the filters to avoid repeats.</li>
    </ol>`)
    +helpCard("Change a meal",`<p>Tap two dates to swap meals, or drag a handle, date or photo onto another day. Tap a recipe title to read it. The back arrow returns to your plan.</p>
      <p>Use × to free up a day, then pick a replacement or choose <strong>Fill empty days</strong>. Changing filters only affects empty days. <strong>Clear all</strong> removes every meal and keeps your dates and filters.</p>
      <p>Once you’ve added a meal, the <strong>Shopping list</strong> button beside the schedule opens a checklist just for this plan. The tab at the top opens your regular list.</p>`)
    +helpCard("Save and reopen plans",`<p>Enter a <strong>Plan name</strong> and choose <strong>Save</strong> before switching plans. ${signedIn?"Your account syncs drafts and checklists across devices. Save to update the named plan.":"Your draft stays in this tab. Saved plans stay in this browser."}</p>
      <p>In <strong>Your plans</strong>, grey means past, white includes today and mint means upcoming. Choose <strong>Delete</strong> beside a plan and confirm <strong>Delete plan</strong> to permanently remove it and its shopping list. Recipes and calendar events stay unchanged.</p>
      ${signedIn&&(overview||document.querySelector("#plan-picker [data-copy]"))?"<p>If you have plans saved locally, choose one under <strong>Copy from this browser</strong> and save it to your account.</p>":""}
      ${!overview&&document.getElementById("plan-copy")?"<p>This plan changed elsewhere. <strong>Save a copy</strong> keeps your edits separately. <strong>Reload plans</strong> discards your unsaved changes.</p>":""}`)
    +(signedIn&&(overview||document.getElementById("plan-calendar"))?helpCard("Google Calendar",`<p>With at least one meal in the plan, choose <strong>Add to calendar</strong>, then <strong>Continue with Google</strong>. Use the same Google account as the cookbook.</p>
      <p>Each filled day gets an all-day event on the <strong>coooking</strong> calendar with a recipe link, servings and ingredient amounts. Adding the plan again updates matching dates. If you move or clear a meal, remove the old event in Google Calendar.</p>`):"");
  }
  function shoppingHelp(planned,signedIn,overview) {
    const intro=planned?`<p>This checklist combines the meals in one plan. Choose <strong>← Week planner</strong> to change meals. Adjust your default servings or individual days in the week planner.</p>
      <p>Use <strong>Sort by</strong> to switch from <strong>Alphabetically</strong> to <strong>Priority by date</strong>. Each ingredient appears under the first day you need it.</p>
      <p><strong>Show days needed</strong> lists every date beside each item. Green marks days 1–3, orange marks days 4–5 and red marks day 6 onwards.</p>`:
      `<p>In <strong>Planner → Shopping list</strong>, search by recipe name or ingredient and select a result. Recipes already on your list drop out of the results. Adjust <strong>Servings</strong> where available or choose <strong>Remove</strong> to take a recipe off the list.</p>
      <p><strong>Clear list</strong> removes the selected recipes and their checklist. Each week plan keeps its own separate list.</p>
      ${signedIn&&(overview||document.getElementById("import-shopping"))?"<p>When your account list is empty and this browser has a saved list, choose <strong>Copy list from this browser</strong> to bring it over.</p>":""}`;
    return helpCard(planned?"Shopping for a plan":"Using the shopping list",intro)
      +(planned&&overview?"":helpCard(overview?"Both checklists":"Check off groceries",`<p>The list combines compatible quantities. Repeated ranges and package sizes show a multiplier such as <strong>2 × 1 can (400 g)</strong>. Switch between <strong>Metric</strong> and <strong>Imperial</strong>, or turn on <strong>Show relevant recipe</strong> to see which recipes need each item and how much.</p>
        <p>Tick items as you shop. Tap the pencil to add a note beside an ingredient. Clear the note to remove it. Tap the bin to remove an ingredient. Choose <strong>Undo</strong> to put it back immediately, or open <strong>Removed items</strong> to restore it. <strong>Copy list</strong> and <strong>Print</strong> include only unchecked items. You can add extra ingredients and notes for printing only. Each plan saves these additions ${signedIn?"to your account across devices":"in this browser"}. On the regular shopping list, they clear when you leave. ${signedIn?"Checks and display options sync with your account.":"Checks and display options stay in this browser."}</p>`));
  }
  function planningSyncHelp() {
    if(!planningAccount||sessionExpired()) return "";
    const failed=planningAccount.pending().find(entry=>entry.error);
    if(!failed) return "";
    return helpCard("Unsynced changes",`<p>${planningAccount.conflict(failed)?"<strong>Keep my changes</strong> replaces the account version with your changes.":"Check your connection and choose <strong>Retry sync</strong> to send your changes again."} <strong>Use account version</strong> discards the unsynced changes on this device.</p>`);
  }
  function recipeHelp(recipe,overview) {
    const canAct=recipe&&!connectingCookbook&&!recipeWritePending(recipe.id)&&!pendingRatings.has(recipe.id)&&!sessionExpired();
    const editable=canAct&&canModifyRecipe(recipe);
    const review=canAct&&canReviewRecipe(recipe);
    const device=recipe&&!stLuciaMode&&RecipeService.isDeviceOnlyRecipe(recipe.id);
    return helpCard("Reading a recipe",`
      ${overview||recipe.advance_prep?"<p>Check the <strong>Advanced prep</strong> note when present. It tells you what to do ahead of the listed cooking time.</p>":""}
      ${overview||RecipeUnits.recipeServings(recipe)?"<p>When <strong>Servings</strong> is shown, change it to scale the ingredients. Use the reset arrow to return to your default.</p>":""}
      ${overview||RecipeUnits.recipeSwapTarget(recipe)?"<p>Use the units button when available to switch measurements. Converted amounts are approximate.</p>":""}
      ${overview||document.querySelector(".ingredient-step-toggle")?"<p>Select a linked ingredient to highlight the steps that use it. Select it again to clear the highlight.</p>":""}
      ${overview||inRecipeCollection(recipe)?"<p>Choose <strong>Add to shopping list</strong> to add the current amounts to your regular list. Tap <strong>Added ✓</strong> to open it.</p>":""}
      <p><strong>Start coooking</strong> opens the prep checklist and step-by-step instructions.</p>
      <p>${canToggleFavourite()&&(overview||inRecipeCollection(recipe))?"Tap the heart to add or remove a favourite. ":""}<strong>Share</strong> sends ${device?"the recipe text":"a recipe link"} or lets you copy it.${overview&&!stLuciaMode?" Device-only recipes are shared as text.":""}</p>
      ${overview&&neonCookbook()?`${RecipeService.canRateRecipe(recipe)?"<p>You can rate shared recipes with the stars.</p>":""}<p><strong>Edit</strong> is available on ${canManageCookbook()?"all shared recipes.":"shared recipes you created."}</p>`:""}
      ${overview&&canManageContributors()?"<p>On a shared recipe, choose <strong>Approve recipe</strong> or <strong>Mark experimental</strong> to change its collection. The <strong>St Lucia</strong> control sets guest access separately. Ghost recipes stay hidden from guests.</p>":""}
      ${canAct&&!stLuciaMode&&RecipeService.canRateRecipe(recipe)?"<p>Choose a star to rate this recipe from 1 to 5. Select another star to change your rating.</p>":""}
      ${editable?"<p>Choose <strong>Edit</strong> to change this recipe.</p>":""}
      ${editable&&canDeleteRecipe(recipe)?"<p>The bin beside the editor heading lets you delete this recipe after confirmation.</p>":""}
      ${device&&canRetryRecipeUpload(recipe.id)&&canAct?"<p>Use the upload button to check or retry sharing this device’s copy with the cookbook.</p>":""}
      ${review?`<p>${recipe.experimental?"<strong>Approve recipe</strong> moves this recipe to Recipes.":"<strong>Mark experimental</strong> moves this recipe to Experimental."}</p>`:""}
      ${canManageContributors()&&recipe?.contentVersion&&!recipe.ghosted&&!device?"<p>Choose <strong>Add to St Lucia</strong> to share this recipe with guests or <strong>Remove from St Lucia</strong> to stop sharing it.</p>":""}`);
  }
  function draftHelp(recipe,draft) {
    if(!draft.error&&!draft.uploadFailed) return helpCard("Saving your recipe","<p>Wait for the save to finish. You can start coooking or add ingredients to your list once the recipe is saved.</p>");
    const editable=recipe?canModifyRecipe(recipe):canAddRecipe();
    return helpCard("Recovering a recipe draft",`
      <p>Your submitted changes and photos are still here. ${editable?"Choose <strong>Edit draft</strong>, review the message and try <strong>Save Recipe</strong> again.":"You don’t currently have access to save these changes."}</p>
      ${draft.uploadFailed&&canRetryRecipeUpload(draft.recipe.id,draft)?`<p>Choose <strong>${draft.attemptId?"Check upload":"Retry upload"}</strong> to try the upload again.</p>`:""}
      <p><strong>Discard draft</strong> removes these unsaved changes and photos.</p>`);
  }
  function cookingHelp(features) {
    const {steps=true,timers=true,early=true,parallel=true,awake=true}=features||{};
    return helpCard("Coooking mode",`<p>If prep appears, check off any tasks and choose <strong>Next</strong>. ${steps?"Use the orange button to complete each step and finish the recipe.":""} On the last page, choose <strong>I cooked this</strong> to update the count on the recipe page. A tick confirms it was saved in this browser. You’ll also see the same rating options as on the recipe page.</p>
      ${steps?"<p>Tap <strong>Steps</strong> at the top to read ahead. Expand any step to see the instructions and ingredients. Close the list to return to your place.</p>":""}
      <p>Press → or ↓ to advance or confirm. Press ← or ↑ to go back or cancel a confirmation. ${awake?"<strong>Screen awake</strong> keeps the screen on when supported.":""}</p>`)
    +helpCard("Coook together",`<p>Use <strong>+ Add dish</strong> during prep to find another recipe. Later, open <strong>Ingredients</strong> or the <strong>•••</strong> menu on a small screen to add another dish. You can also tick recipes on your shopping list and choose <strong>Coook selected dishes</strong>. Each extra dish starts with the first dish’s serving count, and ingredient amounts scale to match.</p>
      <p>Open <strong>Ingredients</strong> to prepare all the recipes on one checklist. Changing the first dish’s servings updates matching dishes. Edit another dish to override it, or use <strong>Match</strong> to link it again.</p>
      <p><strong>Finish together</strong> estimates a start and finish for each dish after prep. Untimed steps get five minutes, or two minutes for Finish. Complete a step to open the next task across the meal. <strong>Back</strong> retraces the steps you visited, including dish switches. Use <strong>Next</strong> to return to the live task. Choose <strong>Start wait &amp; continue</strong> to keep the timer running and open the next task when it’s time. The guide can start prep during a wait and bring you back when the timer ends. Check the dish and choose <strong>Checked · Resume</strong> to pick up the interrupted step. Other timers keep running. Overlapping time counts once in the meal estimate.</p>
      <p>For recipes that make individual pieces, you can set <strong>Pieces</strong> under Ingredients. This scales the amounts for this meal. Tap <strong>Next batch</strong> when a batch is done and start the timer again when ready.</p>
      <p>Reloading restores this meal in the same tab. If you navigate away, choose <strong>Resume coooking</strong>. Keep coooking mode open to hear alarms. The exit arrow ends the meal.</p>`)
    +(timers?helpCard("Timers",`<p>Tap the centre of the timer or press <strong>Space</strong> to start or pause. Drag the dot in 30-second steps. One turn equals the recipe time. Drag clockwise past the top to add extra time. On desktop, the buttons also adjust by one minute or ten seconds. Use <strong>Undo</strong> within 10 seconds to reverse the last adjustment. Timers keep running while you look ahead. Go back to a completed step to use its timer again.</p>
      <p>Your browser may ask once about notifications when you start your first timer. Change your choice in <strong>Settings → Timer notifications</strong>. Leave coooking mode open when switching apps. If your phone locks or the browser suspends the page, alerts may arrive late or only when you return.</p>
      <p>Tap a timer strip at the top to pause or adjust that timer. Choose <strong>Go to step</strong> to switch tasks, <strong>Finish step</strong> to complete the timed step, or <strong>Resume</strong> to keep working where you were. Use <strong>Silence</strong> or <strong>Stop alarm</strong> when the countdown ends. Check the food before completing the step. Exiting coooking mode stops the timers.</p>`):"")
    +(early||parallel?helpCard("Working ahead",`<p>You can always follow the steps in order.</p>
      ${early?"<p>When <strong>Start early with step 1</strong> appears, check off the required ingredients first. You can finish the remaining prep during the wait.</p>":""}
      <p>If there’s enough time, choose <strong>Start timer &amp; work ahead</strong> or <strong>Meanwhile</strong> to start a suggested task. Use <strong>Do later</strong> before starting its timer to put it back in sequence. When the first timer ends, return to that step and follow any immediate check.</p>`):"");
  }
  function settingsHelp(signedIn,overview) {
    const importButton=document.getElementById("import-guest-favourites");
    return helpCard("Your preferences",`<p>Set <strong>Default units</strong> and <strong>Default servings</strong>. Leave servings blank to use each recipe’s own count. Recipes without a serving count keep their original quantities.</p>
      <p><strong>Timer notifications</strong> apply to this browser. The in-app alarm still sounds when notifications are off.</p>
      <p>Choose a <strong>Color mode</strong> and adjust the background’s visibility and saturation. Under <strong>Coooking text</strong>, preview colours for instructions, ingredients, temperatures and times.</p>
      <p>Add a name under <strong>Permanent ingredients</strong> to highlight it throughout instructions and coooking mode. This doesn’t add it to your shopping list.</p>
      ${canInstallCookbook()?"<p>Choose <strong>Download</strong> to add the cookbook icon to your home screen or desktop.</p>":""}
      ${neonCookbook()&&!stLuciaMode?"<p>Choose <strong>Share cookbook</strong>, select <strong>Main cookbook</strong> or <strong>St Lucia</strong>, then choose <strong>Copy link</strong> or <strong>Download QR code</strong>.</p>":""}`)
    +(neonCookbook()?helpCard("Google sign-in",`<p>${signedIn?"Your account syncs":"Sign in with Google to sync"} ${stLuciaMode?"favourites, plans and shopping lists. Guest plans and lists stay separate from the main cookbook. Your appearance and serving preferences stay on this device.":"preferences, favourites, plans and shopping lists across devices."} Coooking history stays in this browser.</p>
      ${signedIn&&(overview||(importButton&&!importButton.hidden&&!importButton.disabled))?"<p>If this browser has favourites you saved while signed out, choose <strong>Import browser favourites</strong> to add them to your account.</p>":""}
      ${signedIn&&accountPreferencesFailed&&pendingAccountPreferences?"<p>Check your connection and choose <strong>Retry sync</strong> to send your pending changes.</p>":""}`):"")
    +(canManageContributors()?helpCard("Administration",`<p>Open <strong>Contributors → Sign-in history</strong> and search by email. A reader needs to sign in with Google once before you can choose <strong>Add</strong>. Ask them to reload after you grant access.</p>
      <p><strong>Current access</strong> lists admins and contributors. Choose <strong>Remove</strong> beside a contributor to return them to reader access.</p>
      <p>Use <strong>Refresh</strong> to update the visitor or Neon usage figures. <strong>Dev: Refresh app</strong> reloads the app files and keeps saved data and sign-in.</p>`):"");
  }
  function helpTopicContent(topic,{overview=false,recipe,draft,features}={}) {
    const signedIn=Boolean(managedAuthorization&&!sessionExpired()&&!connectingCookbook);
    switch(topic) {
      case "home":
        return helpCard("Finding recipes",`<p>${stLuciaMode?"Browse the recipes shared with St Lucia.":"<strong>Recipes</strong> shows approved recipes. <strong>Experimental</strong> shows recipes awaiting approval."} ${canToggleFavourite()?"Tap a heart to save a recipe to <strong>Favourites</strong>. Tap again to remove it.":""}</p>
          <p>${stLuciaMode?"":"In <strong>Recipes</strong> and <strong>Experimental</strong>, <strong>Search all</strong> looks in both collections as you type. "}The search shows which fields it checks. When <strong>Searching…</strong> changes to a match count, the results are ready.</p>
          <p>In <strong>Filters → Search by</strong>, choose <strong>Name only</strong> or <strong>Ingredient only</strong> to narrow your search. The default, <strong>Name or ingredient</strong>, also checks cuisine, category and meat type. Try <strong>garlic !sugar</strong> to find garlic and exclude recipes listing sugar. Put phrases in quotes, as in <strong>!"brown sugar"</strong>.</p>
          <p>Tap <strong>Meat</strong> for a quick pick or open <strong>Filters</strong> to set a maximum time or pot count, a minimum rating and more. Choosing Vegetarian also selects Vegan. You can untick either. Remove individual selections with ×. <strong>Clear filters</strong> keeps your search text.</p>
          <p>Switch between <strong>Grid view</strong> and <strong>List view</strong>. Sort each category by name, cook time or rating.${isActive("/favourites")?"":" Choose <strong>Favourites first</strong> to put saved recipes at the top of each category."}</p>
          <p>Open a recipe to see ingredients and steps. For a schedule or checklist, open <strong>Planner</strong> and choose <strong>Week planner</strong> or <strong>Shopping list</strong>.</p>
          ${canAddRecipe()?"<p>Choose <strong>Add Recipe</strong> to import a recipe or enter one manually.</p>":""}
          ${canInstallCookbook()?'<button class="button button-ghost" type="button" data-install-entry aria-haspopup="dialog">Download cookbook</button>':""}`);
      case "recipe": return recipeHelp(recipe,overview);
      case "draft": return draftHelp(recipe,draft);
      case "missing":
        return helpCard("Recipe unavailable",stLuciaMode?"<p>Choose <strong>See St Lucia recipes</strong> to browse the current guest collection.</p>":
          "<p>Wait for the cookbook to load. If loading fails, use <strong>Retry</strong> when offered or open <strong>Recipes</strong> to search again.</p>");
      case "planning-error":
        return helpCard("Loading your plans and lists","<p>Check your connection, then choose <strong>Retry</strong>. If your session has expired, sign in again from <strong>Settings</strong>.</p>");
      case "planner": return plannerHelp(signedIn,overview);
      case "plan-list":
      case "shopping": return shoppingHelp(topic==="plan-list",signedIn,overview);
      case "cooking": return cookingHelp(features);
      case "settings": return settingsHelp(signedIn,overview);
      case "import":
        return helpCard("Import a recipe with AI",`<ol>
          <li>Choose <strong>Copy prompt</strong> and send it to your AI tool with the recipe link, text or photos. If copying fails, copy the selected prompt and choose <strong>I’ve copied the prompt</strong>.</li>
          <li>Copy the complete JSON reply and choose <strong>Paste output</strong>. You can also choose <strong>Paste manually or upload a file</strong>. Already have JSON? Choose <strong>I already have JSON</strong> on the first screen.</li>
          <li>Check amounts, servings and times against the source. If the source has no exact serving count, review the AI’s estimate. Add photos if you like and select <strong>Import recipe</strong>. If validation fails, use <strong>Copy error</strong> to ask your AI tool for a corrected reply.</li>
        </ol><p>New recipes start in <strong>Experimental</strong>. The recipe opens while it saves.</p>${overview?'<a class="button button-ghost" href="#/add">Open recipe import</a>':"<p>Prefer typing it in? Select <strong>Enter manually</strong>.</p>"}`);
      case "manual":
      case "editor":
        return helpCard(topic==="manual"?"Add a recipe manually":"Editing a recipe",`<ul>
          <li>Enter the number of <strong>Servings</strong> the listed amounts make. Use your best estimate if the recipe gives no count. Use <strong>Add ingredient</strong> to enter amounts, units and prep notes. Add alternate ingredient names under <strong>Tags</strong> for highlighting. Section names group ingredients and steps.</li>
          <li>Choose <strong>Add step</strong> for each instruction. Use <strong>Choose ingredients</strong> to link ingredients to that step. Name a component such as a sauce in <strong>Prepares (optional)</strong> so later steps can use it.</li>
          <li>Drag an ingredient handle or use its arrow keys to reorder ingredients. Expand a step and choose <strong>Move step up</strong> or <strong>Move step down</strong> to change the order.</li>
          <li>Upload a photo, choose <strong>Paste image</strong> or enter an image address and choose <strong>Add URL</strong>. Choose <strong>Save Recipe</strong> when finished.</li>
          ${topic==="manual"?"<li>New recipes start in <strong>Experimental</strong>. After saving, choose <strong>Add another recipe</strong> to start a fresh entry.</li>":""}
          ${topic==="editor"&&!draft&&canDeleteRecipe(recipe)?"<li>To remove the recipe, use the bin beside the heading and confirm deletion.</li>":""}
        </ul>`)
        +helpCard("Recipe timing",`<p>Set minutes and seconds for timed steps. Choose <strong>Recalculate</strong> beside <strong>Recipe time</strong> to estimate the total from timers. Allow for untimed work and rests.</p>
          <p>For overnight marinating or similar waits, tick <strong>Requires advanced prep</strong>. Select <strong>Advanced prep wait</strong> under <strong>Step timing</strong> and give the lead time in the <strong>Advanced prep note</strong>.</p>
          <p>For parallel work, choose <strong>Hands-off timer</strong> for the wait and put its check next. On a later independent task, select the timer under <strong>Meanwhile</strong>. Review <strong>Can start after</strong>. Include setup, cleanup and time to return in <strong>Minimum time left (seconds)</strong>. Count overlapping time once and exclude advanced prep waits.</p>
          ${overview?'<a class="button button-ghost" href="#/add/manual">Enter a recipe manually</a>':topic==="manual"?"<p>Choose <strong>Use recipe prompt</strong> to switch to import.</p>":""}`);
      case "access":
        if(sessionExpired()||managedExpired) return helpCard("Recipe access","<p>Your session expired. Sign in again to check your access.</p>");
        if(signedInReader()) return helpCard("Recipe access","<p>You can add recipes and edit recipes you created. Deleting or rating shared recipes requires contributor access. If the editor is unavailable, check your connection and reload the cookbook.</p>");
        return helpCard("Recipe access",signedIn?"<p>Only the creator or an admin can change a shared recipe. Check your account and connection.</p>":"<p>Sign in with Google to add recipes and edit your own.</p>");
    }
  }
  function openHelp(topic,context) {
    const dialog=document.getElementById("help-dialog");
    document.getElementById("help-dialog-content").innerHTML=helpTopicContent(topic,context)+(topic==="cooking"?"":planningSyncHelp());
    dialog.querySelector("[data-install-entry]")?.addEventListener("click",()=>appInstall.open());
    dialog.showModal();
    dialog.scrollTop=0;
  }
  function renderHelp() {
    const topics=["home","recipe","planner","shopping","plan-list","cooking","settings"];
    if(canAddRecipe()) topics.push("import","manual");
    app.innerHTML=shell(`<main class="main help-page">
      <h1>Help</h1>
      ${topics.map(topic=>helpTopicContent(topic,{overview:true})).join("")}
      ${planningSyncHelp()}
    </main>`);
    bindShell();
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
  function localFavouriteScope() {
    const config=window.LECOOOKBOOOK_CONFIG;
    // Keep using the deployed browser scope so existing guest favourites and rollback builds agree.
    return stLuciaMode?[config?.neonBackendUrl||"",ST_LUCIA_COLLECTION]
      :[config?.legacyGuestFavouritesScope||config?.neonBackendUrl||"",null];
  }
  function favouriteRecipes() {
    const saved=stLuciaMode?stLuciaAccountFavourites:Inventory.accountFavouriteRecipes();
    if(managedAuthorization||saved!==null||pendingAccountPreferences?.favouriteRecipes) {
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
  function guestFavouriteChanges() {
    const saved=favouriteRecipes();
    const available=stLuciaMode?new Set(recipes.map(recipe=>recipe.id)):null;
    return Object.fromEntries(Object.entries(Inventory.deviceFavouriteRecipes(...localFavouriteScope()))
      .filter(([id,selected])=>selected===true&&saved[id]!==true&&(!available||available.has(id))));
  }
  function importGuestFavourites() {
    if(!managedAuthorization||!canToggleFavourite()) return;
    const favouriteRecipes=guestFavouriteChanges();
    if(Object.keys(favouriteRecipes).length) queueAccountPreferences({favouriteRecipes});
  }
  function restorePendingFavouriteChanges(authorization) {
    const favouriteRecipes=Inventory.pendingFavouriteChanges(authorization);
    if(Object.keys(favouriteRecipes).length) {
      pendingAccountPreferences=mergePreferenceChanges({favouriteRecipes},pendingAccountPreferences);
    }
  }
  function acknowledgeFavouriteChanges(authorization,changes) {
    if(!changes) return;
    if(pendingAccountPreferences?.favouriteRecipes) {
      const queued=Object.entries(pendingAccountPreferences.favouriteRecipes)
        .filter(([id,selected])=>changes[id]!==selected);
      if(queued.length) pendingAccountPreferences.favouriteRecipes=Object.fromEntries(queued);
      else {
        delete pendingAccountPreferences.favouriteRecipes;
        if(!Object.keys(pendingAccountPreferences).length) pendingAccountPreferences=null;
      }
    }
    const pending=Object.entries(Inventory.pendingFavouriteChanges(authorization));
    const remaining=pending.filter(([id,selected])=>changes[id]!==selected);
    if(remaining.length===pending.length) return;
    try { Inventory.savePendingFavouriteChanges(authorization,Object.fromEntries(remaining)); }
    catch { /* Replaying a confirmed selection is safe if the browser could not clear it. */ }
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
    status.textContent=sendingAccountPreferences ? "Saving…" : accountPreferencesMessage;
    document.getElementById("retry-preferences-save").hidden=!pendingAccountPreferences||!accountPreferencesFailed;
    const importButton=document.getElementById("import-guest-favourites");
    if(importButton) {
      importButton.hidden=!managedAuthorization||!Object.keys(guestFavouriteChanges()).length;
      importButton.disabled=!canToggleFavourite();
    }
  }
  function retryAccountPreferences() {
    accountPreferencesFailed=false;
    void flushAccountPreferences();
  }
  async function flushAccountPreferences(omitDefaults=[]) {
    const authorization=managedAuthorization;
    if(!authorization||!pendingAccountPreferences||sendingAccountPreferences||accountPreferencesFailed||
      connectingCookbook||sessionExpired()||(stLuciaMode&&stLuciaStatus!=="available")) return;
    if(stLuciaMode) {
      const available=new Set(recipes.map(recipe=>recipe.id));
      const removed=Object.fromEntries(Object.entries(pendingAccountPreferences.favouriteRecipes||{}).filter(([id])=>!available.has(id)));
      if(Object.keys(removed).length) acknowledgeFavouriteChanges(authorization,removed);
      if(!pendingAccountPreferences) {
        accountPreferencesMessage="";
        updateAccountPreferencesStatus();
        return;
      }
    }
    if(globalThis.navigator?.onLine===false) {
      accountPreferencesMessage=stLuciaMode?"Waiting for a connection to sync your favourites.":"Waiting for a connection to sync your preferences.";
      updateAccountPreferencesStatus();
      return;
    }
    const submission=pendingAccountPreferences;
    pendingAccountPreferences=null;
    sendingAccountPreferences=submission;
    updateAccountPreferencesStatus();
    updateConnectionControls();
    syncDraftWarning();
    const previousUnitSystem=RecipeUnits.defaultSystem();
    let previousFavourites, rejected=[];
    const body={preferences:submission};
    try {
      if(!stLuciaMode&&!accountPreferencesStored) {
        body.initialPreferences=preferenceSnapshot(Inventory.getSettings());
        for(const key of omitDefaults) delete body.initialPreferences[key];
        for(const key of Object.keys(submission)) {
          if(key!=="cookingTextColors") delete body.initialPreferences[key];
        }
      }
      const result=await CookbookConnection.request("/api/preferences",{token:authorization.token,method:"PUT",body});
      if(managedAuthorization?.token!==authorization.token) return;
      if(submission.favouriteRecipes&&(!result?.preferences||Object.entries(submission.favouriteRecipes).some(([id,selected])=>
        (result.preferences.favouriteRecipes?.[id]===true)!==selected))) {
        throw new Error("The cookbook did not confirm your favourite changes.");
      }
      const favouritesBeforeSave=favouriteRecipes();
      useAccountPreferences(result,authorization);
      acknowledgeFavouriteChanges(authorization,submission.favouriteRecipes);
      previousFavourites=favouritesBeforeSave;
      accountPreferencesMessage=stLuciaMode?"Favourites saved.":"Preferences saved.";
      if(previousUnitSystem!==RecipeUnits.defaultSystem()) {
        try { ShoppingList.resetUnitsToDefault(); }
        catch { accountPreferencesMessage="Preferences saved. Could not update shopping list units."; }
      }
      if(!isActive("/settings")) applyTheme();
    } catch(error) {
      if(managedAuthorization?.token!==authorization.token) return;
      if(cookbookErrorStatus(error)===401) {
        void expireManagedConnection(authorization.token);
        toast(stLuciaMode?"Your favourites could not sync. Sign in again to continue.":"Your preferences could not sync. Sign in again to continue.");
        return;
      }
      if(cookbookErrorStatus(error)===400&&error.reason==="invalidPreferences"&&Array.isArray(error.invalidFields)) {
        rejected=error.invalidFields.filter(key=>Object.hasOwn(submission,key)||Object.hasOwn(body.initialPreferences||{},key));
      }
      if(rejected.length) {
        // Retry only the valid fields. A newer edit to the rejected field still gets its own attempt.
        if(rejected.includes("favouriteRecipes")) {
          previousFavourites=favouriteRecipes();
          acknowledgeFavouriteChanges(authorization,submission.favouriteRecipes);
        }
        for(const key of rejected) delete submission[key];
        accountPreferencesMessage=rejected.includes("backgroundFile")?"The cookbook could not save this background.":"The cookbook rejected some preferences. Check your settings.";
        toast(accountPreferencesMessage);
      } else {
        accountPreferencesFailed=true;
        accountPreferencesMessage=`Could not sync your ${stLuciaMode?"favourites":"preferences"}. ${error.message}`;
      }
      if(Object.keys(submission).length) pendingAccountPreferences=mergePreferenceChanges(submission,pendingAccountPreferences);
      if(accountPreferencesFailed&&pendingAccountPreferences?.favouriteRecipes) {
        const retry=favouriteChangesStored?"Favourites will retry after reload or reconnection.":"Keep this page open and retry from Settings.";
        accountPreferencesMessage+=" "+retry;
        if(!isActive("/settings")) toast("Could not sync your favourites. "+retry);
      }
    } finally {
      if(sendingAccountPreferences===submission) sendingAccountPreferences=null;
      updateAccountPreferencesStatus();
      updateConnectionControls();
      syncDraftWarning();
    }
    if(pendingAccountPreferences&&!accountPreferencesFailed) void flushAccountPreferences([...omitDefaults,...rejected]);
    if(previousFavourites) {
      const nextFavourites=favouriteRecipes();
      const changed=Object.keys({...previousFavourites,...nextFavourites}).some(id=>
        (previousFavourites[id]===true)!==(nextFavourites[id]===true));
      if(changed) refreshFavouriteView();
    }
  }
  function queueAccountPreferences(changes) {
    pendingAccountPreferences=mergePreferenceChanges(pendingAccountPreferences,changes);
    if(changes.favouriteRecipes&&managedAuthorization) {
      try {
        Inventory.savePendingFavouriteChanges(managedAuthorization,{
          ...Inventory.pendingFavouriteChanges(managedAuthorization),
          ...(!favouriteChangesStored&&sendingAccountPreferences?.favouriteRecipes),
          ...pendingAccountPreferences.favouriteRecipes
        });
        favouriteChangesStored=true;
      } catch { favouriteChangesStored=false; }
    }
    retryAccountPreferences();
    updateAccountPreferencesStatus();
    syncDraftWarning();
  }
  function useAccountPreferences({preferences},authorization) {
    if(preferences!==null&&(!preferences||typeof preferences!=="object"||Array.isArray(preferences))) {
      throw new Error("The cookbook returned invalid account preferences.");
    }
    if(stLuciaMode) stLuciaAccountFavourites=preferences?.favouriteRecipes??{};
    else Inventory.setAccountPreferences(preferences,authorization);
    accountPreferencesStored=preferences!==null;
  }
  function renderCookbookShare({title,filename}) {
    return `<div class="cookbook-share-layout">
      <div>
        <div class="field cookbook-share-field">
          <label for="cookbook-share-link">Permanent link</label>
          <input id="cookbook-share-link" class="input" type="url" readonly>
        </div>
        <div class="cookbook-share-actions">
          <button type="button" class="button button-primary" id="cookbook-share-copy-link">Copy link</button>
          <button type="button" class="button button-ghost" id="cookbook-share-share-link" hidden>Share link</button>
        </div>
        <p class="small cookbook-share-status" id="cookbook-share-status" role="status"></p>
      </div>
      <div class="cookbook-share-qr">
        <img id="cookbook-share-qr" width="160" height="160" alt="QR code for ${title}" hidden>
        <a class="button button-ghost" id="cookbook-share-download-qr" download="${filename}" hidden>Download QR code</a>
        <p class="small cookbook-share-status" id="cookbook-share-qr-status" role="status"></p>
      </div>
    </div>`;
  }
  function bindCookbookShare(dialog,{title,url}) {
    const link=document.getElementById("cookbook-share-link");
    const copy=document.getElementById("cookbook-share-copy-link");
    const share=document.getElementById("cookbook-share-share-link");
    const qr=document.getElementById("cookbook-share-qr");
    const qrStatus=document.getElementById("cookbook-share-qr-status");
    const download=document.getElementById("cookbook-share-download-qr");
    const status=document.getElementById("cookbook-share-status");
    const isCurrent=()=>dialog.open&&link.isConnected;
    link.value=url;
    share.hidden=typeof navigator.share!=="function";

    async function drawQr() {
      qrStatus.textContent="Generating QR code…";
      try {
        const image=await CookbookConnection.cookbookQrCode(url);
        if(!isCurrent()) return;
        qr.src=image;
        qr.hidden=false;
        download.href=image;
        download.hidden=false;
        qrStatus.textContent="";
      } catch {
        if(isCurrent()) qrStatus.textContent="Could not generate the QR code. The link is ready to copy.";
      }
    }
    copy.addEventListener("click",async()=>{
      if(!isCurrent()) return;
      try {
        await navigator.clipboard.writeText(url);
        if(isCurrent()) status.textContent="Link copied.";
      } catch {
        if(!isCurrent()) return;
        link.focus();
        link.select();
        status.textContent="The link is selected. Copy it using your browser.";
      }
    });
    share.addEventListener("click",async()=>{
      if(!isCurrent()) return;
      try {
        await navigator.share({title,url});
      } catch(error) {
        if(error?.name!=="AbortError"&&isCurrent()) status.textContent="Could not share the link. Use Copy link.";
      }
    });
    void drawQr();
  }
  function openCookbookShare() {
    const books={
      main:{title:"Le CoookBoook",url:CookbookConnection.cookbookUrl(),filename:"le-coookboook-qr.png"},
      stLucia:{title:"St Lucia guest cookbook",url:CookbookConnection.stLuciaUrl(),filename:"st-lucia-guest-cookbook.png"}
    };
    const dialog=document.getElementById("cookbook-share-dialog");
    dialog.innerHTML=`<header class="cookbook-share-header">
      <h2 id="cookbook-share-heading">Share cookbook</h2>
      <form method="dialog"><button class="button button-ghost" autofocus>Close</button></form>
    </header>
    <fieldset class="cookbook-share-options">
      <legend class="sr-only">Cookbook to share</legend>
      <label><input class="sr-only" type="radio" name="share-book" value="main" checked>Main cookbook</label>
      <label><input class="sr-only" type="radio" name="share-book" value="stLucia">St Lucia</label>
    </fieldset>
    <div id="cookbook-share-content"></div>`;
    const content=document.getElementById("cookbook-share-content");
    const showBook=book=>{
      content.innerHTML=renderCookbookShare(book);
      bindCookbookShare(dialog,book);
    };
    dialog.querySelector(".cookbook-share-options").addEventListener("change",event=>{
      showBook(books[event.target.value]);
    });
    dialog.showModal();
    showBook(books.main);
  }

  function renderContributorSettings() {
    return `<details class="admin-disclosure" id="contributor-settings">
      <summary>Contributors</summary>
      <div class="admin-disclosure-body">
        <div class="contributor-toolbar">
          <div class="contributor-views" role="group" aria-label="People to show">
            <button type="button" class="button" id="current-contributors" aria-pressed="true" aria-controls="contributor-list">Current access</button>
            <button type="button" class="button" id="contributor-history" aria-pressed="false" aria-controls="contributor-list">Sign-in history</button>
          </div>
          <div class="contributor-filters">
            <div class="contributor-search">
              <label for="contributor-search" class="sr-only">Search by email</label>
              <input type="search" class="input" id="contributor-search" placeholder="Search by email" autocomplete="off" aria-controls="contributor-list">
            </div>
            <button type="button" class="button button-ghost" id="refresh-contributors" aria-label="Refresh contributors and sign-in history">Refresh</button>
          </div>
        </div>
        <div id="contributor-list" tabindex="-1"></div>
        <div class="contributor-pages" id="contributor-pages" hidden>
          <p class="sr-only" id="contributor-page-status" role="status"></p>
          <button type="button" class="button button-ghost" id="contributor-previous" aria-label="Previous page of people" aria-controls="contributor-list">Previous</button>
          <button type="button" class="button button-ghost" id="contributor-next" aria-label="Next page of people" aria-controls="contributor-list">Next</button>
        </div>
        <p class="contributor-status small" id="contributor-status" role="status"></p>
      </div>
    </details>`;
  }
  function bindContributorSettings() {
    const panel=document.getElementById("contributor-settings");
    if(!panel||!canManageContributors()) return;
    const authorization=managedAuthorization;
    const isCurrent=()=>panel.isConnected&&isActive("/settings")&&managedAuthorization?.token===authorization.token&&canManageContributors();
    const list=document.getElementById("contributor-list");
    const contributorsView=document.getElementById("current-contributors");
    const historyView=document.getElementById("contributor-history");
    const search=document.getElementById("contributor-search");
    const pageStatus=document.getElementById("contributor-page-status");
    const pages=document.getElementById("contributor-pages");
    const previous=document.getElementById("contributor-previous");
    const next=document.getElementById("contributor-next");
    const refreshButton=document.getElementById("refresh-contributors");
    const status=document.getElementById("contributor-status");
    const pageSize=5;
    const roles={admin:"Administrator",writer:"Contributor"};
    let roster=null;
    let history=false;
    let page=1;
    let busy=false;
    function draw() {
      if(!roster||!isCurrent()) return;
      const query=search.value.trim().toLowerCase();
      const people=history?roster.signInHistory.filter(entry=>entry.role==="reader"):roster.contributors;
      const entries=people.filter(entry=>entry.email.toLowerCase().includes(query));
      const lastPage=Math.max(1,Math.ceil(entries.length/pageSize));
      page=Math.min(page,lastPage);
      const start=(page-1)*pageSize;
      const results=entries.slice(start,start+pageSize);
      const lastSignIns=new Map(roster.signInHistory.map(entry=>[entry.id,entry.signedInAt]));
      const emptyMessage=query?"No matching email addresses."
        :history?"No reader sign-ins to show.":"No accounts with access.";
      const rows=results.map(entry=>{
        const address=Forms.escapeHtml(entry.email);
        const id=Forms.escapeHtml(entry.id||"");
        const signedInAt=lastSignIns.get(entry.id);
        const date=signedInAt==null?null:new Date(signedInAt);
        const lastSignIn=date&&!Number.isNaN(date.getTime())
          ? `<time datetime="${date.toISOString()}">${Forms.escapeHtml(date.toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"}))}</time>`
          : '<span aria-hidden="true">—</span><span class="sr-only">None recorded</span>';
        const action=entry.role==="reader"
          ? `<button type="button" class="button button-ghost" aria-label="Add as contributor (${address})" data-add-contributor="${id}">Add</button>`
          : entry.role==="writer"
            ? `<button type="button" class="button button-ghost" aria-label="Remove contributor ${address}" data-remove-contributor="${id}">Remove</button>`
            : "";
        return `<li class="contributor-entry">
          <span class="contributor-email">${address}</span>
          <div class="contributor-meta">
            ${history?"":`<span class="contributor-role">${roles[entry.role]}</span>`}
            <span class="contributor-sign-in"><span class="sr-only">Last sign-in: </span>${lastSignIn}</span>
          </div>
          <div class="contributor-action">${action}</div>
        </li>`;
      }).join("");
      list.innerHTML=results.length?`<div class="contributor-directory${history?" contributor-directory-readers":""}">
        <div class="contributor-roster-head" aria-hidden="true"><span>Email</span>${history?"":"<span>Role</span>"}<span>Last sign-in</span><span>Access</span></div>
        <ul class="contributor-roster" role="list">${rows}</ul>
      </div>`:`<p class="small contributor-empty">${emptyMessage}</p>`;
      pages.hidden=lastPage===1;
      const pageMessage=pages.hidden?"":`Page ${page} of ${lastPage}`;
      if(pageStatus.textContent!==pageMessage) pageStatus.textContent=pageMessage;
      previous.setAttribute("aria-disabled",String(page===1));
      next.setAttribute("aria-disabled",String(page===lastPage));
    }
    function selectView(showHistory) {
      if(history===showHistory) return;
      history=showHistory;
      contributorsView.setAttribute("aria-pressed",String(!history));
      historyView.setAttribute("aria-pressed",String(history));
      page=1;
      draw();
    }
    async function refresh() {
      const entries=await CookbookConnection.contributorRequest("contributors",authorization);
      if(!isCurrent()) return;
      roster=entries;
      draw();
    }
    async function run(message,action,focusFrom=null) {
      if(busy||!isCurrent()) return;
      const hadFocus=focusFrom&&document.activeElement===focusFrom;
      busy=true;
      panel.setAttribute("aria-busy","true");
      refreshButton.setAttribute("aria-disabled","true");
      status.textContent=message;
      try {
        const result=await action();
        if(isCurrent()) status.textContent=result||"";
      } catch(error) {
        if(isCurrent()) status.textContent=cookbookErrorMessage(error);
        await reconcileContributorError(error,authorization);
      } finally {
        busy=false;
        panel.removeAttribute("aria-busy");
        refreshButton.removeAttribute("aria-disabled");
        if(hadFocus&&isCurrent()&&document.activeElement===document.body) list.focus({preventScroll:true});
      }
    }
    panel.addEventListener("toggle",()=>{
      if(panel.open&&!roster) void run("Loading contributors…",refresh);
    });
    refreshButton.addEventListener("click",()=>void run("Refreshing contributors…",refresh));
    contributorsView.addEventListener("click",()=>selectView(false));
    historyView.addEventListener("click",()=>selectView(true));
    search.addEventListener("input",()=>{
      page=1;
      draw();
    });
    previous.addEventListener("click",()=>{
      if(previous.getAttribute("aria-disabled")==="true") return;
      page--;
      draw();
    });
    next.addEventListener("click",()=>{
      if(next.getAttribute("aria-disabled")==="true") return;
      page++;
      draw();
    });
    list.addEventListener("click",event=>{
      const button=event.target.closest("[data-add-contributor], [data-remove-contributor]");
      if(!button||busy||!isCurrent()) return;
      const adding=Boolean(button.dataset.addContributor);
      const id=adding?button.dataset.addContributor:button.dataset.removeContributor;
      const entry=(history?roster.signInHistory:roster.contributors).find(person=>person.id===id);
      if(!entry||(!adding&&!confirm(`Remove contributor access for ${entry.email}?`))) return;
      const success=adding?"Contributor added. Ask them to reload the cookbook to rate recipes and delete their own.":"Contributor removed.";
      void run(adding?"Adding contributor…":"Removing contributor…",async()=>{
        await CookbookConnection.contributorRequest(adding?"addContributor":"removeContributor",authorization,{id});
        if(!isCurrent()) return;
        // Keep both views consistent after a confirmed change, even if reloading the roster fails.
        roster.contributors=adding
          ? [...roster.contributors,{id,email:entry.email,role:"writer"}].sort((a,b)=>a.email.localeCompare(b.email))
          : roster.contributors.filter(person=>person.id!==id);
        roster.signInHistory=roster.signInHistory.map(person=>person.id===id?{...person,role:adding?"writer":"reader"}:person);
        try { await refresh(); }
        catch(error) {
          draw();
          await reconcileContributorError(error,authorization);
          return `${success} Could not refresh the list. ${cookbookErrorMessage(error)}`;
        }
        return success;
      },button);
    });
  }
  function renderVisitorSettings() {
    return `<section class="admin-section visitor-settings" id="visitor-settings" aria-labelledby="visitor-settings-heading">
      <div class="settings-section-heading">
        <h3 id="visitor-settings-heading">Visitors</h3>
        <button type="button" class="button button-ghost" id="refresh-visitor-count" aria-label="Refresh visitor totals">Refresh</button>
      </div>
      <p class="small" id="visitor-status" role="status">Loading visitor totals…</p>
      <div id="visitor-list" aria-live="polite"></div>
    </section>`;
  }
  function bindVisitorSettings() {
    const panel=document.getElementById("visitor-settings");
    if(!panel||!canManageContributors()) return;
    const authorization=managedAuthorization;
    const list=document.getElementById("visitor-list");
    const status=document.getElementById("visitor-status");
    const refreshButton=document.getElementById("refresh-visitor-count");
    const isCurrent=()=>panel.isConnected&&location.hash==="#/settings"&&managedAuthorization?.token===authorization.token&&canManageContributors();
    let busy=false;
    async function refresh() {
      if(busy||!isCurrent()) return;
      busy=true;
      refreshButton.setAttribute("aria-disabled","true");
      status.textContent=String(list.innerHTML||"").includes("visitor-summary")?"Refreshing…":"Loading visitor totals…";
      try {
        const stats=await CookbookConnection.loadVisitorStats(authorization);
        if(!isCurrent()) return;
        const {visitorCount,googleAccountCount}=stats;
        const recipeAuthorCount=Number.isSafeInteger(stats.recipeAuthorCount)?stats.recipeAuthorCount:
          new Set(RecipeService.getCache().map(recipe=>typeof recipe.author==="string"?recipe.author.trim().toLowerCase():"").filter(Boolean)).size;
        list.innerHTML=`<dl class="visitor-summary">
          <div class="visitor-metric"><dt>Visitors</dt><dd>${(visitorCount+googleAccountCount).toLocaleString()}</dd></div>
          <div class="visitor-metric"><dt>Sign-ins</dt><dd>${googleAccountCount.toLocaleString()}</dd></div>
          <div class="visitor-metric"><dt>Authors</dt><dd>${recipeAuthorCount.toLocaleString()}</dd></div>
        </dl>`;
        status.textContent="";
      } catch(error) {
        if(!isCurrent()) return;
        status.textContent="Could not load visitor totals. Use Refresh to try again.";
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
      const value=available?(usage>0&&usage<0.01?"&lt;0.01":usage.toLocaleString(undefined,{maximumFractionDigits:2})):"";
      const allowance=limit?`${limit.toLocaleString()} ${unit}`:"";
      const amount=available?`<strong>${value}</strong>${limit?` of ${allowance}`:` ${unit}`}`:`${allowance} included`;
      let indicator='<span class="neon-usage-ring" aria-hidden="true">—</span>';
      if(available&&limit) {
        const fraction=usage/limit;
        const fill=Math.min(100,fraction*100);
        const belowDisplayPrecision=fraction>0&&fraction<0.001;
        const percent=(belowDisplayPrecision?0.001:fraction).toLocaleString(undefined,{style:"percent",maximumFractionDigits:1});
        const percentLabel=`${belowDisplayPrecision?"&lt;":""}${Forms.escapeHtml(percent)}`;
        const level=fill>=95?"high":fill>=80?"elevated":"normal";
        indicator=`<span class="neon-usage-ring" role="meter" aria-label="${label} used" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${fill}" aria-valuetext="${percentLabel}" data-level="${level}" style="--neon-usage-fill:${fill}%">${percentLabel}</span>`;
      }
      return `<div>
        <dt>${label}</dt>
        <dd class="neon-usage-amount">${amount}</dd>
        <dd class="neon-usage-indicator">${indicator}</dd>
      </div>`;
    }
    const databaseOnly=databaseScope==="database";
    return metric(databaseOnly?"Database storage":"Branch storage",databaseBytes/1024**2,databaseOnly?null:1024,"MiB")+
      metric("Monthly compute",computeSeconds/3600,100,"CU-hours")+
      metric("Monthly transfer",transferBytes/1e9,5,"GB");
  }
  function renderNeonUsageSettings() {
    return `<section class="admin-section neon-usage-settings" id="neon-usage-settings" aria-labelledby="neon-usage-heading">
      <div class="settings-section-heading">
        <h3 id="neon-usage-heading">Neon usage</h3>
        <button type="button" class="button button-ghost" id="refresh-neon-usage" aria-label="Refresh Neon usage">Refresh</button>
      </div>
      <dl class="neon-usage-metrics" id="neon-usage-metrics">${renderNeonUsageMetrics()}</dl>
      <div class="neon-usage-footer">
        <p class="small" id="neon-usage-status" role="status">Loading usage…</p>
        <div class="neon-usage-links small">
          <a id="neon-usage-console" href="https://console.neon.tech/app/projects" target="_blank" rel="noopener">Open Neon Console</a>
          <details>
            <summary>Free plan allowances</summary>
            <p>Each project includes 5 GB of Object Storage. Monthly Function allowances are 1 million invocations, 10 active capacity-hours, and 400 waiting capacity-hours.</p>
          </details>
        </div>
      </div>
    </section>`;
  }
  function bindNeonUsageSettings() {
    const panel=document.getElementById("neon-usage-settings");
    if(!panel||!canManageContributors()) return;
    const authorization=managedAuthorization;
    const metrics=document.getElementById("neon-usage-metrics");
    const status=document.getElementById("neon-usage-status");
    const refreshButton=document.getElementById("refresh-neon-usage");
    const consoleLink=document.getElementById("neon-usage-console");
    const isCurrent=()=>panel.isConnected&&isActive("/settings")&&managedAuthorization?.token===authorization.token&&canManageContributors();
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
  function renderAdminSettings() {
    if(!isCookbookAdmin()||!neonCookbook()) return "";
    if(viewAsNonAdmin) return `<section class="card settings-card admin-settings" id="admin-settings" aria-labelledby="admin-settings-heading">
      <h2 id="admin-settings-heading">Administration</h2>
      <p>You are previewing the cookbook as a non-admin. Admin controls and the Ghost recipes tab are hidden.</p>
      <button type="button" class="button button-primary" id="toggle-admin-preview">Return to admin view</button>
    </section>`;
    return `<section class="card settings-card admin-settings" id="admin-settings" aria-labelledby="admin-settings-heading">
      <h2 id="admin-settings-heading">Administration</h2>
      <p><button type="button" class="button button-ghost" id="toggle-admin-preview">View as non-admin</button></p>
      <div class="admin-overview">
        ${renderNeonUsageSettings()}
        <div class="admin-utilities">
          ${renderVisitorSettings()}
          <section class="admin-section" id="dev-settings" aria-labelledby="dev-settings-heading">
            <div class="settings-section-heading">
              <h3 id="dev-settings-heading">Developer</h3>
              <button type="button" class="button button-ghost" id="dev-refresh">Dev: Refresh app</button>
            </div>
            <p class="small">Reload app files and keep your saved data and sign-in.</p>
            <p class="dev-refresh-status" id="dev-refresh-status" role="status" aria-live="polite" hidden></p>
          </section>
        </div>
      </div>
    </section>`;
  }
  function renderSettingsActions() {
    const share=neonCookbook()&&!stLuciaMode;
    const download=canInstallCookbook();
    if(!share&&!download) return "";
    return `<div class="settings-actions">
      ${share?`<button type="button" class="button button-ghost" id="share-cookbook" aria-haspopup="dialog" aria-controls="cookbook-share-dialog">${shareIcon}Share cookbook</button>`:""}
      ${download?`<button type="button" class="button button-ghost" data-install-entry aria-haspopup="dialog" aria-controls="install-dialog">${downloadIcon}Download</button>`:""}
    </div>`;
  }
  function privacyPolicyUrl() {
    const override=window.LECOOOKBOOOK_CONFIG?.privacyPolicyUrl;
    if(override) {
      try {
        const url=new URL(override);
        if(url.protocol==="https:"&&!url.username&&!url.password) return url.href;
      } catch { /* Fall back to the bundled policy. */ }
    }
    return "privacy.html";
  }
  function currentPreferences() {
    return !stLuciaMode&&managedAuthorization
      ? previewPreferences(Inventory.getSettings(),mergePreferenceChanges(sendingAccountPreferences,pendingAccountPreferences))
      : Inventory.getSettings();
  }
  function renderSettings() {
    const settings=currentPreferences();
    const permanentIngredients=Forms.permanentIngredients(settings);
    const background=backgroundAppearance(settings);
    app.innerHTML=shell(`<main class="main settings-page">
      <header class="settings-head">
        <h1 class="page-title-art"><img src="assets/settings.webp" alt="Settings"></h1>
        ${renderSettingsActions()}
      </header>
      <div class="settings-grid">
        ${renderAdminSettings()}
        <section class="card settings-card" aria-labelledby="personal-settings-heading">
          <h2 id="personal-settings-heading">Your preferences</h2>
          <div class="settings-preferences" id="personal-preferences" ${connectingCookbook||managedCatalogStatus==="loading"?"inert":""}>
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
              <div class="timer-alert-settings">
                <label><span>Timer notifications</span><input type="checkbox" role="switch" id="timer-alert-toggle" aria-describedby="timer-alert-note"></label>
                <p class="small" id="timer-alert-note" role="status"></p>
              </div>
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
          ${managedAuthorization?'<button type="button" class="button button-ghost" id="import-guest-favourites" hidden>Import browser favourites</button>':""}
          <p class="small" id="preferences-save-status" role="status"></p>
          <button type="button" class="button button-ghost" id="retry-preferences-save" hidden>Retry sync</button>
          ${neonCookbook()?`<h3>Google sign-in</h3>
            <p class="small" id="cookbook-connection-status">${Forms.escapeHtml(connectionStatusText())}</p>
            <button type="button" class="button button-primary" id="settings-cookbook-auth" ${signInBusy()?"disabled":""}>${connectionButtonLabel()}</button>`:""}
        </section>
      </div>
      <footer class="privacy-footer"><a id="privacy-policy" href="${Forms.escapeHtml(privacyPolicyUrl())}">Privacy policy</a></footer>
    </main>`);
    bindShell("settings");
    TimerAlerts.bindSettings();
    document.getElementById("share-cookbook")?.addEventListener("click",openCookbookShare);
    document.getElementById("settings-cookbook-auth")?.addEventListener("click",connectCookbook);
    bindVisitorSettings();
    bindNeonUsageSettings();
    bindDevRefresh();
    const preferenceStatus=document.getElementById("preferences-save-status");
    document.getElementById("retry-preferences-save").addEventListener("click",retryAccountPreferences);
    document.getElementById("import-guest-favourites")?.addEventListener("click",importGuestFavourites);
    if(managedAuthorization) updateAccountPreferencesStatus();
    let pendingPreferences={};
    function savePreferences(changes) {
      if(managedAuthorization&&!stLuciaMode) {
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
    button?.addEventListener("click",async()=>{
      if(!canManageContributors()||refreshingApp||button.disabled) return;
      if(sendingAccountPreferences||anyRecipeWritePending()||pendingRatings.size||connectingCookbook) {
        toast("Wait for the current save or cookbook connection to finish, then refresh the app.");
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
          if(canManageContributors()&&button.isConnected&&location.hash===startHash) location.replace(url);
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
    if(managedCatalogStatus==="loading") return neonCookbook()&&recipes.length?"Updating shared recipes…":"Loading shared recipes…";
    if(managedCatalogStatus==="private") return "Sign in with Google to open the shared cookbook.";
    if(managedCatalogStatus==="error") return neonCookbook()&&recipes.length?"Could not refresh shared recipes.":"Could not load shared recipes.";
    return "";
  }
  function renderManagedCatalogNotice() {
    const notice=managedCatalogNotice();
    return notice?`<div class="card recipe-save-status"><p role="status">${notice}</p>
      ${managedCatalogStatus==="error"?'<button type="button" class="button button-ghost" id="retry-catalog">Retry</button>':""}
    </div>`:"";
  }
  function renderMissingRecipe() {
    if(stLuciaMode) {
      app.innerHTML=shell(`<main class="main"><section class="card recipe-save-status">
        <p role="status">This recipe is unavailable in the St Lucia collection.</p>
        <a class="button button-ghost" href="${ST_LUCIA_ROOT}" data-nav="${ST_LUCIA_ROOT}">See St Lucia recipes</a>
      </section></main>`);
      bindShell("missing");
      return;
    }
    const notice=renderManagedCatalogNotice()||(neonCookbook()&&connectingCookbook
      ? '<div class="card recipe-save-status"><p role="status">Loading contributor recipes…</p></div>' : "");
    if(!notice) { renderDashboard(); return; }
    app.innerHTML=shell(`<main class="main">${notice}</main>`);
    bindShell("missing");
  }
  function startCooking(id,selections) {
    const previous=pendingCooking();
    if(previous&&(previous.anchor!==id||selections)) {
      if(!confirm("Start a new meal? This will discard the previous meal’s progress and timers.")) return;
      CookSession.discard(planningCollection());
    }
    watchDraft();
    history.pushState({cookOrigin:locationHash(),cookDishes:selections},"",appHash(`#/cook/${encodeURIComponent(id)}`));
    route();
  }
  function renderCook(id) {
    if(!stLuciaMode&&submittedRecipeDrafts.has(id)) {
      history.replaceState({recipeRouteIndex:routeIndex},"",`#/recipe/${encodeURIComponent(id)}`);
      route();
      return;
    }
    const previous=pendingCooking();
    const saved=previous?.anchor===id?previous:null;
    const r=recipeById(id)||(saved&&{id});
    const goHome=()=>{
      history.replaceState({recipeRouteIndex:routeIndex},"",appHash("#/"));
      route();
    };
    if(!r){if(stLuciaMode||managedCatalogNotice()||(neonCookbook()&&connectingCookbook)) renderMissingRecipe(); else goHome(); return;}
    if(previous&&!saved&&!confirm("Replace the previous meal and its timers with this recipe?")) return goHome();
    const leaveCooking=()=>{
      if(history.state?.cookOrigin) history.back();
      else {
        history.replaceState({recipeRouteIndex:routeIndex},"",appHash(`#/recipe/${encodeURIComponent(id)}`));
        route();
      }
    };
    const catalog=()=>recipes.filter(item=>!submittedRecipeDrafts.has(item.id)&&!recipeWritePending(item.id));
    const selections=!saved&&history.state?.cookDishes?.map(({id:dishId,servings})=>({
      recipe:dishId===id?r:recipes.find(item=>item.id===dishId),servings
    }));
    if(selections&&selections.some(item=>!item.recipe)) {
      if(managedCatalogStatus==="loading") return renderMissingRecipe();
      toast("A selected recipe is no longer available. Choose dishes again.");
      return leaveCooking();
    }
    app.replaceChildren();
    CookMode.open(r,leaveCooking,features=>openHelp("cooking",{features}),(container,dishId=id)=>{
      container.dataset.recipeId=dishId;
      renderCookRating(container);
    },{scope:planningCollection(),saved,selections,catalog,favourites:favouriteRecipes,
      onCooked:dishId=>managedAuthorization&&!sessionExpired()&&!RecipeService.isDeviceOnlyRecipe(dishId)
        ? CookbookConnection.recordCookedRecipe(managedAuthorization,dishId) : null});
  }
  function renderCookRating(container) {
    const id=container.dataset.recipeId;
    const recipe=recipeById(id);
    let reason="";
    if(stLuciaMode) reason="Ratings are read-only in St Lucia.";
    else if(connectingCookbook||(!recipe&&managedCatalogStatus==="loading")) reason="Loading rating options…";
    else if(!recipe) reason="This recipe is unavailable for rating.";
    else if(submittedRecipeDrafts.has(id)||recipeWritePending(id)) reason="Finish saving the recipe to rate it.";
    else if(sessionExpired()) reason=sessionExpiredMessage();
    else if(!RecipeService.canRateRecipe(recipe)) {
      if(signedInReader()) reason="Contributor access is required to rate recipes.";
      else if(neonCookbook()&&!canSignOut()) reason="Sign in with a contributor account to rate this recipe.";
      else reason="Rating is currently unavailable for this recipe.";
    }
    container.innerHTML=(recipe?renderRecipeRating(recipe,Boolean(reason)):"")+
      (reason?`<small role="status">${reason}</small>`:"");
    if(!reason) bindRecipeRating(id);
  }
  function refreshCookRating() {
    const container=document.getElementById("cook-rating");
    if(container?.dataset?.recipeId) renderCookRating(container);
  }
  async function persistRecipe(recipe,options) {
    const names=cuisineOptions();
    const cuisine=Inventory.originName(recipe.origin,names)||"Unspecified";
    return await RecipeService.save({...recipe,origin:cuisine},options);
  }
  function rememberSavedRecipe(saved) {
    const replace=item=>item.id===saved.id?saved:item;
    const other=item=>item.id!==saved.id;
    if(!inRecipeCollection(saved)) recipes=recipes.filter(other);
    else if(recipes.some(item=>item.id===saved.id)) recipes=recipes.map(replace);
    else recipes=[saved,...recipes];
    if(ghostRecipes.length) ghostRecipes=saved.ghosted===true?ghostRecipes.map(replace):ghostRecipes.filter(other);
  }
  function refreshDashboardIfVisible() {
    if(renderedHash!==(location.hash||"#/")||!recipeTab(renderedHash)) return;
    renderDashboard();
  }
  function refreshRecipeSaveView(hash) {
    if(renderedHash===hash&&location.hash===hash) {
      const focusedId=document.activeElement?.id;
      route();
      if(focusedId) document.getElementById(focusedId)?.focus({preventScroll:true});
    } else if(locationHash()==="#/ghosted"&&canManageCookbook()) {
      // Supersede any gallery request that started before the write finished.
      route();
    } else if(document.getElementById("cooking-overlay")) refreshCookRating();
    else refreshDashboardIfVisible();
  }
  async function retryRecipeUpload(id) {
    if(signInBusy()||recipeWritePending(id)) return;
    const draft=submittedRecipeDrafts.get(id);
    const recipe=draft?.recipe||recipeById(id);
    if(!recipe||(draft?!draft.uploadFailed:!RecipeService.isDeviceOnlyRecipe(id))) return;
    if(!canRetryRecipeUpload(id,draft)) {
      if(!draft&&(managedAuthorization?.actor.role!=="reader"||sessionExpired())) connectCookbook();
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
    if(connectingCookbook) throw new Error("Wait for the cookbook connection, then save again.");
    if(sessionExpired()) throw new Error(sessionExpiredMessage());
    if(deletingRecipeId!==null) throw new Error("Wait for the current change to finish, then try again.");
    const deviceUpload=retryUpload&&recoveryId===undefined;
    const conflict=retryUpload?null:recipeConflict(recipe,editingId);
    const saveId=conflict?.id || recipe.id || Forms.recipeId(recipe.title);
    const name=recipeNameKey(recipe.title);
    if(pendingRecipeSaves.has(saveId)||[...pendingRecipeSaves.values()].some(save=>save.name===name)) {
      throw new Error("This recipe is already saving. Wait for it to finish, then try again.");
    }
    if(!approveRecipeOverwrite(conflict,recipe.title)) return false;
    const shared=catalogConnected;
    const authorization=managedAuthorization;
    if(pendingRatings.has(saveId)) throw new Error("Wait for this recipe’s rating to finish saving, then try again.");
    const previousDraft=formRecipeDrafts.get(form);
    const recovery=submittedRecipeDrafts.get(saveId);
    const previousAttempt=deviceUpload?deviceUploadErrors.get(saveId):recovery;
    const retryAttemptId=retryUpload?previousAttempt?.attemptId:undefined;
    if(recovery&&recovery!==previousDraft&&recoveryId!==saveId) throw new Error("Open this recipe’s submitted draft from the recipe browser to finish its save first.");
    const startHash=location.hash;
    const onStartingPage=()=>form?.isConnected&&location.hash===startHash;
    const submitted={...recipe,id:saveId};
    delete submitted.experimental;
    delete submitted.ghosted;
    delete submitted.isOwner;
    if(neonCookbook()&&conflict?.contentVersion!==undefined) submitted.contentVersion=conflict.contentVersion;
    const current=recipeById(saveId);
    if(current&&!deviceUpload&&!canModifyRecipe(current)) throw new Error(editPermissionMessage());
    for(const field of ["rating","ratingCount","myRating"]) {
      if(current&&Object.hasOwn(current,field)) submitted[field]=current[field];
      else delete submitted[field];
    }
    const showPreview=onStartingPage()&&isCurrent();
    const detailHash=`#/recipe/${encodeURIComponent(saveId)}`;
    const draft=deviceUpload?null:{recipe:{...submitted,experimental:current?current.experimental===true:true},editingId,error:""};
    const confirmationStatus="Checking whether the recipe saved…";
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
        onConfirming:()=>setSaveStatus(confirmationStatus),
        onWriting:()=>setSaveStatus("Uploading recipe…")
      };
      saved=await (deviceUpload?RecipeService.uploadDeviceOnlyRecipe(saveId,options):persistRecipe(submitted,options));
    } catch(error) {
      const confirmedRecipe=managedAuthorization===authorization&&error?.savedRecipe?.id===saveId?error.savedRecipe:undefined;
      const attemptId=error?.saveId;
      let explanation;
      if(error?.recipeSaved) {
        if(confirmedRecipe) rememberSavedRecipe(confirmedRecipe);
        explanation=cookbookErrorMessage(error);
      } else {
        const accessError=[401,403].includes(cookbookErrorStatus(error));
        const details=attemptId&&!accessError?"Choose Check upload to try again."
          : shared?cookbookErrorMessage(error):localSaveErrorMessage(error);
        const unconfirmed=attemptId||error?.reason==="cookbookRequestTimeout"||error?.reason==="recipeSaveUnconfirmed";
        const summary=unconfirmed ? "Could not confirm the save." : "Could not save the recipe.";
        explanation=`${summary} ${details}`;
      }
      const uploadFailed=shared&&!error?.recipeSaved;
      if(draft) Object.assign(draft,{error:explanation,attemptId,uploadFailed});
      if(deviceUpload&&uploadFailed) deviceUploadErrors.set(saveId,{error:explanation,attemptId});
      const hasInlineError=draft||(deviceUpload&&uploadFailed);
      if(!onStartingPage()&&(location.hash!==detailHash||!hasInlineError)) {
        const recoveryHint=draft?(attemptId?" Open its draft from the recipe browser.":" Open its draft from the recipe browser to retry."):"";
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
      if(!saved) refreshRecipeSaveView(detailHash);
    }
    toast(shared?`${message} to the shared cookbook.`:`${message} on this device.`);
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
  function cookbookErrorStatus(error) {
    return Number(error?.status);
  }
  function cookbookErrorMessage(error) {
    if(error?.reason==="recipeSaveUnconfirmed") return "Open the cookbook in a new tab and check whether the recipe saved before trying again.";
    if(cookbookErrorStatus(error)===401) return sessionExpiredMessage();
    return error?.message||"The cookbook could not complete the request. Try again.";
  }
  function refreshViewAfterConnection() {
    if(!canManageContributors()) {
      document.getElementById("admin-settings")?.remove();
      document.getElementById("st-lucia-recipe-sharing")?.remove();
    }
    if(location.hash===renderedHash&&draftCheck?.()) {
      document.querySelector("#help-dialog[open]")?.close();
      return;
    }
    if(neonCookbook()&&location.hash===renderedHash&&document.getElementById("cooking-overlay")) {
      refreshCookRating();
      return;
    }
    route();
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
      if(cookbookErrorStatus(error)===401) return error;
      accountPreferencesMessage=`Could not load ${stLuciaMode?"favourites":"preferences"} from your cookbook account. Reload the page to try again.`;
    }
  }
  async function connectManagedOnLoad(handoff,{cached=handoff?null:(managedAuthorization||CookbookConnection.load()),forceCatalog=false}={}) {
    if(handoff?.error) {
      toast(handoff.error);
      return loadManagedGuest(null,{forceCatalog});
    }
    if(!handoff&&!cached) return loadManagedGuest(null,{forceCatalog});
    if(cached?.expiresAt<=Date.now()) return expireManagedConnection(cached.token);
    if(cached&&cached!==managedAuthorization) restorePendingFavouriteChanges(cached);
    neonSessionReady=false;
    connectingCookbook=true;
    updateConnectionControls();
    const loadingPublic=managedCatalogStatus==="loading";
    const cachedCatalog=loadingPublic&&cached&&CookbookConnection.cachedPublicCatalog();
    const publicCatalog=loadingPublic&&(cachedCatalog?Promise.resolve(cachedCatalog):
      CookbookConnection.loadPublicCatalog({force:forceCatalog}));
    const browsing=publicCatalog&&loadManagedGuest(publicCatalog);
    let guestFallback=false, writeUnavailable=false, preferencesLoad;
    try {
      managedAuthorization=cached;
      const bootstrap=cached?await CookbookConnection.restoreContributor(cached):
        await CookbookConnection.exchange(handoff,{bootstrap:true});
      if(cached&&managedAuthorization!==cached) return;
      const {authorization}=bootstrap;
      managedAuthorization=authorization;
      if(!cached?.actor.sub) restorePendingFavouriteChanges(authorization);
      startPlanningAccount(authorization);
      neonSessionReady=true;
      updateConnectionControls();
      if(handoff) toast("Signed in to the cookbook.");
      preferencesLoad=loadAccountPreferences(authorization,bootstrap.preferences);
      recipes=await RecipeService.init(authorization,{
        publicCatalog:browsing&&browsing.then(()=>cachedCatalog
          ? CookbookConnection.cachedNeonCatalogAt(bootstrap.overlay?.catalogRevision)||CookbookConnection.loadPublicCatalog({force:true})
          : publicCatalog),
        overlay:bootstrap.overlay
      });
      catalogConnected=true;
      managedCatalogStatus="available";
      try {
        const ownedGhosts=await CookbookConnection.loadMyGhostRecipes(authorization);
        if(managedAuthorization!==authorization) return;
        cacheGhostRecipes(ownedGhosts);
      } catch { /* Recipe access remains available if this optional account list is unavailable. */ }
      const preferencesError=await preferencesLoad;
      if(managedAuthorization?.token!==authorization.token) return;
      if(preferencesError) throw preferencesError;
      managedExpired=false;
      managedWriteUnavailable=false;
      clearTimeout(sessionExpiryTimer);
      sessionExpiryTimer=setTimeout(expireManagedConnection,Math.max(0,authorization.expiresAt-Date.now()));
    } catch(error) {
      if(error.reason==="cookbookSessionChanged") return;
      guestFallback=!managedAuthorization||cookbookErrorStatus(error)===401;
      if(!guestFallback) {
        writeUnavailable=true;
        managedWriteUnavailable=true;
        if(!browsing) resetManagedCatalog();
        toast(`Could not connect to recipe editing. ${error.message}`);
      } else if(!managedAuthorization) toast(error.message);
    } finally {
      await preferencesLoad;
      connectingCookbook=false;
      updateConnectionControls();
    }
    if(browsing) {
      if(guestFallback&&managedAuthorization) {
        if(cachedCatalog) return expireManagedConnection(managedAuthorization.token,{
          publicCatalog:CookbookConnection.loadPublicCatalog({force:forceCatalog})
        });
        if(catalogConnected) return expireManagedConnection(managedAuthorization.token,{publicCatalog});
        expireManagedConnection(managedAuthorization.token,{keepPublished:true});
      }
      await browsing;
      refreshViewAfterConnection();
    } else if(guestFallback) {
      if(managedAuthorization) await expireManagedConnection();
      else await loadManagedGuest();
    } else if(writeUnavailable) await loadManagedGuest();
    else refreshViewAfterConnection();
    if(!guestFallback&&pendingAccountPreferences) retryAccountPreferences();
  }
  async function loadManagedGuest(publicCatalog=null,{forceCatalog=false}={}) {
    managedCatalogStatus="loading";
    if(!publicCatalog&&forceCatalog) publicCatalog=CookbookConnection.loadPublicCatalog({force:true});
    const loading=RecipeService.init(null,{publicCatalog});
    recipes=RecipeService.getCache();
    updateConnectionControls();
    refreshViewAfterConnection();
    try {
      recipes=await loading;
      managedCatalogStatus="available";
    } catch(error) {
      if(error.reason==="cookbookSessionChanged") return;
      managedCatalogStatus=cookbookErrorStatus(error)===401?"private":"error";
    }
    void CookbookConnection.recordVisit();
    updateConnectionControls();
    refreshViewAfterConnection();
  }
  async function reconcileContributorError(error,authorization=managedAuthorization) {
    if(!authorization||managedAuthorization?.token!==authorization.token) return;
    if(cookbookErrorStatus(error)===401) await expireManagedConnection(authorization.token);
    else if(cookbookErrorStatus(error)===403&&["contributorRequired","cookbookAdminRequired","contributorRosterAdminRequired","recipeApprovalAdminRequired"].includes(error.reason)) {
      document.getElementById("admin-settings")?.remove();
      document.getElementById("st-lucia-recipe-sharing")?.remove();
      await connectManagedOnLoad(null);
    }
  }
  function resetManagedCatalog() {
    catalogConnected=false;
    ghostRecipes=[];
    RecipeService.disconnect();
    recipes=RecipeService.getCache();
  }
  function resetManagedConnection({keepPublished=false}={}) {
    clearTimeout(sessionExpiryTimer);
    managedAuthorization=null;
    planningAccount?.close();
    planningAccount=null;
    ShoppingList.setAccount(null);
    // An unsaved plan can stay mounted after the session expires.
    document.getElementById("plan-calendar")?.remove();
    document.getElementById("plan-calendar-dialog")?.close();
    neonSessionReady=false;
    pendingAccountPreferences=null;
    sendingAccountPreferences=null;
    favouriteChangesStored=true;
    accountPreferencesFailed=false;
    accountPreferencesStored=false;
    accountPreferencesMessage="";
    stLuciaAccountFavourites=null;
    Inventory.setAccountPreferences(null);
    managedWriteUnavailable=false;
    if(!keepPublished) resetManagedCatalog();
    applyTheme();
  }
  function expireManagedConnection(token=managedAuthorization?.token,{keepPublished=false,publicCatalog=null}={}) {
    if(stLuciaMode) {
      if(token!==managedAuthorization?.token) return;
      CookbookConnection.clearStLuciaAccount(token);
      managedExpired=true;
      resetManagedConnection({keepPublished:true});
      refreshStLuciaAccountView();
      return;
    }
    CookbookConnection.clear(token);
    managedExpired=true;
    resetManagedConnection({keepPublished});
    if(!keepPublished) {
      const cached=!publicCatalog&&CookbookConnection.cachedPublicCatalog();
      return loadManagedGuest(cached?Promise.resolve(cached):publicCatalog);
    }
  }
  async function connectManaged() {
    if(canSignOut()) {
      if(!canLeaveDraft()) return;
      if(hasVolatileAccountPreferences()&&!confirm("Discard your unsynced preferences and sign out?")) return;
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
    if(managedAuthorization&&!sessionExpired()) { await connectManagedOnLoad(null); return; }
    if(!canLeaveDraft()||(submittedRecipeDrafts.size&&!confirm("Signing in leaves this page and discards unsaved recipe drafts. Continue?"))) return;
    await startGoogleSignIn();
  }
  async function startGoogleSignIn() {
    connectingCookbook=true;
    leavingForGoogle=true;
    updateConnectionControls();
    try { await CookbookConnection.start(); }
    catch(error) { leavingForGoogle=false; connectingCookbook=false; updateConnectionControls(); toast(error.message); }
  }
  async function connectStLuciaAccount() {
    if(stLuciaStatus!=="available"||!canLeaveDraft()) return;
    if(!canSignOut()) {
      await startGoogleSignIn();
      return;
    }
    if(hasVolatileAccountPreferences()&&!confirm("Discard your unsynced favourites and sign out?")) return;
    const token=managedAuthorization.token;
    resetManagedConnection({keepPublished:true});
    refreshStLuciaAccountView();
    try { await CookbookConnection.logout(token,{guest:true}); toast("Signed out. You can still browse St Lucia recipes."); }
    catch { toast("Signed out in this tab. The server session will expire automatically."); }
  }
  function connectCookbook() {
    if(!neonCookbook()||connectingCookbook) return;
    if(pendingRatings.size||sendingAccountPreferences||anyRecipeWritePending()||planningAccount?.pending().some(entry=>entry.sending)) {
      toast("Wait for the current save to finish before changing your cookbook connection.");
      return;
    }
    if(location.protocol!=="http:"&&location.protocol!=="https:") {
      toast("Open the hosted cookbook or the local preview to sign in with Google.");
      return;
    }
    if(volatilePlanning()&&!confirm("Sign out and discard planning changes that could not be backed up?")) return;
    if(stLuciaMode) void connectStLuciaAccount();
    else void connectManaged();
  }
  function toast(message) {
    const region=document.getElementById("toast-region");
    const el=document.createElement("div");el.className="toast";el.textContent=Forms.displayText(message);region.appendChild(el);
    setTimeout(()=>el.remove(),3500);
  }
  return {init,toast};
})();

window.addEventListener("DOMContentLoaded",()=>App.init());
