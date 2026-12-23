const Forms = (() => {
  const meatTypes = ["Poultry", "Beef", "Pork", "Fish", "Vegetarian", "Vegan"];
  const deleteIcon = `<svg class="delete-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg>`;
  const stepStages = new Map([["prep","Prep"],["cook","Cook"],["finish","Finish"]]);
  const maxStepMinutes = Math.floor(Number.MAX_SAFE_INTEGER/60);
  const defaultStep = {action:"Cook",ingredient_ids:[],duration_seconds:600};
  const horizontalSpace = String.raw`[^\S\r\n]`;
  const decimalNumber = String.raw`(?:\d+(?:[.,]\d+)?|[.,]\d+)`;
  const temperatureNumber = String.raw`[-+\u2212]?${decimalNumber}`;
  const rangeSeparator = String.raw`${horizontalSpace}*(?:[-–—\u2212]|\bto\b)${horizontalSpace}*`;
  const temperatureRange = String.raw`(?:${rangeSeparator}${temperatureNumber})?`;
  const temperatureUnit = String.raw`(?:[℃℉]|°(?:${horizontalSpace}*(?:Celsius|Fahrenheit|[CF]))?|degrees?(?:${horizontalSpace}+(?:Celsius|Fahrenheit|[CF]))?|Celsius|Fahrenheit)`;
  // Bare C also means cup, so reserve unsigned values for oven temperatures.
  const shortCelsius = String.raw`(?:[-\u2212]\d+|\+?\d{3,})(?:[.,]\d+)?${temperatureRange}${horizontalSpace}*C`;
  const shortFahrenheit = String.raw`(?:[-\u2212]\d+|\+?\d{2,})(?:[.,]\d+)?${temperatureRange}${horizontalSpace}*F`;
  const phraseStart = String.raw`(?<![\p{L}\p{M}\p{N}_])(?<!\d[.,/])`;
  const phraseEnd = String.raw`(?![\p{L}\p{M}\p{N}_])`;
  const temperaturePattern = new RegExp(
    String.raw`${phraseStart}(${temperatureNumber}${temperatureRange}${horizontalSpace}*${temperatureUnit}|${shortCelsius}|${shortFahrenheit})${phraseEnd}`,"giu"
  );
  const temperatureValuePattern = new RegExp(
    String.raw`^(${temperatureNumber})(?:(${rangeSeparator})(${temperatureNumber}))?${horizontalSpace}*(${temperatureUnit}|[CF])$`,"iu"
  );
  const fraction = String.raw`(?:\d+${horizontalSpace}+)?\d+${horizontalSpace}*/${horizontalSpace}*\d+`;
  const vulgarFraction = String.raw`(?:\d+${horizontalSpace}*)?[¼-¾⅐-⅞]`;
  const timeNumber = String.raw`(?:${fraction}|${vulgarFraction}|${decimalNumber})`;
  const timePart = String.raw`${timeNumber}(?:${rangeSeparator}${timeNumber})?${horizontalSpace}*(?:[-‑]${horizontalSpace}*)?(?:weeks?|days?|hours?|hrs?|minutes?|mins?|seconds?|secs?|[hs])`;
  const timeSeparator = String.raw`(?:${rangeSeparator}|${horizontalSpace}*,${horizontalSpace}*|${horizontalSpace}+(?:and${horizontalSpace}+)?)`;
  const recipeTextPattern = new RegExp(
    String.raw`${temperaturePattern.source}|${phraseStart}(?:overnight|${timePart}(?:${timeSeparator}?${timePart})*)${phraseEnd}`,"giu"
  );
  const mentionedTimePattern = new RegExp(
    String.raw`${phraseStart}${timePart}(?:${timeSeparator}?${timePart})*${phraseEnd}`,"giu"
  );
  const advancePrepSection = /\b(?:day before|days? ahead|advance prep|make[ -]ahead|prep ahead|overnight)\b/i;
  const waitingAction = /\b(?:marinat(?:e|ing)|soak(?:ing)?|brin(?:e|ing)|chill(?:ing)?|refrigerat(?:e|ing)|rest(?:ing)?|proof(?:ing)?|ris(?:e|ing)|ferment(?:ing)?|thaw(?:ing)?)\b/i;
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
  function displayText(value="") {
    return String(value).replace(/(?<![\p{L}\p{M}\p{N}_])(?:cook(?:ing)?|book)(?![\p{L}\p{M}\p{N}_])/giu,
      word=>word.replace(/o/i,letter=>letter.repeat(2)));
  }
  function escapeDisplayText(value) { return escapeHtml(displayText(value)); }
  function stepIngredients(step,ingredients) {
    const items=Array.isArray(ingredients)?ingredients:[];
    const ids=Array.isArray(step.ingredient_ids)?new Set(step.ingredient_ids):[];
    return [...ids].map(id=>{
      const ingredient=items.find(item=>(item.id??ingredientId(item.name))===id);
      return {name:ingredient?.name??ingredientName([],id),ingredient};
    });
  }
  function preparedComponents(steps) {
    const components=new Map();
    if(!Array.isArray(steps)) return components;
    steps.forEach((step,index)=>{
      const {id,name}=step?.produces||{};
      if(typeof id==="string"&&id.trim()&&typeof name==="string"&&name.trim()&&!components.has(id)) {
        components.set(id,{id,name:name.trim(),stepNumber:index+1});
      }
    });
    return components;
  }
  function stepPreparedInputs(step,components,stepIndex) {
    const ids=Array.isArray(step.prepared_ids)?new Set(step.prepared_ids):[];
    return [...ids].map(id=>components.get(id)).filter(component=>component?.stepNumber<=stepIndex);
  }
  function stepOutput(step,components,stepIndex) {
    const output=components.get(step.produces?.id);
    return output?.stepNumber===stepIndex+1?output:undefined;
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
  function totalStepMinutes(steps) {
    let minutes=0,seconds=0;
    for(const step of steps) {
      const duration=stepDurationSeconds(step);
      minutes+=Math.floor(duration/60);
      seconds+=duration%60;
    }
    const total=minutes+Math.ceil(seconds/60);
    return Number.isSafeInteger(total)?total:0;
  }
  function formatStepDuration(totalSeconds) {
    if(!Number.isSafeInteger(totalSeconds)||totalSeconds<=0) return "";
    const minutes=Math.floor(totalSeconds/60);
    const seconds=totalSeconds%60;
    return [minutes?`${minutes} min`:"",seconds?`${seconds} sec`:""].filter(Boolean).join(" ");
  }
  function explicitWaitMinutes(text) {
    if(typeof text!=="string") return 0;
    const times = [...text.matchAll(mentionedTimePattern)];
    if(times.length!==1) return 0;
    const match = /^(\d+(?:[.,]\d+)?)\s*[-‑]?\s*(days?|hours?|hrs?|h|minutes?|mins?)$/i.exec(times[0][0]);
    if(!match) return 0;
    const unit = match[2][0].toLowerCase();
    const minutes = Number(match[1].replace(",","."))*(unit==="d"?1440:unit==="h"?60:1);
    return Number.isSafeInteger(minutes)&&minutes>0?minutes:0;
  }
  function isAdvanceWait(step,recipe) {
    if(recipe.advance_prep!==true) return false;
    const action = typeof step.action==="string"?step.action:"";
    if(!waitingAction.test(action)) return false;
    const minutes = stepDurationSeconds(step)/60;
    if(minutes<=0) return false;
    if(minutes===explicitWaitMinutes(recipe.advance_prep_note)) return true;
    if(minutes<120) return false;
    const writtenWait=explicitWaitMinutes(action);
    return /\bovernight\b/i.test(action) ||
      (advancePrepSection.test(step.section||"") && (!writtenWait||minutes===writtenWait));
  }
  function recipeCookMinutes(recipe) {
    const {cook_time:stored,advance_prep,advance_prep_note,steps=[]} = recipe;
    const total = typeof stored==="string"&&stored.trim()?Number(stored):stored;
    if(advance_prep!==true||recipe.cook_time_excludes_advance_wait===true||!Number.isSafeInteger(total)||total<=0) return total;

    let waitSeconds=0, longestCookingStep=0;
    for(const step of Array.isArray(steps)?steps:[]) {
      if(!step) continue;
      const duration=stepDurationSeconds(step);
      if(isAdvanceWait(step,recipe)) waitSeconds+=duration;
      else longestCookingStep=Math.max(longestCookingStep,duration);
    }
    const wait = explicitWaitMinutes(advance_prep_note)||Math.floor(waitSeconds/60);
    const cooking = total-wait;
    // Older totals sometimes include the lead time. A plausible remainder
    // must be shorter than the wait and cover each recorded cooking step.
    return cooking>0 && cooking<wait && cooking>=Math.ceil(longestCookingStep/60) ? cooking : total;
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
  function ingredientMentionPattern(ingredients) {
    const phrases=ingredientPhrases(ingredients);
    if(!phrases.length) return null;
    // Match whole phrases in the original text so escaping cannot change the visible words.
    const word="[\\p{L}\\p{M}\\p{N}_]";
    return new RegExp(`(?<!${word})(${phrases.join("|")})(?!${word})`,"giu");
  }
  function isRotationAngle(mention,before,after) {
    if(!/(?:°|\bdegrees?)$/i.test(mention)) return false;
    if(/^\s+(?:angles?|turns?|rotations?)\b/i.test(after)) return true;
    const rotation=/\b(?:turn|rotate|tilt|twist|pivot)\b[^.!?;\r\n]{0,40}$/i.test(before);
    const heatSetting=/\b(?:oven|heat|temperature|broiler|grill|air fryer)\s+(?:(?:up|down)\s+)?(?:to|at)\s*$/i.test(before);
    return rotation&&!heatSetting;
  }
  function readTemperature(text,start) {
    const [,from,separator,to,unit]=temperatureValuePattern.exec(text);
    const fahrenheit=/(?:℉|F(?:ahrenheit)?)$/i.test(unit);
    if(!fahrenheit&&!/(?:℃|C(?:elsius)?)$/i.test(unit)) return null;
    const values=(to===undefined?[from]:[from,to]).map(value=>{
      const degrees=Number(value.replace("−","-").replace(",","."));
      return fahrenheit?(degrees*5-160)/9:degrees;
    });
    return {text,start,end:start+text.length,separator,values,fahrenheit};
  }
  function pairedTemperatureEnd(source,left,right) {
    if(!right||left.fahrenheit===right.fahrenheit||left.values.length!==right.values.length) return null;
    if(!left.values.every((value,index)=>Math.abs(value-right.values[index])<=5)) return null;
    const between=source.slice(left.end,right.start);
    const suffix=source.slice(right.end);
    let end=right.end;
    if(/^[^\S\r\n]*\([^\S\r\n]*$/.test(between)) {
      const closing=/^[^\S\r\n]*\)/.exec(suffix);
      if(!closing) return null;
      end+=closing[0].length;
    } else if(!/^[^\S\r\n]*(?:\/|,|or)[^\S\r\n]*$/i.test(between)) return null;
    // A trailing setting label applies to both equivalent values joined by a slash.
    const setting=/^\s*(?:\(\s*)?(?:fan|convection|conventional|electric|static|gas)\b/i;
    if(between.trim()!=="/"&&setting.test(source.slice(end))) return null;
    return end;
  }
  function normalizeTemperatures(text) {
    return formatTemperatures(text,"metric");
  }
  function hasTemperatures(text) {
    return [...String(text??"").matchAll(temperaturePattern)].some(match=>
      readTemperature(match[0],match.index)?.values.every(Number.isFinite)
    );
  }
  function formatTemperatures(text,system) {
    const source=String(text??"");
    const fahrenheit=system==="imperial";
    const temperatures=[];
    for(const match of source.matchAll(temperaturePattern)) {
      const previous=temperatures.at(-1);
      // A dash between two unit-labelled temperatures is a range separator.
      const rangeDash=match[0].startsWith("-")&&previous&&/^[^\S\r\n]+$/.test(source.slice(previous.end,match.index));
      const skip=rangeDash?1:0;
      const temperature=readTemperature(match[0].slice(skip),match.index+skip);
      if(temperature) temperatures.push(temperature);
    }
    let result="",position=0;
    for(let index=0;index<temperatures.length;index++) {
      const temperature=temperatures[index];
      const next=temperatures[index+1];
      result+=source.slice(position,temperature.start);
      const pairedEnd=pairedTemperatureEnd(source,temperature,next);
      if(pairedEnd!==null) {
        result+=(temperature.fahrenheit===fahrenheit?temperature:next).text;
        position=pairedEnd;
        index++;
      } else {
        const values=fahrenheit?temperature.values.map(value=>value*9/5+32):temperature.values;
        result+=temperature.fahrenheit!==fahrenheit&&values.every(Number.isFinite)
          ? `${values.map(Math.round).join(temperature.separator)}°${fahrenheit?"F":"C"}` : temperature.text;
        position=temperature.end;
      }
    }
    return result+source.slice(position);
  }
  function renderRecipeText(text,renderPlain,system) {
    const source=formatTemperatures(text,system);
    let result="",position=0;
    for(const match of source.matchAll(recipeTextPattern)) {
      const [phrase,temperature]=match;
      const end=match.index+phrase.length;
      if(temperature&&isRotationAngle(phrase,source.slice(0,match.index),source.slice(end))) continue;
      const className=temperature?"temperature-mention":"time-mention";
      result+=renderPlain(source.slice(position,match.index))+`<span class="${className}">${escapeHtml(phrase)}</span>`;
      position=end;
    }
    return result+renderPlain(source.slice(position));
  }
  function highlightRecipeText(text,system) {
    return renderRecipeText(text,escapeDisplayText,system);
  }
  function highlightIngredients(instruction,ingredients,permanent=permanentIngredients(),system) {
    const permanentMentions=ingredientTerms(permanent).map(name=>({name}));
    const pattern=ingredientMentionPattern([...ingredients,...permanentMentions]);
    if(!pattern) return highlightRecipeText(instruction,system);
    return renderRecipeText(instruction,plain=>plain.split(pattern).map((text,index)=>{
      const escaped=escapeDisplayText(text);
      return index%2?`<span class="cook-ingredient-mention">${escaped}</span>`:escaped;
    }).join(""),system);
  }
  function mentionedIngredients(instruction,ingredients,linked,prepared=[]) {
    const pattern=ingredientMentionPattern([...ingredients,...prepared]);
    const mentions=pattern?instruction.split(pattern).filter((text,index)=>index%2):[];
    const used=new Set(linked);
    if(!mentions.length) return used;
    const patterns=ingredients.flatMap(ingredient=>{
      const phrases=ingredientPhrases([ingredient]);
      return phrases.length?[{ingredient,pattern:new RegExp(`^(?:${phrases.join("|")})$`,"iu")}]:[];
    });
    const preparedPhrases=ingredientPhrases(prepared);
    const preparedPattern=preparedPhrases.length?new RegExp(`^(?:${preparedPhrases.join("|")})$`,"iu"):null;
    for(const mention of mentions) {
      if(preparedPattern?.test(mention)) continue;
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
        <div class="category-tabs">${categories.map(({id,label},i)=>`<button class="category-tab ${i===0?"active":""}" data-category="${escapeHtml(id)}">${escapeDisplayText(label)}</button>`).join("")}</div>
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
        <button type="button" class="ingredient-option ${chosen.has(i.id)?"selected":""}" data-id="${escapeHtml(i.id)}" data-name="${escapeHtml(i.name)}">${escapeDisplayText(i.name)}</button>`).join("");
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
  function stepIngredientSummary(ingredients,ids,prepared=[]) {
    return [...ids.map(id=>ingredientName(ingredients,id)),...prepared.map(item=>item.name)].join(", ")||"Choose ingredients";
  }
  function openStepSelector(ingredients,selectedIds,prepared,selectedPreparedIds,trigger,onChange) {
    const choices=ingredients.filter(item=>item.name).map(item=>({...item,id:item.id??ingredientId(item.name)}));
    const chosen=new Set(selectedIds);
    for(const id of chosen) {
      if(!choices.some(item=>item.id===id)) choices.push({id,name:ingredientName([],id),missing:true});
    }
    const chosenPrepared=new Set(selectedPreparedIds);
    const option=(id,label,selected,kind="")=>`<button type="button" class="ingredient-option ${selected?"selected":""}" data-id="${escapeHtml(id)}"${kind} aria-pressed="${selected}">${escapeDisplayText(label)}</button>`;
    document.getElementById("modal-root").innerHTML=`<div class="selector-modal" id="ingredient-modal" role="dialog" aria-modal="true" aria-label="Choose step ingredients">
      <div class="selector-panel"><div class="selector-head"><h2>Choose step ingredients</h2><button type="button" class="icon-button" data-close-selector aria-label="Close">×</button></div>
        <p class="section-help">Choose ingredients from this recipe. Section names and amounts distinguish ingredients used in different parts.</p>
        <div class="ingredient-options">${choices.map(item=>option(item.id,ingredientLabel(item)+(item.missing?" — not in recipe":""),chosen.has(item.id))).join("")||"<p>No ingredients entered yet.</p>"}
        ${prepared.length?`<h3 class="prepared-options-heading">Prepared in earlier steps</h3>${prepared.map(item=>option(item.id,`${item.name} (step ${item.stepNumber})`,chosenPrepared.has(item.id)," data-prepared")).join("")}`:""}</div>
      </div></div>`;
    const modal=document.getElementById("ingredient-modal");
    modal.querySelector(".ingredient-options").addEventListener("click",event=>{
      const button=event.target.closest(".ingredient-option");
      if(!button) return;
      const id=button.dataset.id;
      const selection=button.dataset.prepared===undefined?chosen:chosenPrepared;
      if(selection.has(id)) selection.delete(id); else selection.add(id);
      button.classList.toggle("selected",selection.has(id));
      button.setAttribute("aria-pressed",String(selection.has(id)));
      onChange([...chosen],[...chosenPrepared]);
    });
    function close() { modal.remove(); trigger.focus(); }
    const closeButton=modal.querySelector("[data-close-selector]");
    closeButton.addEventListener("click",close);
    closeButton.focus();
    modal.addEventListener("keydown",event=>{if(event.key==="Escape") close();});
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
          ? displayText(error.message) : "Could not save the recipe. Your changes are still here. Try again.";
        status.hidden=false;
        status.scrollIntoView?.({block:"nearest"});
      }
    };
  }
  function renderEditor(recipe=null, originNames=[]) {
    const r=recipe||{title:"",origin:"",meat_type:"Vegetarian",pot_count:1,ingredients:[{name:"",quantity:""}],steps:[defaultStep],image_paths:[],imageEmoji:""};
    const origin=Inventory.originName(r.origin,originNames);
    const category=CookbookSettings.categoryName(r.category);
    const prepared=preparedComponents(r.steps);
    const cookMinutes=recipe?recipeCookMinutes(r):totalStepMinutes(r.steps);
    return `<p class="recipe-save-status" id="recipe-save-status" role="status" aria-live="polite" aria-atomic="true" hidden></p>
      <form class="card editor-card" id="recipe-form">
        <div class="field"><label for="title">Recipe name</label><input id="title" class="input" value="${escapeHtml(r.title)}" required placeholder="Grandma's soup"></div>
        <div class="form-grid">
          <div class="field"><label for="origin">Cuisine</label><input id="origin" class="input" value="${escapeHtml(origin)}" list="origin-list" required><datalist id="origin-list">${originNames.map(name=>`<option value="${escapeHtml(name)}"></option>`).join("")}</datalist></div>
          <div class="field"><label for="category">Category</label><select id="category" class="input">${CookbookSettings.categories([r]).map(name=>`<option value="${escapeHtml(name)}" ${name===category?"selected":""}>${escapeDisplayText(name)}</option>`).join("")}</select></div>
          <div class="field"><label for="meat-type">Meat type</label><select id="meat-type" class="input">${meatTypes.map(v=>`<option ${v===r.meat_type?"selected":""}>${v}</option>`).join("")}</select></div>
          <div class="field"><label for="cook-time">Cooking time (minutes)</label><input id="cook-time" type="number" min="1" class="input" value="${escapeHtml(cookMinutes)}" aria-describedby="cook-time-help" required><p class="section-help" id="cook-time-help">${recipe?"Enter the total elapsed time, including untimed work.":"Step timers estimate the total until you enter one."} Count overlapping time once.</p></div>
          <div class="field"><label for="servings">Servings (optional)</label><input id="servings" type="number" min="1" max="${Number.MAX_SAFE_INTEGER}" step="1" class="input" value="${escapeHtml(r.servings??"")}" placeholder="e.g. 4"></div>
          <div class="field"><label for="pot-count">Pot / pan count</label><input id="pot-count" type="number" min="0" step="1" class="input" value="${escapeHtml(r.pot_count)}" required></div>
          <div class="field"><label for="choose-emoji">Card emoji</label><input id="emoji" type="hidden" value="${escapeHtml(r.imageEmoji||"")}"><button type="button" class="button button-ghost emoji-picker-trigger" id="choose-emoji" aria-haspopup="dialog" aria-label="${escapeHtml(r.imageEmoji?`Choose emoji. Current: ${r.imageEmoji}`:"Choose emoji. Using default.")}"><span data-emoji-preview aria-hidden="true">${escapeHtml(r.imageEmoji||"🍽️")}</span><span>Choose emoji</span></button></div>
        </div>
        <div class="recipe-marker-controls">
          <label class="recipe-marker-toggle"><input id="spicy" type="checkbox" ${r.spicy===true?"checked":""}><span>Spicy</span></label>
        </div>
        <div class="advance-prep-settings">
          <label class="advance-prep-toggle" for="advance-prep"><input id="advance-prep" type="checkbox" ${r.advance_prep===true?"checked":""}><span>Requires advance prep</span></label>
          <p class="section-help" id="advance-prep-help">Record advance waits here. For a make-ahead step, set the timer to the hands-on prep time.</p>
          <div class="field advance-prep-note-field"><label for="advance-prep-note">Advance prep timing (optional)</label><input id="advance-prep-note" class="input" value="${escapeHtml(typeof r.advance_prep_note==="string"?normalizeTemperatures(r.advance_prep_note):"")}" placeholder="e.g. Marinate overnight" aria-describedby="advance-prep-help" ${r.advance_prep===true?"":"disabled"}></div>
        </div>
        <datalist id="recipe-section-titles">${sectionOptions([...r.ingredients,...r.steps])}</datalist>
        <details class="section-builder ingredient-builder" id="ingredient-editor" open>
          <summary class="ingredient-builder-summary"><h2>Ingredients</h2></summary>
          <p class="section-help" id="ingredient-reorder-help">Use section names such as Sauce or Toppings to group ingredients. Drag a handle or press its Up and Down arrow keys to change the order.</p>
          <div id="ingredient-manager">${r.ingredients.map(i=>ingredientManagerRow(i,!recipe)).join("")}</div>
          <p class="sr-only" id="ingredient-reorder-status" role="status"></p>
          <button type="button" class="button button-ghost" data-add-ingredient>＋ Add ingredient</button>
        </details>
        <details class="section-builder step-builder" id="steps-editor" open>
          <summary class="step-builder-summary"><h2>Coooking steps</h2></summary>
          <p class="section-help">Give adjacent steps the same section title, such as Day before or Coooking. Steps stay in the order shown.</p>
          <div id="step-builder">${r.steps.map((step,index)=>stepRow(step,r.ingredients,!recipe,stepPreparedInputs(step,prepared,index))).join("")}</div>
          <button type="button" class="button button-ghost" data-add-step>＋ Add step</button>
        </details>
        <div class="section-builder"><h2>Photos</h2>${RecipePhotos.render("image-input")}</div>
      </form>`;
  }
  function ingredientPreview(ingredient) {
    const name=String(ingredient.name??"").trim()||"New ingredient";
    const meta=[String(ingredient.quantity??"").trim(),sectionName(ingredient.section)].filter(Boolean).join(" · ");
    return {name,meta};
  }
  function ingredientManagerRow(i={name:"",quantity:""},open=true) {
    const {name,meta}=ingredientPreview(i);
    return `<div class="ingredient-manager" data-id="${escapeHtml(i.id||"")}">
      <button type="button" class="ingredient-drag-handle" data-ingredient-drag draggable="true" aria-label="Reorder ${escapeDisplayText(name)}" aria-describedby="ingredient-reorder-help" title="Reorder ingredient">⋮⋮</button>
      <details class="ingredient-disclosure"${open?" open":""}>
        <summary class="ingredient-disclosure-summary"><span class="ingredient-summary-name">${escapeDisplayText(name)}</span><span class="ingredient-summary-meta"${meta?"":" hidden"}>${escapeDisplayText(meta)}</span></summary>
        <div class="ingredient-fields">
          <label class="field"><span>Ingredient</span><input class="input ingredient-name" value="${escapeHtml(i.name)}" required></label>
          <label class="field"><span>Quantity</span><input class="input ingredient-quantity" value="${escapeHtml(i.quantity)}" placeholder="500 g"></label>
          <label class="field section-field"><span>Section (optional)</span><input class="input ingredient-section" value="${escapeHtml(sectionName(i.section))}" list="recipe-section-titles" placeholder="e.g. Sauce"></label>
          <label class="field prep-field"><span>Prep note (optional)</span><textarea class="input ingredient-prep" rows="2" placeholder="e.g. finely chopped">${escapeHtml(normalizeTemperatures(i.prep))}</textarea></label>
          <label class="field tags-field"><span>Tags (optional, comma-separated)</span><input class="input ingredient-tags" value="${escapeHtml(ingredientTerms(i.tags).join(", "))}" placeholder="e.g. beef, steak"></label>
          <div class="ingredient-row-actions"><button type="button" class="icon-button remove-button" data-remove-row aria-label="Remove ingredient">${deleteIcon}</button></div>
        </div>
      </details>
    </div>`;
  }
  function bindRowReordering(manager,{rowSelector,handleSelector},onMove) {
    function move(row,target,after,focusHandle=false) {
      if(!target||target===row||(after?target.nextElementSibling:target.previousElementSibling)===row) return;
      const handle=row.querySelector(handleSelector);
      const restoreFocus=focusHandle||document.activeElement===handle;
      if(after) target.after(row);
      else target.before(row);
      if(restoreFocus) handle.focus();
      onMove(row);
    }
    manager.addEventListener("keydown",event=>{
      const handle=event.target.closest(handleSelector);
      if(!handle||!["ArrowUp","ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const row=handle.closest(rowSelector);
      const down=event.key==="ArrowDown";
      move(row,down?row.nextElementSibling:row.previousElementSibling,down,true);
    });
    let dragged=null,dropTarget=null,dropAfter=false,touchDrag=null;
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
    function startDrag(row) {
      endDrag();
      dragged=row;
      row.classList.add("is-dragging");
    }
    function previewDrop(row,y) {
      if(!row||row===dragged) { showDropTarget(null); return false; }
      const bounds=row.getBoundingClientRect();
      showDropTarget(row,y>bounds.top+bounds.height/2);
      return true;
    }
    function drop() {
      if(dragged&&dropTarget) move(dragged,dropTarget,dropAfter);
      endDrag();
    }
    manager.addEventListener("dragstart",event=>{
      const handle=event.target.closest(handleSelector);
      if(!handle) return;
      if(touchDrag) { event.preventDefault(); return; }
      startDrag(handle.closest(rowSelector));
      event.dataTransfer.effectAllowed="move";
      event.dataTransfer.setData("text/plain","reorder");
    });
    manager.addEventListener("dragover",event=>{
      if(!dragged||touchDrag||!previewDrop(event.target.closest(rowSelector),event.clientY)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect="move";
    });
    manager.addEventListener("dragleave",event=>{
      if(!manager.contains(event.relatedTarget)) showDropTarget(null);
    });
    manager.addEventListener("drop",event=>{
      if(!dragged||!dropTarget||touchDrag) return;
      event.preventDefault();
      drop();
    });
    manager.addEventListener("dragend",endDrag);

    function previewTouchDrop(event) {
      const row=document.elementFromPoint(event.clientX,event.clientY)?.closest(rowSelector);
      previewDrop(manager.contains(row)?row:null,event.clientY);
    }
    manager.addEventListener("pointerdown",event=>{
      if(!event.isPrimary||event.pointerType==="mouse"||event.button!==0) return;
      const handle=event.target.closest(handleSelector);
      if(!handle) return;
      touchDrag={id:event.pointerId,row:handle.closest(rowSelector),x:event.clientX,y:event.clientY};
      handle.setPointerCapture(event.pointerId);
    });
    manager.addEventListener("pointermove",event=>{
      if(!touchDrag||touchDrag.id!==event.pointerId) return;
      if(!dragged) {
        if(Math.hypot(event.clientX-touchDrag.x,event.clientY-touchDrag.y)<6) return;
        startDrag(touchDrag.row);
      }
      previewTouchDrop(event);
    });
    manager.addEventListener("pointerup",event=>{
      if(!touchDrag||touchDrag.id!==event.pointerId) return;
      if(dragged) previewTouchDrop(event);
      touchDrag=null;
      drop();
    });
    for(const type of ["pointercancel","lostpointercapture"]) {
      manager.addEventListener(type,event=>{
        if(!touchDrag||touchDrag.id!==event.pointerId) return;
        touchDrag=null;
        endDrag();
      });
    }
  }
  function stepPreview(action) {
    return highlightRecipeText(String(action??"").trim().replace(/\s+/g," ")||"New step");
  }
  function stepRow(s=defaultStep, ingredients=[], open=true, prepared=[]) {
    const ids=s.ingredient_ids||[];
    const selected=stepIngredientSummary(ingredients,ids,prepared);
    const seconds=stepDurationSeconds(s);
    const time=formatStepDuration(seconds);
    return `<details class="step-row" data-stage="${escapeHtml(s.stage||"")}"${open?" open":""}>
      <summary class="step-disclosure-summary"><span class="step-summary-content">
        <span class="step-summary-action">${stepPreview(s.action)}</span>
        <span class="step-summary-duration"${time?"":" hidden"}>${time}</span>
      </span></summary>
      <div class="step-fields">
        <label class="field step-instructions"><span>Instructions</span><textarea class="step-action" rows="5" required>${escapeHtml(normalizeTemperatures(s.action))}</textarea></label>
        <div class="field"><span>Ingredients</span><button type="button" class="button button-ghost step-ingredients" data-ids="${escapeHtml(ids.join(","))}" data-prepared-ids="${escapeHtml(JSON.stringify(prepared.map(item=>item.id)))}" title="Choose ingredients" aria-haspopup="dialog">${escapeDisplayText(selected)}</button></div>
        <label class="field"><span>Prepares (optional)</span><input class="input step-prepares" value="${escapeHtml(s.produces?.name||"")}" placeholder="e.g. Lemon sauce"></label>
        <div class="step-timing">
          <label class="field"><span>Timer minutes</span><input class="input step-duration-minutes" type="number" min="0" max="${maxStepMinutes}" step="1" value="${Math.floor(seconds/60)}"></label>
          <label class="field"><span>Timer seconds</span><input class="input step-duration-seconds" type="number" min="0" max="59" step="1" value="${seconds%60}"></label>
        </div>
        <label class="field section-field"><span>Section (optional)</span><input class="input step-section" value="${escapeHtml(sectionName(s.section))}" list="recipe-section-titles" placeholder="e.g. Day before"></label>
        <button type="button" class="icon-button remove-button" data-remove-row aria-label="Remove step">${deleteIcon}</button>
      </div>
    </details>`;
  }
  function readStepTimer(row) {
    const minutes=Number(row.querySelector(".step-duration-minutes").value);
    const secondsInput=row.querySelector(".step-duration-seconds");
    const duration=minutes*60+Number(secondsInput.value);
    secondsInput.setCustomValidity(duration>Number.MAX_SAFE_INTEGER?"Enter a shorter timer.":"");
    return duration;
  }
  function bindEditor(recipe, {savedRecipe=recipe, onCancel, onSave, onDraftStateChange} = {}) {
    const form=document.getElementById("recipe-form");
    const editor=form.closest(".recipe-editor-page");
    const titleInput=form.querySelector("#title");
    const editorTitle=editor.querySelector(".recipe-editor-title");
    function updateEditorTitle() {
      const title=titleInput.value.trim();
      editorTitle.textContent=title;
      editorTitle.title=title;
      editorTitle.hidden=!title;
    }
    updateEditorTitle();
    const saveButton=editor.querySelector("[data-save-recipe]");
    const cancelButton=editor.querySelector("[data-back]");
    const feedback=bindSaveFeedback(saveButton,editor.querySelector("#recipe-save-status"));
    const ingredientEditor=form.querySelector("#ingredient-editor");
    const ingredientManager=form.querySelector("#ingredient-manager");
    const reorderStatus=form.querySelector("#ingredient-reorder-status");
    const stepsEditor=form.querySelector("#steps-editor");
    const stepBuilder=form.querySelector("#step-builder");
    const addIngredient=form.querySelector("[data-add-ingredient]");
    const addStep=form.querySelector("[data-add-step]");
    ingredientManager.addEventListener("invalid",event=>{
      ingredientEditor.open=true;
      event.target.closest(".ingredient-disclosure").open=true;
    },true);
    stepBuilder.addEventListener("invalid",event=>{
      stepsEditor.open=true;
      event.target.closest(".step-row").open=true;
    },true);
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
    const preparedIds=new Set(preparedComponents(recipe?.steps).keys());
    let nextPreparedNumber=1;
    function newPreparedId() {
      let id;
      do { id=`prepared-${nextPreparedNumber++}`; } while(preparedIds.has(id));
      preparedIds.add(id);
      return id;
    }
    let savedSeconds=recipe?.schema_version===4;
    const sectionEdits=new WeakSet();
    const sectionTitles=form.querySelector("#recipe-section-titles");
    const advancePrep=form.querySelector("#advance-prep");
    const advancePrepNote=form.querySelector("#advance-prep-note");
    const cookTime=form.querySelector("#cook-time");
    const storedCookMinutes=recipe?recipeCookMinutes(recipe):0;
    let estimateCookTime=!Number.isSafeInteger(storedCookMinutes)||storedCookMinutes<1;
    if(!estimateCookTime) cookTime.value=String(storedCookMinutes);
    const spicy=form.querySelector("#spicy");
    let savedSpicy=savedRecipe?.spicy===true;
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
    let contentVersion=recipe?.contentVersion;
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
        const prep=normalizeTemperatures(row.querySelector(".ingredient-prep").value.trim());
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
        const source=stepSources.get(row);
        const duration=readStepTimer(row);
        const actionInput=row.querySelector(".step-action");
        const action=normalizeTemperatures(actionInput.value.trim());
        const name=sectionName(row.querySelector(".step-prepares").value);
        const step={...source,action,ingredient_ids:ids};
        actionInput.setCustomValidity(name&&!action?"Write instructions for this prepared component.":"");
        if(name) {
          row.dataset.preparedId||=source?.produces?.id||newPreparedId();
          step.produces={id:row.dataset.preparedId,name};
        } else delete step.produces;
        step.prepared_ids=JSON.parse(button.dataset.preparedIds||"[]");
        if(row.dataset.stage) step.stage=row.dataset.stage;
        applySection(step,row,".step-section");
        return {step,button,duration,changed:!source||duration!==stepDurationSeconds(source)};
      });
      const prepared=preparedComponents(stepDrafts.map(({step})=>step));
      const usesSeconds=savedSeconds||stepDrafts.some(({step,changed})=>changed||hasExactStepDuration(step));
      const steps=stepDrafts.map(({step,button,duration},index)=>{
        const inputs=stepPreparedInputs(step,prepared,index);
        button.textContent=displayText(stepIngredientSummary(ingredients,step.ingredient_ids,inputs));
        if(inputs.length) step.prepared_ids=inputs.map(item=>item.id);
        else delete step.prepared_ids;
        if(usesSeconds) {
          step.duration_seconds=duration;
          delete step.duration;
        }
        return step;
      });
      const timing={advance_prep:advancePrep.checked,advance_prep_note:normalizeTemperatures(advancePrepNote.value.trim())};
      if(estimateCookTime) {
        const minutes=totalStepMinutes(steps.filter(step=>!isAdvanceWait(step,timing)));
        cookTime.value=String(minutes||"");
      }
      const draft=CookbookSettings.normalizeRecipe({
        ...recipe,
        title:titleInput.value.trim(),
        category:field("category"),
        origin:field("origin").trim(),
        cook_time:Number(cookTime.value),
        ...(field("servings") ? {servings:Number(field("servings"))} : {}),
        meat_type:field("meat-type"),
        pot_count:field("pot-count")===""?null:Number(field("pot-count")),
        imageEmoji:field("emoji").trim(),
        advance_prep:timing.advance_prep,
        spicy:spicy.checked,
        ingredients,
        steps
      });
      if(usesSeconds&&draft.schema_version<4) draft.schema_version=4;
      if(!field("servings")) delete draft.servings;
      if(timing.advance_prep) draft.cook_time_excludes_advance_wait=true;
      else delete draft.cook_time_excludes_advance_wait;
      if(timing.advance_prep&&timing.advance_prep_note) draft.advance_prep_note=timing.advance_prep_note;
      else delete draft.advance_prep_note;
      delete draft.human;
      return draft;
    }

    let savedDraft=JSON.stringify(readDraft());
    let savedPhotos=photos.snapshot();
    let wasDirty=false;
    function matchesDraft(draftKey,photoPaths) {
      const currentDraft=JSON.stringify(readDraft());
      if(photos.isBusy()||photos.hasPendingURL()) return false;
      const currentPhotos=photos.snapshot();
      return currentPhotos.length===photoPaths.length &&
        currentPhotos.every((path,index)=>path===photoPaths[index]) &&
        currentDraft===draftKey;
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
    function updateIngredientPreview(input) {
      const row=input.closest(".ingredient-manager");
      const {name,meta}=ingredientPreview({
        name:row.querySelector(".ingredient-name").value,
        quantity:row.querySelector(".ingredient-quantity").value,
        section:row.querySelector(".ingredient-section").value
      });
      row.querySelector(".ingredient-summary-name").textContent=displayText(name);
      const summaryMeta=row.querySelector(".ingredient-summary-meta");
      summaryMeta.textContent=displayText(meta);
      summaryMeta.hidden=!meta;
      row.querySelector("[data-ingredient-drag]").setAttribute("aria-label",`Reorder ${displayText(name)}`);
    }

    cancelButton.addEventListener("click",()=>onCancel?.());
    form.addEventListener("input",event=>{
      const input=event.target;
      if(input===titleInput) updateEditorTitle();
      if(input===cookTime) estimateCookTime=false;
      if(input.matches(".ingredient-section,.step-section")) {
        sectionEdits.add(input);
        updateSectionTitles();
      }
      if(input.matches(".ingredient-name,.ingredient-quantity,.ingredient-section")) updateIngredientPreview(input);
      if(input.matches(".step-action")) {
        input.closest(".step-row").querySelector(".step-summary-action").innerHTML=stepPreview(input.value);
      }
      if(input.matches(".step-duration-minutes,.step-duration-seconds")) {
        const row=input.closest(".step-row");
        const time=formatStepDuration(readStepTimer(row));
        const duration=row.querySelector(".step-summary-duration");
        duration.textContent=time;
        duration.hidden=!time;
      }
      if(input.matches(".ingredient-name") && input.value.trim().toUpperCase()==="ING") {
        openSelector([],true,ids=>{
          const names=ids.map(id=>ingredientName([],id));
          input.value=names.join(", ");
          updateIngredientPreview(input);
          updateDraftState();
        });
      }
      updateDraftState();
    });
    form.addEventListener("change",updateDraftState);
    bindRowReordering(ingredientManager,{rowSelector:".ingredient-manager",handleSelector:"[data-ingredient-drag]"},row=>{
      const rows=[...ingredientManager.querySelectorAll(".ingredient-manager")];
      const name=row.querySelector(".ingredient-summary-name").textContent;
      reorderStatus.textContent=`${name} moved to position ${rows.indexOf(row)+1} of ${rows.length}.`;
      updateSectionTitles();
      updateDraftState();
    });
    addIngredient.addEventListener("click",()=>{
      ingredientManager.insertAdjacentHTML("beforeend",ingredientManagerRow());
      ingredientManager.lastElementChild.querySelector(".ingredient-name").focus();
      updateSectionTitles();
      updateDraftState();
    });
    addStep.addEventListener("click",()=>{
      stepBuilder.insertAdjacentHTML("beforeend",stepRow());
      stepBuilder.lastElementChild.querySelector(".step-action").focus();
      updateSectionTitles();
      updateDraftState();
    });
    form.addEventListener("click",event=>{
      const remove=event.target.closest("[data-remove-row]");
      if(!remove) return;
      const row=remove.closest(".ingredient-manager,.step-row");
      const ingredient=row.matches(".ingredient-manager");
      const message=ingredient?"Remove this ingredient from the recipe?":"Remove this step from the recipe?";
      const output=ingredient?"":sectionName(row.querySelector(".step-prepares").value);
      if(!confirm(output?`${message} Later steps will also lose their links to ${displayText(output)}.`:message)) return;
      const neighbor=row.nextElementSibling||row.previousElementSibling;
      row.remove();
      updateSectionTitles();
      updateDraftState();
      const summary=neighbor?.querySelector(ingredient?".ingredient-disclosure-summary":".step-disclosure-summary");
      const focus=summary||(ingredient?addIngredient:addStep);
      focus.focus();
    });
    stepBuilder.addEventListener("click",event=>{
      const button=event.target.closest(".step-ingredients");
      if(!button||!form.isConnected)return;
      const {ingredients,steps}=readDraft();
      const rows=[...ingredientManager.querySelectorAll(".ingredient-manager")];
      const stepRows=[...stepBuilder.querySelectorAll(".step-row")];
      const index=stepRows.findIndex(row=>row.querySelector(".step-ingredients")===button);
      const step=steps[index];
      const prepared=[...preparedComponents(steps.slice(0,index)).values()];
      openStepSelector(ingredients,step.ingredient_ids,prepared,step.prepared_ids,button,(ids,selectedPreparedIds)=>{
        if(!form.isConnected||!button.isConnected) return;
        const selected=new Set(ids);
        ingredients.forEach((ingredient,index)=>{
          const ingredientKey=ingredient.id??ingredientId(ingredient.name);
          if(selected.has(ingredientKey)&&rows[index].isConnected) rows[index].dataset.id=ingredientKey;
        });
        button.dataset.ids=ids.join(",");
        button.dataset.preparedIds=JSON.stringify(selectedPreparedIds);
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
          ...(contentVersion!==undefined&&{contentVersion}),
          ingredients:draft.ingredients.filter(ingredient=>ingredient.name),
          steps:draft.steps.filter(step=>step.action),
          image_paths:photoPaths
        };
        if(!out.spicy&&!savedSpicy) delete out.spicy;
        const isCurrent=()=>form.isConnected&&matchesDraft(draftKey,photoPaths);
        const saved=await onSave(out,isCurrent,editingId);
        if(saved===true||saved?.id) {
          id=saved.id||id;
          editingId=id;
          contentVersion=saved.contentVersion??contentVersion;
          estimateCookTime=false;
          savedSpicy=draft.spicy;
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
  return {deleteIcon,renderEditor,renderEditorActions,bindEditor,bindSaveFeedback,bindRowReordering,openSelector,escapeHtml,displayText,escapeDisplayText,recipeId,ingredientId,ingredientName,ingredientTerms,permanentIngredients,stepIngredients,preparedComponents,stepPreparedInputs,stepOutput,stepStageLabel,stepDurationSeconds,formatStepDuration,recipeCookMinutes,stepInstruction,normalizeTemperatures,hasTemperatures,highlightRecipeText,highlightIngredients,mentionedIngredients,sectionName,sectionGroups,meatTypes};
})();
