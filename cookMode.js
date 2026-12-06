const CookMode = (() => {
  let wakeLock=null, timer=null, remaining=0, state=null;
  function nameIds(ids) { return (ids||[]).map(id=>Inventory.ingredients.find(i=>i.id===id)?.name||id).join(", "); }
  async function open(recipe) {
    state={recipe,index:0};
    remaining=recipe.steps[0]?.duration*60||0;
    if(document.documentElement.requestFullscreen) {
      try { await document.documentElement.requestFullscreen(); } catch {}
    }
    await requestWakeLock();
    render();
  }
  async function requestWakeLock() {
    try { if("wakeLock" in navigator) wakeLock=await navigator.wakeLock.request("screen"); } catch {}
  }
  async function releaseWakeLock() {
    try { await wakeLock?.release(); } catch {}
    wakeLock=null;
  }
  function format(seconds) {
    const m=Math.floor(seconds/60), s=seconds%60;
    return `${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;
  }
  function render() {
    const r=state.recipe, step=r.steps[state.index];
    if(!step) { finish(); return; }
    document.getElementById("app").insertAdjacentHTML("beforeend",`
      <div class="cooking-overlay" id="cooking-overlay" role="dialog" aria-modal="true" aria-label="Cooking mode">
        <header class="cooking-header"><button class="icon-button" id="cook-close" aria-label="Exit cooking mode">←</button>
          <div class="progress-wrap"><div class="progress-text">Step ${state.index+1} of ${r.steps.length}</div><div class="progress-track"><div class="progress-bar" style="width:${((state.index+1)/r.steps.length)*100}%"></div></div></div>
          <button class="icon-button" id="screen-toggle" aria-label="Toggle screen awake">☀</button>
        </header>
        <div class="cooking-body" aria-live="polite">
          <section class="step-card"><p class="eyebrow">${step.action||"Cook"} · ${step.heat||"medium"} heat</p><h2>${Forms.escapeHtml(step.action)} ${nameIds(step.ingredient_ids)?Forms.escapeHtml(nameIds(step.ingredient_ids)):"your ingredients"}</h2>
            <div class="step-ingredients">${(step.ingredient_ids||[]).map(id=>`<span class="tag">${Forms.escapeHtml(Inventory.ingredients.find(i=>i.id===id)?.name||id)}</span>`).join("")}</div>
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
    document.getElementById("cook-close").addEventListener("click",close);
    document.getElementById("screen-toggle").addEventListener("click",async()=>wakeLock?releaseWakeLock():requestWakeLock());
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
  function close() { stopTimer(); releaseWakeLock(); document.getElementById("cooking-overlay")?.remove(); if(document.fullscreenElement)document.exitFullscreen?.().catch(()=>{}); }
  function finish() {
    const pantry=Inventory.getPantry();
    if(!pantry.cooked_history.includes(state.recipe.id)) pantry.cooked_history.push(state.recipe.id);
    Inventory.savePantry(pantry);
    close();
    App.toast("Recipe marked as cooked!");
  }
  return {open};
})();
