const RecipeImport = (() => {
  const stages = ["prep", "cook", "finish"];
  const heatLevels = ["none", "low", "medium", "high"];
  const secondsVersion = 4;
  const schemaVersion = RecipeSchedule.scheduleVersion;
  const identifierPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const example = {
    schema_version: schemaVersion,
    title: "Pasta with Fried Onions",
    category: "Main",
    cuisine: "Italian",
    cook_time: 20,
    servings: 2,
    meat_type: "Vegan",
    pot_count: 2,
    spicy: false,
    imageEmoji: "🍝",
    advance_prep: false,
    ingredients: [
      {id: "dried-spaghetti", name: "Dried spaghetti", quantity: "180 g", section: "Pasta", tags: ["pasta", "spaghetti"]},
      {id: "water", name: "Water", quantity: "2 L", section: "Pasta"},
      {id: "onion", name: "Onion", quantity: "1", prep: "Finely dice.", section: "Topping"},
      {id: "olive-oil", name: "Olive oil", quantity: "1 tbsp", section: "Topping"}
    ],
    steps: [
      {id: "heat-water", section: "Cooking", stage: "prep", action: "Bring the water to a boil.", ingredient_ids: ["water"], duration_seconds: 0},
      {id: "start-pasta", section: "Cooking", stage: "cook", action: "Add the spaghetti, stir, and adjust the heat to maintain a steady boil.", ingredient_ids: ["dried-spaghetti"], duration_seconds: 0},
      {id: "boil-pasta", section: "Cooking", stage: "cook", action: "Cook the spaghetti at a steady boil for 10 minutes. Keep the pot in view.", ingredient_ids: ["dried-spaghetti"], duration_seconds: 600, timing: "hands-off"},
      {id: "drain-pasta", section: "Cooking", stage: "cook", action: "Check the spaghetti for doneness and drain it.", ingredient_ids: ["dried-spaghetti"], duration_seconds: 0},
      {id: "fry-onions", section: "Cooking", stage: "cook", action: "Heat the olive oil in a skillet over medium heat, then fry the onion for 2 minutes, stirring.", ingredient_ids: ["olive-oil", "onion"], produces: {id: "fried-onions", name: "Fried onions"}, duration_seconds: 120, after: ["start-pasta"], meanwhile: {step_id: "boil-pasta", minimum_seconds: 300}},
      {id: "serve", section: "Serving", stage: "finish", action: "Toss the drained spaghetti with the fried onions and serve.", ingredient_ids: ["dried-spaghetti"], prepared_ids: ["fried-onions"], duration_seconds: 0, after: ["drain-pasta", "fry-onions"]}
    ]
  };
  function getPrompt(recipes = []) {
    const fence = "```";
    const categories=CookbookSettings.categories();
    const cuisines = Inventory.cuisineNames(recipes)
      .filter(name => name !== "Unspecified")
      .sort((a, b) => a.localeCompare(b));
    const cuisineContext = cuisines.length
      ? ` Existing cookbook cuisines are ${cuisines.map(name => JSON.stringify(name)).join(", ")}. Reuse an existing name exactly when it fits. If none fits, use a new cuisine name that accurately describes the recipe.`
      : "";
    return `Transcribe the recipe I provide into one JSON object for Le CoookBoook. I may provide recipe website links, text, photos, screenshots, or a mix of these. Always translate the recipe into English and use generic ingredient names. Apply other content changes only when I explicitly request them. If an essential ingredient, amount, or instruction is unreadable, missing, or conflicting, ask me to clarify before generating the JSON. When you have the details, return exactly one fenced code block labeled json containing a valid JSON object with double quotes. The user will use the code block's Copy button to import it. Do not wrap the object in quotation marks, serialize it as a JSON string, or add Markdown escaping or HTML entities. Use normal JSON escapes inside string values when needed. Do not add commentary, comments, or any text outside the code block.

English recipe text and ingredient names
- Translate the full recipe into English, including text from mixed-language sources. Write the title, ingredient names, quantity descriptions, ingredient tags, ingredient and step section titles, prep notes, advanced prep notes, step instructions, and prepared-component names in English. Keep generic culinary terms already established in English, such as "jalapeño" and "gochujang". Use the exact cookbook category and schema values specified below.
- Use the specific generic English ingredient name everywhere the ingredient appears, including ingredients mentioned only in the method. Remove manufacturer names, retailer names, brands, and product lines from every ingredient reference, including in the title, notes, steps, tags, and IDs. For example, write "Chicken breast" for "WIESENHOF Hähnchenbrust" and "Sear the chicken breast." for "WIESENHOF-Hähnchenbrust anbraten." If the source names only a brand, use its generic ingredient name when the product is clear. Ask me to clarify an ambiguous product before returning JSON.

Source fidelity
- Include every ingredient explicitly named in the recipe's ingredient list or method, subject to my explicit changes. Never add, infer, substitute, or replace ingredients on your own. This applies to every field, including prep notes and step instructions. Salt, pepper, oil, water, garnishes, and sides are included only when the recipe explicitly calls for them as ingredients. Keep water used only for rinsing or similar prep in the relevant instruction.
- Preserve the ingredient's exact identity, including significant qualifiers like "unsalted" or "self-rising", specific cuts like "breast" or "thigh", and distinctions like "fresh" or "dried". Preserve source amounts, optional ingredients, and explicit either/or choices in the recipe itself. For an explicitly unmeasured ingredient, use the equivalent English wording, such as "to taste" or "as needed", or use an empty quantity string if the recipe supplies no amount for it. Never guess an ingredient quantity. Keep the ingredient rows in source order and preserve the method's dependencies. The examples below show the format only. Never copy example ingredients, amounts, or instructions into the imported recipe.
- For a website link, use the specific recipe card's ingredient list, quantities, servings, and method. Use recipe notes only to clarify directions already present in the recipe. Ignore suggested substitutions, variations, serving suggestions, ads, comments, and other recipes unless I explicitly ask to use them. If you cannot open the link or the full card is missing, ask me to paste the ingredient list and method or attach screenshots. Do not invent missing details from the URL or page title.
- Leave out recipe ratings and review counts.

Fields
- schema_version: ${schemaVersion}. Include this key with its numeric value in every recipe.
- title: a nonempty string for the recipe name.
- category: exactly one of ${categories.map(name=>JSON.stringify(name)).join(", ")}. Choose the best fit, or "Uncategorized" when it is unclear. Use "Main" for main courses, regardless of the time of day. Use "Bread and Toppings" for bread recipes and standalone toppings or spreads intended for bread.
- cuisine: the full English name of the country or region whose cuisine the recipe represents, such as "United States", "South Korea", or "Mediterranean". Use standard capitalization and country names, including "United States" for USA, US, and United States of America.${cuisineContext} Use "Unspecified" if the cuisine is unknown.
- cook_time: total elapsed minutes as a positive integer. Count hands-on advanced prep, prep checklist work, and the time spent cooking and resting during the cooking session. Exclude passive advanced prep waits, including marinating and overnight refrigeration. Count overlapping time once and include work that has no timer. Round up to whole minutes and make sure the total covers the longest countdown. Use 90 for 1 hour 30 minutes. Use a total supported by the source or confirmed by me. If the total cannot be determined from those details, ask me for an elapsed-time estimate before returning JSON. Adding countdowns alone cannot give the recipe time.
- servings: required positive whole number of portions the original quantities make. Use the stated serving count when available. For a range, use the midpoint rounded up (serves 4–6 gives 5). For a batch yield, divide by a typical portion size (12 muffins at one each gives 12). If no count or yield is given, estimate from the ingredient amounts, dish type and typical portion size. Round to the nearest whole serving, with a minimum of 1. Keep all original ingredient amounts unchanged.
- meat_type: one of ${CookbookSettings.meatTypes.join(", ")}.
- spicy: optional boolean. Set true if the source describes the dish as spicy. Set false if the source describes the flavor as mild. Omit the field when the spice level is unclear.
- pot_count: a nonnegative whole number. Count the pots and pans needed for the source method. Use 0 if no pots or pans are needed.
- imageEmoji: optional string containing one emoji. Leave out the recipe's top-level id and image_paths. The app creates the recipe ID and lets the user attach photos before saving.
- advance_prep: a boolean. Set true for a separate marinating wait or other make-ahead wait, such as overnight refrigeration or a make-ahead dough rest. Otherwise use false. A section title alone does not imply advanced prep.
- advance_prep_note: optional string describing the source's lead time and task, for example "Marinate overnight" or "Chill at least 4 hours before cooking". Include a nonblank note only with advance_prep true. Require the note when steps include an advance wait. Preserve whether each wait is required or optional and any alternatives the source gives. Do not invent a waiting time.
- ingredients: a nonempty array of objects with id (a unique string), name (a nonempty string), quantity (a string with the amount or measurement description, or an empty string for an explicitly unmeasured ingredient), optional section (the source component title), and optional prep (source preparation, optional-use notes, or a reference cup measure). Keep the ingredient identity in name and put its preparation in prep only if the source calls for it. If the recipe marks the ingredient optional, say so in prep and retain that qualification in any step that uses it. Leave section out for an unsectioned recipe.
- Give every ingredient row an explicit id based on its generic English name, using lowercase ASCII letters (a–z), digits (0–9), and single separating hyphens. For "Jalapeño", use an id such as "jalapeno" and keep "Jalapeño" as the ingredient name. When an ingredient has separate amounts in different sections, retain those rows with unique explicit IDs, such as "oil-marinade" and "oil-topping". Copy each ingredient's id verbatim into ingredient_ids.
- Automatically add a tags array of useful alternate names for each ingredient so those names highlight in the instructions. Include shorter names used in the instructions and common aliases, such as ["chicken"] for "Chicken thighs" or ["sugar", "superfine sugar"] for "Caster sugar". Omit tags only when the ingredient has no useful alternate name. Each tag refers to the existing ingredient. Preserve the full ingredient name and use its ID in ingredient_ids even when the instruction uses a tag. Use the specific ingredient name in instructions where a shorter name would be ambiguous.
- steps: an array in written execution order, or [] if the prep checklist covers the entire recipe. Each step has a unique, descriptive id using lowercase ASCII letters, digits, and single separating hyphens, optional section (a short title such as "Day before", "Cooking", or "Assembly"), optional stage ("prep", "cook", or "finish"), action (one clear, complete instruction), ingredient_ids (an array of matching ingredient IDs, or [] if none), and duration_seconds (the exact timer in nonnegative whole seconds, with 0 when there is no useful single countdown). Use 30 for a 30-second whisk and 300 for a 5-minute simmer. Include any heat level, oven temperature, or appliance power from the recipe in action. The stage label describes the individual step.
- When a step makes a sauce, dressing, or other component that a later step uses, give the making step an optional produces object with id and name. Use a short name consistent with the source and an ID unique among the prepared components, using lowercase ASCII letters, digits, and single separating hyphens. Link the ingredients used to make it in that step's ingredient_ids. In each later step that uses the component, mention its name in the action and add its exact produces.id to prepared_ids, an array of strings even for one component, such as ["chickpea-mixture"]. List only ingredients used directly in that later step in ingredient_ids. Do not repeat the component's ingredients unless the step adds more of them separately. Omit prepared_ids where unused and keep prepared components out of the ingredients array.

Temperatures and timing
- Write all temperatures in °C in step instructions, ingredient prep and advanced prep notes. Use source Celsius values as the basis when available. Convert Fahrenheit using (°F − 32) × 5 ÷ 9. For non-oven temperatures, preserve existing Celsius values and round converted values to the nearest whole °C.
- Give both labeled settings for every oven temperature, with fan always 20°C below conventional. Use the source conventional setting as the basis whenever it is supplied and treat an unlabeled oven temperature as conventional. Convert to Celsius first, round the conventional setting to the nearest 10°C, and subtract 20°C for fan. If the source gives only a fan setting, convert it to Celsius, round it to the nearest 10°C, and add 20°C for conventional. Apply the same rules to each end of an oven temperature range. For example, 350°F conventional becomes "180°C conventional or 160°C fan".
- Keep concrete times and ranges in natural text even when the step has a timer. For example, write "Whisk for 30 seconds" and set duration_seconds to 30. Give each frying, baking, roasting, simmering, or other cooking step a countdown to its first turn, stir, or doneness check. For "Roast for 15–18 minutes until crisp", set duration_seconds to 900 and keep the range and the crispness cue. If the source gives no time, use a conservative first check and identify it as a check in the action. Keep packet instructions when the cooking time depends on the product. Split successive cooking phases when they need separate countdowns.
- Split hands-on advance work from the passive wait. For example, "Whisk the marinade for 30 seconds" uses duration_seconds 30. A separate "Marinate for 24 hours before cooking" step uses timing "advance-wait" and duration_seconds 0. Keep the required wait in the action and advance_prep_note. For 24 hours of marinating plus 2 hours of cooking, cook_time is 120 plus any hands-on prep outside those 2 hours. For a required 3-day wait plus 30 minutes of prep and cooking, cook_time is 30. Include ordinary cooking-session rests and slow cooking in cook_time even when they take several hours.

Recipe quantities
- Store one amount in quantity. The app displays it in the chosen unit system. Use a space between the number and unit, a decimal point without digit grouping, or a fraction such as "1/2 tsp" or "1 1/2 tbsp". Keep genuine source ranges with one unit, such as "2–3 g". For an upper limit, use a number first, such as "120 mL (maximum)". Do not put two equivalents such as "1 cup (250 mL)" in quantity. Put genuine either/or choices and directions like "plus extra to taste" in the relevant prep note or step, and keep the base amount in quantity.
- Move amounts out of ingredient names and into quantity. For "juice of 1/2 lemon", use name "Lemon", quantity "1/2", and prep "Juice the lemon half." If the only amount appears in the method, use it when the source clearly states it is the full amount.
- Preserve source teaspoon and tablespoon amounts as tsp and tbsp for both solids and liquids, including small amounts of spices, baking powder, and oil. For example, keep "1/2 tsp black pepper" and "1 tbsp olive oil" rather than replacing them with grams or mL. Keep any meaningful measure qualifier, such as "1 heaped tsp" or "1 Australian tbsp" when the source specifies a 20 mL tablespoon. Do not invent spoon equivalents when the source supplies only a weight or metric volume.
- For larger measurements, write measured solids in g or kg and liquids in mL or L when conversion is reliable. Prefer metric weights or volumes supplied by the source recipe for larger measurements over recalculating its cup measures. Preserve useful counts such as eggs, onions, cloves, cans, and pinches, and keep "to taste" when appropriate. Put known contents of one whole package in parentheses, for example "1 can (400 g)" or "1 bottle (500 mL)". For half of a 20 g pack, write "1/2 pack (20 g)" if the package count is useful, or "10 g" if measuring by weight. Note any separate drained weight in prep. Do not assume a package size.
- Every ingredient measured in cups must have a metric amount in quantity and its cup measure in prep. Look for the recipe card's metric toggle or printed metric equivalent first. Use the source's metric value even if a generic conversion gives a different result. If no metric equivalent is supplied, use a reliable, conventional conversion for that specific measure.
- Identify the source's measuring convention from its stated unit, conversion table, or stated equivalents. A US customary cup is about 237 mL. Use 250 mL for a standard metric cup unless the source defines a different size. Do not assume a convention from the dish's cuisine. Under the US customary convention, 1 cup of stock is approximately 237 mL. Distinguish oz (weight) from fl oz (volume), and use the correct US or UK fluid-ounce conversion only when the source convention is known.
- Use an ingredient-specific weight equivalent or density to convert solids from volume to mass. The reference must match the ingredient, its form (such as packed, sifted, or chopped), and the cup size. For example, 1 cup of plain/all-purpose flour is approximately 120 g when measured in a US cup with a matching reference. Never use water's density to convert flour or apply the flour example to other ingredients.
- Append the cup measure to prep alongside any existing directions. Label it as the source measure for the original batch and keep the source's convention and qualifiers when known. For stock measured in a US cup, use quantity "237 mL" and prep "Source measure for the original batch: 1 US cup." Do not repeat this fixed reference amount in prep instructions or cooking steps. If I explicitly change the yield before import, adjust both measures to match the imported yield.
- If a cup conversion cannot be verified, ask me for the source metric amount, the cup size, or the measured ingredient weight, whichever is needed. Wait for the answer before returning JSON. Never put a cup-only amount in quantity. For other customary measures without a reliable conversion, keep the qualified source measure where the amount is clear, for example "1 fl oz, system unspecified".
- When a step uses the full listed amount, refer to the ingredient by name and link its ID so the app can show the amount in the selected units and servings. When the source splits an ingredient across steps, preserve the split using a fraction of the total (such as "half the stock") when clear, or keep the explicit portions when needed. Reconcile those portions with the listed total. Keep quantities consistent in prep notes, advanced prep notes, and step instructions, including preserved tsp and tbsp. Use sensible precision and check the arithmetic before rounding.

Recipe sequence
- The app automatically starts with a checklist of only ingredients with nonblank prep notes, including their amounts. Put source directions for simple prep in this checklist only when they can happen before the recipe's steps without changing the order. Keep any prep that depends on timing, another step, or a split quantity at its original place in the instructions. Use a step section such as "Day before" for advance tasks, set advance_prep true, and summarize the source lead time in advance_prep_note.
- Preserve the source's sequence and dependencies, even when stage labels alternate or repeat. For work the source allows to overlap, put the steps in a usable order for someone following them one at a time. Put time-sensitive return actions, such as checking and draining pasta, before optional side work when following that work first would delay the return.
- after: an optional array of earlier step IDs that must be completed before this step can start. Omit it to require the previous written step. Use [] only when the step needs no completed earlier step. When branches rejoin, list all required earlier steps explicitly. A step using a prepared component also requires its producer to be complete.
- timing: omit this field for hands-on work, including timed frying or stirring. Use "hands-off" only for an exact, positive countdown that can run while the cook focuses on another task nearby. Keep hands-on setup, the hands-off countdown, and the return or doneness check in separate steps. Put each timer where its countdown starts. Use "advance-wait" with duration_seconds 0 for marinating waits and other passive advanced prep. When the source allows prep during a marinade, place that prep after starting the marinade and before the step that confirms the wait is complete. If the marinade simply sits while other instructions are completed and has no separate wait, keep that direction with the setup. Advance waits cannot host Meanwhile work.

Optional parallel work (Meanwhile)
- Look for useful work during every genuine hands-off countdown, even if the source does not say "meanwhile". Plan for one cook doing one focused task alongside a single hands-off wait. Keep a complete, usable written order for a cook who declines every offer. Never change cooking times, omit checks or add ingredients to create an overlap.
- Put the untimed return action immediately after the wait, dependent on that wait (for example, check and drain the pasta). It must be possible even when the cook has barely started the side task. Put independent side work after the return in written order. Keep any time-critical next cooking phase with the main sequence.
- meanwhile: optional on the hands-on side step only. Use {"step_id":"boil-pasta","minimum_seconds":300} to link it to an earlier "hands-off" timer. Always give the side step an explicit after array requiring only completed setup or earlier independent work. Never require the running timer, its return or any component that depends on them. At assembly use after to require both branches. A written "while" alone creates no offer.
- minimum_seconds is the minimum time left to START, in whole seconds. Budget for gathering tools, setup, the full task at a relaxed pace, hand washing or clearing up, and at least 2 minutes to switch back. For chopping allow at least twice the usual prep time. Keep duration_seconds for real countdowns only. Leave room to notice the offer. If the task cannot comfortably fit, keep it sequential. Use a source or user-confirmed wait, never an invented first-check time. Reassess each task separately if several fit.
- Prefer tasks that can stop instantly, like chopping herbs or mixing a dressing. A short supervised fry in a separate pan can be the focused task only if everything is ready and there is ample time to finish and take it off the heat before the check. Never treat frying, heating oil, continuous stirring or watching a pot come to the boil as hands-off. Avoid deep-frying, two attention-critical tasks, shared tools or burners in use, raw-food handling that prevents a quick return, and any conflict with the source. When uncertain, keep the steps sequential.
- For an early start, consider a long independent bake, soak or covered rice simmer before unrelated chopping. Keep setup and all prep needed for the timer and its first check up front. Link ingredients accurately. For a substantial independent prep task use a separate stage "prep" step with meanwhile instead of duplicating it in the checklist. Only rely on a finished component waiting if the method allows it, for example rice resting covered off the heat. Preserve the source's holding instructions. Never assume pasta can stay boiling after the timer.
- In the example the onion is already diced. The 10-minute pasta timer allows a 2-minute fry with a 5-minute minimum including setup and return. If done in order, drain the pasta before frying. Serving requires both the drained pasta and fried onions.

Before responding, check every ingredient row, prep note, and step against the source. Verify that every cup measure has a metric quantity and a cup reference in prep. Verify that the servings field contains a positive whole number, estimated if necessary. Remove any other details unsupported by the recipe or my explicit changes and check that all stated ingredients are accounted for. Reread the complete recipe for untranslated text and verify that every ingredient reference uses a generic English name. Verify that every tag and step link refers to the intended ingredient, all temperatures use °C, and every fan setting is 20°C below its conventional setting.

Example:
${fence}json
${JSON.stringify(example, null, 2)}
${fence}

Recipe to convert:
[Add a recipe website URL, paste the recipe text, and/or attach photos or screenshots.]`;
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
      ingredients, steps, image_paths: [], imageEmoji: data.imageEmoji?.trim() || ""
    };
    if (scheduled) RecipeSchedule.validate(recipe);
    else if (advance_prep && data.cook_time_excludes_advance_wait !== undefined) {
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
