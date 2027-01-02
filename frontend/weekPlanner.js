const WeekPlanner = (() => {
  const escape = value => Forms.escapeHtml(value);
  const dateLabel = new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short"});
  const rangeLabel = new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",year:"numeric"});
  const weekday = new Intl.DateTimeFormat("en-GB",{weekday:"short"});
  const dateAt = (start,index) => {
    const date = new Date(start + "T12:00:00");
    date.setDate(date.getDate()+index);
    return date;
  };

  function localDate(date) {
    return [date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
  }
  function planPeriod(plan,today = new Date()) {
    const now = localDate(today);
    if(plan.start>now) return "future";
    return localDate(dateAt(plan.start,plan.days.length-1))<now ? "past" : "current";
  }
  function planPicker(plans,browserPlans,plan) {
    const saved = plans.find(item => item.id===plan.id);
    function label(item) {
      const range = rangeLabel.formatRange(dateAt(item.start,0),dateAt(item.start,item.days.length-1));
      return `<span>${escape(item.name)}</span><small>${range}</small>`;
    }
    function options(group,title = "",copy = false) {
      if(!group.length) return "";
      const buttons = group.map(item => `<div class="plan-option"><button type="button" data-plan="${escape(item.id)}"
        data-period="${planPeriod(item)}" ${copy?'data-copy':""} ${item===saved?'aria-current="true"':""}>
        ${label(item)}</button>
        ${copy?"":`<button type="button" class="plan-delete" data-delete-plan="${escape(item.id)}"
          aria-label="Delete ${escape(item.name)}" aria-haspopup="dialog">Delete</button>`}</div>`).join("");
      return title ? `<div role="group" aria-label="${title}"><h3>${title}</h3>${buttons}</div>` : buttons;
    }
    return `<span id="plan-picker-label">Your plans</span>
      <details class="filter-select" id="plan-picker">
        <summary class="input filter-summary" aria-labelledby="plan-picker-label plan-selected" data-period="${saved?planPeriod(saved):""}">
          <span id="plan-selected">${saved?label(saved):"New plan"}</span>
        </summary>
        <div class="filter-menu">
          ${!plans.length && !browserPlans.length?'<p class="filter-empty">No saved plans yet.</p>':""}
          ${options(plans)}
          ${options(browserPlans,"Copy from this browser",true)}
        </div>
      </details>`;
  }
  function portions(plan,index,defaultServings) {
    return plan.dayServings?.[index] ?? defaultServings;
  }
  function scheduledMeals(plan,byId,defaultServings) {
    return plan.days.flatMap((id,index) => {
      const recipe = byId.get(id);
      if(!recipe) return [];
      const date = dateAt(plan.start,index);
      const plannedServings = portions(plan,index,defaultServings);
      return [{recipe:plannedServings ? {...recipe,plannedServings} : recipe,dayNumber:index+1,day:weekday.format(date)+" "+dateLabel.format(date),
        start:localDate(date),end:localDate(dateAt(plan.start,index+1))}];
    });
  }

  function newPlan(length = 7) {
    const start = localDate(new Date());
    return {id:crypto.randomUUID(),version:0,name:"",start,days:Array(length).fill(null)};
  }

  function recipeFilters({source = "all",meat = [],category = ["Main"],ingredients = "",maxCookMinutes} = {}) {
    const filters = {source,meat:[...meat],category:CookbookSettings.categoryFilter(category),ingredients};
    if(maxCookMinutes!==undefined) filters.maxCookMinutes = maxCookMinutes;
    return filters;
  }

  // Keep the search syntax in saved filters, including quotes around multiword ingredients.
  function ingredientQuery(filters,input = "") {
    const terms = new Map(filters.map(filter => [filter.term.toLowerCase(),filter]));
    for(const entry of input.split(/,|\s+(?=!)/)) {
      const value = entry.trim();
      const exclude = value.startsWith("!");
      const term = value.replace(/^!+/,"").replaceAll('"',"").trim().replace(/\s+/g," ");
      if(term) terms.set(term.toLowerCase(),{term,exclude});
    }
    return [...terms.values()].map(({term,exclude}) =>
      (exclude ? "!" : "") + (/\s|,/.test(term) ? `"${term}"` : term)
    ).join(" ");
  }

  function bindIngredients(form,settings,changed) {
    const input = form.querySelector("#plan-ingredients");
    const list = form.querySelector(".plan-ingredient-list");
    const add = form.querySelector("button[type=submit]");
    let filters = Forms.recipeSearchTerms(settings.ingredients);
    function render() {
      list.innerHTML = filters.map(({term,exclude},index) => `<li class="plan-ingredient">
        <button type="button" class="plan-preference" data-toggle="${index}" aria-pressed="${exclude}"
          aria-label="Exclude ${escape(term)}" title="${exclude?"Include":"Exclude"} ${escape(term)}">
          <span aria-hidden="true">${exclude?"👎":"👍"}</span><span>${escape(term)}</span>
        </button>
        <button type="button" data-delete="${index}" aria-label="Remove ${escape(term)} filter">×</button>
      </li>`).join("");
      add.disabled = !input.value.trim();
    }
    function sync(next) {
      const query = ingredientQuery(next,input.value);
      input.setCustomValidity(query.length>500 ? "Shorten the ingredient filters to 500 characters." : "");
      if(!input.reportValidity()) return false;
      if(settings.ingredients!==query) {
        settings.ingredients = query;
        changed();
      }
      return true;
    }
    function commit() {
      if(!input.value.trim()) return true;
      if(!sync(filters)) return false;
      filters = Forms.recipeSearchTerms(settings.ingredients);
      input.value = "";
      render();
      return true;
    }
    input.oninput = () => {
      add.disabled = !input.value.trim();
      sync(filters);
    };
    input.onkeydown = event => {
      if(event.key==="," && !event.isComposing) {
        event.preventDefault();
        commit();
      }
    };
    form.onsubmit = event => {
      event.preventDefault();
      if(commit()) input.focus();
    };
    list.onclick = event => {
      const button = event.target.closest("button");
      if(!button) return;
      const index = Number(button.dataset.toggle ?? button.dataset.delete);
      const next = filters.slice();
      const toggle = button.hasAttribute("data-toggle");
      if(toggle) next[index] = {...filters[index],exclude:!filters[index].exclude};
      else next.splice(index,1);
      if(!sync(next)) return;
      filters = next;
      render();
      (toggle ? list.querySelector(`[data-toggle="${index}"]`) : input).focus({preventScroll:true});
    };
    render();
    return commit;
  }

  function matchingIds(settings,recipes,favourites) {
    const matches = Forms.recipeSearch(settings.ingredients);
    return recipes.filter(recipe =>
      (settings.source==="all" || favourites[recipe.id]===true) &&
      (settings.maxCookMinutes===undefined || Forms.recipeFilterMinutes(recipe)<=settings.maxCookMinutes) &&
      (!settings.meat.length || settings.meat.includes(recipe.meat_type)) &&
      (!settings.category.length || settings.category.includes(CookbookSettings.categoryName(recipe.category))) &&
      matches(recipe)
    ).map(recipe => recipe.id);
  }

  function fillDays(days,ids,removed = []) {
    const used = new Set(days);
    let pool = ids.filter(id => !used.has(id));
    return days.map((day,index) => {
      if(day || !ids.length) return day;
      if(!pool.length) pool = ids.slice();
      const alternatives = pool.filter(id => id!==removed[index]);
      const choices = alternatives.length ? alternatives : pool;
      const pick = choices[Math.floor(Math.random()*choices.length)];
      pool.splice(pool.indexOf(pick),1);
      return pick;
    });
  }

  function swapDays(days,from,to) {
    [days[from],days[to]] = [days[to],days[from]];
  }

  // Keep the unnamed guest draft separate from named plans and signed-in accounts.
  const tabDrafts = new Map();
  // Back from a recipe must work even when the network drops mid-session.
  // Entries belong to a single authenticated session and expire with it.
  const recipeReturns = new WeakMap();
  function guestDrafts(collection) {
    const key = "lecoookboook.planner.session.v1."+collection;
    return {
      load() {
        let value = tabDrafts.get(key);
        try { value ??= sessionStorage.getItem(key); }
        catch { /* In-memory navigation still works. */ }
        try {
          const state = value ? JSON.parse(value) : null;
          if(!state?.draft || (Array.isArray(state.draft.days) && state.draft.days.length &&
            state.draft.id===state.planId && typeof state.draft.start==="string")) return state;
        } catch { /* A bad session entry must not hide named plans. */ }
        return null;
      },
      save(slot,state) {
        const value = JSON.stringify(state);
        tabDrafts.set(key,value);
        try { sessionStorage.setItem(key,value); }
        catch { return false; }
        return true;
      }
    };
  }

  function storage(collection,token) {
    const key = "lecoookboook.plans.v1."+collection;
    const endpoint = "/api/plans?collection="+collection;
    function localPlans() {
      const plans = JSON.parse(localStorage.getItem(key) || "[]");
      if(!Array.isArray(plans)) throw new Error("Could not read the plans in this browser.");
      return plans;
    }
    return {
      localPlans,
      async load() {
        if(!token) return localPlans();
        return (await CookbookConnection.request(endpoint,{token})).plans;
      },
      async remove({id,version}) {
        if(token) {
          const result = await CookbookConnection.request(endpoint,{token,method:"DELETE",body:{id,version}});
          if(!result?.deleted) throw new Error("Deletion was not confirmed. Reload your plans.");
          return;
        }
        const plans = localPlans();
        if(plans.find(item => item.id===id)?.version!==version) {
          throw new Error("This plan changed in another tab. Reload before deleting it.");
        }
        localStorage.setItem(key,JSON.stringify(plans.filter(item => item.id!==id)));
        ShoppingList.removePlanList(id);
      },
      async save(plan,checklist) {
        if(token) return (await CookbookConnection.request(endpoint,{token,method:"PUT",body:plan})).plan;
        const plans = localPlans();
        const previous = plans.find(item => item.id===plan.id);
        if((previous?.version || 0)!==plan.version) {
          throw Object.assign(new Error("This plan changed in another tab. Reload it or save a copy."),{reason:"planConflict"});
        }
        const saved = {...plan,version:plan.version+1};
        if(checklist) ShoppingList.saveBrowserPlanList(saved.id,checklist);
        try { localStorage.setItem(key,JSON.stringify([saved,...plans.filter(item => item.id!==plan.id)])); }
        catch(error) {
          if(checklist) ShoppingList.removePlanList(saved.id);
          throw error;
        }
        return saved;
      }
    };
  }

  async function mount(root,options) {
    const {collection,token,recipes,favourites,filterSelect,updateFilterSelection,artwork,recipeURL,
      formatTime,toast,onDirty,accountEmail} = options;
    const store = storage(collection,token);
    const drafts = token ? options.account : guestDrafts(collection);
    const byId = new Map(recipes.map(recipe => [recipe.id,recipe]));
    const suggestions = Forms.ingredientTerms(recipes.flatMap(Forms.recipeIngredientNames))
      .sort((a,b) => a.localeCompare(b)).map(name => `<option value="${escape(name)}"></option>`).join("");
    const find = selector => root.querySelector(selector);
    let defaultServings = options.defaultServings;
    let plans, resume, settings, browserPlans = [];
    let plan, baseline, removed, selectedDay, saving = false;
    root.innerHTML = '<p class="card planner-message" role="status">Loading plans…</p>';
    try {
      const cached = options.scrollY!==undefined && recipeReturns.get(drafts);
      if(cached) ({plans,resume,settings} = cached);
      else [plans,resume,settings] = await Promise.all([
        store.load(),drafts?.load("planner"),token && drafts?.load("filters")
      ]);
      recipeReturns.delete(drafts);
      if(token) {
        try { browserPlans = store.localPlans(); }
        catch { /* Browser storage is optional for signed-in accounts. */ }
      }
    } catch(error) {
      if(!root.isConnected) return;
      root.innerHTML = `<div class="card planner-message"><p role="alert">Could not load plans. ${escape(error.message)}</p>
        <button class="button button-ghost">Retry</button></div>`;
      find("button").onclick = () => mount(root,options);
      return;
    }
    if(!root.isConnected) return;

    const selected = plans.find(item => item.id===resume?.planId);
    // Seed the independent filters once from the last draft or saved schedule.
    const previous = resume?.draft || selected || plans[0];
    const stored = token ? settings : resume?.filters;
    settings = recipeFilters(stored || previous);
    if(token && drafts && !stored && previous?.source) drafts.save("filters",settings);
    // A plan deleted in another tab must not reappear as an editable draft or checklist.
    if(!selected && resume?.draft?.version!==0) resume = null;

    let lastBackup, draftChecklist, backedUp = true;
    const modified = () => JSON.stringify(plan)!==baseline;
    const dirty = () => saving || modified() || Boolean(draftChecklist);
    const progress = shopping => ({planId:plan.id,draft:modified() || !plan.version ? plan : null,shopping,
      ...(!plan.version && {checklist:draftChecklist}),
      ...(!token && {filters:settings})});
    function backup(shopping = false,options) {
      const state = progress(shopping);
      const value = JSON.stringify(state);
      if(lastBackup===value || !drafts) return;
      lastBackup = value;
      try { backedUp = drafts.save("planner",state,options)!==false; }
      catch { backedUp = false; }
    }
    const matches = () => matchingIds(settings,recipes,favourites());
    const availableDays = () => plan.days.map(id => byId.has(id) ? id : null);
    function open(saved,copy = false,restore = false) {
      // Plans are sorted by last save, so new plans inherit the last saved length.
      const draft = restore && resume?.draft;
      const source = draft || saved;
      draftChecklist = draft?.version===0 ? resume.checklist : null;
      if(source) {
        const {id,version,name,start,days} = source;
        plan = {id,version,name,start,days:days.slice()};
        if(source.dayServings) plan.dayServings = {...source.dayServings};
      } else plan = newPlan(plans[0]?.days.length);
      if(copy) plan = {...plan,id:crypto.randomUUID(),version:0};
      // A restored draft still needs an explicit Save to replace its named plan.
      const editedDraft = draft && (plan.version || plan.name || plan.dayServings || plan.days.some(Boolean) ||
        plan.start!==localDate(new Date()) || plan.days.length!==(plans[0]?.days.length ?? 7));
      baseline = copy || editedDraft ? "" : JSON.stringify(plan);
      if(restore) lastBackup = JSON.stringify(progress(resume?.shopping===true));
      removed = [];
      selectedDay = null;
      if(restore && resume?.shopping && availableDays().some(Boolean)) shop();
      else draw();
    }
    function draw() {
      const calendarAvailable = token && options.isSignedIn(token);
      root.innerHTML = `<div class="planner-toolbar card">
        ${planPicker(plans,browserPlans,plan)}
        <button class="button button-ghost" id="new-plan">+ New plan</button>
      </div>
      <div class="planner-layout">
        <section class="card plan-controls">
          <div class="card plan-fields">
            <h1>Week planner</h1>
            <label>Plan name<input class="input" id="plan-name" maxlength="100" required placeholder="World Nom-ination" value="${escape(plan.name)}"></label>
            <div class="plan-dates">
              <label>Starts<input class="input" id="plan-start" type="date" min="1000-01-01" max="9999-12-31" required value="${escape(plan.start)}"></label>
              <label>Days<input class="input" id="plan-length" type="number" min="1" max="90" required value="${plan.days.length}"></label>
              <label>Servings<input class="input" type="number" inputmode="numeric" id="plan-servings" min="1" max="${Number.MAX_SAFE_INTEGER}" placeholder="–" value="${escape(defaultServings ?? "")}" title="Default servings for all plans"></label>
            </div>
            <h2>Recipe filters</h2>
            <div class="plan-limits">
              <label>Source<select id="plan-source"><option value="all">All recipes</option><option value="favourites" ${settings.source==="favourites"?"selected":""}>Favourites</option></select></label>
              <label>Max time (min)<input class="input" id="plan-max-time" type="number" inputmode="numeric" min="1" max="${Number.MAX_SAFE_INTEGER}" step="1"
                placeholder="No limit" value="${escape(settings.maxCookMinutes??"")}" aria-describedby="plan-time-tip"></label>
              <p id="plan-time-tip">Cooking time excludes advanced prep waits.</p>
            </div>
            <div class="plan-filters">${filterSelect("meat","Meat",CookbookSettings.meatTypes,settings)}
              ${filterSelect("category","Category",CookbookSettings.categories(),settings)}</div>
            <form id="plan-ingredient-form">
              <label for="plan-ingredients">Ingredients</label>
              <div class="plan-ingredient-add">
                <input class="input" id="plan-ingredients" list="plan-ingredient-options" maxlength="500" placeholder="Ingredient or tag" autocomplete="off">
                <datalist id="plan-ingredient-options">${suggestions}</datalist>
                <button type="submit" class="button button-ghost">Add</button>
              </div>
              <ul class="plan-ingredient-list" aria-label="Ingredient filters" aria-describedby="plan-ingredient-tip"></ul>
              <p id="plan-ingredient-tip">Tap 👍 to switch to 👎 and exclude an ingredient. Filters only apply to empty days.</p>
            </form>
            <p role="status" id="plan-matches"></p>
          </div>
          <div class="card plan-submit">
            <button class="button button-primary" id="plan-fill"></button>
            <button type="button" class="button button-ghost" id="save-plan">Save</button>
            <div id="plan-feedback" role="status"></div>
          </div>
        </section>
        <section class="card plan-schedule">
          <div class="plan-heading"><h2 id="plan-progress"></h2>
            <div class="plan-actions">
              <button class="button button-ghost" id="plan-clear" aria-haspopup="dialog">Clear all</button>
              <button class="button button-ghost" id="plan-shop">Shopping list</button>
              ${calendarAvailable?'<button type="button" class="button button-ghost" id="plan-calendar" aria-haspopup="dialog">Add to calendar</button>':""}
            </div></div>
          <ol id="plan-days"></ol>
        </section>
      </div>
      <dialog id="plan-recipe-dialog" aria-labelledby="plan-recipe-title">
        <form method="dialog">
          <h2 id="plan-recipe-title"></h2>
          <button class="button button-ghost">Cancel</button>
        </form>
        <input class="input" type="search" id="plan-recipe-search" aria-label="Search by recipe name" placeholder="Search by recipe name" autocomplete="off" autofocus>
        <div id="plan-recipe-results"></div>
      </dialog>
      <dialog class="confirm-dialog" id="plan-delete-dialog" aria-labelledby="plan-delete-title" aria-describedby="plan-delete-message">
        <h2 id="plan-delete-title">Delete saved plan?</h2>
        <p id="plan-delete-message"></p>
        <p id="plan-delete-error" role="alert"></p>
        <form method="dialog" class="confirm-actions">
          <button type="submit" class="button button-ghost" autofocus>Cancel</button>
          <button type="button" class="button button-danger" id="plan-delete-confirm">Delete plan</button>
        </form>
      </dialog>
      <dialog class="confirm-dialog" id="plan-clear-dialog" aria-labelledby="plan-clear-title" aria-describedby="plan-clear-message">
        <h2 id="plan-clear-title">Clear all recipes?</h2>
        <p id="plan-clear-message">This removes every recipe from the plan. Your dates and filters will stay the same.</p>
        <form method="dialog" class="confirm-actions">
          <button type="submit" class="button button-ghost" autofocus>Cancel</button>
          <button type="button" class="button button-primary" id="plan-clear-confirm">Clear all</button>
        </form>
      </dialog>`;
      const picker = find("#plan-picker");
      picker.onclick = event => {
        const remove = event.target.closest("[data-delete-plan]");
        if(remove) {
          picker.open = false;
          confirmDelete(plans.find(item => item.id===remove.dataset.deletePlan),remove);
          return;
        }
        const button = event.target.closest("[data-plan]");
        if(!button) return;
        picker.open = false;
        if((!button.hasAttribute("aria-current") || modified()) && discard()) {
          const copy = button.hasAttribute("data-copy");
          open((copy ? browserPlans : plans).find(item => item.id===button.dataset.plan),copy);
        }
        find("#plan-picker summary").focus({preventScroll:true});
      };
      find("#new-plan").onclick = () => {
        if(discard()) { open(); find("#plan-name").focus(); }
      };
      find("#plan-name").oninput = event => { plan.name = event.target.value; updateSave(); };
      find("#plan-start").onchange = event => {
        if(!event.target.reportValidity()) return;
        plan.start = event.target.value;
        drawDays();
      };
      find("#plan-length").onchange = resize;
      find("#plan-servings").oninput = ({target}) => {
        if(!target.validity.valid) return;
        defaultServings = target.value ? target.valueAsNumber : null;
        for(const input of root.querySelectorAll("[data-day-servings]")) refreshPortions(input);
      };
      find("#plan-servings").onchange = ({target}) => {
        if(target.reportValidity()) options.saveDefaultServings(defaultServings);
      };
      const commitIngredients = bindIngredients(find("#plan-ingredient-form"),settings,filtersChanged);
      find("#plan-source").onchange = event => { settings.source = event.target.value; filtersChanged(); };
      find("#plan-max-time").oninput = ({target}) => {
        if(target.validity.valid) {
          if(target.value==="") delete settings.maxCookMinutes;
          else settings.maxCookMinutes = target.valueAsNumber;
          filtersChanged();
        } else changed();
      };
      const menus = find(".plan-filters");
      menus.onchange = event => {
        const {dataset,value,checked} = event.target;
        const key = dataset.filterOption;
        updateFilterSelection(key,value,checked,settings);
        const menu = event.target.closest("details");
        for(const input of menu.querySelectorAll("input")) input.checked = settings[key].includes(input.value);
        menu.querySelector(".filter-clear").disabled = !settings[key].length;
        refreshSummary(menu,key);
      };
      menus.onclick = event => {
        const key = event.target.dataset.clearFilter;
        if(!key) return;
        settings[key] = [];
        const menu = event.target.closest("details");
        for(const input of menu.querySelectorAll("input")) input.checked = false;
        event.target.disabled = true;
        refreshSummary(menu,key);
        menu.open = false;
        menu.querySelector("summary").focus();
      };
      const list = find("#plan-days");
      Forms.bindRowReordering(list,{rowSelector:".plan-day",handleSelector:".ingredient-drag-handle",swap:true},swap);
      const clearDialog = find("#plan-clear-dialog");
      find("#plan-clear").onclick = () => clearDialog.showModal();
      find("#plan-clear-confirm").onclick = () => {
        clearDialog.close();
        removed = plan.days;
        plan.days = Array(plan.days.length).fill(null);
        drawDays();
        (find(".plan-empty:enabled") || find("#save-plan")).focus();
      };
      find("#plan-fill").onclick = () => {
        if(!validFields() || !commitIngredients()) return;
        plan.days = fillDays(availableDays(),matches(),removed);
        removed = [];
        drawDays();
        if(find("#plan-fill").hidden) find("#save-plan").focus({preventScroll:true});
      };
      find("#save-plan").onclick = () => save();
      find("#plan-shop").onclick = () => { if(validFields() && commitIngredients()) shop(); };
      if(calendarAvailable) find("#plan-calendar").onclick = () => {
        if(validFields()) PlanCalendar.open(root,{
          token,collection,planId:plan.id,meals:scheduledMeals(plan,byId,defaultServings),recipeURL,accountEmail
        });
      };
      drawDays();
    }

    function refreshSummary(menu,key) {
      const label = key==="meat" ? "Meat" : "Category";
      const chosen = settings[key];
      const summary = menu.querySelector("summary");
      summary.title = label+" ("+(chosen.join(", ") || "any")+")";
      summary.querySelector("span").textContent = chosen.length>1 ? label+" ("+chosen.length+")" : summary.title;
      filtersChanged();
    }
    function filtersChanged() {
      if(token) {
        try { drafts.save("filters",settings); }
        catch(error) { toast("Could not save your filters. "+error.message); }
      }
      changed();
    }
    function discard() {
      return !saving && (!dirty() || confirm("Discard unsaved changes to this plan?"));
    }
    function validFields() {
      return find("#plan-start").reportValidity() && find("#plan-length").reportValidity() &&
        find("#plan-max-time").reportValidity() && find("#plan-servings").reportValidity() &&
        [...root.querySelectorAll("[data-day-servings]")].every(input => input.reportValidity());
    }
    function resize(event) {
      const input = event.target;
      if(!input.reportValidity()) return;
      const length = input.valueAsNumber;
      const droppedMeals = plan.days.slice(length).some(Boolean);
      if(droppedMeals && !confirm("Remove the recipes after day "+length+"?")) {
        input.value = plan.days.length;
        return;
      }
      plan.days = Array.from({length},(_,i) => plan.days[i] ?? null);
      for(const index of Object.keys(plan.dayServings || {})) {
        if(Number(index)>=length) delete plan.dayServings[index];
      }
      if(!Object.keys(plan.dayServings || {}).length) delete plan.dayServings;
      removed = removed.slice(0,length);
      drawDays();
    }
    function changed() {
      const validTime = find("#plan-max-time").validity.valid;
      const ids = validTime ? matches() : [];
      const days = availableDays();
      const gaps = days.filter(id => !id).length;
      const used = new Set(days);
      const repeats = ids.filter(id => !used.has(id)).length < gaps;
      const summary = find("#plan-matches");
      if(!validTime) summary.textContent = "Enter a whole number of minutes above zero or leave the limit blank.";
      else if(!ids.length) summary.textContent = "No recipes match. Try changing the source or filters.";
      else summary.textContent = `${ids.length} matching recipe${ids.length===1?"":"s"}.${repeats?" Some recipes will repeat.":""}`;
      const fill = find("#plan-fill");
      fill.hidden = !gaps;
      fill.disabled = !ids.length;
      fill.textContent = gaps===days.length ? "Generate plan" : "Fill empty days";
      find("#save-plan").className = gaps ? "button button-ghost" : "button button-primary";
      find("#plan-progress").textContent = `${days.length-gaps} of ${days.length} days filled`;
      find("#plan-clear").disabled = !plan.days.some(Boolean);
      find("#plan-shop").disabled = gaps===days.length;
      const calendar = find("#plan-calendar");
      if(calendar) calendar.disabled = gaps===days.length;
      for(const select of root.querySelectorAll(".plan-empty")) {
        select.disabled = !ids.length;
        if(select.options) select.options.length = 1;
      }
      updateSave();
    }
    function updateSave() {
      find("#save-plan").disabled = saving || (plan.version>0 && !dirty());
      backup();
      onDirty(() => saving || (!backedUp && dirty()));
    }
    function recipeChoices() {
      return matches().map(id => byId.get(id)).sort((a,b) => a.title.localeCompare(b.title));
    }
    function chooseRecipe(index,id) {
      plan.days[index] = id;
      removed[index] = null;
      drawDays();
      find(`[data-day="${index}"] .plan-recipe`)?.focus({preventScroll:true});
    }
    function searchRecipes(button) {
      const index = Number(button.closest(".plan-day").dataset.day);
      const dialog = find("#plan-recipe-dialog");
      const search = find("#plan-recipe-search");
      const results = find("#plan-recipe-results");
      const choices = recipeChoices();
      find("#plan-recipe-title").textContent = button.getAttribute("aria-label");
      search.value = "";
      search.oninput = () => {
        const words = search.value.trim().toLocaleLowerCase().split(/\s+/);
        results.innerHTML = choices.filter(recipe => {
          const title = Forms.displayText(recipe.title).toLocaleLowerCase();
          return words.every(word => title.includes(word));
        }).map(recipe => `<button type="button" data-choice="${escape(recipe.id)}">${Forms.escapeDisplayText(recipe.title)}</button>`).join("")
          || '<p role="status">No matching recipes.</p>';
        results.scrollTop = 0;
      };
      results.onclick = event => {
        const choice = event.target.closest("[data-choice]");
        if(!choice) return;
        dialog.close();
        chooseRecipe(index,choice.dataset.choice);
      };
      search.oninput();
      dialog.showModal();
    }
    function inheritedPortions(recipe) {
      return defaultServings || (recipe?.servings && (RecipeUnits.servingOverride(recipe.id) || recipe.servings)) || "–";
    }
    function refreshPortions(input) {
      const index = Number(input.dataset.dayServings);
      const recipe = byId.get(plan.days[index]);
      input.placeholder = inheritedPortions(recipe);
      const link = input.closest(".plan-day").querySelector(".plan-recipe");
      if(link) link.href = recipeURL(recipe.id,portions(plan,index,defaultServings));
    }
    function drawDays() {
      selectedDay = null;
      const list = find("#plan-days");
      list.innerHTML = plan.days.map((id,index) => {
        const recipe = byId.get(id);
        const date = dateAt(plan.start,index);
        const label = weekday.format(date)+" "+dateLabel.format(date);
        const prompt = id ? "Recipe unavailable" : "Choose recipe…";
        const time = recipe && formatTime(Forms.recipeCookMinutes(recipe));
        return `<li class="plan-day" data-day="${index}">
          <button class="ingredient-drag-handle" type="button" draggable="true" aria-label="Swap ${label}" aria-pressed="false" title="Drag or select two days">
            <span class="plan-grip">⠿</span>
            <span class="plan-date"><strong>${weekday.format(date)}</strong><small>${dateLabel.format(date)}</small></span>
            ${recipe?`<span class="plan-photo">${artwork(recipe,"plan-emoji",{lazy:true})}</span>`:""}
          </button>
          ${recipe?`<a class="plan-recipe" href="${escape(recipeURL(id,portions(plan,index,defaultServings)))}" draggable="false">
              ${Forms.escapeDisplayText(recipe.title)}<small>${escape([recipe.meat_type,time].filter(Boolean).join(" · "))}</small></a>`
            : `<select class="plan-empty" aria-label="Choose a recipe for ${label}"><option value="">${prompt}</option></select>
              <button type="button" class="plan-empty" aria-haspopup="dialog" aria-label="Choose a recipe for ${label}">${prompt}</button>`}
          ${recipe && !recipe.servings ? '<small class="plan-unscaled">Original amounts</small>' :
            `<label class="plan-portions">Servings<input class="input" type="number" inputmode="numeric" min="1" max="1000000"
              data-day-servings="${index}" aria-label="Servings for ${label}" placeholder="${escape(inheritedPortions(recipe))}" value="${escape(plan.dayServings?.[index] ?? "")}"></label>`}
          ${id?`<button type="button" class="plan-remove" data-remove="${index}" aria-label="Remove recipe for ${label}" title="Remove recipe">×</button>`:""}
        </li>`;
      }).join("");
      list.onclick = event => {
        const link = event.target.closest(".plan-recipe");
        if(link && options.openRecipe && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
          event.preventDefault();
          if(token && drafts) recipeReturns.set(drafts,{plans,settings,resume:structuredClone(progress(false))});
          options.openRecipe(link.getAttribute("href"));
          return;
        }
        const picker = event.target.closest("button.plan-empty");
        if(picker) return searchRecipes(picker);
        const remove = event.target.closest("[data-remove]");
        if(remove) {
          const index = Number(remove.dataset.remove);
          removed[index] = plan.days[index];
          plan.days[index] = null;
          drawDays();
          return;
        }
        const handle = event.target.closest(".ingredient-drag-handle");
        if(!handle) return;
        const row = handle.closest(".plan-day");
        if(selectedDay) swap(selectedDay,row);
        else {
          selectedDay = row;
          handle.setAttribute("aria-pressed","true");
        }
      };
      // Populate just the picker being opened, even on long plans.
      function populate(event) {
        const select = event.target.closest("select.plan-empty");
        if(!select || select.disabled || select.options.length>1) return;
        for(const recipe of recipeChoices()) select.add(new Option(Forms.displayText(recipe.title),recipe.id));
      }
      list.onpointerdown = populate;
      list.onkeydown = populate;
      list.oninput = ({target}) => {
        if(!target.matches("[data-day-servings]") || !target.validity.valid) return;
        const index = target.dataset.dayServings;
        if(target.value) (plan.dayServings ??= {})[index] = target.valueAsNumber;
        else if(plan.dayServings) {
          delete plan.dayServings[index];
          if(!Object.keys(plan.dayServings).length) delete plan.dayServings;
        }
        refreshPortions(target);
        updateSave();
      };
      list.onchange = event => {
        if(!event.target.matches(".plan-empty") || !event.target.value) return;
        const index = Number(event.target.closest(".plan-day").dataset.day);
        chooseRecipe(index,event.target.value);
      };
      changed();
    }
    function swap(a,b) {
      const from = Number(a.dataset.day), to = Number(b.dataset.day);
      swapDays(plan.days,from,to);
      swapDays(removed,from,to);
      drawDays();
      find(`[data-day="${to}"] button`).focus({preventScroll:true});
    }
    function shop() {
      backup(true);
      root.innerHTML = '<div class="shopping-page plan-list"></div>';
      const draft = !plan.version && {
        checklist:draftChecklist,
        save(data,options) {
          draftChecklist = data;
          backup(true,options);
          onDirty(() => saving || !backedUp);
        }
      };
      ShoppingList.showPlanList(find(".plan-list"),plan,scheduledMeals(plan,byId,defaultServings),toast,draw,draft);
      root.scrollIntoView({block:"start"});
    }
    function confirmDelete(item,button) {
      const dialog = find("#plan-delete-dialog");
      const current = item.id===plan.id;
      const edits = current && modified() ? " Unsaved changes to this plan will also be lost." : "";
      const range = rangeLabel.formatRange(dateAt(item.start,0),dateAt(item.start,item.days.length-1));
      find("#plan-delete-message").textContent =
        `This permanently deletes “${item.name}” (${range}) and its shopping list.${edits} Recipes and calendar events stay unchanged.`;
      const error = find("#plan-delete-error");
      error.textContent = "";
      dialog.oncancel = event => { if(saving) event.preventDefault(); };
      dialog.onclose = () => { if(root.isConnected) find("#plan-picker summary").focus(); };
      const confirmButton = find("#plan-delete-confirm");
      confirmButton.onclick = async () => {
        if(saving) return;
        saving = true;
        confirmButton.textContent = "Deleting…";
        dialog.inert = true;
        onDirty(dirty);
        try {
          await store.remove(item);
          if(token) drafts.forgetChecklist(item.id);
          if(!root.isConnected) return;
          plans = plans.filter(other => other.id!==item.id);
          dialog.close();
          if(current) open();
          else button.closest(".plan-option").remove();
          if(!plans.length && !browserPlans.length && !current) {
            find("#plan-picker .filter-menu").innerHTML = '<p class="filter-empty">No saved plans yet.</p>';
          }
          toast("Plan deleted.");
        } catch(cause) {
          error.textContent = "Could not delete the plan. "+cause.message;
        } finally {
          saving = false;
          confirmButton.textContent = "Delete plan";
          dialog.inert = false;
          if(root.isConnected) updateSave();
        }
      };
      dialog.showModal();
    }
    async function save({copy = false} = {}) {
      if(saving || !validFields() || !find("#plan-ingredients").reportValidity()) return;
      const name = find("#plan-name");
      name.value = name.value.trim();
      if(!name.reportValidity()) return;
      const submission = {...plan,name:name.value};
      if(copy) Object.assign(submission,{id:crypto.randomUUID(),version:0});
      saving = true;
      onDirty(dirty);
      root.inert = true;
      const feedback = find("#plan-feedback");
      feedback.textContent = "Saving…";
      let saved;
      try {
        saved = await store.save(submission,draftChecklist);
        if(token && draftChecklist) drafts.save(saved.id,draftChecklist,{create:true});
        if(!root.isConnected) return;
        plans = [saved,...plans.filter(item => item.id!==saved.id)];
        open(saved);
        toast("Plan saved. Thyme well spent!");
      } catch(error) {
        feedback.textContent = (saved ? "Plan saved. Your checklist is still in the draft. " : "Could not save. ")+error.message;
        if(error.reason==="planConflict") {
          feedback.insertAdjacentHTML("beforeend",'<button class="button button-ghost" id="plan-reload">Reload plans</button> <button class="button button-ghost" id="plan-copy">Save a copy</button>');
          find("#plan-copy").onclick = () => save({copy:true});
          find("#plan-reload").onclick = () => {
            if(!discard()) return;
            drafts?.save("planner",{planId:plan.id,draft:null,shopping:false,...(!token && {filters:settings})});
            mount(root,options);
          };
        }
      } finally {
        saving = false;
        root.inert = false;
        if(root.isConnected) updateSave();
      }
    }
    open(selected || (!resume?.draft && plans[0]),false,true);
    if(options.scrollY!==undefined) requestAnimationFrame(() => {
      if(root.isConnected) window.scrollTo(0,options.scrollY);
    });
  }
  return {mount,newPlan,recipeFilters,ingredientQuery,matchingIds,fillDays,swapDays,planPeriod,planPicker,scheduledMeals};
})();
