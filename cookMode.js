const CookMode = (() => {
  const stages = new Map([["prep","Prep"],["cook","Cook"],["finish","Finish"]]);
  let timer=null, remaining=0, state=null;
  function open(recipe,onExit) {
    const steps=Array.isArray(recipe.steps)?recipe.steps.filter(Boolean):[];
    const session={recipe,steps,index:0,prepared:new Set(),onExit,wakeLock:null,fullscreen:false};
    state=session;
    remaining=0;
    render();
    enterFullscreen(session);
    requestWakeLock(session);
  }
  async function enterFullscreen(session) {
    if(document.fullscreenElement||navigator.userActivation?.isActive===false) return;
    if(!document.documentElement.requestFullscreen) return;
    try {
      await document.documentElement.requestFullscreen();
      if(state===session) session.fullscreen=true;
      else if(!state) await document.exitFullscreen();
    } catch {}
  }
  async function requestWakeLock(session) {
    if(!navigator.wakeLock||session.wakeLock) return;
    const request=navigator.wakeLock.request("screen");
    session.wakeLock=request;
    const clearRequest=()=>{if(session.wakeLock===request) session.wakeLock=null;};
    try {
      const lock=await request;
      lock.addEventListener("release",clearRequest,{once:true});
    } catch { clearRequest(); }
  }
  async function releaseWakeLock(session) {
    const request=session.wakeLock;
    session.wakeLock=null;
    try { const lock=await request; await lock?.release(); } catch {}
  }
  function format(seconds) {
    const m=Math.floor(seconds/60), s=seconds%60;
    return `${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;
  }
  function stepDuration() {
    const minutes=Number(state.steps[state.index-1]?.duration);
    return Number.isFinite(minutes)&&minutes>0?Math.round(minutes*60):0;
  }
  function prepChecklist() {
    const ingredients=Array.isArray(state.recipe.ingredients)?state.recipe.ingredients:[];
    const system=RecipeUnits.recipeSystem(state.recipe);
    const scale=RecipeUnits.servingScale(state.recipe);
    const rows=ingredients.map((ingredient,index)=>{
      const prep=typeof ingredient.prep==="string"?ingredient.prep.trim():"";
      const quantity=RecipeUnits.formatRecipeQuantity(ingredient.quantity,system,scale,ingredient);
      return `<li><label class="prep-ingredient">
        <input type="checkbox" data-prep-item="${index}" ${state.prepared.has(index)?"checked":""}>
        <span><strong>${Forms.escapeHtml(ingredient.name)}</strong>${quantity?` <span class="prep-quantity">${Forms.escapeHtml(quantity)}</span>`:""}${prep?`<span class="prep-note">${Forms.escapeHtml(prep)}</span>`:""}</span>
      </label></li>`;
    }).join("");
    return `<section class="step-card"><p class="eyebrow">Prep</p><h2 id="cook-step-heading" tabindex="-1">Prepare ingredients</h2>
      ${rows?`<ul class="prep-checklist" role="list">${rows}</ul>`:"<p>No ingredients to prepare.</p>"}
    </section>`;
  }
  function instruction(step) {
    const ingredients=(step.ingredient_ids||[]).map(id=>Forms.ingredientName(state.recipe.ingredients,id));
    const stage=stages.get(step.stage);
    const action=step.action||"Cook";
    const title=stage?action:`${action} ${ingredients.join(", ")||"your ingredients"}`;
    const heat=step.heat==="none"?"No heat":`${step.heat||"medium"} heat`;
    return `<section class="step-card"><p class="eyebrow">${Forms.escapeHtml(stage||action)} · ${Forms.escapeHtml(heat)}</p><h2 id="cook-step-heading" tabindex="-1">${Forms.escapeHtml(title)}</h2>
      <div class="step-ingredients">${ingredients.map(name=>`<span class="tag">${Forms.escapeHtml(name)}</span>`).join("")}</div>
    </section>`;
  }
  function render() {
    const prep=state.index===0;
    const timed=stepDuration()>0;
    const count=state.steps.length+1;
    document.getElementById("app").insertAdjacentHTML("beforeend",`
      <div class="cooking-overlay" id="cooking-overlay" role="dialog" aria-modal="true" aria-label="Cooking mode">
        <header class="cooking-header"><button class="icon-button" id="cook-close" aria-label="Exit cooking mode">←</button>
          <div class="progress-wrap"><div class="progress-text">Step ${state.index+1} of ${count}</div><div class="progress-track"><div class="progress-bar" style="width:${((state.index+1)/count)*100}%"></div></div></div>
          <button class="icon-button" id="screen-toggle" aria-label="Toggle screen awake">☀</button>
        </header>
        <div class="cooking-body${timed?"":" without-timer"}${prep?" prep-step":""}">
          ${prep?prepChecklist():instruction(state.steps[state.index-1])}
          ${timed?`<section class="timer-zone" aria-label="Cooking timer">
            <button type="button" class="timer-circle" id="timer-toggle" aria-label="Start timer" aria-describedby="timer-text" aria-pressed="false"><span id="timer-text">${format(remaining)}</span><span class="timer-action" id="timer-action">Start</span></button>
            <div class="timer-controls"><button type="button" id="timer-minus" aria-label="Subtract one minute">−1 min</button><button type="button" id="timer-plus" aria-label="Add one minute">+1 min</button></div>
          </section>`:""}
        </div>
        <footer class="cooking-footer"><button class="button button-ghost" id="cook-back" ${prep?"disabled":""}>← Back</button><button class="button button-primary" id="cook-next">${state.index===state.steps.length?"Finish":"Next →"}</button></footer>
      </div>`);
    bind();
    document.getElementById("cook-step-heading").focus();
  }
  function goToStep(index) {
    stopTimer();
    state.index=index;
    remaining=stepDuration();
    document.getElementById("cooking-overlay").remove();
    render();
  }
  function bind() {
    document.getElementById("cook-close").addEventListener("click",leave);
    document.getElementById("screen-toggle").addEventListener("click",()=>{
      if(state.wakeLock) releaseWakeLock(state);
      else requestWakeLock(state);
    });
    document.getElementById("cook-back").addEventListener("click",()=>{
      if(state.index>0) goToStep(state.index-1);
    });
    document.getElementById("cook-next").addEventListener("click",()=>{
      if(state.index===state.steps.length) finish();
      else goToStep(state.index+1);
    });
    document.querySelector(".prep-checklist")?.addEventListener("change",event=>{
      const item=event.target;
      const index=Number(item.dataset.prepItem);
      if(item.checked) state.prepared.add(index);
      else state.prepared.delete(index);
    });
    document.getElementById("timer-toggle")?.addEventListener("click",()=>{
      if(timer) stopTimer();
      else startTimer();
    });
    document.getElementById("timer-minus")?.addEventListener("click",()=>adjustTimer(-60));
    document.getElementById("timer-plus")?.addEventListener("click",()=>adjustTimer(60));
  }
  function updateTimer() {
    const toggle=document.getElementById("timer-toggle");
    if(!toggle) return;
    document.getElementById("timer-text").textContent=format(remaining);
    document.getElementById("timer-action").textContent=timer?"Pause":"Start";
    toggle.setAttribute("aria-label",timer?"Pause timer":"Start timer");
    toggle.setAttribute("aria-pressed",String(Boolean(timer)));
  }
  function adjustTimer(seconds) {
    remaining=Math.max(0,remaining+seconds);
    if(remaining===0) stopTimer();
    else updateTimer();
  }
  function startTimer() {
    if(timer)return;
    if(remaining<=0)remaining=stepDuration();
    timer=setInterval(()=>{
      if(remaining>0)remaining--;
      if(remaining===0)stopTimer();
      else updateTimer();
    },1000);
    updateTimer();
  }
  function stopTimer(){
    if(timer){clearInterval(timer);timer=null;}
    updateTimer();
  }
  function close() {
    if(!state) return;
    const session=state;
    state=null;
    stopTimer();
    releaseWakeLock(session);
    document.getElementById("cooking-overlay")?.remove();
    if(session.fullscreen&&document.fullscreenElement) document.exitFullscreen().catch(()=>{});
  }
  function leave() {
    const onExit=state.onExit;
    close();
    onExit();
  }
  function finish() {
    try { Inventory.completeCooking(state.recipe.id); }
    catch(error) {
      const message=error?.name==="QuotaExceededError"||error?.name==="SecurityError" ?
        "Could not save your cooking history in this browser." : error?.message||"Could not finish the recipe. Try again.";
      App.toast(message);
      return;
    }
    leave();
    App.toast("Recipe marked as cooked!");
  }
  return {open,close};
})();
