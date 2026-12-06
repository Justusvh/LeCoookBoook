const Forms = (() => {
  const meatTypes = ["Poultry", "Beef", "Pork", "Fish", "Vegetarian", "Vegan"];
  function newRecipeId() { return "recipe-"+crypto.randomUUID(); }
  function ingredientId(name) { return name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,""); }
  function ingredientName(ingredients, id) {
    return ingredients?.find(item => (item.id ?? ingredientId(item.name)) === id)?.name
      ?? Inventory.ingredients.find(item => item.id === id)?.name
      ?? id;
  }
  function escapeHtml(value="") { return String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c])); }

  function ingredientSelector(onChange) {
    return `<div class="selector-modal" id="ingredient-modal" role="dialog" aria-modal="true" aria-label="Choose ingredients">
      <div class="selector-panel">
        <div class="selector-head"><h2>Choose ingredients</h2><button class="icon-button" data-close-selector aria-label="Close">×</button></div>
        <div class="category-tabs">${["Meat","Fish","Dairy","Veg","Starch"].map((x,i)=>`<button class="category-tab ${i===0?"active":""}" data-category="${x.toLowerCase()}">${x}</button>`).join("")}</div>
        <div class="ingredient-options"></div>
      </div>
    </div>`;
  }

  function openSelector(selectedIds=[],multiple=true,onChange=()=>{}) {
    document.getElementById("modal-root").innerHTML=ingredientSelector(onChange);
    const modal=document.getElementById("ingredient-modal");
    const options=modal.querySelector(".ingredient-options");
    let chosen=new Set(selectedIds);
    function render(category="meat") {
      options.innerHTML=Inventory.ingredients.filter(i=>i.category===category).map(i=>`
        <button type="button" class="ingredient-option ${chosen.has(i.id)?"selected":""}" data-id="${i.id}" data-name="${escapeHtml(i.name)}">${escapeHtml(i.name)}</button>`).join("");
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

  function renderEditor(recipe=null, originNames=[]) {
    const r=recipe||{title:"",origin:"",cook_time:30,rating:3,meat_type:"Vegetarian",pot_count:1,ingredients:[{name:"",quantity:""}],steps:[{action:"Cook",ingredient_ids:[],heat:"medium",duration:10,method:""}],image_paths:[],imageEmoji:""};
    const origin=Inventory.originName(r.origin,originNames);
    return `<main class="main"><div class="editor-shell"><div class="editor-head"><h1>${recipe?"Edit Recipe":"New Recipe"}</h1><div style="display:flex;gap:8px"><button class="button button-ghost" data-back>Cancel</button><button class="button button-primary" data-save-recipe>Save Recipe</button></div></div>
      <form class="card editor-card" id="recipe-form">
        <div class="field"><label for="title">Recipe name</label><input id="title" class="input" value="${escapeHtml(r.title)}" required placeholder="Grandma's soup"></div>
        <div class="form-grid">
          <div class="field"><label for="origin">Country / origin</label><input id="origin" class="input" value="${escapeHtml(origin)}" list="origin-list" required><datalist id="origin-list">${originNames.map(name=>`<option value="${escapeHtml(name)}"></option>`).join("")}</datalist></div>
          <div class="field"><label for="cook-time">Cook time (minutes)</label><input id="cook-time" type="number" min="1" class="input" value="${r.cook_time}" required></div>
          <div class="field"><label for="rating">Rating</label><select id="rating" class="input">${[1,2,3,4,5].map(n=>`<option ${n===r.rating?"selected":""}>${n}</option>`).join("")}</select></div>
          <div class="field"><label for="meat-type">Meat type</label><select id="meat-type" class="input">${meatTypes.map(v=>`<option ${v===r.meat_type?"selected":""}>${v}</option>`).join("")}</select></div>
          <div class="field"><label for="pot-count">Pot / pan count</label><input id="pot-count" type="number" min="0" class="input" value="${r.pot_count}" required></div>
          <div class="field"><label for="emoji">Card emoji</label><input id="emoji" class="input" maxlength="2" value="${escapeHtml(r.imageEmoji||"")}" placeholder="🍲"></div>
        </div>
        <div class="section-builder"><h2>Ingredients</h2><div id="ingredient-manager">${r.ingredients.map(i=>ingredientManagerRow(i)).join("")}</div><button type="button" class="button button-ghost" data-add-ingredient>＋ Add ingredient</button></div>
        <div class="section-builder"><h2>Cooking steps</h2><div id="step-builder">${r.steps.map(s=>stepRow(s,r.ingredients)).join("")}</div><button type="button" class="button button-ghost" data-add-step>＋ Add step</button></div>
        <div class="section-builder"><h2>Images</h2><label class="image-upload" for="image-input"><span><strong>Upload images</strong><br><small>Converted to WebP</small></span></label><input id="image-input" type="file" accept="image/*" multiple hidden><div class="image-previews" id="image-previews">${(r.image_paths||[]).filter(p=>p.startsWith("data:")).map(p=>`<img class="image-preview" src="${p}" alt="">`).join("")}</div></div>
      </form></div></main>`;
  }
  function ingredientManagerRow(i={name:"",quantity:""}) {
    return `<div class="ingredient-manager" data-id="${escapeHtml(i.id||"")}"><div class="field"><label>Ingredient</label><input class="input ingredient-name" value="${escapeHtml(i.name)}" placeholder="Type or ING" required></div><div class="field quantity-field"><label>Quantity</label><input class="input ingredient-quantity" value="${escapeHtml(i.quantity)}" placeholder="500g"></div><button type="button" class="remove-button" data-remove-row aria-label="Remove">×</button></div>`;
  }
  function stepRow(s={action:"Cook",ingredient_ids:[],heat:"medium",duration:10}, ingredients=[]) {
    const ids=s.ingredient_ids||[];
    const selected=ids.map(id=>ingredientName(ingredients,id)).join(", ");
    return `<div class="step-row" data-stage="${escapeHtml(s.stage||"")}"><input class="input step-action" value="${escapeHtml(s.action||"")}" placeholder="Action (ING for ingredients)" required><button type="button" class="button button-ghost step-ingredients" data-ids="${escapeHtml(ids.join(","))}" title="Choose ingredients">${escapeHtml(selected||"Choose ING")}</button><select class="input step-heat"><option value="high" ${s.heat==="high"?"selected":""}>High</option><option value="medium" ${s.heat==="medium"?"selected":""}>Medium</option><option value="low" ${s.heat==="low"?"selected":""}>Low</option><option value="none" ${s.heat==="none"?"selected":""}>No heat</option></select><input class="input step-duration" type="number" min="0" value="${s.duration||0}" placeholder="Min"><button type="button" class="remove-button" data-remove-row aria-label="Remove">×</button></div>`;
  }
  function bindEditor(recipe) {
    let images=(recipe?.image_paths||[]).filter(Boolean);
    document.querySelector("[data-back]").addEventListener("click",()=>history.length>1?history.back():location.hash="#/");
    document.querySelector("[data-add-ingredient]").addEventListener("click",()=>document.getElementById("ingredient-manager").insertAdjacentHTML("beforeend",ingredientManagerRow()));
    document.querySelector("[data-add-step]").addEventListener("click",()=>document.getElementById("step-builder").insertAdjacentHTML("beforeend",stepRow()));
    document.getElementById("recipe-form").addEventListener("click",e=>{
      const remove=e.target.closest("[data-remove-row]");
      if(remove) remove.closest(".ingredient-manager,.step-row").remove();
    });
    document.getElementById("step-builder").addEventListener("click",e=>{
      const button=e.target.closest(".step-ingredients"); if(!button)return;
      openSelector((button.dataset.ids||"").split(",").filter(Boolean),true,ids=>{
        button.dataset.ids=ids.join(",");
        button.textContent=ids.map(id=>ingredientName(recipe?.ingredients,id)).join(", ")||"Choose ING";
      });
    });
    document.querySelectorAll(".ingredient-name").forEach(input=>input.addEventListener("input",()=>{
      if(input.value.toUpperCase().includes("ING")) openSelector([],true,ids=>{
        const names=Inventory.ingredients.filter(i=>ids.includes(i.id)).map(i=>i.name);
        input.value=names.join(", ");
      });
    }));
    document.getElementById("image-input").addEventListener("change",async e=>{
      const previews=document.getElementById("image-previews");
      for(const file of [...e.target.files]) {
        const data=await convertToWebp(file);
        if(data){images.push(data);previews.insertAdjacentHTML("beforeend",`<img class="image-preview" src="${data}" alt="">`);}
      }
    });
    document.querySelector("[data-save-recipe]").addEventListener("click",async()=>{
      const form=document.getElementById("recipe-form");
      if(!form.reportValidity())return;
      const ingredients=[...document.querySelectorAll(".ingredient-manager")].map(row=>{
        const ingredient={name:row.querySelector(".ingredient-name").value.trim(),quantity:row.querySelector(".ingredient-quantity").value.trim()};
        if(row.dataset.id) ingredient.id=row.dataset.id;
        return ingredient;
      }).filter(i=>i.name);
      const steps=[...document.querySelectorAll(".step-row")].map(row=>{
        const ids=(row.querySelector(".step-ingredients").dataset.ids||"").split(",").filter(Boolean);
        const step={action:row.querySelector(".step-action").value.trim(),ingredient_ids:ids,heat:row.querySelector(".step-heat").value,duration:Number(row.querySelector(".step-duration").value)||0};
        if(row.dataset.stage) step.stage=row.dataset.stage;
        return step;
      }).filter(s=>s.action);
      const out={id:recipe?.id||newRecipeId(),title:document.getElementById("title").value.trim(),origin:document.getElementById("origin").value.trim(),cook_time:Number(document.getElementById("cook-time").value),rating:Number(document.getElementById("rating").value),meat_type:document.getElementById("meat-type").value,pot_count:Number(document.getElementById("pot-count").value),ingredients,steps,image_paths:images,imageEmoji:document.getElementById("emoji").value.trim()};
      await App.saveRecipe(out);
    });
  }
  async function convertToWebp(file) {
    return new Promise(resolve=>{
      const reader=new FileReader();
      reader.onload=()=>{
        const img=new Image();
        img.onload=()=>{const canvas=document.createElement("canvas");canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;canvas.getContext("2d").drawImage(img,0,0);resolve(canvas.toDataURL("image/webp",.82));};
        img.onerror=()=>resolve(null); img.src=reader.result;
      }; reader.readAsDataURL(file);
    });
  }
  return {renderEditor,bindEditor,openSelector,escapeHtml,newRecipeId,ingredientId,ingredientName,meatTypes};
})();
