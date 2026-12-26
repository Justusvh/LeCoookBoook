const CookMode = (() => {
  // Keep the optional second checklist outside the recipe's numbered steps.
  const remainingPrep=-1;
  let state=null;
  function open(recipe,onExit,onHelp,showRating) {
    close();
    const steps=Array.isArray(recipe.steps)?recipe.steps.filter(Boolean):[];
    let plan=null;
    if(recipe.schema_version===RecipeSchedule.scheduleVersion) {
      try { plan=RecipeSchedule.plan(recipe); }
      catch { /* Invalid stored plans can still be followed in written order. */ }
    }
    const session={
      recipe,steps,plan,stepIndexes:new Map(plan?.map(({id},index)=>[id,index+1])),
      components:Forms.preparedComponents(steps),index:0,preview:0,prepared:new Set(),
      early:earlyStart(recipe,plan),deferred:null,completed:new Set(),resumeIndex:0,overlap:null,timers:new Map(),ticker:null,
      onExit,onHelp,showRating,recorded:false,finished:false,wakeLock:null,wakeRequest:null,wakeRelease:null,
      wakeStatus:wakeLockSupported()?"off":"unavailable",fullscreen:false,audioContext:null,alarmSource:null,alarm:false
    };
    state=session;
    document.addEventListener("visibilitychange",updateTimers);
    document.addEventListener("keydown",navigate);
    render();
    enterFullscreen(session);
    requestWakeLock(session);
  }
  async function enterFullscreen(session) {
    // The browser's fullscreen notice can cover the cooking controls on phones.
    const skipFullscreen=globalThis.matchMedia?.("(max-width:767px), (pointer:coarse), (display-mode:standalone)").matches;
    if(navigator.standalone||skipFullscreen) return;
    if(document.fullscreenElement||navigator.userActivation?.isActive===false) return;
    if(!document.documentElement.requestFullscreen) return;
    try {
      await document.documentElement.requestFullscreen();
      if(state===session) session.fullscreen=true;
      else if(!state) await document.exitFullscreen();
    } catch {}
  }
  function wakeLockSupported() { return typeof navigator.wakeLock?.request==="function"; }
  function updateWakeLock(session) {
    if(state!==session) return;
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
    if(state!==session||!wakeLockSupported()||session.wakeLock||session.wakeRequest||session.wakeRelease) return;
    const request={};
    session.wakeRequest=request;
    session.wakeReleaseError=false;
    session.wakeStatus="pending";
    updateWakeLock(session);
    try {
      const lock=await navigator.wakeLock.request("screen");
      if(state!==session||session.wakeRequest!==request) {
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
  function secondsLeft(timer,now=Date.now()) {
    const elapsed=timer.startedAt===null?0:Math.max(0,now-timer.startedAt)/1000;
    return Math.max(0,timer.remaining-elapsed);
  }
  function isReviewing() {
    return state.plan&&(state.index===0||state.completed.has(state.index));
  }
  function ready(index) {
    const entry=state.plan[index-1];
    return !state.completed.has(index)&&entry.after.every(id=>state.completed.has(state.stepIndexes.get(id)));
  }
  function nextReady() {
    if(state.deferred&&state.completed.has(state.early.wait+1)) return remainingPrep;
    return state.plan.findIndex((entry,index)=>ready(index+1))+1;
  }
  function prepWindow(count) {
    return count*300+120;
  }
  function earlyStart(recipe,plan) {
    if(!plan||recipe.advance_prep||!Array.isArray(recipe.ingredients)) return null;
    const host=plan.find(entry=>entry.timing==="hands-off");
    if(!host||host.index>2||host.step.duration_seconds<15*60||
      plan.slice(0,host.index).some(entry=>entry.step.duration_seconds)) return null;
    // Leave the cook free to handle the return immediately, even if prep takes much longer.
    const check=plan[host.index+1];
    if(check?.timing!=="hands-on"||check.step.duration_seconds||!check.after.includes(host.id)) return null;
    const first=plan.slice(0,check.index+1);
    const linked=new Set(first.flatMap(({step})=>Forms.stepIngredients(step,recipe.ingredients).map(item=>item.ingredient)));
    const needed=Forms.mentionedIngredients(first.map(({step})=>step.action).join("\n"),recipe.ingredients,linked);
    const later=new Set(plan.slice(check.index+1).flatMap(({step})=>step.ingredient_ids||[]));
    const required=[],optional=[];
    // Only defer simple, interruptible knife work with a known later use. Reserve
    // five minutes per item plus two to switch back. Unknown prep stays up front.
    const simplePrep=/^(?:(?:finely|roughly|thinly|coarsely) )?(?:chop(?:ped)?|sliced?|diced?|grated?|shred(?:ded)?|minced?|peel(?:ed)?|zest(?:ed)?)\.?$/i;
    recipe.ingredients.forEach((ingredient,index)=>{
      const prep=ingredientPrepNote(ingredient);
      if(!prep) return;
      if(!needed.has(ingredient)&&later.has(ingredient.id)&&simplePrep.test(prep)&&
        prepWindow(optional.length+1)<=host.step.duration_seconds) optional.push(index);
      else required.push(index);
    });
    return optional.length?{wait:host.index+1,required,optional}:null;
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
    const remaining=secondsLeft(timer,now);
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
      ${!prefix&&!state.plan?`<p class="sr-only" id="timer-status" role="status"></p>
        <button type="button" class="button button-ghost timer-alarm-stop" id="timer-alarm-stop" hidden>Stop alarm</button>`:""}
    </section>`;
  }
  function timerRow(index) {
    const resume=index===state.index;
    const timed=state.timers.has(index);
    const label=index===0?"Prepare ingredients":stepLabel(index);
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
  function timerTray() {
    return `<section class="cook-timers" id="cook-timers" aria-label="Coooking timers" hidden>
      <div class="cook-due" id="cook-due" hidden>
        <strong id="cook-due-text"></strong>
        <button type="button" class="button button-ghost" id="cook-silence">Silence</button>
      </div>
      ${state.preview?timerRow(state.index):""}
      ${[...state.timers.keys()].filter(index=>index!==state.index).map(timerRow).join("")}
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
  function ingredientPrepNote(ingredient) {
    return typeof ingredient?.prep==="string"?ingredient.prep.trim():"";
  }
  function prepChecklist() {
    const ingredients=Array.isArray(state.recipe.ingredients)?state.recipe.ingredients:[];
    const system=RecipeUnits.recipeSystem(state.recipe);
    const scale=RecipeUnits.servingScale(state.recipe);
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
    return `<section class="step-card"><p class="eyebrow">Prep</p><h2 id="cook-step-heading" tabindex="-1">${deferred?"Finish ingredient prep":"Prepare ingredients"}</h2>
      ${advance}${offer}
      ${rows?`<ul class="prep-checklist" id="prep-checklist" role="list">${rows}</ul>`:`<p>${state.steps.length?"No ingredients need prep. Continue to the coooking steps.":"No ingredient prep notes."}</p>`}
    </section>`;
  }
  function ingredientPanel(ingredients) {
    if(!ingredients.length) return "";
    const system=RecipeUnits.recipeSystem(state.recipe);
    const scale=RecipeUnits.servingScale(state.recipe);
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
    return `<section class="step-card">${preview}${section?`<p class="cook-section-title">${Forms.escapeDisplayText(section)}</p>`:""}${stage&&!state.preview?`<p class="eyebrow">${Forms.escapeDisplayText(stage)}</p>`:""}<h2 class="cook-step-instruction" id="cook-step-heading" tabindex="-1">${Forms.highlightIngredients(title,mentions,Forms.permanentIngredients(),system)}</h2>${makes}${note?`<p class="cook-step-note">${note}</p>`:""}</section>`;
  }
  // Browse the remaining written steps without changing the active task or its schedule.
  function upcomingSteps() {
    return state.steps.map((_,i)=>i+1).filter(index=>{
      if(!state.plan) return index>state.index;
      return index!==state.index&&!state.completed.has(index)&&
        index!==state.overlap?.wait&&index!==state.overlap?.side;
    });
  }
  function render() {
    const index=state.preview||state.index;
    const prep=index<=0;
    const timer=!state.preview&&currentTimer();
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
    document.getElementById("app").insertAdjacentHTML("beforeend",`
      <div class="cooking-overlay" id="cooking-overlay" role="dialog" aria-modal="true" aria-label="Coooking mode">
        <header class="cooking-header"><button class="icon-button" id="cook-close" aria-label="Exit coooking mode">←</button>
          <div class="progress-wrap"><div class="progress-text">${prep?"Prep":`Step ${index} of ${state.steps.length}`}</div><div class="progress-track"><div class="progress-bar" style="width:${(progress/count)*100}%"></div></div></div>
          <div class="cooking-header-actions">
            <button type="button" class="screen-awake-toggle" id="screen-toggle" aria-pressed="false"><span aria-hidden="true">☀</span><span id="screen-status" aria-live="polite">Screen awake: Off</span></button>
            ${state.onHelp?`<button type="button" class="button button-ghost cooking-help" id="cook-help" aria-haspopup="dialog" aria-label="Help" title="Help">${Forms.helpIcon}<span>Help</span></button>`:""}
          </div>
        </header>
        ${timerTray()}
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
        </footer>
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
    updateEarlyStart();
    updateWakeLock(state);
    updateTimers();
    document.getElementById("cook-step-heading").focus({preventScroll:true});
  }
  function showPreview(index) {
    state.preview=index;
    document.getElementById("cooking-overlay").remove();
    render();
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
        if(hasActiveTimers()) confirmTimerStop("Finish coooking?","This will stop all active timers.","Finish",finish);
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
    if(state.index===0) { leave(); return; }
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
    if(document.getElementById("help-dialog")?.open||event.target?.isContentEditable||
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
    document.getElementById("cook-help")?.addEventListener("click",()=>state.onHelp({
      steps:state.steps.length>0,
      timers:state.steps.some((_,index)=>stepDuration(index+1)>0),
      early:Boolean(state.early),
      parallel:Boolean(state.plan?.some(entry=>entry.meanwhile)),
      awake:wakeLockSupported()
    }));
    document.getElementById("screen-toggle").addEventListener("click",()=>{
      if(state.wakeLock||state.wakeRequest) releaseWakeLock(state);
      else requestWakeLock(state);
    });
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
    document.getElementById("cook-confirm-cancel").addEventListener("click",()=>document.getElementById("cook-confirm").close());
    document.getElementById("cook-silence").addEventListener("click",()=>{
      for(const timer of state.timers.values()) timer.alert=false;
      updateTimers();
      document.getElementById("cook-step-heading").focus({preventScroll:true});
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
    });
    document.getElementById("timer-alarm-stop")?.addEventListener("click",()=>{
      state.timers.get(state.index).alert=false;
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
  function updateTimerTray(now) {
    let activeTimers=0;
    const other=otherActiveStep();
    const due=[...state.timers].filter(([index,timer])=>timer.finished&&(state.plan||backgroundTimer(index)));
    const alert=due.some(([,timer])=>timer.alert);
    const banner=document.getElementById("cook-due");
    banner.hidden=!due.length;
    if(due.length) {
      const steps=due.map(([index])=>index).join(due.length>2?", ":" and ");
      setText(document.getElementById("cook-due-text"),due.length>1?`${due.length===2?"Both":"Several"} timers finished. Check steps ${steps}.`:`Timer finished. Check step ${steps}.`);
      document.getElementById("cook-silence").hidden=!alert;
    }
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
    const tray=document.getElementById("cook-timers");
    tray.hidden=!state.preview&&activeTimers===0&&!due.length;
    tray.classList.toggle("multiple",activeTimers>1);

    if(state.plan&&!state.preview) updateScheduledControls(now,other);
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
    if(!state||state.finished) return;
    const now=Date.now();
    const expired=[];
    let running=false;
    let alert=false;
    for(const [index,timer] of state.timers) {
      if(timer.startedAt!==null&&secondsLeft(timer,now)===0) {
        timer.startedAt=null;
        timer.remaining=0;
        timer.finished=true;
        timer.alert=true;
        expired.push(index);
      }
      updateTimerControls(index,timer,now);
      running||=timer.startedAt!==null;
      alert||=timer.alert;
    }
    if(running&&state.ticker===null) state.ticker=setInterval(updateTimers,1000);
    if(!running&&state.ticker!==null) {
      clearInterval(state.ticker);
      state.ticker=null;
    }
    if(alert&&!state.alarm) playAlarm(state);
    if(!alert&&state.alarm) silenceAlarm(state);
    updateTimerTray(now);
    const announcement=document.getElementById("cook-timer-announcement");
    if(expired.length) {
      // Make the alarm controls available if a timer rings during confirmation.
      document.getElementById("cook-confirm").close();
      setText(announcement,expired.map(index=>`Timer finished for step ${index}.`).join(" "));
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
      const buffer=context.createBuffer(1,Math.round(sampleRate*(session.overlap?6:1.6)),sampleRate);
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
      enableTimerAudio(state);
      if(timer.remaining<=0) timer.remaining=stepDuration(index);
      timer.startedAt=now;
      timer.finished=false;
      timer.alert=false;
    }
    updateTimers();
  }
  function clearTimers(session) {
    if(session.ticker!==null) clearInterval(session.ticker);
    session.ticker=null;
    session.timers.clear();
    silenceAlarm(session);
  }
  function close() {
    if(!state) return;
    const session=state;
    document.removeEventListener("visibilitychange",updateTimers);
    document.removeEventListener("keydown",navigate);
    clearTimers(session);
    state=null;
    session.audioContext?.close().catch(()=>{});
    releaseWakeLock(session);
    document.getElementById("cooking-overlay")?.remove();
    if(session.fullscreen&&document.fullscreenElement) document.exitFullscreen().catch(()=>{});
  }
  function hasActiveTimers() {
    return [...state.timers.values()].some(timer=>timer.startedAt!==null||timer.alert);
  }
  function leave() {
    if(hasActiveTimers()) {
      confirmTimerStop("Exit coooking?","This will stop all active timers.","Exit",exitCooking);
      return;
    }
    exitCooking();
  }
  function exitCooking() {
    const onExit=state.onExit;
    close();
    onExit();
  }
  function finish() {
    clearTimers(state);
    state.finished=true;
    document.getElementById("cooking-overlay").remove();
    releaseWakeLock(state);
    const {id,title,imageEmoji}=state.recipe;
    const count=Inventory.cookCount(id);
    document.getElementById("app").insertAdjacentHTML("beforeend",`
      <div class="cooking-overlay cook-finish" id="cooking-overlay" role="dialog" aria-modal="true" aria-labelledby="cook-step-heading">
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
          <button type="button" class="button button-ghost" id="cook-next" aria-keyshortcuts="ArrowRight ArrowDown">Return to recipe</button>
        </footer>
      </div>`);
    state.showRating?.(document.getElementById("cook-rating"));
    const record=document.getElementById("cook-record");
    record.onclick=()=>{
      if(state.recorded) return;
      const status=document.getElementById("cook-count");
      try {
        const total=Inventory.completeCooking(id);
        state.recorded=true;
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
    document.getElementById("cook-next").onclick=exitCooking;
    document.getElementById("cook-step-heading").focus({preventScroll:true});
  }
  return {open,close};
})();
