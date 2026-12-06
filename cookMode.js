const CookMode = (() => {
  const stages = new Map([["prep","Prep"],["cook","Cook"],["finish","Finish"]]);
  let timer=null, remaining=0, state=null;
  function open(recipe,onExit) {
    const session={recipe,index:0,onExit,wakeLock:null,fullscreen:false};
    state=session;
    remaining=recipe.steps[0]?.duration*60||0;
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
  function render() {
    const r=state.recipe, step=r.steps[state.index];
    if(!step) { finish(); return; }
    const ingredients=(step.ingredient_ids||[]).map(id=>Forms.ingredientName(r.ingredients,id));
    const stage=stages.get(step.stage);
    const action=step.action||"Cook";
    const title=stage?action:`${action} ${ingredients.join(", ")||"your ingredients"}`;
    const heat=step.heat==="none"?"No heat":`${step.heat||"medium"} heat`;
    document.getElementById("app").insertAdjacentHTML("beforeend",`
      <div class="cooking-overlay" id="cooking-overlay" role="dialog" aria-modal="true" aria-label="Cooking mode">
        <header class="cooking-header"><button class="icon-button" id="cook-close" aria-label="Exit cooking mode">←</button>
          <div class="progress-wrap"><div class="progress-text">Step ${state.index+1} of ${r.steps.length}</div><div class="progress-track"><div class="progress-bar" style="width:${((state.index+1)/r.steps.length)*100}%"></div></div></div>
          <button class="icon-button" id="screen-toggle" aria-label="Toggle screen awake">☀</button>
        </header>
        <div class="cooking-body" aria-live="polite">
          <section class="step-card"><p class="eyebrow">${Forms.escapeHtml(stage||action)} · ${Forms.escapeHtml(heat)}</p><h2>${Forms.escapeHtml(title)}</h2>
            <div class="step-ingredients">${ingredients.map(name=>`<span class="tag">${Forms.escapeHtml(name)}</span>`).join("")}</div>
          </section>
          <section class="timer-zone"><div class="timer-circle" id="timer-text">${format(remaining)}</div><div class="timer-controls"><button id="timer-start" aria-label="Start timer">▶</button><button id="timer-stop" aria-label="Stop timer">Ⅱ</button><button id="timer-reset" aria-label="Reset timer">↺</button></div></section>
        </div>
        <footer class="cooking-footer"><button class="button button-ghost" id="cook-back" ${state.index===0?"disabled":""}>← Back</button><button class="button button-primary" id="cook-next">${state.index===r.steps.length-1?"Finish":"Next →"}</button></footer>
      </div>`);
    bind();
  }
  function updateOverlay() {
    const existing=document.getElementById("cooking-overlay");
    if(existing) existing.remove();
    render();
  }
  function bind() {
    document.getElementById("cook-close").addEventListener("click",leave);
    document.getElementById("screen-toggle").addEventListener("click",()=>{
      if(state.wakeLock) releaseWakeLock(state);
      else requestWakeLock(state);
    });
    document.getElementById("cook-back").addEventListener("click",()=>{
      if(state.index===0)return;
      stopTimer();state.index--;remaining=(state.recipe.steps[state.index].duration||0)*60;updateOverlay();
    });
    document.getElementById("cook-next").addEventListener("click",()=>{
      stopTimer();
      if(state.index===state.recipe.steps.length-1)finish();else{state.index++;remaining=(state.recipe.steps[state.index].duration||0)*60;updateOverlay();}
    });
    document.getElementById("timer-start").addEventListener("click",startTimer);
    document.getElementById("timer-stop").addEventListener("click",stopTimer);
    document.getElementById("timer-reset").addEventListener("click",()=>{stopTimer();remaining=(state.recipe.steps[state.index].duration||0)*60;document.getElementById("timer-text").textContent=format(remaining);});
  }
  function startTimer() {
    if(timer)return;
    if(remaining<=0)remaining=(state.recipe.steps[state.index].duration||0)*60;
    timer=setInterval(()=>{
      if(remaining>0)remaining--;
      document.getElementById("timer-text").textContent=format(remaining);
      if(remaining===0)stopTimer();
    },1000);
  }
  function stopTimer(){ if(timer){clearInterval(timer);timer=null;} }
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
    const pantry=Inventory.getPantry();
    if(!pantry.cooked_history.includes(state.recipe.id)) pantry.cooked_history.push(state.recipe.id);
    Inventory.savePantry(pantry);
    leave();
    App.toast("Recipe marked as cooked!");
  }
  return {open,close};
})();
