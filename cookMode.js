const CookMode = (() => {
  const stages = new Map([["prep","Prep"],["cook","Cook"],["finish","Finish"]]);
  let timer=null, remaining=0, state=null;
  function open(recipe,onExit) {
    const steps=Array.isArray(recipe.steps)?recipe.steps.filter(Boolean):[];
    const session={recipe,steps,index:0,prepared:new Set(),pantryReview:null,onExit,wakeLock:null,fullscreen:false};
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
      const quantity=RecipeUnits.formatQuantity(ingredient.quantity,system,scale);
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
          ${timed?`<section class="timer-zone"><div class="timer-circle" id="timer-text">${format(remaining)}</div><div class="timer-controls"><button id="timer-start" aria-label="Start timer">▶</button><button id="timer-stop" aria-label="Stop timer">Ⅱ</button><button id="timer-reset" aria-label="Reset timer">↺</button></div></section>`:""}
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
      if(state.index===state.steps.length) reviewPantry();
      else goToStep(state.index+1);
    });
    document.querySelector(".prep-checklist")?.addEventListener("change",event=>{
      const item=event.target;
      const index=Number(item.dataset.prepItem);
      if(item.checked) state.prepared.add(index);
      else state.prepared.delete(index);
    });
    document.getElementById("timer-start")?.addEventListener("click",startTimer);
    document.getElementById("timer-stop")?.addEventListener("click",stopTimer);
    document.getElementById("timer-reset")?.addEventListener("click",()=>{
      stopTimer();
      remaining=stepDuration();
      document.getElementById("timer-text").textContent=format(remaining);
    });
  }
  function startTimer() {
    if(timer)return;
    if(remaining<=0)remaining=stepDuration();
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
  function reviewPantry() {
    stopTimer();
    const previous=new Map((state.pantryReview||[]).map(item=>[item.id,item]));
    state.pantryReview=Inventory.cookingReview(state.recipe).map(item=>{
      const saved=previous.get(item.id);
      const unchanged=saved&&saved.unit===item.unit&&saved.quantity===item.quantity;
      return {...item,amount:unchanged?saved.amount:item.suggestedAmount??"",outOfStock:unchanged?saved.outOfStock:false};
    });
    if(!state.pantryReview.length) { finish(); return; }
    document.getElementById("cooking-overlay").remove();
    renderPantryReview();
  }
  function reviewRow(item) {
    const name=Forms.escapeHtml(item.name);
    const unit=Forms.escapeHtml(Inventory.pantryUnits.flatMap(group=>group.options).find(option=>option.value===item.unit)?.label??item.unit);
    const stock=item.quantity===null ? "On hand · amount not tracked" :
      `In pantry: ${Forms.escapeHtml(RecipeUnits.pantryQuantityLabel(item.quantity,item.unit))}`;
    const planned=item.recipeAmount===null ? "" :
      ` · Recipe calls for ${Forms.escapeHtml(RecipeUnits.pantryQuantityLabel(item.recipeAmount,item.unit))}`;
    return `<li class="cook-pantry-item" data-review-id="${Forms.escapeHtml(item.id)}">
      <div class="cook-pantry-item-info"><strong>${name}</strong><p>${stock}${planned}</p></div>
      <div class="cook-pantry-item-controls">
        ${item.quantity===null?"":`<label class="cook-pantry-amount">
          <span>Amount used${item.unit==="each"?"":` (${unit})`}</span>
          <input class="input" type="number" min="0" step="any" inputmode="decimal" data-used-amount
            aria-label="Amount of ${name} used (${unit})" placeholder="0" value="${Forms.escapeHtml(item.amount)}"
            ${item.outOfStock?"disabled":""}>
        </label>`}
        <label class="cook-pantry-out">
          <input type="checkbox" data-out-of-stock aria-label="Out of stock: ${name}" ${item.outOfStock?"checked":""}>
          <span>Out of stock</span>
        </label>
      </div>
    </li>`;
  }
  function renderPantryReview() {
    document.getElementById("app").insertAdjacentHTML("beforeend",`
      <div class="cooking-overlay cook-pantry-review" id="cooking-overlay" role="dialog" aria-modal="true" aria-labelledby="cook-review-heading">
        <header class="cooking-header cook-pantry-header">
          <button type="button" class="button button-ghost" id="cook-review-back">← Back to cooking</button>
        </header>
        <form class="cook-pantry-form" id="cook-pantry-review">
          <div class="cook-pantry-body">
            <section class="cook-pantry-content">
              <h2 id="cook-review-heading" tabindex="-1">Review what you used</h2>
              <p>Adjust the amounts, or mark anything you finished as out of stock. Leave an amount blank or at zero to keep it as is.</p>
              <ul class="cook-pantry-list" role="list">${state.pantryReview.map(reviewRow).join("")}</ul>
            </section>
          </div>
          <footer class="cook-pantry-footer">
            <p class="cook-pantry-error" id="cook-pantry-error" role="alert"></p>
            <div class="cook-pantry-actions">
              <button type="button" class="button button-ghost" id="cook-pantry-skip">Finish without updates</button>
              <button type="submit" class="button button-primary" id="cook-pantry-apply">Update pantry &amp; finish</button>
            </div>
          </footer>
        </form>
      </div>`);
    const form=document.getElementById("cook-pantry-review");
    const error=document.getElementById("cook-pantry-error");
    const fields=[...form.querySelectorAll(".cook-pantry-item")].map((row,index)=>{
      const item=state.pantryReview[index];
      const amount=row.querySelector("[data-used-amount]");
      const outOfStock=row.querySelector("[data-out-of-stock]");
      outOfStock.addEventListener("change",()=>{
        if(amount) amount.disabled=outOfStock.checked;
      });
      return {item,amount,outOfStock};
    });
    form.addEventListener("input",()=>{ error.textContent=""; });
    document.getElementById("cook-review-back").addEventListener("click",()=>{
      for(const {item,amount,outOfStock} of fields) {
        item.amount=amount?.value??"";
        item.outOfStock=outOfStock.checked;
      }
      document.getElementById("cooking-overlay").remove();
      render();
    });
    document.getElementById("cook-pantry-skip").addEventListener("click",()=>finish());
    form.addEventListener("submit",event=>{
      event.preventDefault();
      const changes=fields.map(({item,amount,outOfStock})=>({
        id:item.id,unit:item.unit,amount:amount?.value??"",outOfStock:outOfStock.checked
      })).filter(change=>change.outOfStock||Number(change.amount)>0);
      finish(changes);
    });
    document.getElementById("cook-review-heading").focus();
  }
  function finish(changes=[]) {
    let updated;
    try { updated=Inventory.completeCooking(state.recipe.id,changes); }
    catch(error) {
      const message=error?.name==="QuotaExceededError"||error?.name==="SecurityError" ?
        "Could not save your pantry in this browser." : error?.message||"Could not finish the recipe. Try again.";
      const alert=document.getElementById("cook-pantry-error");
      if(alert) alert.textContent=message;
      else App.toast(message);
      return;
    }
    leave();
    App.toast(updated?"Recipe marked as cooked. Pantry updated.":"Recipe marked as cooked!");
  }
  return {open,close};
})();
