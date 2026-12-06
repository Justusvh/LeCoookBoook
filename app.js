const App = (() => {
  const app=document.getElementById("app");
  let recipes=[], layout="grid", accessToken=null, filter={search:"",ingredient:"",time:"",rating:"",origin:"",meat:"",pots:""};
  const countries=["India","France","Italy","Japan","Mexico","Spain","Thailand","United States"];

  function originOptions(colors) {
    const options = new Map(countries.map(name => [Inventory.originKey(name), name]));
    Object.keys(colors).forEach(name => options.set(Inventory.originKey(name), name));
    return [...options.values()].sort((a,b) => a.localeCompare(b));
  }

  function init() {
    bindGlobal();
    applyTheme();
    recipes=RecipeService.getCache();
    route();
  }
  function applyTheme() {
    const theme=Inventory.getSettings().theme||"system";
    const dark=theme==="dark"||(theme==="system"&&matchMedia("(prefers-color-scheme:dark)").matches);
    document.documentElement.dataset.theme=dark?"dark":"light";
  }
  function bindGlobal() {
    window.addEventListener("hashchange",route);
    document.addEventListener("keydown",e=>{if(e.key==="Escape")document.querySelector(".selector-modal")?.remove();});
  }
  async function refreshRecipes(showError=true) {
    try { recipes=await RecipeService.list(); } catch(e) { if(showError)toast("Failed to connect to Google Drive. Check permissions."); recipes=RecipeService.getCache(); }
  }
  function shell(content) {
    return `<div class="app-shell"><header class="navbar"><div class="nav-inner"><button class="brand" data-nav="#/"><span class="brand-mark">🍲</span><span class="brand-name">Le CoookBoook</span></button>
      <button class="hamburger" id="menu-toggle" aria-label="Open navigation">☰</button>
      <nav class="nav-links" id="nav-links"><button class="nav-link ${isActive("/")?"active":""}" data-nav="#/">Home</button><button class="nav-link ${isActive("/import")?"active":""}" data-nav="#/import">Import</button><button class="nav-link ${isActive("/pantry")?"active":""}" data-nav="#/pantry">Pantry</button><button class="nav-link ${isActive("/settings")?"active":""}" data-nav="#/settings">Settings</button><button class="button button-ghost auth-button" id="drive-auth">${accessToken?"Drive connected":"Connect Drive"}</button></nav></div></header>${content}</div>`;
  }
  function bindShell() {
    document.querySelectorAll("[data-nav]").forEach(b=>b.addEventListener("click",()=>location.hash=b.dataset.nav));
    document.getElementById("menu-toggle")?.addEventListener("click",()=>document.getElementById("nav-links").classList.toggle("open"));
    document.getElementById("drive-auth")?.addEventListener("click",connectDrive);
  }
  function isActive(path) { const hash=location.hash||"#/"; const current=hash.slice(1).split("/")[1]||""; return path==="/"?current==="":path===`/${current}`; }
  function route() {
    CookMode.close();
    const hash=(location.hash||"#/").slice(1);
    if(hash==="/add")renderEditor();
    else if(hash.startsWith("/recipe/")) {
      const parts=hash.split("/");
      const id=decodeURIComponent(parts[2]);
      if(parts[3]==="edit")renderEditor(recipes.find(r=>r.id===id));
      else renderDetail(id);
    } else if(hash.startsWith("/cook/"))renderCook(decodeURIComponent(hash.split("/")[2]));
    else if(hash==="/import")renderImport();
    else if(hash==="/pantry")renderPantry();
    else if(hash==="/settings")renderSettings();
    else renderDashboard();
  }
  function renderDashboard() {
    const originColors=Inventory.originColors(recipes);
    const originNames=originOptions(originColors);
    const selectedOrigin=Inventory.originKey(filter.origin);
    const filtered=recipes.filter(r=>{
      const q=filter.search.toLowerCase();
      const origin=Inventory.originName(r.origin,originNames);
      if(q&&!`${r.title} ${r.origin} ${origin} ${r.meat_type}`.toLowerCase().includes(q))return false;
      if(filter.ingredient&&!r.ingredients.some(i=>i.name.toLowerCase().includes(filter.ingredient.toLowerCase())))return false;
      if(filter.time&&r.cook_time>Number(filter.time))return false;
      if(filter.rating&&r.rating<Number(filter.rating))return false;
      if(selectedOrigin&&Inventory.originKey(origin)!==selectedOrigin)return false;
      if(filter.meat&&r.meat_type!==filter.meat)return false;
      if(filter.pots&&r.pot_count>Number(filter.pots))return false;
      return true;
    });
    app.innerHTML=shell(`<main class="main"><div class="dashboard-head"><div class="dashboard-title"><p class="eyebrow">Recipe library</p><h1>Your recipes</h1></div><div class="dashboard-actions"><button class="button button-primary" id="add-recipe"><span>＋</span><span>Add Recipe</span></button></div></div>
      <div class="filters"><div class="search"><span class="search-icon">⌕</span><input id="search" class="input" placeholder="Search recipes…" value="${Forms.escapeHtml(filter.search)}"></div>
        ${filterSelect("ingredient","Ingredient",["Chicken","Beef","Pasta","Tomato","Rice","Fish"])}
        ${filterSelect("time","Time",["15","30","45","60"],"minutes")}
        ${filterSelect("rating","Rating",["3","4","5"],"stars")}
        ${filterSelect("origin","Origin",originNames)}
        ${filterSelect("meat","Meat",Forms.meatTypes)}
        ${filterSelect("pots","Pot count",["0","1","2","3"])}
        <div class="layout-toggle"><button id="grid-layout" class="${layout==="grid"?"active":""}" aria-label="Grid view">▦</button><button id="list-layout" class="${layout==="list"?"active":""}" aria-label="List view">☷</button></div>
      </div>
      ${filtered.length?`<div class="recipe-grid ${layout==="list"?"list":""}" id="recipe-grid">${filtered.map(recipe=>card(recipe,Inventory.originName(recipe.origin,originNames),originColors)).join("")}</div>`:`<div class="empty-state"><div class="empty-icon">🥣</div><h2>No recipes found. Add your first recipe to get started.</h2><button class="button button-primary" id="empty-add">Add Recipe</button></div>`}</main>`);
    bindShell();
    document.getElementById("add-recipe")?.addEventListener("click",()=>location.hash="#/add");
    document.getElementById("empty-add")?.addEventListener("click",()=>location.hash="#/add");
    document.getElementById("search").addEventListener("input",e=>{filter.search=e.target.value;renderDashboard();document.getElementById("search")?.focus();});
    document.querySelectorAll("[data-filter]").forEach(s=>s.addEventListener("change",e=>{filter[e.target.dataset.filter]=e.target.value;renderDashboard();}));
    document.getElementById("grid-layout").addEventListener("click",()=>{layout="grid";renderDashboard();});
    document.getElementById("list-layout").addEventListener("click",()=>{layout="list";renderDashboard();});
    document.querySelectorAll(".recipe-card").forEach(c=>c.addEventListener("click",()=>location.hash=`#/recipe/${encodeURIComponent(c.dataset.id)}`));
  }
  function filterSelect(key,label,options,suffix="") {
    return `<select class="input filter-select" data-filter="${key}" aria-label="${label}"><option value="">${label}</option>${options.map(v=>`<option value="${Forms.escapeHtml(v)}" ${filter[key]==String(v)?"selected":""}>${Forms.escapeHtml(v)}${suffix?" "+suffix:""}</option>`).join("")}</select>`;
  }
  function card(r, origin, originColors) {
    const image=(r.image_paths||[]).find(p=>p?.startsWith("data:"));
    const missing=(r.ingredients||[]).filter(i=>!Inventory.isOwned(i.name)).length;
    return `<article class="card recipe-card" data-id="${r.id}"><div class="origin-strip" style="background:${Forms.escapeHtml(originColors[origin]||"#F59E0B")}"></div><div class="card-image">${image?`<img src="${image}" alt="${Forms.escapeHtml(r.title)}">`:`<span class="card-placeholder">${Forms.escapeHtml(r.imageEmoji||"🍽️")}</span>`}</div><div class="card-body"><div class="card-title-row"><h3>${Forms.escapeHtml(r.title)}</h3><span class="rating">★ ${r.rating}</span></div><div class="card-meta"><span>${r.cook_time} min</span><span>${Forms.escapeHtml(r.meat_type)}</span>${missing?`<span style="color:var(--danger)">${missing} missing</span>`:""}</div></div></article>`;
  }
  function detailStep(step, index, ingredients) {
    const names=(step.ingredient_ids||[]).map(id=>Forms.ingredientName(ingredients,id)).join(", ");
    const stage=step.stage ? step.stage[0].toUpperCase()+step.stage.slice(1) : "";
    const heat=step.heat==="none" ? "No heat" : step.heat;
    const meta=[stage,names,heat,step.duration ? `${step.duration} min` : ""].filter(Boolean).join(" · ");
    return `<div class="step-item"><div class="step-number">${index+1}</div><div><strong>${Forms.escapeHtml(step.action)}</strong><p class="step-meta">${Forms.escapeHtml(meta)}</p></div></div>`;
  }
  function renderDetail(id) {
    const r=recipes.find(x=>x.id===id);
    if(!r){renderDashboard();return;}
    const originColors=Inventory.originColors(recipes);
    const origin=Inventory.originName(r.origin,Object.keys(originColors));
    const image=(r.image_paths||[]).find(p=>p?.startsWith("data:"));
    app.innerHTML=shell(`<main class="main"><div class="detail-header"><button class="icon-button" id="back-detail" aria-label="Back">←</button><div class="detail-actions"><button class="button button-ghost" id="edit-detail">Edit</button><button class="icon-button" id="delete-detail" aria-label="Delete" style="color:var(--danger)">⌫</button></div></div>
      <div class="detail-layout"><div><div class="gallery">${image?`<img src="${image}" alt="${Forms.escapeHtml(r.title)}">`:`<span class="display">${Forms.escapeHtml(r.imageEmoji||"🍽️")}</span>`}</div></div><div class="detail-info"><p class="eyebrow">${Forms.escapeHtml(origin)} · ${r.cook_time} minutes</p><h1>${Forms.escapeHtml(r.title)}</h1><div class="tag-row"><span class="tag">★ ${r.rating}</span><span class="tag" style="border-left:5px solid ${Forms.escapeHtml(originColors[origin]||"#F59E0B")}">${Forms.escapeHtml(origin)}</span><span class="tag">${Forms.escapeHtml(r.meat_type)}</span><span class="tag">${r.pot_count} pot(s)</span></div><div class="card ingredients-card"><h2>Ingredients</h2>${r.ingredients.map(i=>`<div class="ingredient-row ${Inventory.isOwned(i.name)?"":"missing"}"><span>${Forms.escapeHtml(i.name)}</span><strong>${Forms.escapeHtml(i.quantity)}</strong></div>`).join("")}</div><div style="height:24px"></div><div class="card steps-card"><h2>Steps</h2>${r.steps.map((step,index)=>detailStep(step,index,r.ingredients)).join("")}</div><button class="button button-primary" id="cook-detail" style="width:100%;margin-top:24px;height:64px">Cook this recipe</button></div></div></main>`);
    bindShell();
    document.getElementById("back-detail").addEventListener("click",()=>location.hash="#/");
    document.getElementById("edit-detail").addEventListener("click",()=>location.hash=`#/recipe/${encodeURIComponent(id)}/edit`);
    document.getElementById("delete-detail").addEventListener("click",async()=>{
      if(!confirm(`Delete "${r.title}"?`))return;
      await RecipeService.remove(id);
      const pantry=Inventory.getPantry();pantry.cooked_history=pantry.cooked_history.filter(x=>x!==id);Inventory.savePantry(pantry);
      await refreshRecipes(false);toast("Recipe deleted");location.hash="#/";
    });
    document.getElementById("cook-detail").addEventListener("click",()=>{
      history.pushState({fromRecipeDetail:id},"",`#/cook/${encodeURIComponent(id)}`);
      route();
    });
  }
  function renderEditor(recipe=null) {
    const originNames=originOptions(Inventory.originColors(recipes));
    app.innerHTML=shell(Forms.renderEditor(recipe,originNames));
    bindShell();Forms.bindEditor(recipe);
  }
  function renderImport() {
    app.innerHTML=shell(RecipeImport.render());
    bindShell();
    RecipeImport.bind(async recipe => {
      const saved=await persistRecipe(recipe);
      recipes=[saved,...recipes.filter(item=>item.id!==saved.id)];
      toast("Recipe imported");
      if(location.hash==="#/import") location.hash=`#/recipe/${encodeURIComponent(saved.id)}`;
      else if(location.hash==="#/" || !location.hash) renderDashboard();
    }, toast);
  }
  function renderPantry() {
    app.innerHTML=shell(`<main class="main"><div class="pantry-head"><div><p class="eyebrow">Inventory</p><h1>My Ingredients</h1></div><button class="button button-primary" id="save-pantry">Save Pantry</button></div><div class="card inventory-card"><div class="category-tabs" id="pantry-tabs">${["Meat","Fish","Dairy","Veg","Starch"].map((x,i)=>`<button class="category-tab ${i===0?"active":""}" data-category="${x.toLowerCase()}">${x}</button>`).join("")}</div><div id="inventory-list"></div></main>`);
    bindShell();
    const pantry=Inventory.getPantry();
    function renderCategory(category) {
      document.getElementById("inventory-list").innerHTML=Inventory.ingredients.filter(i=>i.category===category).map(i=>`<label class="inventory-row"><input type="checkbox" data-id="${i.id}" ${pantry.owned_ingredients.includes(i.id)?"checked":""}><span>${Forms.escapeHtml(i.name)}</span><small>${i.group}</small></label>`).join("");
      document.querySelectorAll(".inventory-row input").forEach(input=>input.addEventListener("change",()=>{
        if(input.checked){if(!pantry.owned_ingredients.includes(input.dataset.id))pantry.owned_ingredients.push(input.dataset.id);}
        else{pantry.owned_ingredients=pantry.owned_ingredients.filter(id=>id!==input.dataset.id);}
      }));
    }
    renderCategory("meat");
    document.querySelectorAll("#pantry-tabs .category-tab").forEach(t=>t.addEventListener("click",()=>{
      document.querySelectorAll("#pantry-tabs .category-tab").forEach(x=>x.classList.remove("active"));t.classList.add("active");renderCategory(t.dataset.category);
    }));
    document.getElementById("save-pantry").addEventListener("click",()=>{
      const activeCategory=document.querySelector("#pantry-tabs .category-tab.active").dataset.category;
      const categoryIds=Inventory.ingredients.filter(i=>i.category===activeCategory).map(i=>i.id);
      pantry.owned_ingredients=pantry.owned_ingredients.filter(id=>!categoryIds.includes(id));
      pantry.owned_ingredients.push(...[...document.querySelectorAll(".inventory-row input:checked")].map(i=>i.dataset.id));
      pantry.owned_ingredients=[...new Set(pantry.owned_ingredients)];
      Inventory.savePantry(pantry);toast("Pantry saved");
    });
  }
  function renderSettings() {
    const settings=Inventory.getSettings();
    const originColors=Inventory.originColors(recipes);
    const configuredFolder=window.LECOOOKBOOOK_CONFIG?.googleDriveFolderId||"";
    const configuredClient=window.LECOOOKBOOOK_CONFIG?.googleOAuthClientId||"";
    app.innerHTML=shell(`<main class="main"><div class="settings-head"><div><p class="eyebrow">Preferences</p><h1>Settings</h1></div><button class="button button-primary" id="save-settings">Save Settings</button></div><div class="settings-grid"><div class="card settings-card"><h2>Origin colors</h2><div id="origin-colors">${Object.entries(originColors).map(([name,color])=>`<div class="origin-row"><input class="input origin-name" value="${Forms.escapeHtml(name)}" aria-label="Origin name"><input type="color" class="origin-color" value="${Forms.escapeHtml(color)}" aria-label="${Forms.escapeHtml(name)} color"></div>`).join("")}</div><button class="button button-ghost" id="add-origin">＋ Add origin</button></div><div class="card settings-card"><h2>Appearance</h2><div class="field"><label for="theme">Color mode</label><select id="theme" class="input"><option value="system" ${settings.theme==="system"?"selected":""}>System</option><option value="light" ${settings.theme==="light"?"selected":""}>Light</option><option value="dark" ${settings.theme==="dark"?"selected":""}>Dark</option></select></div><h2>Google Drive</h2><p class="small">${configuredFolder?"Folder configured: "+Forms.escapeHtml(configuredFolder):"No Google Drive folder configured."}</p><p class="small">${configuredClient?(accessToken?"Connected and ready to sync.":"OAuth client configured."):"OAuth Web Client ID is not configured in config.js."}</p></div></div></main>`);
    bindShell();
    document.getElementById("add-origin").addEventListener("click",()=>document.getElementById("origin-colors").insertAdjacentHTML("beforeend",`<div class="origin-row"><input class="input origin-name" value="" placeholder="Country"><input type="color" class="origin-color" value="#F59E0B"></div>`));
    document.getElementById("save-settings").addEventListener("click",()=>{
      settings.theme=document.getElementById("theme").value;
      const editedOrigins=new Map();
      const names=originOptions(originColors);
      document.querySelectorAll(".origin-row").forEach(row=>{
        const name=Inventory.originName(row.querySelector(".origin-name").value,names);
        const key=Inventory.originKey(name);
        if(key&&!editedOrigins.has(key)) editedOrigins.set(key,[name,row.querySelector(".origin-color").value]);
      });
      settings.originColors=Object.fromEntries(editedOrigins.values());
      Inventory.saveSettings(settings);applyTheme();renderSettings();toast("Settings saved");
    });
  }
  function renderCook(id) {
    const r=recipes.find(x=>x.id===id);
    if(!r){location.replace("#/");return;}
    const leaveCooking=()=>{
      if(history.state?.fromRecipeDetail===id) history.back();
      else location.replace("#/");
    };
    if(!r.steps?.length){app.innerHTML=shell(`<main class="main"><div class="empty-state"><h2>This recipe has no cooking steps.</h2><button class="button button-primary" id="back-cook">Back</button></div></main>`);bindShell();document.getElementById("back-cook").addEventListener("click",leaveCooking);return;}
    app.replaceChildren();
    CookMode.open(r,leaveCooking);
  }
  async function persistRecipe(recipe) {
    const names=originOptions(Inventory.originColors(recipes));
    const origin=Inventory.originName(recipe.origin,names)||"Unspecified";
    const saved=await RecipeService.save({...recipe,origin});
    try { Inventory.registerOrigin(origin); }
    catch(error) { console.warn("Could not save the color for this origin.",error); }
    return saved;
  }
  async function saveRecipe(recipe) {
    try { await persistRecipe(recipe);await refreshRecipes(false);toast("Recipe saved");location.hash=`#/recipe/${encodeURIComponent(recipe.id)}`; } catch(e){toast("Failed to save recipe.");}
  }
  async function connectDrive() {
    const clientId=window.LECOOOKBOOOK_CONFIG?.googleOAuthClientId;
    if(!clientId){
      toast("Configure googleOAuthClientId in config.js.");
      location.hash="#/settings";
      return;
    }
    if(!window.google?.accounts?.oauth2){toast("Google Identity Services is still loading.");return;}
    const tokenClient=google.accounts.oauth2.initTokenClient({client_id:clientId,scope:"https://www.googleapis.com/auth/drive.file",callback:async response=>{
      if(response.error){toast("Google authentication failed.");return;}
      accessToken=response.access_token;
      await RecipeService.initDrive(accessToken);
      try{await refreshRecipes(true);route();toast("Connected to Google Drive");}catch(e){toast("Failed to connect to Google Drive. Check permissions.");}
    }});
    tokenClient.requestAccessToken({prompt:"consent"});
  }
  function toast(message) {
    const region=document.getElementById("toast-region");
    const el=document.createElement("div");el.className="toast";el.textContent=message;region.appendChild(el);
    setTimeout(()=>el.remove(),3500);
  }
  return {init,saveRecipe,toast};
})();

window.addEventListener("DOMContentLoaded",()=>App.init());
