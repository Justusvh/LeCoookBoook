const CookMode = (() => {
  // Keep the optional second checklist outside the recipe's numbered steps.
  const remainingPrep=-1;
  // state is the focused dish. Only the meal owns browser resources.
  let meal=null,state=null;
  const {secondsLeft,ingredientPrepNote,prepWindow}=CookSession;
  function open(recipe,onExit,onHelp,showRating,options={}) {
    close();
    const {saved,scope,catalog=()=>[],favourites=()=>({}),selections}=options;
    const session=saved?CookSession.restore(saved):CookSession.create(selections||[{recipe}]);
    Object.assign(session,{
      anchor:recipe.id,scope,catalog,favourites,onExit,onHelp,showRating,ticker:null,
      wakeLock:null,wakeRequest:null,wakeRelease:null,wakeStatus:wakeLockSupported()?"off":"unavailable",
      fullscreen:false,audioContext:null,alarmSource:null,alarm:false
    });
    meal=session;
    state=meal.dishes.find(dish=>dish.key===saved?.active)||meal.dishes[0];
    document.addEventListener("visibilitychange",updateTimers);
    document.addEventListener("keydown",navigate);
    if(saved&&meal.dishes.some(dish=>[...dish.timers.values()].some(timer=>timer.startedAt!==null||timer.alert))) {
      meal.restoreSound=true;
      document.addEventListener("click",unlockAudio,{once:true});
    }
    render();
    enterFullscreen(session);
    if(!allFinished()) requestWakeLock(session);
  }
  function allFinished() { return meal.dishes.every(dish=>dish.finished); }
  function unlockAudio() {
    if(!meal) return;
    meal.restoreSound=false;
    const prompt=document.getElementById("cook-restore-sound");
    if(prompt) prompt.hidden=true;
    enableTimerAudio(meal);
    if(meal.alarm&&!meal.alarmSource) playAlarm(meal);
  }
  function checkpoint() {
    if(!meal.scope) return;
    try { CookSession.save(meal.scope,meal,state); }
    catch {
      CookSession.discard(meal.scope);
      const warning=document.getElementById("cook-storage-warning");
      if(warning) warning.hidden=false;
    }
  }
  async function enterFullscreen(session) {
    // The browser's fullscreen notice can cover the cooking controls on phones.
    const skipFullscreen=globalThis.matchMedia?.("(max-width:767px), (pointer:coarse), (display-mode:standalone)").matches;
    if(navigator.standalone||skipFullscreen) return;
    if(document.fullscreenElement||navigator.userActivation?.isActive===false) return;
    if(!document.documentElement.requestFullscreen) return;
    try {
      await document.documentElement.requestFullscreen();
      if(meal===session) session.fullscreen=true;
      else if(!meal) await document.exitFullscreen();
    } catch {}
  }
  function wakeLockSupported() { return typeof navigator.wakeLock?.request==="function"; }
  function updateWakeLock(session) {
    if(meal!==session) return;
    const button=document.getElementById("screen-toggle");
    if(!button) return;
    const status=session.wakeStatus;
    const label={on:"On",off:"Off",pending:"Starting…",stopping:"Stopping…",unavailable:"Unavailable",error:"Off"}[status];
    const help={
      on:"Screen awake is on. Keep the screen from locking while coooking. Click to turn off.",
      off:"Screen awake is off. Your screen may lock. Click to keep it awake while coooking.",
      pending:"Requesting screen awake. Click to cancel.",
      stopping:"Turning screen awake off.",
      unavailable:"This browser cannot keep the screen awake. Your screen may lock while coooking.",
      error:"Could not keep the screen awake. Your screen may lock. Click to try again."
    }[status];
    const description=session.wakeReleaseError&&status==="on"?"Could not turn screen awake off. It is still on. Click to try again.":help;
    button.dataset.state=status;
    button.disabled=status==="unavailable"||status==="stopping";
    button.setAttribute("aria-pressed",String(Boolean(session.wakeLock)));
    button.setAttribute("title",description);
    button.setAttribute("aria-label",`Keep screen awake: ${label}. ${description}`);
    document.getElementById("screen-status").textContent=`Screen awake: ${label}`;
  }
  async function requestWakeLock(session) {
    if(meal!==session||!wakeLockSupported()||session.wakeLock||session.wakeRequest||session.wakeRelease) return;
    const request={};
    session.wakeRequest=request;
    session.wakeReleaseError=false;
    session.wakeStatus="pending";
    updateWakeLock(session);
    try {
      const lock=await navigator.wakeLock.request("screen");
      if(meal!==session||session.wakeRequest!==request) {
        try { await lock.release(); } catch {}
        return;
      }
      session.wakeRequest=null;
      session.wakeLock=lock.released?null:lock;
      session.wakeStatus=session.wakeLock?"on":"off";
      lock.addEventListener("release",()=>{
        if(session.wakeLock!==lock) return;
        session.wakeLock=null;
        session.wakeRelease=null;
        session.wakeStatus="off";
        updateWakeLock(session);
      },{once:true});
      updateWakeLock(session);
    } catch {
      if(session.wakeRequest!==request) return;
      session.wakeRequest=null;
      session.wakeStatus="error";
      updateWakeLock(session);
    }
  }
  async function releaseWakeLock(session) {
    if(session.wakeRelease) return;
    const lock=session.wakeLock;
    session.wakeRequest=null;
    session.wakeReleaseError=false;
    session.wakeStatus=lock?"stopping":wakeLockSupported()?"off":"unavailable";
    updateWakeLock(session);
    if(!lock) return;
    const release={};
    session.wakeRelease=release;
    try {
      await lock.release();
      if(session.wakeLock===lock) {
        session.wakeLock=null;
        session.wakeStatus="off";
      }
    } catch {
      if(session.wakeLock===lock) {
        session.wakeLock=lock.released?null:lock;
        session.wakeStatus=session.wakeLock?"on":"off";
        session.wakeReleaseError=Boolean(session.wakeLock);
      }
    } finally {
      if(session.wakeRelease===release) session.wakeRelease=null;
      updateWakeLock(session);
    }
  }
  function format(seconds) {
    seconds=Math.ceil(seconds);
    const m=Math.floor(seconds/60), s=seconds%60;
    return `${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;
  }
  function stepDuration(index) {
    const step=state.steps[index-1];
    if(state.recipe.schema_version===RecipeSchedule.scheduleVersion&&step?.timing==="advance-wait") return 0;
    return Forms.stepDurationSeconds(step);
  }
  function currentTimer() {
    if(state.index===remainingPrep||isReviewing()) return null;
    if(!state.timers.has(state.index)) {
      const duration=stepDuration(state.index);
      if(!duration) return null;
      state.timers.set(state.index,{remaining:duration,startedAt:null,finished:false,alert:false});
    }
    return state.timers.get(state.index);
  }
  function isReviewing() {
    return state.plan&&(state.index===0||state.completed.has(state.index));
  }
  function ready(index) { return CookSession.ready(state,index); }
  function nextReady() {
    if(state.deferred&&state.completed.has(state.early.wait+1)) return remainingPrep;
    return state.plan.findIndex((entry,index)=>ready(index+1))+1;
  }
  function updateEarlyStart() {
    const button=document.getElementById("cook-early");
    if(!button) return;
    button.disabled=state.early.required.some(index=>!state.prepared.has(index));
    button.hidden=state.early.optional.every(index=>state.prepared.has(index));
  }
  function startEarly() {
    state.deferred=state.early.optional.filter(index=>!state.prepared.has(index));
    resumeStep(nextReady());
  }
  function opportunity(now) {
    if(!state.plan||state.overlap||isReviewing()||state.index===remainingPrep) return null;
    const wait=state.plan[state.index-1];
    const timer=state.timers.get(state.index);
    if(wait.timing!=="hands-off"||!timer||timer.finished||timer.declined) return null;
    const remaining=CookSession.workWindow(meal,state,timer,now);
    if(state.deferred&&state.early.wait===state.index) {
      const minimum=prepWindow(state.deferred.length);
      return {index:remainingPrep,minimum,fits:remaining>=minimum};
    }
    const candidates=state.plan.filter(({meanwhile,index})=>
      meanwhile?.step_id===wait.id&&ready(index+1));
    const side=candidates.find(({meanwhile})=>remaining>=meanwhile.minimum_seconds);
    const entry=side||candidates[0];
    return entry?{index:entry.index+1,minimum:entry.meanwhile.minimum_seconds,fits:Boolean(side)}:null;
  }
  function stepLabel(index) {
    if(index===remainingPrep) return "Finish ingredient prep";
    const action=Forms.displayText(state.steps[index-1].action).trim().replace(/\s+/g," ");
    return `Step ${index}${action?` · ${action}`:""}`;
  }
  function backgroundTimer(index) {
    return Boolean(state.preview)||index!==state.index;
  }
  function timerPrefix(index) {
    return backgroundTimer(index)?`background-${index}-`:"";
  }
  function timerZone(index) {
    const prefix=timerPrefix(index);
    return `<section class="timer-zone" aria-label="Coooking timer for step ${index}">
      <button type="button" class="timer-circle" id="${prefix}timer-toggle" ${prefix?"":'aria-keyshortcuts="Space"'} aria-label="Start timer" aria-describedby="${prefix}timer-text" aria-pressed="false"><span class="timer-text" id="${prefix}timer-text"></span><span class="timer-action" id="${prefix}timer-action">Start</span></button>
      <div class="timer-controls">
        <button type="button" id="${prefix}timer-minus" aria-label="Subtract one minute">−1 min</button>
        <button type="button" id="${prefix}timer-plus" aria-label="Add one minute">+1 min</button>
        <button type="button" id="${prefix}timer-minus-seconds" aria-label="Subtract ten seconds">−10 sec</button>
        <button type="button" id="${prefix}timer-plus-seconds" aria-label="Add ten seconds">+10 sec</button>
      </div>
      ${!prefix?`<div class="timer-alerts">
        <button type="button" class="screen-awake-toggle" id="timer-alert-toggle" aria-pressed="false" aria-describedby="timer-alert-note">Notify me when timers finish</button>
        <small id="timer-alert-note" role="status"></small>
      </div>`:""}
      ${!prefix&&!state.plan?`<p class="sr-only" id="timer-status" role="status"></p>
        <button type="button" class="button button-ghost timer-alarm-stop" id="timer-alarm-stop" hidden>Stop alarm</button>`:""}
    </section>`;
  }
  function timerRow(index) {
    const resume=index===state.index;
    const timed=state.timers.has(index);
    const name=meal.dishes.length>1?Forms.displayText(state.recipe.title)+" · ":"";
    const label=name+(index===0?"Prepare ingredients":stepLabel(index));
    const button=`<button type="button" class="button button-ghost cook-timer-return" id="${resume?"cook-resume":`cook-timer-return-${index}`}">
      <span class="cook-timer-name">${resume?"<strong>Resume</strong> ":""}${Forms.escapeHtml(label)}</span>
      ${timed?`<span class="cook-timer-value" id="cook-timer-value-${index}"></span>`:""}
      ${resume?"":'<span class="cook-timer-open">Open →</span>'}
    </button>`;
    if(!timed) return button;
    return `<div class="cook-timer-row" id="cook-timer-row-${index}" hidden>
      ${button}
      ${timerZone(index)}
    </div>`;
  }
  function viewingStep() { return !meal.overview&&!state.finished; }
  function timerTray() {
    // All dishes share the same alarm and ticker. The current recipe keeps
    // its full timer controls, other recipes get compact return buttons.
    const others=meal.dishes.filter(dish=>dish!==state||!viewingStep()).flatMap(dish=>
      [...dish.timers.keys()].map(index=>`<button type="button" class="button button-ghost meal-timer" id="meal-timer-${dish.key}-${index}" hidden>
        <span class="cook-timer-name">${Forms.escapeDisplayText(dish.recipe.title)} · Step ${index} · ${Forms.escapeDisplayText(dish.steps[index-1].action)}</span>
        <span class="cook-timer-value" id="meal-time-${dish.key}-${index}"></span>
      </button>`)).join("");
    return `<section class="cook-timers" id="cook-timers" aria-label="Coooking timers" hidden>
      <div class="cook-due" id="cook-due" hidden>
        <strong id="cook-due-text"></strong>
        <button type="button" class="button button-ghost" id="cook-silence">Silence</button>
      </div>
      ${others}
      ${viewingStep()&&state.preview?timerRow(state.index):""}
      ${viewingStep()?[...state.timers.keys()].filter(index=>index!==state.index).map(timerRow).join(""):""}
    </section>
    <p class="sr-only" id="cook-timer-announcement" role="status"></p>`;
  }
  function nextLabel() {
    if(!state.plan) return state.index===state.steps.length?"Finish":"Next →";
    if(!state.steps.length||state.completed.size===state.steps.length) return "Finish";
    if(state.index===remainingPrep) return "Prep complete";
    if(state.index===0) return state.resumeIndex?"Resume coooking":"Next →";
    if(isReviewing()) return "Resume coooking";
    if(state.plan[state.index-1].timing==="advance-wait") return "Wait complete";
    if(state.plan[state.index-1].timing==="hands-off") return "Check and complete";
    return state.completed.size===state.steps.length-1?"Finish":"Complete step";
  }
  function dishName() {
    return meal.dishes.length>1?`<p class="meal-dish-name">${Forms.escapeDisplayText(state.recipe.title)}</p>`:"";
  }
  function prepChecklist() {
    const ingredients=Array.isArray(state.recipe.ingredients)?state.recipe.ingredients:[];
    const system=RecipeUnits.recipeSystem(state.recipe);
    const scale=CookSession.scale(state);
    const deferred=state.index===remainingPrep;
    const groups=Forms.sectionGroups(ingredients);
    const hasSections=groups.some(group=>group.title&&group.items.some(({item})=>ingredientPrepNote(item)));
    const rows=groups.map(group=>{
      const items=group.items.map(({item:ingredient,index})=>{
        const prep=ingredientPrepNote(ingredient);
        if(!prep||deferred&&!state.deferred.includes(index)) return "";
        const quantity=RecipeUnits.formatRecipeQuantity(ingredient.quantity,system,scale,ingredient);
        return `<li><label class="prep-ingredient">
          <input type="checkbox" data-prep-item="${index}" ${state.prepared.has(index)?"checked":""}>
          <span><strong>${Forms.escapeDisplayText(ingredient.name)}</strong>${quantity?` <span class="prep-quantity">${Forms.escapeDisplayText(quantity)}</span>`:""}<span class="prep-note">${Forms.highlightRecipeText(prep,system)}</span></span>
        </label></li>`;
      }).join("");
      if(!items) return "";
      const heading=hasSections?`<li class="prep-section-heading"><h3>${Forms.escapeDisplayText(group.title||"Other ingredients")}</h3></li>`:"";
      return heading+items;
    }).join("");
    const note=typeof state.recipe.advance_prep_note==="string"?state.recipe.advance_prep_note.trim():"";
    const advance=state.recipe.advance_prep===true?`<div class="advance-prep-notice" role="note"><strong><span aria-hidden="true">◷</span> Advanced prep</strong><p>${Forms.highlightRecipeText(note||"Check the advanced prep steps before starting.",system)}</p></div>`:"";
    const early=!state.resumeIndex&&state.early;
    const names=indices=>indices.map(index=>Forms.escapeDisplayText(ingredients[index].name)).join(", ");
    const offer=early?`<aside class="cook-early">
      <strong>Start before finishing prep?</strong>
      <p>${Forms.escapeHtml(stepLabel(early.wait))}</p>
      <p>${early.required.length?`Check off <b>${names(early.required)}</b> first. `:""}Save <b>${names(early.optional)}</b> for the timer if that suits your pace.</p>
    </aside>`:"";
    return `<section class="step-card">${dishName()}<p class="eyebrow">Prep</p><h2 id="cook-step-heading" tabindex="-1">${deferred?"Finish ingredient prep":"Prepare ingredients"}</h2>
      ${advance}${offer}
      ${rows?`<ul class="prep-checklist" id="prep-checklist" role="list">${rows}</ul>`:`<p>${state.steps.length?"No ingredients need prep. Continue to the coooking steps.":"No ingredient prep notes."}</p>`}
    </section>`;
  }
  function ingredientPanel(ingredients) {
    if(!ingredients.length) return "";
    const system=RecipeUnits.recipeSystem(state.recipe);
    const scale=CookSession.scale(state);
    return `<section class="step-ingredient-panel" aria-label="Ingredients for this step" tabindex="0">
      <ul class="step-ingredient-list" role="list">${ingredients.map(({name,ingredient,stepNumber})=>{
        const quantity=ingredient?RecipeUnits.formatRecipeQuantity(ingredient.quantity,system,scale,ingredient):"";
        const prep=ingredientPrepNote(ingredient);
        const note=stepNumber?`Prepared in step ${stepNumber} of the recipe`:Forms.highlightRecipeText(prep,system);
        return `<li><span>${Forms.escapeDisplayText(name)}</span>${quantity?`<strong class="step-ingredient-quantity">${Forms.escapeDisplayText(quantity)}</strong>`:""}${note?`<small class="step-ingredient-prep">${note}</small>`:""}</li>`;
      }).join("")}</ul></section>`;
  }
  function instruction(index,step,ingredients,output) {
    const system=RecipeUnits.recipeSystem(state.recipe);
    const stage=Forms.stepStageLabel(step.stage);
    const title=Forms.stepInstruction(step,ingredients);
    const recipeIngredients=Array.isArray(state.recipe.ingredients)?state.recipe.ingredients:[];
    const mentions=[...recipeIngredients,...ingredients.filter(({ingredient})=>!ingredient),...(output?[output]:[])];
    const section=Forms.sectionName(step.section);
    const makes=output?`<p class="step-component-note">Makes <strong>${Forms.escapeDisplayText(output.name)}</strong></p>`:"";
    let note="";
    if(state.plan?.[index-1]?.timing==="advance-wait") note="Continue when this advance wait is complete.";
    if(state.overlap?.side===index&&!state.completed.has(state.overlap.wait)) {
      note="If the timer rings, pause at a safe point and open the step above. Your place is saved.";
    }
    const duration=state.preview&&stepDuration(index);
    const preview=state.preview?`<p class="eyebrow cook-preview-label">Preview · Step ${index}${duration?` · ${Forms.formatStepDuration(duration)}`:""}</p>`:"";
    return `<section class="step-card">${dishName()}${preview}${section?`<p class="cook-section-title">${Forms.escapeDisplayText(section)}</p>`:""}${stage&&!state.preview?`<p class="eyebrow">${Forms.escapeDisplayText(stage)}</p>`:""}<h2 class="cook-step-instruction" id="cook-step-heading" tabindex="-1">${Forms.highlightIngredients(title,mentions,Forms.permanentIngredients(),system)}</h2>${makes}${note?`<p class="cook-step-note">${note}</p>`:""}</section>`;
  }
  // Browse the remaining written steps without changing the active task or its schedule.
  function upcomingSteps() {
    return state.steps.map((_,i)=>i+1).filter(index=>{
      if(!state.plan) return index>state.index;
      return index!==state.index&&!state.completed.has(index)&&
        index!==state.overlap?.wait&&index!==state.overlap?.side;
    });
  }
  function redraw() {
    document.getElementById("cooking-overlay").remove();
    render();
  }
  function select(dish) {
    state=dish;
    meal.overview=false;
    redraw();
  }
  function overview() {
    meal.overview=true;
    redraw();
  }
  function add(recipe) {
    const finished=allFinished();
    const dish=CookSession.add(meal,recipe);
    if(!dish) return;
    if(finished) {
      state=dish;
      requestWakeLock(meal);
    }
    overview();
  }
  function remove(dish) {
    const name=Forms.displayText(dish.recipe.title);
    confirmTimerStop("Remove "+name+"?","This will discard this dish’s progress and stop only its timers.","Remove dish",()=>{
      meal.dishes=meal.dishes.filter(item=>item!==dish);
      if(state===dish) state=meal.dishes.find(item=>!item.finished)||meal.dishes[0];
      if(allFinished()) releaseWakeLock(meal);
      redraw();
    });
  }
  function resize(dish,count) {
    function apply() {
      dish.servings=count;
      dish.prepared.clear();
      redraw();
    }
    if(dish.prepared.size||dish.index||dish.resumeIndex||dish.timers.size||dish.finished) {
      confirmTimerStop("Change servings?","Recheck the amounts you’ve already prepared. This resets this dish’s ingredient checks and keeps its step and timers.","Change servings",apply);
    } else apply();
  }
  function render() {
    const index=state.preview||state.index;
    const prep=index<=0;
    const timer=viewingStep()&&!state.preview&&currentTimer();
    const step=state.steps[index-1];
    const ingredients=prep?[]:[
      ...Forms.stepIngredients(step,state.recipe.ingredients),
      ...Forms.stepPreparedInputs(step,state.components,index-1)
    ];
    const output=prep?undefined:Forms.stepOutput(step,state.components,index-1);
    const parallel=state.overlap||state.plan?.[index-1]?.timing==="hands-off"&&
      (state.deferred||state.plan.some(entry=>entry.meanwhile?.step_id===step.id));
    const upcoming=upcomingSteps();
    const previewPosition=upcoming.indexOf(state.preview);
    const count=state.steps.length+1;
    const progress=state.plan?state.completed.size+1:state.index+1;
    const heading=meal.overview?`${meal.dishes.length} ${meal.dishes.length===1?"dish":"dishes"}`:state.finished?"Finished":prep?"Prep":`Step ${index} of ${state.steps.length}`;
    document.getElementById("app").insertAdjacentHTML("beforeend",`
      <div class="cooking-overlay${state.finished&&!meal.overview?" cook-finish":""}" id="cooking-overlay" role="dialog" aria-modal="true" aria-label="Coooking mode">
        <header class="cooking-header"><button class="icon-button" id="cook-close" aria-label="Exit coooking mode">←</button>
          <div class="progress-wrap"><div class="progress-text">${heading}</div><div class="progress-track" ${meal.overview?"hidden":""}><div class="progress-bar" style="width:${(progress/count)*100}%"></div></div></div>
          <div class="cooking-header-actions">
            <button type="button" class="screen-awake-toggle" id="screen-toggle" aria-pressed="false"><span aria-hidden="true">☀</span><span id="screen-status" aria-live="polite">Screen awake: Off</span></button>
            ${meal.onHelp?`<button type="button" class="button button-ghost cooking-help" id="cook-help" aria-haspopup="dialog" aria-label="Help" title="Help">${Forms.helpIcon}<span>Help</span></button>`:""}
          </div>
        </header>
        ${CookMealView.navigation(meal,state)}
        <p id="cook-storage-warning" class="meal-warning" role="status" hidden>Recovery unavailable. Keep this page open.</p>
        ${meal.restoreSound?'<button id="cook-restore-sound" type="button" class="button button-ghost">Tap to enable timer sound</button>':""}
        ${timerTray()}
        ${meal.overview?CookMealView.ingredients(meal):state.finished?finishView():`
        <div class="cooking-body${prep?" prep-step":parallel?" with-parallel-timer":""}">
          ${prep?prepChecklist():instruction(index,step,ingredients,output)}
          ${timer?timerZone(index):""}
          ${ingredientPanel(ingredients)}
        </div>
        <footer class="cooking-footer">
          ${!state.preview&&state.early&&!state.resumeIndex&&state.index===0?`<button type="button" class="button button-ghost cook-step-jump" id="cook-early">Start early with step 1 →</button>`:""}
          ${!state.preview&&state.plan?`<button type="button" class="button button-ghost cook-step-jump" id="cook-meanwhile" hidden>
              <strong id="cook-meanwhile-action"></strong><span id="cook-meanwhile-step"></span>
            </button>
            <p class="cook-window-note" id="cook-window-note" hidden></p>
            <button type="button" class="button button-ghost cook-step-jump" id="cook-return" hidden></button>`:""}
          <button class="button button-ghost" id="cook-back" aria-keyshortcuts="ArrowLeft ArrowUp">← Back</button>
          ${!state.preview&&upcoming.length?'<button class="button button-ghost" id="cook-ahead">Look ahead</button>':""}
          <button class="button ${state.preview?"button-ghost":"button-primary"}" id="cook-next" aria-keyshortcuts="ArrowRight ArrowDown"
            ${state.preview&&previewPosition===upcoming.length-1?"disabled":""}>${state.preview?"Look ahead →":nextLabel()}</button>
        </footer>`}
        <dialog class="confirm-dialog" id="cook-confirm" aria-labelledby="cook-confirm-title" aria-describedby="cook-confirm-message">
          <h2 id="cook-confirm-title"></h2>
          <p id="cook-confirm-message"></p>
          <div class="confirm-actions">
            <button type="button" class="button button-ghost" id="cook-confirm-cancel" aria-keyshortcuts="ArrowLeft ArrowUp" autofocus>Cancel</button>
            <button type="button" class="button button-primary" id="cook-confirm-action" aria-keyshortcuts="ArrowRight ArrowDown"></button>
          </div>
        </dialog>
      </div>`);
    bind(upcoming,previewPosition);
    TimerAlerts.bind();
    updateEarlyStart();
    updateWakeLock(meal);
    updateTimers();
    checkpoint();
    document.getElementById("cook-step-heading").focus({preventScroll:true});
  }
  function showPreview(index) {
    state.preview=index;
    redraw();
  }
  function goToStep(index) {
    if(!state.plan&&index!==state.index) {
      const timer=state.timers.get(state.index);
      if(timer&&timer.startedAt===null&&(timer.finished||!timer.paused)) state.timers.delete(state.index);
    }
    state.index=index;
    showPreview(0);
  }
  function resumeStep(index) {
    state.resumeIndex=index;
    goToStep(index);
  }
  function finishOverlapStep() {
    const overlap=state.overlap;
    const {wait,side}=overlap;
    const sideDone=side===remainingPrep?!state.deferred:state.completed.has(side);
    if(sideDone&&state.completed.has(wait)) {
      state.overlap=null;
      return overlap.check&&!state.completed.has(overlap.check)?overlap.check:0;
    }
    if(sideDone) {
      state.overlap=null;
      return wait;
    }
    if(state.index===wait) {
      // An immediate untimed follow-up can make the wait safe before resuming the side step.
      const followUp=state.plan[wait];
      if(wait+1!==side&&followUp?.timing==="hands-on"&&!followUp.step.duration_seconds&&
        followUp.after.includes(state.plan[wait-1].id)&&ready(wait+1)) {
        overlap.check=wait+1;
        return overlap.check;
      }
    }
    return side;
  }
  function confirmTimerStop(title,message,label,onConfirm) {
    const dialog=document.getElementById("cook-confirm");
    const action=document.getElementById("cook-confirm-action");
    document.getElementById("cook-confirm-title").textContent=title;
    document.getElementById("cook-confirm-message").textContent=message;
    action.textContent=label;
    action.onclick=()=>{
      dialog.close();
      onConfirm();
    };
    dialog.showModal();
  }
  function nextStep() {
    if(!state.plan) {
      if(state.index===state.steps.length) {
        if(hasActiveTimers()) confirmTimerStop("Finish coooking?","This will stop this dish’s active timers.","Finish",finish);
        else finish();
      } else goToStep(state.index+1);
      return;
    }
    const timer=state.timers.get(state.index);
    if(!isReviewing()&&timer&&timer.startedAt!==null&&secondsLeft(timer)>0) {
      confirmTimerStop(`Complete step ${state.index}?`,"This will stop the timer early.","Complete step",advanceSchedule);
      return;
    }
    advanceSchedule();
  }
  function advanceSchedule() {
    if(!isReviewing()) {
      if(state.index===remainingPrep) state.deferred=null;
      else state.completed.add(state.index);
      state.timers.delete(state.index);
      const followUp=state.overlap?finishOverlapStep():0;
      if(followUp) { resumeStep(followUp); return; }
      state.resumeIndex=0;
    }
    const index=state.resumeIndex||nextReady();
    if(index) resumeStep(index);
    else {
      updateTimers();
      finish();
    }
  }
  function canDefer() {
    if(state.overlap?.side!==state.index||state.completed.has(state.overlap.wait)) return false;
    const timer=state.timers.get(state.index);
    return !timer||timer.startedAt===null&&!timer.paused&&!timer.finished;
  }
  function back() {
    if(canDefer()) {
      // Return to the normal order without marking the task as done or offering it again.
      const {wait}=state.overlap;
      state.timers.get(wait).declined=true;
      state.overlap=null;
      resumeStep(wait);
      return;
    }
    if(state.index===0) { if(meal.dishes.length>1) overview(); else leave(); return; }
    if(state.index===remainingPrep) { goToStep(state.early.wait+1); return; }
    const previous=state.index-1;
    if(!state.plan) { goToStep(previous); return; }
    let index=previous;
    while(index>0&&!state.completed.has(index)) index--;
    goToStep(index);
  }
  function meanwhile() {
    const offer=opportunity(Date.now());
    if(!offer?.fits||String(offer.index)!==document.getElementById("cook-meanwhile").dataset.step) {
      updateTimers();
      return;
    }
    const index=offer.index;
    if(state.timers.get(state.index).startedAt===null) toggleTimer(state.index);
    state.overlap={wait:state.index,side:index};
    resumeStep(index);
  }
  function otherActiveStep() {
    if(isReviewing()) return state.resumeIndex;
    if(!state.overlap) return 0;
    return [state.overlap.wait,state.overlap.check,state.overlap.side]
      .find(index=>index&&index!==state.index&&!state.completed.has(index))||0;
  }
  function navigate(event) {
    const forward=event.key==="ArrowRight"||event.key==="ArrowDown";
    const backward=event.key==="ArrowLeft"||event.key==="ArrowUp";
    const space=event.key===" ";
    if(!forward&&!backward&&!space||event.defaultPrevented||event.isComposing||
      event.altKey||event.ctrlKey||event.metaKey||event.shiftKey) return;
    if(document.getElementById("meal-picker")?.open||document.getElementById("help-dialog")?.open||event.target?.isContentEditable||
      event.target?.matches?.("input:not([type=checkbox]),textarea,select")) return;
    const confirming=document.getElementById("cook-confirm")?.open;
    if(space) {
      // Leave Space to the focused control when the cook has tabbed away from the instructions.
      if(confirming||(event.target!==document.body&&event.target!==document.getElementById("cook-step-heading"))) return;
      const timer=document.getElementById("timer-toggle");
      if(!timer) return;
      event.preventDefault();
      if(!event.repeat) timer.click();
      return;
    }
    event.preventDefault();
    // A held arrow must never accept a confirmation or skip multiple steps.
    if(event.repeat) return;
    const action=confirming?(forward?"cook-confirm-action":"cook-confirm-cancel"):(forward?"cook-next":"cook-back");
    document.getElementById(action).click();
  }
  function bind(upcoming,previewPosition) {
    document.getElementById("cook-close").addEventListener("click",leave);
    document.getElementById("cook-help")?.addEventListener("click",()=>meal.onHelp({
      steps:state.steps.length>0,
      timers:state.steps.some((_,index)=>stepDuration(index+1)>0),
      early:Boolean(state.early),
      parallel:Boolean(state.plan?.some(entry=>entry.meanwhile)),
      awake:wakeLockSupported()
    }));
    document.getElementById("screen-toggle").addEventListener("click",()=>{
      if(meal.wakeLock||meal.wakeRequest) releaseWakeLock(meal);
      else requestWakeLock(meal);
    });
    CookMealView.bind(meal,state,{select,overview,add,remove,resize,checkpoint});
    document.getElementById("cook-confirm-cancel").addEventListener("click",()=>document.getElementById("cook-confirm").close());
    document.getElementById("cook-silence").addEventListener("click",()=>{
      for(const dish of meal.dishes) for(const timer of dish.timers.values()) timer.alert=false;
      updateTimers();
      checkpoint();
      document.getElementById("cook-step-heading").focus({preventScroll:true});
    });
    for(const dish of meal.dishes) {
      for(const index of dish.timers.keys()) {
        const button=document.getElementById(`meal-timer-${dish.key}-${index}`);
        if(button) button.onclick=()=>{
          state=dish;
          meal.overview=false;
          resumeStep(index);
        };
      }
    }
    if(meal.overview) {
      document.getElementById("cook-back").onclick=()=>select(state);
      const next=document.getElementById("cook-next");
      const target=state.finished?meal.dishes.find(item=>!item.finished)||state:state;
      const name=Forms.displayText(target.recipe.title||"dish");
      next.title=name;
      next.textContent=target.finished?"View result →":target.index||target.resumeIndex?"Resume dish →":"Start dish →";
      next.setAttribute("aria-label",next.textContent+" "+name);
      next.onclick=()=>{
        // Go straight to the first step if all prep has already been done together.
        if(!target.finished&&!target.index&&!target.preview&&!target.resumeIndex&&target.steps.length&&
          !target.recipe.advance_prep&&target.recipe.ingredients.every((item,i)=>!ingredientPrepNote(item)||target.prepared.has(i))) {
          state=target;
          meal.overview=false;
          nextStep();
        } else select(target);
      };
      return;
    }
    if(state.finished) return bindFinish();
    document.getElementById("cook-ahead")?.addEventListener("click",()=>showPreview(upcoming[0]));
    document.getElementById("cook-resume")?.addEventListener("click",()=>showPreview(0));
    document.getElementById("cook-back").addEventListener("click",state.preview?
      ()=>showPreview(upcoming[previewPosition-1]||0):back);
    document.getElementById("cook-next").addEventListener("click",state.preview?
      ()=>showPreview(upcoming[previewPosition+1]):nextStep);
    document.getElementById("cook-early")?.addEventListener("click",startEarly);
    document.getElementById("cook-meanwhile")?.addEventListener("click",meanwhile);
    document.getElementById("cook-return")?.addEventListener("click",()=>{
      const index=otherActiveStep();
      if(index) resumeStep(index);
    });
    for(const index of state.timers.keys()) {
      document.getElementById(`cook-timer-return-${index}`)?.addEventListener("click",()=>resumeStep(index));
      const prefix=timerPrefix(index);
      document.getElementById(prefix+"timer-toggle").addEventListener("click",()=>toggleTimer(index));
      document.getElementById(prefix+"timer-minus").addEventListener("click",()=>adjustTimer(index,-60));
      document.getElementById(prefix+"timer-plus").addEventListener("click",()=>adjustTimer(index,60));
      document.getElementById(prefix+"timer-minus-seconds").addEventListener("click",()=>adjustTimer(index,-10));
      document.getElementById(prefix+"timer-plus-seconds").addEventListener("click",()=>adjustTimer(index,10));
    }
    document.querySelector(".prep-checklist")?.addEventListener("change",event=>{
      const item=event.target;
      const index=Number(item.dataset.prepItem);
      if(item.checked) state.prepared.add(index);
      else state.prepared.delete(index);
      updateEarlyStart();
      checkpoint();
    });
    document.getElementById("timer-alarm-stop")?.addEventListener("click",()=>{
      state.timers.get(state.index).alert=false;
      checkpoint();
      updateTimers();
      document.getElementById("timer-toggle").focus();
    });
  }
  function updateTimerControls(index,timer,now) {
    const prefix=timerPrefix(index);
    const toggle=document.getElementById(prefix+"timer-toggle");
    const running=timer.startedAt!==null;
    const finished=timer.finished;
    setText(document.getElementById(prefix+"timer-text"),format(secondsLeft(timer,now)));
    setText(document.getElementById(prefix+"timer-action"),running?"Pause":finished?"Finished":"Start");
    toggle.setAttribute("aria-label",running?"Pause timer":finished?"Timer finished. Restart timer":"Start timer");
    toggle.setAttribute("aria-pressed",String(running));
    if(!prefix&&!state.plan) {
      setText(document.getElementById("timer-status"),timer.alert?"Timer finished.":"");
      document.getElementById("timer-alarm-stop").hidden=!timer.alert;
    }
  }
  function setText(element,value) {
    if(element.textContent!==value) element.textContent=value;
  }
  function updateTimerTray(now,entries) {
    let activeTimers=0;
    const other=otherActiveStep();
    const multiple=meal.dishes.length>1;
    const due=entries.filter(({dish,index,timer})=>timer.finished&&
      (multiple||meal.overview||dish.plan||backgroundTimer(index)));
    const banner=document.getElementById("cook-due");
    banner.hidden=!due.length;
    if(due.length) {
      const steps=due.map(({index})=>index).join(due.length>2?", ":" and ");
      const label=multiple?due.map(({dish,index})=>`${Forms.displayText(dish.recipe.title)} · Step ${index}`).join(", "):steps;
      setText(document.getElementById("cook-due-text"),multiple?"Check now · "+label:
        due.length>1?`${due.length===2?"Both":"Several"} timers finished. Check steps ${steps}.`:`Timer finished. Check step ${steps}.`);
      document.getElementById("cook-silence").hidden=!due.some(({timer})=>timer.alert);
    }
    const timerLabel=({timer,remaining})=>timer.finished?"Check now":timer.startedAt===null?"Paused · "+format(remaining):format(remaining);
    for(const dish of meal.dishes) {
      const status=document.getElementById("dish-status-"+dish.key);
      if(!status) continue;
      const first=entries.find(entry=>entry.dish===dish);
      status.classList.toggle("is-due",Boolean(first?.timer.finished));
      setText(status,first?timerLabel(first):dish.finished?"✓ Finished":dish.index<=0?"Prep":`Step ${dish.index}/${dish.steps.length}`);
    }
    let external=0;
    for(const entry of entries) {
      const {dish,index,timer}=entry;
      if(dish===state&&viewingStep()) continue;
      const id=`${dish.key}-${index}`;
      const button=document.getElementById("meal-timer-"+id);
      button.hidden=false;
      button.style.order=String(external++);
      button.classList.toggle("is-due",timer.finished);
      setText(document.getElementById("meal-time-"+id),timerLabel(entry)+" →");
    }
    if(viewingStep()) {
      activeTimers=updateDishTimerRows(now,other);
      if(state.plan&&!state.preview) updateScheduledControls(now,other);
    }
    const tray=document.getElementById("cook-timers");
    tray.hidden=!(viewingStep()&&state.preview)&&activeTimers===0&&!external&&!due.length;
    tray.classList.toggle("multiple",activeTimers>1);
  }
  function updateDishTimerRows(now,other) {
    let activeTimers=0;
    for(const [index,timer] of state.timers) {
      const row=document.getElementById(`cook-timer-row-${index}`);
      if(!row) continue;
      const running=timer.startedAt!==null;
      row.hidden=!running&&!timer.paused&&!timer.finished&&index!==other&&index!==state.index;
      if(row.hidden) continue;
      activeTimers++;
      row.classList.toggle("is-due",timer.finished);
      const time=format(secondsLeft(timer,now));
      const label=timer.finished?"Check now →":running?time:`${timer.paused?"Paused":"Ready"} · ${time}`;
      setText(document.getElementById(`cook-timer-value-${index}`),label);
    }
    return activeTimers;
  }
  function updateScheduledControls(now,other) {
    setText(document.getElementById("cook-back"),canDefer()?"Do later":"← Back");
    const offer=opportunity(now);
    const button=document.getElementById("cook-meanwhile");
    const note=document.getElementById("cook-window-note");
    button.hidden=!offer?.fits;
    note.hidden=!offer||offer.fits;
    if(offer?.fits) {
      button.dataset.step=String(offer.index);
      const timer=state.timers.get(state.index);
      const action=timer.startedAt!==null?"Meanwhile":timer.paused?"Resume timer & work ahead":"Start timer & work ahead";
      setText(document.getElementById("cook-meanwhile-action"),action);
      setText(document.getElementById("cook-meanwhile-step"),stepLabel(offer.index));
    } else if(offer) {
      setText(note,`Meanwhile needs ${Forms.formatStepDuration(offer.minimum)} left. We'll come back to ${offer.index===remainingPrep?"prep":`step ${offer.index}`} later.`);
    }
    const returnButton=document.getElementById("cook-return");
    returnButton.hidden=!other||state.timers.has(other);
    setText(returnButton,other===remainingPrep?"Return to prep":other?`Return to step ${other}`:"");
  }
  function updateTimers() {
    if(!meal) return;
    const now=Date.now();
    const entries=CookSession.timeline(meal,now);
    const expired=entries.filter(entry=>entry.expired);
    const running=entries.some(({timer})=>timer.startedAt!==null);
    const alert=entries.some(({timer})=>timer.alert);
    if(viewingStep()) for(const [index,timer] of state.timers) updateTimerControls(index,timer,now);
    if(running&&meal.ticker===null) meal.ticker=setInterval(updateTimers,1000);
    if(!running&&meal.ticker!==null) {
      clearInterval(meal.ticker);
      meal.ticker=null;
    }
    if(alert&&!meal.alarm) playAlarm(meal);
    if(!alert&&meal.alarm) silenceAlarm(meal);
    updateTimerTray(now,entries);
    const announcement=document.getElementById("cook-timer-announcement");
    if(expired.length) {
      TimerAlerts.notify(expired);
      document.getElementById("cook-timers").scrollTop=0;
      document.getElementById("cook-confirm").close();
      document.getElementById("meal-picker")?.close();
      document.getElementById("help-dialog")?.close();
      setText(announcement,expired.map(({dish,index})=>
        (meal.dishes.length>1?Forms.displayText(dish.recipe.title)+". ":"")+`Timer finished for step ${index}.`).join(" "));
      checkpoint();
    } else if(!alert) setText(announcement,"");
  }
  function adjustTimer(index,seconds) {
    const timer=state.timers.get(index);
    const now=Date.now();
    timer.remaining=Math.min(Number.MAX_SAFE_INTEGER,Math.max(0,secondsLeft(timer,now)+seconds));
    if(timer.startedAt!==null) timer.startedAt=timer.remaining>0?now:null;
    if(timer.startedAt===null&&(timer.finished||!state.plan)) timer.paused=true;
    timer.finished=false;
    timer.alert=false;
    updateTimers();
    checkpoint();
  }
  function enableTimerAudio(session) {
    const AudioContext=globalThis.AudioContext||globalThis.webkitAudioContext;
    if(!AudioContext) return;
    try {
      session.audioContext??=new AudioContext();
      if(session.audioContext.state!=="running") session.audioContext.resume().catch(()=>{});
    } catch {}
  }
  function playAlarm(session) {
    session.alarm=true;
    const context=session.audioContext;
    if(!context) return;
    try {
      const {sampleRate}=context;
      const buffer=context.createBuffer(1,Math.round(sampleRate*(session.dishes.some(dish=>dish.overlap)?6:1.6)),sampleRate);
      const samples=buffer.getChannelData(0);
      const noteLength=Math.round(sampleRate*.2);
      // Softly fade each note in and out, then leave a gap before repeating.
      for(const [offset,frequency] of [[0,660],[.26,880]]) {
        const start=Math.round(sampleRate*offset);
        for(let i=0;i<noteLength;i++) {
          samples[start+i]=.18*Math.sin(2*Math.PI*frequency*i/sampleRate)*Math.sin(Math.PI*i/noteLength);
        }
      }
      const source=context.createBufferSource();
      source.buffer=buffer;
      source.loop=true;
      source.connect(context.destination);
      source.start();
      session.alarmSource=source;
    } catch {}
  }
  function silenceAlarm(session) {
    session.alarm=false;
    if(!session.alarmSource) return;
    session.alarmSource.stop();
    session.alarmSource.disconnect();
    session.alarmSource=null;
  }
  function toggleTimer(index) {
    const timer=state.timers.get(index);
    const now=Date.now();
    if(timer.startedAt!==null) {
      const remaining=secondsLeft(timer,now);
      if(remaining>0) {
        timer.remaining=remaining;
        timer.paused=true;
        timer.startedAt=null;
      }
    } else {
      enableTimerAudio(meal);
      if(timer.remaining<=0) timer.remaining=stepDuration(index);
      timer.startedAt=now;
      timer.finished=false;
      timer.alert=false;
    }
    updateTimers();
    checkpoint();
  }
  function clearTimers(session) {
    if(session.ticker!==null) clearInterval(session.ticker);
    session.ticker=null;
    for(const dish of session.dishes) dish.timers.clear();
    silenceAlarm(session);
  }
  function close() {
    if(!meal) return;
    const session=meal;
    document.removeEventListener("click",unlockAudio);
    document.removeEventListener("visibilitychange",updateTimers);
    document.removeEventListener("keydown",navigate);
    clearTimers(session);
    state=null;
    meal=null;
    session.audioContext?.close().catch(()=>{});
    releaseWakeLock(session);
    document.getElementById("cooking-overlay")?.remove();
    if(session.fullscreen&&document.fullscreenElement) document.exitFullscreen().catch(()=>{});
  }
  function hasActiveTimers() {
    return [...state.timers.values()].some(timer=>timer.startedAt!==null||timer.alert);
  }
  function leave() {
    if(meal.dishes.length>1&&!allFinished()) {
      confirmTimerStop("End this meal?","This will stop all timers and clear progress for every dish.","End meal",exitCooking);
      return;
    }
    if(hasActiveTimers()) {
      confirmTimerStop("Exit coooking?","This will stop all active timers.","Exit",exitCooking);
      return;
    }
    exitCooking();
  }
  function exitCooking() {
    const onExit=meal.onExit;
    if(meal.scope) CookSession.discard(meal.scope);
    close();
    onExit();
  }
  function finish() {
    state.timers.clear();
    state.finished=true;
    if(allFinished()) releaseWakeLock(meal);
    redraw();
  }
  function finishView() {
    const {id,title,imageEmoji}=state.recipe;
    const count=Inventory.cookCount(id);
    return `
        <div class="cook-finish-body">
          <section class="step-card cook-finish-card">
            <span class="recipe-mark" aria-hidden="true">${Forms.escapeDisplayText(imageEmoji||"🍽️")}</span>
            <h2 tabindex="-1" id="cook-step-heading">${Forms.escapeDisplayText(title||"Recipe complete")}</h2>
            <button type="button" class="button button-primary" id="cook-record" aria-label="I cooked this"
              aria-pressed="${state.recorded}" ${state.recorded?"disabled":""}>${state.recorded?"✓":"I cooked this"}</button>
            <p id="cook-count" role="status">${count?Inventory.cookCountLabel(count)+" in this browser.":""}</p>
            <div class="cook-finish-rating" id="cook-rating"></div>
          </section>
        </div>
        <footer class="cooking-footer">
          <button type="button" class="button button-ghost" id="cook-back" aria-keyshortcuts="ArrowLeft ArrowUp">← Back</button>
          <button type="button" class="button button-ghost" id="cook-next" aria-keyshortcuts="ArrowRight ArrowDown">${!allFinished()?"Continue meal →":meal.dishes.length>1?"Finish meal":"Return"}</button>
        </footer>`;
  }
  function bindFinish() {
    const {id}=state.recipe;
    meal.showRating?.(document.getElementById("cook-rating"),id);
    const record=document.getElementById("cook-record");
    record.onclick=()=>{
      if(state.recorded) return;
      const status=document.getElementById("cook-count");
      try {
        const total=Inventory.completeCooking(id);
        state.recorded=true;
        checkpoint();
        record.textContent="✓";
        record.setAttribute("aria-pressed","true");
        record.disabled=true;
        status.textContent=Inventory.cookCountLabel(total)+" in this browser.";
      } catch {
        status.textContent="Could not save your cooking history in this browser. Try again.";
      }
    };
    document.getElementById("cook-back").onclick=()=>{
      state.finished=false;
      showPreview(0);
    };
    document.getElementById("cook-next").onclick=()=>{
      const next=meal.dishes.find(dish=>!dish.finished);
      if(next) select(next);
      else exitCooking();
    };
  }
  return {open,close};
})();
