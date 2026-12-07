const Forms = (() => {
  const meatTypes = ["Poultry", "Beef", "Pork", "Fish", "Vegetarian", "Vegan"];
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
  function renderEditor(recipe=null, originNames=[]) {
    const maxPots=CookbookSettings.get().maxPotCount;
    const r=recipe||{title:"",origin:"",cook_time:30,rating:3,meat_type:"Vegetarian",pot_count:Math.min(1,maxPots),ingredients:[{name:"",quantity:""}],steps:[{action:"Cook",ingredient_ids:[],heat:"medium",duration:10,method:""}],image_paths:[],imageEmoji:""};
    const origin=Inventory.originName(r.origin,originNames);
    const category=CookbookSettings.categoryName(r.category);
    const editableMax=Number.isSafeInteger(r.pot_count)?Math.max(maxPots,r.pot_count):maxPots;
    return `<p class="recipe-save-status" id="recipe-save-status" role="status" aria-live="polite" aria-atomic="true" hidden></p>
      <form class="card editor-card" id="recipe-form">
        <div class="field"><label for="title">Recipe name</label><input id="title" class="input" value="${escapeHtml(r.title)}" required placeholder="Grandma's soup"></div>
        <div class="form-grid">
          <div class="field"><label for="origin">Country / origin</label><input id="origin" class="input" value="${escapeHtml(origin)}" list="origin-list" required><datalist id="origin-list">${originNames.map(name=>`<option value="${escapeHtml(name)}"></option>`).join("")}</datalist></div>
          <div class="field"><label for="category">Category</label><select id="category" class="input">${CookbookSettings.categories([r]).map(name=>`<option value="${escapeHtml(name)}" ${name===category?"selected":""}>${escapeHtml(name)}</option>`).join("")}</select></div>
          <div class="field"><label for="meat-type">Meat type</label><select id="meat-type" class="input">${meatTypes.map(v=>`<option ${v===r.meat_type?"selected":""}>${v}</option>`).join("")}</select></div>
          <div class="field"><label for="cook-time">Cook time (minutes)</label><input id="cook-time" type="number" min="1" class="input" value="${r.cook_time}" required></div>
          <div class="field"><label for="servings">Servings (optional)</label><input id="servings" type="number" min="1" max="${Number.MAX_SAFE_INTEGER}" step="1" class="input" value="${escapeHtml(r.servings??"")}" placeholder="e.g. 4"></div>
          <div class="field"><label for="pot-count">Pot / pan count</label><input id="pot-count" type="number" min="0" max="${editableMax}" step="1" class="input" value="${escapeHtml(r.pot_count)}" required></div>
          <div class="field"><label for="choose-emoji">Card emoji</label><input id="emoji" type="hidden" value="${escapeHtml(r.imageEmoji||"")}"><button type="button" class="button button-ghost emoji-picker-trigger" id="choose-emoji" aria-haspopup="dialog" aria-label="${escapeHtml(r.imageEmoji?`Choose emoji. Current: ${r.imageEmoji}`:"Choose emoji. Using default.")}"><span data-emoji-preview aria-hidden="true">${escapeHtml(r.imageEmoji||"🍽️")}</span><span>Choose emoji</span></button></div>
        </div>
        <div class="section-builder"><h2>Ingredients</h2><div id="ingredient-manager">${r.ingredients.map(i=>ingredientManagerRow(i)).join("")}</div><button type="button" class="button button-ghost" data-add-ingredient>＋ Add ingredient</button></div>
        <div class="section-builder"><h2>Cooking steps</h2><div id="step-builder">${r.steps.map(s=>stepRow(s,r.ingredients)).join("")}</div><button type="button" class="button button-ghost" data-add-step>＋ Add step</button></div>
        <div class="section-builder"><h2>Photos</h2>${RecipePhotos.render("image-input")}</div>
      </form>`;
  }
  function ingredientManagerRow(i={name:"",quantity:""}) {
    return `<div class="ingredient-manager" data-id="${escapeHtml(i.id||"")}">
      <label class="field"><span>Ingredient</span><input class="input ingredient-name" value="${escapeHtml(i.name)}" placeholder="Type or ING" required></label>
      <label class="field"><span>Quantity</span><input class="input ingredient-quantity" value="${escapeHtml(i.quantity)}" placeholder="500 g"></label>
      <label class="field prep-field"><span>Prep note (optional)</span><input class="input ingredient-prep" value="${escapeHtml(i.prep??"")}" placeholder="e.g. finely chopped"></label>
      <button type="button" class="remove-button" data-remove-row aria-label="Remove ingredient">×</button>
    </div>`;
  }
  function stepRow(s={action:"Cook",ingredient_ids:[],heat:"medium",duration:10}, ingredients=[]) {
    const ids=s.ingredient_ids||[];
    const selected=ids.map(id=>ingredientName(ingredients,id)).join(", ");
    return `<div class="step-row" data-stage="${escapeHtml(s.stage||"")}"><input class="input step-action" value="${escapeHtml(s.action||"")}" placeholder="Action (ING for ingredients)" required><button type="button" class="button button-ghost step-ingredients" data-ids="${escapeHtml(ids.join(","))}" title="Choose ingredients">${escapeHtml(selected||"Choose ING")}</button><select class="input step-heat"><option value="high" ${s.heat==="high"?"selected":""}>High</option><option value="medium" ${s.heat==="medium"?"selected":""}>Medium</option><option value="low" ${s.heat==="low"?"selected":""}>Low</option><option value="none" ${s.heat==="none"?"selected":""}>No heat</option></select><input class="input step-duration" type="number" min="0" value="${s.duration||0}" placeholder="Min"><button type="button" class="remove-button" data-remove-row aria-label="Remove">×</button></div>`;
  }
  function bindEditor(recipe, {onCancel, onSave, onDraftStateChange} = {}) {
    const form=document.getElementById("recipe-form");
    const editor=form.closest(".recipe-editor-page");
    const saveButton=editor.querySelector("[data-save-recipe]");
    const cancelButton=editor.querySelector("[data-back]");
    const feedback=bindSaveFeedback(saveButton,editor.querySelector("#recipe-save-status"));
    const ingredientManager=form.querySelector("#ingredient-manager");
    const stepBuilder=form.querySelector("#step-builder");
    const emojiInput=form.querySelector("#emoji");
    const emojiTrigger=form.querySelector("#choose-emoji");
    emojiTrigger.addEventListener("click",()=>{
      if(saving||!form.isConnected) return;
      EmojiPicker.open({
        trigger:emojiTrigger,value:emojiInput.value,onSelect:value=>{
          if(saving||!form.isConnected) return;
          emojiInput.value=value;
          emojiTrigger.querySelector("[data-emoji-preview]").textContent=value||"🍽️";
        emojiTrigger.setAttribute("aria-label",value?`Choose emoji. Current: ${value}`:"Choose emoji. Using default.");
          emojiInput.dispatchEvent(new Event("input",{bubbles:true}));
        }
      });
    });
    const ingredientSources=new WeakMap([...ingredientManager.querySelectorAll(".ingredient-manager")].map((row,index)=>[row,recipe?.ingredients?.[index]||{}]));
    const stepSources=new WeakMap([...stepBuilder.querySelectorAll(".step-row")].map((row,index)=>[row,recipe?.steps?.[index]||{}]));
    const potInput=form.querySelector("#pot-count");
    function validatePotCount() {
      const max=CookbookSettings.get().maxPotCount;
      const value=Number(potInput.value);
      const retained=Number.isSafeInteger(recipe?.pot_count)&&value===recipe.pot_count;
      potInput.setCustomValidity(potInput.value!==""&&(!Number.isSafeInteger(value)||value<0||value>max&&!retained)
        ? `Choose a whole number from 0 to ${max} pots or pans${recipe?.pot_count>max?`, or keep the existing count of ${recipe.pot_count}`:""}.` : "");
    }
    potInput.addEventListener("input",validatePotCount);
    validatePotCount();
    let id=recipe?.id;
    let saving=false;
    const photos=RecipePhotos.bind(form,recipe,()=>{
      saveButton.disabled=saving||photos.isBusy();
      updateDraftState();
    });

    function readDraft() {
      const field=key=>form.querySelector(`#${key}`).value;
      const ingredients=[...ingredientManager.querySelectorAll(".ingredient-manager")].map(row=>{
        const ingredient={...ingredientSources.get(row),name:row.querySelector(".ingredient-name").value.trim(),quantity:row.querySelector(".ingredient-quantity").value.trim()};
        const prep=row.querySelector(".ingredient-prep").value.trim();
        if(prep) ingredient.prep=prep;
        else delete ingredient.prep;
        if(row.dataset.id) ingredient.id=row.dataset.id;
        return ingredient;
      });
      const steps=[...stepBuilder.querySelectorAll(".step-row")].map(row=>{
        const ids=(row.querySelector(".step-ingredients").dataset.ids||"").split(",").filter(Boolean);
        const step={...stepSources.get(row),action:row.querySelector(".step-action").value.trim(),ingredient_ids:ids,heat:row.querySelector(".step-heat").value,duration:Number(row.querySelector(".step-duration").value)||0};
        if(row.dataset.stage) step.stage=row.dataset.stage;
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
        ingredients,
        steps
      });
      if(!field("servings")) delete draft.servings;
      return draft;
    }

    let savedDraft=JSON.stringify(readDraft());
    let savedPhotos=photos.snapshot();
    let wasDirty=false;
    function hasUnsavedChanges() {
      const currentPhotos=photos.snapshot();
      const photosChanged=currentPhotos.length!==savedPhotos.length || currentPhotos.some((path,index)=>path!==savedPhotos[index]);
      return photos.isBusy() || photos.hasPendingURL() || photosChanged || JSON.stringify(readDraft())!==savedDraft;
    }
    function updateDraftState() {
      if (!form.isConnected) return;
      const dirty=hasUnsavedChanges();
      if(dirty!==wasDirty) {
        wasDirty=dirty;
        onDraftStateChange?.(dirty);
      }
    }

    cancelButton.addEventListener("click",()=>{ if(!saving) onCancel?.(); });
    form.addEventListener("input",event=>{
      const input=event.target;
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
    form.querySelector("[data-add-ingredient]").addEventListener("click",()=>{
      ingredientManager.insertAdjacentHTML("beforeend",ingredientManagerRow());
      updateDraftState();
    });
    form.querySelector("[data-add-step]").addEventListener("click",()=>{
      stepBuilder.insertAdjacentHTML("beforeend",stepRow());
      updateDraftState();
    });
    form.addEventListener("click",event=>{
      const remove=event.target.closest("[data-remove-row]");
      if(remove) {
        remove.closest(".ingredient-manager,.step-row").remove();
        updateDraftState();
      }
    });
    stepBuilder.addEventListener("click",event=>{
      const button=event.target.closest(".step-ingredients");
      if(!button)return;
      openSelector((button.dataset.ids||"").split(",").filter(Boolean),true,ids=>{
        button.dataset.ids=ids.join(",");
        button.textContent=ids.map(id=>ingredientName(recipe?.ingredients,id)).join(", ")||"Choose ING";
        updateDraftState();
      });
    });
    form.addEventListener("submit",async event=>{
      event.preventDefault();
      if(saving||photos.isBusy()||!onSave)return;
      validatePotCount();
      if(!form.reportValidity()) return;
      saving=true;
      saveButton.disabled=true;
      cancelButton.disabled=true;
      feedback.start();
      try {
        if(photos.hasPendingURL() && !await photos.addPendingURL()) return;
        if(!form.isConnected)return;
        form.inert=true;
        const draft=readDraft();
        id??=recipeId(draft.title);
        const out={
          ...draft,
          id,
          ingredients:draft.ingredients.filter(ingredient=>ingredient.name),
          steps:draft.steps.filter(step=>step.action),
          image_paths:photos.snapshot()
        };
        if(await onSave(out)===true) {
          savedDraft=JSON.stringify(draft);
          savedPhotos=photos.snapshot();
          updateDraftState();
        }
      } catch(error) {
        feedback.fail(error);
      } finally {
        saving=false;
        form.inert=false;
        saveButton.disabled=photos.isBusy();
        cancelButton.disabled=false;
        feedback.finish();
      }
    });
    return hasUnsavedChanges;
  }
  return {renderEditor,renderEditorActions,bindEditor,bindSaveFeedback,openSelector,escapeHtml,recipeId,ingredientId,ingredientName,meatTypes};
})();
