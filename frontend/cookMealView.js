// Meal controls are independent of the recipe step renderer.
const CookMealView = (() => {
  const text=Forms.escapeDisplayText;
  let timeFormatter;
  const title=dish=>text(dish.recipe.title||"Untitled dish");
  function navigation(meal,active,preparing) {
    const addButton=`<button type="button" class="button button-ghost" id="meal-add" aria-haspopup="dialog" aria-label="Add dish">+ Add dish</button>`;
    const tabs=meal.dishes.length>1?meal.dishes.map(dish=>`
      <button type="button" class="dish-tab" id="dish-tab-${dish.key}" aria-pressed="${!meal.overview&&active===dish}" title="${title(dish)}">
        <span><span aria-hidden="true">${text(dish.recipe.imageEmoji||"🍽️")}</span> ${title(dish)}</span>
        <strong class="dish-time" id="dish-time-${dish.key}"></strong>
        <small id="dish-status-${dish.key}"></small>
        <small class="dish-wait" id="dish-wait-${dish.key}" hidden></small>
      </button>`).join(""):"";
    const bar=`<nav class="meal-bar" aria-label="Meal">
      <button class="button button-ghost" id="meal-ingredients" aria-pressed="${meal.overview}" aria-label="Ingredients" title="Ingredients"><span aria-hidden="true">🥣</span><span class="meal-tool-label"> Ingredients</span></button>
      ${tabs?`<div class="dish-tabs" role="group" aria-label="Dishes">${tabs}</div>`:""}
      ${preparing?addButton:""}
    </nav>`;
    const pickerDialog=`<dialog class="confirm-dialog meal-picker" id="meal-picker" aria-labelledby="meal-picker-heading">
      <div class="meal-line"><h2 id="meal-picker-heading">Add a dish</h2><button class="icon-button" id="meal-cancel" aria-label="Close recipe picker">×</button></div>
      <input id="meal-query" class="input" type="search" aria-label="Search recipes" placeholder="Search recipes or ingredients" autocomplete="off" autofocus>
      <label class="meal-filter"><input type="checkbox" id="meal-hearts"> Favourites only</label>
      <div id="meal-results"></div>
    </dialog>`;
    return {bar,menuAdd:preparing?"":addButton,pickerDialog};
  }
  function advance(recipe) {
    return recipe.advance_prep?`<small class="meal-warning">Advanced prep · ${text(recipe.advance_prep_note||"Check the instructions before starting.")}</small>`:"";
  }
  function picker(meal,add) {
    const dialog=document.getElementById("meal-picker");
    const query=document.getElementById("meal-query");
    const hearts=document.getElementById("meal-hearts");
    const results=document.getElementById("meal-results");
    const favourites=meal.favourites();
    const available=meal.catalog().filter(recipe=>!meal.dishes.some(dish=>dish.recipe.id===recipe.id))
      .sort((a,b)=>a.title.localeCompare(b.title));
    function search() {
      const match=Forms.recipeSearch(query.value);
      results.innerHTML=available.map((recipe,i)=>{
        const heart=favourites[recipe.id]===true;
        if((hearts.checked&&!heart)||!match(recipe,recipe.title)) return "";
        const minutes=Forms.recipeCookMinutes(recipe);
        const servings=CookSession.addedServings(meal,recipe);
        const detail=[recipe.experimental?"Experimental":"",minutes?minutes+" min":"",servings?servings+" servings":""].filter(Boolean).join(" · ");
        return `<button type="button" class="meal-match" data-choice="${i}">
          <span>${text(recipe.imageEmoji||"🍽️")}</span>
          <span>${text(recipe.title)}${heart?" ♥":""}<small>${text(detail)}</small>${advance(recipe)}</span><span>+</span>
        </button>`;
      }).join("")||"<p>No other recipes match.</p>";
      results.scrollTop=0;
    }
    query.value="";
    hearts.checked=false;
    query.oninput=hearts.onchange=search;
    document.getElementById("meal-cancel").onclick=()=>dialog.close();
    results.onclick=event=>{
      const button=event.target.closest("[data-choice]");
      if(!button) return;
      dialog.close();
      add(available[button.dataset.choice]);
    };
    search();
    dialog.showModal();
  }
  function dishSettings(dish,meal) {
    const canRemove=meal.dishes.length>1;
    const first=meal.dishes[0];
    const linked=dish===first&&meal.dishes.some(item=>CookSession.followsPortions(meal,item));
    const pieces=CookSession.count(dish);
    return `<div class="meal-dish">
      <strong>${text(dish.recipe.imageEmoji||"🍽️")} ${title(dish)}</strong>
      ${dish.servings?`<form class="meal-portions" id="dish-form-${dish.key}">
        <label>Servings <input class="input" type="number" min="1" max="1000000" required aria-label="Servings for ${title(dish)}" id="dish-servings-${dish.key}" value="${dish.servings}"></label>
        ${pieces?`<label>Pieces <input class="input" type="number" min="1" max="1000000" required aria-label="Pieces for ${title(dish)}" id="dish-pieces-${dish.key}" value="${pieces}"></label>`:""}
        ${linked?'<label class="meal-link"><input type="checkbox" id="meal-linked" checked> Update matching dishes</label>':""}
        <button class="button button-ghost" type="submit" hidden>Apply</button>
      </form>`:"<small>Original amounts</small>"}
      ${canRemove?`<button type="button" class="icon-button" id="dish-remove-${dish.key}" aria-label="Remove ${title(dish)}">${Forms.deleteIcon}</button>`:""}
      ${pieces?`<small class="meal-piece-note">${dish.pieces?"Ingredients scaled to "+pieces+" pieces. ":""}Changing servings resets the piece count.${dish.steps.map(step=>Forms.stepDurationSeconds(step)&&RecipeSchedule.batches(step,pieces)>1?" "+Forms.timerLabel(step,pieces):"").join("")}</small>`:""}
      ${dish!==first&&dish.servings&&first.servings&&!dish.finished?
        `<small class="meal-piece-note">${CookSession.followsPortions(meal,dish)?"Matches the first dish · edit to override":
          `Custom portions <button type="button" class="button button-ghost" id="dish-match-${dish.key}">Match ${first.servings} servings</button>`}</small>`:""}
      ${advance(dish.recipe)}
    </div>`;
  }
  function finishPanel(meal) {
    if(meal.dishes.length<2||meal.dishes.every(dish=>dish.finished)) return "";
    return `<section class="meal-plan" aria-labelledby="meal-plan-title">
      <div class="meal-line"><h3 id="meal-plan-title">Finish together</h3><strong id="meal-finish"></strong></div>
      <small id="meal-overlap" hidden></small>
      <div id="meal-forecast"></div>
      <h4>Cooking order</h4>
      <ol class="meal-upcoming" id="meal-upcoming"></ol>
      <details id="meal-later"><summary>Show remaining steps</summary><ol id="meal-order"></ol></details>
      <small>Estimate for one cook after prep. Untimed steps take 5 min, or 2 min for Finish. Advanced prep waits are separate.</small>
    </section>`;
  }
  function updatePlan(active,plan,now,open) {
    const {finish,rows,order,focus}=plan;
    const duration=seconds=>Forms.formatStepDuration(Math.ceil(seconds))||"0 min";
    timeFormatter??=new Intl.DateTimeFormat([],{hour:"2-digit",minute:"2-digit"});
    const clock=offset=>timeFormatter.format(now+offset*1000);
    const when=offset=>offset?`in ${duration(offset)}`:"now";
    const name=job=>Forms.displayText(job.dish.recipe.title||"dish");
    for(const {dish,start,queue} of rows) {
      const time=document.getElementById("dish-time-"+dish.key);
      if(!time) continue;
      // Show the work remaining on this recipe separately from its start delay.
      const remaining=queue.reduce((sum,job)=>sum+job.duration,0);
      const label=!queue.length?"Prep only":remaining?`~${Math.ceil(remaining/60)} min left`:"Check now";
      const tab=document.getElementById("dish-status-"+dish.key);
      tab.dataset.start=start?`${dish.index?"Resume":"Start"} in ${Math.ceil(start/60)} min`:"";
      if(time.textContent!==label) time.textContent=label;
      const wait=queue.find(job=>!job.running&&!job.due&&(job.wait||job.duration>=600));
      const upcoming=document.getElementById("dish-wait-"+dish.key);
      if(upcoming) {
        const hint=wait?`${duration(wait.duration)} ${wait.wait?"wait":"timer"} · Step ${wait.index}`:"";
        if(upcoming.textContent!==hint) upcoming.textContent=hint;
        upcoming.hidden=!hint;
      }
    }
    const panel=document.getElementById("meal-finish");
    if(panel) {
      panel.textContent=`~${clock(finish)} · ${duration(finish)}${finish?" left":""}`;
      const saved=order.reduce((sum,job)=>sum+job.duration,0)-finish;
      const overlap=document.getElementById("meal-overlap");
      overlap.hidden=rows.filter(row=>row.queue.some(job=>job.duration)).length<2;
      if(!overlap.hidden) overlap.textContent=saved>0?`Cooking in parallel saves about ${duration(saved)}.`:
        "No overlap found in the remaining steps.";
      const forecast=document.getElementById("meal-forecast");
      const summary=rows.map(({dish,start,end,queue})=>{
        const progress=queue[0]?.due?"Check now":queue[0]?.running?"Underway":
          queue.length?`${dish.index?"Resume":"Start"} ${when(start)}`:"Checklist only";
        return `<div class="meal-plan-row"><strong>${title(dish)}</strong><span>${progress}</span>
          ${queue.length?`<span>Ready ~${clock(end)}</span>`:""}</div>`;
      }).join("");
      if(forecast.innerHTML!==summary) forecast.innerHTML=summary;
      const renderStep=job=>{
        const {dish,index,start,duration:seconds}=job;
        const step=dish.steps[index-1];
        const time=step.timing==="advance-wait"?"advance wait":
          !Forms.stepDurationSeconds(step)?"~"+duration(seconds):duration(seconds);
        const parallel=job.parallel.map(n=>`<span>Meanwhile · Step ${n} · ${text(CookSession.action(dish,n))}</span>`).join("");
        return `<li><strong>${clock(start)} · ${title(dish)} · ${job.resuming?"Resume step":"Step"} ${index} · ${time}${job.wait?" wait":""}</strong>
          <span>${text(CookSession.action(dish,index))}</span>${parallel}</li>`;
      };
      const upcoming=document.getElementById("meal-upcoming");
      const preview=order.slice(0,3).map(renderStep).join("");
      if(upcoming.innerHTML!==preview) upcoming.innerHTML=preview;
      const later=document.getElementById("meal-later");
      later.hidden=order.length<=3;
      if(later.open) {
        const list=document.getElementById("meal-order");
        const html=order.slice(3).map(renderStep).join("");
        if(list.innerHTML!==html) list.innerHTML=html;
      }
    }
    const cue=document.getElementById("meal-cue");
    if(!cue) return;
    if(!focus) { cue.hidden=true; return; }
    const current=job=>job.dish===active&&job.index===active.index;
    const jump=!current(focus)&&!focus.start&&(!focus.running||!focus.wait)&&
      (focus.dish!==active||focus.due);
    const queued=order.find(job=>!current(job)&&!job.running&&!job.due);
    const check=plan.check;
    const nextCheck=check&&(!queued||check.end<=queued.start);
    const job=jump||focus.due?focus:nextCheck?check:queued;
    let label="Last step";
    if(job) {
      const prefix=job.due?"Check":jump?"Do now":nextCheck?"Next check":"Up next";
      const wait=job.wait&&!job.running&&!job.due?` · ${duration(job.duration)} wait`:"";
      const delay=nextCheck&&!jump&&!job.due?check.end:job.start;
      const time=delay&&(!current(focus)||focus.running)?` in ${duration(delay)}`:"";
      label=`${prefix}${time} · ${name(job)} · Step ${job.index}${wait}${jump?" →":""}`;
    }
    if(cue.textContent!==label) cue.textContent=label;
    cue.hidden=false;
    cue.disabled=!jump;
    cue.onclick=jump?()=>open(focus.dish,focus.index):null;
    const eta=document.getElementById("meal-eta");
    const estimate=`Meal ~${clock(finish)} · ${Math.ceil(finish/60)} min left`;
    if(eta.textContent!==estimate) eta.textContent=estimate;
    const preview=document.getElementById("meal-next-task");
    const action=job&&!job.due&&!nextCheck?Forms.displayText(CookSession.action(job.dish,job.index)):"";
    if(preview.textContent!==action) preview.textContent=action;
    preview.hidden=!action;
  }
  function prepSection(meal,dish) {
    const system=RecipeUnits.recipeSystem(dish.recipe);
    const scale=CookSession.scale(dish);
    const groups=Forms.sectionGroups(dish.recipe.ingredients);
    const rows=groups.map(({title:section,items})=>{
      const heading=section?`<h4>${text(section)}</h4>`:"";
      return heading+`<ul role="list">${items.map(({item,index})=>{
        if(!item?.name) return "";
        const prep=CookSession.ingredientPrepNote(item);
        const quantity=RecipeUnits.formatRecipeQuantity(item.quantity,system,scale,item);
        const warn=item.quantity&&scale!==1&&!RecipeUnits.canScaleQuantity(item.quantity,scale);
        return `<li><label class="meal-source">
          <input type="checkbox" data-dish="${dish.key}" data-item="${index}" ${dish.prepared.has(index)?"checked":""}>
          <span>${text(item.name)}
            ${prep?`<small>${Forms.highlightRecipeText(prep,system)}</small>`:""}
            ${warn?'<small class="meal-warning">Check the amount for this portion size</small>':""}
          </span>
          <strong>${text(quantity||"As needed")}</strong>
        </label></li>`;
      }).join("")}</ul>`;
    }).join("");
    return `<section class="meal-prep-dish" aria-label="Prep for ${title(dish)}">
      ${dishSettings(dish,meal)}
      ${rows||"<p>No ingredients listed.</p>"}
    </section>`;
  }
  function ingredients(meal) {
    return `<div class="cooking-body prep-step meal-overview"><section class="step-card">
      ${finishPanel(meal)}
      <h2 tabindex="-1" id="cook-step-heading">${meal.dishes.length>1?"Shared ingredients":"Ingredients"}</h2>
      <p>Prepare each dish below. Check items off as you go.</p>
      <div id="meal-items">${meal.dishes.map(dish=>prepSection(meal,dish)).join("")}</div>
    </section></div>
    <footer class="cooking-footer">
      <button class="button button-ghost" id="cook-back">← Back</button>
      <button class="button button-primary" id="cook-next">Open dish →</button>
    </footer>`;
  }
  function bind(meal,active,{select,overview,add,remove,resize,checkpoint}) {
    document.getElementById("meal-add").onclick=()=>picker(meal,add);
    document.getElementById("meal-ingredients").onclick=()=>meal.overview?select(active):overview();
    for(const dish of meal.dishes) {
      const tab=document.getElementById("dish-tab-"+dish.key);
      if(tab) {
        tab.onclick=()=>select(dish);
        if(dish===active) tab.scrollIntoView?.({block:"nearest",inline:"nearest"});
      }
      if(!meal.overview) continue;
      const button=document.getElementById("dish-remove-"+dish.key);
      if(button) button.onclick=()=>remove(dish);
      const match=document.getElementById("dish-match-"+dish.key);
      if(match) match.onclick=()=>resize(dish,meal.dishes[0].servings,null,false);
      const form=document.getElementById("dish-form-"+dish.key);
      if(form) {
        const input=document.getElementById("dish-servings-"+dish.key);
        const pieces=document.getElementById("dish-pieces-"+dish.key);
        const changed=()=>{
          form.querySelector("button").hidden=input.valueAsNumber===dish.servings&&
            (!pieces||pieces.valueAsNumber===CookSession.count(dish));
        };
        input.oninput=()=>{
          if(pieces&&input.validity.valid) pieces.value=CookSession.pieces(dish,input.valueAsNumber);
          changed();
        };
        if(pieces) pieces.oninput=changed;
        form.onsubmit=event=>{
          event.preventDefault();
          const count=RecipeUnits.servingCount(input.value);
          const amount=pieces&&RecipeUnits.servingCount(pieces.value);
          const override=amount===CookSession.pieces(dish,count)?null:amount;
          if(count&&(count!==dish.servings||override!==dish.pieces)) resize(dish,count,override,document.getElementById("meal-linked")?.checked!==false);
        };
      }
    }
    if(!meal.overview) return;
    document.getElementById("meal-items").addEventListener("change",event=>{
      const input=event.target;
      if(input.dataset.item===undefined) return;
      const dish=meal.dishes.find(item=>item.key===Number(input.dataset.dish));
      const index=Number(input.dataset.item);
      if(input.checked) dish.prepared.add(index);
      else dish.prepared.delete(index);
      checkpoint();
    });
  }
  return {navigation,ingredients,bind,updatePlan};
})();
