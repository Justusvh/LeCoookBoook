const CookMode = (() => {
  // Keep the optional second checklist outside the recipe's numbered steps.
  const remainingPrep=-1;
  // state is the focused dish. Only the meal owns browser resources.
  let meal=null,state=null;
  const {secondsLeft,ingredientPrepNote,prepWindow}=CookSession;
  function open(recipe,onExit,onHelp,showRating,options={}) {
    close();
    const {saved,scope,catalog=()=>[],favourites=()=>({}),selections,cookRecorder}=options;
    const session=saved?CookSession.restore(saved):CookSession.create(selections||[{recipe}]);
    Object.assign(session,{
      anchor:recipe.id,scope,catalog,favourites,onExit,onHelp,showRating,ticker:null,
      wakeLock:null,wakeRequest:null,wakeRelease:null,wakeStatus:wakeLockSupported()?"off":"unavailable",
      fullscreen:false,audioContext:null,alarmSource:null,alarm:false,cookRecorder
    });
    meal=session;
    TimerAlerts.restore();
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
  function stepDuration(index,dish=state) {
    const step=dish.steps[index-1];
    if(dish.recipe.schema_version===RecipeSchedule.scheduleVersion&&step?.timing==="advance-wait") return 0;
    return Forms.stepDurationSeconds(step);
  }
  function currentTimer() {
    if(state.index<=0) return null;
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
  function nextReady(dish=state) {
    if(dish.deferred&&dish.completed.has(dish.early.wait+1)) return remainingPrep;
    return dish.plan.findIndex((entry,index)=>CookSession.ready(dish,index+1))+1;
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
      meanwhile?.step_id===wait.id&&CookSession.ready(state,index+1));
    const minimum=entry=>{
      const extra=(CookSession.batch(state,entry.index+1).left-1)*stepDuration(entry.index+1);
      return entry.meanwhile.minimum_seconds+extra;
    };
    const side=candidates.find(entry=>remaining>=minimum(entry));
    const entry=side||candidates[0];
    return entry?{index:entry.index+1,minimum:minimum(entry),fits:Boolean(side)}:null;
  }
  function stepLabel(index) {
    if(index===remainingPrep) return "Finish ingredient prep";
    const action=Forms.displayText(CookSession.action(state,index)).trim().replace(/\s+/g," ");
    return `Step ${index}${action?` · ${action}`:""}`;
  }
  function timerZone(prefix="") {
    return `<section class="timer-zone" aria-label="Coooking timer">
      <div class="timer-dial" id="${prefix}timer-dial">
        <button type="button" class="timer-toggle" id="${prefix}timer-toggle" ${prefix?"":'aria-keyshortcuts="Space"'} aria-label="Start timer" aria-describedby="${prefix}timer-text" aria-pressed="false">
          <span class="timer-text" id="${prefix}timer-text"></span>
          <span class="timer-change" id="${prefix}timer-change" aria-hidden="true"></span>
          <span class="timer-action" id="${prefix}timer-action">Start</span>
        </button>
        <span class="timer-handle" id="${prefix}timer-handle" role="spinbutton" tabindex="0" aria-label="Adjust timer in 30-second steps" aria-valuemin="0" title="Drag to adjust by 30 seconds">
          <span class="timer-ripple" id="${prefix}timer-ripple" aria-hidden="true"></span>
        </span>
      </div>
      <div class="timer-controls">
        <button type="button" id="${prefix}timer-minus" aria-label="Subtract one minute">−1 min</button>
        <button type="button" id="${prefix}timer-plus" aria-label="Add one minute">+1 min</button>
        <button type="button" id="${prefix}timer-minus-seconds" aria-label="Subtract ten seconds">−10 sec</button>
        <button type="button" id="${prefix}timer-plus-seconds" aria-label="Add ten seconds">+10 sec</button>
      </div>
      <button type="button" class="timer-undo" id="${prefix}timer-undo" aria-label="Undo time change" hidden>↶ Undo</button>
      ${!prefix&&!state.plan?`<p class="sr-only" id="timer-status" role="status"></p>
        <button type="button" class="button button-ghost timer-alarm-stop" id="timer-alarm-stop" hidden>Stop alarm</button>`:""}
    </section>`;
  }
  function viewingStep() { return !meal.overview&&meal.cursor===null&&!state.finished; }
  function returnLabel() {
    if(meal.overview) return "Back to ingredients";
    if(meal.cursor!==null) return "Back to review";
    if(state.finished) return "Back to result";
    return state.index>0?`Back to step ${state.index}`:"Back to prep";
  }
  function sheet(id,title,content,actions="") {
    return `<dialog class="confirm-dialog cook-sheet" id="${id}" aria-labelledby="${id}-title">
      <div class="meal-line"><h2 id="${id}-title">${title}</h2>
        <button type="button" class="icon-button" id="${id}-close" aria-label="Close">×</button></div>
      <div class="cook-sheet-body" id="${id}-body">${content}</div>
      ${actions}
      <button type="button" class="button button-primary" id="${id}-back">${returnLabel()}</button>
    </dialog>`;
  }
  function timerTray() {
    const rows=meal.dishes.flatMap(dish=>[...dish.timers.keys()].map(index=>{
      if(viewingStep()&&dish===state&&index===state.index) return "";
      const id=`${dish.key}-${index}`;
      const name=meal.dishes.length>1?Forms.escapeDisplayText(dish.recipe.title)+" · ":"";
      return `<button type="button" class="meal-timer" id="meal-timer-${id}" aria-haspopup="dialog" hidden>
        <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="14" r="8"/><path d="M10 2h4M12 6V2m6 6 2-2m-8 8 3-4"/></svg>
        <span class="cook-timer-name">${name}Step ${index} · ${Forms.escapeDisplayText(CookSession.action(dish,index))}</span>
        <span class="cook-timer-value" id="meal-time-${id}"></span><span aria-hidden="true">⌃</span>
      </button>`;
    })).join("");
    return `<section class="cook-timers" id="cook-timers" aria-label="Coooking timers" hidden>
      <div class="cook-due" id="cook-due" hidden>
        <strong id="cook-due-text"></strong>
        <button type="button" class="button button-ghost" id="cook-silence">Silence</button>
      </div>
      ${rows}
    </section>
    ${rows?sheet("cook-timer-sheet","Timer",`
      <p class="cook-step-instruction" id="background-instruction"></p>
      ${timerZone("background-")}`,`
      <div class="cook-timer-actions">
        <button type="button" class="button button-ghost" id="background-open"></button>
        <button type="button" class="button button-ghost" id="background-finish"></button>
      </div>`):""}
    <p class="sr-only" id="cook-timer-announcement" role="status"></p>`;
  }
  function moreBatches(dish,index) {
    return index>0&&!dish.completed.has(index)&&CookSession.batch(dish,index).left>1;
  }
  function nextBatch(dish,index) {
    const advance=()=>{
      dish.batchesDone.set(index,CookSession.batch(dish,index).done+1);
      dish.timers.delete(index);
      redraw();
    };
    const timer=dish.timers.get(index);
    if(timer?.startedAt!=null&&secondsLeft(timer)>0) {
      confirmTimerStop("End this batch early?","This stops the current countdown. Start the next one when ready.","Next batch",advance);
    } else advance();
  }
  function nextLabel() {
    if(meal.cursor!==null) return meal.cursor===meal.trail.length-2?"Resume meal →":"Next →";
    if(moreBatches(state,state.index)) return "Next batch →";
    const resume=interruptedDish();
    if(resume&&state.timers.get(state.index)?.finished) {
      const queued=pendingWait(resume);
      if(queued) return "Checked · Check "+Forms.displayText(queued.dish.recipe.title)+" →";
      return "Checked · Resume "+Forms.displayText(resume.recipe.title)+(resume.index>0?" · Step "+resume.index:" · Prep")+" →";
    }
    if(meal.dishes.length>1&&CookSession.isWait(state,state.index)&&state.timers.get(state.index)?.finished) return "Check and complete";
    if(!state.plan) return state.index===state.steps.length?"Finish recipe":state.index?"Complete step":"Next →";
    if(reviewNext()) return "Next →";
    if(!state.steps.length||state.completed.size===state.steps.length) return "Finish recipe";
    if(state.index===remainingPrep) return "Prep complete";
    if(state.index===0) return state.resumeIndex?"Resume coooking":"Next →";
    if(isReviewing()) return "Resume coooking";
    if(state.plan[state.index-1].timing==="advance-wait") return "Wait complete";
    if(state.plan[state.index-1].timing==="hands-off") return "Check and complete";
    return state.completed.size===state.steps.length-1?"Finish recipe":"Complete step";
  }
  function dishName() {
    return meal.dishes.length>1?`<p class="meal-dish-name">${Forms.escapeDisplayText(state.recipe.title)}</p>`:"";
  }
  function prepChecklist(index) {
    const ingredients=Array.isArray(state.recipe.ingredients)?state.recipe.ingredients:[];
    const system=RecipeUnits.recipeSystem(state.recipe);
    const scale=CookSession.scale(state);
    const deferred=index===remainingPrep&&Boolean(state.deferred);
    const groups=Forms.sectionGroups(ingredients);
    const hasSections=groups.some(group=>group.title&&group.items.some(({item})=>ingredientPrepNote(item)));
    const rows=groups.map(group=>{
      const items=group.items.map(({item:ingredient,index})=>{
        const prep=ingredientPrepNote(ingredient);
        if(!prep||deferred&&!state.deferred.includes(index)) return "";
        const quantity=RecipeUnits.formatRecipeQuantity(ingredient.quantity,system,scale,ingredient);
        return `<li><label class="prep-ingredient">
          <input type="checkbox" data-prep-item="${index}" ${state.prepared.has(index)?"checked":""}${meal.cursor!==null?" disabled":""}>
          <span><strong>${Forms.escapeDisplayText(ingredient.name)}</strong>${quantity?` <span class="prep-quantity">${Forms.escapeDisplayText(quantity)}</span>`:""}<span class="prep-note">${Forms.highlightRecipeText(prep,system)}</span></span>
        </label></li>`;
      }).join("");
      if(!items) return "";
      const heading=hasSections?`<li class="prep-section-heading"><h3>${Forms.escapeDisplayText(group.title||"Other ingredients")}</h3></li>`:"";
      return heading+items;
    }).join("");
    const note=typeof state.recipe.advance_prep_note==="string"?state.recipe.advance_prep_note.trim():"";
    const advance=state.recipe.advance_prep===true?`<div class="advance-prep-notice" role="note"><strong><span aria-hidden="true">◷</span> Advanced prep</strong><p>${Forms.highlightRecipeText(note||"Check the advanced prep steps before starting.",system)}</p></div>`:"";
    const early=meal.cursor===null&&!state.resumeIndex&&state.early;
    const names=indices=>indices.map(index=>Forms.escapeDisplayText(ingredients[index].name)).join(", ");
    const offer=early?`<aside class="cook-early">
      <strong>Start before finishing prep?</strong>
      <p>${Forms.escapeHtml(stepLabel(early.wait))}</p>
      <p>${early.required.length?`Check off <b>${names(early.required)}</b> first. `:""}Save <b>${names(early.optional)}</b> for the timer if that suits your pace.</p>
    </aside>`:"";
    return `<section class="step-card">${dishName()}<p class="eyebrow">Prep</p><h2 id="cook-step-heading" tabindex="-1">${deferred?"Finish ingredient prep":"Prepare ingredients"}</h2>
      ${advance}${offer}
      ${rows?`<ul class="prep-checklist" id="prep-checklist" role="list">${rows}</ul>`:advance?"":"<p>No ingredient prep notes.</p>"}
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
  function stepInputs(index) {
    const step=state.steps[index-1];
    return [...Forms.stepIngredients(step,state.recipe.ingredients),...Forms.stepPreparedInputs(step,state.components,index-1)];
  }
  function stepText(index,ingredients,output,expandShortActions=false) {
    const system=RecipeUnits.recipeSystem(state.recipe);
    const title=Forms.stepInstruction({...state.steps[index-1],action:CookSession.action(state,index)},ingredients,{expandShortActions});
    const recipeIngredients=Array.isArray(state.recipe.ingredients)?state.recipe.ingredients:[];
    const mentions=[...recipeIngredients,...ingredients.filter(({ingredient})=>!ingredient),...(output?[output]:[])];
    return Forms.highlightIngredients(title,mentions,Forms.permanentIngredients(),system);
  }
  function instruction(index,step,ingredients,output) {
    const section=Forms.sectionName(step.section);
    const makes=output?`<p class="step-component-note">Makes <strong>${Forms.escapeDisplayText(output.name)}</strong></p>`:"";
    const {total,done,quantity}=CookSession.batch(state,index);
    const batch=total>1?`<div class="cook-batch"><strong>Batch ${done+1} of ${total} · ${quantity} ${quantity===1?"piece":"pieces"}</strong>
      <span>${Forms.timerLabel(step,CookSession.count(state))}</span>
      ${meal.cursor===null&&moreBatches(state,index)?'<button type="button" class="button button-ghost" id="cook-all-batches">All batches done</button>':""}</div>`:"";
    let note="";
    if(state.plan?.[index-1]?.timing==="advance-wait") note="Continue when this advance wait is complete.";
    const meanwhile=state.overlap?.side===index&&!state.completed.has(state.overlap.wait);
    const stage=meanwhile?"Meanwhile":Forms.stepStageLabel(step.stage);
    return `<section class="step-card">${dishName()}${section?`<p class="cook-section-title">${Forms.escapeDisplayText(section)}</p>`:""}${stage?`<p class="eyebrow">${Forms.escapeDisplayText(stage)}</p>`:""}<h2 class="cook-step-instruction" id="cook-step-heading" tabindex="-1">${stepText(index,ingredients,output)}</h2>${batch}${makes}${note?`<p class="cook-step-note">${note}</p>`:""}</section>`;
  }
  function openSteps() {
    const rows=state.steps.map((step,i)=>{
      const index=i+1;
      const inputs=stepInputs(index);
      const output=Forms.stepOutput(step,state.components,i);
      const current=index===state.index;
      const done=state.plan?state.completed.has(index):index<state.index;
      const timer=state.timers.get(index);
      const running=timer?.startedAt!=null;
      const status=current?(done?"Reviewing":"Coooking now"):timer?.finished?"Check now":
        running?"Timer running":timer?.paused?"Timer paused":done?"Done":index===state.resumeIndex?"In progress":"";
      const duration=timer?Math.ceil(secondsLeft(timer)):stepDuration(index);
      const time=running?`<span id="step-clock-${index}">${format(duration)}</span>`:Forms.formatStepDuration(duration);
      const {total,done:completed}=CookSession.batch(state,index);
      const batch=total>1?`${done?"":"Batch "+(completed+1)+" of "+total+" · "}${Forms.timerLabel(step,CookSession.count(state))}`:"";
      const info=[status,Forms.escapeDisplayText(Forms.sectionName(step.section)),batch,!batch||running?time:""].filter(Boolean).join(" · ");
      return `<details class="cook-step-row">
        <summary${current?' aria-current="step"':""}>
          <span class="cook-step-number">${index}</span>
          <span class="cook-step-summary"><span>${stepText(index,inputs,output,true)}</span>${info?`<small>${info}</small>`:""}</span>
        </summary>
        ${output?`<p class="step-component-note">Makes ${Forms.escapeDisplayText(output.name)}</p>`:""}
        ${ingredientPanel(inputs)}
      </details>`;
    }).join("");
    const body=document.getElementById("cook-steps-sheet-body");
    body.innerHTML=`<p>Reading ahead keeps your place.</p>${rows}`;
    document.getElementById("cook-steps-sheet").showModal();
    body.querySelector('[aria-current="step"]')?.scrollIntoView({block:"nearest"});
  }
  function redraw() {
    meal.guidedTimer=null;
    document.getElementById("cooking-overlay").remove();
    render();
  }
  function select(dish) {
    meal.interrupted=null;
    meal.cursor=null;
    state=dish;
    meal.overview=false;
    redraw();
  }
  function overview() {
    meal.interrupted=null;
    if(meal.cursor!==null) {
      state=meal.dishes.find(dish=>dish.key===meal.trail.at(-1).key);
      meal.cursor=null;
    }
    meal.overview=true;
    redraw();
  }
  function add(recipe) {
    const finished=allFinished();
    const dish=CookSession.add(meal,recipe);
    if(!dish) return;
    CookSession.visit(meal,state);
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
      meal.trail=meal.dishes.length>1?meal.trail.filter(entry=>entry.key!==dish.key):[];
      if(state===dish) state=meal.dishes.find(item=>!item.finished)||meal.dishes[0];
      if(allFinished()) releaseWakeLock(meal);
      redraw();
    });
  }
  function resize(dish,count,pieces,together) {
    const first=meal.dishes[0];
    const linked=dish===first&&count!==first.servings?
      meal.dishes.filter(item=>CookSession.followsPortions(meal,item)):[];
    const affected=together?[dish,...linked]:[dish];
    function apply() {
      for(const item of linked) item.independent=!together;
      for(const item of affected) {
        item.servings=count;
        item.pieces=item===dish?pieces:null;
        item.prepared.clear();
      }
      if(dish!==first) dish.independent=count!==first.servings||Boolean(pieces);
      redraw();
    }
    if(affected.some(item=>item.prepared.size||item.index||item.resumeIndex||item.timers.size||item.finished)) {
      const names=affected.map(item=>Forms.displayText(item.recipe.title||"this dish")).join(", ");
      confirmTimerStop("Change servings?",`Recheck the amounts for ${names}. This clears their ingredient checks and keeps steps and timers.`,"Change servings",apply);
    } else apply();
  }
  function hasPrepScreen() {
    return !state.steps.length||state.recipe.advance_prep===true||state.recipe.ingredients.some(ingredientPrepNote);
  }
  function render() {
    // A planning estimate pauses when the cook switches tabs. Real timers keep running.
    for(const dish of meal.dishes) {
      const work=dish.work;
      if(!work) continue;
      if(dish.finished||dish.completed.has(work.index)||meal.dishes.length<2) delete dish.work;
      else if(dish!==state||!viewingStep()||work.index!==state.index) {
        work.elapsed=MealSchedule.spent(work,Date.now());
        work.start=null;
      }
    }
    const hasPrep=hasPrepScreen();
    if(viewingStep()&&state.index===0&&!hasPrep) {
      state.index=state.plan?state.resumeIndex||nextReady():1;
      if(state.plan) state.resumeIndex=state.index;
    }
    CookSession.visit(meal,state);
    const review=meal.cursor!==null;
    const result=state.finished&&!review;
    const index=review?meal.trail[meal.cursor].index:state.index;
    const prep=index<=0;
    const timer=viewingStep()&&currentTimer();
    const step=state.steps[index-1];
    const ingredients=prep?[]:stepInputs(index);
    const output=prep?undefined:Forms.stepOutput(step,state.components,index-1);
    // Recipes without a checklist open directly on their first step.
    const preparing=meal.overview||viewingStep()&&(prep||step?.stage==="prep"||!hasPrep&&index===1&&!isReviewing());
    const showMealBar=preparing||meal.dishes.length>1;
    const {bar,menuAdd,pickerDialog}=CookMealView.navigation(meal,state,preparing);
    const steps=viewingStep()&&state.steps.length>0;
    const count=state.steps.length+Number(hasPrep);
    const progress=review?Math.max(0,index)+Number(hasPrep):
      state.plan?Math.min(count,state.completed.size+1):state.index+Number(hasPrep);
    const recipeName=meal.dishes.length===1&&state.recipe.title?Forms.escapeDisplayText(state.recipe.title):"";
    const heading=meal.overview?`${meal.dishes.length} ${meal.dishes.length===1?"dish":"dishes"}`:result?"Finished":(review?"Review · ":"")+(prep?"Prep":`Step ${index} of ${state.steps.length}`);
    document.getElementById("app").insertAdjacentHTML("beforeend",`
      <div class="cooking-overlay${result&&!meal.overview?" cook-finish":""}" id="cooking-overlay" role="dialog" aria-modal="true" aria-label="Coooking mode">
        <header class="cooking-header"><button class="icon-button" id="cook-close" aria-label="Exit coooking mode">←</button>
          <div class="progress-wrap">${recipeName?`<strong class="progress-recipe">${recipeName}</strong>`:""}<div class="progress-text">${heading}</div><div class="progress-track" ${meal.overview?"hidden":""}><div class="progress-bar" style="width:${(progress/count)*100}%"></div></div></div>
          ${steps?`<button type="button" id="cook-steps" class="button" aria-haspopup="dialog">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1"/></svg>Steps</button>`:""}
          <button type="button" id="cook-more" class="button" aria-label="More coooking options" aria-expanded="false" aria-controls="cook-tools">•••</button>
          <div class="cooking-header-actions" id="cook-tools">
            ${showMealBar?"":bar}
            ${menuAdd}
            <button type="button" class="screen-awake-toggle" id="screen-toggle" aria-pressed="false"><span aria-hidden="true">☀</span><span id="screen-status" aria-live="polite">Screen awake: Off</span></button>
            ${meal.onHelp?`<button type="button" class="button button-ghost cooking-help" id="cook-help" aria-haspopup="dialog" aria-label="Help" title="Help">${Forms.helpIcon}<span>Help</span></button>`:""}
          </div>
        </header>
        ${showMealBar?bar:""}
        ${pickerDialog}
        ${steps?sheet("cook-steps-sheet","Recipe steps",""):""}
        <p id="cook-storage-warning" class="meal-warning" role="status" hidden>Recovery unavailable. Keep this page open.</p>
        ${meal.restoreSound?'<button id="cook-restore-sound" type="button" class="button button-ghost">Tap to enable timer sound</button>':""}
        ${timerTray()}
        ${meal.dishes.length>1&&viewingStep()?'<div class="meal-guide"><button type="button" class="meal-order-link" id="meal-order-link"><strong id="meal-eta"></strong> <span>View order</span></button><button type="button" class="meal-cue" id="meal-cue" hidden></button><span id="meal-next-task" hidden></span></div>':""}
        ${meal.overview?CookMealView.ingredients(meal):result?finishView():`
        <div class="cooking-body${prep?" prep-step":""}">
          ${prep?prepChecklist(index):`<div class="cook-step-group">
            ${timer?timerZone():""}
            ${instruction(index,step,ingredients,output)}
          </div>`}
          ${ingredientPanel(ingredients)}
        </div>
        <footer class="cooking-footer">
          ${!review&&state.early&&!state.resumeIndex&&state.index===0?`<button type="button" class="button button-ghost cook-step-jump" id="cook-early">Start early with step 1 →</button>`:""}
          ${!review&&state.plan?`<button type="button" class="button button-ghost cook-step-jump" id="cook-meanwhile" hidden>
              <strong id="cook-meanwhile-action"></strong><span id="cook-meanwhile-step"></span>
            </button>
            <p class="cook-window-note" id="cook-window-note" hidden></p>
            <button type="button" class="button button-ghost cook-step-jump" id="cook-return" hidden></button>`:""}
          ${!review&&meal.dishes.length>1&&state.plan?'<button type="button" class="button button-ghost" id="cook-defer" hidden>Do later</button>':""}
          ${!review&&meal.dishes.length>1&&timer&&CookSession.isWait(state,index)?'<button type="button" class="button button-ghost" id="meal-end-wait" hidden>End wait early</button>':""}
          <button class="button button-ghost" id="cook-back" aria-keyshortcuts="ArrowLeft ArrowUp">← Back</button>
          <button class="button button-primary${!review&&index>0&&!isReviewing()?" complete-step":""}" id="cook-next" aria-keyshortcuts="ArrowRight ArrowDown">${Forms.escapeHtml(nextLabel())}</button>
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
    bind();
    updateEarlyStart();
    updateWakeLock(meal);
    updateTimers();
    checkpoint();
    document.getElementById("cook-step-heading").focus({preventScroll:true});
  }
  // Checking another dish leaves the original dish's step, batches and
  // countdowns intact. Only its untimed work estimate pauses during review.
  function interruptedDish() {
    const saved=meal.interrupted;
    if(!saved||saved.waitKey!==state.key) return null;
    return meal.dishes.find(d=>d.key===saved.key&&!d.finished&&d.index===saved.index);
  }
  function pendingWait(resume) {
    for(const dish of meal.dishes) {
      if(dish===state||dish===resume||dish.finished) continue;
      for(const [index,timer] of dish.timers) {
        if(timer.finished&&CookSession.isWait(dish,index)&&!moreBatches(dish,index)) return {dish,index};
      }
    }
  }
  function showCheck({dish,index},resume) {
    meal.interrupted={key:resume.key,index:resume.index,waitKey:dish.key,waitIndex:index};
    state=dish;
    if(state.index!==index) resumeStep(index);
    else redraw();
  }
  function resumeAfterCheck() {
    const resume=interruptedDish();
    if(!resume) return false;
    const queued=pendingWait(resume);
    if(queued) showCheck(queued,resume);
    else {
      if(resume.index>0&&!stepDuration(resume.index,resume)) {
        const elapsed=resume.work?.index===resume.index?resume.work.elapsed:0;
        resume.work={index:resume.index,start:Date.now(),elapsed};
      }
      select(resume);
    }
    return true;
  }
  function followMeal() {
    if(resumeAfterCheck()) return;
    // Replan after the current dish has advanced, before rendering its next
    // step. Background timer panels and explicit tab navigation keep focus.
    if(meal.dishes.length>1&&!state.overlap&&state.index!==remainingPrep) {
      const job=MealSchedule.plan(meal).focus;
      if(job&&job.dish!==state) openPlannedDish(job.dish,job.index);
      else redraw();
      // Returning to a running wait is still guided cooking. If the next
      // task is held for serving, open it when its start time arrives.
      if(job?.running&&job.wait&&state===job.dish&&state.index===job.index&&guidedWait()) {
        meal.guidedTimer=state.timers.get(state.index);
      }
      return;
    }
    redraw();
  }
  function goToStep(index,guide=false) {
    if((!state.plan||isReviewing())&&index!==state.index) {
      const timer=state.timers.get(state.index);
      if(timer&&timer.startedAt===null&&(timer.finished||!timer.paused)) state.timers.delete(state.index);
    }
    state.index=index;
    if(guide) followMeal();
    else redraw();
  }
  function resumeStep(index) {
    if(!state.completed.has(index)) state.resumeIndex=index;
    goToStep(index);
  }
  function finishOverlapStep(dish,index) {
    const overlap=dish.overlap;
    const {wait,side}=overlap;
    const sideDone=side===remainingPrep?!dish.deferred:dish.completed.has(side);
    if(sideDone&&dish.completed.has(wait)) {
      dish.overlap=null;
      return overlap.check&&!dish.completed.has(overlap.check)?overlap.check:0;
    }
    if(sideDone) {
      dish.overlap=null;
      return wait;
    }
    if(index===wait) {
      // An immediate untimed follow-up can make the wait safe before resuming the side step.
      const followUp=dish.plan[wait];
      if(wait+1!==side&&followUp?.timing==="hands-on"&&!followUp.step.duration_seconds&&
        followUp.after.includes(dish.plan[wait-1].id)&&CookSession.ready(dish,wait+1)) {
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
  function reviewNext() {
    return isReviewing()&&state.index>0&&state.completed.has(state.index+1)?state.index+1:0;
  }
  function guidedWait() {
    return meal.dishes.some(dish=>dish!==state&&!dish.finished)&&state.index>0&&
      CookSession.isWait(state,state.index)&&!isReviewing()&&
      !moreBatches(state,state.index)&&!state.timers.get(state.index)?.finished;
  }
  // A hands-off step stays open until the cook checks it. The main action
  // launches the wait or picks up work, never silently consumes the wait.
  function waitAction(plan,now) {
    const timer=state.timers.get(state.index);
    const focus=plan.focus;
    const elsewhere=focus&&(focus.dish!==state||focus.index!==state.index);
    if(elsewhere&&focus.due) return {target:focus,label:"Check "+Forms.displayText(focus.dish.recipe.title)};
    if(timer.startedAt===null) return {start:true,label:(timer.paused?"Resume":"Start")+" wait & continue →"};
    if(elsewhere&&!focus.running&&!focus.start) {
      return {target:focus,label:"Next → "+Forms.displayText(focus.dish.recipe.title)};
    }
    const offer=opportunity(now);
    if(offer?.fits) return {local:true,label:offer.index===remainingPrep?"Continue prep →":`Next → Step ${offer.index}`};
    if(state.overlap) {
      const index=otherActiveStep();
      if(index) return {resume:index,label:"Resume task →"};
    }
    const upcoming=plan.next;
    if(upcoming?.start&&upcoming.start<plan.check?.end) {
      return {label:`Next task in ${format(upcoming.start)}`};
    }
    return {label:`Next check in ${format(plan.check?.end??secondsLeft(timer,now))}`};
  }
  function followWait(action) {
    if(action.start) {
      meal.guidedTimer=state.timers.get(state.index);
      toggleTimer(state.index);
    } else if(action.target) openPlannedDish(action.target.dish,action.target.index);
    else if(action.local) meanwhile();
    else if(action.resume) resumeStep(action.resume);
  }
  // Finishing clears every timer on this dish, including timers restarted during review.
  function stopsOtherTimers(dish,index) {
    const last=dish.plan?index>0&&!dish.completed.has(index)&&!dish.deferred&&
      dish.completed.size+1===dish.steps.length:index===dish.steps.length;
    return last&&[...dish.timers].some(([key,timer])=>key!==index&&
      (timer.startedAt!==null||timer.paused||timer.finished));
  }
  function nextStep() {
    if(guidedWait()) {
      const now=Date.now();
      return followWait(waitAction(MealSchedule.plan(meal,now),now));
    }
    if(moreBatches(state,state.index)) return nextBatch(state,state.index);
    // The check action itself acknowledges this alarm, including on the
    // last step of a written-order recipe. Leave unrelated timers alone.
    if(interruptedDish()&&state.timers.get(state.index)?.finished&&!stopsOtherTimers(state,state.index)) {
      state.timers.get(state.index).alert=false;
    }
    completeStep();
  }
  function completeStep() {
    const next=reviewNext();
    if(next) return goToStep(next);
    const last=state.plan?state.completed.size===state.steps.length:state.index===state.steps.length;
    if(last) {
      if(hasActiveTimers()) confirmTimerStop("Finish coooking?","This will stop this dish’s active timers.","Finish",finish);
      else finish();
      return;
    }
    if(!state.plan) {
      if(state.index>0&&CookSession.batch(state,state.index).total>1) {
        const timer=state.timers.get(state.index);
        const finishBatch=()=>{
          state.timers.delete(state.index);
          goToStep(state.index+1,true);
        };
        if(timer?.startedAt!=null) return confirmTimerStop("Complete step?","This stops the batch timer early.","Complete step",finishBatch);
        return finishBatch();
      }
      return goToStep(state.index+1,state.index>0);
    }
    if(isReviewing()) return resumeStep(state.resumeIndex||nextReady());
    if(stopsOtherTimers(state,state.index)) {
      return confirmTimerStop("Finish recipe?","This will stop this dish’s other timers.","Finish recipe",advanceSchedule);
    }
    const timer=state.timers.get(state.index);
    if(timer&&timer.startedAt!==null&&secondsLeft(timer)>0) {
      confirmTimerStop(`Complete step ${state.index}?`,"This will stop the timer early.","Complete step",advanceSchedule);
      return;
    }
    advanceSchedule();
  }
  function advanceSchedule(dish=state,index=dish.index,guide=true) {
    // The timer panel can complete a step without selecting its dish first.
    if(index!==0&&!dish.completed.has(index)) {
      if(index===remainingPrep) dish.deferred=null;
      else dish.completed.add(index);
      dish.timers.delete(index);
      dish.resumeIndex=dish.overlap?finishOverlapStep(dish,index):0;
    }
    const next=dish.resumeIndex||nextReady(dish);
    if(!next) return finish(dish);
    dish.index=dish.resumeIndex=next;
    if(guide&&dish===state&&index>0) followMeal();
    else redraw();
  }
  function finishTimerStep(dish,index) {
    const timer=dish.timers.get(index);
    const last=!dish.plan&&index===dish.steps.length;
    const stopsOthers=stopsOtherTimers(dish,index);
    const complete=()=>{
      if(dish.completed.has(index)) {
        dish.timers.delete(index);
        return redraw();
      }
      if(dish.plan) return advanceSchedule(dish,index,false);
      // Written-order recipes can leave an earlier countdown running after Next.
      dish.timers.delete(index);
      if(last) {
        dish.index=index;
        return finish(dish);
      }
      if(dish.index<=index) dish.index=index+1;
      redraw();
    };
    const remaining=secondsLeft(timer);
    if(stopsOthers||remaining>0) {
      const name=dish===state?"":" in "+Forms.displayText(dish.recipe.title);
      const message=stopsOthers?"This will finish the recipe and stop its other timers.":
        `This will end the timer with ${format(remaining)} left.`;
      confirmTimerStop(`Finish step ${index}${name}?`,message,stopsOthers?"Finish recipe":"Finish step",complete);
    } else complete();
  }
  function canDefer() {
    if(state.overlap?.side!==state.index||state.completed.has(state.overlap.wait)) return false;
    const timer=state.timers.get(state.index);
    return !timer||timer.startedAt===null&&!timer.paused&&!timer.finished;
  }
  function moveHistory(direction) {
    const dish=CookSession.move(meal,direction);
    if(!dish) return overview();
    state=dish;
    redraw();
  }
  function deferStep() {
    if(!canDefer()) return;
    const {wait}=state.overlap;
    state.timers.get(wait).declined=true;
    state.overlap=null;
    resumeStep(wait);
  }
  function back() {
    if(meal.dishes.length>1) return moveHistory(-1);
    if(canDefer()) return deferStep();
    if(state.index===0||(state.index===1&&!hasPrepScreen())) {
      leave();
      return;
    }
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
    if(isReviewing()) return state.completed.has(state.resumeIndex)?0:state.resumeIndex;
    if(!state.overlap) return 0;
    return [state.overlap.wait,state.overlap.check,state.overlap.side]
      .find(index=>index&&index!==state.index&&!state.completed.has(index))||0;
  }
  function closeTools() {
    document.getElementById("cook-more").setAttribute("aria-expanded","false");
  }
  function navigate(event) {
    const more=document.getElementById("cook-more");
    if(more?.getAttribute("aria-expanded")==="true") {
      if(event.key==="Escape") {
        closeTools();
        more.focus();
      }
      return;
    }
    const forward=event.key==="ArrowRight"||event.key==="ArrowDown";
    const backward=event.key==="ArrowLeft"||event.key==="ArrowUp";
    const space=event.key===" ";
    if(!forward&&!backward&&!space||event.defaultPrevented||event.isComposing||
      event.altKey||event.ctrlKey||event.metaKey||event.shiftKey) return;
    if(document.getElementById("cook-steps-sheet")?.open||document.getElementById("cook-timer-sheet")?.open||
      document.getElementById("meal-picker")?.open||document.getElementById("help-dialog")?.open||event.target?.isContentEditable||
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
  // Keep the brief adjustment label local to each dial, including the reusable timer panel.
  const feedbackTimeouts=new WeakMap();
  function clearTimerFeedback(label) {
    clearTimeout(feedbackTimeouts.get(label));
    feedbackTimeouts.delete(label);
    setText(label,"");
  }
  function bindTimerDial(dish,index,prefix) {
    const dial=document.getElementById(prefix+"timer-dial");
    const handle=document.getElementById(prefix+"timer-handle");
    const timer=dish.timers.get(index);
    const duration=stepDuration(index,dish);
    const label=document.getElementById(prefix+"timer-change");
    const text=document.getElementById(prefix+"timer-text");
    const ripple=document.getElementById(prefix+"timer-ripple");
    dial.dataset.duration=duration;
    delete dial.dataset.preview;
    clearTimerFeedback(label);
    function feedback(seconds,touch) {
      const delta=seconds-duration;
      clearTimeout(feedbackTimeouts.get(label));
      label.textContent=delta===0?"Original":(delta>0?"+":"−")+format(Math.abs(delta)).replace(/^0/,"");
      if(touch) {
        try { navigator.vibrate?.(8); } catch { /* Haptics may be blocked. */ }
      }
      if(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
      for(const node of [text,ripple]) node.getAnimations?.().forEach(animation=>animation.cancel());
      ripple.animate?.([{opacity:.42,transform:"scale(1)"},{opacity:0,transform:"scale(2)"}],{duration:215,easing:"ease-out"});
      text.animate?.([{transform:"scale(1)"},{transform:"scale(1.06)",offset:.35},{transform:"scale(1)"}],{duration:160,easing:"ease-out"});
    }
    function hideFeedbackSoon() {
      feedbackTimeouts.set(label,setTimeout(()=>clearTimerFeedback(label),700));
    }
    let drag=null;
    handle.onpointerdown=event=>{
      if(drag||event.button!==0) return;
      const {left,top,width,height}=dial.getBoundingClientRect();
      const x=left+width/2,y=top+height/2;
      handle.setPointerCapture(event.pointerId);
      drag={id:event.pointerId,x,y,startX:event.clientX,startY:event.clientY,
        angle:Math.atan2(event.clientY-y,event.clientX-x),seconds:secondsLeft(timer),finished:timer.finished};
    };
    handle.onpointermove=event=>{
      if(drag?.id!==event.pointerId||drag.finished!==timer.finished) return;
      if(dial.dataset.preview===undefined&&Math.hypot(event.clientX-drag.startX,event.clientY-drag.startY)<4) return;
      const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
      if(Math.hypot(dx,dy)<12) return;
      const angle=Math.atan2(dy,dx);
      // Accumulate the shortest signed arc, so crossing twelve adds another lap.
      const delta=angle-drag.angle;
      const turn=Math.atan2(Math.sin(delta),Math.cos(delta))/(2*Math.PI);
      drag.angle=angle;
      drag.seconds=Math.max(0,drag.seconds+turn*duration);
      const snapped=Math.round(drag.seconds/30)*30;
      if(snapped===Math.ceil(dial.dataset.preview??secondsLeft(timer))) return;
      dial.dataset.preview=String(snapped);
      updateTimerControls(prefix,timer,Date.now());
      feedback(snapped,event.pointerType==="touch");
    };
    function release(event) {
      if(drag?.id!==event.pointerId) return;
      const preview=dial.dataset.preview;
      const commit=event.type==="pointerup"&&preview!==undefined&&drag.finished===timer.finished;
      drag=null;
      delete dial.dataset.preview;
      if(commit) {
        setTimerSeconds(dish,index,Number(preview));
        hideFeedbackSoon();
      } else {
        clearTimerFeedback(label);
        updateTimerControls(prefix,timer,Date.now());
      }
    }
    handle.onpointerup=handle.onpointercancel=handle.onlostpointercapture=release;
    handle.onkeydown=event=>{
      const increase=event.key==="ArrowRight"||event.key==="ArrowUp";
      if(!increase&&event.key!=="ArrowLeft"&&event.key!=="ArrowDown") return;
      event.preventDefault();
      const steps=secondsLeft(timer)/30;
      if(!increase&&!steps) return;
      const seconds=30*(increase?Math.floor(steps)+1:Math.ceil(steps)-1);
      setTimerSeconds(dish,index,seconds);
      feedback(seconds,false);
      hideFeedbackSoon();
    };
  }
  // Keep the last edit with its countdown across step changes, outside saved meal data.
  const timerEdits=new WeakMap();
  function bindTimer(dish,index,prefix="") {
    const timer=dish.timers.get(index);
    const label=document.getElementById(prefix+"timer-change");
    const undo=document.getElementById(prefix+"timer-undo");
    undo.onclick=()=>{
      const edit=timerEdits.get(timer);
      if(!edit||Date.now()>=edit.until) return;
      clearTimeout(edit.timeout);
      timerEdits.delete(timer);
      clearTimerFeedback(label);
      // Restore the original deadline, including time spent waiting to undo.
      if(timer.finished||timer.startedAt===edit.startedAt) Object.assign(timer,edit.before);
      else timer.remaining=Math.min(Number.MAX_SAFE_INTEGER,Math.max(0,timer.remaining-edit.delta));
      // Undoing the first adjustment can put a background timer back in its idle state.
      const strip=document.getElementById(`meal-timer-${dish.key}-${index}`);
      if(strip) strip.hidden=true;
      updateTimers();
      checkpoint();
    };
    bindTimerDial(dish,index,prefix);
    document.getElementById(prefix+"timer-toggle").onclick=()=>{
      clearTimerFeedback(label);
      // The main dial can also open work that fits right now.
      // Background controls never navigate away from the current task.
      const startWait=!prefix&&timer.startedAt===null&&guidedWait();
      toggleTimer(index,dish);
      if(startWait&&viewingStep()&&state===dish&&state.index===index&&guidedWait()) {
        const now=Date.now();
        const action=waitAction(MealSchedule.plan(meal,now),now);
        if(action.local||(action.target&&!action.target.due&&action.target.dish!==dish)) followWait(action);
      }
    };
    for(const [suffix,delta] of [["minus",-60],["plus",60],["minus-seconds",-10],["plus-seconds",10]]) {
      document.getElementById(prefix+"timer-"+suffix).onclick=()=>{
        clearTimerFeedback(label);
        setTimerSeconds(dish,index,secondsLeft(dish.timers.get(index))+delta);
      };
    }
  }
  function openTimer(dish,index) {
    const dialog=document.getElementById("cook-timer-sheet");
    const name=meal.dishes.length>1?Forms.displayText(dish.recipe.title)+" · ":"";
    document.getElementById("cook-timer-sheet-title").textContent=name+"Step "+index;
    document.getElementById("background-instruction").innerHTML=Forms.highlightRecipeText(
      CookSession.action(dish,index),RecipeUnits.recipeSystem(dish.recipe));
    const jump=document.getElementById("background-open");
    jump.textContent=`Go to step ${index}`;
    const complete=document.getElementById("background-finish");
    const repeat=moreBatches(dish,index);
    complete.textContent=repeat?`Next batch (${CookSession.batch(dish,index).done+2} of ${CookSession.batch(dish,index).total})`:`Finish step ${index}`;
    complete.onclick=()=>{
      dialog.close();
      if(repeat) nextBatch(dish,index);
      else finishTimerStep(dish,index);
    };
    const resume=document.getElementById("cook-timer-sheet-back");
    const current=state.index>0?`step ${state.index}`:"prep";
    resume.textContent=viewingStep()?`Resume ${current}${dish!==state?" in "+Forms.displayText(state.recipe.title):""}`:returnLabel();
    jump.onclick=()=>{
      dialog.close();
      meal.interrupted=null;
      meal.cursor=null;
      state=dish;
      meal.overview=false;
      resumeStep(index);
    };
    bindTimer(dish,index,"background-");
    meal.inspectedTimer=dish.timers.get(index);
    updateTimerControls("background-",meal.inspectedTimer,Date.now());
    dialog.showModal();
    document.getElementById("cook-timer-sheet-body").scrollTop=0;
  }
  function openPlannedDish(target,index) {
    meal.interrupted=null;
    meal.cursor=null;
    if(target.timers.get(index)?.finished&&target.index!==index) {
      state=target;
      meal.overview=false;
      return resumeStep(index);
    }
    // Shared prep can go straight to step one. Keep timers and tab progress intact.
    if(target.plan&&target.resumeIndex&&(!target.index||target.completed.has(target.index))&&!target.completed.has(target.resumeIndex)) {
      state=target;
      meal.overview=false;
      return resumeStep(target.resumeIndex);
    }
    if(!target.finished&&!target.index&&!target.resumeIndex&&target.steps.length&&
      !target.recipe.advance_prep&&(meal.dishes.length>1||target.recipe.ingredients.every((item,i)=>!ingredientPrepNote(item)||target.prepared.has(i)))) {
      state=target;
      meal.overview=false;
      nextStep();
    } else select(target);
  }
  function updatePlan(now) {
    const plan=meal.dishes.length>1?MealSchedule.plan(meal,now):null;
    const job=plan?.focus;
    const working=job?.dish===state&&(job.index===state.index||
      state.overlap?.side===state.index&&job.parallel?.includes(state.index));
    if(viewingStep()&&working&&!job.start&&job.duration&&
      !stepDuration(state.index)&&state.work?.start==null) {
      const elapsed=state.work?.index===state.index?state.work.elapsed:0;
      state.work={index:state.index,start:now,elapsed};
    }
    if(plan) CookMealView.updatePlan(state,plan,now,openPlannedDish);
    const next=document.getElementById("cook-next");
    if(!meal.overview) {
      if(!plan||meal.cursor!==null) return;
      if(state.finished) {
        if(job) setText(next,"Continue → "+Forms.displayText(job.dish.recipe.title));
        return;
      }
      const wait=guidedWait();
      const early=document.getElementById("meal-end-wait");
      if(early) early.hidden=!wait;
      if(wait) {
        const action=waitAction(plan,now);
        next.disabled=!(action.start||action.target||action.local||action.resume);
        setText(next,action.label);
        next.classList.toggle("complete-step",false);
        return action;
      } else {
        next.disabled=false;
        setText(next,nextLabel());
      }
      return;
    }
    const target=job?.dish||(state.finished?meal.dishes.find(item=>!item.finished)||state:state);
    const name=Forms.displayText(target.recipe.title||"dish");
    next.title=name;
    const verb=job?.due?"Check":target.index||target.resumeIndex?"Resume":"Start";
    const label=target.finished?"View result →":verb+" "+(plan?name:"dish")+" →";
    setText(next,label);
    next.setAttribute("aria-label",plan?label:label+" "+name);
    next.onclick=()=>openPlannedDish(target,job?.index);
  }
  function bind() {
    const more=document.getElementById("cook-more");
    more.onclick=()=>more.setAttribute("aria-expanded",String(more.getAttribute("aria-expanded")!=="true"));
    const overlay=document.getElementById("cooking-overlay");
    overlay.addEventListener("click",event=>{
      if(!event.target.closest("#cook-more,#screen-toggle")) more.setAttribute("aria-expanded","false");
    });
    overlay.addEventListener("focusin",event=>{
      if(!event.target.closest(".cooking-header-actions")&&event.target!==more) more.setAttribute("aria-expanded","false");
    });
    document.getElementById("cook-steps")?.addEventListener("click",openSteps);
    for(const id of ["cook-steps-sheet","cook-timer-sheet"]) {
      const dialog=document.getElementById(id);
      if(!dialog) continue;
      document.getElementById(id+"-close").onclick=()=>dialog.close();
      document.getElementById(id+"-back").onclick=()=>dialog.close();
      dialog.addEventListener("click",event=>{
        if(event.target!==dialog) return;
        const {left,right,top,bottom}=dialog.getBoundingClientRect();
        if(event.clientX<left||event.clientX>right||event.clientY<top||event.clientY>bottom) dialog.close();
      });
    }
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
    document.getElementById("meal-order-link")?.addEventListener("click",overview);
    document.getElementById("meal-later")?.addEventListener("toggle",event=>{
      if(event.target.open) updateTimers();
    });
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
        if(button) button.onclick=()=>openTimer(dish,index);
      }
    }
    if(meal.overview) {
      document.getElementById("cook-back").onclick=()=>select(state);
      return;
    }
    if(meal.cursor!==null) {
      document.getElementById("cook-back").onclick=()=>moveHistory(-1);
      document.getElementById("cook-next").onclick=()=>moveHistory(1);
      return;
    }
    if(state.finished) return bindFinish();
    document.getElementById("cook-defer")?.addEventListener("click",deferStep);
    document.getElementById("cook-back").addEventListener("click",back);
    document.getElementById("cook-next").addEventListener("click",nextStep);
    document.getElementById("meal-end-wait")?.addEventListener("click",()=>{
      if(!guidedWait()) return;
      const stopsOthers=stopsOtherTimers(state,state.index);
      const message=stopsOthers?"This will finish the recipe and stop its other timers.":"This ends the wait for this dish.";
      confirmTimerStop("End wait early?","Only continue if you have already checked the food. "+message,stopsOthers?"Finish recipe":"End wait",()=>{
        if(state.plan) return advanceSchedule();
        if(stopsOthers) return finish();
        state.timers.delete(state.index);
        completeStep();
      });
    });
    document.getElementById("cook-all-batches")?.addEventListener("click",completeStep);
    document.getElementById("cook-early")?.addEventListener("click",startEarly);
    document.getElementById("cook-meanwhile")?.addEventListener("click",meanwhile);
    document.getElementById("cook-return")?.addEventListener("click",()=>{
      const index=otherActiveStep();
      if(index) resumeStep(index);
    });
    if(state.timers.has(state.index)) bindTimer(state,state.index);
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
  function updateTimerControls(prefix,timer,now) {
    const toggle=document.getElementById(prefix+"timer-toggle");
    const undo=document.getElementById(prefix+"timer-undo");
    const edit=timerEdits.get(timer);
    undo.hidden=!edit||now>=edit.until;
    const running=timer.startedAt!==null;
    const finished=timer.finished;
    const dial=document.getElementById(prefix+"timer-dial");
    const handle=document.getElementById(prefix+"timer-handle");
    const seconds=Math.ceil(dial.dataset.preview??secondsLeft(timer,now));
    const turns=seconds/Number(dial.dataset.duration);
    const lap=Math.max(0,Math.ceil(turns)-1);
    dial.dataset.lap=lap===0?"first":lap%2?"extra":"repeat";
    dial.style.setProperty("--arc",(turns-lap)+"turn");
    handle.setAttribute("aria-valuenow",String(seconds));
    handle.setAttribute("aria-valuetext",Forms.formatStepDuration(seconds)||"0 sec");
    setText(document.getElementById(prefix+"timer-text"),format(seconds));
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
    const other=otherActiveStep();
    const multiple=meal.dishes.length>1;
    const due=entries.filter(({dish,index,timer})=>timer.finished&&
      (multiple||meal.overview||dish.plan||index!==state.index));
    const banner=document.getElementById("cook-due");
    banner.hidden=!due.length;
    if(due.length) {
      const steps=due.map(({index})=>index).join(due.length>2?", ":" and ");
      const label=multiple?due.map(({dish,index})=>`${Forms.displayText(dish.recipe.title)} · Step ${index}`).join(", "):steps;
      setText(document.getElementById("cook-due-text"),multiple?"Check now · "+label:
        due.length>1?`${due.length===2?"Both":"Several"} timers finished. Check steps ${steps}.`:`Timer finished. Check step ${steps}.`);
      document.getElementById("cook-silence").hidden=!due.some(({timer})=>timer.alert);
    }
    const timerLabel=({timer,remaining})=>timer.finished?"Check now":
      timer.startedAt===null?(timer.paused?"Paused · ":"Ready · ")+format(remaining):format(remaining);
    for(const dish of meal.dishes) {
      const status=document.getElementById("dish-status-"+dish.key);
      if(!status) continue;
      const first=entries.find(entry=>entry.dish===dish);
      status.classList.toggle("is-due",Boolean(first?.timer.finished));
      const position=dish.index<=0?"Prep":`Step ${dish.index}/${dish.steps.length}`;
      setText(status,first?timerLabel(first):dish.finished?"✓ Finished":status.dataset.start||position);
    }
    const background=entries.filter(({dish,index})=>!viewingStep()||dish!==state||index!==state.index);
    // An overlap can also have a timed step that hasn't been started yet.
    const readyTimer=viewingStep()&&state.timers.get(other);
    if(readyTimer&&readyTimer.startedAt===null&&!readyTimer.paused&&!readyTimer.finished) {
      background.push({dish:state,index:other,timer:readyTimer,remaining:readyTimer.remaining});
    }
    background.forEach((entry,order)=>{
      const {dish,index,timer}=entry;
      const id=`${dish.key}-${index}`;
      const button=document.getElementById("meal-timer-"+id);
      button.hidden=false;
      button.style.order=String(order);
      button.classList.toggle("is-due",timer.finished);
      setText(document.getElementById("meal-time-"+id),timerLabel(entry));
    });
    if(viewingStep()&&state.plan) updateScheduledControls(now,other);
    document.getElementById("cook-timers").hidden=!background.length&&!due.length;
  }
  function updateScheduledControls(now,other) {
    const defer=document.getElementById("cook-defer");
    if(defer) defer.hidden=!canDefer();
    else setText(document.getElementById("cook-back"),canDefer()?"Do later":"← Back");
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
    if(expired.length) {
      // A timer reaching zero takes priority over an uncommitted drag.
      for(const prefix of ["","background-"]) {
        const dial=document.getElementById(prefix+"timer-dial");
        if(dial) {
          delete dial.dataset.preview;
          clearTimerFeedback(document.getElementById(prefix+"timer-change"));
        }
      }
    }
    if(viewingStep()&&state.timers.has(state.index)) updateTimerControls("",state.timers.get(state.index),now);
    if(document.getElementById("cook-timer-sheet")?.open) updateTimerControls("background-",meal.inspectedTimer,now);
    if(document.getElementById("cook-steps-sheet")?.open) {
      for(const {dish,index,remaining} of entries) {
        if(dish!==state) continue;
        const clock=document.getElementById("step-clock-"+index);
        if(clock) setText(clock,format(remaining));
      }
    }
    const guidance=updatePlan(now);
    // Countdown and active work estimates need seconds. Idle forecasts only show wall-clock minutes.
    const ticking=running||state.work?.start!=null;
    if(meal.idleTimer!=null) {
      clearTimeout(meal.idleTimer);
      meal.idleTimer=null;
    }
    if(!ticking&&meal.dishes.length>1&&!allFinished()) {
      meal.idleTimer=setTimeout(updateTimers,60000-now%60000);
    }
    if(ticking&&meal.ticker===null) meal.ticker=setInterval(updateTimers,1000);
    if(!ticking&&meal.ticker!==null) {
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
      closeTools();
      document.getElementById("cook-steps-sheet")?.close();
      document.getElementById("cook-timer-sheet")?.close();
      document.getElementById("cook-confirm").close();
      document.getElementById("meal-picker")?.close();
      document.getElementById("help-dialog")?.close();
      setText(announcement,expired.map(({dish,index})=>
        (meal.dishes.length>1?Forms.displayText(dish.recipe.title)+". ":"")+`Timer finished for step ${index}.`).join(" "));
      // Only a newly due wait interrupts live work. A timer that is
      // already on screen, a manual review or an open check keeps focus.
      const check=expired.find(({dish,index})=>dish!==state&&CookSession.isWait(dish,index)&&!moreBatches(dish,index));
      if(check&&viewingStep()&&!interruptedDish()&&!state.timers.get(state.index)?.finished) {
        const message=announcement.textContent;
        showCheck(check,state);
        setText(document.getElementById("cook-timer-announcement"),message);
        return;
      }
      checkpoint();
    } else if(!alert) setText(announcement,"");
    // Only “Start wait & continue” opts into opening a later task. Do not
    // interrupt a manual tab change, a dialog, a timer adjustment or an alarm.
    if(meal.guidedTimer&&(meal.guidedTimer.startedAt===null||entries.some(entry=>entry.timer.finished))) {
      meal.guidedTimer=null;
    }
    if(meal.guidedTimer&&guidance&&(guidance.target||guidance.local||guidance.resume)&&
      !document.hidden&&!document.querySelector("dialog[open]")&&!document.getElementById("timer-dial")?.dataset.preview) {
      followWait(guidance);
    }
  }
  function setTimerSeconds(dish,index,seconds) {
    const timer=dish.timers.get(index);
    const now=Date.now();
    const remaining=Math.min(Number.MAX_SAFE_INTEGER,Math.max(0,seconds));
    const delta=remaining-secondsLeft(timer,now);
    if(!delta) return;
    clearTimeout(timerEdits.get(timer)?.timeout);
    const {remaining:previous,startedAt,paused,finished,alert}=timer;
    const before={remaining:previous,startedAt,paused,finished,alert};
    timer.remaining=remaining;
    if(timer.startedAt!==null) timer.startedAt=timer.remaining>0?now:null;
    if(timer.startedAt===null&&(timer.finished||!dish.plan||dish.completed.has(index)||timer.remaining===0)) timer.paused=true;
    timer.finished=false;
    timer.alert=false;
    const edit={before,delta,startedAt:timer.startedAt,until:now+10000};
    const session=meal;
    edit.timeout=setTimeout(()=>{
      timerEdits.delete(timer);
      if(meal===session) updateTimers();
    },10000);
    timerEdits.set(timer,edit);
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
  function toggleTimer(index,dish=state) {
    const timer=dish.timers.get(index);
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
      if(timer.remaining<=0) timer.remaining=stepDuration(index,dish);
      timer.startedAt=now;
      timer.finished=false;
      timer.alert=false;
      TimerAlerts.onTimerStart();
      if(dish===state&&meal.interrupted?.waitIndex===index&&resumeAfterCheck()) return;
    }
    updateTimers();
    checkpoint();
  }
  function clearTimers(session) {
    clearTimeout(session.idleTimer);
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
  function finish(dish=state) {
    dish.timers.clear();
    dish.finished=true;
    if(allFinished()) releaseWakeLock(meal);
    if(dish===state&&resumeAfterCheck()) return;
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
            <p class="small" id="cook-record-note"></p>
            <button type="button" class="button button-primary" id="cook-record" aria-label="I cooked this" aria-describedby="cook-record-note">I cooked this</button>
            <p id="cook-count" role="status">${count?Inventory.cookCountLabel(count)+" in this browser.":""}</p>
            <p class="small" id="cook-shared-status" role="status" hidden></p>
            <button type="button" class="button button-ghost" id="cook-shared-retry" aria-describedby="cook-record-note" hidden>Retry shared count</button>
            <div class="cook-finish-rating" id="cook-rating"></div>
          </section>
        </div>
        <footer class="cooking-footer">
          <button type="button" class="button button-ghost" id="cook-back" aria-keyshortcuts="ArrowLeft ArrowUp">← Back</button>
          <button type="button" class="button button-ghost" id="cook-next" aria-keyshortcuts="ArrowRight ArrowDown">${!allFinished()?"Continue meal →":meal.dishes.length>1?"Finish meal":"Return"}</button>
        </footer>`;
  }
  async function shareCook(session,dish,recorder) {
    if(dish.sendingCook||!dish.sharedPending) return;
    dish.sendingCook=true;
    refreshRecord();
    try {
      const result=await recorder.send();
      dish.peopleCooked=result.peopleCooked;
      dish.sharedPending=false;
    } catch { /* Leave the shared mark available for an explicit retry. */ }
    dish.sendingCook=false;
    if(meal!==session||!meal.dishes.includes(dish)) return;
    checkpoint();
    if(state===dish) refreshRecord();
  }
  function refreshRecord() {
    const record=document.getElementById("cook-record");
    if(!record||!state?.finished) return;
    const dish=state,session=meal;
    const {id}=dish.recipe;
    const recorder=meal.cookRecorder?.(id);
    const retry=document.getElementById("cook-shared-retry");
    const shared=document.getElementById("cook-shared-status");
    const note=document.getElementById("cook-record-note");
    note.textContent="This browser counts how often you cook this recipe.";
    if(recorder&&(!dish.recorded||dish.sharedPending)) {
      note.textContent+=` For ${recorder.account}, Neon also stores the recipe ID, your Google account ID and the time you first marked this recipe cooked. Each account counts once.`;
    }
    record.disabled=Boolean(dish.recorded);
    record.setAttribute("aria-pressed",String(dish.recorded));
    record.textContent=dish.recorded?"✓":"I cooked this";
    const count=dish.peopleCooked;
    if(dish.sendingCook) shared.textContent="Updating the shared count…";
    else if(dish.sharedPending) shared.textContent=recorder?
      "Shared count unconfirmed. Retry without adding another cook in this browser.":
      "Shared count unconfirmed. Sign in to retry.";
    else shared.textContent=count?`Marked cooked by ${count} signed-in ${count===1?"person":"people"}.`:"";
    shared.hidden=!shared.textContent;
    retry.hidden=!dish.sharedPending||dish.sendingCook||!recorder;
    retry.disabled=retry.hidden;
    retry.onclick=()=>shareCook(session,dish,recorder);
    record.onclick=()=>{
      if(dish.recorded) return;
      const status=document.getElementById("cook-count");
      try {
        const total=Inventory.completeCooking(id);
        status.textContent=Inventory.cookCountLabel(total)+" in this browser.";
      } catch {
        status.textContent="Could not save your cooking history in this browser. Try again.";
        return;
      }
      dish.recorded=true;
      dish.sharedPending=Boolean(recorder);
      checkpoint();
      if(recorder) void shareCook(session,dish,recorder);
      else refreshRecord();
    };
  }
  function bindFinish() {
    meal.showRating?.(document.getElementById("cook-rating"),state.recipe.id);
    refreshRecord();
    document.getElementById("cook-back").onclick=()=>{
      if(meal.dishes.length>1) return moveHistory(-1);
      state.finished=false;
      redraw();
    };
    document.getElementById("cook-next").onclick=()=>{
      const job=MealSchedule.plan(meal).focus;
      const next=job?.dish||meal.dishes.find(dish=>!dish.finished);
      if(next) openPlannedDish(next,job?.index);
      else exitCooking();
    };
  }
  return {open,close,refreshRecord};
})();
