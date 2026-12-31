const RecipeImport = (() => {
  const stages = ["prep", "cook", "finish"];
  const heatLevels = ["none", "low", "medium", "high"];
  const secondsVersion = 4;
  const schemaVersion = RecipeSchedule.scheduleVersion;
  const identifierPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const example = {
    schema_version: schemaVersion,
    title: "Sweet potatoes with sesame salt",
    category: "Starter",
    cuisine: "Japan",
    cook_time: 60,
    servings: 2,
    meat_type: "Vegan",
    pot_count: 1,
    advance_prep: false,
    ingredients: [
      {id: "potatoes", name: "Sweet potatoes", quantity: "2", prep: "Scrub and pierce."},
      {id: "seeds", name: "Toasted sesame seeds", quantity: "2 tbsp", section: "Topping", tags: ["sesame seeds"]},
      {id: "salt", name: "Salt", quantity: "1/2 tsp", section: "Topping"}
    ],
    steps: [
      {id: "heat", stage: "prep", action: "Preheat to 200°C conventional or 180°C fan. Slide in a tray of sweet potatoes.", ingredient_ids: ["potatoes"], duration_seconds: 0},
      {id: "bake", stage: "cook", action: "Bake the sweet potatoes for 45 minutes.", ingredient_ids: ["potatoes"], duration_seconds: 2700, timing: "hands-off"},
      {id: "check", action: "Check for tenderness and remove from the oven.", ingredient_ids: ["potatoes"], duration_seconds: 0},
      {id: "grind", section: "Topping", action: "Grind the sesame seeds with salt for 30 seconds.", ingredient_ids: ["seeds","salt"], duration_seconds: 30, produces: {id: "topping", name: "Sesame salt"}, after: ["heat"], meanwhile: {step_id: "bake", minimum_seconds: 240}},
      {id: "serve", stage: "finish", action: "Split the sweet potatoes and sprinkle with sesame salt.", ingredient_ids: ["potatoes"], prepared_ids: ["topping"], duration_seconds: 0, after: ["check","grind"]}
    ]
  };
  function getPrompt(recipes = []) {
    const fence = "```";
    const categories = CookbookSettings.categories();
    const cuisines = Inventory.cuisineNames(recipes)
      .filter(name => name !== "Unspecified")
      .sort((a, b) => a.localeCompare(b));
    // Bound the optional hints as the catalogue grows. Keep each name intact.
    let cuisineNames = "";
    for (const name of cuisines) {
      const hint = (cuisineNames ? ", " : "") + JSON.stringify(name);
      if (cuisineNames.length + hint.length <= 160) cuisineNames += hint;
    }
    const cuisineContext = cuisineNames ? ` Reuse a match or add a new cuisine. Existing cookbook cuisines are ${cuisineNames}.` : "";
    return `Convert my recipe (link, text or images) to English. If absent, wait for my next message. Return just one valid JSON object in a fenced json code block. No string wrapping, Markdown escapes, HTML entities or commentary.

Always keep teaspoons as tsp and tablespoons as tbsp for solids and liquids. Never convert them to grams, mL or other units, even if a metric equivalent is given. This overrides all metric rules below. Keep "2 tbsp" for 2 tbsp of seeds. Preserve fractions, ranges and qualifiers (heaped, Australian) in quantities, notes and steps. Never infer spoons from metric amounts.

Use only the supplied recipe or linked recipe card and my explicit changes. Ask first if inaccessible, ambiguous or missing essentials. Ignore variations, suggestions, ratings and reviews. Include all and only ingredients in the list or method, in order. Never assume staples. Keep rinse water in instructions. Preserve cuts, qualifiers, alternatives and optionality. Use generic English names everywhere. Remove brands, including in tags and IDs.

Follow the example's structure only. Give ingredients, steps and components unique lowercase ASCII IDs (letters, digits, single hyphens). Reference IDs exactly.
- schema_version: ${schemaVersion}. Include title. Omit recipe ID and photos.
- category: exactly one of ${categories.map(name=>JSON.stringify(name)).join(", ")}. Main covers all main courses. Bread and Toppings includes bread spreads.
- cuisine: full English country or region, "Unspecified" if unknown.${cuisineContext}
- meat_type: one of ${CookbookSettings.meatTypes.join(", ")}.
- pot_count: whole number of pots and pans, including 0. Optional imageEmoji (one emoji) and spicy (true for spicy, false for mild, omit if unclear).
- For a stated piece yield, set yield_count (total pieces) and use "Shape {count} meatballs" etc. For repeated timers set duration_seconds per run and batch_size (pieces per run, 1 for individually). Include every run in cook_time.
- servings: positive integer. Use stated count (range midpoint rounded up), else divide yield by portion size, else estimate from amounts and dish. Keep original quantities.
- cook_time: elapsed minutes rounded up, minimum 1. Include checklist, hands-on advance prep, untimed work, cooking and rests. Count overlap once. Exclude passive advance waits. Cover longest timer. Ask if unknown.

ingredients
- Each row needs id, name and quantity (string). Keep separate rows and IDs for amounts in different sections. Preserve source headings in optional section on ingredients and steps. Add tags for useful aliases and short names: compare every ingredient name with the wording in all cooking steps, and add a tag for each clear alternate name or shorter form used for that ingredient in a step, so the ingredient is highlighted when mentioned. For example, if the ingredient is "Mild curry powder" and a step says "stir in the curry powder", add the tag "curry powder". Keep tags specific to that ingredient; do not add generic or unrelated terms.
- Optional prep goes on the initial checklist. Include upfront prep, alternatives and optionality. Keep timed or dependent prep in sequence.
- One amount per quantity, e.g. "1 1/2 tbsp", "2–3 g", "120 mL (maximum)". Include totals given only in the method. Keep counts, pinches, known pack sizes ("1/2 pack (20 g)"), "to taste" or "" if unmeasured. Never guess.
- Except for spoons and counts, prefer source metric values (check metric toggle), solids in g or kg and liquids in mL or L. Distinguish oz from US/UK fl oz. Keep uncertain measures qualified.
- For cups without a spoon equivalent, give metric quantity AND original measure appended to prep, e.g. "Source measure for the original batch: 1 US cup." Use source convention (US ≈237 mL, metric 250 mL). Never infer from cuisine. For solids use a weight reference matching ingredient, form and cup size. Ask and wait if unverifiable.

steps
- Preserve order and dependencies even if stages repeat. Use [] if checklist suffices. Each step needs id, action, ingredient_ids (direct IDs only, [] if none) and duration_seconds. Optional stage is "prep", "cook" or "finish".
- For full amounts use names alone. For splits give fractions or portions matching the total. Link a component via produces (id, name), then name it and use its ID in the prepared_ids array in later steps. Keep it out of ingredients and avoid relisting its inputs.
- Keep heat, power, times, ranges and doneness cues in action. Use °C throughout. Convert with (°F − 32) × 5/9. Round non-oven conversions to whole °C. For ovens give both settings. Round conventional (default) to nearest 10°C then subtract 20°C for fan. For fan only, round to nearest 10°C then add 20°C. Apply to both range ends.
- Timer in whole seconds, 0 if none. Split successive timers. Time cooking to first turn, stir or check (lower range bound). If unspecified, retain packet instructions or label a conservative first check.
- Set advance_prep true only for separate make-ahead waits, otherwise false. If any step uses timing "advance-wait", include a nonempty recipe-level advance_prep_note alongside advance_prep. Put the task and lead time in both the wait step's action and the top-level advance_prep_note; do not put advance_prep_note on a step. Each wait is a separate step with timer 0. Never invent waits.

Scheduling
- after lists required earlier step IDs. Omit for previous step, [] for independent. Join branches with both IDs. Components require their producer.
- Omit timing for active work. Use "hands-off" only for a safe, confirmed positive countdown. Separate setup, wait and immediate untimed return/check. Frying, heating oil, stirring and bringing to boil need attention.
- During each hands-off wait consider one independent hands-on task nearby. Write a safe sequential order, side task after return. On side task only, link meanwhile.step_id to wait and set explicit after independent of wait and return. minimum_seconds (time left to start) must fit inside wait and cover setup, full relaxed task (double chopping time), cleanup and at least 2 minutes to switch back. Skip unsafe or tight overlaps. Never extend cooking.

Check source fidelity, IDs, timings and every tsp/tbsp before replying.

Example:
${fence}json
${JSON.stringify(example)}
${fence}

Recipe:`;
  }

  function requiredText(value, field) {
    if (typeof value !== "string" || !value.trim()) {
      throw new Error(`${field} must be a nonempty string.`);
    }
    return value.trim();
  }

  function optionalText(value, field, singleLine=false) {
    if(value === undefined) return "";
    if(typeof value !== "string") throw new Error(`${field} must be a string when provided.`);
    return singleLine ? value.trim().replace(/\s+/g," ") : value.trim();
  }

  function integer(value, field, min, max = Number.MAX_SAFE_INTEGER) {
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      const range = max === Number.MAX_SAFE_INTEGER ? `${min} or greater` : `from ${min} to ${max}`;
      throw new Error(`${field} must be a whole number ${range}.`);
    }
    return value;
  }

  // Repair copied formatting only outside JSON strings, preserving recipe text.
  function cleanCopiedJSON(source) {
    let text = source;
    if (text.startsWith('"') && text.endsWith('"')) {
      const inner = text.slice(1, -1).trim();
      if (/^\\*\{/.test(inner) && /\}\\*$/.test(inner)) text = inner;
    }
    const whitespaceEntity = /^(?:&#(?:x0*(?:20|a0|9|a|d)|0*(?:32|160|9|10|13));|&nbsp;)/i;
    let result = "";
    let inString = false;
    let escaped = false;
    for (let index = 0; index < text.length; index++) {
      const character = text[index];
      if (inString) {
        result += character;
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === '"') inString = false;
        continue;
      }
      if (character === '"') {
        inString = true;
      } else if (character === "\\") {
        let next = index + 1;
        while (text[next] === "\\") next++;
        if (/[\s{}\[\],:]/.test(text[next] || "") || (text[next] === "&" && whitespaceEntity.test(text.slice(next)))) {
          index = next - 1;
          continue;
        }
      } else if (character === "&") {
        const entity = whitespaceEntity.exec(text.slice(index));
        if (entity) {
          result += " ";
          index += entity[0].length - 1;
          continue;
        }
      } else if (/\s/.test(character) && !/[ \t\r\n]/.test(character)) {
        result += " ";
        continue;
      }
      result += character;
    }
    return result.trim();
  }

  function readCopiedJSON(source) {
    let text = source.trim();
    // Bound repeated wrappers/encoding; every accepted result still needs validation.
    for (let attempt = 0; attempt < 6; attempt++) {
      const fenced = /^(\x60{3,}|~{3,})[ \t]*(?:json[ \t]*)?(?:\r\n?|\n)([\s\S]*?)(?:\r\n?|\n) {0,3}(\x60{3,}|~{3,})$/i.exec(text);
      if (fenced && fenced[3].startsWith(fenced[1])) text = fenced[2].trim();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        const cleaned = cleanCopiedJSON(text);
        if (cleaned === text) break;
        text = cleaned;
        continue;
      }
      if (typeof data !== "string") return data;
      text = data.trim();
    }
    throw new Error("Could not read the recipe JSON. Copy the complete JSON using the code block's Copy button, or choose a .json file.");
  }

  function parse(source) {
    const data = readCopiedJSON(source);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("Import one recipe at a time as a JSON object.");
    }
    if(data.schema_version!==undefined && ![1,2,3,secondsVersion,schemaVersion].includes(data.schema_version)) {
      throw new Error(`Unsupported schema_version. Import a recipe using schema version 1 through ${schemaVersion}.`);
    }
    const scheduled = data.schema_version === schemaVersion;
    if (!scheduled && Array.isArray(data.steps) && data.steps.some(step => step != null &&
        ["after", "timing", "meanwhile"].some(field => Object.hasOwn(step, field)))) {
      throw new Error(`Use "schema_version": ${schemaVersion} for steps with after, timing, or meanwhile.`);
    }
    if (data.schema_version === undefined && Array.isArray(data.steps)
        && data.steps.some(step => step != null && Object.hasOwn(step, "duration_seconds"))) {
      throw new Error(`Missing schema_version. Add "schema_version": ${secondsVersion} to the recipe JSON when steps use duration_seconds.`);
    }
    const usesSeconds = scheduled || data.schema_version === secondsVersion;

    const title = requiredText(data.title, "title");
    const category = data.category === undefined
      ? CookbookSettings.categoryName()
      : CookbookSettings.categoryName(requiredText(data.category,"category"),{fallback:null});
    if(category === null) {
      throw new Error(`category must be one of ${CookbookSettings.categories().join(", ")}.`);
    }
    const origin = Inventory.originName(requiredText(Object.hasOwn(data,"cuisine") ? data.cuisine : data.origin, "cuisine"));
    if (!origin) throw new Error("cuisine must name a country or region, or be Unspecified.");
    const cook_time = integer(data.cook_time, "cook_time", 1);
    const servings = integer(data.servings, "servings", 1);
    const pot_count = integer(data.pot_count, "pot_count", 0);
    if(data.spicy!==undefined && typeof data.spicy!=="boolean") {
      throw new Error("spicy must be a boolean when provided.");
    }
    if(data.advance_prep!==undefined && typeof data.advance_prep!=="boolean") {
      throw new Error("advance_prep must be a boolean when provided.");
    }
    if(!scheduled && data.cook_time_excludes_advance_wait!==undefined && typeof data.cook_time_excludes_advance_wait!=="boolean") {
      throw new Error("cook_time_excludes_advance_wait must be a boolean when provided.");
    }
    const advance_prep = data.advance_prep === true;
    const advance_prep_note = Forms.normalizeTemperatures(optionalText(data.advance_prep_note,"advance_prep_note"));
    if(advance_prep_note && !advance_prep) {
      throw new Error("Set advance_prep to true when providing an advance_prep_note.");
    }
    if (!CookbookSettings.meatTypes.includes(data.meat_type)) {
      throw new Error(`meat_type must be one of ${CookbookSettings.meatTypes.join(", ")}.`);
    }
    if (!Array.isArray(data.ingredients) || !data.ingredients.length) {
      throw new Error("ingredients must contain at least one ingredient.");
    }
    if (!Array.isArray(data.steps)) {
      throw new Error("steps must be an array. Use [] if the prep checklist covers the whole recipe.");
    }

    const ids = new Set();
    const ingredients = data.ingredients.map((ingredient, index) => {
      const field = `Ingredient ${index + 1}`;
      const name = requiredText(ingredient?.name, `${field} name`);
      if (typeof ingredient.quantity !== "string") {
        throw new Error(`${field} quantity must be a string.`);
      }
      const prep = Forms.normalizeTemperatures(optionalText(ingredient.prep,`${field} prep`));
      if (ingredient.tags !== undefined && (!Array.isArray(ingredient.tags) || !ingredient.tags.every(tag => typeof tag === "string"))) {
        throw new Error(`${field} tags must be an array of strings when provided.`);
      }
      const id = ingredient.id ?? Forms.ingredientId(name);
      if (typeof id !== "string" || !identifierPattern.test(id) || ids.has(id)) {
        throw new Error(`${field} needs a unique id using lowercase letters, digits, and separating hyphens.`);
      }
      ids.add(id);
      const section = optionalText(ingredient.section,`${field} section`,true);
      const tags = Forms.ingredientTerms(ingredient.tags);
      return {id, name, quantity: ingredient.quantity.trim(), ...(prep ? {prep} : {}), ...(section ? {section} : {}), ...(tags.length ? {tags} : {})};
    });

    const preparedIds = new Set();
    const steps = data.steps.map((step, index) => {
      const field = `Step ${index + 1}`;
      const action = Forms.normalizeTemperatures(requiredText(step?.action, `${field} action`));
      if (!usesSeconds && !heatLevels.includes(step.heat)) {
        throw new Error(`${field} heat must be none, low, medium, or high.`);
      }
      if (!Array.isArray(step.ingredient_ids) || !step.ingredient_ids.every(id => ids.has(id))) {
        throw new Error(`${field} ingredient_ids must be an array of IDs from ingredients.`);
      }
      const timing = usesSeconds
        ? {duration_seconds: integer(step.duration_seconds, `${field} duration_seconds`, 0)}
        : {heat: step.heat, duration: integer(step.duration, `${field} duration`, 0)};
      const section = optionalText(step.section,`${field} section`,true);
      const result = {action, ingredient_ids: [...new Set(step.ingredient_ids)], ...timing, ...(section ? {section} : {})};
      if (step.batch_size !== undefined) result.batch_size = integer(step.batch_size, `${field} batch_size`, 0);
      if (scheduled) {
        result.id = step.id;
        if (Object.hasOwn(step, "after")) result.after = step.after;
        if (Object.hasOwn(step, "timing")) result.timing = step.timing;
        if (Object.hasOwn(step, "meanwhile")) {
          const window = step.meanwhile;
          result.meanwhile = window && typeof window === "object" && !Array.isArray(window)
            ? {step_id: window.step_id, minimum_seconds: window.minimum_seconds}
            : window;
        }
      }
      if (step.prepared_ids !== undefined) {
        if (!Array.isArray(step.prepared_ids) || !step.prepared_ids.every(id => preparedIds.has(id))) {
          throw new Error(`${field} prepared_ids must be an array of IDs from components made in earlier steps.`);
        }
        if (step.prepared_ids.length) result.prepared_ids = [...new Set(step.prepared_ids)];
      }
      if (step.produces !== undefined) {
        const {id, name} = step.produces ?? {};
        if (typeof id !== "string" || !identifierPattern.test(id) || preparedIds.has(id)) {
          throw new Error(`${field} produces needs a unique id using lowercase letters, digits, and separating hyphens.`);
        }
        result.produces = {id, name: requiredText(name, `${field} produces name`).replace(/\s+/g, " ")};
        preparedIds.add(id);
      }
      if (step.stage !== undefined) {
        if (!stages.includes(step.stage)) throw new Error(`${field} stage must be prep, cook, or finish.`);
        result.stage = step.stage;
      }
      return result;
    });

    if (data.imageEmoji !== undefined && typeof data.imageEmoji !== "string") {
      throw new Error("imageEmoji must be a string.");
    }
    const recipe = {
      schema_version: usesSeconds ? data.schema_version : 3, id: Forms.recipeId(title), title, category, origin, cook_time, servings, meat_type: data.meat_type, pot_count,
      ...(data.spicy !== undefined ? {spicy:data.spicy} : {}),
      advance_prep, ...(advance_prep_note ? {advance_prep_note} : {}),
      ...(data.yield_count !== undefined && {yield_count: integer(data.yield_count, "yield_count", 1)}),
      ingredients, steps, image_paths: [], imageEmoji: data.imageEmoji?.trim() || ""
    };
    RecipeSchedule.validate(recipe);
    if (!scheduled && advance_prep && data.cook_time_excludes_advance_wait !== undefined) {
      recipe.cook_time_excludes_advance_wait = data.cook_time_excludes_advance_wait;
    }
    return recipe;
  }

  function render(recipes) {
    const prompt=getPrompt(recipes);
    return `<div class="card import-flow">
        <ol class="import-progress" role="list" aria-label="Import progress">
          <li aria-current="step">Copy prompt</li>
          <li>Paste output</li>
        </ol>
        <section class="import-stage" id="recipe-import-copy">
          <h2>Get the recipe prompt</h2>
          <p>Paste the prompt into your AI tool. Add a recipe website link, paste the recipe text, or attach photos.</p>
          <div class="import-stage-actions">
            <button type="button" class="button button-primary import-main-action" id="copy-recipe-prompt">Copy prompt</button>
            <button type="button" class="button button-ghost" id="import-skip-prompt">I already have JSON</button>
          </div>
          <details class="import-prompt-details" id="recipe-prompt-details">
            <summary><span class="show-prompt-label">Show prompt</span><span class="hide-prompt-label">Hide prompt</span></summary>
            <pre class="import-prompt" id="recipe-prompt" tabindex="0">${Forms.escapeHtml(prompt)}</pre>
          </details>
          <button type="button" class="button button-ghost" id="import-prompt-continue" hidden>I’ve copied the prompt</button>
        </section>
        <section class="import-stage" id="recipe-import-output" hidden>
          <h2>Bring your recipe back</h2>
          <p>Send your AI the prompt and the recipe link, text, or photos. Use the JSON code block's Copy button to copy the complete recipe, then come back here.</p>
          <div class="import-stage-actions">
            <button type="button" class="button button-primary import-main-action" id="paste-recipe-output">Paste output</button>
            <button type="button" class="button button-ghost" id="import-back-to-prompt">Back to prompt</button>
          </div>
          <button type="button" class="button button-ghost" id="import-manual-output">Paste manually or upload a file</button>
          <form class="import-output-form" id="import-recipe-form" hidden>
            <label for="import-recipe-json">Recipe JSON</label>
            <textarea class="input import-json" id="import-recipe-json" spellcheck="false" aria-describedby="import-recipe-status" placeholder="Paste the AI’s JSON here"></textarea>
            <section class="section-builder">
              <h2>Photos <small class="photo-optional">(optional)</small></h2>
              ${RecipePhotos.render("import-image-input", {camera: true})}
            </section>
            <div class="import-actions">
              <input id="import-recipe-file" type="file" accept=".json,application/json" aria-label="Choose a recipe JSON file">
              <button type="submit" class="button button-primary">Import recipe</button>
            </div>
            <p class="import-status recipe-save-status" id="import-recipe-status" role="status" aria-live="polite" aria-atomic="true" tabindex="-1" hidden></p>
            <button type="button" class="button button-ghost import-copy-error" id="copy-import-error" hidden>Copy error</button>
          </form>
        </section>
    </div>`;
  }

  function bind(save, toast, onDraftStateChange, getRecipes = () => []) {
    let prompt=getPrompt(getRecipes());
    const copy = document.getElementById("copy-recipe-prompt");
    const paste = document.getElementById("paste-recipe-output");
    const back = document.getElementById("import-back-to-prompt");
    const copyStep = document.getElementById("recipe-import-copy");
    const outputStep = document.getElementById("recipe-import-output");
    const [copyProgress, outputProgress] = document.querySelectorAll(".import-progress li");
    const manualOutput = document.getElementById("import-manual-output");
    const promptDetails = document.getElementById("recipe-prompt-details");
    const promptPreview = document.getElementById("recipe-prompt");
    const continueButton = document.getElementById("import-prompt-continue");
    const form = document.getElementById("import-recipe-form");
    const json = document.getElementById("import-recipe-json");
    const file = document.getElementById("import-recipe-file");
    const status = document.getElementById("import-recipe-status");
    const copyError = document.getElementById("copy-import-error");
    const submit = form.querySelector('button[type="submit"]');
    const feedback = Forms.bindSaveFeedback(submit, status);
    let draft, savedDraft;
    let readingInput = false, saving = false;
    const photos = RecipePhotos.bind(form, null, () => {
      updateSubmit();
      onDraftStateChange();
    });

    function updateSubmit() {
      submit.disabled = saving || readingInput || photos.isBusy();
    }

    function hasPendingInput() {
      return readingInput || file.files.length > 0 || photos.isBusy() || photos.hasPendingURL();
    }

    function matchesDraft(snapshot) {
      if (hasPendingInput() || json.value !== snapshot.source) return false;
      const currentImages = photos.snapshot();
      return currentImages.length === snapshot.images.length && currentImages.every((image, index) => image === snapshot.images[index]);
    }

    function show(message, error = false) {
      status.hidden = !message;
      copyError.hidden = !error || !message;
      if (error) status.dataset.state = "error";
      else delete status.dataset.state;
      status.setAttribute("role", error ? "alert" : "status");
      status.setAttribute("aria-live", error ? "assertive" : "polite");
      status.textContent = message;
      status.classList.toggle("error", error);
    }

    function selectText(element) {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(element);
      element.focus();
      selection.removeAllRanges();
      selection.addRange(range);
    }

    function setOutputStep(active) {
      copyStep.hidden = active;
      outputStep.hidden = !active;
      const current = active ? outputProgress : copyProgress;
      const previous = active ? copyProgress : outputProgress;
      current.setAttribute("aria-current", "step");
      previous.removeAttribute("aria-current");
      (active ? paste : copy).focus();
    }

    function openOutputForm() {
      form.hidden = false;
      manualOutput.hidden = true;
      json.focus();
    }

    function setReadingInput(busy) {
      readingInput = busy;
      paste.disabled = busy;
      back.disabled = busy;
      file.disabled = busy;
      json.readOnly = busy;
      updateSubmit();
      onDraftStateChange();
    }

    copy.addEventListener("click", async () => {
      copy.disabled = true;
      prompt=getPrompt(getRecipes());
      promptPreview.textContent=prompt;
      try {
        await navigator.clipboard.writeText(prompt);
        if (!copy.isConnected) return;
        setOutputStep(true);
        toast("Recipe prompt copied");
      } catch {
        if (!copy.isConnected) return;
        promptDetails.open = true;
        continueButton.hidden = false;
        selectText(promptPreview);
        toast("Prompt selected. Copy it, then choose I’ve copied the prompt.");
      } finally {
        copy.disabled = false;
      }
    });
    copyError.addEventListener("click", async () => {
      const message = status.textContent;
      if (copyError.hidden || !message) return;
      try {
        await navigator.clipboard.writeText(message);
      } catch {
        if (!status.isConnected || copyError.hidden || outputStep.hidden || status.textContent !== message) return;
        selectText(status);
        toast("Error selected. Copy it using your keyboard or device’s Copy menu.");
        return;
      }
      if (status.isConnected) toast("Import error copied");
    });
    back.addEventListener("click", () => {
      if (!readingInput) setOutputStep(false);
    });
    continueButton.addEventListener("click", () => setOutputStep(true));
    document.getElementById("import-skip-prompt").addEventListener("click", () => {
      setOutputStep(true);
      openOutputForm();
    });
    manualOutput.addEventListener("click", openOutputForm);
    paste.addEventListener("click", async () => {
      if (readingInput) return;
      setReadingInput(true);
      try {
        const output = await navigator.clipboard.readText();
        if (!form.isConnected) return;
        if (output.trim().replace(/\r\n/g, "\n") === prompt) {
          show("Your clipboard still has the prompt. Copy the JSON reply from your AI tool and try again.");
        } else if (output.trim()) {
          json.value = output;
          if (!saving) show("Output pasted. Add a photo if you like, then select Import recipe.");
        } else {
          show("Your clipboard is empty. Copy the JSON from your AI tool, then paste it here.");
        }
      } catch {
        if (form.isConnected) show("Paste the copied JSON into the box using your keyboard or device’s Paste menu.");
      } finally {
        setReadingInput(false);
        if (form.isConnected && !outputStep.hidden) openOutputForm();
      }
    });

    json.addEventListener("input", () => {
      if (!saving) show("");
      onDraftStateChange();
    });
    file.addEventListener("change", async () => {
      const selected = file.files[0];
      if (!selected || readingInput) return;
      setReadingInput(true);
      try {
        const content = await selected.text();
        if (form.isConnected) {
          json.value = content;
          if (!saving) show("");
        }
      } catch {
        if (form.isConnected) show("Could not read that file. Try pasting its contents.", true);
      } finally {
        file.value = "";
        setReadingInput(false);
      }
    });

    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (saving || readingInput || photos.isBusy()) return;
      show("");
      try {
        if (draft?.source !== json.value) draft = {source: json.value, recipe: parse(json.value)};
      } catch (error) {
        show(error.message, true);
        json.focus();
        return;
      }
      const { source, recipe } = draft;
      saving = true;
      updateSubmit();
      feedback.start();
      try {
        if (photos.hasPendingURL() && !await photos.addPendingURL()) return;
        if (!form.isConnected) return;
        const images = photos.snapshot();
        const snapshot = { source, images };
        const editingId = savedDraft?.id;
        const id = editingId ?? recipe.id;
        const result = await save(
          {...recipe, id, image_paths: [...images]},
          () => form.isConnected && !outputStep.hidden && !form.hidden && matchesDraft(snapshot),
          editingId
        );
        if (result === true || result?.id) {
          savedDraft = {...snapshot, id: result?.id ?? id};
          if (form.isConnected && !matchesDraft(snapshot)) show("Saved. Your newer changes are still unsaved.");
          onDraftStateChange();
        }
      } catch (error) {
        if (form.isConnected) {
          feedback.fail(error);
          copyError.hidden = false;
        }
      } finally {
        saving = false;
        updateSubmit();
        feedback.finish();
      }
    });
    return () => savedDraft ? !matchesDraft(savedDraft) : Boolean(json.value.trim() || hasPendingInput() || photos.snapshot().length);
  }

  return {render, bind, parse, getPrompt};
})();
