// One entry per dish. All indices, ingredient references and schedule links are
// local to that entry. A timer outside a recipe is addressed by (key, index).
const CookSession = (() => {
  function dishServings(recipe,servings) {
    return RecipeUnits.servingCount(recipe.servings)&&(RecipeUnits.servingCount(servings)||RecipeUnits.recipeServings(recipe));
  }
  function addedServings(meal,recipe,servings) {
    return dishServings(recipe,meal.dishes[0]?.servings??servings);
  }
  function createDish(key,source,servings) {
    // Pin cooking data for the duration of a meal. Never persist photos or account fields.
    const {id,title,imageEmoji,ingredients,steps:instructions,servings:base,schema_version,advance_prep,advance_prep_note,cook_time}=source;
    const recipe=JSON.parse(JSON.stringify({id,title,imageEmoji,ingredients:Array.isArray(ingredients)?ingredients:[],
      steps:Array.isArray(instructions)?instructions:[],
      servings:base,schema_version,advance_prep,advance_prep_note,cook_time}));
    const steps=recipe.steps.filter(Boolean);
    let plan=null;
    if(schema_version===RecipeSchedule.scheduleVersion) {
      try { plan=RecipeSchedule.plan(recipe); }
      catch { /* Invalid stored plans can still be followed in written order. */ }
    }
    return {
      key,recipe,servings,
      steps,plan,stepIndexes:new Map(plan?.map(({id},index)=>[id,index+1])),
      components:Forms.preparedComponents(steps),index:0,prepared:new Set(),
      early:earlyStart(recipe,plan),deferred:null,completed:new Set(),resumeIndex:0,overlap:null,
      timers:new Map(),recorded:false,finished:false
    };
  }
  function scale(dish) {
    return dish.servings?dish.servings/dish.recipe.servings:1;
  }
  function add(meal,recipe,servings) {
    if(meal.dishes.some(dish=>dish.recipe.id===recipe.id)) return;
    const dish=createDish(meal.nextKey++,recipe,addedServings(meal,recipe,servings));
    meal.dishes.push(dish);
    return dish;
  }
  function create(selections) {
    const meal={dishes:[],nextKey:1,overview:selections.length>1};
    for(const {recipe,servings} of selections) add(meal,recipe,servings);
    return meal;
  }
  function ready(dish,index) {
    const entry=dish.plan[index-1];
    return !dish.completed.has(index)&&entry.after.every(id=>dish.completed.has(dish.stepIndexes.get(id)));
  }
  function ingredientPrepNote(ingredient) {
    return typeof ingredient?.prep==="string"?ingredient.prep.trim():"";
  }
  function prepWindow(count) {
    return count*300+120;
  }
  function earlyStart(recipe,plan) {
    if(!plan||recipe.advance_prep||!Array.isArray(recipe.ingredients)) return null;
    const host=plan.find(entry=>entry.timing==="hands-off");
    if(!host||host.index>2||host.step.duration_seconds<15*60||
      plan.slice(0,host.index).some(entry=>entry.step.duration_seconds)) return null;
    // Leave the cook free to handle the return immediately, even if prep takes much longer.
    const check=plan[host.index+1];
    if(check?.timing!=="hands-on"||check.step.duration_seconds||!check.after.includes(host.id)) return null;
    const first=plan.slice(0,check.index+1);
    const linked=new Set(first.flatMap(({step})=>Forms.stepIngredients(step,recipe.ingredients).map(item=>item.ingredient)));
    const needed=Forms.mentionedIngredients(first.map(({step})=>step.action).join("\n"),recipe.ingredients,linked);
    const later=new Set(plan.slice(check.index+1).flatMap(({step})=>step.ingredient_ids||[]));
    const required=[],optional=[];
    // Only defer simple, interruptible knife work with a known later use. Reserve
    // five minutes per item plus two to switch back. Unknown prep stays up front.
    const simplePrep=/^(?:(?:finely|roughly|thinly|coarsely) )?(?:chop(?:ped)?|sliced?|diced?|grated?|shred(?:ded)?|minced?|peel(?:ed)?|zest(?:ed)?)\.?$/i;
    recipe.ingredients.forEach((ingredient,index)=>{
      const prep=ingredientPrepNote(ingredient);
      if(!prep) return;
      if(!needed.has(ingredient)&&later.has(ingredient.id)&&simplePrep.test(prep)&&
        prepWindow(optional.length+1)<=host.step.duration_seconds) optional.push(index);
      else required.push(index);
    });
    return optional.length?{wait:host.index+1,required,optional}:null;
  }

  function secondsLeft(timer,now=Date.now()) {
    const elapsed=timer.startedAt===null?0:Math.max(0,now-timer.startedAt)/1000;
    return Math.max(0,timer.remaining-elapsed);
  }
  // A local Meanwhile offer must also fit before another dish needs attention.
  // Only an explicit hands-off wait can contribute free time.
  function workWindow(meal,active,host,now) {
    let remaining=secondsLeft(host,now);
    for(const dish of meal.dishes) {
      if(dish===active) continue;
      for(const [index,timer] of dish.timers) {
        if(timer.finished) return 0;
        if(timer.startedAt===null) continue;
        if(dish.plan?.[index-1]?.timing!=="hands-off") return 0;
        remaining=Math.min(remaining,secondsLeft(timer,now));
      }
    }
    return remaining;
  }
  // Calculate from timestamps, including time spent suspended or away from the tab.
  function timeline(meal,now) {
    const entries=[];
    for(const dish of meal.dishes) {
      for(const [index,timer] of dish.timers) {
        const remaining=secondsLeft(timer,now);
        const expired=timer.startedAt!==null&&remaining===0;
        if(expired) Object.assign(timer,{startedAt:null,remaining:0,finished:true,alert:true});
        if(timer.startedAt!==null||timer.paused||timer.finished) entries.push({dish,index,timer,remaining,expired});
      }
    }
    return entries.sort((a,b)=>Number(b.timer.finished)-Number(a.timer.finished)||
      Number(a.timer.startedAt===null)-Number(b.timer.startedAt===null)||a.remaining-b.remaining);
  }

  // Keep the tab's unfinished meal separate from synced shopping lists and plans.
  const storageKey=scope=>"lecoookboook.cooking.v1."+scope;
  function save(scope,meal,active) {
    const dishes=meal.dishes.map(({key,recipe,servings,index,prepared,deferred,completed,resumeIndex,overlap,timers,recorded,finished})=>({
      key,recipe,servings,index,prepared:[...prepared],deferred,completed:[...completed],resumeIndex,overlap,
      timers:[...timers],recorded,finished
    }));
    sessionStorage.setItem(storageKey(scope),JSON.stringify({dishes,active:active.key,overview:meal.overview,anchor:meal.anchor}));
  }
  function discard(scope) {
    try { sessionStorage.removeItem(storageKey(scope)); } catch {}
  }
  function read(scope) {
    try {
      const data=JSON.parse(sessionStorage.getItem(storageKey(scope)));
      if(!Array.isArray(data?.dishes)||!data.dishes.length||typeof data.anchor!=="string") return null;
      const keys=new Set();
      for(const dish of data.dishes) {
        if(!Number.isSafeInteger(dish.key)||dish.key<1||keys.has(dish.key)||typeof dish.recipe.id!=="string") return null;
        keys.add(dish.key);
        const step=n=>Number.isInteger(n)&&n>=1&&n<=dish.recipe.steps.length;
        const item=n=>Number.isInteger(n)&&n>=0&&n<dish.recipe.ingredients.length;
        if(!Array.isArray(dish.recipe.steps)||!Array.isArray(dish.recipe.ingredients)||
          ![dish.index,dish.resumeIndex].every(n=>n===0||n===-1&&dish.deferred||step(n))||
          !dish.completed.every(step)||!dish.prepared.every(item)||
          (dish.deferred&&!dish.deferred.every(item))||
          (dish.overlap&&(!step(dish.overlap.wait)||!(step(dish.overlap.side)||dish.overlap.side===-1)))||
          !dish.timers.every(([i,t])=>step(i)&&Number.isFinite(t.remaining)&&(t.startedAt===null||Number.isFinite(t.startedAt)))) return null;
      }
      return keys.has(data.active)?data:null;
    } catch { return null; }
  }
  function restore(data) {
    const dishes=data.dishes.map(saved=>{
      const {key,recipe,servings,index,deferred,resumeIndex,overlap,recorded,finished}=saved;
      return {...createDish(key,recipe,dishServings(recipe,servings)),index,deferred,resumeIndex,overlap,recorded,finished,
        prepared:new Set(saved.prepared),completed:new Set(saved.completed),timers:new Map(saved.timers)};
    });
    return {dishes,overview:data.overview===true,nextKey:Math.max(...dishes.map(d=>d.key))+1};
  }
  return {create,add,addedServings,scale,ready,ingredientPrepNote,prepWindow,secondsLeft,workWindow,timeline,save,read,restore,discard};
})();
