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
    const {id,title,imageEmoji,ingredients,steps:instructions,servings:base,yield_count,schema_version,advance_prep,advance_prep_note,cook_time}=source;
    const recipe=JSON.parse(JSON.stringify({id,title,imageEmoji,ingredients:Array.isArray(ingredients)?ingredients:[],
      steps:Array.isArray(instructions)?instructions:[],
      servings:base,yield_count,schema_version,advance_prep,advance_prep_note,cook_time}));
    const steps=recipe.steps.filter(Boolean);
    const basePieces=RecipeSchedule.baseYield(recipe);
    let plan=null;
    if(schema_version===RecipeSchedule.scheduleVersion) {
      try { plan=RecipeSchedule.plan(recipe); }
      catch { /* Invalid stored plans can still be followed in written order. */ }
    }
    return {
      key,recipe,servings,basePieces,pieces:null,batchesDone:new Map(),
      steps,plan,stepIndexes:new Map(plan?.map(({id},index)=>[id,index+1])),
      components:Forms.preparedComponents(steps),index:0,prepared:new Set(),
      early:earlyStart(recipe,plan),deferred:null,completed:new Set(),resumeIndex:0,overlap:null,
      timers:new Map(),recorded:false,finished:false
    };
  }
  function pieces(dish,servings=dish.servings) {
    return dish.basePieces&&RecipeSchedule.scaleCount(dish.basePieces,servings?servings/dish.recipe.servings:1);
  }
  function count(dish) {
    return dish.pieces??pieces(dish);
  }
  function scale(dish) {
    if(dish.pieces) return dish.pieces/dish.basePieces;
    return dish.servings?dish.servings/dish.recipe.servings:1;
  }
  function action(dish,index) {
    return RecipeSchedule.instruction(dish.steps[index-1],dish.recipe,count(dish),dish.basePieces);
  }
  function batch(dish,index) {
    const step=dish.steps[index-1];
    const pieces=count(dish);
    const total=Forms.stepDurationSeconds(step)?RecipeSchedule.batches(step,pieces):1;
    const done=Math.min(dish.batchesDone.get(index)||0,total-1);
    const size=total>1?RecipeSchedule.batchSize(step):0;
    return {total,done,left:total-done,quantity:Math.min(size,pieces-done*size)};
  }
  function followsPortions(meal,dish) {
    return dish!==meal.dishes[0]&&dish.servings&&!dish.finished&&!dish.independent&&!dish.pieces;
  }
  function add(meal,recipe,servings) {
    if(meal.dishes.some(dish=>dish.recipe.id===recipe.id)) return;
    const dish=createDish(meal.nextKey++,recipe,addedServings(meal,recipe,servings));
    meal.dishes.push(dish);
    return dish;
  }
  function create(selections) {
    const meal={dishes:[],nextKey:1,overview:selections.length>1,trail:[],cursor:null};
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
  // A timer without a timing tag may include the food, oven temperature
  // or other setup between the cooking method and its duration.
  function isWait(dish,index) {
    const step=dish.steps[index-1];
    const seconds=Forms.stepDurationSeconds(step);
    if(!seconds) return false;
    if(step.timing) return step.timing==="hands-off";
    if(step.meanwhile||step.batch_size) return false;
    const action=String(step.action||"").trim();
    // A monitored action can come before the wait phrase, as in “Stir while simmering”.
    if(/\b(?:constantly|frequently|regularly|continuously|keep (?:an|a close) eye|stay with|watch\w*|monitor\w*|(?:not|never|don['’]t) leave)\b/i.test(action)||
      /\b(?:stir\w*|whisk\w*|turn(?:s|ing|ed)?|bast\w*|toss\w*|fry\w*|knead\w*)\b/i.test(action)) return false;
    if(/^(?:simmer|bake|roast|rest|chill|cool|freeze|proof)\b[^0-9,;.!?]*\.?$/i.test(action)&&
      !/\b(?:and|then|while|of)\b/i.test(action)) return true;
    const interval=action.match(/\b(?:simmer(?:ing)?(?! water)|bake|roast|rest(?! of)|chill|cool|freeze|proof|rise|in(?:to)? the oven)\b[^.;!?]{0,135}?\b(\d+)(?:\s*(?:[-–—]|to)\s*\d+)?\s*(min(?:ute)?s?|hours?|hrs?|h)\b/i);
    return Boolean(interval)&&Number(interval[1])*(/^h/i.test(interval[2])?3600:60)===seconds;
  }
  // A local Meanwhile offer must also fit before another dish needs attention.
  function workWindow(meal,active,host,now) {
    let remaining=secondsLeft(host,now);
    for(const dish of meal.dishes) {
      if(dish===active) continue;
      for(const [index,timer] of dish.timers) {
        if(timer.finished) return 0;
        if(timer.startedAt===null) continue;
        if(!isWait(dish,index)) return 0;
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

  // Record only screens the cook reached. A dish may advance internally
  // just before the guide opens a different dish. That step is still unseen.
  function visit(meal,dish) {
    if(meal.dishes.length<2||meal.overview||meal.cursor!==null) return;
    const index=dish.finished?null:dish.index;
    const last=meal.trail.at(-1);
    if(last?.key===dish.key&&last.index===index) return;
    meal.trail.push({key:dish.key,index});
  }
  function move(meal,direction) {
    const end=meal.trail.length-1;
    let position=(meal.cursor??end)+direction;
    // Pass over past rating pages. The live result remains reachable.
    while(position>=0&&position<end&&meal.trail[position].index===null) position+=direction;
    if(position<0||position>end) return null;
    meal.cursor=position===end?null:position;
    return meal.dishes.find(dish=>dish.key===meal.trail[position].key);
  }

  // Keep the tab's unfinished meal separate from synced shopping lists and plans.
  const storageKey=scope=>"lecoookboook.cooking.v1."+scope;
  function save(scope,meal,active) {
    const dishes=meal.dishes.map(({key,recipe,servings,independent,pieces,batchesDone,work,index,prepared,deferred,completed,resumeIndex,overlap,timers,recorded,sharedPending,finished})=>({
      key,recipe,servings,independent,pieces,batchesDone:[...batchesDone],work,index,prepared:[...prepared],deferred,completed:[...completed],resumeIndex,overlap,
      timers:[...timers],recorded,sharedPending,finished
    }));
    sessionStorage.setItem(storageKey(scope),JSON.stringify({dishes,active:active.key,overview:meal.overview,anchor:meal.anchor,trail:meal.trail,cursor:meal.cursor,interrupted:meal.interrupted}));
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
          (dish.pieces!=null&&(!RecipeUnits.servingCount(dish.pieces)||!RecipeSchedule.baseYield(dish.recipe)))||
          (dish.work&&(!step(dish.work.index)||!Number.isFinite(dish.work.elapsed)||dish.work.elapsed<0||
            (dish.work.start!==null&&!Number.isFinite(dish.work.start))))||
          (dish.batchesDone!=null&&!dish.batchesDone.every(([i,n])=>step(i)&&Number.isSafeInteger(n)&&n>=0))||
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
        // A reload cannot confirm an in-flight mark. Offer a retry without saving account details.
        sharedPending:recorded===true&&saved.sharedPending===true,
        independent:saved.independent??(servings!==data.dishes[0].servings),
        pieces:saved.pieces??null,batchesDone:new Map(saved.batchesDone),work:saved.work,
        prepared:new Set(saved.prepared),completed:new Set(saved.completed),timers:new Map(saved.timers)};
    });
    const trail=dishes.length>1&&Array.isArray(data.trail)?data.trail.filter(entry=>{
      const dish=dishes.find(item=>item.key===entry?.key);
      return dish&&(entry.index===null||Number.isInteger(entry.index)&&entry.index>=-1&&entry.index<=dish.steps.length);
    }):[];
    const cursor=Number.isInteger(data.cursor)&&data.cursor>=0&&data.cursor<trail.length-1&&
      trail[data.cursor].key===data.active&&trail[data.cursor].index!==null?data.cursor:null;
    const saved=data.interrupted;
    const interrupted=saved&&dishes.some(d=>d.key===saved.key&&!d.finished&&d.index===saved.index)&&
      dishes.some(d=>d.key===saved.waitKey&&d.timers.has(saved.waitIndex))?saved:null;
    return {dishes,trail,cursor,interrupted,overview:data.overview===true,nextKey:Math.max(...dishes.map(d=>d.key))+1};
  }
  return {create,add,addedServings,followsPortions,scale,pieces,count,action,batch,ready,ingredientPrepNote,prepWindow,secondsLeft,isWait,workWindow,timeline,visit,move,save,read,restore,discard};
})();
