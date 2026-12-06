const RecipeImport = (() => {
  const stages = ["prep", "cook", "finish"];
  const heatLevels = ["none", "low", "medium", "high"];
  const example = {
    title: "Lemon Chickpeas with Rice",
    origin: "Mediterranean",
    cook_time: 30,
    rating: 4,
    meat_type: "Vegan",
    pot_count: 2,
    imageEmoji: "🍋",
    ingredients: [
      {name: "Rice", quantity: "150 g"},
      {name: "Water", quantity: "300 ml"},
      {name: "Onion", quantity: "1"},
      {name: "Chickpeas", quantity: "1 can (400 g)"},
      {name: "Olive oil", quantity: "1 tbsp"},
      {name: "Lemon", quantity: "1"}
    ],
    steps: [
      {stage: "prep", action: "Rinse the rice, dice the onion, drain the chickpeas, and juice the lemon.", ingredient_ids: ["rice", "onion", "chickpeas", "lemon"], heat: "none", duration: 5},
      {stage: "cook", action: "Bring the rice and water to a boil, then cover and simmer on low for about 15 minutes. Move on to the chickpeas while the rice cooks.", ingredient_ids: ["rice", "water"], heat: "low", duration: 0},
      {stage: "cook", action: "Heat the oil, soften the onion, then stir in the chickpeas and cook until hot. Check that the rice is tender before plating.", ingredient_ids: ["olive-oil", "onion", "chickpeas", "rice"], heat: "medium", duration: 10},
      {stage: "finish", action: "Fluff the cooked rice, spoon the chickpeas over it, and finish with lemon juice.", ingredient_ids: ["rice", "chickpeas", "lemon"], heat: "none", duration: 0}
    ]
  };
  const prompt = `Convert the recipe I provide into one JSON object for Le CoookBoook. Return only valid JSON with double quotes, no Markdown fences or comments.

Fields
- title: a nonempty string for the recipe name.
- origin: one full country name in English, with standard capitalization (for example "United States", "United Kingdom", or "South Korea"). Use "United States" for USA, US, and United States of America. Do not use abbreviations, country codes, nationality adjectives, or alternate spellings. If the recipe is attributed to a broader region, use its standard English name (for example "Mediterranean"). Use "Unspecified" if the origin is unknown.
- cook_time: total elapsed minutes as a positive integer, including prep and resting. Account for work done in parallel.
- rating: integer from 1 to 5. Use 3 if no rating is supplied.
- meat_type: one of ${Forms.meatTypes.join(", ")}.
- pot_count: integer 0 or greater. Count the pots and pans needed, including those for sides.
- imageEmoji: optional string containing one emoji. Leave out id and image_paths. The app creates an ID and photos can be added in the recipe editor.
- ingredients: a nonempty array of objects with name (a nonempty string) and quantity (a string with units, or "to taste"). Include sides, oil, water, and garnishes when used. List an ingredient once with its total quantity. Its step ID is its lowercase name with runs of characters outside a-z and 0-9 replaced by hyphens, with hyphens removed from the ends. If that ID is empty or would duplicate another one, add a unique explicit id to the ingredient using lowercase letters, digits, and single separating hyphens.
- steps: a nonempty array in execution order. Each step has stage ("prep", "cook", or "finish"), action (one clear, complete instruction), ingredient_ids (an array of matching ingredient IDs, or [] if none), heat ("none", "low", "medium", or "high"), and duration (whole minutes, or 0 if no timer is needed).

How to order the steps
1. Prep: Put chopping, peeling, measuring, rinsing, draining, and other ingredient prep here, before heating starts. Name what to prepare and how.
2. Cook: Plan backward from serving time. Put rice, pasta, and other sides into this stage and start them early enough to be ready with the main dish. State when to start a second task while another is cooking and when to check each component for doneness. Include preheating, cooking, and necessary resting. Put each timer on the step where its countdown starts. Skip this stage for a no-cook recipe.
3. Finish: Only assemble, garnish, and serve once all components are ready. Never introduce a side dish that still needs to cook here. Skip any stage with no work.

Example:
${JSON.stringify(example, null, 2)}

Recipe to convert:
[Paste your recipe here]`;

  function requiredText(value, field) {
    if (typeof value !== "string" || !value.trim()) {
      throw new Error(`${field} must be a nonempty string.`);
    }
    return value.trim();
  }

  function integer(value, field, min, max = Number.MAX_SAFE_INTEGER) {
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      const range = max === Number.MAX_SAFE_INTEGER ? `${min} or greater` : `from ${min} to ${max}`;
      throw new Error(`${field} must be a whole number ${range}.`);
    }
    return value;
  }

  function parse(source) {
    const raw = source.trim();
    const fenced = /^\x60{3}(?:json)?[^\S\r\n]*\r?\n([\s\S]*?)\r?\n\x60{3}$/i.exec(raw);
    let data;
    try {
      data = JSON.parse(fenced ? fenced[1] : raw);
    } catch {
      throw new Error("Paste valid recipe JSON or choose a .json file.");
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("Import one recipe at a time as a JSON object.");
    }

    const title = requiredText(data.title, "title");
    const origin = Inventory.originName(requiredText(data.origin, "origin"));
    if (!origin) throw new Error("origin must name a country or region, or be Unspecified.");
    const cook_time = integer(data.cook_time, "cook_time", 1);
    const rating = integer(data.rating, "rating", 1, 5);
    const pot_count = integer(data.pot_count, "pot_count", 0);
    if (!Forms.meatTypes.includes(data.meat_type)) {
      throw new Error(`meat_type must be one of ${Forms.meatTypes.join(", ")}.`);
    }
    if (!Array.isArray(data.ingredients) || !data.ingredients.length) {
      throw new Error("ingredients must contain at least one ingredient.");
    }
    if (!Array.isArray(data.steps) || !data.steps.length) {
      throw new Error("steps must contain at least one step.");
    }

    const ids = new Set();
    const ingredients = data.ingredients.map((ingredient, index) => {
      const field = `Ingredient ${index + 1}`;
      const name = requiredText(ingredient?.name, `${field} name`);
      if (typeof ingredient.quantity !== "string") {
        throw new Error(`${field} quantity must be a string.`);
      }
      const id = ingredient.id ?? Forms.ingredientId(name);
      if (typeof id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || ids.has(id)) {
        throw new Error(`${field} needs a unique id using lowercase letters, digits, and separating hyphens.`);
      }
      ids.add(id);
      return {id, name, quantity: ingredient.quantity.trim()};
    });

    let lastStage = -1;
    const steps = data.steps.map((step, index) => {
      const field = `Step ${index + 1}`;
      const action = requiredText(step?.action, `${field} action`);
      if (!heatLevels.includes(step.heat)) {
        throw new Error(`${field} heat must be none, low, medium, or high.`);
      }
      if (!Array.isArray(step.ingredient_ids) || !step.ingredient_ids.every(id => ids.has(id))) {
        throw new Error(`${field} ingredient_ids must be an array of IDs from ingredients.`);
      }
      const duration = integer(step.duration, `${field} duration`, 0);
      const result = {action, ingredient_ids: [...new Set(step.ingredient_ids)], heat: step.heat, duration};
      if (step.stage !== undefined) {
        const order = stages.indexOf(step.stage);
        if (order === -1) throw new Error(`${field} stage must be prep, cook, or finish.`);
        if (order < lastStage) throw new Error(`${field} is out of order. Use prep, then cook, then finish.`);
        lastStage = order;
        result.stage = step.stage;
      }
      return result;
    });

    if (data.imageEmoji !== undefined && typeof data.imageEmoji !== "string") {
      throw new Error("imageEmoji must be a string.");
    }
    return {
      id: Forms.newRecipeId(), title, origin, cook_time, rating, meat_type: data.meat_type, pot_count,
      ingredients, steps, image_paths: [], imageEmoji: data.imageEmoji?.trim() || ""
    };
  }

  function render() {
    return `<main class="main import-page">
      <h1>Import Recipe</h1>
      <div class="import-grid">
        <section class="card import-card">
          <div class="import-card-head">
            <h2>Recipe prompt</h2>
            <button type="button" class="button button-ghost import-copy-button" id="copy-recipe-prompt">Copy prompt</button>
          </div>
          <p>Paste this prompt into your AI tool and replace the last line with your recipe.</p>
          <details class="import-prompt-details" id="recipe-prompt-details">
            <summary><span class="show-prompt-label">Show prompt</span><span class="hide-prompt-label">Hide prompt</span></summary>
            <pre class="import-prompt" id="recipe-prompt" tabindex="0">${Forms.escapeHtml(prompt)}</pre>
          </details>
        </section>
        <form class="card import-card" id="import-recipe-form">
          <div class="import-card-head"><h2><label for="import-recipe-json">Recipe JSON</label></h2></div>
          <p>Paste the generated JSON or choose a .json file.</p>
          <textarea class="input import-json" id="import-recipe-json" spellcheck="false" placeholder='{"title": "Lemon Chickpeas with Rice", …}'></textarea>
          <div class="import-actions">
            <input id="import-recipe-file" type="file" accept=".json,application/json" aria-label="Choose a recipe JSON file">
            <button type="submit" class="button button-primary">Import recipe</button>
          </div>
          <p class="import-status" id="import-recipe-status" role="status" aria-live="polite"></p>
        </form>
      </div>
    </main>`;
  }

  function bind(save, toast) {
    const copy = document.getElementById("copy-recipe-prompt");
    const form = document.getElementById("import-recipe-form");
    const json = document.getElementById("import-recipe-json");
    const file = document.getElementById("import-recipe-file");
    const status = document.getElementById("import-recipe-status");
    const submit = form.querySelector('button[type="submit"]');
    let draft;

    function show(message) {
      status.textContent = message;
      status.classList.toggle("error", Boolean(message));
    }

    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(prompt);
        toast("Recipe prompt copied");
      } catch {
        const preview = document.getElementById("recipe-prompt");
        if (!preview) return;
        document.getElementById("recipe-prompt-details").open = true;
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(preview);
        preview.focus();
        selection.removeAllRanges();
        selection.addRange(range);
        toast("Prompt selected. Copy it with your keyboard.");
      }
    });

    json.addEventListener("input", () => show(""));
    file.addEventListener("change", async () => {
      const selected = file.files[0];
      if (!selected) return;
      submit.disabled = true;
      file.disabled = true;
      json.readOnly = true;
      try {
        json.value = await selected.text();
        show("");
      } catch {
        show("Could not read that file. Try pasting its contents.");
      } finally {
        file.value = "";
        submit.disabled = false;
        file.disabled = false;
        json.readOnly = false;
      }
    });

    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (submit.disabled) return;
      show("");
      try {
        if (draft?.source !== json.value) draft = {source: json.value, recipe: parse(json.value)};
      } catch (error) {
        show(error.message);
        json.focus();
        return;
      }
      submit.disabled = true;
      file.disabled = true;
      json.readOnly = true;
      try {
        await save(draft.recipe);
      } catch {
        show("Could not save your recipe. Try importing again.");
      } finally {
        submit.disabled = false;
        file.disabled = false;
        json.readOnly = false;
      }
    });
  }

  return {render, bind};
})();
