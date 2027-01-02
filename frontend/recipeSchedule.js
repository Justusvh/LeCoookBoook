const RecipeSchedule = (() => {
  const scheduleVersion = 5;
  const stepId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const wholeSeconds = value => Number.isSafeInteger(value) && value >= 0;
  const object = value => value !== null && typeof value === "object" && !Array.isArray(value);

  function invalidStep(index, message) {
    return Object.assign(new Error(`Step ${index + 1} ${message}`), {stepIndex: index});
  }

  function plan(recipe) {
    if (!Array.isArray(recipe.steps)) throw new Error("Use a list of recipe steps.");
    const earlier = new Map();
    const producers = new Map();
    return recipe.steps.map((step, index) => {
      const invalid = message => invalidStep(index, message);
      if (!object(step) || typeof step.id !== "string" || !stepId.test(step.id) || earlier.has(step.id)) {
        throw invalid("needs a unique step ID using lowercase letters, digits and hyphens.");
      }
      if (typeof step.action !== "string" || !step.action.trim()) {
        throw invalid("needs instructions.");
      }
      if (!wholeSeconds(step.duration_seconds)) {
        throw invalid("duration_seconds must be a whole number 0 or greater.");
      }

      const timing = step.timing === undefined ? "hands-on" : step.timing;
      if (timing !== "hands-on" && timing !== "hands-off" && timing !== "advance-wait") {
        throw invalid("has an invalid timing type.");
      }
      if (timing === "hands-off" && step.duration_seconds === 0) {
        throw invalid("needs a countdown for a hands-off wait.");
      }
      if (timing === "advance-wait") {
        if (recipe.advance_prep !== true || typeof recipe.advance_prep_note !== "string" || !recipe.advance_prep_note.trim()) {
          throw invalid("needs an advanced prep note for the advance wait.");
        }
        if (step.duration_seconds !== 0) throw invalid("must use instructions for the advance wait and leave its timer at zero.");
      }

      let after = step.after;
      if (after === undefined) after = index ? [recipe.steps[index - 1].id] : [];
      if (!Array.isArray(after) || new Set(after).size !== after.length || after.some(id => !earlier.has(id))) {
        throw invalid("prerequisites must be unique IDs of earlier steps.");
      }
      const inputs = step.prepared_ids === undefined ? [] : step.prepared_ids;
      if (!Array.isArray(inputs) || inputs.some(id => !producers.has(id))) {
        throw invalid("can only use components made in earlier steps.");
      }
      const prerequisites = [...new Set([...after, ...inputs.map(id => producers.get(id))])];

      let meanwhile;
      if (step.meanwhile !== undefined) {
        const link = step.meanwhile;
        const host = object(link) ? earlier.get(link.step_id) : undefined;
        if (timing !== "hands-on" || host?.timing !== "hands-off") {
          throw invalid("Meanwhile needs a hands-on step linked to an earlier hands-off wait.");
        }
        if (!wholeSeconds(link.minimum_seconds) || link.minimum_seconds <= step.duration_seconds ||
            link.minimum_seconds > host.step.duration_seconds) {
          throw invalid("Meanwhile needs a minimum time that includes room to switch back and fits within the hands-off countdown.");
        }
        // A step offered during the wait cannot depend on the wait finishing.
        const pending = [...prerequisites];
        const visited = new Set();
        while (pending.length) {
          const id = pending.pop();
          if (id === host.id) throw invalid("depends on the hands-off wait finishing. Change its prerequisites to use Meanwhile.");
          if (visited.has(id)) continue;
          visited.add(id);
          const prerequisite = earlier.get(id);
          const prerequisiteHost = earlier.get(prerequisite.meanwhile?.step_id);
          if (prerequisite.index > host.index && (!prerequisiteHost || prerequisiteHost.index > host.index)) {
            throw invalid("depends on a step that cannot run before or during this hands-off wait.");
          }
          pending.push(...prerequisite.after);
        }
        meanwhile = {step_id: host.id, minimum_seconds: link.minimum_seconds};
      }

      if (step.produces != null) {
        const id = step.produces.id;
        if (typeof id !== "string" || !id.trim() || producers.has(id)) {
          throw invalid("needs a unique ID for the component it makes.");
        }
        producers.set(id, step.id);
      }
      const entry = {step, id: step.id, after: prerequisites, meanwhile, timing, index};
      earlier.set(step.id, entry);
      return entry;
    });
  }

  // Recognise only unambiguous production counts in older instructions. Keep
  // measurements, temperatures, clock times and pan capacities literal.
  const production = /\b((?:makes?|yields?|into|shape|form|roll)\s+(?:about\s+)?)([1-9]\d{0,5})(?=\s+(?:(?:equal|small|large|dough|even|sized)\s+)*(?:meatballs?|balls?|naans?|flatbreads?|pitas?|tortillas?|patties|portions?|cookies?|biscuits?|buns?|rolls?|pancakes?|dumplings?|skewers?|fritters?|muffins?|waffles?)\b)/gi;
  function baseYield(recipe) {
    if (Number.isSafeInteger(recipe.yield_count) && recipe.yield_count > 0) return recipe.yield_count;
    const counts = new Set();
    for (const step of recipe.steps || []) {
      for (const match of String(step?.action || "").matchAll(production)) counts.add(Number(match[2]));
    }
    return counts.size === 1 ? [...counts][0] : null;
  }

  function scaleCount(count, scale = 1) {
    return count && Math.max(1, Math.round(count * scale));
  }
  function scaledYield(recipe, scale) {
    return scaleCount(baseYield(recipe), scale);
  }

  function instruction(step, recipe, count, basePieces) {
    const action = step.action || "";
    if (!count) return action;
    const base = basePieces ?? baseYield(recipe);
    return action.replace(production, (match, prefix, number) => Number(number) === base ? prefix + count : match)
      .replaceAll("{count}", String(count));
  }

  function batchSize(step) {
    if (step.batch_size != null) return step.batch_size;
    const action = step.action || "";
    if (/\b(?:per (?:side|batch)|each side|both sides|in batches|per pan)\b/i.test(action)) return 0;
    if (/\beach takes\b/i.test(action)) return 1;
    if (!/\b(?:cook|fry|grill|toast|bake|sear|pan-fry)\b/i.test(action)) return 0;
    return /\b(?:individually|one at a time|one by one|(?:minutes?|mins?|seconds?|secs?) each|cook each|fry each|grill each)\b/i.test(action) ? 1 : 0;
  }

  function batches(step, count) {
    const size = count && batchSize(step);
    return size ? Math.ceil(count / size) : 1;
  }

  function validate(recipe) {
    const count = recipe.yield_count;
    if (count != null && (!Number.isSafeInteger(count) || count < 1 || count > 1000000)) {
      throw new Error("Enter a whole number of pieces between 1 and 1,000,000.");
    }
    for (const [index, step] of (Array.isArray(recipe.steps) ? recipe.steps : []).entries()) {
      if (typeof step?.action === "string" && step.action.includes("{count}") && !count) {
        throw invalidStep(index, "needs a piece count for {count}.");
      }
      if (step?.batch_size == null) continue;
      if (!Number.isSafeInteger(step.batch_size) || step.batch_size < 0 || step.batch_size > 1000000) {
        throw invalidStep(index, "needs a whole number of pieces per timer.");
      }
      if (step.batch_size && (!count || !(step.duration_seconds > 0) || step.timing === "advance-wait")) {
        throw invalidStep(index, "needs a recipe piece count and a countdown for repeated batches.");
      }
    }
    if (recipe.schema_version !== scheduleVersion) return;
    if (!Number.isSafeInteger(recipe.cook_time) || recipe.cook_time < 1) {
      throw new Error("Enter a recipe time in whole minutes greater than zero.");
    }
    const steps = plan(recipe);
    if (steps.some(({step}) => Math.ceil(step.duration_seconds / 60) > recipe.cook_time)) {
      throw new Error("Recipe time must cover the longest step countdown.");
    }
  }

  return {scheduleVersion, plan, validate, baseYield, scaleCount, scaledYield, instruction, batchSize, batches};
})();

if (typeof module !== "undefined" && module.exports) module.exports = RecipeSchedule;
