const ShoppingList = (() => {
  const KEY = "lecoookboook.shopping-list.v1";
  const escape = value => Forms.escapeHtml(value);
  const defaultShoppingSystem = () => RecipeUnits.defaultSystem() === "imperial" ? "imperial" : "metric";
  const blank = (unitSystem = defaultShoppingSystem()) => ({selections:[], items:[], generated:"", unitSystem, defaultUnitSystem:RecipeUnits.defaultSystem()});
  let memory = null, readError = false;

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
        const saved = JSON.parse(localStorage.getItem(KEY) || "null");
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
    return JSON.parse(JSON.stringify(memory));
  }
  function save(state) {
    localStorage.setItem(KEY,JSON.stringify(state));
    memory = state;
    readError = false;
  }
  function signature(selections) {
    return JSON.stringify({version:4,selections});
  }
  function currentPlan(recipes,selections) {
    const byId = new Map(recipes.map(recipe => [recipe.id,recipe]));
    return selections.map(selection => snapshot(byId.get(selection.id) || selection,selection.servings));
  }
  function measure(quantity, name) {
    const raw = String(quantity ?? "").trim();
    // Ranges, package sizes and descriptive amounts retain their complete text.
    // In particular, a range must never be treated as its lower endpoint.
    if(!/^(?:(?:\d+\s+)?\d+\s*[\/⁄]\s*\d+|(?:\d+\s*)?[¼½¾⅓⅔⅛⅜⅝⅞]|\d+(?:[.,]\d+)?|[.,]\d+)\s*(?:[a-z][a-z.\s]*)?$/i.test(raw)) return null;
    const info = Inventory.ingredientInfo(name);
    return RecipeUnits.ingredientAmount(raw,name,info.unit);
  }
  function generate(recipes,selections,unitSystem = "metric") {
    const plan = currentPlan(recipes,selections);
    const groups = new Map();
    for(const recipe of plan) {
      const scale = recipe.baseServings ? recipe.servings / recipe.baseServings : 1;
      for(const [ingredientIndex,ingredient] of recipe.ingredients.entries()) {
        const parsed = measure(ingredient.quantity,ingredient.name);
        const info = Inventory.ingredientInfo(ingredient.name);
        const quantity = String(RecipeUnits.formatShoppingQuantity(ingredient.quantity,unitSystem,scale,ingredient) ?? "").trim();
        const originalQuantity = String(RecipeUnits.formatQuantity(ingredient.quantity,"original",scale) ?? "").trim();
        const safe = parsed && Number.isFinite(parsed.amount * scale);
        const dimension = parsed?.dimension === "count:tin" ? "count:can" : parsed?.dimension;
        const id = JSON.stringify([info.id || ingredient.name.toLowerCase(),safe ? dimension : "text",safe ? "" : [recipe.id,ingredientIndex,originalQuantity]]);
        const note = !safe && scale !== 1 ? `Check amount for ${recipe.servings} servings` : "";
        if(!groups.has(id)) groups.set(id,{id,name:info.name || ingredient.name,amount:0,dimension:safe ? dimension : null,quantity,sourceUnits:[],sources:[],warning:"",checked:false});
        const group = groups.get(id);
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
      sources:group.sources,warning:group.warning,checked:false
    })).sort((a,b) => a.name.localeCompare(b.name) || a.quantity.localeCompare(b.quantity));
  }
  function generatedState(recipes,selections,previous,unitSystem = "metric") {
    const plan = currentPlan(recipes,selections);
    const checks = new Map(previous.map(item => [item.id,item]));
    const items = generate(recipes,plan).map(item => {
      const previous = checks.get(item.id);
      // Display rules may change while the underlying amount stays the same,
      // for example a saved 4.93 mL of pepper now shown as 1 tsp. Compare the
      // normalized measures at display precision before clearing a checkmark.
      const before = previous && measure(previous.quantity,item.name);
      const after = measure(item.quantity,item.name);
      const unchanged = previous?.quantity === item.quantity || Boolean(before && after && before.dimension === after.dimension &&
        RecipeUnits.formatShoppingAmount(before.amount,before.dimension,"metric") === RecipeUnits.formatShoppingAmount(after.amount,after.dimension,"metric"));
      return {...item,checked:previous?.checked === true && unchanged};
    });
    return {selections:plan,items,generated:signature(plan),unitSystem,defaultUnitSystem:RecipeUnits.defaultSystem()};
  }
  function setRecipe(recipe,servings = RecipeUnits.recipeServings(recipe)) {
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
    return generate([],state.selections,shoppingSystem(state)).map(item => ({...item,checked:checks.get(item.id) === true}));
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
  function listText(state = getState()) {
    const recipes = state.selections.map(recipe => `${recipe.title}${recipe.servings ? ` (${recipe.servings} servings)` : ""}`);
    return ["Shopping list",recipes.length ? `Recipes: ${recipes.join(", ")}` : "","",...displayItems(state).map(item =>
      `${item.checked ? "[x]" : "[ ]"} ${item.name} — ${item.quantity}${item.warning ? ` (${item.sources.filter(source => source.note).map(source => source.note).join("; ")})` : ""}`
    )].join("\n");
  }
  function render(recipes = []) {
    let state = getState(), syncError = false;
    try { state = sync(recipes); } catch { syncError = true; }
    const plan = currentPlan(recipes,state.selections);
    const selected = new Map(plan.map(recipe => [recipe.id,recipe]));
    const available = new Map(recipes.map(recipe => [recipe.id,recipe]));
    for(const recipe of plan) if(!available.has(recipe.id)) available.set(recipe.id,recipe);
    const items = displayItems(state);
    const unitSystem = shoppingSystem(state);
    const checked = items.filter(item => item.checked).length;
    return `<main class="main shopping-page" id="shopping-page">
      <header class="shopping-heading"><h1>Shopping list</h1><p>Choose recipes and servings to combine what you need for your next shop.</p></header>
      ${readError ? `<p class="shopping-warning" role="status">Your saved list could not be read. Browser storage may be unavailable.</p>` : ""}
      <div class="shopping-layout">
        <section class="card shopping-recipes" aria-labelledby="shopping-recipes-heading">
          <div class="shopping-toolbar"><h2 id="shopping-recipes-heading">Choose recipes</h2></div>
          <div class="shopping-recipe-options">${[...available.values()].sort((a,b) => a.title.localeCompare(b.title)).map((recipe,index) => {
            const selection = selected.get(recipe.id);
            const base = RecipeUnits.servingCount(recipe.servings ?? recipe.baseServings);
            const servings = selection?.servings || RecipeUnits.recipeServings(recipe);
            return `<div class="shopping-recipe">
              <label class="shopping-recipe-label"><input type="checkbox" id="shopping-select-${index}" data-shopping-recipe="${escape(recipe.id)}" ${selection ? "checked" : ""}><span>${escape(recipe.title)}</span></label>
              ${base ? `<label class="shopping-recipe-controls" for="shopping-servings-${index}"><span>Servings</span><input class="input" id="shopping-servings-${index}" data-shopping-servings="${escape(recipe.id)}" type="number" min="1" max="1000000" step="1" value="${servings}" ${selection ? "" : "disabled"}></label>` : `<small class="shopping-recipe-controls">Original amounts</small>`}
            </div>`;
          }).join("") || `<p class="shopping-empty">Add a recipe to start your shopping list.</p>`}</div>
        </section>
        <section class="card shopping-list-card" aria-labelledby="shopping-list-heading">
          <div class="shopping-list-heading">
            <div><h2 id="shopping-list-heading" tabindex="-1">Your list</h2><span class="shopping-progress" aria-live="polite">${checked} of ${items.length} picked up</span></div>
            <div class="shopping-unit-control"><span class="${unitSystem === "metric" ? "is-active" : ""}" aria-hidden="true">Metric</span><button type="button" class="shopping-unit-toggle" id="shopping-unit-toggle" role="switch" aria-label="Use imperial units" aria-checked="${unitSystem === "imperial"}"><span class="shopping-unit-track" aria-hidden="true"><span class="shopping-unit-thumb"></span></span></button><span class="${unitSystem === "imperial" ? "is-active" : ""}" aria-hidden="true">Imperial</span></div>
          </div>
          ${syncError ? `<p class="shopping-warning" role="alert">Could not update your shopping list. Check that browser storage is available.</p>` : ""}
          <div class="shopping-actions"><button class="button button-ghost" type="button" id="shopping-copy" ${state.items.length ? "" : "disabled"}>Copy list</button><button class="button button-ghost" type="button" id="shopping-print" ${state.items.length ? "" : "disabled"}>Print</button><button class="button button-ghost" type="button" id="shopping-clear" ${state.items.length || plan.length ? "" : "disabled"}>Clear list</button></div>
          <ul class="shopping-items" role="list">${items.map((item,index) => `<li class="shopping-item${item.checked ? " shopping-item-checked" : ""}">
            <label class="shopping-item-label"><input type="checkbox" data-shopping-check="${index}" data-shopping-item-id="${escape(item.id)}" ${item.checked ? "checked" : ""}><span><strong>${escape(item.name)}</strong><span class="shopping-item-quantity">${escape(item.quantity)}</span>${item.warning ? `<small class="shopping-warning">${escape(item.warning)}</small>` : ""}<small class="shopping-item-sources">${item.sources.map(source => `${escape(source.title)}: ${escape(source.quantity)}${source.note ? ` (${escape(source.note)})` : ""}`).join(" · ")}</small></span></label>
          </li>`).join("")}</ul>
          ${items.length ? "" : `<div class="shopping-empty"><h3>Ready for your next shop</h3><p>Select recipes and adjust servings to build your list.</p></div>`}
          <textarea class="input shopping-copy-fallback" id="shopping-copy-fallback" aria-label="Shopping list to copy" readonly hidden></textarea>
        </section>
      </div>
    </main>`;
  }
  function bind(recipes = [],{toast = () => {},onChange = () => {}} = {}) {
    const page = document.getElementById("shopping-page");
    if(!page) return;
    function redraw(focus) {
      page.outerHTML = render(recipes);
      bind(recipes,{toast,onChange});
      if(focus) document.querySelector(focus)?.focus();
      onChange();
    }
    function update(action,focus) {
      try { action(); redraw(focus); return true; }
      catch { toast("Could not save your shopping list. Check that browser storage is available."); redraw(focus); return false; }
    }
    page.querySelectorAll("[data-shopping-recipe]").forEach(input => input.addEventListener("change",() => {
      update(() => {
        const state = getState();
        state.selections = state.selections.filter(recipe => recipe.id !== input.dataset.shoppingRecipe);
        if(input.checked) {
          const recipe = recipes.find(recipe => recipe.id === input.dataset.shoppingRecipe) || getState().selections.find(recipe => recipe.id === input.dataset.shoppingRecipe);
          if(recipe) state.selections.push(snapshot(recipe,RecipeUnits.recipeServings(recipe)));
        }
        save(generatedState(recipes,state.selections,state.items,shoppingSystem(state)));
      },`#${input.id}`);
    }));
    page.querySelectorAll("[data-shopping-servings]").forEach(input => input.addEventListener("change",() => {
      if(!input.reportValidity() || !RecipeUnits.servingCount(input.value)) return;
      update(() => {
        const state = getState();
        const recipe = state.selections.find(recipe => recipe.id === input.dataset.shoppingServings);
        if(recipe) recipe.servings = RecipeUnits.servingCount(input.value);
        save(generatedState(recipes,state.selections,state.items,shoppingSystem(state)));
      },`#${input.id}`);
    }));
    page.querySelectorAll("[data-shopping-check]").forEach(input => input.addEventListener("change",() => {
      update(() => {
        const state = getState();
        const item = state.items.find(item => item.id === input.dataset.shoppingItemId);
        if(item) item.checked = input.checked;
        save(state);
      },`[data-shopping-check="${input.dataset.shoppingCheck}"]`);
    }));
    page.querySelector("#shopping-unit-toggle").addEventListener("click",() => {
      update(() => setUnitSystem(shoppingSystem(getState()) === "metric" ? "imperial" : "metric"),"#shopping-unit-toggle");
    });
    page.querySelector("#shopping-clear").addEventListener("click",() => {
      if(confirm("Clear your shopping list and selected recipes?")) update(() => save(blank(getState().unitSystem)),"#shopping-recipes-heading");
    });
    page.querySelector("#shopping-copy").addEventListener("click",async () => {
      try {
        await navigator.clipboard.writeText(listText());
        toast("Shopping list copied");
      } catch {
        const field = document.getElementById("shopping-copy-fallback");
        if(!field) return;
        field.value = listText(); field.hidden = false; field.focus(); field.select();
        toast("Select and copy the list below.");
      }
    });
    page.querySelector("#shopping-print").addEventListener("click",() => window.print());
  }
  return {render,bind,setRecipe,hasRecipe,setUnitSystem,resetUnitsToDefault,getState,generate,listText};
})();
