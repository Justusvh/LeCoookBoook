const PantryView = (() => {
  const escape = value => Forms.escapeHtml(value);

  function unitOptions(value, canChoose = () => true) {
    return Inventory.pantryUnits.map(group => {
      const options = group.options.filter(option => canChoose(option.value));
      return options.length ? `<optgroup label="${escape(group.label)}">${options.map(option =>
        `<option value="${escape(option.value)}"${option.value === value ? " selected" : ""}>${escape(option.label)}</option>`
      ).join("")}</optgroup>` : "";
    }).join("");
  }

  function categoryOptions() {
    return Inventory.categories.map(category =>
      `<option value="${escape(category.id)}"${category.id === "other" ? " selected" : ""}>${escape(category.label)}</option>`
    ).join("");
  }

  function ingredientSuggestions(recipes) {
    const suggestions = new Map(Inventory.ingredients.map(item => [item.id, item]));
    for (const recipe of recipes) {
      for (const ingredient of recipe.ingredients || []) {
        const info = Inventory.recipeIngredientInfo(ingredient.name, ingredient.quantity);
        if (!info.id || suggestions.has(info.id)) continue;
        suggestions.set(info.id, info);
      }
    }
    return suggestions;
  }

  function ingredientOptions(suggestions) {
    return Array.from(suggestions.values()).sort((a, b) => a.name.localeCompare(b.name))
      .map(item => `<option value="${escape(item.name)}"></option>`).join("");
  }

  function render(recipes = []) {
    const suggestions = ingredientSuggestions(recipes);
    for (const item of Inventory.getPantry().items) suggestions.set(item.id, item);
    return `<main class="main pantry-page">
      <header class="pantry-heading">
        <h1>Pantry</h1>
        <p>Changes save automatically in this browser.</p>
      </header>
      <div class="pantry-layout">
        <section class="card pantry-add" aria-labelledby="pantry-add-heading">
          <h2 id="pantry-add-heading">Add ingredient</h2>
          <form id="pantry-add-form">
            <label for="pantry-add-name">Ingredient</label>
            <input id="pantry-add-name" class="input" type="text" list="pantry-suggestions" placeholder="e.g. Chicken" required maxlength="100">
            <datalist id="pantry-suggestions">${ingredientOptions(suggestions)}</datalist>
            <div class="pantry-measure-fields">
              <label>Amount (optional)
                <input id="pantry-add-amount" class="input" type="number" min="0" step="any" inputmode="decimal" placeholder="On hand">
              </label>
              <label>Unit
                <select id="pantry-add-unit" class="input">${unitOptions("each")}</select>
              </label>
            </div>
            <label for="pantry-add-category">Category</label>
            <select id="pantry-add-category" class="input">${categoryOptions()}</select>
            <p class="pantry-help">Blank means on hand. Zero means out of stock.</p>
            <button type="submit" class="button button-primary">Add to pantry</button>
            <p class="pantry-status" id="pantry-add-status" role="status"></p>
          </form>
        </section>
        <section class="card pantry-stock" aria-labelledby="pantry-stock-heading">
          <div class="pantry-stock-heading">
            <h2 id="pantry-stock-heading">Ingredients</h2>
            <div class="pantry-stock-controls">
              <input id="pantry-search" class="input" type="search" aria-label="Find in pantry" placeholder="Find in pantry…">
              <select id="pantry-stock-filter" class="input" aria-label="Filter by stock">
                <option value="all">All stock</option>
                <option value="on-hand">On hand</option>
                <option value="empty">Out of stock</option>
              </select>
            </div>
          </div>
          <div id="pantry-items"></div>
          <p class="pantry-empty" id="pantry-empty" hidden></p>
          <p class="pantry-status" id="pantry-status" role="status"></p>
        </section>
      </div>
    </main>`;
  }

  function pantryRow(item) {
    const name = escape(item.name);
    const empty = item.quantity === 0;
    return `<li class="pantry-item" data-id="${escape(item.id)}" data-empty="${empty}" data-item-name="${name}">
      <div class="pantry-item-name">
        <span>${name}</span>
        <small class="pantry-item-empty" data-pantry-empty-label ${empty ? "" : "hidden"}>Out of stock</small>
      </div>
      <label class="pantry-item-amount">Amount
        <input class="input" type="number" min="0" step="any" inputmode="decimal" data-pantry-amount
          aria-label="Amount of ${name}" placeholder="On hand" value="${escape(item.quantity ?? "")}">
      </label>
      <label class="pantry-item-unit">Unit
        <select class="input" data-pantry-unit aria-label="Unit for ${name}">${unitOptions(item.unit)}</select>
      </label>
      <div class="pantry-item-actions">
        <button type="button" class="button button-ghost pantry-stock-action" data-pantry-stock-action="restock" aria-label="I have this ingredient, ${name}" ${empty ? "" : "hidden"}>I have this</button>
        <button type="button" class="button button-ghost pantry-stock-action" data-pantry-stock-action="empty" aria-label="Mark empty, ${name}" ${empty ? "hidden" : ""}>Mark empty</button>
        <button type="button" class="icon-button pantry-remove" data-pantry-remove aria-label="Delete ${name} from pantry" title="Delete from pantry">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
            <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/>
          </svg>
        </button>
      </div>
    </li>`;
  }

  function bind(recipes = []) {
    const form = document.getElementById("pantry-add-form");
    const name = document.getElementById("pantry-add-name");
    const amount = document.getElementById("pantry-add-amount");
    const unit = document.getElementById("pantry-add-unit");
    const category = document.getElementById("pantry-add-category");
    const search = document.getElementById("pantry-search");
    const stockFilter = document.getElementById("pantry-stock-filter");
    const datalist = document.getElementById("pantry-suggestions");
    const list = document.getElementById("pantry-items");
    const emptyMessage = document.getElementById("pantry-empty");
    const addStatus = document.getElementById("pantry-add-status");
    const status = document.getElementById("pantry-status");
    const suggestions = ingredientSuggestions(recipes);
    let suggestedId = "";

    function showStatus(region, message, error = false) {
      if (region.textContent !== message) region.textContent = message;
      region.classList.toggle("pantry-warning", error);
    }

    function applyFilters() {
      const query = search.value.trim().toLowerCase();
      let total = 0;
      let visible = 0;
      for (const group of list.querySelectorAll(".pantry-group")) {
        let showGroup = false;
        for (const row of group.querySelectorAll(".pantry-item")) {
          total++;
          const matchesStock = stockFilter.value === "all" ||
            (row.dataset.empty === "true" ? stockFilter.value === "empty" : stockFilter.value === "on-hand");
          row.hidden = !matchesStock || !row.dataset.itemName.toLowerCase().includes(query);
          if (!row.hidden) {
            showGroup = true;
            visible++;
          }
        }
        group.hidden = !showGroup;
      }
      emptyMessage.hidden = visible > 0;
      emptyMessage.textContent = total ? "No pantry ingredients match." : "Your pantry is empty. Add an ingredient to get started.";
    }

    function drawList() {
      const {items} = Inventory.getPantry();
      const savedSuggestions = new Map(suggestions);
      for (const item of items) savedSuggestions.set(item.id, item);
      datalist.innerHTML = ingredientOptions(savedSuggestions);
      list.innerHTML = Inventory.categories.map(group => {
        const rows = items.filter(item => item.category === group.id)
          .sort((a, b) => a.name.localeCompare(b.name));
        return rows.length ? `<div class="pantry-group">
          <h3>${escape(group.label)}</h3>
          <ul role="list">${rows.map(pantryRow).join("")}</ul>
        </div>` : "";
      }).join("");
      applyFilters();
    }

    function quantityValue(input) {
      if (input.validity.badInput || (input.value && (!Number.isFinite(input.valueAsNumber) || input.valueAsNumber < 0))) {
        throw new Error("Enter zero or more, or leave the amount blank to mark it on hand.");
      }
      return input.value === "" ? null : input.valueAsNumber;
    }

    function findItem(field) {
      const id = field.closest(".pantry-item")?.dataset.id;
      return id && Inventory.getPantry().items.find(item => item.id === id);
    }

    function syncStockState(row, item) {
      const empty = item.quantity === 0;
      row.dataset.empty = String(empty);
      row.querySelector("[data-pantry-empty-label]").hidden = !empty;
      row.querySelector('[data-pantry-stock-action="restock"]').hidden = !empty;
      row.querySelector('[data-pantry-stock-action="empty"]').hidden = empty;
      applyFilters();
    }

    function saveAmount(input, final) {
      const item = findItem(input);
      if (!item) return;
      try {
        const quantity = quantityValue(input);
        const updated = quantity === item.quantity ? item : Inventory.updatePantryItem(item.id, {quantity});
        if (quantity !== item.quantity) showStatus(status, `Updated ${item.name}.`);
        if (final) syncStockState(input.closest(".pantry-item"), updated);
      } catch (error) {
        if (!final) return;
        input.value = item.quantity ?? "";
        syncStockState(input.closest(".pantry-item"), item);
        const message = pantryError(error);
        showStatus(status, message, true);
        App.toast(message);
      }
    }

    name.addEventListener("input", () => {
      showStatus(addStatus, "");
      const info = Inventory.ingredientInfo(name.value);
      if (info.id === suggestedId) return;
      suggestedId = info.id;
      const saved = Inventory.getPantry().items.find(item => item.id === info.id);
      const suggestion = saved || suggestions.get(info.id) || info;
      unit.value = suggestion.unit;
      category.value = suggestion.category;
    });

    form.addEventListener("submit", event => {
      event.preventDefault();
      const info = Inventory.ingredientInfo(name.value, unit.value);
      if (!info.id) {
        showStatus(addStatus, "Enter an ingredient name.", true);
        name.focus();
        return;
      }
      const saved = Inventory.getPantry().items.find(item => item.id === info.id);
      if (saved && saved.quantity !== 0) {
        showStatus(addStatus, `${info.name} is already on hand. You can update its amount in the pantry list.`, true);
        return;
      }
      try {
        const quantity = quantityValue(amount);
        Inventory.addPantryItem(saved?.name ?? info.name, {category:category.value, quantity, unit:unit.value});
      } catch (error) {
        showStatus(addStatus, pantryError(error), true);
        return;
      }
      form.reset();
      suggestedId = "";
      search.value = "";
      stockFilter.value = "all";
      drawList();
      showStatus(addStatus, saved ? `Updated ${saved.name}.` : `Added ${info.name}.`);
      name.focus();
    });

    search.addEventListener("input", applyFilters);
    stockFilter.addEventListener("change", applyFilters);
    list.addEventListener("input", event => {
      if (event.target.matches("[data-pantry-amount]")) saveAmount(event.target, false);
    });
    list.addEventListener("change", event => {
      const field = event.target;
      if (field.matches("[data-pantry-amount]")) {
        saveAmount(field, true);
        return;
      }
      if (!field.matches("[data-pantry-unit]")) return;
      const item = findItem(field);
      if (!item) return;
      const input = field.closest(".pantry-item").querySelector("[data-pantry-amount]");
      try {
        let quantity = quantityValue(input);
        let resetAmount = false;
        if (quantity !== null && quantity !== 0) {
          const previousAmount = RecipeUnits.convertibleAmount(quantity, item.unit);
          const selectedUnit = RecipeUnits.convertibleAmount(1, field.value);
          resetAmount = !previousAmount || !selectedUnit || previousAmount.dimension !== selectedUnit.dimension;
          quantity = resetAmount ? null : Number((previousAmount.amount / selectedUnit.amount).toPrecision(8));
        }
        const updated = Inventory.updatePantryItem(item.id, {quantity, unit:field.value});
        if (updated.id !== item.id) {
          drawList();
          list.querySelector(`[data-id="${CSS.escape(updated.id)}"] [data-pantry-unit]`)?.focus();
        } else {
          input.value = quantity ?? "";
          syncStockState(field.closest(".pantry-item"), updated);
        }
        showStatus(status, resetAmount ? `Changed the unit for ${updated.name}. Enter an amount to start tracking it.` : `Updated ${updated.name}.`);
      } catch (error) {
        input.value = item.quantity ?? "";
        field.value = item.unit;
        const message = pantryError(error);
        showStatus(status, message, true);
        App.toast(message);
      }
    });
    list.addEventListener("keydown", event => {
      if (event.key === "Enter" && event.target.matches("[data-pantry-amount]")) {
        event.preventDefault();
        event.target.blur();
      }
    });
    list.addEventListener("click", event => {
      const button = event.target.closest("[data-pantry-remove], [data-pantry-stock-action]");
      if (!button) return;
      const item = findItem(button);
      if (!item) return;
      const row = button.closest(".pantry-item");
      const action = button.dataset.pantryStockAction;
      try {
        if (action) {
          let updated = item;
          if (action === "empty") updated = Inventory.markPantryOutOfStock(item.id);
          else if (item.quantity === 0) updated = Inventory.updatePantryItem(item.id, {quantity:null});
          row.querySelector("[data-pantry-amount]").value = updated.quantity ?? "";
          syncStockState(row, updated);
          showStatus(status, action === "restock" ? `${item.name} is on hand.` : `${item.name} is out of stock.`);
          (row.hidden ? stockFilter : row.querySelector("[data-pantry-stock-action]:not([hidden])")).focus();
          return;
        }
        if (!confirm(`Delete ${item.name} from your pantry list?`)) return;
        const position = [...list.querySelectorAll(".pantry-item:not([hidden]) [data-pantry-remove]")].indexOf(button);
        Inventory.removePantryItem(item.id);
        drawList();
        showStatus(status, `Deleted ${item.name} from your pantry.`);
        const remaining = list.querySelectorAll(".pantry-item:not([hidden]) [data-pantry-remove]");
        (remaining[Math.min(position, remaining.length - 1)] || name).focus();
      } catch (error) {
        const message = pantryError(error);
        showStatus(status, message, true);
        App.toast(message);
        return;
      }
    });
    drawList();
  }

  function pantryError(error) {
    if (error?.name === "QuotaExceededError" || error?.name === "SecurityError") {
      return "Could not save your pantry in this browser.";
    }
    return error?.message || "Could not save the pantry. Try again.";
  }

  return {render, bind, unitOptions};
})();
