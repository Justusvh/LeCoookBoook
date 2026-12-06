const App = (() => {
  const app=document.getElementById("app");
  let recipes=[], layout="grid", driveConnected=false, connectingDrive=false, filter={search:"",ingredient:"",time:"",rating:"",origin:"",meat:"",pots:""};
  let draftCheck=null, renderedHash=null, routeIndex=0, cookActionObserver=null;
  const pendingRatings=new Set();
  const DRIVE_OAUTH_STATE_KEY="lecoookboook.drive-oauth-state.v1";
  const DRIVE_OAUTH_RETURN_KEY="lecoookboook.drive-oauth-return.v1";
  const discardMessage="You have unsaved recipe changes. Leave without saving?";
  const countries=["India","France","Italy","Japan","Mexico","Spain","Thailand","United States"];
  let filtersExpanded=false;

  function originOptions(colors) {
    const options = new Map(countries.map(name => [Inventory.originKey(name), name]));
    Object.keys(colors).forEach(name => options.set(Inventory.originKey(name), name));
    return [...options.values()].sort((a,b) => a.localeCompare(b));
  }

  async function init() {
    bindGlobal();
    applyTheme();
    recipes=RecipeService.getCache();
    const redirected=consumeDriveRedirect();
    route();
    if(redirected?.error) toast(redirected.error);
    else if(redirected?.access_token) await completeDriveConnection(redirected);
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
  function warnBeforeUnload(event) {
    if (!draftCheck?.()) return;
    event.preventDefault();
    event.returnValue="";
  }
  function syncDraftWarning() {
    if (draftCheck?.()) window.addEventListener("beforeunload",warnBeforeUnload);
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
  async function refreshRecipes(showError=true) {
    try { recipes=await RecipeService.list(); } catch(e) { if(showError)toast("Failed to connect to Google Drive. Check permissions."); recipes=RecipeService.getCache(); }
  }
  function driveButtonLabel() {
    if(connectingDrive) return "Connecting Drive…";
    return driveConnected ? "Drive connected" : "Connect Drive";
  }
  function updateDriveButton() {
    const button=document.getElementById("drive-auth");
    if(!button) return;
    button.textContent=driveButtonLabel();
    button.disabled=connectingDrive;
  }
  function shell(content) {
    return `<div class="app-shell"><header class="navbar"><div class="nav-inner"><button class="brand" data-nav="#/"><span class="brand-mark">🍲</span><span class="brand-name">Le CoookBoook</span></button>
      <button class="hamburger" id="menu-toggle" aria-label="Open navigation">☰</button>
      <nav class="nav-links" id="nav-links"><button class="nav-link ${isActive("/")?"active":""}" data-nav="#/">Home</button><button class="nav-link ${isActive("/pantry")?"active":""}" data-nav="#/pantry">Pantry</button><button class="nav-link ${isActive("/settings")?"active":""}" data-nav="#/settings">Settings</button><button class="button button-ghost auth-button" id="drive-auth" ${connectingDrive?"disabled":""}>${driveButtonLabel()}</button></nav></div></header>${content}</div>`;
  }
  function bindShell() {
    document.querySelectorAll("[data-nav]").forEach(b=>b.addEventListener("click",()=>navigate(b.dataset.nav)));
    document.getElementById("menu-toggle")?.addEventListener("click",()=>document.getElementById("nav-links").classList.toggle("open"));
    document.getElementById("drive-auth")?.addEventListener("click",connectDrive);
  }
  function isActive(path) { const hash=location.hash||"#/"; const current=hash.slice(1).split("/")[1]||""; return path==="/"?current==="":path===`/${current}`; }
  function canModifyRecipe(recipe) {
    return Boolean(recipe && RecipeService.isRecipeAuthor(recipe));
  }
  function recipeNameKey(name) {
    return String(name||"").trim().toLowerCase();
  }
  function recipeConflict(recipe) {
    const id=recipe.id||Forms.recipeId(recipe.title);
    const name=recipeNameKey(recipe.title);
    const others=recipes.filter(item=>item.id!==recipe.id);
    return others.find(item=>recipeNameKey(item.title)===name) || others.find(item=>item.id===id) || null;
  }
  function approveRecipeOverwrite(conflict, draftTitle) {
    if(!conflict) return true;
    if(!canModifyRecipe(conflict)) {
      alert(`A recipe named “${conflict.title}” already exists and belongs to another author. You can’t overwrite it.`);
      return false;
    }
    return confirm(`A recipe named “${conflict.title}” already exists.\n\nSaving “${draftTitle}” will overwrite it. Continue?`);
  }
  function route() {
    const nextHash=location.hash==="#/import" ? "#/add/import" : location.hash||"#/";
    const nextIndex=history.state?.recipeRouteIndex;
    if (nextHash===renderedHash && draftCheck) return;
    if (nextHash!==renderedHash && !canLeaveDraft()) {
      if (Number.isInteger(nextIndex) && nextIndex!==routeIndex) history.go(routeIndex-nextIndex);
      else history.replaceState({recipeRouteIndex:routeIndex},"",renderedHash);
      return;
    }

    watchDraft();
    document.querySelector(".selector-modal")?.remove();
    cookActionObserver?.disconnect();
    cookActionObserver=null;
    CookMode.close();
    if (Number.isInteger(nextIndex)) routeIndex=nextIndex;
    else if (renderedHash!==null) routeIndex++;
    renderedHash=nextHash;
    history.replaceState({...history.state,recipeRouteIndex:routeIndex},"",location.hash==="#/import" ? nextHash : location.href);

    const hash=nextHash.slice(1);
    if(hash==="/add" || hash==="/add/import")renderAddRecipe(hash.endsWith("/import") ? "import" : "manual");
    else if(hash.startsWith("/recipe/")) {
      const parts=hash.split("/");
      const id=decodeURIComponent(parts[2]);
      if(parts[3]==="edit" && recipes.some(recipe=>recipe.id===id)) {
        const recipe=recipes.find(r=>r.id===id);
        if(canModifyRecipe(recipe)) renderEditor(recipe);
        else {
          toast("Only the author of a recipe can modify or delete it.");
          renderDetail(id);
        }
      }
      else renderDetail(id);
    } else if(hash.startsWith("/cook/"))renderCook(decodeURIComponent(hash.split("/")[2]));
    else if(hash==="/pantry")renderPantry();
    else if(hash==="/settings")renderSettings();
    else renderDashboard();
  }
  function renderDashboard() {
    const originColors=Inventory.originColors(recipes);
    const originNames=originOptions(originColors);
    const pantry=Inventory.getPantry();
    const selectedOrigin=Inventory.originKey(filter.origin);
    const activeFilters=Object.entries(filter).filter(([key,value])=>key!=="search"&&value).length;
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
    app.innerHTML=shell(`<main class="main dashboard-page">
      <header class="dashboard-head">
        <h1>Your recipes</h1>
        <button class="button button-primary" id="add-recipe"><span aria-hidden="true">＋</span> Add Recipe</button>
      </header>
      <div class="recipe-search">
        <div class="search-toolbar">
          <div class="search"><span class="search-icon" aria-hidden="true">⌕</span><input id="search" class="input" aria-label="Search recipes" placeholder="Search recipes…" value="${Forms.escapeHtml(filter.search)}"></div>
          <button type="button" class="button button-ghost filter-toggle" id="toggle-filters" aria-controls="recipe-filters" aria-expanded="${filtersExpanded}">Filters${activeFilters ? ` (${activeFilters})` : ""}</button>
          <div class="layout-toggle"><button id="grid-layout" class="${layout==="grid"?"active":""}" aria-label="Grid view">▦</button><button id="list-layout" class="${layout==="list"?"active":""}" aria-label="List view">☷</button></div>
        </div>
        <div class="filter-options" id="recipe-filters" role="group" aria-label="Recipe filters" ${filtersExpanded?"":"hidden"}>
          ${filterSelect("ingredient","Ingredient",["Chicken","Beef","Pasta","Tomato","Rice","Fish"])}
          ${filterSelect("time","Time",["15","30","45","60"],"minutes")}
          ${filterSelect("rating","Rating",["3","4","5"],"stars")}
          ${filterSelect("origin","Origin",originNames)}
          ${filterSelect("meat","Meat",Forms.meatTypes)}
          ${filterSelect("pots","Pot count",["0","1","2","3"])}
        </div>
      </div>
      ${filtered.length?`<div class="recipe-grid ${layout==="list"?"list":""}" id="recipe-grid">${filtered.map(recipe=>card(recipe,Inventory.originName(recipe.origin,originNames),originColors,pantry)).join("")}</div>`:`<div class="empty-state"><div class="empty-icon">🥣</div><h2>No recipes found. Add your first recipe to get started.</h2><button class="button button-primary" id="empty-add">Add Recipe</button></div>`}</main>`);
    bindShell();
    document.getElementById("add-recipe")?.addEventListener("click",()=>location.hash="#/add");
    document.getElementById("empty-add")?.addEventListener("click",()=>location.hash="#/add");
    document.getElementById("search").addEventListener("input",e=>{filter.search=e.target.value;renderDashboard();document.getElementById("search")?.focus();});
    const filterToggle=document.getElementById("toggle-filters");
    filterToggle.addEventListener("click",()=>{
      filtersExpanded=!filtersExpanded;
      filterToggle.setAttribute("aria-expanded",String(filtersExpanded));
      document.getElementById("recipe-filters").hidden=!filtersExpanded;
    });
    document.querySelectorAll("[data-filter]").forEach(select=>select.addEventListener("change",()=>{
      const key=select.dataset.filter;
      filter[key]=select.value;
      renderDashboard();
      document.querySelector(`[data-filter="${key}"]`).focus();
    }));
    document.getElementById("grid-layout").addEventListener("click",()=>{layout="grid";renderDashboard();});
    document.getElementById("list-layout").addEventListener("click",()=>{layout="list";renderDashboard();});
    document.querySelectorAll(".recipe-card").forEach(c=>c.addEventListener("click",()=>location.hash=`#/recipe/${encodeURIComponent(c.dataset.id)}`));
  }
  function filterSelect(key,label,options,suffix="") {
    return `<select class="input filter-select" data-filter="${key}" aria-label="${label}"><option value="">${label}</option>${options.map(v=>`<option value="${Forms.escapeHtml(v)}" ${filter[key]==String(v)?"selected":""}>${Forms.escapeHtml(v)}${suffix?" "+suffix:""}</option>`).join("")}</select>`;
  }
  function recipeArtwork(recipe,fallbackClass) {
    const source=RecipePhotos.cover(recipe);
    if(source) return `<img src="${Forms.escapeHtml(source)}" alt="${Forms.escapeHtml(recipe.title)}" referrerpolicy="no-referrer">`;
    return `<span class="${fallbackClass}">${Forms.escapeHtml(recipe.imageEmoji||"🍽️")}</span>`;
  }
  function card(r, origin, originColors, pantry) {
    const missing=(r.ingredients||[]).filter(ingredient=>Inventory.pantryStatus(ingredient,pantry).status==="missing").length;
    return `<article class="card recipe-card" data-id="${Forms.escapeHtml(r.id)}"><div class="origin-strip" style="background:${Forms.escapeHtml(originColors[origin]||"#F59E0B")}"></div><div class="card-image">${recipeArtwork(r,"card-placeholder")}</div><div class="card-body"><div class="card-title-row"><h3>${Forms.escapeHtml(r.title)}</h3><span class="rating">★ ${r.rating}</span></div><div class="card-meta"><span>${r.cook_time} min</span><span>${Forms.escapeHtml(r.meat_type)}</span>${missing?`<span style="color:var(--danger)">${missing} missing</span>`:""}</div></div></article>`;
  }
  function detailStep(step, index, ingredients) {
    const names=(step.ingredient_ids||[]).map(id=>Forms.ingredientName(ingredients,id)).join(", ");
    const stage=step.stage ? step.stage[0].toUpperCase()+step.stage.slice(1) : "";
    const heat=step.heat==="none" ? "No heat" : step.heat;
    const meta=[stage,names,heat,step.duration ? `${step.duration} min` : ""].filter(Boolean).join(" · ");
    return `<div class="step-item"><div class="step-number">${index+1}</div><div><strong>${Forms.escapeHtml(step.action)}</strong><p class="step-meta">${Forms.escapeHtml(meta)}</p></div></div>`;
  }
  function detailIngredient(ingredient,index,system,scale,{status,item}) {
    const name=Forms.escapeHtml(ingredient.name);
    const prep=ingredient.prep ? `<small class="ingredient-prep">${Forms.escapeHtml(ingredient.prep)}</small>` : "";
    const stockLabel=item?"Out of stock":"Missing from pantry";
    const marker=status==="missing" ? `<span class="ingredient-stock-marker" role="img" aria-label="${stockLabel}" title="${stockLabel}"></span>` : "";
    const onHand=item?.quantity>0 ? `<small class="ingredient-on-hand">Have ${Forms.escapeHtml(RecipeUnits.pantryQuantityLabel(item.quantity,item.unit))}</small>` : "";
    return `<div class="ingredient-row">
      <div class="ingredient-description"><span>${name}</span>${marker}${prep}</div>
      <div class="ingredient-details">
        <div class="ingredient-quantities">
          <strong class="ingredient-amount">${Forms.escapeHtml(RecipeUnits.formatQuantity(ingredient.quantity,system,scale))}</strong>
          ${onHand}
        </div>
        <button type="button" class="icon-button ingredient-stock-add" data-ingredient-stock-add="${index}"
          aria-label="Add ${name} to pantry" title="Add to pantry" aria-expanded="false"><span aria-hidden="true">+</span></button>
      </div>
    </div>`;
  }
  function detailStockForm(ingredient,index,scale) {
    const {item}=Inventory.pantryStatus(ingredient);
    const {quantity,unit}=Inventory.recipeStockDefaults(ingredient,item,scale);
    const dimension=item?.quantity>0 ? RecipeUnits.convertibleAmount(1,item.unit)?.dimension : null;
    const units=PantryView.unitOptions(unit, option=>!dimension || RecipeUnits.convertibleAmount(1,option)?.dimension===dimension);
    return `<form class="ingredient-stock-form" id="recipe-stock-form-${index}" data-ingredient-stock-form="${index}"
      aria-label="Add ${Forms.escapeHtml(ingredient.name)} to pantry">
      <label>Amount to add
        <input class="input" name="amount" type="number" min="0" step="any" inputmode="decimal" value="${quantity??""}"
          aria-describedby="recipe-stock-hint-${index}">
      </label>
      <label>Unit<select class="input" name="unit">${units}</select></label>
      <p class="ingredient-stock-hint" id="recipe-stock-hint-${index}">Leave blank to mark on hand.</p>
      <div class="ingredient-stock-form-actions">
        <button type="button" class="button button-ghost" data-ingredient-stock-cancel>Cancel</button>
        <button type="submit" class="button button-primary">Add to pantry</button>
      </div>
      <p class="ingredient-stock-error" role="alert" hidden></p>
    </form>`;
  }
  function ingredientRows(recipe,system,scale) {
    const pantry=Inventory.getPantry();
    const rows=recipe.ingredients.map(ingredient=>({ingredient,stock:Inventory.pantryStatus(ingredient,pantry,scale)}));
    const missing=rows.filter(row=>row.stock.status==="missing").length;
    const short=rows.filter(row=>row.stock.status==="short").length;
    const summary=[missing?`${missing} missing from pantry`:"",short?`${short} short on amount`:""].filter(Boolean).join(" · ");
    return {summary,html:rows.map(({ingredient,stock},index)=>detailIngredient(ingredient,index,system,scale,stock)).join("")};
  }
  function unitSwapLabel(alternate,system) {
    if(system!=="original") return "Show original units";
    return alternate==="us" ? "Show US units" : "Show metric units";
  }
  function renderIngredientCard(recipe) {
    const settings=Inventory.getSettings();
    const alternate=RecipeUnits.alternateSystem(recipe);
    const system=RecipeUnits.recipeSystem(recipe);
    const servings=RecipeUnits.recipeServings(recipe,settings);
    const scale=RecipeUnits.servingScale(recipe,settings);
    const note=recipeQuantityNote(servings,scale,system);
    const rows=ingredientRows(recipe,system,scale);
    return `<div class="card ingredients-card">
      <div class="ingredients-heading">
        <div class="ingredients-title-row">
          <h2>Ingredients</h2>
          <span class="ingredients-pantry-status" id="recipe-pantry-status" ${rows.summary?"":"hidden"}>${rows.summary}</span>
        </div>
        <div class="recipe-quantity-controls">
          ${servings?`<label class="recipe-units-control">Servings
            <input id="recipe-target-servings" class="input recipe-servings-input" type="number" min="1" step="1" value="${servings}" aria-describedby="recipe-units-note">
          </label>
          <button type="button" class="button button-ghost recipe-servings-reset" id="reset-recipe-servings" ${RecipeUnits.servingOverride(recipe.id,settings)?"":"hidden"}>Reset servings</button>`:""}
          ${alternate?`<button type="button" class="button button-ghost recipe-unit-swap" id="recipe-unit-swap" aria-describedby="recipe-units-note">${unitSwapLabel(alternate,system)}</button>`:""}
        </div>
      </div>
      <p class="small recipe-units-note" id="recipe-units-note" ${note?"":"hidden"}>${note}</p>
      <div id="recipe-ingredient-list">${rows.html}</div>
    </div>`;
  }
  function recipeQuantityNote(servings,scale,system) {
    const notes=[];
    if(!servings) notes.push("Set the recipe’s serving count in Edit to scale quantities.");
    if(scale!==1) notes.push("Recognized amounts are scaled. Other amounts and directions stay as written.");
    if(system!=="original") notes.push("Converted amounts are approximate.");
    return notes.join(" ");
  }
  function bindRecipeUnits(recipe) {
    const swap=document.getElementById("recipe-unit-swap");
    const alternate=RecipeUnits.alternateSystem(recipe);
    const servingInput=document.getElementById("recipe-target-servings");
    const resetServings=document.getElementById("reset-recipe-servings");
    const note=document.getElementById("recipe-units-note");
    const pantryStatus=document.getElementById("recipe-pantry-status");
    const ingredientList=document.getElementById("recipe-ingredient-list");
    function updateAmounts() {
      const settings=Inventory.getSettings();
      const system=RecipeUnits.recipeSystem(recipe);
      const scale=RecipeUnits.servingScale(recipe,settings);
      const servings=RecipeUnits.recipeServings(recipe,settings);
      note.textContent=recipeQuantityNote(servings,scale,system);
      note.hidden=!note.textContent;
      if(swap) swap.textContent=unitSwapLabel(alternate,system);
      if(servingInput) {
        servingInput.value=servings;
        resetServings.hidden=!RecipeUnits.servingOverride(recipe.id,settings);
      }
      const rows=ingredientRows(recipe,system,scale);
      pantryStatus.textContent=rows.summary;
      pantryStatus.hidden=!rows.summary;
      ingredientList.innerHTML=rows.html;
    }
    swap?.addEventListener("click",()=>{
      RecipeUnits.swapSystem(recipe);
      updateAmounts();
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
    bindRecipeStock(recipe,ingredientList,updateAmounts);
  }
  function bindRecipeStock(recipe,list,refresh) {
    function closeForm(restoreFocus=false) {
      const current=list.querySelector('[data-ingredient-stock-add][aria-expanded="true"]');
      if(!current) return;
      current.closest(".ingredient-row").querySelector(".ingredient-stock-form").remove();
      current.setAttribute("aria-expanded","false");
      current.removeAttribute("aria-controls");
      if(restoreFocus) current.focus();
    }
    list.addEventListener("click",event=>{
      const add=event.target.closest("[data-ingredient-stock-add]");
      if(event.target.closest("[data-ingredient-stock-cancel]") || add?.getAttribute("aria-expanded")==="true") {
        closeForm(true);
        return;
      }
      if(!add) return;
      closeForm();
      const index=Number(add.dataset.ingredientStockAdd);
      const row=add.closest(".ingredient-row");
      row.insertAdjacentHTML("beforeend",detailStockForm(recipe.ingredients[index],index,RecipeUnits.servingScale(recipe)));
      const form=row.querySelector(".ingredient-stock-form");
      add.setAttribute("aria-expanded","true");
      add.setAttribute("aria-controls",form.id);
      form.elements.amount.focus();
      form.elements.amount.select();
    });
    list.addEventListener("keydown",event=>{
      if(event.key==="Escape" && event.target.closest('.ingredient-stock-form,[data-ingredient-stock-add][aria-expanded="true"]')) {
        event.preventDefault();
        closeForm(true);
      }
    });
    list.addEventListener("submit",event=>{
      const form=event.target;
      if(!form.matches(".ingredient-stock-form")) return;
      event.preventDefault();
      const index=Number(form.dataset.ingredientStockForm);
      const {amount,unit}=form.elements;
      let item;
      try { item=Inventory.addRecipeStock(recipe.ingredients[index],amount.value,unit.value); }
      catch(error) {
        const status=form.querySelector(".ingredient-stock-error");
        status.hidden=false;
        status.textContent=["QuotaExceededError","SecurityError"].includes(error.name)
          ? "Could not save your pantry in this browser." : error.message;
        return;
      }
      refresh();
      list.querySelector(`[data-ingredient-stock-add="${index}"]`).focus({preventScroll:true});
      toast(item.quantity>0
        ? `${RecipeUnits.pantryQuantityLabel(item.quantity,item.unit)} of ${item.name} in your pantry.`
        : `${item.name} is on hand.`);
    });
  }
  function recipeRatingValue(recipe) {
    const rating=Number(recipe.rating);
    return Number.isInteger(rating)&&rating>=1&&rating<=5 ? String(rating) : "";
  }
  function renderRecipeRating(recipe) {
    const current=recipeRatingValue(recipe);
    const canModify=canModifyRecipe(recipe);
    const choices=[1,2,3,4,5].map(rating=>
      `<option value="${rating}" ${String(rating)===current?"selected":""}>${rating} / 5</option>`
    ).join("");
    return `<label class="recipe-rating-control">
      <span aria-hidden="true">★</span>
      <select id="recipe-rating" aria-label="Recipe rating" title="${canModify?"Change recipe rating":"Only the author can modify this recipe"}" data-recipe-id="${Forms.escapeHtml(recipe.id)}" ${pendingRatings.has(recipe.id)||!canModify?"disabled":""}>
        <option value="" disabled ${current?"":"selected"}>Rate recipe</option>
        ${choices}
      </select>
    </label>`;
  }
  function setRatingControls(recipe, busy) {
    const select=document.getElementById("recipe-rating");
    if(select?.dataset.recipeId!==recipe.id) return;
    select.value=recipeRatingValue(recipe);
    select.disabled=busy||!canModifyRecipe(recipe);
    const edit=document.getElementById("edit-detail");
    if(edit) edit.disabled=busy;
  }
  function bindRecipeRating(id) {
    const select=document.getElementById("recipe-rating");
    select.addEventListener("change",async()=>{
      const recipe=recipes.find(item=>item.id===id);
      if(!recipe) return;
      if(!canModifyRecipe(recipe)) {
        toast("Only the author of a recipe can modify it.");
        setRatingControls(recipe,false);
        return;
      }
      const rating=Number(select.value);
      select.value=recipeRatingValue(recipe);
      if(pendingRatings.has(id)||rating<1||rating>5||!Number.isInteger(rating)||String(rating)===select.value) return;
      if(connectingDrive) { toast("Wait for Google Drive to finish connecting, then try again."); return; }
      const restoreFocus=document.activeElement===select;
      pendingRatings.add(id);
      setRatingControls(recipe,true);
      let updated=recipe;
      try {
        updated=await RecipeService.save({...recipe,rating});
        recipes=recipes.map(item=>item.id===id ? updated : item);
        toast(driveConnected?"Rating saved to Google Drive.":"Rating saved on this device.");
        if(!location.hash||location.hash==="#/") {
          const searchFocused=document.activeElement?.id==="search";
          renderDashboard();
          if(searchFocused) document.getElementById("search").focus();
        }
      } catch(error) {
        toast(driveConnected ? `Could not save your rating. ${driveErrorMessage(error)}` : "Could not save your rating. Try again.");
      } finally {
        pendingRatings.delete(id);
        setRatingControls(updated,false);
        if(restoreFocus&&select.isConnected&&document.activeElement===document.body) select.focus();
      }
    });
  }
  function renderDetail(id) {
    const r=recipes.find(x=>x.id===id);
    if(!r){renderDashboard();return;}
    const canModify=canModifyRecipe(r);
    const originColors=Inventory.originColors(recipes);
    const origin=Inventory.originName(r.origin,Object.keys(originColors));
    const photo=RecipePhotos.cover(r);
    const hasSteps=r.steps?.length>0;
    app.innerHTML=shell(`<main class="main recipe-detail-page">
      <div class="detail-header">
        <button class="button button-ghost recipe-back" id="back-detail" aria-label="Back to recipes">
          <span aria-hidden="true">←</span><span class="recipe-back-label">Recipes</span>
        </button>
        <div class="detail-actions">
          <button class="button button-ghost" id="edit-detail" ${pendingRatings.has(id)||!canModify?"hidden":""}>Edit</button>
        </div>
      </div>
      <header class="card recipe-overview ${photo?"with-photo":""}">
        <div class="recipe-summary">
          ${photo?"":`<span class="recipe-mark" aria-hidden="true">${Forms.escapeHtml(r.imageEmoji||"🍽️")}</span>`}
          <div class="recipe-summary-text">
            <h1>${Forms.escapeHtml(r.title)}</h1>
            <div class="recipe-facts">
              <span class="tag">${Forms.escapeHtml(r.cook_time)} min</span>
              <span class="tag" style="border-left:4px solid ${Forms.escapeHtml(originColors[origin]||"#F59E0B")}">${Forms.escapeHtml(origin)}</span>
              <span class="tag">${Forms.escapeHtml(r.meat_type)}</span>
              <span class="tag">${Forms.escapeHtml(r.pot_count)} ${r.pot_count===1?"pot":"pots"}</span>
              ${renderRecipeRating(r)}
            </div>
          </div>
        </div>
        <div class="recipe-cook-action">
          <button class="button button-primary recipe-cook-button" id="cook-detail">Start cooking</button>
        </div>
        ${photo?`<div class="gallery">${recipeArtwork(r,"recipe-mark")}</div>`:""}
      </header>
      <div class="recipe-detail-content${hasSteps?"":" prep-only"}">
        ${renderIngredientCard(r)}
        ${hasSteps?`<section class="card steps-card">
          <h2>Steps</h2>
          ${r.steps.map((step,index)=>detailStep(step,index,r.ingredients)).join("")}
        </section>`:""}
      </div>
    </main>`);
    bindShell();
    bindRecipeRating(id);
    bindRecipeUnits(r);
    document.getElementById("back-detail").addEventListener("click",()=>location.hash="#/");
    document.getElementById("edit-detail").addEventListener("click",()=>location.hash=`#/recipe/${encodeURIComponent(id)}/edit`);
    const cookButton=document.getElementById("cook-detail");
    cookButton.addEventListener("click",()=>{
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
  function renderEditor(recipe) {
    const originNames=originOptions(Inventory.originColors(recipes));
    app.innerHTML=shell(`<main class="main recipe-editor-page">
      <header class="recipe-editor-header">
        <div class="recipe-editor-heading">
          <h1>Edit Recipe</h1>
          <button type="button" class="icon-button" id="delete-recipe" aria-label="Delete recipe" title="Delete recipe" style="color:var(--danger)">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
              <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/>
            </svg>
          </button>
        </div>
        ${Forms.renderEditorActions()}
      </header>
      ${Forms.renderEditor(recipe,originNames)}
    </main>`);
    bindShell();
    const form=document.getElementById("recipe-form");
    const isDirty=Forms.bindEditor(recipe,{
      onCancel:()=>navigate(`#/recipe/${encodeURIComponent(recipe.id)}`),
      onSave:out=>saveManualRecipe(out,form),
      onDraftStateChange:syncDraftWarning
    });
    watchDraft(isDirty);
    bindRecipeDelete(recipe,form,isDirty);
  }
  function bindRecipeDelete(recipe,form,isDirty) {
    const button=document.getElementById("delete-recipe");
    const editor=form.closest(".recipe-editor-page");
    const saveButton=editor.querySelector("[data-save-recipe]");
    button.addEventListener("click",async()=>{
      if(!canModifyRecipe(recipe)) {
        toast("Only the author of a recipe can delete it.");
        return;
      }
      if(editor.inert || saveButton.disabled) return;
      if(connectingDrive) { toast("Wait for Google Drive to finish connecting, then try again."); return; }
      const warnings=[`Are you sure you want to delete “${recipe.title}”?`];
      if(driveConnected) warnings.push("This removes the recipe from the shared Google Drive collection.");
      if(isDirty()) warnings.push("Your unsaved changes will also be lost.");
      if(!confirm(warnings.join("\n\n"))) return;
      editor.inert=true;
      try { await RecipeService.remove(recipe.id); }
      catch(error) {
        editor.inert=false;
        if(button.isConnected) button.focus();
        toast(`Could not delete the recipe. ${driveErrorMessage(error)}`);
        return;
      }
      const pantry=Inventory.getPantry();
      pantry.cooked_history=pantry.cooked_history.filter(id=>id!==recipe.id);
      Inventory.savePantry(pantry);
      await refreshRecipes(false);
      toast("Recipe deleted");
      if(editor.isConnected) {
        watchDraft();
        location.hash="#/";
      } else if(!location.hash || location.hash==="#/") renderDashboard();
    });
  }
  function renderAddRecipe(initialTab) {
    const originNames=originOptions(Inventory.originColors(recipes));
    app.innerHTML=shell(`<main class="main recipe-editor-page add-recipe-page">
      <header class="recipe-editor-header"><h1>Add Recipe</h1>${Forms.renderEditorActions()}</header>
      <div class="add-recipe-tabs" role="tablist" aria-label="Ways to add a recipe">
        <button type="button" class="add-recipe-tab" id="recipe-manual-tab" role="tab" aria-controls="recipe-manual-panel">Enter manually</button>
        <button type="button" class="add-recipe-tab" id="recipe-import-tab" role="tab" aria-controls="recipe-import-panel">Import</button>
      </div>
      <div id="recipe-manual-panel" role="tabpanel" aria-labelledby="recipe-manual-tab">${Forms.renderEditor(null,originNames)}</div>
      <div id="recipe-import-panel" role="tabpanel" aria-labelledby="recipe-import-tab">${RecipeImport.render()}</div>
    </main>`);
    bindShell();
    const tabs=[document.getElementById("recipe-manual-tab"),document.getElementById("recipe-import-tab")];
    const panels=tabs.map(tab=>document.getElementById(tab.getAttribute("aria-controls")));
    const editorActions=document.getElementById("recipe-editor-actions");
    const manualForm=document.getElementById("recipe-form");
    const importForm=document.getElementById("import-recipe-form");

    function selectTab(index) {
      editorActions.hidden=index!==0;
      tabs.forEach((tab,i)=>{
        const selected=i===index;
        tab.setAttribute("aria-selected",String(selected));
        tab.tabIndex=selected?0:-1;
        panels[i].hidden=!selected;
      });
      renderedHash=index===0 ? "#/add" : "#/add/import";
      if (location.hash!==renderedHash) history.replaceState(history.state,"",renderedHash);
    }

    async function saveFromTab(save,otherDraft) {
      if (otherDraft() && !confirm("Saving will close Add Recipe and discard the draft in the other tab. Continue?")) return false;
      tabs.forEach(tab=>tab.disabled=true);
      try { return await save(); }
      finally { tabs.forEach(tab=>tab.disabled=false); }
    }

    const manualDirty=Forms.bindEditor(null,{
      onCancel:()=>navigate("#/"),
      onSave:recipe=>saveFromTab(()=>saveManualRecipe(recipe,manualForm),importDirty),
      onDraftStateChange:syncDraftWarning
    });
    const importDirty=RecipeImport.bind(
      recipe=>saveFromTab(()=>saveAndOpen(recipe,"Recipe imported",importForm),manualDirty),
      toast,syncDraftWarning
    );
    watchDraft(()=>manualDirty() || importDirty());

    tabs.forEach((tab,i)=>{
      tab.addEventListener("click",()=>selectTab(i));
      tab.addEventListener("keydown",event=>{
        const next={ArrowLeft:1-i,ArrowRight:1-i,Home:0,End:1}[event.key];
        if (next===undefined) return;
        event.preventDefault();
        selectTab(next);
        tabs[next].focus();
      });
    });
    selectTab(initialTab==="import"?1:0);
  }
  function renderPantry() {
    app.innerHTML=shell(PantryView.render(recipes));
    bindShell();
    PantryView.bind(recipes);
  }
  function renderSettings() {
    const settings=Inventory.getSettings();
    const originColors=Inventory.originColors(recipes);
    const configuredFolder=window.LECOOOKBOOOK_CONFIG?.googleDriveFolderId||"";
    const configuredClient=window.LECOOOKBOOOK_CONFIG?.googleOAuthClientId||"";
    app.innerHTML=shell(`<main class="main"><div class="settings-head"><div><p class="eyebrow">Preferences</p><h1>Settings</h1></div><button class="button button-primary" id="save-settings">Save Settings</button></div><div class="settings-grid"><div class="card settings-card"><h2>Origin colors</h2><div id="origin-colors">${Object.entries(originColors).map(([name,color])=>`<div class="origin-row"><input class="input origin-name" value="${Forms.escapeHtml(name)}" aria-label="Origin name"><input type="color" class="origin-color" value="${Forms.escapeHtml(color)}" aria-label="${Forms.escapeHtml(name)} color"></div>`).join("")}</div><button class="button button-ghost" id="add-origin">＋ Add origin</button></div><div class="card settings-card"><h2>Appearance</h2><div class="field"><label for="theme">Color mode</label><select id="theme" class="input"><option value="system" ${settings.theme==="system"?"selected":""}>System</option><option value="light" ${settings.theme==="light"?"selected":""}>Light</option><option value="dark" ${settings.theme==="dark"?"selected":""}>Dark</option></select></div><div class="field"><label for="default-target-servings">Default servings</label><input id="default-target-servings" class="input" type="number" min="1" step="1" value="${RecipeUnits.servingCount(settings.defaultServings)||""}" placeholder="Use each recipe’s serving count"></div><h2>Google Drive</h2><p class="small">${configuredFolder?"Folder configured: "+Forms.escapeHtml(configuredFolder):"No Google Drive folder configured."}</p><p class="small">${configuredClient?(driveConnected?"Connected. New saves go to Google Drive.":"Connect Drive to save recipes to the shared folder."):"OAuth Web Client ID is not configured in config.js."}</p></div></div></main>`);
    bindShell();
    document.getElementById("add-origin").addEventListener("click",()=>document.getElementById("origin-colors").insertAdjacentHTML("beforeend",`<div class="origin-row"><input class="input origin-name" value="" placeholder="Country"><input type="color" class="origin-color" value="#F59E0B"></div>`));
    document.getElementById("save-settings").addEventListener("click",()=>{
      settings.theme=document.getElementById("theme").value;
      const servings=document.getElementById("default-target-servings");
      if(!servings.reportValidity()) return;
      if(servings.value&&!RecipeUnits.servingCount(servings.value)) {
        toast("Enter a whole number above zero for default servings.");
        return;
      }
      settings.defaultServings=RecipeUnits.servingCount(servings.value);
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
    const goHome=()=>{
      history.replaceState({recipeRouteIndex:routeIndex},"","#/");
      route();
    };
    if(!r){goHome();return;}
    const leaveCooking=()=>{
      if(history.state?.fromRecipeDetail===id) history.back();
      else goHome();
    };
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
  async function saveAndOpen(recipe,message,form) {
    if(connectingDrive) throw new Error("Wait for Google Drive to finish connecting, then save again.");
    const conflict=recipeConflict(recipe);
    if(!approveRecipeOverwrite(conflict,recipe.title)) return false;
    const shared=driveConnected;
    const saveId=conflict?.id || recipe.id || Forms.recipeId(recipe.title);
    let saved;
    try { saved=await persistRecipe({...recipe,id:saveId}); }
    catch(error) {
      const details=shared ? driveErrorMessage(error) : "Try again.";
      throw new Error(`Could not save the recipe. ${details}`);
    }
    if (recipes.some(item=>item.id===saved.id)) recipes=recipes.map(item=>item.id===saved.id?saved:item);
    else recipes=[saved,...recipes];
    toast(shared ? `${message} to Google Drive.` : `${message} on this device. Connect Drive and save it again to share it.`);
    if (form.isConnected) {
      watchDraft();
      location.hash=`#/recipe/${encodeURIComponent(saved.id)}`;
    } else if (location.hash==="#/" || !location.hash) renderDashboard();
    return true;
  }
  async function saveManualRecipe(recipe,form) {
    try { return await saveAndOpen(recipe,"Recipe saved",form); }
    catch(error) { toast(error.message); return false; }
  }
  function driveErrorMessage(error) {
    const status=Number(error?.status??error?.result?.error?.code);
    const reason=error?.reason??error?.result?.error?.errors?.[0]?.reason;
    if(status===401) return "Your Google Drive session expired. Connect Drive again and retry.";
    if(reason==="appNotAuthorizedToFile") return "This app hasn’t been granted access to the shared recipe folder.";
    if(status===403||status===404) return "Check that the signed-in Google account can edit the shared recipe folder and that the app has access to it.";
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
    return {access_token:fragment.get("access_token")};
  }
  function redirectDriveAuthorization(clientId,scope) {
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
      state,
      prompt:"consent"
    });
    location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
    return true;
  }
  async function completeDriveConnection(response) {
    try {
      recipes=await RecipeService.initDrive(response.access_token);
      driveConnected=true;
      toast("Connected to Google Drive");
      return true;
    } catch(error) {
      RecipeService.disconnectDrive();
      driveConnected=false;
      toast(`Could not connect to Google Drive. ${driveErrorMessage(error)}`);
      return false;
    } finally {
      connectingDrive=false;
      updateDriveButton();
      route();
    }
  }
  function connectDrive() {
    if(connectingDrive) return;
    if(pendingRatings.size) { toast("Wait for the rating to save, then connect to Google Drive."); return; }
    const clientId=window.LECOOOKBOOOK_CONFIG?.googleOAuthClientId;
    if(!clientId){
      toast("Configure googleOAuthClientId in config.js.");
      navigate("#/settings");
      return;
    }
    if(!window.google?.accounts?.oauth2){toast("Google sign-in is still loading. Try again.");return;}
    connectingDrive=true;
    updateDriveButton();
    const finishConnection=()=>{
      connectingDrive=false;
      updateDriveButton();
    };
    const signInFailed=()=>{
      finishConnection();
      toast("Google Drive sign-in didn’t complete. Try again.");
    };
    const driveScope=window.LECOOOKBOOOK_CONFIG?.googleDriveScope||"https://www.googleapis.com/auth/drive";
    try {
      const tokenClient=google.accounts.oauth2.initTokenClient({
        client_id:clientId,
        scope:`${driveScope} openid email profile`,
        error_callback:error=>{
          if(error?.type==="popup_failed_to_open"&&redirectDriveAuthorization(clientId,driveScope)) return;
          signInFailed();
        },
        callback:async response=>{
          if(response.error||!response.access_token){signInFailed();return;}
          await completeDriveConnection(response);
        }
      });
      tokenClient.requestAccessToken({prompt:"consent"});
    } catch { signInFailed(); }
  }
  function toast(message) {
    const region=document.getElementById("toast-region");
    const el=document.createElement("div");el.className="toast";el.textContent=message;region.appendChild(el);
    setTimeout(()=>el.remove(),3500);
  }
  return {init,toast};
})();

window.addEventListener("DOMContentLoaded",()=>App.init());
