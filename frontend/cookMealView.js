// Meal controls are independent of the recipe step renderer.
const CookMealView = (() => {
  const text=Forms.escapeDisplayText;
  const title=dish=>text(dish.recipe.title||"Untitled dish");
  function navigation(meal,active) {
    const tabs=meal.dishes.length>1?meal.dishes.map(dish=>`
      <button type="button" class="dish-tab" id="dish-tab-${dish.key}" aria-pressed="${!meal.overview&&active===dish}" title="${title(dish)}">
        <span><span aria-hidden="true">${text(dish.recipe.imageEmoji||"🍽️")}</span> ${title(dish)}</span>
        <small id="dish-status-${dish.key}"></small>
      </button>`).join(""):"";
    const bar=`<nav class="meal-bar" aria-label="Meal">
      <button class="button button-ghost" id="meal-ingredients" aria-pressed="${meal.overview}" aria-label="Ingredients" title="Ingredients"><span aria-hidden="true">🥣</span><span class="meal-tool-label"> Ingredients</span></button>
      ${tabs?`<div class="dish-tabs" role="group" aria-label="Dishes">${tabs}</div>`:""}
      <button class="button button-ghost" id="meal-add" aria-haspopup="dialog" aria-label="Add dish" title="Add dish">+<span class="meal-tool-label"> Add dish</span></button>
    </nav>`;
    const pickerDialog=`<dialog class="confirm-dialog meal-picker" id="meal-picker" aria-labelledby="meal-picker-heading">
      <div class="meal-line"><h2 id="meal-picker-heading">Add a dish</h2><button class="icon-button" id="meal-cancel" aria-label="Close recipe picker">×</button></div>
      <input id="meal-query" class="input" type="search" aria-label="Search recipes" placeholder="Search recipes or ingredients" autocomplete="off" autofocus>
      <label class="meal-filter"><input type="checkbox" id="meal-hearts"> Favourites only</label>
      <div id="meal-results"></div>
    </dialog>`;
    return {bar,pickerDialog};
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
  function dishSettings(dish,canRemove) {
    return `<div class="meal-dish">
      <strong>${text(dish.recipe.imageEmoji||"🍽️")} ${title(dish)}</strong>
      ${dish.servings?`<form class="meal-portions" id="dish-form-${dish.key}">
        <label>Servings <input class="input" type="number" min="1" max="1000000" required aria-label="Servings for ${title(dish)}" id="dish-servings-${dish.key}" value="${dish.servings}"></label>
        <button class="button button-ghost" type="submit" hidden>Apply</button>
      </form>`:"<small>Original amounts</small>"}
      ${canRemove?`<button type="button" class="icon-button" id="dish-remove-${dish.key}" aria-label="Remove ${title(dish)}">${Forms.deleteIcon}</button>`:""}
      ${advance(dish.recipe)}
    </div>`;
  }
  function ingredients(meal) {
    const groups=ShoppingList.cookingIngredients(meal.dishes);
    const shared=group=>group.sources.some(source=>source.dishIndex!==group.sources[0].dishIndex);
    groups.sort((a,b)=>Number(shared(b))-Number(shared(a)));
    const systems=meal.dishes.map(dish=>RecipeUnits.recipeSystem(dish.recipe));
    const rows=groups.map(group=>{
      const sources=group.sources.map(({dishIndex,ingredientIndex,note})=>{
        const dish=meal.dishes[dishIndex],ingredient=dish.recipe.ingredients[ingredientIndex];
        const prep=CookSession.ingredientPrepNote(ingredient);
        const system=systems[dishIndex];
        const quantity=RecipeUnits.formatRecipeQuantity(ingredient.quantity,system,CookSession.scale(dish),ingredient);
        const section=Forms.sectionName(ingredient.section);
        return `<label class="meal-source">
          <input type="checkbox" data-dish="${dish.key}" data-item="${ingredientIndex}" ${dish.prepared.has(ingredientIndex)?"checked":""}>
          <span><span class="${ingredient.name.toLowerCase()===group.name.toLowerCase()?"sr-only":""}">${text(ingredient.name)} · </span>${title(dish)}${section?" · "+text(section):""}
          ${prep?`<small>${Forms.highlightRecipeText(prep,system)}</small>`:""}
          ${note?`<small class="meal-warning">${text(note)}</small>`:""}</span>
          <strong>${text(quantity||"As needed")}</strong>
        </label>`;
      }).join("");
      return `<li><div class="meal-line"><strong>${text(group.name)}</strong>${group.sources.length>1?`<strong class="meal-total">${text(group.quantity)} total</strong>`:""}</div>${sources}</li>`;
    }).join("");
    return `<div class="cooking-body prep-step meal-overview"><section class="step-card">
      <h2 tabindex="-1" id="cook-step-heading">${meal.dishes.length>1?"Shared ingredients":"Ingredients"}</h2>
      ${meal.dishes.map(dish=>dishSettings(dish,meal.dishes.length>1)).join("")}
      <p>Check off each dish’s share as you prepare it. Prep checks carry over to the dish.</p>
      <ul id="meal-items" role="list">${rows}</ul>${rows?"":"<p>No ingredients listed.</p>"}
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
      const form=document.getElementById("dish-form-"+dish.key);
      if(form) {
        const input=document.getElementById("dish-servings-"+dish.key);
        input.oninput=()=>form.querySelector("button").hidden=input.valueAsNumber===dish.servings;
        form.onsubmit=event=>{
          event.preventDefault();
          const count=RecipeUnits.servingCount(input.value);
          if(count&&count!==dish.servings) resize(dish,count);
        };
      }
    }
    if(!meal.overview) return;
    document.getElementById("meal-items").addEventListener("change",event=>{
      const input=event.target;
      const dish=meal.dishes.find(item=>item.key===Number(input.dataset.dish));
      const index=Number(input.dataset.item);
      if(input.checked) dish.prepared.add(index);
      else dish.prepared.delete(index);
      checkpoint();
    });
  }
  return {navigation,ingredients,bind};
})();
