const ShoppingList = (() => {
  const KEY = "lecoookboook.shopping-list.v1";
  const waterQualifier = "(?:plain|tap|filtered|cold|cool|warm|hot|boiling|lukewarm|ice|iced|room-temperature)";
  const plainWaterId = new RegExp(`^(?:${waterQualifier}-)*water(?:-${waterQualifier})*$`);
  const escape = value => Forms.escapeHtml(value);
  const defaultShoppingSystem = () => RecipeUnits.defaultSystem() === "imperial" ? "imperial" : "metric";
  const blank = (unitSystem = defaultShoppingSystem()) => ({selections:[], items:[], generated:"", showRecipes:false, unitSystem, defaultUnitSystem:RecipeUnits.defaultSystem()});
  let key = KEY, guestRecipeIds = null, memory = null, readError = false, account = null;

  function setAccount(sync) {
    account = sync;
    memory = null;
    readError = false;
  }
  async function loadAccount() {
    const current = account;
    if(!current) throw new Error("Reconnect your cookbook account to load your list.");
    const saved = await current.load("shopping");
    if(account!==current) return;
    memory = saved ? generatedState([],saved.selections,restoreChecks(saved)) : blank();
    if(saved && saved.defaultUnitSystem!==memory.defaultUnitSystem) save(memory);
  }
  function restoreChecks(saved) {
    return {...saved,items:saved.items.map(item => ({...item,checked:!item.removed && item.checked!==false}))};
  }
  function checklistData(state) {
    const items = state.items.filter(item => item.checked || item.removed || item.note)
      .map(({id,quantity,removed,note,checked}) => ({
        id,quantity,...(removed && {removed:true}),...(note && {note,checked})
      }));
    return {items,unitSystem:state.unitSystem,defaultUnitSystem:state.defaultUnitSystem,showRecipes:state.showRecipes};
  }

  function setGuestCollection(collection) {
    key = `${KEY}.${collection}`;
    guestRecipeIds = new Set();
    memory = null;
    readError = false;
  }
  function setGuestRecipes(recipes) {
    guestRecipeIds = new Set(recipes.map(recipe => String(recipe.id)));
  }

  function snapshot(recipe, servings) {
    const baseServings = RecipeUnits.servingCount(Object.hasOwn(recipe,"baseServings") ? recipe.baseServings : recipe.servings);
    return {
      id:String(recipe.id), title:String(recipe.title || "Untitled recipe"), baseServings,
      servings:baseServings ? RecipeUnits.servingCount(servings) || RecipeUnits.recipeServings(recipe) || baseServings : null,
      ingredients:(Array.isArray(recipe.ingredients) ? recipe.ingredients : []).filter(item => item && typeof item.name === "string" && item.name.trim()).map(item => ({
        name:item.name.trim(), quantity:typeof item.quantity === "string" || typeof item.quantity === "number" ? item.quantity : ""
      }))
    };
  }
  function browserList() {
    const state = blank();
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if(saved && Array.isArray(saved.selections)) {
      state.unitSystem = saved.unitSystem === "imperial" ? "imperial" : "metric";
      state.defaultUnitSystem = ["metric","imperial"].includes(saved.defaultUnitSystem) ? saved.defaultUnitSystem : "original";
      state.selections = saved.selections.filter(item => item && typeof item.id === "string" && Array.isArray(item.ingredients)).map(item => snapshot(item,item.servings));
      state.generated = typeof saved.generated === "string" ? saved.generated : "";
      state.items = Array.isArray(saved.items) ? saved.items.filter(item => item && typeof item.id === "string" && typeof item.name === "string" && typeof item.quantity === "string" && Array.isArray(item.sources)).map(item => ({
        id:item.id, name:item.name, quantity:item.quantity, checked:item.checked === true, removed:item.removed === true,
        note:typeof item.note === "string" ? item.note : "",
        warning:typeof item.warning === "string" ? item.warning : "",
        sources:item.sources.filter(source => source && typeof source.title === "string").map(source => ({title:source.title, quantity:String(source.quantity ?? ""), note:String(source.note ?? "")}))
      })) : [];
    }
    state.showRecipes = saved?.showRecipes===true;
    return state;
  }
  function currentState() {
    if(memory === null) {
      if(account) return blank();
      try { memory = browserList(); }
      catch { memory = blank(); readError = true; }
    }
    if(guestRecipeIds) {
      const selections = memory.selections.filter(recipe => guestRecipeIds.has(recipe.id));
      if(selections.length !== memory.selections.length) {
        memory = generatedState([],selections,memory);
        try { save(memory); } catch { /* The restricted list is still available in memory. */ }
      }
    }
    return memory;
  }
  function getState() {
    return JSON.parse(JSON.stringify(currentState()));
  }
  function save(state,options) {
    if(account && !memory) throw new Error("Load the account shopping list before editing it.");
    if(account) account.save("shopping",{...checklistData(state),selections:state.selections},options);
    else localStorage.setItem(key,JSON.stringify(state));
    memory = state;
    readError = false;
  }
  function signature(selections) {
    return JSON.stringify({version:7,selections});
  }
  function currentPlan(recipes,selections) {
    const byId = new Map(recipes.map(recipe => [recipe.id,recipe]));
    return selections.map(selection => snapshot(byId.get(selection.id) || selection,selection.servings));
  }
  function measure(quantity, name) {
    const info = Inventory.ingredientInfo(name);
    return RecipeUnits.ingredientAmount(quantity,name,info.unit);
  }
  function totalQuantity(group,unitSystem) {
    if(group.dimension) return RecipeUnits.formatShoppingAmount(group.amount,group.dimension,unitSystem,{
      ingredient:group.name,sourceUnits:group.sourceUnits
    });
    // Identical ranges and package descriptions keep their per-meal meaning.
    // Include the repeat count in both the displayed and saved quantity.
    const quantity = group.quantity || "As needed";
    return group.sources.length>1 ? `${group.sources.length} × ${quantity}` : quantity;
  }
  function generate(recipes,selections,unitSystem = "metric",days = []) {
    const plan=currentPlan(recipes,selections);
    const groups = new Map();
    for(const [index,recipe] of plan.entries()) {
      const scale = recipe.baseServings ? recipe.servings / recipe.baseServings : 1;
      for(const [ingredientIndex,ingredient] of recipe.ingredients.entries()) {
        if(!ingredient?.name) continue;
        const info = Inventory.ingredientInfo(ingredient.name);
        if(plainWaterId.test(info.id)) continue;
        const parsed = measure(ingredient.quantity,ingredient.name);
        const quantity = String(RecipeUnits.formatShoppingQuantity(ingredient.quantity,unitSystem,scale,ingredient) ?? "").trim();
        const originalQuantity = String(RecipeUnits.formatShoppingQuantity(ingredient.quantity,"original",scale) ?? "").trim();
        const safe = parsed && Number.isFinite(parsed.amount * scale);
        const dimension = parsed?.dimension === "count:tin" ? "count:can" : parsed?.dimension;
        const id = JSON.stringify([info.id || ingredient.name.toLowerCase(),safe ? dimension : "text",safe ? "" : [recipe.id,ingredientIndex,originalQuantity]]);
        const note = !safe && scale !== 1 && !RecipeUnits.canScaleQuantity(ingredient.quantity,scale)
          ? `Check amount for ${recipe.servings} servings` : "";
        if(!groups.has(id)) groups.set(id,{id,name:info.name || ingredient.name,amount:0,dimension:safe ? dimension : null,quantity,sourceUnits:[],sources:[],warning:"",checked:false});
        const group = groups.get(id);
        if(days[index]) (group.days ??= new Set()).add(days[index]);
        if(safe) {
          group.amount += parsed.amount * scale;
          group.sourceUnits.push(parsed.unit);
        }
        group.sources.push({title:recipe.title,quantity:quantity || "As needed",note});
        if(note) group.warning = "Check recipe amounts";
      }
    }
    return [...groups.values()].map(group => ({
      id:group.id,name:group.name,quantity:totalQuantity(group,unitSystem),
      sources:group.sources,warning:group.warning,checked:false,
      ...(group.days && {days:[...group.days]})
    })).sort((a,b) => a.name.localeCompare(b.name) || a.quantity.localeCompare(b.quantity));
  }
  function generatedState(recipes,selections,state) {
    const unitSystem = shoppingSystem(state);
    const plan = currentPlan(recipes,selections);
    const checks = new Map(state.items.map(item => [item.id,item]));
    const items = generate(recipes,plan).map(item => {
      const previous = checks.get(item.id);
      const unchanged = previous && (previous.quantity === item.quantity || sameDisplayedAmount(previous.quantity,item.quantity,item.name));
      return {...item,checked:previous?.checked === true && unchanged,removed:previous?.removed === true,note:previous?.note || ""};
    });
    return {selections:plan,items,generated:signature(plan),showRecipes:state.showRecipes===true,unitSystem,defaultUnitSystem:RecipeUnits.defaultSystem()};
  }
  function sameDisplayedAmount(previous,quantity,name) {
    const before = measure(previous,name);
    const after = measure(quantity,name);
    if(!before || !after || before.dimension !== after.dimension) return false;
    // Compare using the original display precision when a decimal becomes a
    // fraction, or use metric when the display unit itself changes.
    const options = before.unit === after.unit ? {ingredient:name,sourceUnits:[after.unit],decimal:true} : undefined;
    const display = amount => RecipeUnits.formatShoppingAmount(amount,before.dimension,"metric",options);
    return display(before.amount) === display(after.amount);
  }
  function setRecipe(recipe,servings = RecipeUnits.recipeServings(recipe)) {
    if(guestRecipeIds&&!guestRecipeIds.has(String(recipe.id))) return;
    const state = getState();
    const selected = snapshot(recipe,servings);
    const index = state.selections.findIndex(item => item.id === selected.id);
    if(index < 0) state.selections.push(selected); else state.selections[index] = selected;
    save(generatedState([],state.selections,state));
  }
  function hasRecipe(recipe,servings = RecipeUnits.recipeServings(recipe)) {
    const selected = snapshot(recipe,servings);
    return getState().selections.some(selection => selection.id === selected.id && JSON.stringify(selection) === JSON.stringify(selected));
  }
  function shoppingSystem(state) {
    return state.defaultUnitSystem === RecipeUnits.defaultSystem() && ["metric","imperial"].includes(state.unitSystem)
      ? state.unitSystem : defaultShoppingSystem();
  }
  function resetUnitsToDefault() {
    // A list on another device may have changed since we last opened it.
    // Account lists reconcile the stored default when they are next loaded.
    if(account) return;
    save({...getState(),unitSystem:defaultShoppingSystem(),defaultUnitSystem:RecipeUnits.defaultSystem()});
  }
  function setUnitSystem(unitSystem) {
    if(unitSystem !== "metric" && unitSystem !== "imperial") throw new RangeError("Unknown shopping units");
    save({...getState(),unitSystem,defaultUnitSystem:RecipeUnits.defaultSystem()});
  }
  function displayItems(state) {
    const checks = new Map(state.items.map(item => [item.id,item]));
    const items = generate([],state.selections,shoppingSystem(state),state.days);
    if(state.sortBy === "date") {
      // Keep same-day items alphabetical and put undated items last.
      const priority = item => item.days?.[0].number ?? Infinity;
      items.sort((a,b) => priority(a) - priority(b));
    }
    return items.map(item => {
      const saved = checks.get(item.id);
      return {...item,checked:saved?.checked === true,removed:saved?.removed === true,note:saved?.note || ""};
    });
  }
  function sync(recipes) {
    const state = getState();
    const plan = currentPlan(recipes,state.selections);
    const defaultsChanged = state.defaultUnitSystem !== RecipeUnits.defaultSystem();
    if(!defaultsChanged && (signature(plan) === state.generated || (!plan.length && !state.items.length))) return state;
    const updated = generatedState(recipes,plan,state);
    save(updated);
    return updated;
  }
  const displayedAmount = item => item.note || item.quantity;
  function listText(state = getState(),showDays = false) {
    return itemsText(displayItems(state),showDays);
  }
  function itemsText(items,showDays = false) {
    return items.filter(item => !item.checked && !item.removed).map(item =>
      Forms.displayText(`${item.name} — ${displayedAmount(item)}`) +
      (showDays && item.days ? " · "+item.days.map(day => day.label).join(", ") : "")).join("\n");
  }
  function sourceText(item) {
    return item.sources.map(source => `${source.title}: ${source.quantity}${source.note ? ` (${source.note})` : ""}`).join(" · ");
  }
  function renderDay(day,heading = false) {
    const timing = day.number <= 3 ? "early" : day.number <= 5 ? "middle" : "late";
    const label = heading ? `Day ${day.number} · ${day.label}` : day.label;
    return `<time datetime="${escape(day.date)}" data-timing="${timing}">${escape(label)}</time>`;
  }
  function renderItem(item,index) {
    if(item.removed) return `<li class="shopping-undo">
      <span role="status">${Forms.escapeDisplayText(item.name)} removed</span>
      <button type="button" data-undo="${escape(item.id)}" data-checked="${item.checked}">Undo</button>
    </li>`;
    return `<li class="shopping-item">
      <label class="shopping-item-label">
        <input type="checkbox" data-shopping-check="${index}" data-shopping-item-id="${escape(item.id)}" ${item.checked ? "checked" : ""}><span>
          <strong>${Forms.escapeDisplayText(item.name)}</strong> <span class="shopping-item-quantity">${Forms.escapeDisplayText(displayedAmount(item))}</span>
          <small class="shopping-item-warning"${item.warning ? "" : " hidden"}>${Forms.escapeDisplayText(item.warning)}</small>
          <small class="shopping-item-sources">${Forms.escapeDisplayText(sourceText(item))}</small>
        </span>
        ${item.days ? `<small class="shopping-item-days">${item.days.map(day => renderDay(day)).join(" ")}</small>` : ""}
      </label>
      <button type="button" class="shopping-dismiss" data-dismiss="${escape(item.id)}" aria-label="Remove ${Forms.escapeDisplayText(item.name)} from shopping list" title="Remove from shopping list">${Forms.deleteIcon}</button>
      <button type="button" class="shopping-edit-note" aria-label="Edit note for ${Forms.escapeDisplayText(item.name)}" title="Edit note" aria-expanded="false">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5 4 4M4 20l5-1L21 7a2.83 2.83 0 0 0-4-4L5 15z"/></svg>
      </button>
      <input class="input shopping-note-input" type="text" maxlength="250" data-item-note="${escape(item.id)}" value="${escape(displayedAmount(item))}" aria-label="Quantity or note for ${Forms.escapeDisplayText(item.name)}" placeholder="Edit quantity or add a note" hidden>
    </li>`;
  }
  function renderRemoved(all) {
    const removed = all.filter(item => item.removed);
    if(!removed.length) return "";
    return `<details class="shopping-removed"><summary>Removed items (${removed.length})</summary>
      <ul role="list">${removed.map(item => `<li><span>${Forms.escapeDisplayText(item.name)} — ${Forms.escapeDisplayText(item.quantity)}</span>
        <button type="button" class="button button-ghost" data-restore="${escape(item.id)}" aria-label="Restore ${Forms.escapeDisplayText(item.name)}">Restore</button></li>`).join("")}</ul>
    </details>`;
  }
  function renderList(items,sortBy) {
    if(sortBy !== "date") return `<ul class="shopping-items" role="list">${items.map(renderItem).join("")}</ul>`;
    const groups = new Map();
    items.forEach((item,index) => {
      const firstDay = item.days?.[0];
      if(!groups.has(firstDay)) groups.set(firstDay,[]);
      groups.get(firstDay).push(renderItem(item,index));
    });
    return `<div class="shopping-items">${[...groups].map(([day,rows]) => `
      <h3 class="shopping-day-heading">${day ? renderDay(day,true) : "Undated"}</h3>
      <ul role="list">${rows.join("")}</ul>`).join("")}</div>`;
  }
  function progressText(items) {
    const picked = items.filter(item => item.checked).length;
    const progress = `${picked} of ${items.length} picked up`;
    return picked > 0 && picked === items.length ? `${progress}. Aisle done!` : progress;
  }
  function renderChecklist(state,title,syncError = false,fixed = false,undo,all = displayItems(state)) {
    const items = all.filter(item => !item.removed);
    const rows = undo ? all.filter(item => !item.removed || item.id === undo) : items;
    const unitSystem = shoppingSystem(state);
    return `<section class="card shopping-list-card" aria-labelledby="shopping-list-heading">
          <div class="shopping-list-heading">
            ${fixed ? '<button type="button" class="button button-ghost" id="back-to-plan">← Week planner</button>' : ""}
            <div><h2 id="shopping-list-heading" tabindex="-1">${escape(title)}</h2><span class="shopping-progress" aria-live="polite">${progressText(items)}</span></div>
            <div class="shopping-unit-control"><span class="${unitSystem === "metric" ? "is-active" : ""}" aria-hidden="true">Metric</span><button type="button" class="shopping-unit-toggle" id="shopping-unit-toggle" role="switch" aria-label="Use imperial units" aria-checked="${unitSystem === "imperial"}"><span class="shopping-unit-track" aria-hidden="true"><span class="shopping-unit-thumb"></span></span></button><span class="${unitSystem === "imperial" ? "is-active" : ""}" aria-hidden="true">Imperial</span></div>
          </div>
          ${syncError ? `<p class="shopping-warning" role="alert">Could not update your shopping list. Check that browser storage is available.</p>` : ""}
          <div class="shopping-actions">
            <button class="button button-ghost" type="button" id="shopping-copy" ${items.some(item => !item.checked) ? "" : "disabled"}>Copy list</button>
            <button class="button button-ghost" type="button" id="shopping-print" ${items.some(item => !item.checked) ? "" : "disabled"}>Print</button>
            <button class="button button-ghost" type="button" id="shopping-clear" ${fixed ? "hidden" : ""} ${items.length || state.selections.length ? "" : "disabled"}>Clear list</button>
            ${state.days?.some(Boolean) ? `<label class="shopping-source-control">Sort by
              <select class="input recipe-sort" id="shopping-sort">
                <option value="name"${state.sortBy === "name" ? " selected" : ""}>Alphabetically</option>
                <option value="date"${state.sortBy === "date" ? " selected" : ""}>Priority by date</option>
              </select>
            </label>` : ""}
            <label class="shopping-source-control"><input type="checkbox" id="shopping-show-recipes">Show relevant recipe</label>
            ${fixed ? '<label class="shopping-source-control"><input type="checkbox" id="shopping-show-days">Show days needed</label>' : ""}
          </div>
          <details class="shopping-print-options shopping-add-ingredient">
            <summary><span aria-hidden="true">＋</span> Add ingredient</summary>
            <label>Extra ingredients (one per line)
              <textarea class="input" id="shopping-extras" rows="3" placeholder="Milk — 1 L&#10;Apples — 6"></textarea>
            </label>
            <label>Notes
              <textarea class="input" id="shopping-notes" rows="2"></textarea>
            </label>
          </details>
          <div class="shopping-printout"></div>
          ${renderList(rows,state.sortBy)}
          ${rows.length ? "" : `<p class="shopping-empty">${state.selections.length ? "No ingredients to shop for." : "Search for a recipe to start your list."}</p>`}
          <div id="shopping-removed">${renderRemoved(all)}</div>
          <textarea class="input shopping-copy-fallback" id="shopping-copy-fallback" aria-label="Shopping list to copy" readonly hidden></textarea>
        </section>`;
  }
  function render(recipes = [],undo) {
    let state = getState(), syncError = false;
    try { state = sync(recipes); } catch { syncError = true; }
    const plan = currentPlan(recipes,state.selections);
    let canImport = false;
    if(account && !plan.length) {
      try { canImport = browserList().selections.some(recipe => !guestRecipeIds || guestRecipeIds.has(recipe.id)); }
      catch { /* A browser list is optional. */ }
    }
    return `<main class="main shopping-page" id="shopping-page">
      <header class="shopping-heading"><h1 class="page-title-art"><img src="assets/shopping-list.webp" alt="Shopping list"></h1></header>
      ${readError ? `<p class="shopping-warning" role="status">Your saved list could not be read. Browser storage may be unavailable.</p>` : ""}
      <div class="shopping-layout">
        <section class="card shopping-recipes" aria-labelledby="shopping-recipes-heading">
          <h2 id="shopping-recipes-heading">Recipes</h2>
          ${canImport ? '<button class="button button-ghost" id="import-shopping">Copy list from this browser</button>' : ""}
          <label class="sr-only" for="shopping-search">Search recipes to add</label>
          <input class="input" id="shopping-search" type="search" placeholder="Search recipes to add" autocomplete="off">
          <p class="shopping-search-status" id="shopping-search-status" role="status"></p>
          <ul class="shopping-search-results" id="shopping-search-results" aria-label="Recipe search results" role="list" hidden></ul>
          ${plan.length ? `<ul class="shopping-selected" aria-label="Selected recipes" role="list">${plan.map(recipe => `<li class="shopping-recipe">
            <label class="shopping-cook-choice"><input type="checkbox" data-cook-selection="${escape(recipe.id)}" ${recipes.some(item=>item.id===recipe.id)?"":"disabled"}><strong>${Forms.escapeDisplayText(recipe.title)}</strong></label>
            ${recipe.baseServings ? `<label class="shopping-recipe-controls">Servings<input class="input" data-shopping-servings="${escape(recipe.id)}" aria-label="Servings for ${Forms.escapeDisplayText(recipe.title)}" type="number" min="1" max="1000000" step="1" value="${recipe.servings}" required></label>` : `<small class="shopping-recipe-controls">Original amounts</small>`}
            <button type="button" class="button button-ghost shopping-recipe-action" data-shopping-remove="${escape(recipe.id)}" aria-label="Remove ${Forms.escapeDisplayText(recipe.title)}">Remove</button>
          </li>`).join("")}</ul>` : ""}
          ${plan.length?'<button type="button" class="button button-primary" id="shopping-cook" disabled>Coook selected dishes</button>':""}
        </section>
        ${renderChecklist(state,"Your list",syncError,false,undo)}
      </div>
    </main>`;
  }
  function bind(recipes = [],{toast = () => {},onChange = () => {},onCook} = {},checkedDishes = new Set(),printDraft = {}) {
    const page = document.getElementById("shopping-page");
    if(!page) return;
    const search = page.querySelector("#shopping-search");
    const searchResults = page.querySelector("#shopping-search-results");
    const searchStatus = page.querySelector("#shopping-search-status");
    const selectedIds = new Set(getState().selections.map(recipe => recipe.id));
    const available = [...new Map(recipes.map(recipe => [String(recipe.id),recipe])).values()]
      .filter(recipe => !selectedIds.has(String(recipe.id)))
      .sort((a,b) => a.title.localeCompare(b.title));
    const {checklist,refreshProgress,update} = bindChecklist(page,{toast,onChange,redraw,printDraft,read:currentState,write:save});

    function updateSearch() {
      const query = search.value.trim().toLocaleLowerCase();
      const match = Forms.recipeSearch(query);
      const matches = query ? available.filter(recipe => match(recipe,recipe.title)) : [];
      searchResults.innerHTML = matches.map(recipe => {
        const title = Forms.escapeDisplayText(recipe.title);
        return `<li><button type="button" class="shopping-search-result" data-shopping-add="${escape(recipe.id)}" aria-label="Add ${title}">${title}</button></li>`;
      }).join("");
      searchResults.hidden = !matches.length;
      searchStatus.textContent = query ? (matches.length ? `${matches.length} ${matches.length === 1 ? "match" : "matches"}` : "No available recipes match your search.") : "";
    }

    function refreshAmounts() {
      const all = displayItems(getState());
      const items = all.filter(item => !item.removed);
      page.querySelector("#shopping-removed").innerHTML = renderRemoved(all);
      if(checklist.querySelector("[data-undo]") || checklist.children.length !== items.length) checklist.innerHTML = items.map(renderItem).join("");
      else items.forEach((item,index) => {
        // A serving edit can commit when the user presses a checklist row.
        // Keep its elements in place so the click can finish.
        const row = checklist.children[index];
        const check = row.querySelector("[data-shopping-check]");
        const warning = row.querySelector(".shopping-item-warning");
        const editor = row.querySelector("[data-item-note]");
        editor.value = displayedAmount(item);
        editor.dataset.itemNote = item.id;
        editor.setAttribute("aria-label",`Quantity or note for ${Forms.displayText(item.name)}`);
        row.querySelector(".shopping-edit-note").setAttribute("aria-label",`Edit note for ${Forms.displayText(item.name)}`);
        const dismiss = row.querySelector("[data-dismiss]");
        dismiss.dataset.dismiss = item.id;
        dismiss.setAttribute("aria-label",`Remove ${Forms.displayText(item.name)} from shopping list`);
        check.dataset.shoppingItemId = item.id;
        check.checked = item.checked;
        row.querySelector("strong").textContent = Forms.displayText(item.name);
        row.querySelector(".shopping-item-quantity").textContent = Forms.displayText(displayedAmount(item));
        row.querySelector(".shopping-item-sources").textContent = Forms.displayText(sourceText(item));
        warning.textContent = Forms.displayText(item.warning);
        warning.hidden = !item.warning;
      });
      refreshProgress(items);
      onChange();
    }

    const cookButton=page.querySelector("#shopping-cook");
    const choices=[...page.querySelectorAll("[data-cook-selection]")];
    const chosen=()=>new Set(choices.filter(input=>input.checked).map(input=>input.dataset.cookSelection));
    function updateCookButton() {
      if(!cookButton) return;
      const count=chosen().size;
      cookButton.disabled=!count;
      cookButton.textContent=count?`Coook selected dishes (${count})`:"Coook selected dishes";
    }
    for(const input of choices) {
      input.checked=!input.disabled&&checkedDishes.has(input.dataset.cookSelection);
      input.addEventListener("change",updateCookButton);
    }
    cookButton?.addEventListener("click",()=>{
      const ids=chosen();
      const selected=getState().selections.filter(item=>ids.has(item.id));
      if(selected.length) onCook(selected);
    });
    updateCookButton();
    function redraw(focus,undo) {
      const current=chosen();
      const query = search.value;
      page.outerHTML = render(recipes,undo);
      document.getElementById("shopping-search").value = query;
      bind(recipes,{toast,onChange,onCook},current,printDraft);
      if(focus) document.querySelector(focus)?.focus();
      onChange();
    }
    page.querySelector("#import-shopping")?.addEventListener("click",() => {
      update(() => {
        const saved = browserList();
        const selections = saved.selections.filter(recipe => !guestRecipeIds || guestRecipeIds.has(recipe.id));
        save(generatedState(recipes,selections,saved));
      },() => redraw("#shopping-search"));
    });
    search.addEventListener("input",updateSearch);
    updateSearch();
    searchResults.addEventListener("click",event => {
      const button = event.target.closest("[data-shopping-add]");
      if(!button) return;
      const recipe = available.find(recipe => String(recipe.id) === button.dataset.shoppingAdd);
      if(recipe && update(() => setRecipe(recipe),() => redraw("#shopping-search"))) toast(`Added ${recipe.title}`);
    });
    page.querySelectorAll("[data-shopping-remove]").forEach(button => button.addEventListener("click",() => {
      update(() => {
        const state = getState();
        state.selections = state.selections.filter(recipe => recipe.id !== button.dataset.shoppingRemove);
        save(generatedState(recipes,state.selections,state));
      },() => redraw("#shopping-search"));
    }));
    page.querySelectorAll("[data-shopping-servings]").forEach(input => input.addEventListener("change",() => {
      const servings = RecipeUnits.servingCount(input.value);
      if(!input.reportValidity() || !servings) return;
      const state = getState();
      const recipe = state.selections.find(recipe => recipe.id === input.dataset.shoppingServings);
      const previousServings = recipe.servings;
      recipe.servings = servings;
      if(!update(() => save(generatedState(recipes,state.selections,state)),refreshAmounts)) input.value = previousServings;
    }));
    page.querySelector("#shopping-clear").addEventListener("click",() => {
      if(!confirm("Clear your shopping list and selected recipes?")) return;
      const state = getState();
      update(() => save({...blank(shoppingSystem(state)),showRecipes:state.showRecipes}),() => {
        printDraft = {};
        search.value = "";
        redraw("#shopping-search");
      });
    });
  }
  function bindChecklist(page,{toast,onChange,redraw,printDraft,savePrint,read,write,displayed = displayItems(read())}) {
    const checklist = page.querySelector(".shopping-items");
    const progress = page.querySelector(".shopping-progress");
    const copyButton = page.querySelector("#shopping-copy");
    const copyFallback = page.querySelector("#shopping-copy-fallback");

    const printButton = page.querySelector("#shopping-print");
    const printout = page.querySelector(".shopping-printout");
    const options = page.querySelector(".shopping-print-options");
    const extras = page.querySelector("#shopping-extras");
    const notes = page.querySelector("#shopping-notes");
    options.open = printDraft.open ?? Boolean(printDraft.extras || printDraft.notes);
    extras.value = printDraft.extras ?? "";
    notes.value = printDraft.notes ?? "";
    options.addEventListener("toggle",() => { printDraft.open = options.open; });

    // Recipe, unit, date and sort changes redraw the list. Serving changes
    // replace these rows in place. Notes and checks need no quantity conversion.
    let rows = displayed.filter(item => !item.removed);
    let remainingItems = itemsText(rows);
    function refreshPrint() {
      printDraft.extras = extras.value;
      printDraft.notes = notes.value;
      const extraLines = extras.value.split("\n").map(line => line.trim()).filter(Boolean);
      const lines = [remainingItems,...extraLines].filter(Boolean).join("\n");
      printout.textContent = [lines,notes.value.trim()].filter(Boolean).join("\n\n");
      printButton.disabled = !printout.textContent;
    }
    function editPrint() {
      dismissUndo();
      refreshPrint();
      if(savePrint) update(savePrint);
    }
    extras.addEventListener("input",editPrint);
    notes.addEventListener("input",editPrint);
    refreshPrint();

    function refreshProgress(items) {
      rows = items;
      remainingItems = itemsText(rows);
      refreshPrint();
      progress.textContent = progressText(rows);
      copyButton.disabled = rows.every(item => item.checked);
      copyFallback.hidden = true;
    }

    function update(action,finish) {
      try { action(); }
      catch {
        toast("Could not save your shopping list. Check that browser storage is available.");
        return false;
      }
      finish?.();
      return true;
    }
    function dismissUndo() {
      const undo = checklist.querySelector(".shopping-undo");
      if(!undo) return;
      const group = undo.parentElement;
      undo.remove();
      if(group !== checklist && !group.children.length) {
        group.previousElementSibling.remove();
        group.remove();
      }
    }
    function editItem(id,changes,options) {
      const state = read();
      const items = state.items.map(item => item.id===id ? {...item,...changes} : item);
      return update(() => write({...state,items},options));
    }
    function setRemoved(id,removed,checked = false) {
      if(editItem(id,{removed,...(!removed && {checked})})) {
        redraw(removed ? "[data-undo]" : undefined,removed ? id : undefined);
      }
    }
    checklist.addEventListener("click",event => {
      const button = event.target.closest("[data-dismiss],[data-undo],.shopping-edit-note");
      if(!button) return;
      if(button.classList?.contains("shopping-edit-note")) {
        dismissUndo();
        const input = button.closest(".shopping-item").querySelector("[data-item-note]");
        input.hidden = !input.hidden;
        button.setAttribute("aria-expanded",String(!input.hidden));
        if(!input.hidden) {
          const item = rows.find(row => row.id===input.dataset.itemNote);
          if(item) input.value = displayedAmount(item);
          input.focus();
        }
        return;
      }
      if(button.dataset.undo) setRemoved(button.dataset.undo,false,button.dataset.checked === "true");
      else setRemoved(button.dataset.dismiss,true);
    });
    page.querySelector("#shopping-removed").addEventListener("click",event => {
      const button = event.target.closest("[data-restore]");
      if(button) setRemoved(button.dataset.restore,false);
    });
    checklist.addEventListener("input",({target}) => {
      if(!target.matches("[data-item-note]")) return;
      const item = rows.find(row => row.id === target.dataset.itemNote);
      const note = target.value.trim();
      if(!item || !editItem(item.id,{note},{typing:true})) return;
      item.note = note;
      dismissUndo();
      target.closest(".shopping-item").querySelector(".shopping-item-quantity").textContent = Forms.displayText(displayedAmount(item));
      remainingItems = itemsText(rows);
      refreshPrint();
      copyFallback.hidden = true;
    });
    checklist.addEventListener("keydown",event => {
      if(event.key!=="Enter" || event.isComposing || !event.target.matches("[data-item-note]")) return;
      event.preventDefault();
      const input = event.target;
      const button = input.closest(".shopping-item").querySelector(".shopping-edit-note");
      input.hidden = true;
      button.setAttribute("aria-expanded","false");
      button.focus();
    });
    checklist.addEventListener("change",event => {
      const input = event.target;
      if(!input.matches("[data-shopping-check]")) return;
      const item = rows.find(row => row.id === input.dataset.shoppingItemId);
      if(!item || !editItem(item.id,{checked:input.checked})) {
        input.checked = !input.checked;
        return;
      }
      item.checked = input.checked;
      dismissUndo();
      refreshProgress(rows);
      onChange();
    });
    page.querySelector("#shopping-unit-toggle").addEventListener("click",() => {
      const state = read();
      const unitSystem = shoppingSystem(state) === "metric" ? "imperial" : "metric";
      update(() => write({...state,unitSystem,defaultUnitSystem:RecipeUnits.defaultSystem()}),() => redraw("#shopping-unit-toggle"));
    });
    for(const [selector,field] of [["#shopping-show-recipes","showRecipes"],["#shopping-show-days","showDays"]]) {
      const toggle = page.querySelector(selector);
      if(!toggle) continue;
      toggle.checked = read()[field]===true;
      toggle.addEventListener("change",() => {
        if(!update(() => write({...read(),[field]:toggle.checked}),() => {
          copyFallback.hidden = true;
          onChange();
        })) toggle.checked = !toggle.checked;
      });
    }
    const sort = page.querySelector("#shopping-sort");
    sort?.addEventListener("change",() => {
      const state = read();
      if(!update(() => write({...state,sortBy:sort.value}),() => redraw("#shopping-sort"))) sort.value = state.sortBy;
    });
    copyButton.addEventListener("click",async () => {
      const showDays = page.querySelector("#shopping-show-days")?.checked;
      const text = itemsText(rows,showDays);
      if(!text) return;
      try {
        await navigator.clipboard.writeText(text);
        copyFallback.hidden = true;
        toast("Shopping list copied");
      } catch {
        const remaining = itemsText(rows,showDays);
        if(!page.isConnected || !remaining) return;
        copyFallback.value = remaining;
        copyFallback.hidden = false;
        copyFallback.focus();
        copyFallback.select();
        toast("Select and copy the list below.");
      }
    });
    printButton.addEventListener("click",() => window.print());
    return {checklist,refreshProgress,update};
  }

  function saveBrowserPlanList(id,data) {
    localStorage.setItem(`${key}.plan.${id}`,JSON.stringify(data));
  }
  function removePlanList(id) {
    localStorage.removeItem(`${key}.plan.${id}`);
  }
  async function showPlanList(page,plan,meals,toast,backToPlan,draft) {
    const storageKey = `${key}.plan.${plan.id}`;
    const current = account;
    // A null checklist is a fresh draft. An older draft may already have
    // a separate list, so check that slot once before choosing where to save.
    const nested = draft && draft.checklist!==undefined;
    let saved;
    if(nested) {
      if(Array.isArray(draft.checklist?.items)) saved = restoreChecks(draft.checklist);
    } else if(current) {
      page.innerHTML = '<p class="card planner-message" role="status">Loading shopping list…</p>';
      try {
        const data = await current.load(plan.id);
        if(current!==account || page.isConnected===false) return;
        if(data) saved = restoreChecks(data);
      } catch(error) {
        if(current!==account || page.isConnected===false) return;
        page.innerHTML = `<div class="card planner-message"><p role="alert">Could not load shopping list. ${escape(error.message)}</p>
          <button class="button button-ghost" id="back-to-plan">← Week planner</button>
          <button class="button button-ghost" id="retry-list">Retry</button></div>`;
        page.querySelector("#back-to-plan").onclick = backToPlan;
        page.querySelector("#retry-list").onclick = () => showPlanList(page,plan,meals,toast,backToPlan,draft);
        return;
      }
    }
    // Existing browser checks for this exact plan ID predate account sync.
    const importing = current && !saved;
    if(!nested && !saved) {
      try { saved = JSON.parse(localStorage.getItem(storageKey)); }
      catch { if(!current) toast("Could not read the checks for this plan."); }
      if(Array.isArray(saved?.items)) saved = restoreChecks(saved);
      else saved = null;
    }
    const useDraft = draft && (nested || !saved || importing);
    const printDraft = {
      extras:typeof saved?.extras === "string" ? saved.extras : "",
      notes:typeof saved?.notes === "string" ? saved.notes : ""
    };
    const previous = saved?.items.filter(item => typeof item.id === "string" && typeof item.quantity === "string") ?? [];
    const selections = meals.map(({recipe}) => snapshot(recipe,RecipeUnits.recipeServings(recipe)));
    const sortBy = saved?.sortBy === "date" ? "date" : "name";
    const days = meals.map(meal => ({number:meal.dayNumber,label:meal.day,date:meal.start}));
    let state = {...generatedState([],selections,{...saved,items:previous}),days,sortBy,showDays:saved?.showDays===true};
    function write(next,options) {
      const data = {...checklistData(next),sortBy:next.sortBy,showDays:next.showDays,
        extras:printDraft.extras,notes:printDraft.notes};
      if(useDraft) draft.save(data,options);
      else if(current) current.save(plan.id,data,options);
      else saveBrowserPlanList(plan.id,data);
      state = next;
    }
    // A repeat can be added and removed without another checklist interaction.
    // Save cleared checks now so the old total cannot bring a tick back.
    const checked = new Set(previous.filter(item => item.checked).map(item => item.id));
    const reset = state.items.some(item => !item.checked && checked.has(item.id));
    if(reset || (current && saved && (importing || saved.defaultUnitSystem!==state.defaultUnitSystem))) {
      try { write(state); }
      catch { toast("Could not save your updated shopping list."); }
    }
    function redraw(focus,undo) {
      const displayed = displayItems(state);
      page.innerHTML = renderChecklist(state,plan.name || "Plan shopping list",false,true,undo,displayed);
      page.querySelector("#back-to-plan").onclick = backToPlan;
      bindChecklist(page,{toast,onChange:() => {},redraw,printDraft,displayed,
        savePrint:() => write(state,{typing:true}),read:() => state,write});
      if(focus) page.querySelector(focus)?.focus();
    }
    redraw();
  }
  return {render,bind,showPlanList,saveBrowserPlanList,removePlanList,setAccount,loadAccount,setGuestCollection,setGuestRecipes,setRecipe,hasRecipe,setUnitSystem,resetUnitsToDefault,getState,generate,listText};
})();
