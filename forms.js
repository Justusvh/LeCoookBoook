const Forms = (() => {
  const meatTypes = ["Poultry", "Beef", "Pork", "Fish", "Vegetarian", "Vegan"];
  const stepStages = new Map([["prep","Prep"],["cook","Cook"],["finish","Finish"]]);
  const maxStepMinutes = Math.floor(Number.MAX_SAFE_INTEGER/60);
  const defaultStep = {action:"Cook",ingredient_ids:[],duration_seconds:600};
function recipeId(value="") {
  const slug=String(value).trim().toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
  return slug || "recipe";
}
  function ingredientId(name) { return name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,""); }
  function ingredientName(ingredients, id) {
    return ingredients?.find(item => (item.id ?? ingredientId(item.name)) === id)?.name
      ?? Inventory.ingredients.find(item => item.id === id)?.name
      ?? id;
  }
  function escapeHtml(value="") { return String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c])); }
  function stepIngredients(step,ingredients) {
    const items=Array.isArray(ingredients)?ingredients:[];
    const ids=Array.isArray(step.ingredient_ids)?new Set(step.ingredient_ids):[];
    return [...ids].map(id=>{
      const ingredient=items.find(item=>(item.id??ingredientId(item.name))===id);
      return {name:ingredient?.name??ingredientName([],id),ingredient};
    });
  }
  function stepStageLabel(stage) { return stepStages.get(stage); }
  function hasExactStepDuration(step) {
    return Number.isSafeInteger(step?.duration_seconds)&&step.duration_seconds>=0;
  }
  function stepDurationSeconds(step) {
    if(hasExactStepDuration(step)) return step.duration_seconds;
    const minutes=Number(step?.duration);
    const seconds=Math.round(minutes*60);
    return minutes>=0&&Number.isSafeInteger(seconds)?seconds:0;
  }
  function stepInstruction(step,ingredients,{expandShortActions=false}={}) {
    const action=String(step.action||"Cook");
    const shortAction=/^\p{L}+(?:-\p{L}+)*$/u.test(action)&&ingredients.length>0;
    return shortAction&&(expandShortActions||!stepStageLabel(step.stage))
      ? `${action} ${ingredients.map(item=>item.name).join(", ")}` : action;
  }
  function ingredientTerms(value) {
    const entries=Array.isArray(value)?value:[value];
    const terms=new Map();
    for(const entry of entries) {
      if(typeof entry!=="string") continue;
      for(const part of entry.split(/[,\r\n]+/)) {
        const term=part.trim().replace(/\s+/g," ");
        const key=term.toLowerCase();
        if(term&&!terms.has(key)) terms.set(key,term);
      }
    }
    return [...terms.values()];
  }
  function permanentIngredients(settings=Inventory.getSettings()) {
    const terms=settings?.permanentIngredients;
    return Array.isArray(terms)?ingredientTerms(terms):["Salt","Pepper"];
  }
  function ingredientNameVariants(name) {
    const label=name.trim().replace(/\s+/g," ");
    if(!/[\p{L}\p{N}]/u.test(label)) return [];
    if(/(?:tomato|potato|ch|sh|x)es$/i.test(label)) return [label,label.slice(0,-2)];
    if(/[^aeiou]ies$/i.test(label)) return [label,label.slice(0,-3)+"y"];
    if(/[^aeiou]y$/i.test(label)) return [label,label.slice(0,-1)+"ies"];
    if(/(?:tomato|potato|ch|sh|x)$/i.test(label)) return [label,label+"es"];
    if(/[a-z]s$/i.test(label)&&!/(?:ss|us|is)$/i.test(label)) return [label,label.slice(0,-1)];
    if(/[a-z]$/i.test(label)&&!/s$/i.test(label)) return [label,label+"s"];
    return [label];
  }
  function ingredientPhrases(ingredients) {
    const names=new Set();
    for(const ingredient of ingredients) {
      if(typeof ingredient?.name!=="string") continue;
      const {name}=ingredient;
      const canonical=Inventory.ingredientInfo(name).name;
      const tags=ingredientTerms(ingredient.tags??ingredient.ingredient?.tags);
      for(const term of [name,canonical,...tags]) {
        for(const variant of ingredientNameVariants(term)) names.add(variant);
      }
    }
    return [...names].sort((a,b)=>b.length-a.length).map(name=>name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&").replace(/ /g,"\\s+"));
  }
  function ingredientMentionParts(instruction,ingredients) {
    const phrases=ingredientPhrases(ingredients);
    if(!phrases.length) return [instruction];
    // Match whole phrases in the original text so escaping cannot change the visible words.
    const word="[\\p{L}\\p{M}\\p{N}_]";
    return instruction.split(new RegExp(`(?<!${word})(${phrases.join("|")})(?!${word})`,"giu"));
  }
  function highlightIngredients(instruction,ingredients,permanent=permanentIngredients()) {
    const permanentMentions=ingredientTerms(permanent).map(name=>({name}));
    return ingredientMentionParts(instruction,[...ingredients,...permanentMentions]).map((text,index)=>{
      const escaped=escapeHtml(text);
      return index%2?`<span class="cook-ingredient-mention">${escaped}</span>`:escaped;
    }).join("");
  }
  function mentionedIngredients(instruction,ingredients,linked) {
    const mentions=ingredientMentionParts(instruction,ingredients).filter((text,index)=>index%2);
    const used=new Set(linked);
    if(!mentions.length) return used;
    const patterns=ingredients.flatMap(ingredient=>{
      const phrases=ingredientPhrases([ingredient]);
      return phrases.length?[{ingredient,pattern:new RegExp(`^(?:${phrases.join("|")})$`,"iu")}]:[];
    });
    for(const mention of mentions) {
      const matches=patterns.filter(({pattern})=>pattern.test(mention)).map(({ingredient})=>ingredient);
      const linkedMatches=matches.filter(ingredient=>linked.has(ingredient));
      // When names are ambiguous, honor the step's saved ingredient links.
      for(const ingredient of linkedMatches.length?linkedMatches:matches) used.add(ingredient);
    }
    return used;
  }
  function sectionName(value) { return typeof value==="string"?value.trim().replace(/\s+/g," "):""; }
  function sectionGroups(items) {
    const groups=[];
    if(!Array.isArray(items)) return groups;
    items.forEach((item,index)=>{
      const title=sectionName(item?.section);
      if(!groups.length||groups.at(-1).title!==title) groups.push({title,items:[]});
      groups.at(-1).items.push({item,index});
    });
    return groups;
  }
  function sectionOptions(items) {
    return [...new Set(items.map(item=>sectionName(item.section)).filter(Boolean))].map(title=>`<option value="${escapeHtml(title)}"></option>`).join("");
  }

  function ingredientSelector(categories) {
    return `<div class="selector-modal" id="ingredient-modal" role="dialog" aria-modal="true" aria-label="Choose ingredients">
      <div class="selector-panel">
        <div class="selector-head"><h2>Choose ingredients</h2><button class="icon-button" data-close-selector aria-label="Close">×</button></div>
        <div class="category-tabs">${categories.map(({id,label},i)=>`<button class="category-tab ${i===0?"active":""}" data-category="${escapeHtml(id)}">${escapeHtml(label)}</button>`).join("")}</div>
        <div class="ingredient-options"></div>
      </div>
    </div>`;
  }

  function openSelector(selectedIds=[],multiple=true,onChange=()=>{}) {
    const catalog=new Map(Inventory.ingredients.map(item=>[item.id,item]));
    const choices=[...catalog.values()].sort((a,b)=>a.name.localeCompare(b.name));
    const categories=Inventory.categories.filter(category=>choices.some(item=>item.category===category.id));
    document.getElementById("modal-root").innerHTML=ingredientSelector(categories);
    const modal=document.getElementById("ingredient-modal");
    const options=modal.querySelector(".ingredient-options");
    let chosen=new Set(selectedIds);
    function render(category=categories[0]?.id) {
      options.innerHTML=choices.filter(i=>i.category===category).map(i=>`
        <button type="button" class="ingredient-option ${chosen.has(i.id)?"selected":""}" data-id="${escapeHtml(i.id)}" data-name="${escapeHtml(i.name)}">${escapeHtml(i.name)}</button>`).join("");
    }
    render();
    modal.querySelectorAll(".category-tab").forEach(tab=>tab.addEventListener("click",()=> {
      modal.querySelectorAll(".category-tab").forEach(t=>t.classList.remove("active"));
      tab.classList.add("active"); render(tab.dataset.category);
    }));
    options.addEventListener("click",e=>{
      const button=e.target.closest(".ingredient-option"); if(!button)return;
      if(multiple) { chosen.has(button.dataset.id)?chosen.delete(button.dataset.id):chosen.add(button.dataset.id); button.classList.toggle("selected"); }
      else { chosen=new Set([button.dataset.id]); close(); }
      onChange([...chosen],button.dataset.name);
    });
    function close(){ modal.remove(); }
    modal.querySelector("[data-close-selector]").addEventListener("click",close);
    modal.addEventListener("click",e=>{if(e.target===modal)close();});
  }
  function ingredientLabel(ingredient) {
    const section=sectionName(ingredient.section);
    return `${ingredient.name}${section?` — ${section}`:""}${ingredient.quantity?` (${ingredient.quantity})`:""}`;
  }
  function stepIngredientSummary(ingredients,ids) {
    return ids.map(id=>ingredientName(ingredients,id)).join(", ")||"Choose ingredients";
  }
  function openStepSelector(ingredients,selectedIds,onChange) {
    const choices=ingredients.filter(item=>item.name).map(item=>({...item,id:item.id??ingredientId(item.name)}));
    const chosen=new Set(selectedIds);
    for(const id of chosen) {
      if(!choices.some(item=>item.id===id)) choices.push({id,name:ingredientName([],id),missing:true});
    }
    document.getElementById("modal-root").innerHTML=`<div class="selector-modal" id="ingredient-modal" role="dialog" aria-modal="true" aria-label="Choose step ingredients">
      <div class="selector-panel"><div class="selector-head"><h2>Choose step ingredients</h2><button type="button" class="icon-button" data-close-selector aria-label="Close">×</button></div>
        <p class="section-help">Choose ingredients from this recipe. Section names and amounts distinguish ingredients used in different parts.</p>
        <div class="ingredient-options">${choices.map(item=>`<button type="button" class="ingredient-option ${chosen.has(item.id)?"selected":""}" data-id="${escapeHtml(item.id)}" aria-pressed="${chosen.has(item.id)}">${escapeHtml(ingredientLabel(item))}${item.missing?" — not in recipe":""}</button>`).join("")||"<p>Add ingredients to the recipe first.</p>"}</div>
      </div></div>`;
    const modal=document.getElementById("ingredient-modal");
    modal.querySelector(".ingredient-options").addEventListener("click",event=>{
      const button=event.target.closest(".ingredient-option");
      if(!button) return;
      const id=button.dataset.id;
      if(chosen.has(id)) chosen.delete(id); else chosen.add(id);
      button.classList.toggle("selected",chosen.has(id));
      button.setAttribute("aria-pressed",String(chosen.has(id)));
      onChange([...chosen]);
    });
    function close() { modal.remove(); }
    modal.querySelector("[data-close-selector]").addEventListener("click",close);
    modal.addEventListener("click",event=>{if(event.target===modal) close();});
  }

  function renderEditorActions() {
    return `<div class="editor-actions" id="recipe-editor-actions">
      <button type="button" class="button button-ghost" data-back>Cancel</button>
      <button type="submit" form="recipe-form" class="button button-primary" data-save-recipe>Save Recipe</button>
    </div>`;
  }
  function bindSaveFeedback(button, status) {
    const idleMarkup=button.innerHTML;
    const idleBusy=button.getAttribute("aria-busy");
    return {
      start() {
        button.innerHTML='<span class="save-spinner" aria-hidden="true"></span><span>Saving changes…</span>';
        button.setAttribute("aria-busy","true");
        status.dataset.state="saving";
        status.setAttribute("role","status");
        status.setAttribute("aria-live","polite");
        status.textContent="Saving changes…";
        status.hidden=false;
      },
      finish() {
        button.innerHTML=idleMarkup;
        if(idleBusy===null) button.removeAttribute("aria-busy");
        else button.setAttribute("aria-busy",idleBusy);
        if(status.dataset.state==="saving") {
          status.hidden=true;
          status.textContent="";
          delete status.dataset.state;
        }
      },
      fail(error) {
        status.dataset.state="error";
        status.setAttribute("role","alert");
        status.setAttribute("aria-live","assertive");
        status.textContent=typeof error?.message==="string"&&error.message.trim()
          ? error.message : "Could not save the recipe. Your changes are still here. Try again.";
        status.hidden=false;
        status.scrollIntoView?.({block:"nearest"});
      }
    };
  }
  function renderEditor(recipe=null, originNames=[], {canMarkHuman=false} = {}) {
    const r=recipe||{title:"",origin:"",cook_time:30,rating:3,meat_type:"Vegetarian",pot_count:1,ingredients:[{name:"",quantity:""}],steps:[defaultStep],image_paths:[],imageEmoji:""};
    const origin=Inventory.originName(r.origin,originNames);
    const category=CookbookSettings.categoryName(r.category);
    return `<p class="recipe-save-status" id="recipe-save-status" role="status" aria-live="polite" aria-atomic="true" hidden></p>
      <form class="card editor-card" id="recipe-form">
        <div class="field"><label for="title">Recipe name</label><input id="title" class="input" value="${escapeHtml(r.title)}" required placeholder="Grandma's soup"></div>
        <div class="form-grid">
          <div class="field"><label for="origin">Cuisine</label><input id="origin" class="input" value="${escapeHtml(origin)}" list="origin-list" required><datalist id="origin-list">${originNames.map(name=>`<option value="${escapeHtml(name)}"></option>`).join("")}</datalist></div>
          <div class="field"><label for="category">Category</label><select id="category" class="input">${CookbookSettings.categories([r]).map(name=>`<option value="${escapeHtml(name)}" ${name===category?"selected":""}>${escapeHtml(name)}</option>`).join("")}</select></div>
          <div class="field"><label for="meat-type">Meat type</label><select id="meat-type" class="input">${meatTypes.map(v=>`<option ${v===r.meat_type?"selected":""}>${v}</option>`).join("")}</select></div>
          <div class="field"><label for="cook-time">Cook time (minutes)</label><input id="cook-time" type="number" min="1" class="input" value="${r.cook_time}" required></div>
          <div class="field"><label for="servings">Servings (optional)</label><input id="servings" type="number" min="1" max="${Number.MAX_SAFE_INTEGER}" step="1" class="input" value="${escapeHtml(r.servings??"")}" placeholder="e.g. 4"></div>
          <div class="field"><label for="pot-count">Pot / pan count</label><input id="pot-count" type="number" min="0" step="1" class="input" value="${escapeHtml(r.pot_count)}" required></div>
          <div class="field"><label for="choose-emoji">Card emoji</label><input id="emoji" type="hidden" value="${escapeHtml(r.imageEmoji||"")}"><button type="button" class="button button-ghost emoji-picker-trigger" id="choose-emoji" aria-haspopup="dialog" aria-label="${escapeHtml(r.imageEmoji?`Choose emoji. Current: ${r.imageEmoji}`:"Choose emoji. Using default.")}"><span data-emoji-preview aria-hidden="true">${escapeHtml(r.imageEmoji||"🍽️")}</span><span>Choose emoji</span></button></div>
        </div>
        <div class="recipe-marker-controls">
          <label class="recipe-marker-toggle"><input id="spicy" type="checkbox" ${r.spicy===true?"checked":""}><span>Spicy</span></label>
          ${canMarkHuman?`<label class="recipe-marker-toggle"><input id="human" type="checkbox" ${r.human===true?"checked":""}><span>Written or tested by a human</span></label>`:""}
        </div>
        <div class="advance-prep-settings">
          <label class="advance-prep-toggle" for="advance-prep"><input id="advance-prep" type="checkbox" ${r.advance_prep===true?"checked":""}><span>Requires advance prep</span></label>
          <p class="section-help" id="advance-prep-help">Turn this on when a step needs to happen several hours or a day before cooking.</p>
          <div class="field advance-prep-note-field"><label for="advance-prep-note">Advance prep timing (optional)</label><input id="advance-prep-note" class="input" value="${escapeHtml(typeof r.advance_prep_note==="string"?r.advance_prep_note:"")}" placeholder="e.g. Marinate overnight" aria-describedby="advance-prep-help" ${r.advance_prep===true?"":"disabled"}></div>
        </div>
        <datalist id="recipe-section-titles">${sectionOptions([...r.ingredients,...r.steps])}</datalist>
        <details class="section-builder ingredient-builder" id="ingredient-editor" open>
          <summary class="ingredient-builder-summary"><h2>Ingredients</h2></summary>
          <p class="section-help">Use section names such as Sauce or Toppings to group ingredients. Drag the handle or use the arrows to change the order.</p>
          <div id="ingredient-manager">${r.ingredients.map(i=>ingredientManagerRow(i)).join("")}</div>
          <button type="button" class="button button-ghost" data-add-ingredient>＋ Add ingredient</button>
        </details>
        <div class="section-builder"><h2>Cooking steps</h2><p class="section-help">Give adjacent steps the same section title, such as Day before or Cooking. Steps stay in the order shown.</p><div id="step-builder">${r.steps.map(s=>stepRow(s,r.ingredients)).join("")}</div><button type="button" class="button button-ghost" data-add-step>＋ Add step</button></div>
        <div class="section-builder"><h2>Photos</h2>${RecipePhotos.render("image-input")}</div>
      </form>`;
  }
  function ingredientManagerRow(i={name:"",quantity:""}) {
    return `<div class="ingredient-manager" data-id="${escapeHtml(i.id||"")}">
      <label class="field"><span>Ingredient</span><input class="input ingredient-name" value="${escapeHtml(i.name)}" required></label>
      <label class="field"><span>Quantity</span><input class="input ingredient-quantity" value="${escapeHtml(i.quantity)}" placeholder="500 g"></label>
      <label class="field section-field"><span>Section (optional)</span><input class="input ingredient-section" value="${escapeHtml(sectionName(i.section))}" list="recipe-section-titles" placeholder="e.g. Sauce"></label>
      <label class="field prep-field"><span>Prep note (optional)</span><textarea class="input ingredient-prep" rows="2" placeholder="e.g. finely chopped">${escapeHtml(i.prep??"")}</textarea></label>
      <label class="field tags-field"><span>Tags (optional, comma-separated)</span><input class="input ingredient-tags" value="${escapeHtml(ingredientTerms(i.tags).join(", "))}" placeholder="e.g. beef, steak"></label>
      <div class="ingredient-row-actions">
        <span class="ingredient-drag-handle" data-ingredient-drag draggable="true" aria-hidden="true">⋮⋮</span>
        <button type="button" class="ingredient-move-button" data-move-ingredient="up" aria-label="Move ingredient up" title="Move up">↑</button>
        <button type="button" class="ingredient-move-button" data-move-ingredient="down" aria-label="Move ingredient down" title="Move down">↓</button>
        <button type="button" class="remove-button" data-remove-row aria-label="Remove ingredient">×</button>
      </div>
    </div>`;
  }
  function bindIngredientReordering(manager,onMove) {
    function syncButtons() {
      manager.querySelectorAll(".ingredient-manager").forEach(row=>{
        row.querySelector('[data-move-ingredient="up"]').disabled=!row.previousElementSibling;
        row.querySelector('[data-move-ingredient="down"]').disabled=!row.nextElementSibling;
      });
    }
    function move(row,target,after) {
      if(!target||target===row||(after?target.nextElementSibling:target.previousElementSibling)===row) return;
      if(after) target.after(row);
      else target.before(row);
      syncButtons();
      onMove();
    }
    manager.addEventListener("click",event=>{
      const button=event.target.closest("[data-move-ingredient]");
      if(!button||button.disabled) return;
      const row=button.closest(".ingredient-manager");
      const down=button.dataset.moveIngredient==="down";
      move(row,down?row.nextElementSibling:row.previousElementSibling,down);
      const focus=button.disabled?row.querySelector(down?'[data-move-ingredient="up"]':'[data-move-ingredient="down"]'):button;
      focus.focus();
    });
    let dragged=null,dropTarget=null,dropAfter=false;
    function showDropTarget(row,after=false) {
      if(row===dropTarget&&after===dropAfter) return;
      dropTarget?.classList.remove("is-drop-before","is-drop-after");
      dropTarget=row;
      dropAfter=after;
      row?.classList.add(after?"is-drop-after":"is-drop-before");
    }
    function endDrag() {
      dragged?.classList.remove("is-dragging");
      dragged=null;
      showDropTarget(null);
    }
    manager.addEventListener("dragstart",event=>{
      const handle=event.target.closest("[data-ingredient-drag]");
      if(!handle) return;
      dragged=handle.closest(".ingredient-manager");
      event.dataTransfer.effectAllowed="move";
      event.dataTransfer.setData("text/plain","ingredient");
      dragged.classList.add("is-dragging");
    });
    manager.addEventListener("dragover",event=>{
      if(!dragged) return;
      const row=event.target.closest(".ingredient-manager");
      if(!row||row===dragged) { showDropTarget(null); return; }
      event.preventDefault();
      event.dataTransfer.dropEffect="move";
      const bounds=row.getBoundingClientRect();
      showDropTarget(row,event.clientY>bounds.top+bounds.height/2);
    });
    manager.addEventListener("dragleave",event=>{
      if(!manager.contains(event.relatedTarget)) showDropTarget(null);
    });
    manager.addEventListener("drop",event=>{
      if(!dragged||!dropTarget) return;
      event.preventDefault();
      move(dragged,dropTarget,dropAfter);
      endDrag();
    });
    manager.addEventListener("dragend",endDrag);
    syncButtons();
    return syncButtons;
  }
  function stepRow(s=defaultStep, ingredients=[]) {
    const ids=s.ingredient_ids||[];
    const selected=stepIngredientSummary(ingredients,ids);
    const seconds=stepDurationSeconds(s);
    return `<div class="step-row" data-stage="${escapeHtml(s.stage||"")}">
      <label class="field step-instructions"><span>Instructions</span><textarea class="step-action" rows="5" required>${escapeHtml(s.action||"")}</textarea></label>
      <div class="field"><span>Ingredients</span><button type="button" class="button button-ghost step-ingredients" data-ids="${escapeHtml(ids.join(","))}" title="Choose ingredients">${escapeHtml(selected)}</button></div>
      <div class="step-timing">
        <label class="field"><span>Timer minutes</span><input class="input step-duration-minutes" type="number" min="0" max="${maxStepMinutes}" step="1" value="${Math.floor(seconds/60)}"></label>
        <label class="field"><span>Timer seconds</span><input class="input step-duration-seconds" type="number" min="0" max="59" step="1" value="${seconds%60}"></label>
      </div>
      <label class="field section-field"><span>Section (optional)</span><input class="input step-section" value="${escapeHtml(sectionName(s.section))}" list="recipe-section-titles" placeholder="e.g. Day before"></label>
      <button type="button" class="remove-button" data-remove-row aria-label="Remove step">×</button>
    </div>`;
  }
  function readStepTimer(row) {
    const minutes=Number(row.querySelector(".step-duration-minutes").value);
    const secondsInput=row.querySelector(".step-duration-seconds");
    const duration=minutes*60+Number(secondsInput.value);
    secondsInput.setCustomValidity(duration>Number.MAX_SAFE_INTEGER?"Enter a shorter timer.":"");
    return duration;
  }
  function bindEditor(recipe, {canMarkHuman=false, savedRecipe=recipe, onCancel, onSave, onDraftStateChange} = {}) {
    const form=document.getElementById("recipe-form");
    const editor=form.closest(".recipe-editor-page");
    const saveButton=editor.querySelector("[data-save-recipe]");
    const cancelButton=editor.querySelector("[data-back]");
    const feedback=bindSaveFeedback(saveButton,editor.querySelector("#recipe-save-status"));
    const ingredientEditor=form.querySelector("#ingredient-editor");
    const ingredientManager=form.querySelector("#ingredient-manager");
    const stepBuilder=form.querySelector("#step-builder");
    const addIngredient=form.querySelector("[data-add-ingredient]");
    const addStep=form.querySelector("[data-add-step]");
    ingredientManager.addEventListener("invalid",()=>{ingredientEditor.open=true;},true);
    const emojiInput=form.querySelector("#emoji");
    const emojiTrigger=form.querySelector("#choose-emoji");
    emojiTrigger.addEventListener("click",()=>{
      if(!form.isConnected) return;
      EmojiPicker.open({
        trigger:emojiTrigger,value:emojiInput.value,onSelect:value=>{
          if(!form.isConnected) return;
          emojiInput.value=value;
          emojiTrigger.querySelector("[data-emoji-preview]").textContent=value||"🍽️";
        emojiTrigger.setAttribute("aria-label",value?`Choose emoji. Current: ${value}`:"Choose emoji. Using default.");
          emojiInput.dispatchEvent(new Event("input",{bubbles:true}));
        }
      });
    });
    const ingredientSources=new WeakMap([...ingredientManager.querySelectorAll(".ingredient-manager")].map((row,index)=>[row,recipe?.ingredients?.[index]||{}]));
    const originalIngredientIds=new Map();
    for(const ingredient of recipe?.ingredients||[]) {
      const originalId=ingredient.id??ingredientId(ingredient.name);
      originalIngredientIds.set(originalId,(originalIngredientIds.get(originalId)||0)+1);
    }
    const stepSources=new WeakMap([...stepBuilder.querySelectorAll(".step-row")].map((row,index)=>[row,recipe?.steps?.[index]]));
    let savedSeconds=recipe?.schema_version===4;
    const sectionEdits=new WeakSet();
    const sectionTitles=form.querySelector("#recipe-section-titles");
    const advancePrep=form.querySelector("#advance-prep");
    const advancePrepNote=form.querySelector("#advance-prep-note");
    const spicy=form.querySelector("#spicy");
    const human=canMarkHuman?form.querySelector("#human"):null;
    let savedSpicy=savedRecipe?.spicy===true;
    let savedHuman=savedRecipe?.human===true;
    function updateSectionTitles() {
      const items=[
        ...[...ingredientManager.querySelectorAll(".ingredient-manager")].map(row=>({section:row.querySelector(".ingredient-section").value})),
        ...[...stepBuilder.querySelectorAll(".step-row")].map(row=>({section:row.querySelector(".step-section").value}))
      ];
      sectionTitles.innerHTML=sectionOptions(items);
    }
    function applySection(item,row,selector) {
      const input=row.querySelector(selector);
      const title=sectionName(input.value);
      if(title) item.section=title;
      else if(typeof item.section==="string"||sectionEdits.has(input)) delete item.section;
    }
    advancePrep.addEventListener("change",()=>{advancePrepNote.disabled=!advancePrep.checked;});
    const potInput=form.querySelector("#pot-count");
    function validatePotCount() {
      const value=Number(potInput.value);
      potInput.setCustomValidity(potInput.value!==""&&(!Number.isSafeInteger(value)||value<0)
        ? "Enter a whole number of pots or pans, 0 or greater." : "");
    }
    potInput.addEventListener("input",validatePotCount);
    validatePotCount();
    let editingId=recipe?.id;
    let id=editingId;
    let saving=false;
    const photos=RecipePhotos.bind(form,recipe,()=>{
      saveButton.disabled=saving||photos.isBusy();
      updateDraftState();
    });

    function readIngredients() {
      const rows=[...ingredientManager.querySelectorAll(".ingredient-manager")];
      const values=rows.map(row=>({row,name:row.querySelector(".ingredient-name").value.trim()}));
      const explicitIds=new Set(rows.map(row=>row.dataset.id).filter(Boolean));
      const referenced=new Set([...stepBuilder.querySelectorAll(".step-row")].flatMap(row=>(row.querySelector(".step-ingredients").dataset.ids||"").split(",").filter(Boolean)));
      for(const {row,name} of values) {
        const source=ingredientSources.get(row);
        const previous=source?.name?ingredientId(source.name):"";
        if(!row.dataset.id&&previous&&source.name.trim()!==name&&originalIngredientIds.get(previous)===1&&referenced.has(previous)&&!explicitIds.has(previous)) {
          row.dataset.id=previous;
          explicitIds.add(previous);
        }
      }
      const counts=new Map();
      for(const {row,name} of values) {
        if(row.dataset.id||!name) continue;
        const candidate=ingredientId(name);
        counts.set(candidate,(counts.get(candidate)||0)+1);
      }
      const used=new Set(explicitIds);
      for(const [candidate,count] of counts) if(candidate&&count===1&&!explicitIds.has(candidate)) used.add(candidate);
      for(const {row,name} of values) {
        if(row.dataset.id||!name) continue;
        const candidate=ingredientId(name);
        if(candidate&&counts.get(candidate)===1&&!explicitIds.has(candidate)) continue;
        const base=candidate||"ingredient";
        let unique=base,suffix=2;
        while(used.has(unique)) unique=`${base}-${suffix++}`;
        row.dataset.id=unique;
        used.add(unique);
      }
      return values.map(({row,name})=>{
        const ingredient={...ingredientSources.get(row),name,quantity:row.querySelector(".ingredient-quantity").value.trim()};
        const prep=row.querySelector(".ingredient-prep").value.trim();
        if(prep) ingredient.prep=prep;
        else delete ingredient.prep;
        const tags=ingredientTerms(row.querySelector(".ingredient-tags").value);
        if(tags.length) ingredient.tags=tags;
        else delete ingredient.tags;
        applySection(ingredient,row,".ingredient-section");
        if(row.dataset.id) ingredient.id=row.dataset.id;
        return ingredient;
      });
    }
    function readDraft() {
      const field=key=>form.querySelector(`#${key}`).value;
      const ingredients=readIngredients();
      const stepDrafts=[...stepBuilder.querySelectorAll(".step-row")].map(row=>{
        const button=row.querySelector(".step-ingredients");
        const ids=(button.dataset.ids||"").split(",").filter(Boolean);
        button.textContent=stepIngredientSummary(ingredients,ids);
        const source=stepSources.get(row);
        const duration=readStepTimer(row);
        const step={...source,action:row.querySelector(".step-action").value.trim(),ingredient_ids:ids};
        if(row.dataset.stage) step.stage=row.dataset.stage;
        applySection(step,row,".step-section");
        return {step,duration,changed:!source||duration!==stepDurationSeconds(source)};
      });
      const usesSeconds=savedSeconds||stepDrafts.some(({step,changed})=>changed||hasExactStepDuration(step));
      const steps=stepDrafts.map(({step,duration})=>{
        if(usesSeconds) {
          step.duration_seconds=duration;
          delete step.duration;
        }
        return step;
      });
      const draft=CookbookSettings.normalizeRecipe({
        ...recipe,
        title:field("title").trim(),
        category:field("category"),
        origin:field("origin").trim(),
        cook_time:Number(field("cook-time")),
        ...(field("servings") ? {servings:Number(field("servings"))} : {}),
        rating:recipe&&Object.hasOwn(recipe,"rating")?recipe.rating:3,
        meat_type:field("meat-type"),
        pot_count:field("pot-count")===""?null:Number(field("pot-count")),
        imageEmoji:field("emoji").trim(),
        advance_prep:advancePrep.checked,
        spicy:spicy.checked,
        ingredients,
        steps
      });
      if(usesSeconds&&draft.schema_version<4) draft.schema_version=4;
      if(!field("servings")) delete draft.servings;
      if(advancePrep.checked&&advancePrepNote.value.trim()) draft.advance_prep_note=advancePrepNote.value.trim();
      else delete draft.advance_prep_note;
      if(human) draft.human=human.checked;
      else delete draft.human;
      return draft;
    }

    let savedDraft=JSON.stringify(readDraft());
    let savedPhotos=photos.snapshot();
    let wasDirty=false;
    function matchesDraft(draftKey,photoPaths) {
      if(photos.isBusy()||photos.hasPendingURL()) return false;
      const currentPhotos=photos.snapshot();
      return currentPhotos.length===photoPaths.length &&
        currentPhotos.every((path,index)=>path===photoPaths[index]) &&
        JSON.stringify(readDraft())===draftKey;
    }
    function hasUnsavedChanges() {
      return !matchesDraft(savedDraft,savedPhotos);
    }
    function updateDraftState() {
      if (!form.isConnected) return;
      const dirty=hasUnsavedChanges();
      if(dirty!==wasDirty) {
        wasDirty=dirty;
        onDraftStateChange?.(dirty);
      }
    }

    cancelButton.addEventListener("click",()=>onCancel?.());
    form.addEventListener("input",event=>{
      const input=event.target;
      if(input.matches(".ingredient-section,.step-section")) {
        sectionEdits.add(input);
        updateSectionTitles();
      }
      if(input.matches(".ingredient-name") && input.value.trim().toUpperCase()==="ING") {
        openSelector([],true,ids=>{
          const names=ids.map(id=>ingredientName([],id));
          input.value=names.join(", ");
          updateDraftState();
        });
      }
      updateDraftState();
    });
    form.addEventListener("change",updateDraftState);
    const syncIngredientOrder=bindIngredientReordering(ingredientManager,()=>{
      updateSectionTitles();
      updateDraftState();
    });
    addIngredient.addEventListener("click",()=>{
      ingredientManager.insertAdjacentHTML("beforeend",ingredientManagerRow());
      syncIngredientOrder();
      updateSectionTitles();
      updateDraftState();
    });
    addStep.addEventListener("click",()=>{
      stepBuilder.insertAdjacentHTML("beforeend",stepRow());
      updateSectionTitles();
      updateDraftState();
    });
    form.addEventListener("click",event=>{
      const remove=event.target.closest("[data-remove-row]");
      if(!remove) return;
      const row=remove.closest(".ingredient-manager,.step-row");
      const ingredient=row.matches(".ingredient-manager");
      if(!confirm(`Remove this ${ingredient?"ingredient":"step"} from the recipe?`)) return;
      const neighbor=row.nextElementSibling||row.previousElementSibling;
      row.remove();
      if(ingredient) syncIngredientOrder();
      updateSectionTitles();
      updateDraftState();
      const focus=neighbor?.querySelector("[data-remove-row]")||(ingredient?addIngredient:addStep);
      focus.focus();
    });
    stepBuilder.addEventListener("click",event=>{
      const button=event.target.closest(".step-ingredients");
      if(!button||!form.isConnected)return;
      const ingredients=readIngredients();
      const rows=[...ingredientManager.querySelectorAll(".ingredient-manager")];
      openStepSelector(ingredients,(button.dataset.ids||"").split(",").filter(Boolean),ids=>{
        if(!form.isConnected||!button.isConnected) return;
        const selected=new Set(ids);
        ingredients.forEach((ingredient,index)=>{
          const ingredientKey=ingredient.id??ingredientId(ingredient.name);
          if(selected.has(ingredientKey)&&rows[index].isConnected) rows[index].dataset.id=ingredientKey;
        });
        button.dataset.ids=ids.join(",");
        button.textContent=stepIngredientSummary(ingredients,ids);
        updateDraftState();
      });
    });
    form.addEventListener("submit",async event=>{
      event.preventDefault();
      if(saving||photos.isBusy()||!onSave)return;
      try {
        validatePotCount();
        const draft=readDraft();
        if(!form.reportValidity()) return;
        saving=true;
        saveButton.disabled=true;
        feedback.start();
        const draftKey=JSON.stringify(draft);
        if(photos.hasPendingURL() && !await photos.addPendingURL()) return;
        if(!form.isConnected)return;
        const photoPaths=photos.snapshot();
        id??=recipeId(draft.title);
        const out={
          ...draft,
          id,
          ingredients:draft.ingredients.filter(ingredient=>ingredient.name),
          steps:draft.steps.filter(step=>step.action),
          image_paths:photoPaths
        };
        if(!out.spicy&&!savedSpicy) delete out.spicy;
        if(!human||out.human===savedHuman) delete out.human;
        const isCurrent=()=>form.isConnected&&matchesDraft(draftKey,photoPaths);
        const saved=await onSave(out,isCurrent,editingId);
        if(saved===true||saved?.id) {
          id=saved.id||id;
          editingId=id;
          savedSpicy=draft.spicy;
          savedHuman=draft.human===true;
          savedSeconds=draft.schema_version===4||out.steps.some(hasExactStepDuration);
          savedDraft=draftKey;
          savedPhotos=photoPaths;
          updateDraftState();
        }
      } catch(error) {
        feedback.fail(error);
      } finally {
        saving=false;
        saveButton.disabled=photos.isBusy();
        feedback.finish();
      }
    });
    return hasUnsavedChanges;
  }
  return {renderEditor,renderEditorActions,bindEditor,bindSaveFeedback,openSelector,escapeHtml,recipeId,ingredientId,ingredientName,ingredientTerms,permanentIngredients,stepIngredients,stepStageLabel,stepDurationSeconds,stepInstruction,highlightIngredients,mentionedIngredients,sectionName,sectionGroups,meatTypes};
})();
