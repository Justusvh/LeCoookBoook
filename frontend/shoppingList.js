const ShoppingList = (() => {
  const KEY = "lecoookboook.shopping-list.v1";
  const waterQualifier = "(?:plain|tap|filtered|cold|cool|warm|hot|boiling|lukewarm|ice|iced|room-temperature)";
  const plainWaterId = new RegExp(`^(?:${waterQualifier}-)*water(?:-${waterQualifier})*$`);
  const escape = value => Forms.escapeHtml(value);
  const defaultShoppingSystem = () => RecipeUnits.defaultSystem() === "imperial" ? "imperial" : "metric";
  const blank = (unitSystem = defaultShoppingSystem()) => ({selections:[], items:[], generated:"", unitSystem, defaultUnitSystem:RecipeUnits.defaultSystem()});
  let key = KEY, guestRecipeIds = null, memory = null, readError = false;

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
  function getState() {
    if(memory === null) {
      memory = blank();
      try {
        const saved = JSON.parse(localStorage.getItem(key) || "null");
        if(saved && Array.isArray(saved.selections)) {
          memory.unitSystem = saved.unitSystem === "imperial" ? "imperial" : "metric";
          memory.defaultUnitSystem = ["metric","imperial"].includes(saved.defaultUnitSystem) ? saved.defaultUnitSystem : "original";
          memory.selections = saved.selections.filter(item => item && typeof item.id === "string" && Array.isArray(item.ingredients)).map(item => snapshot(item,item.servings));
          memory.generated = typeof saved.generated === "string" ? saved.generated : "";
          memory.items = Array.isArray(saved.items) ? saved.items.filter(item => item && typeof item.id === "string" && typeof item.name === "string" && typeof item.quantity === "string" && Array.isArray(item.sources)).map(item => ({
            id:item.id, name:item.name, quantity:item.quantity, checked:item.checked === true,
            warning:typeof item.warning === "string" ? item.warning : "",
            sources:item.sources.filter(source => source && typeof source.title === "string").map(source => ({title:source.title, quantity:String(source.quantity ?? ""), note:String(source.note ?? "")}))
          })) : [];
        }
      } catch { readError = true; }
    }
    if(guestRecipeIds) {
      const selections = memory.selections.filter(recipe => guestRecipeIds.has(recipe.id));
      if(selections.length !== memory.selections.length) {
        memory = generatedState([],selections,memory.items,shoppingSystem(memory));
        try { save(memory); } catch { /* The restricted list is still available in memory. */ }
      }
    }
    return JSON.parse(JSON.stringify(memory));
  }
  function save(state) {
    localStorage.setItem(key,JSON.stringify(state));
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
  function generate(recipes,selections,unitSystem = "metric",days = []) {
    const plan = currentPlan(recipes,selections);
    const groups = new Map();
    for(const [index,recipe] of plan.entries()) {
      const scale = recipe.baseServings ? recipe.servings / recipe.baseServings : 1;
      for(const [ingredientIndex,ingredient] of recipe.ingredients.entries()) {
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
      id:group.id,name:group.name,quantity:group.dimension ? RecipeUnits.formatShoppingAmount(group.amount,group.dimension,unitSystem,{ingredient:group.name,sourceUnits:group.sourceUnits}) : group.quantity || "As needed",
      sources:group.sources,warning:group.warning,checked:false,
      ...(group.days && {days:[...group.days]})
    })).sort((a,b) => a.name.localeCompare(b.name) || a.quantity.localeCompare(b.quantity));
  }
  function generatedState(recipes,selections,previous,unitSystem = "metric") {
    const plan = currentPlan(recipes,selections);
    const checks = new Map(previous.map(item => [item.id,item]));
    const items = generate(recipes,plan).map(item => {
      const previous = checks.get(item.id);
      const unchanged = previous && (previous.quantity === item.quantity || sameDisplayedAmount(previous.quantity,item.quantity,item.name));
      return {...item,checked:previous?.checked === true && unchanged};
    });
    return {selections:plan,items,generated:signature(plan),unitSystem,defaultUnitSystem:RecipeUnits.defaultSystem()};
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
    save(generatedState([],state.selections,state.items,shoppingSystem(state)));
  }
  function hasRecipe(recipe,servings = RecipeUnits.recipeServings(recipe)) {
    const selected = snapshot(recipe,servings);
    return getState().selections.some(selection => selection.id === selected.id && JSON.stringify(selection) === JSON.stringify(selected));
  }
  function shoppingSystem(state) {
    return state.defaultUnitSystem === RecipeUnits.defaultSystem() ? state.unitSystem : defaultShoppingSystem();
  }
  function resetUnitsToDefault() {
    save({...getState(),unitSystem:defaultShoppingSystem(),defaultUnitSystem:RecipeUnits.defaultSystem()});
  }
  function setUnitSystem(unitSystem) {
    if(unitSystem !== "metric" && unitSystem !== "imperial") throw new RangeError("Unknown shopping units");
    save({...getState(),unitSystem,defaultUnitSystem:RecipeUnits.defaultSystem()});
  }
  function displayItems(state) {
    const checks = new Map(state.items.map(item => [item.id,item.checked]));
    const items = generate([],state.selections,shoppingSystem(state),state.days);
    if(state.sortBy === "date") {
      // Keep same-day items alphabetical and put undated items last.
      const priority = item => item.days?.[0].number ?? Infinity;
      items.sort((a,b) => priority(a) - priority(b));
    }
    return items.map(item => ({...item,checked:checks.get(item.id) === true}));
  }
  function sync(recipes) {
    const state = getState();
    const plan = currentPlan(recipes,state.selections);
    const defaultsChanged = state.defaultUnitSystem !== RecipeUnits.defaultSystem();
    if(!defaultsChanged && (signature(plan) === state.generated || (!plan.length && !state.items.length))) return state;
    const updated = generatedState(recipes,plan,state.items,shoppingSystem(state));
    save(updated);
    return updated;
  }
  function listText(state = getState(),showDays = false) {
    const text = displayItems(state).filter(item => !item.checked).map(item =>
      `${item.name} — ${item.quantity}${showDays && item.days ? " · "+item.days.map(day => day.label).join(", ") : ""}`).join("\n");
    return Forms.displayText(text);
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
    return `<li class="shopping-item">
      <label class="shopping-item-label">
        <input type="checkbox" data-shopping-check="${index}" data-shopping-item-id="${escape(item.id)}" ${item.checked ? "checked" : ""}><span>
          <strong>${Forms.escapeDisplayText(item.name)}</strong> <span class="shopping-item-quantity">${Forms.escapeDisplayText(item.quantity)}</span>
          <small class="shopping-item-warning"${item.warning ? "" : " hidden"}>${Forms.escapeDisplayText(item.warning)}</small>
          <small class="shopping-item-sources">${Forms.escapeDisplayText(sourceText(item))}</small>
        </span>
        ${item.days ? `<small class="shopping-item-days">${item.days.map(day => renderDay(day)).join(" ")}</small>` : ""}
      </label>
    </li>`;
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
    return `${items.filter(item => item.checked).length} of ${items.length} picked up`;
  }
  function renderChecklist(state,title,syncError = false,fixed = false) {
    const items = displayItems(state);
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
            <button class="button button-ghost" type="button" id="shopping-print" ${items.length ? "" : "disabled"}>Print</button>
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
          ${renderList(items,state.sortBy)}
          ${items.length ? "" : `<p class="shopping-empty">${state.selections.length ? "No ingredients to shop for." : "Search for a recipe to start your list."}</p>`}
          <textarea class="input shopping-copy-fallback" id="shopping-copy-fallback" aria-label="Shopping list to copy" readonly hidden></textarea>
        </section>`;
  }
  function render(recipes = []) {
    let state = getState(), syncError = false;
    try { state = sync(recipes); } catch { syncError = true; }
    const plan = currentPlan(recipes,state.selections);
    return `<main class="main shopping-page" id="shopping-page">
      <header class="shopping-heading"><h1 class="page-title-art"><img src="assets/shopping-list.webp" alt="Shopping list"></h1></header>
      ${readError ? `<p class="shopping-warning" role="status">Your saved list could not be read. Browser storage may be unavailable.</p>` : ""}
      <div class="shopping-layout">
        <section class="card shopping-recipes" aria-labelledby="shopping-recipes-heading">
          <h2 id="shopping-recipes-heading">Recipes</h2>
          <label class="sr-only" for="shopping-search">Search recipes to add</label>
          <input class="input" id="shopping-search" type="search" placeholder="Search recipes to add" autocomplete="off">
          <p class="shopping-search-status" id="shopping-search-status" role="status"></p>
          <ul class="shopping-search-results" id="shopping-search-results" aria-label="Recipe search results" role="list" hidden></ul>
          ${plan.length ? `<ul class="shopping-selected" aria-label="Selected recipes" role="list">${plan.map(recipe => `<li class="shopping-recipe">
            <strong>${Forms.escapeDisplayText(recipe.title)}</strong>
            ${recipe.baseServings ? `<label class="shopping-recipe-controls">Servings<input class="input" data-shopping-servings="${escape(recipe.id)}" aria-label="Servings for ${Forms.escapeDisplayText(recipe.title)}" type="number" min="1" max="1000000" step="1" value="${recipe.servings}" required></label>` : `<small class="shopping-recipe-controls">Original amounts</small>`}
            <button type="button" class="button button-ghost shopping-recipe-action" data-shopping-remove="${escape(recipe.id)}" aria-label="Remove ${Forms.escapeDisplayText(recipe.title)}">Remove</button>
          </li>`).join("")}</ul>` : ""}
        </section>
        ${renderChecklist(state,"Your list",syncError)}
      </div>
    </main>`;
  }
  function bind(recipes = [],{toast = () => {},onChange = () => {}} = {}) {
    const page = document.getElementById("shopping-page");
    if(!page) return;
    const search = page.querySelector("#shopping-search");
    const searchResults = page.querySelector("#shopping-search-results");
    const searchStatus = page.querySelector("#shopping-search-status");
    const recipeToggle = page.querySelector("#shopping-show-recipes");
    const selectedIds = new Set(getState().selections.map(recipe => recipe.id));
    const available = [...new Map(recipes.map(recipe => [String(recipe.id),recipe])).values()]
      .filter(recipe => !selectedIds.has(String(recipe.id)))
      .sort((a,b) => a.title.localeCompare(b.title));
    const {checklist,refreshProgress,update} = bindChecklist(page,{toast,onChange,redraw,read:getState,write:save});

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
      const items = displayItems(getState());
      if(checklist.children.length !== items.length) checklist.innerHTML = items.map(renderItem).join("");
      else items.forEach((item,index) => {
        // A serving edit can commit when the user presses a checklist row.
        // Keep its elements in place so the click can finish.
        const row = checklist.children[index];
        const check = row.querySelector("[data-shopping-check]");
        const warning = row.querySelector(".shopping-item-warning");
        check.dataset.shoppingItemId = item.id;
        check.checked = item.checked;
        row.querySelector("strong").textContent = Forms.displayText(item.name);
        row.querySelector(".shopping-item-quantity").textContent = Forms.displayText(item.quantity);
        row.querySelector(".shopping-item-sources").textContent = Forms.displayText(sourceText(item));
        warning.textContent = Forms.displayText(item.warning);
        warning.hidden = !item.warning;
      });
      refreshProgress(items);
      onChange();
    }

    function redraw(focus) {
      const query = search.value;
      const showRecipes = recipeToggle.checked;
      page.outerHTML = render(recipes);
      document.getElementById("shopping-search").value = query;
      document.getElementById("shopping-show-recipes").checked = showRecipes;
      bind(recipes,{toast,onChange});
      if(focus) document.querySelector(focus)?.focus();
      onChange();
    }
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
        save(generatedState(recipes,state.selections,state.items,shoppingSystem(state)));
      },() => redraw("#shopping-search"));
    }));
    page.querySelectorAll("[data-shopping-servings]").forEach(input => input.addEventListener("change",() => {
      const servings = RecipeUnits.servingCount(input.value);
      if(!input.reportValidity() || !servings) return;
      const state = getState();
      const recipe = state.selections.find(recipe => recipe.id === input.dataset.shoppingServings);
      const previousServings = recipe.servings;
      recipe.servings = servings;
      if(!update(() => save(generatedState(recipes,state.selections,state.items,shoppingSystem(state))),refreshAmounts)) input.value = previousServings;
    }));
    page.querySelector("#shopping-clear").addEventListener("click",() => {
      if(confirm("Clear your shopping list and selected recipes?")) update(() => save(blank(getState().unitSystem)),() => {
        search.value = "";
        redraw("#shopping-search");
      });
    });
  }
  function bindChecklist(page,{toast,onChange,redraw,read,write}) {
    const checklist = page.querySelector(".shopping-items");
    const progress = page.querySelector(".shopping-progress");
    const copyButton = page.querySelector("#shopping-copy");
    const copyFallback = page.querySelector("#shopping-copy-fallback");

    function refreshProgress(items) {
      progress.textContent = progressText(items);
      copyButton.disabled = items.every(item => item.checked);
      copyFallback.hidden = true;
    }

    function update(action,finish) {
      try { action(); }
      catch {
        toast("Could not save your shopping list. Check that browser storage is available.");
        return false;
      }
      finish();
      return true;
    }
    checklist.addEventListener("change",event => {
      const input = event.target;
      if(!input.matches("[data-shopping-check]")) return;
      if(!update(() => {
        const state = read();
        const item = state.items.find(item => item.id === input.dataset.shoppingItemId);
        if(item) item.checked = input.checked;
        write(state);
      },() => {
        refreshProgress(read().items);
        onChange();
      })) input.checked = !input.checked;
    });
    page.querySelector("#shopping-unit-toggle").addEventListener("click",() => {
      const state = read();
      const unitSystem = shoppingSystem(state) === "metric" ? "imperial" : "metric";
      update(() => write({...state,unitSystem,defaultUnitSystem:RecipeUnits.defaultSystem()}),() => redraw("#shopping-unit-toggle"));
    });
    const sort = page.querySelector("#shopping-sort");
    sort?.addEventListener("change",() => {
      const state = read();
      if(!update(() => write({...state,sortBy:sort.value}),() => redraw("#shopping-sort"))) sort.value = state.sortBy;
    });
    copyButton.addEventListener("click",async () => {
      const showDays = page.querySelector("#shopping-show-days")?.checked;
      const text = listText(read(),showDays);
      if(!text) return;
      try {
        await navigator.clipboard.writeText(text);
        copyFallback.hidden = true;
        toast("Shopping list copied");
      } catch {
        const remaining = listText(read(),showDays);
        if(!page.isConnected || !remaining) return;
        copyFallback.value = remaining;
        copyFallback.hidden = false;
        copyFallback.focus();
        copyFallback.select();
        toast("Select and copy the list below.");
      }
    });
    page.querySelector("#shopping-print").addEventListener("click",() => window.print());
    return {checklist,refreshProgress,update};
  }

  function showPlanList(page,plan,meals,toast,backToPlan) {
    const storageKey = `${key}.plan.${plan.id}`;
    let saved;
    try { saved = JSON.parse(localStorage.getItem(storageKey)); }
    catch { toast("Could not read the checks for this plan."); }
    const previous = Array.isArray(saved?.items) ? saved.items.filter(item => item && typeof item.quantity === "string") : [];
    const selections = meals.map(({recipe}) => snapshot(recipe,RecipeUnits.recipeServings(recipe)));
    const units = saved && ["metric","imperial"].includes(saved.unitSystem) ? shoppingSystem(saved) : defaultShoppingSystem();
    const sortBy = saved?.sortBy === "date" ? "date" : "name";
    const days = meals.map(meal => ({number:meal.dayNumber,label:meal.day,date:meal.start}));
    let state = {...generatedState([],selections,previous,units),days,sortBy};
    function write(next) {
      const items = next.items.filter(item => item.checked).map(({id,quantity,checked}) => ({id,quantity,checked}));
      localStorage.setItem(storageKey,JSON.stringify({items,unitSystem:next.unitSystem,defaultUnitSystem:next.defaultUnitSystem,sortBy:next.sortBy}));
      state = next;
    }
    function redraw(focus) {
      const showRecipes = page.querySelector("#shopping-show-recipes")?.checked || false;
      const showDays = page.querySelector("#shopping-show-days")?.checked || false;
      page.innerHTML = renderChecklist(state,plan.name || "Plan shopping list",false,true);
      page.querySelector("#back-to-plan").onclick = backToPlan;
      page.querySelector("#shopping-show-recipes").checked = showRecipes;
      page.querySelector("#shopping-show-days").checked = showDays;
      bindChecklist(page,{toast,onChange:() => {},redraw,read:() => structuredClone(state),write});
      if(focus) page.querySelector(focus)?.focus();
    }
    redraw();
  }
  return {render,bind,showPlanList,setGuestCollection,setGuestRecipes,setRecipe,hasRecipe,setUnitSystem,resetUnitsToDefault,getState,generate,listText};
})();
