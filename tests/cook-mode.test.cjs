const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const frontendSource=file=>readFileSync(join(__dirname,"..","frontend",file),"utf8");
const dependencies=["inventory.js","recipeUnits.js","recipeSchedule.js","forms.js"].map(frontendSource).join("\n");
const scheduling=[dependencies,...["cookSession.js","mealSchedule.js"].map(frontendSource)].join("\n");
const source=["shoppingList.js","cookSession.js","mealSchedule.js","cookMealView.js","timerAlerts.js","cookMode.js"].map(frontendSource).join("\n");

function cooking(durations=[5,2,0],options={}) {
  const elements=new Map(),rendered=new Set(),intervals=new Map();
  const storage=options.storage||new Map([["lecoookboook.settings.v1",JSON.stringify(options.settings||{})]]);
  const documentEvents=new Map(),toasts=[],timeouts=new Map();
  let intervalId=0,exits=0,markup="",now=1000;
  function node(tagName="div",attributes={},text="") {
    const listeners=new Map(),classes=new Set();
    return {
      tagName:tagName.toUpperCase(),style:{setProperty(key,value){this[key]=value;}},dataset:{},textContent:text,disabled:attributes.disabled!==undefined,hidden:false,
      setAttribute:(name,value)=>{attributes[name]=String(value);},
      getAttribute:name=>attributes[name]??null,
      querySelector:()=>null,
      classList:{toggle(name,force){if(force) classes.add(name);else classes.delete(name);}},
      focus(){this.focused=true;},
      addEventListener(type,listener){
        if(!listeners.has(type)) listeners.set(type,[]);
        listeners.get(type).push(listener);
      },
      fire(type,event={}) {for(const listener of listeners.get(type)||[]) listener({target:this,...event});},
      click(){if(!this.disabled&&!this.hidden) {this.fire("click");this.onclick?.();}},
      open:false,
      showModal(){assert.equal(this.tagName,"DIALOG");this.open=true;},
      close(){this.open=false;},
      remove(){for(const id of rendered) elements.delete(id);rendered.clear();}
    };
  }
  const app=node();
  app.insertAdjacentHTML=(position,html)=>{
    markup=html;
    for(const match of html.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*\bid="([^"]+)"[^>]*)>/gi)) {
      const attributes=Object.fromEntries(Array.from(match[2].matchAll(/([\w-]+)="([^"]*)"/g),item=>[item[1],item[2]]));
      if(/\sdisabled(?:\s|$)/.test(match[2])) attributes.disabled="";
      const text=html.slice(match.index+match[0].length).split("<")[0];
      elements.set(match[3],node(match[1],attributes,text));
      rendered.add(match[3]);
    }
  };
  elements.set("app",app);
  const document={
    hidden:options.hidden,documentElement:{},
    getElementById:id=>elements.get(id)??null,
    querySelector:selector=>selector===".prep-checklist"?elements.get("prep-checklist")??null:null,
    addEventListener(type,listener){documentEvents.set(type,listener);},
    removeEventListener(type,listener){if(documentEvents.get(type)===listener) documentEvents.delete(type);}
  };
  const {CookMode:api,Inventory,CookSession}=runInNewContext(dependencies+"\n"+source+"\n({CookMode,Inventory,CookSession});",{
    ...options.alertGlobals,document,navigator:{userActivation:{isActive:false},...options.navigator},
    Date:class extends Date {static now(){return now;}},
    AudioContext:options.AudioContext,sessionStorage:options.sessionStorage,
    App:{toast:message=>toasts.push(message)},
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>{options.beforeWrite?.();storage.set(key,value);}},
    setInterval(callback,delay){assert.equal(delay,1000);intervals.set(++intervalId,callback);return intervalId;},
    clearInterval:id=>intervals.delete(id),
    setTimeout(callback,delay){timeouts.set(callback,delay);return callback;},
    clearTimeout:id=>timeouts.delete(id)
  });
  const recipe={id:"pasta",ingredients:[{id:"garlic",name:"Garlic",prep:"Mince"}],steps:durations.map(duration=>({stage:"cook",action:"Cook the pasta",duration})),...options.recipe};
  function open(saved) {
    api.open(recipe,()=>{exits++;},options.onHelp,options.showRating,{
      catalog:()=>options.catalog||[],favourites:()=>options.favourites||{},scope:options.scope,saved,
      selections:options.selections,cookRecorder:options.cookRecorder
    });
  }
  open();
  function element(id){const value=elements.get(id);assert.ok(value,`Expected #${id} to be rendered`);return value;}
  return {
    api,recipe,intervals,element,documentEvents,toasts,timeouts,
    read:(scope=options.scope)=>CookSession.read(scope),
    reload(seconds=0){api.close();now+=seconds*1000;open(CookSession.read(options.scope));},
    cookCount:id=>Inventory.cookCount(id),
    choose(choice){element("meal-results").onclick({target:{closest:()=>({dataset:{choice}})}});},
    get html(){return markup;},
    count:()=>Inventory.cookCount(recipe.id),
    reopen:nextRecipe=>api.open(nextRecipe,()=>{exits++;}),
    click:id=>element(id).click(),
    key(key,options={}) {
      let prevented=false;
      documentEvents.get("keydown")?.({key,target:elements.get("cook-step-heading"),preventDefault(){prevented=true;},...options});
      return prevented;
    },
    text:()=>element("timer-text").textContent,
    tick(seconds=1){
      for(let second=0;second<seconds;second++) {
        now+=1000;
        for(const callback of [...intervals.values()]) callback();
      }
    },
    runTimeout(delay){
      const timeout=[...timeouts].find(([,ms])=>ms===delay);
      assert.ok(timeout,`Expected a timeout after ${delay} ms`);
      timeouts.delete(timeout[0]);
      now+=delay;
      timeout[0]();
    },
    returnAfter(seconds){now+=seconds*1000;documentEvents.get("visibilitychange")?.();},
    get exits(){return exits;}
  };
}

test("coooking Help describes the features of the open recipe",()=>{
  for(const durations of [[],[0],[5]]) {
    let features;
    const session=cooking(durations,{onHelp:value=>{features=value;}});
    session.click("cook-help");
    assert.equal(features.steps,durations.length>0);
    assert.equal(features.timers,durations[0]===5);
    assert.equal(features.early,false);
    assert.equal(features.parallel,false);
    assert.equal(features.awake,false);
  }
});

test("clicking the timer starts, pauses and resumes the same countdown",()=>{
  const session=cooking();
  session.click("cook-next");
  assert.equal(session.element("timer-toggle").tagName,"BUTTON");
  assert.equal(session.text(),"05:00");
  assert.equal(session.element("timer-toggle").getAttribute("aria-pressed"),"false");
  assert.equal(session.element("timer-toggle").getAttribute("aria-label"),"Start timer");
  session.click("timer-toggle");
  assert.equal(session.intervals.size,1);
  assert.equal(session.element("timer-toggle").getAttribute("aria-pressed"),"true");
  assert.equal(session.element("timer-toggle").getAttribute("aria-label"),"Pause timer");
  session.tick(3);
  assert.equal(session.text(),"04:57");
  session.click("timer-toggle");
  assert.equal(session.intervals.size,0);
  assert.equal(session.element("timer-toggle").getAttribute("aria-pressed"),"false");
  session.tick(10);
  assert.equal(session.text(),"04:57");
  session.click("timer-toggle");
  session.tick();
  assert.equal(session.text(),"04:56");
  assert.equal(session.intervals.size,1);
});

test("Back on the opening prep screen returns without marking the recipe as cooked",()=>{
  const session=cooking();
  assert.doesNotMatch(session.html,/id="cook-back"[^>]*disabled/);
  session.click("cook-back");
  assert.equal(session.exits,1);
  assert.equal(session.count(),0);
  assert.throws(()=>session.element("cooking-overlay"),/Expected #cooking-overlay/);
});

test("prep includes only nonempty prep notes and keeps original ingredient indices and checked items",()=>{
  const recipe={
    servings:2,
    ingredients:[
      {name:"Minced beef",quantity:"500 g"},
      {name:"Stock",quantity:"1 cup",prep:"  "},
      {name:"Onion",quantity:"1",prep:"  Chop finely.  "},
      {name:"Salt",quantity:"to taste",prep:null}
    ]
  };
  const before=JSON.stringify(recipe);
  const session=cooking([0],{recipe,settings:{defaultServings:4}});
  assert.match(session.html,/data-prep-item="2"/);
  assert.match(session.html,/Chop finely\./);
  assert.match(session.html,/class="prep-quantity">2<\/span>/);
  assert.doesNotMatch(session.html,/Minced beef|Stock|Salt|data-prep-item="[013]"/);
  session.element("prep-checklist").fire("change",{target:{dataset:{prepItem:"2"},checked:true}});
  session.click("cook-next");
  session.click("cook-back");
  assert.match(session.html,/data-prep-item="2" checked/);
  assert.equal(JSON.stringify(recipe),before);
});

test("empty prep opens the first step and Back leaves without recording a cook",()=>{
  const session=cooking([0,1],{recipe:{ingredients:[{name:"Rice",quantity:"100 g",prep:"  "}]}});
  assert.match(session.html,/Step 1 of 2/);
  assert.match(session.html,/progress-bar" style="width:50%/);
  assert.doesNotMatch(session.html,/Prepare ingredients/);
  session.click("cook-next");
  assert.equal(session.text(),"01:00");
  session.click("cook-back");
  assert.match(session.html,/Step 1 of 2/);
  session.click("cook-back");
  assert.equal(session.exits,1);
  assert.equal(session.count(),0);
});

test("scheduled recipes start without empty prep while advanced notices remain visible",()=>{
  const recipe={ingredients:[],schema_version:5,cook_time:1,steps:[
    {id:"boil",action:"Boil the water.",duration_seconds:60}
  ]};
  const session=cooking([],{recipe});
  assert.equal(session.text(),"01:00");
  session.click("cook-next");
  assert.match(session.html,/id="cook-rating"/);
  const advanced=cooking([],{recipe:{...recipe,advance_prep:true,advance_prep_note:"Soak overnight."}});
  assert.match(advanced.html.replace(/<[^>]+>/g,""),/Soak overnight/);
  advanced.click("cook-next");
  assert.equal(advanced.text(),"01:00");
  assert.match(cooking([],{recipe:{ingredients:[]}}).html,/No ingredient prep notes\./);
});

test("cooking prep retains section order and source indices while omitting groups without prep",()=>{
  const recipe={advance_prep:true,advance_prep_note:"Marinate <overnight> below 40°F.",ingredients:[
    {name:"Chicken",quantity:"500 g",section:"Marinade"},
    {name:"Onion",quantity:"1",prep:"Chop",section:"Sauce"},
    {name:"Rice",quantity:"200 g",prep:"Rinse",section:"Rice"},
    {name:"Garlic",quantity:"2 cloves",prep:"Mince",section:"Sauce"}
  ],steps:[
    {section:"Day <before>",stage:"prep",action:"Marinate",ingredient_ids:[],heat:"none",duration:0},
    {section:"Cooking today",stage:"cook",action:"COOK for 5 minutes, then stop COOKING. See the <book> or cookbook for precooking tips.",ingredient_ids:[],heat:"high",duration:5}
  ]};
  const before=JSON.stringify(recipe);
  const session=cooking([],{recipe});
  assert.deepEqual([...session.html.matchAll(/class="prep-section-heading"><h3>(.*?)<\/h3>/g)].map(match=>match[1]),["Sauce","Rice","Sauce"]);
  assert.deepEqual([...session.html.matchAll(/data-prep-item="(\d+)"/g)].map(match=>match[1]),["1","2","3"]);
  assert.match(session.html,/ Advanced prep<\/strong>/);
  assert.match(session.html,/Marinate &lt;<span class="time-mention">overnight<\/span>&gt; below <span class="temperature-mention">4°C<\/span>/);
  assert.doesNotMatch(session.html,/Chicken|Marinade/);
  session.element("prep-checklist").fire("change",{target:{dataset:{prepItem:"3"},checked:true}});
  session.click("cook-next");
  assert.match(session.html,/class="cook-section-title">Day &lt;before&gt;/);
  assert.match(session.html,/<p class="eyebrow">Prep<\/p>/);
  assert.doesNotMatch(session.html,/No heat/);
  session.click("cook-next");
  assert.match(session.html,/class="cook-section-title">Coooking today/);
  assert.match(session.html,/<p class="eyebrow">Coook<\/p>/);
  assert.match(session.html,/COOOK for <span class="time-mention">5 minutes<\/span>, then stop COOOKING\. See the &lt;boook&gt; or cookbook for precooking tips\./);
  assert.doesNotMatch(session.html,/high heat/);
  session.click("cook-back");
  session.click("cook-back");
  assert.match(session.html,/data-prep-item="3" checked/);
  assert.equal(JSON.stringify(recipe),before);
  assert.doesNotMatch(cooking([0]).html,/advance-prep-notice|prep-section-heading/);
});

test("the step's ingredient panel resolves IDs and scales and converts recipe amounts without changing recipes",()=>{
  const recipe={
    servings:2,
    ingredients:[
      {id:"flour-custom",name:"Plain flour",quantity:"1 cup"},
      {name:"Chicken Stock",quantity:"1 cup"},
      {id:"salt",name:"Salt",quantity:"1 tsp"},
      {id:"sauce",name:"Sauce <hot>",quantity:"to taste"},
      {id:"unused",name:"Unused carrots",quantity:"3"}
    ],
    steps:[{stage:"cook",action:"Mix <carefully>",ingredient_ids:["flour-custom","chicken-stock","salt","sauce","butter","flour-custom"],heat:"none",duration:0}]
  };
  const before=JSON.stringify(recipe);
  const session=cooking([],{recipe,settings:{defaultServings:4,defaultUnitSystem:"metric"}});
  assert.match(session.html,/class="cooking-body"/);
  assert.match(session.html,/class="step-ingredient-panel" aria-label="Ingredients for this step" tabindex="0">\s*<ul class="step-ingredient-list"/);
  assert.match(session.html,/Plain flour<\/span><strong class="step-ingredient-quantity">240 g/);
  assert.match(session.html,/Chicken Stock<\/span><strong class="step-ingredient-quantity">473 mL/);
  assert.match(session.html,/Salt<\/span><strong class="step-ingredient-quantity">2 tsp/);
  assert.match(session.html,/Sauce &lt;hot&gt;<\/span><strong class="step-ingredient-quantity">to taste/);
  assert.match(session.html,/<li><span>Butter<\/span><\/li>/);
  assert.match(session.html,/Mix &lt;carefully&gt;/);
  assert.equal((session.html.match(/Plain flour/g)||[]).length,1);
  assert.doesNotMatch(session.html,/Unused carrots|timer-toggle|class="step-ingredients"/);
  assert.equal(JSON.stringify(recipe),before);
});

test("the step ingredient rows show only the prep notes for their linked ingredients",()=>{
  const recipe={
    servings:2,
    ingredients:[
      {id:"oil-sauce",name:"Olive oil",quantity:"1 tbsp",section:"Sauce",prep:"Warm <covered> for 30 seconds."},
      {id:"oil-topping",name:"Olive oil",quantity:"2 tbsp",section:"Topping",prep:"Set aside for the topping."},
      {id:"oil-marinade",name:"Olive oil",quantity:"3 tbsp",section:"Marinade",prep:"Whisk into the marinade."},
      {id:"onion",name:"Onion",quantity:"1",prep:" \n "}
    ],
    steps:[{stage:"cook",action:"Combine the ingredients.",ingredient_ids:["oil-topping","oil-sauce","onion","butter"],duration_seconds:0}]
  };
  const before=JSON.stringify(recipe);
  const session=cooking([],{recipe,settings:{defaultServings:4,defaultUnitSystem:"metric"}});
  session.click("cook-next");
  const rows=[...session.html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map(([,row])=>row);
  assert.equal(rows.length,4);
  assert.match(rows[0],/Olive oil<\/span><strong class="step-ingredient-quantity">4 tbsp<\/strong>\s*<small class="step-ingredient-prep">Set aside for the topping\.<\/small>/);
  assert.match(rows[1],/Olive oil<\/span><strong class="step-ingredient-quantity">2 tbsp<\/strong>\s*<small class="step-ingredient-prep">Warm &lt;covered&gt; for <span class="time-mention">30 seconds<\/span>\.<\/small>/);
  assert.doesNotMatch(rows[2]+rows[3],/step-ingredient-prep/);
  assert.doesNotMatch(session.html,/Whisk into the marinade/);
  assert.equal(JSON.stringify(recipe),before);
});

test("a prepared component replaces its raw inputs in a later cooking step",()=>{
  const recipe={
    ingredients:[
      {id:"lemon",name:"Lemon juice",quantity:"2 tbsp",prep:"Juice the lemon."},
      {id:"soy",name:"Soy sauce",quantity:"1 tbsp"},
      {id:"rice",name:"Rice",quantity:"200 g"}
    ],
    steps:[
      {
        action:"Whisk the lemon juice and soy sauce to make Lemon & Soy Dressing. Set aside a bowl for the crispy topping.",
        ingredient_ids:["lemon","soy"],
        produces:{id:"dressing",name:"Lemon & Soy Dressing"},
        prepared_ids:["topping"]
      },
      {action:"Pour the Lemon & Soy Dressing over the rice.",ingredient_ids:["rice"],prepared_ids:["dressing"]},
      {action:"Make the crispy topping.",produces:{id:"topping",name:"Crispy topping"}}
    ]
  };
  const session=cooking([],{recipe});
  assert.match(session.html,/Juice the lemon\./);
  assert.doesNotMatch(session.html,/Lemon &amp; Soy Dressing/);

  session.click("cook-next");
  assert.match(session.html,/<span class="cook-ingredient-mention">Lemon &amp; Soy Dressing<\/span>/);
  assert.match(session.html.replace(/<[^>]*>/g,""),/Makes\s+Lemon &amp; Soy Dressing/);
  assert.match(session.html,/Lemon juice<\/span><strong class="step-ingredient-quantity">2 tbsp/);
  assert.match(session.html,/Soy sauce<\/span><strong class="step-ingredient-quantity">1 tbsp/);
  assert.doesNotMatch(session.html,/Crispy topping|class="cook-ingredient-mention">crispy topping/);

  session.click("cook-next");
  assert.match(session.html,/<span class="cook-ingredient-mention">Lemon &amp; Soy Dressing<\/span>/);
  const panel=session.html.match(/<section class="step-ingredient-panel"[^>]*>([\s\S]*?)<\/section>/)[1];
  assert.match(panel,/Lemon &amp; Soy Dressing/);
  assert.match(panel.replace(/<[^>]*>/g,""),/Prepared in\s+step 1/);
  assert.match(panel,/Rice<\/span><strong class="step-ingredient-quantity">200 g/);
  assert.doesNotMatch(panel,/Lemon juice|Soy sauce|2 tbsp|1 tbsp/);
});

test("recipe ingredient mentions highlight whole names while preserving instruction text",()=>{
  const action="Fold the RED ONIONS into the tomato and crème fraîche.\nAdd sauce (hot) & mild <gently> with salt. Keep the salted Olive Oil separate; the red onion stays raw.";
  const ingredients=[
    {id:"red-onion",name:"Red Onion"},{id:"onion",name:"Onion"},
    {id:"tomatoes",name:"Tomatoes"},{id:"creme",name:"Crème Fraîche"},
    {id:"sauce",name:"Sauce (hot) & mild"},{id:"salt",name:"Salt"},
    {id:"oil",name:"Olive Oil"}
  ];
  const steps=[{stage:"cook",action,ingredient_ids:["red-onion","onion","tomatoes","creme","sauce","salt","salt"]}];
  const session=cooking([],{recipe:{ingredients,steps}});
  const heading=session.html.match(/<h2 class="cook-step-instruction"[^>]*>([\s\S]*?)<\/h2>/)[1];
  assert.deepEqual([...heading.matchAll(/class="cook-ingredient-mention">([^<]+)<\/span>/g)].map(match=>match[1]),[
    "RED ONIONS","tomato","crème fraîche","sauce (hot) &amp; mild","salt","Olive Oil","red onion"
  ]);
  assert.equal(heading.replace(/<\/?span[^>]*>/g,""),action.replace("&","&amp;").replace("<gently>","&lt;gently&gt;"));
});

test("recipe text highlights whole temperature and time phrases while leaving quantities plain",()=>{
  const highlight=runInNewContext(dependencies+"\nForms.highlightRecipeText;");
  const temperatures=["180°C","90℃","180 C","180 degrees Celsius","180–200°C","−18.5°C","-4 C","+37,5°C","180 to 200 °C","60°"];
  const durations=["30 seconds","1 hour 30 minutes","5–7 min","5 min–7 min","1 1/2 hours","½ hr","overnight","30-second","15-minute","3h","30s","1h30s"];
  const quantities="Use 350 g, 5 mL, 10 m of string, 12 C water, 1 C milk, and 1/2 C stock. Skip X180°C, 90°CelsiusExtra and 180CF.";
  const text=`Set <oven> to ${temperatures.join(", ")}.\n${durations.join(" then ")}. ${quantities}`;
  const html=highlight(text);
  assert.deepEqual([...html.matchAll(/class="temperature-mention">([^<]+)<\/span>/g)].map(match=>match[1]),temperatures);
  assert.deepEqual([...html.matchAll(/class="time-mention">([^<]+)<\/span>/g)].map(match=>match[1]),durations);
  assert.equal(html.replace(/<\/?span[^>]*>/g,""),text.replace("<oven>","&lt;oven&gt;"));
});

test("Fahrenheit conversion retains source Celsius equivalents and distinct oven settings",()=>{
  const normalize=runInNewContext(dependencies+"\nForms.normalizeTemperatures;");
  for(const [text,expected] of [
    ["350°F","177°C"],["-4°F","-20°C"],["101.3 °F","39°C"],["32.9F","1°C"],
    ["350–400 °F","177–204°C"],["325°F -350°F","163°C -177°C"],["-4 to 14 °F","-20 to -10°C"],
    ["350°F (180°C)","180°C"],["180 °C / 350°F","180 °C"],["350°F/180°C","180°C"],
    ["350 degrees Fahrenheit (180 degrees Celsius)","180 degrees Celsius"],
    ["350℉","177°C"],["50 ° F","10°C"],["180–200°C / 350–400°F","180–200°C"],
    ["200°C/400°F (180°C/350°F fan)","200°C (180°C fan)"],
    ["180°C fan / 350°F conventional","180°C fan / 177°C conventional"],
    ["350°F or 180°C fan","177°C or 180°C fan"],
    ["350°F (170°C)","177°C (170°C)"],
    ["Rotate 90° and set the oven to 180 C.","Rotate 90° and set the oven to 180 C."]
  ]) {
    assert.equal(normalize(text),expected,text);
    assert.equal(normalize(expected),expected,expected);
  }
});

test("slash-separated equivalents share an oven setting when displayed in Fahrenheit",()=>{
  const highlight=runInNewContext(dependencies+"\nForms.highlightRecipeText;");
  const html=highlight("Bake at 200°C/400°F (180°C/350°F fan).","imperial");
  assert.equal(html,'Bake at <span class="temperature-mention">400°F</span> (<span class="temperature-mention">350°F</span> fan).');
});

test("degree temperatures are highlighted while explicit rotation angles stay plain",()=>{
  const highlight=runInNewContext(dependencies+"\nForms.highlightRecipeText;");
  const text="Tilt the pan at a 45° angle. Turn the tray 180 degrees. Turn the oven up to 180 degrees. Rotate the lid when the pan reaches 90°C.";
  const html=highlight(text);
  assert.deepEqual([...html.matchAll(/class="temperature-mention">([^<]+)<\/span>/g)].map(match=>match[1]),["180 degrees","90°C"]);
  assert.equal(html.replace(/<\/?span[^>]*>/g,""),text);
});

test("cooking instructions highlight temperatures and times alongside ingredient tags",()=>{
  const recipe={
    ingredients:[{id:"sirloin",name:"Sirloin steak",tags:["steak","C"]}],
    steps:[{stage:"cook",action:"Cook the steak at 350°F for 30 seconds.",ingredient_ids:["sirloin"]}]
  };
  const session=cooking([],{recipe});
  assert.match(session.html,/Coook the <span class="cook-ingredient-mention">steak<\/span> at <span class="temperature-mention">177°C<\/span> for <span class="time-mention">30 seconds<\/span>\.<\/h2>/);
});

test("cooking prep and instructions use the current Imperial setting for temperatures",()=>{
  const recipe={
    advance_prep:true,advance_prep_note:"Chill below 4°C overnight.",
    ingredients:[{id:"butter",name:"Butter",prep:"Soften at 20–22°C for 5 minutes."}],
    steps:[{action:"Add the butter and bake at 200°C conventional or 180°C fan. Rotate the tray 90°.",ingredient_ids:["butter"]}]
  };
  const session=cooking([],{recipe,settings:{defaultUnitSystem:"imperial"}});
  assert.match(session.html,/<span class="temperature-mention">39°F<\/span> <span class="time-mention">overnight<\/span>/);
  assert.match(session.html,/<span class="temperature-mention">68–72°F<\/span> for <span class="time-mention">5 minutes<\/span>/);
  session.click("cook-next");
  assert.match(session.html,/<span class="temperature-mention">392°F<\/span> conventional or <span class="temperature-mention">356°F<\/span> fan\. Rotate the tray 90°\./);
  assert.match(session.html,/<span class="cook-ingredient-mention">butter<\/span>/);
  assert.match(session.html,/class="step-ingredient-prep">Soften at <span class="temperature-mention">68–72°F<\/span>/);
  assert.match(session.recipe.steps[0].action,/200°C conventional or 180°C fan/);
});

test("steps without links use recipe ingredients and legacy actions still include linked names",()=>{
  const ingredients=[{id:"flour",name:"Plain flour"},{id:"onion",name:"Onion"}];
  const steps=[
    {stage:"cook",action:"Dust with flour."},
    {action:"Add",ingredient_ids:["onion"]},
    {action:"Add the onion.\nCook until soft.",ingredient_ids:["onion"]}
  ];
  const session=cooking([],{recipe:{ingredients,steps}});
  assert.match(session.html,/Dust with <span class="cook-ingredient-mention">flour<\/span>\.<\/h2>/);
  session.click("cook-next");
  assert.match(session.html,/Add <span class="cook-ingredient-mention">Onion<\/span><\/h2>/);
  session.click("cook-next");
  assert.doesNotMatch(session.html,/<p class="eyebrow">/);
  assert.match(session.html,/Add the <span class="cook-ingredient-mention">onion<\/span>\.\nCoook until soft\.<\/h2>/);
});

test("ingredient tags and permanent names highlight alongside linked ingredients",()=>{
  const recipe={
    ingredients:[
      {id:"onion",name:"Onion",quantity:"1"},
      {id:"sirloin",name:"Sirloin steak",quantity:"500 g",tags:["beef","steak"]}
    ],
    steps:[{
      action:"Fry the onion with beef, steak, salt, and pepper. Keep salted peppercorns and beefstock separate. Finish with butter.",
      ingredient_ids:["onion","butter"]
    }]
  };
  const session=cooking([],{recipe});
  const matches=[...session.html.matchAll(/class="cook-ingredient-mention">([^<]+)<\/span>/g)].map(match=>match[1]);
  assert.deepEqual(matches,["onion","beef","steak","salt","pepper","butter"]);
  assert.match(session.html,/Onion<\/span><strong class="step-ingredient-quantity">1<\/strong>/);
  assert.match(session.html,/<li><span>Butter<\/span><\/li>/);
  assert.doesNotMatch(session.html,/Sirloin steak|500 g/);

  const cleared=cooking([],{recipe,settings:{permanentIngredients:[]}});
  const clearedMatches=[...cleared.html.matchAll(/class="cook-ingredient-mention">([^<]+)<\/span>/g)].map(match=>match[1]);
  assert.deepEqual(clearedMatches,["onion","beef","steak","butter"]);
});

function deferred() {
  let resolve,reject;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
  return {promise,resolve,reject};
}
function wakeLock() {
  let onRelease=()=>{};
  return {
    released:false,releases:0,
    addEventListener(type,listener) {assert.equal(type,"release");onRelease=listener;},
    async release() {this.releases++;this.released=true;onRelease();},
    externalRelease() {this.released=true;onRelease();}
  };
}
async function settle() {for(let turn=0;turn<5;turn++) await Promise.resolve();}

test("screen-awake control explains unsupported browsers and stays off",()=>{
  const session=cooking();
  const button=session.element("screen-toggle");
  assert.equal(button.dataset.state,"unavailable");
  assert.equal(button.disabled,true);
  assert.equal(button.getAttribute("aria-pressed"),"false");
  assert.match(button.getAttribute("title"),/browser cannot keep the screen awake/);
  assert.equal(session.element("screen-status").textContent,"Screen awake: Unavailable");
});

test("screen-awake status follows granted locks, manual toggles, step changes and external releases",async()=>{
  const request=deferred(),first=wakeLock(),second=wakeLock();
  let requests=0;
  const session=cooking([0],{navigator:{wakeLock:{request(type){assert.equal(type,"screen");return ++requests===1?request.promise:Promise.resolve(second);}}}});
  assert.equal(session.element("screen-toggle").dataset.state,"pending");
  assert.equal(session.element("screen-toggle").getAttribute("aria-pressed"),"false");
  request.resolve(first);
  await settle();
  assert.equal(session.element("screen-toggle").dataset.state,"on");
  assert.equal(session.element("screen-toggle").getAttribute("aria-pressed"),"true");
  assert.equal(session.element("screen-status").textContent,"Screen awake: On");
  assert.match(session.element("screen-toggle").getAttribute("title"),/Click to turn off/);
  session.click("cook-next");
  assert.equal(session.element("screen-toggle").dataset.state,"on");
  first.externalRelease();
  assert.equal(session.element("screen-toggle").dataset.state,"off");
  assert.equal(session.element("screen-toggle").getAttribute("aria-pressed"),"false");
  session.click("screen-toggle");
  await settle();
  assert.equal(session.element("screen-toggle").dataset.state,"on");
  session.click("screen-toggle");
  await settle();
  assert.equal(session.element("screen-toggle").dataset.state,"off");
  assert.equal(second.releases,1);
});

test("screen-awake request failures remain off and allow retry, including synchronous API errors",async()=>{
  const lock=wakeLock();
  let requests=0;
  const session=cooking([0],{navigator:{wakeLock:{request(){
    if(++requests===1) throw new Error("Unavailable now");
    if(requests===2) return Promise.reject(new Error("Denied"));
    return Promise.resolve(lock);
  }}}});
  assert.equal(session.element("screen-toggle").dataset.state,"error");
  session.click("screen-toggle");
  await settle();
  assert.equal(session.element("screen-toggle").dataset.state,"error");
  assert.equal(session.element("screen-toggle").getAttribute("aria-pressed"),"false");
  assert.match(session.element("screen-toggle").getAttribute("title"),/Click to try again/);
  session.click("screen-toggle");
  await settle();
  assert.equal(session.element("screen-toggle").dataset.state,"on");
  session.click("cook-back");
  await settle();
  assert.equal(lock.releases,1);
});

test("cancelling a pending wake lock releases a late grant without changing a newer lock",async()=>{
  const pending=deferred(),oldLock=wakeLock(),newLock=wakeLock();
  let requests=0;
  const session=cooking([0],{navigator:{wakeLock:{request:()=>++requests===1?pending.promise:Promise.resolve(newLock)}}});
  session.click("screen-toggle");
  assert.equal(session.element("screen-toggle").dataset.state,"off");
  session.click("screen-toggle");
  await settle();
  assert.equal(session.element("screen-toggle").dataset.state,"on");
  pending.resolve(oldLock);
  await settle();
  assert.equal(oldLock.releases,1);
  assert.equal(newLock.releases,0);
  assert.equal(session.element("screen-toggle").dataset.state,"on");
});

test("a failed wake-lock release keeps its actual On state and allows another attempt",async()=>{
  const pending=deferred(),lock=wakeLock();
  const release=lock.release.bind(lock);
  let attempts=0;
  lock.release=()=>++attempts===1?pending.promise:release();
  const session=cooking([0],{navigator:{wakeLock:{request:()=>Promise.resolve(lock)}}});
  await settle();
  session.click("screen-toggle");
  assert.equal(session.element("screen-toggle").dataset.state,"stopping");
  assert.equal(session.element("screen-toggle").getAttribute("aria-pressed"),"true");
  assert.equal(session.element("screen-toggle").disabled,true);
  pending.reject(new Error("Could not release"));
  await settle();
  assert.equal(session.element("screen-toggle").dataset.state,"on");
  assert.equal(session.element("screen-toggle").getAttribute("aria-pressed"),"true");
  assert.equal(session.element("screen-toggle").disabled,false);
  assert.match(session.element("screen-toggle").getAttribute("title"),/still on.*Click to try again/);
  session.click("screen-toggle");
  await settle();
  assert.equal(session.element("screen-toggle").dataset.state,"off");
  assert.equal(session.element("screen-toggle").getAttribute("aria-pressed"),"false");
});

test("exiting or replacing a session releases late grants without changing the new session",async()=>{
  const pending=deferred(),oldLock=wakeLock(),newLock=wakeLock();
  let requests=0;
  const session=cooking([0],{navigator:{wakeLock:{request:()=>++requests===1?pending.promise:Promise.resolve(newLock)}}});
  session.click("cook-back");
  session.reopen(session.recipe);
  await settle();
  assert.equal(session.element("screen-toggle").dataset.state,"on");
  pending.resolve(oldLock);
  await settle();
  assert.equal(oldLock.releases,1);
  assert.equal(session.element("screen-toggle").dataset.state,"on");
  session.api.close();
  await settle();
  assert.equal(newLock.releases,1);
});

function dragTimer(ui,turns,{prefix="",release="pointerup",pointerType="mouse"}={}) {
  const dial=ui.element(prefix+"timer-dial");
  const handle=ui.element(prefix+"timer-handle");
  dial.getBoundingClientRect=()=>({left:80,top:150,width:100,height:100});
  handle.setPointerCapture=id=>assert.equal(id,1);
  function pointer(turn) {
    const radians=turn*2*Math.PI;
    return {pointerId:1,pointerType,button:0,clientX:130+47*Math.sin(radians),clientY:200-47*Math.cos(radians)};
  }
  handle.onpointerdown(pointer(turns[0]));
  for(const turn of turns.slice(1)) handle.onpointermove(pointer(turn));
  handle["on"+release]({...pointer(turns.at(-1)),type:release});
}

test("an eight-minute dial adds a quarter turn, snaps back across the top and supports extra laps",()=>{
  const ui=cooking([8]);
  ui.click("cook-next");
  dragTimer(ui,[0,.25]);
  assert.equal(ui.text(),"10:00");
  assert.equal(ui.element("timer-dial").style["--arc"],"0.25turn");
  assert.equal(ui.element("timer-dial").dataset.lap,"extra");
  assert.equal(ui.element("timer-handle").getAttribute("aria-valuenow"),"600");
  assert.equal(ui.intervals.size,0);
  dragTimer(ui,[.25,0,-.08]);
  assert.equal(ui.text(),"07:30");
  dragTimer(ui,[-.0625,0,.25,.5,.75,1,1.25]);
  assert.equal(ui.text(),"18:00");
  assert.equal(ui.element("timer-dial").dataset.lap,"repeat");
  assert.equal(ui.recipe.steps[0].duration,8);
});

test("each distinct touch snap pulses once and briefly shows the difference from the recipe",()=>{
  const ticks=[],animations=[];
  const ui=cooking([8],{navigator:{vibrate:ms=>ticks.push(ms)}});
  ui.click("cook-next");
  for(const id of ["timer-ripple","timer-text"]) {
    ui.element(id).animate=()=>animations.push(id);
  }
  const label=ui.element("timer-change");
  dragTimer(ui,[0,.02,.06,.07,.125],{pointerType:"touch"});
  assert.deepEqual(ticks,[8,8]);
  assert.deepEqual(animations,["timer-ripple","timer-text","timer-ripple","timer-text"]);
  assert.equal(label.textContent,"+1:00");
  dragTimer(ui,[.125,0,-.0625]);
  assert.equal(label.textContent,"−0:30");
  assert.equal(ticks.length,2);
  assert.deepEqual([...ui.timeouts.values()].sort((a,b)=>a-b),[700,10000]);
  const [hide]=[...ui.timeouts].find(([,delay])=>delay===700);
  hide();
  assert.equal(label.textContent,"");
  assert.equal(ui.text(),"07:30");
  dragTimer(ui,[-.0625,0]);
  assert.equal(label.textContent,"Original");
  ui.click("timer-toggle");
  assert.equal(label.textContent,"");
  assert.deepEqual([...ui.timeouts.values()],[10000]);
  ui.tick(1);
  assert.equal(animations.length,10);
});

test("reduced motion keeps the dial difference without animation and cancellation clears it",()=>{
  const ui=cooking([8],{alertGlobals:{matchMedia:()=>({matches:true})}});
  ui.click("cook-next");
  for(const id of ["timer-ripple","timer-text"]) ui.element(id).animate=()=>assert.fail("Unexpected snap animation");
  dragTimer(ui,[0,.25]);
  assert.equal(ui.element("timer-change").textContent,"+2:00");
  dragTimer(ui,[.25,0],{release:"pointercancel"});
  assert.equal(ui.element("timer-change").textContent,"");
  assert.equal(ui.text(),"10:00");
  assert.deepEqual([...ui.timeouts.values()],[10000]);
});

test("cancelled drags leave the countdown running and releasing on zero stops it",()=>{
  const ui=cooking([2]);
  ui.click("cook-next");
  ui.click("timer-toggle");
  ui.tick(30);
  dragTimer(ui,[.75,1],{release:"pointercancel"});
  assert.equal(ui.text(),"01:30");
  dragTimer(ui,[.75,1]);
  ui.tick(30);
  assert.equal(ui.text(),"01:30");
  dragTimer(ui,[.75,.5,.25,0,-.25]);
  assert.equal(ui.text(),"00:00");
  assert.equal(ui.intervals.size,0);
  let prevented=false;
  ui.element("timer-handle").onkeydown({key:"ArrowUp",preventDefault(){prevented=true;}});
  assert.ok(prevented);
  assert.equal(ui.text(),"00:30");
  assert.equal(ui.intervals.size,0);
});

test("the background dial uses the selected step’s original duration and preserves the active countdown",()=>{
  const ui=pastaSession();
  ui.click("cook-meanwhile");
  ui.click("timer-toggle");
  ui.click("meal-timer-1-2");
  dragTimer(ui,[0,.25],{prefix:"background-"});
  assert.equal(ui.element("background-timer-change").textContent,"+2:30");
  assert.equal(ui.element("timer-change").textContent,"");
  ui.tick(5);
  assert.equal(ui.element("background-timer-text").textContent,"12:25");
  assert.equal(ui.text(),"01:55");
  ui.click("cook-timer-sheet-back");
  assert.equal(ui.element("meal-time-1-2").textContent,"12:25");
});

test("Undo reverses only the last adjustment and keeps elapsed time",()=>{
  const ui=cooking();
  ui.click("cook-next");
  assert.equal(ui.element("timer-undo").hidden,true);
  ui.click("timer-toggle");
  ui.click("timer-plus");
  ui.tick(2);
  ui.click("timer-minus-seconds");
  ui.tick(3);
  assert.equal(ui.element("timer-undo").hidden,false);
  ui.click("timer-undo");
  assert.equal(ui.text(),"05:55");
  assert.equal(ui.element("timer-undo").hidden,true);
  ui.tick();
  assert.equal(ui.text(),"05:54");
});

test("Undo expires after ten seconds even with the timer stopped",()=>{
  const ui=cooking([1]);
  ui.click("cook-next");
  ui.click("timer-minus");
  assert.equal(ui.element("timer-undo").hidden,false);
  const [expire]=[...ui.timeouts].find(([,delay])=>delay===10000);
  ui.tick(10);
  expire();
  assert.equal(ui.element("timer-undo").hidden,true);
  assert.equal(ui.text(),"00:00");
});

test("undoing a background dial edit leaves the current timer alone",()=>{
  const ui=pastaSession();
  ui.click("cook-meanwhile");
  ui.click("meal-timer-1-2");
  dragTimer(ui,[0,.25],{prefix:"background-"});
  ui.tick(3);
  ui.click("background-timer-undo");
  assert.equal(ui.element("background-timer-text").textContent,"09:57");
  assert.equal(ui.text(),"02:00");
});

test("minute adjustments preserve seconds and the running or paused state",()=>{
  const session=cooking();
  session.click("cook-next");
  session.click("timer-minus");
  assert.equal(session.text(),"04:00");
  assert.equal(session.intervals.size,0);
  session.click("timer-plus");
  assert.equal(session.text(),"05:00");
  assert.equal(session.intervals.size,0);
  session.click("timer-toggle");
  session.tick(7);
  session.click("timer-plus");
  assert.equal(session.text(),"05:53");
  assert.equal(session.intervals.size,1);
  session.click("timer-minus");
  assert.equal(session.text(),"04:53");
  session.tick();
  assert.equal(session.text(),"04:52");
  session.click("timer-toggle");
  session.click("timer-plus");
  session.tick(3);
  assert.equal(session.text(),"05:52");
  assert.equal(session.intervals.size,0);
  assert.equal(session.recipe.steps[0].duration,5);
});

test("subtracting to zero stops the timer and adding time keeps it paused",()=>{
  const session=cooking([1]);
  session.click("cook-next");
  session.click("timer-toggle");
  session.tick(3);
  session.click("timer-minus");
  assert.equal(session.text(),"00:00");
  assert.equal(session.intervals.size,0);
  assert.equal(session.element("timer-toggle").getAttribute("aria-pressed"),"false");
  session.click("timer-minus");
  assert.equal(session.text(),"00:00");
  session.click("timer-plus");
  assert.equal(session.text(),"01:00");
  assert.equal(session.intervals.size,0);
  session.click("timer-toggle");
  session.tick();
  assert.equal(session.text(),"00:59");
});

test("a completed countdown stops and clicking restarts with the recipe duration immediately",()=>{
  const session=cooking([1/60]);
  session.click("cook-next");
  assert.equal(session.text(),"00:01");
  session.click("timer-toggle");
  session.tick();
  assert.equal(session.text(),"00:00");
  assert.equal(session.intervals.size,0);
  assert.equal(session.element("timer-toggle").getAttribute("aria-label"),"Timer finished. Restart timer");
  assert.equal(session.element("timer-toggle").getAttribute("aria-pressed"),"false");
  session.click("timer-toggle");
  assert.equal(session.text(),"00:01");
  assert.equal(session.intervals.size,1);
});

function timerAudio() {
  const calls=[];
  class AudioContext {
    sampleRate=8000;
    state="suspended";
    destination={};
    constructor() { calls.push("open"); }
    async resume() { calls.push("resume");this.state="running"; }
    async close() { calls.push("close");this.state="closed"; }
    createBuffer(channels,length,sampleRate) {
      assert.equal(channels,1);
      assert.equal(sampleRate,this.sampleRate);
      const samples=new Float32Array(length);
      return {getChannelData:()=>samples};
    }
    createBufferSource() {
      const destination=this.destination;
      return {
        connect(node){assert.equal(node,destination);},
        start(){
          assert.equal(this.loop,true);
          assert.ok(this.buffer.getChannelData(0).some(sample=>sample!==0));
          calls.push("play");
        },
        stop(){calls.push("stop");},
        disconnect(){calls.push("disconnect");}
      };
    }
  }
  return {AudioContext,calls};
}

test("second-based steps support precise adjustments, alarms and restart",()=>{
  const audio=timerAudio();
  const step={action:"Whisk for 30 seconds",duration_seconds:30};
  const session=cooking([],{...audio,recipe:{steps:[step]}});
  session.click("cook-next");
  assert.equal(session.text(),"00:30");
  session.click("timer-minus-seconds");
  assert.equal(session.text(),"00:20");
  session.click("timer-plus-seconds");
  assert.equal(session.text(),"00:30");
  assert.equal(session.intervals.size,0);
  session.click("timer-toggle");
  session.tick(3);
  session.click("timer-minus-seconds");
  assert.equal(session.text(),"00:17");
  assert.equal(session.intervals.size,1);
  session.tick(16);
  assert.equal(session.text(),"00:01");
  assert.deepEqual(audio.calls,["open","resume"]);
  session.tick();
  assert.equal(session.text(),"00:00");
  assert.equal(session.intervals.size,0);
  assert.deepEqual(audio.calls,["open","resume","play"]);
  session.click("timer-toggle");
  assert.equal(session.text(),"00:30");
  assert.equal(session.intervals.size,1);
  assert.deepEqual(audio.calls,["open","resume","play","stop","disconnect"]);
  assert.equal(step.duration_seconds,30);
});

test("the countdown starts a repeated audible alarm only on expiry and lets the user silence it",()=>{
  const audio=timerAudio();
  const session=cooking([2/60],audio);
  session.click("cook-next");
  assert.match(session.html,/id="timer-alarm-stop" hidden/);
  assert.deepEqual(audio.calls,[]);
  session.click("timer-toggle");
  assert.deepEqual(audio.calls,["open","resume"]);
  session.tick();
  assert.deepEqual(audio.calls,["open","resume"]);
  session.tick();
  assert.deepEqual(audio.calls,["open","resume","play"]);
  assert.equal(session.element("timer-status").textContent,"Timer finished.");
  assert.equal(session.element("timer-action").textContent,"Finished");
  assert.equal(session.element("timer-alarm-stop").hidden,false);
  session.click("timer-alarm-stop");
  assert.deepEqual(audio.calls,["open","resume","play","stop","disconnect"]);
  assert.equal(session.element("timer-status").textContent,"");
  assert.equal(session.element("timer-alarm-stop").hidden,true);
  assert.equal(session.element("timer-toggle").focused,true);
  assert.equal(session.text(),"00:00");
  assert.equal(session.intervals.size,0);
});

test("advancing a step or exiting silences an active alarm and exiting releases its audio context",()=>{
  const audio=timerAudio();
  const session=cooking([1/60,1/60],audio);
  session.click("cook-next");
  session.click("timer-toggle");
  session.tick();
  session.click("cook-next");
  assert.deepEqual(audio.calls,["open","resume","play","stop","disconnect"]);
  assert.match(session.html,/id="timer-alarm-stop" hidden/);
  session.click("timer-toggle");
  session.tick();
  session.click("cook-close");
  session.click("cook-confirm-action");
  assert.deepEqual(audio.calls,["open","resume","play","stop","disconnect","play","stop","disconnect","close"]);
  assert.equal(session.intervals.size,0);
});

test("timer completion can be acknowledged even without browser audio",()=>{
  const session=cooking([1/60]);
  session.click("cook-next");
  session.click("timer-toggle");
  session.tick();
  assert.equal(session.element("timer-status").textContent,"Timer finished.");
  assert.equal(session.element("timer-alarm-stop").hidden,false);
  session.click("timer-alarm-stop");
  assert.equal(session.element("timer-alarm-stop").hidden,true);
  assert.equal(session.text(),"00:00");
});

test("written-order recipes keep running and paused timers across Next, Back and prep",()=>{
  const session=cooking();
  assert.equal(session.element("cook-step-heading").focused,true);
  session.click("cook-next");
  session.click("timer-plus");
  session.click("timer-toggle");
  session.tick();
  session.click("cook-next");
  assert.equal(session.intervals.size,1);
  assert.equal(session.text(),"02:00");
  assert.equal(session.element("meal-time-1-1").textContent,"05:59");
  session.click("timer-toggle");
  session.tick(5);
  session.click("timer-toggle");
  session.click("cook-back");
  assert.equal(session.text(),"05:54");
  assert.equal(session.element("timer-toggle").getAttribute("aria-pressed"),"true");
  assert.equal(session.element("meal-time-1-2").textContent,"Paused · 01:55");
  session.click("cook-back");
  session.tick(10);
  session.click("meal-timer-1-2");
  session.click("background-open");
  assert.equal(session.text(),"01:55");
  assert.equal(session.element("meal-time-1-1").textContent,"05:44");
  session.click("cook-next");
  session.click("cook-next");
  assert.equal(session.element("cook-confirm").open,true);
  assert.equal(session.count(),0);
  session.key("ArrowRight");
  assert.equal(session.intervals.size,0);
  assert.equal(session.count(),0);
  session.click("cook-record");
  assert.equal(session.count(),1);
  session.click("cook-next");
  assert.equal(session.exits,1);
});

test("the last page offers ratings and records at most one cook per session",()=>{
  let rating;
  const session=cooking([0],{recipe:{title:"Pasta"},showRating:node=>{ rating=node; }});
  session.click("cook-next");
  session.click("cook-next");
  assert.equal(session.exits,0);
  assert.equal(rating,session.element("cook-rating"));
  assert.equal(session.element("cook-record").textContent,"I cooked this");
  assert.match(session.element("cook-record-note").textContent,/browser counts how often/);
  assert.doesNotMatch(session.element("cook-record-note").textContent,/Neon/);
  assert.equal(session.element("cook-shared-retry").hidden,true);
  assert.equal(session.count(),0);
  session.click("cook-record");
  assert.equal(session.element("cook-record").textContent,"✓");
  assert.match(session.element("cook-count").textContent,/Cooked once/);
  session.click("cook-back");
  session.click("cook-next");
  assert.equal(session.element("cook-record").disabled,true);
  session.click("cook-record");
  assert.equal(session.count(),1);
  session.click("cook-next");
  session.reopen(session.recipe);
  session.click("cook-next");
  session.click("cook-next");
  session.click("cook-record");
  assert.match(session.element("cook-count").textContent,/Cooked 2 times/);
  assert.equal(session.count(),2);
});

test("finishing without recording is optional and a failed write can be retried",()=>{
  let full=true;
  const session=cooking([],{beforeWrite(){if(full) throw Error("full");}});
  session.click("cook-next");
  session.click("cook-next");
  assert.equal(session.exits,1);
  assert.equal(session.count(),0);
  session.reopen(session.recipe);
  session.click("cook-next");
  session.click("cook-record");
  assert.match(session.element("cook-count").textContent,/Could not save/);
  assert.equal(session.element("cook-record").disabled,false);
  full=false;
  session.click("cook-record");
  assert.equal(session.count(),1);
});

test("a failed shared mark can be retried after reload without another local cook or automatic send",async()=>{
  let account="cook@example.org";
  const first=Promise.withResolvers(),sends=[];
  const ui=dinner({selections:undefined,recipe:{id:"soup",steps:[]},cookRecorder:id=>account?{
    account,send(){sends.push([id,account]);return sends.length===1?first.promise:{peopleCooked:2};}
  }:null});
  ui.click("cook-next");
  assert.match(ui.element("cook-record-note").textContent,/cook@example.org.*recipe ID.*Google account ID.*time you first marked/);
  ui.click("cook-record");
  ui.click("cook-record");
  assert.equal(ui.cookCount("soup"),1);
  assert.equal(ui.read().dishes[0].sharedPending,true);
  assert.doesNotMatch(JSON.stringify(ui.read()),/cook@example.org/);
  assert.equal(ui.element("cook-shared-retry").hidden,true);
  first.reject(Error("Offline"));
  await new Promise(setImmediate);
  assert.match(ui.element("cook-shared-status").textContent,/unconfirmed/);
  assert.equal(ui.element("cook-shared-retry").hidden,false);
  account=null;
  ui.reload();
  assert.equal(ui.element("cook-record").disabled,true);
  assert.equal(ui.element("cook-shared-retry").hidden,true);
  assert.match(ui.element("cook-shared-status").textContent,/Sign in/);
  account="next@example.org";
  ui.api.refreshRecord();
  assert.match(ui.element("cook-record-note").textContent,/next@example.org/);
  assert.deepEqual(sends,[["soup","cook@example.org"]]);
  ui.click("cook-shared-retry");
  ui.click("cook-shared-retry");
  await new Promise(setImmediate);
  assert.deepEqual(sends,[["soup","cook@example.org"],["soup","next@example.org"]]);
  assert.equal(ui.cookCount("soup"),1);
  assert.match(ui.element("cook-count").textContent,/Cooked once/);
  assert.match(ui.element("cook-shared-status").textContent,/2 signed-in people/);
  assert.equal(ui.element("cook-shared-retry").hidden,true);
  assert.equal(ui.read().dishes[0].sharedPending,false);
  ui.reload();
  assert.equal(ui.element("cook-shared-retry").hidden,true);
});

test("a late shared cook response belongs only to its original dish",async()=>{
  const pending=Promise.withResolvers();
  const selections=["soup","salad"].map(id=>({recipe:{id,title:id,steps:[]}}));
  const ui=dinner({recipe:selections[0].recipe,selections,cookRecorder:id=>id==="soup"?
    {account:"cook@example.org",send:()=>pending.promise}:null});
  ui.click("dish-tab-1");
  ui.click("cook-next");
  ui.click("cook-record");
  ui.click("dish-tab-2");
  ui.click("cook-next");
  pending.resolve({peopleCooked:1});
  await new Promise(setImmediate);
  assert.equal(ui.element("cook-shared-status").hidden,true);
  assert.equal(ui.element("cook-record").disabled,false);
  assert.equal(ui.cookCount("salad"),0);
  ui.click("dish-tab-1");
  assert.match(ui.element("cook-shared-status").textContent,/1 signed-in person/);
  assert.equal(ui.cookCount("soup"),1);
});

test("exiting cooking confirms before clearing the active countdown",()=>{
  const session=cooking();
  session.click("cook-next");
  session.click("timer-toggle");
  session.click("cook-close");
  assert.equal(session.element("cook-confirm").open,true);
  session.key("ArrowDown");
  assert.equal(session.intervals.size,0);
  assert.equal(session.exits,1);
  assert.throws(()=>session.element("cooking-overlay"),/Expected #cooking-overlay/);
  session.tick(10);
});

test("arrow keys navigate from prep to Finish and leave browser shortcuts alone",()=>{
  const session=cooking([0,0]);
  for(const options of [{ctrlKey:true},{metaKey:true},{shiftKey:true},{altKey:true},
    {defaultPrevented:true},{isComposing:true},{target:{isContentEditable:true}},
    {target:{matches:()=>true}}]) assert.equal(session.key("ArrowRight",options),false);
  assert.equal(session.key("Enter"),false);
  assert.match(session.html,/Prepare ingredients/);
  assert.equal(session.key("ArrowRight"),true);
  assert.match(session.html,/Step 1 of 2/);
  session.key("ArrowDown");
  assert.match(session.html,/Step 2 of 2/);
  session.key("ArrowUp");
  assert.match(session.html,/Step 1 of 2/);
  session.key("ArrowLeft");
  assert.match(session.html,/Prepare ingredients/);
  session.key("ArrowDown");
  session.key("ArrowRight");
  session.key("ArrowDown");
  assert.equal(session.count(),0);
  session.click("cook-record");
  assert.equal(session.count(),1);
  session.key("ArrowRight");
  assert.equal(session.documentEvents.has("keydown"),false);
});

test("Space toggles only the current step timer and respects focused controls and dialogs",()=>{
  const session=cooking([2,0]);
  assert.equal(session.key(" "),false);
  session.key("ArrowRight");
  assert.equal(session.element("timer-toggle").getAttribute("aria-keyshortcuts"),"Space");
  for(const options of [{ctrlKey:true},{metaKey:true},{shiftKey:true},{altKey:true},
    {defaultPrevented:true},{isComposing:true},{target:session.element("timer-plus")},
    {target:session.element("cook-next")},{target:{isContentEditable:true}}]) {
    assert.equal(session.key(" ",options),false);
  }
  assert.equal(session.intervals.size,0);
  assert.equal(session.key(" "),true);
  assert.equal(session.key(" ",{repeat:true}),true);
  session.tick(3);
  assert.equal(session.text(),"01:57");
  session.key(" ");
  session.tick(5);
  assert.equal(session.text(),"01:57");
  session.key(" ");
  session.click("cook-close");
  assert.equal(session.element("cook-confirm").open,true);
  assert.equal(session.key(" "),false);
  session.key("ArrowLeft");
  session.key("ArrowRight");
  assert.equal(session.key(" "),false);
  session.tick();
  assert.equal(session.element("meal-time-1-1").textContent,"01:56");
});

test("Steps is a read-only overview from prep through the last step, with a single path to finish",()=>{
  const session=cooking([0,2,3,4]);
  for(let index=0;index<=4;index++) {
    assert.doesNotMatch(session.html,/id="cook-ahead"|id="cook-resume"/);
    const action=session.element("cook-next");
    assert.equal(action.textContent,index===0?"Next →":index===4?"Finish recipe":"Complete step");
    session.click("cook-steps");
    assert.equal(session.element("cook-steps-sheet").open,true);
    const html=session.element("cook-steps-sheet-body").innerHTML;
    assert.equal((html.match(/<details/g)||[]).length,4);
    assert.equal((html.match(/aria-current="step"/g)||[]).length,index?1:0);
    assert.match(html,/4 min/);
    assert.doesNotMatch(html,/<button/);
    for(const key of ["ArrowRight","ArrowDown","ArrowLeft","ArrowUp"," "]) assert.equal(session.key(key),false);
    assert.equal(session.element("cook-next"),action);
    assert.equal(session.element("cook-steps-sheet-back").textContent,index?`Back to step ${index}`:"Back to prep");
    session.click("cook-steps-sheet-back");
    assert.equal(session.element("cook-steps-sheet").open,false);
    assert.equal(action.disabled,false);
    assert.equal(session.count(),0);
    session.click("cook-next");
  }
  session.click("cook-record");
  assert.equal(session.count(),1);
});

test("a written-order timer interrupts Steps without changing the current step",()=>{
  const session=cooking([1,2]);
  session.click("cook-next");
  session.click("timer-toggle");
  session.click("cook-steps");
  session.tick(60);
  assert.equal(session.element("cook-steps-sheet").open,false);
  assert.equal(session.text(),"00:00");
  assert.equal(session.element("timer-alarm-stop").hidden,false);
  session.click("timer-alarm-stop");
  assert.equal(session.count(),0);
  assert.match(session.html,/Step 1 of 2/);
});

test("Add dish is labelled outside the compact menu throughout prep, including shared prep",()=>{
  const ui=dinner({selections:undefined});
  const visible=()=>{
    assert.match(ui.html,/<\/header>[\s\S]*<nav class="meal-bar"[\s\S]*id="meal-add"[^>]*>\+ Add dish<\/button>/);
    assert.equal(ui.html.match(/id="meal-add"/g).length,1);
  };
  visible();
  ui.click("meal-add");
  ui.choose(0);
  visible();
  ui.click("cook-next");
  assert.match(ui.html,/id="cook-tools"[\s\S]*id="meal-add"[\s\S]*<\/header>/);
  ui.click("meal-ingredients");
  visible();
  const direct=cooking([0,0],{recipe:{ingredients:[]}});
  assert.match(direct.html,/<\/header>[\s\S]*id="meal-add"/);
  direct.click("cook-next");
  assert.doesNotMatch(direct.html,/<\/header>[\s\S]*id="meal-add"/);
});

test("the compact header menu keeps keyboard navigation on hold until dismissed",()=>{
  const session=cooking([1]);
  session.click("cook-more");
  assert.equal(session.element("cook-more").getAttribute("aria-expanded"),"true");
  assert.equal(session.key("ArrowRight"),false);
  session.key("Escape");
  assert.equal(session.element("cook-more").getAttribute("aria-expanded"),"false");
  assert.equal(session.key("ArrowRight"),true);
  assert.equal(session.text(),"01:00");
});

function pastaSession(options={}) {
  const steps=[
    {id:"setup",action:"Set out the saucepan and skillet.",duration_seconds:0},
    {id:"boil",action:"Boil the pasta.",timing:"hands-off",duration_seconds:600},
    {id:"drain",action:"Check and drain the pasta.",duration_seconds:0},
    {id:"fry",action:"Fry the onions.",duration_seconds:120,after:["setup"],
      meanwhile:{step_id:"boil",minimum_seconds:240}},
    {id:"combine",action:"Toss the onions and pasta.",duration_seconds:0,after:["drain","fry"]}
  ];
  const session=cooking([],{...options,recipe:{schema_version:5,cook_time:16,steps,...options.recipe}});
  session.click("cook-next");
  session.click("cook-next");
  return session;
}

test("completed steps keep their timers accessible while moving back and forth",()=>{
  const ui=pastaSession();
  ui.click("cook-next");
  ui.click("cook-back");
  assert.equal(ui.text(),"10:00");
  ui.click("timer-toggle");
  ui.click("cook-back");
  ui.tick(5);
  ui.click("cook-next");
  assert.equal(ui.text(),"09:55");
  ui.click("cook-next");
  assert.match(ui.html,/Check and drain the pasta/);
  ui.click("meal-timer-1-2");
  ui.click("background-open");
  assert.equal(ui.text(),"09:55");
  ui.click("cook-next");
  assert.match(ui.html,/Check and drain the pasta/);
  ui.click("meal-timer-1-2");
  ui.click("background-finish");
  ui.click("cook-confirm-action");
  assert.equal(ui.intervals.size,0);
  ui.click("cook-back");
  assert.equal(ui.text(),"10:00");
});

function reusedCountdown(finalStep) {
  const recipe={id:"sauce",title:"Sauce",ingredients:[],schema_version:5,steps:[
    {id:"fry",action:"Fry the garlic",duration_seconds:60},
    {id:"finish",...finalStep}
  ]};
  const side={id:"rice",title:"Rice",steps:[{action:"Stir the rice",duration_seconds:180}]};
  const ui=dinner({selections:undefined,recipe,catalog:[side]});
  ui.click("cook-next");
  ui.click("cook-back");
  ui.click("timer-toggle");
  ui.click("cook-next");
  return ui;
}

test("finishing the last scheduled step confirms before stopping a reused countdown",()=>{
  const ui=reusedCountdown({action:"Serve",duration_seconds:0});
  ui.click("cook-next");
  assert.match(ui.element("cook-confirm-message").textContent,/other timers/);
  ui.click("cook-confirm-cancel");
  assert.deepEqual(Array.from(ui.read().dishes[0].completed),[1]);
  ui.tick(3);
  assert.equal(ui.element("meal-time-1-1").textContent,"00:57");
  ui.click("cook-next");
  ui.click("cook-confirm-action");
  assert.equal(ui.read().dishes[0].finished,true);
  assert.equal(ui.read().dishes[0].timers.length,0);
  assert.equal(ui.intervals.size,0);
});

test("the timer panel checks a scheduled dish's other timers and leaves a second dish running",()=>{
  const ui=reusedCountdown({action:"Whisk the sauce",duration_seconds:10});
  ui.click("timer-toggle");
  ui.click("meal-add");
  ui.choose(0);
  ui.click("dish-tab-2");
  ui.click("timer-toggle");
  ui.returnAfter(10);
  for(const action of ["cancel","action"]) {
    ui.click("meal-timer-1-2");
    ui.click("background-finish");
    assert.equal(ui.element("cook-confirm").open,true);
    assert.match(ui.element("cook-confirm-message").textContent,/other timers/);
    ui.click("cook-confirm-"+action);
    if(action==="cancel") {
      assert.equal(ui.read().dishes[0].timers.length,2);
      assert.equal(ui.read().dishes[0].finished,false);
    }
  }
  assert.equal(ui.read().active,2);
  assert.equal(ui.read().dishes[0].finished,true);
  assert.equal(ui.read().dishes[0].timers.length,0);
  ui.tick();
  assert.equal(ui.text(),"02:49");
});

test("ending a final scheduled wait early includes the reused timer in the warning",()=>{
  const ui=reusedCountdown({action:"Simmer",timing:"hands-off",duration_seconds:120});
  ui.click("meal-add");
  ui.choose(0);
  ui.click("dish-tab-1");
  ui.click("meal-end-wait");
  assert.match(ui.element("cook-confirm-message").textContent,/other timers/);
  ui.click("cook-confirm-cancel");
  ui.tick();
  assert.equal(ui.element("meal-time-1-1").textContent,"00:59");
});

test("a fresh forward arrow confirms a running step and reverse arrows cancel",()=>{
  const session=pastaSession();
  session.click("timer-toggle");
  for(const reverse of ["ArrowLeft","ArrowUp"]) {
    session.key("ArrowRight");
    assert.equal(session.element("cook-confirm").open,true);
    session.key("ArrowRight",{repeat:true});
    assert.equal(session.element("cook-confirm").open,true);
    session.key(reverse);
    assert.equal(session.element("cook-confirm").open,false);
    assert.match(session.html,/<h2[^>]+>Boil the pasta/);
  }
  session.key("ArrowDown");
  session.key("ArrowRight");
  assert.match(session.html,/<h2[^>]+>Check and drain/);
  assert.equal(session.intervals.size,0);
});

test("Meanwhile background controls adjust only the selected countdown",()=>{
  const session=pastaSession();
  session.click("cook-meanwhile");
  session.click("timer-toggle");
  session.tick(10);
  assert.equal(session.element("cook-timer-sheet").open,false);
  session.click("meal-timer-1-2");
  assert.equal(session.element("cook-timer-sheet").open,true);
  assert.equal(session.element("cook-timer-sheet-title").textContent,"Step 2");
  assert.equal(session.element("background-open").textContent,"Go to step 2");
  assert.equal(session.element("background-finish").textContent,"Finish step 2");
  assert.equal(session.element("cook-timer-sheet-back").textContent,"Resume step 4");
  assert.equal(session.key("ArrowRight"),false);
  assert.equal(session.key(" "),false);
  session.click("background-timer-toggle");
  session.click("background-timer-plus");
  session.click("background-timer-minus-seconds");
  session.tick(5);
  assert.equal(session.element("background-timer-text").textContent,"10:40");
  assert.equal(session.element("background-timer-action").textContent,"Start");
  assert.equal(session.text(),"01:45");
  session.click("background-timer-toggle");
  session.click("cook-timer-sheet-back");
  assert.equal(session.element("cook-timer-sheet").open,false);
  session.tick(10);
  session.click("meal-timer-1-2");
  session.click("background-open");
  assert.equal(session.text(),"10:30");
  assert.equal(session.element("meal-time-1-4").textContent,"01:35");
});

test("finishing an early background wait confirms before the immediate check and preserves the side timer",()=>{
  const ui=pastaSession();
  ui.click("cook-meanwhile");
  ui.click("timer-toggle");
  ui.tick(10);
  ui.click("meal-timer-1-2");
  ui.click("background-finish");
  assert.equal(ui.element("cook-confirm-title").textContent,"Finish step 2?");
  assert.match(ui.element("cook-confirm-message").textContent,/09:50/);
  ui.click("cook-confirm-cancel");
  ui.tick(5);
  assert.equal(ui.text(),"01:45");
  assert.equal(ui.element("meal-time-1-2").textContent,"09:45");
  ui.click("meal-timer-1-2");
  ui.click("background-finish");
  ui.click("cook-confirm-action");
  assert.match(ui.html,/<h2[^>]+>Check and drain/);
  assert.equal(ui.element("meal-time-1-4").textContent,"01:45");
  ui.click("cook-next");
  assert.match(ui.html,/<h2[^>]+>Fry the onions/);
  assert.equal(ui.text(),"01:45");
  ui.tick(105);
  ui.click("cook-next");
  assert.match(ui.html,/<h2[^>]+>Toss the onions/);
});

test("finishing an expired Meanwhile task leaves the original wait running",()=>{
  const ui=pastaSession();
  ui.click("cook-meanwhile");
  ui.click("timer-toggle");
  ui.click("meal-timer-1-2");
  ui.click("background-open");
  ui.returnAfter(120);
  ui.click("meal-timer-1-4");
  ui.click("background-finish");
  assert.equal(ui.element("cook-confirm").open,false);
  assert.equal(ui.element("cook-due").hidden,true);
  assert.equal(ui.text(),"08:00");
  ui.returnAfter(480);
  ui.click("cook-next");
  ui.click("cook-next");
  assert.match(ui.html,/<h2[^>]+>Toss the onions/);
});

test("finishing an earlier written-order countdown does not rewind the current step",()=>{
  const ui=cooking([1,3,0]);
  ui.click("cook-next");
  ui.click("timer-toggle");
  ui.click("cook-next");
  ui.click("timer-toggle");
  ui.returnAfter(60);
  ui.click("meal-timer-1-1");
  ui.click("background-finish");
  assert.match(ui.html,/Step 2 of 3/);
  assert.equal(ui.text(),"02:00");
  assert.equal(ui.element("cook-timers").hidden,true);
});

test("Steps shows both Meanwhile tasks in written order and keeps timers and progress intact",()=>{
  const session=pastaSession();
  session.click("cook-meanwhile");
  session.key(" ");
  session.click("cook-steps");
  const steps=session.element("cook-steps-sheet-body").innerHTML;
  assert.match(steps,/Set out the saucepan.*?<small>Done/s);
  assert.match(steps,/Boil the pasta.*?Timer running.*?Check and drain.*?aria-current="step".*?Fry the onions.*?Toss the onions/s);
  assert.match(steps,/id="step-clock-2">10:00/);
  assert.equal(session.key(" "),false);
  assert.equal(session.key("ArrowRight"),false);
  session.tick(5);
  assert.equal(session.element("meal-time-1-2").textContent,"09:55");
  assert.equal(session.text(),"01:55");
  session.click("cook-steps-sheet-close");
  assert.equal(session.element("cook-next").textContent,"Complete step");
  session.click("cook-steps");
  session.returnAfter(115);
  assert.equal(session.element("cook-steps-sheet").open,false);
  assert.match(session.element("cook-due-text").textContent,/Check step 4/);
  session.click("cook-next");
  assert.equal(session.text(),"08:00");
  session.click("cook-steps");
  assert.match(session.element("cook-steps-sheet-body").innerHTML,/Fry the onions.*?<small>Done/s);
  session.click("cook-steps-sheet-back");
  assert.equal(session.element("cook-next").textContent,"Check and complete");
});

test("Meanwhile leaves the pasta timer running while onions cook and assembly waits for both paths",()=>{
  const session=pastaSession();
  assert.equal(session.element("cook-meanwhile").hidden,false);
  assert.match(session.element("cook-meanwhile-action").textContent,/Start timer/);
  session.click("timer-toggle");
  assert.match(session.element("cook-meanwhile-action").textContent,/Meanwhile/);
  assert.match(session.element("cook-meanwhile-step").textContent,/Step 4 · Fry the onions/);
  session.tick(10);
  session.click("cook-meanwhile");
  assert.equal(session.element("cook-step-heading").focused,true);
  assert.match(session.html,/Fry the onions/);
  assert.equal(session.element("cook-meanwhile").hidden,true);
  assert.equal(session.element("meal-time-1-2").textContent,"09:50");
  session.click("timer-toggle");
  session.tick(120);
  assert.equal(session.text(),"00:00");
  assert.equal(session.element("cook-silence").hidden,false);
  assert.equal(session.element("meal-time-1-2").textContent,"07:50");
  assert.match(session.element("cook-timer-announcement").textContent,/step 4/);
  session.click("cook-next");
  assert.match(session.html,/Boil the pasta/);
  assert.equal(session.text(),"07:50");
  assert.equal(session.element("cook-meanwhile").hidden,true);
  assert.equal(session.count(),0);
  session.returnAfter(470);
  assert.equal(session.text(),"00:00");
  assert.equal(session.element("cook-next").textContent,"Check and complete");
  session.click("cook-next");
  assert.match(session.html,/Check and drain the pasta/);
  session.click("cook-next");
  assert.match(session.html,/Toss the onions and pasta/);
  session.click("cook-next");
  assert.equal(session.count(),0);
  session.click("cook-record");
  assert.equal(session.count(),1);
  session.click("cook-next");
  assert.equal(session.exits,1);
});

test("an overrun leaves the cook in control and puts an urgent untimed follow-up before the interrupted side step",()=>{
  const session=pastaSession();
  session.click("timer-toggle");
  session.click("cook-meanwhile");
  session.click("timer-toggle");
  for(let i=0;i<9;i++) session.click("timer-plus");
  session.returnAfter(605);
  assert.match(session.html,/Fry the onions/);
  assert.equal(session.text(),"00:55");
  assert.equal(session.element("meal-time-1-2").textContent,"Check now");
  assert.match(session.element("cook-due-text").textContent,/Check step 2/);
  session.click("meal-timer-1-2");
  session.click("background-open");
  assert.equal(session.element("cook-silence").hidden,false);
  assert.equal(session.element("meal-time-1-4").textContent,"00:55");
  session.click("cook-next");
  assert.match(session.html,/<h2[^>]+>Check and drain the pasta/);
  session.tick(5);
  session.click("cook-next");
  assert.match(session.html,/<h2[^>]+>Fry the onions/);
  assert.equal(session.text(),"00:50");
  session.tick(50);
  session.click("cook-next");
  assert.match(session.html,/<h2[^>]+>Toss the onions and pasta/);
  assert.equal(session.element("cook-confirm").open,false);
});

test("a short remaining window hides Meanwhile and still allows doing the recipe in written order",()=>{
  const session=pastaSession();
  session.click("timer-toggle");
  session.returnAfter(359);
  assert.equal(session.element("cook-meanwhile").hidden,false);
  session.tick(2);
  assert.equal(session.element("cook-meanwhile").hidden,true);
  assert.match(session.element("cook-window-note").textContent,/4 min.*step 4/);
  session.click("cook-next");
  assert.equal(session.element("cook-confirm").open,true);
  assert.equal(session.element("cook-confirm-title").textContent,"Complete step 2?");
  session.tick();
  assert.equal(session.text(),"03:58");
  session.click("cook-confirm-cancel");
  assert.equal(session.element("cook-confirm").open,false);
  assert.match(session.html,/<h2[^>]+>Boil the pasta/);
  session.returnAfter(238);
  session.click("cook-next");
  assert.match(session.html,/<h2[^>]+>Check and drain the pasta/);
  session.click("cook-next");
  assert.match(session.html,/<h2[^>]+>Fry the onions/);
  session.click("cook-next");
  assert.match(session.html,/<h2[^>]+>Toss the onions and pasta/);
});

test("confirming early completion stops only the current timer",()=>{
  const session=pastaSession();
  session.click("cook-meanwhile");
  session.click("timer-toggle");
  session.click("cook-next");
  assert.equal(session.element("cook-confirm").open,true);
  assert.equal(session.element("cook-confirm-title").textContent,"Complete step 4?");
  session.tick(5);
  session.click("cook-confirm-action");
  assert.match(session.html,/<h2[^>]+>Boil the pasta/);
  assert.equal(session.text(),"09:55");
  assert.doesNotMatch(session.html,/id="meal-timer-1-4"/);
  assert.equal(session.count(),0);
});

test("an alarm dismisses pending confirmation without completing the step",()=>{
  const session=pastaSession();
  session.click("timer-toggle");
  session.click("cook-next");
  assert.equal(session.element("cook-confirm").open,true);
  session.returnAfter(600);
  assert.equal(session.element("cook-confirm").open,false);
  assert.equal(session.element("cook-silence").hidden,false);
  assert.match(session.html,/<h2[^>]+>Boil the pasta/);
  session.click("cook-next");
  assert.match(session.html,/<h2[^>]+>Check and drain the pasta/);
});

test("a side step is withheld until its prepared component is ready",()=>{
  const session=pastaSession({recipe:{steps:[
    {id:"setup",action:"Set up the pans.",duration_seconds:0},
    {id:"boil",action:"Boil the pasta.",timing:"hands-off",duration_seconds:600},
    {id:"chop",action:"Chop the onions.",duration_seconds:0,after:["setup"],produces:{id:"chopped",name:"Chopped onions"},
      meanwhile:{step_id:"boil",minimum_seconds:420}},
    {id:"fry",action:"Fry the onions.",duration_seconds:120,after:["setup"],prepared_ids:["chopped"],
      meanwhile:{step_id:"boil",minimum_seconds:240}}
  ]}});
  session.click("timer-toggle");
  assert.match(session.element("cook-meanwhile-step").textContent,/Chop the onions/);
  session.returnAfter(181);
  assert.equal(session.element("cook-meanwhile").hidden,true);
  session.click("timer-plus");
  session.click("cook-meanwhile");
  assert.match(session.html,/<h2[^>]+>Chop the onions/);
  session.click("cook-next");
  assert.match(session.element("cook-meanwhile-step").textContent,/Fry the onions/);
  session.click("cook-meanwhile");
  assert.match(session.html,/<h2[^>]+>Fry the onions/);
});

test("both expiries share an alarm and remain visible after one tap silences them",()=>{
  const audio=timerAudio();
  const session=pastaSession(audio);
  session.click("timer-toggle");
  session.click("cook-meanwhile");
  session.click("timer-toggle");
  session.returnAfter(660);
  assert.equal(session.intervals.size,0);
  assert.match(session.element("cook-timer-announcement").textContent,/step 2.*step 4/);
  assert.deepEqual(audio.calls,["open","resume","play"]);
  assert.match(session.element("cook-due-text").textContent,/Both timers finished.*2 and 4/);
  session.click("cook-silence");
  assert.equal(session.element("cook-silence").hidden,true);
  assert.equal(session.element("cook-due").hidden,false);
  assert.equal(session.element("meal-time-1-2").textContent,"Check now");
  assert.equal(session.text(),"00:00");
  assert.equal(session.count(),0);
  assert.deepEqual(audio.calls,["open","resume","play","stop","disconnect"]);
  session.click("meal-timer-1-2");
  session.click("background-open");
  assert.equal(session.text(),"00:00");
  assert.equal(session.element("cook-silence").hidden,true);
});

test("reviewing prep preserves the timers and leaving with running timers is explicit",()=>{
  const session=pastaSession();
  session.click("timer-toggle");
  session.click("cook-meanwhile");
  session.click("timer-toggle");
  session.click("cook-back");
  session.click("cook-back");
  assert.match(session.html,/Prepare ingredients/);
  assert.equal(session.element("cook-timers").hidden,false);
  session.click("cook-close");
  assert.equal(session.element("cook-confirm").open,true);
  assert.equal(session.element("cook-confirm-title").textContent,"Exit coooking?");
  session.click("cook-confirm-cancel");
  assert.equal(session.exits,0);
  session.click("cook-next");
  assert.match(session.html,/<h2[^>]+>Fry the onions/);
  session.click("cook-close");
  session.click("cook-confirm-action");
  assert.equal(session.exits,1);
  assert.equal(session.intervals.size,0);
  assert.equal(session.documentEvents.size,0);
});

test("an advance wait is a separate manual checkpoint without a countdown",()=>{
  const session=cooking([],{recipe:{
    schema_version:5,cook_time:25,advance_prep:true,advance_prep_note:"Marinate overnight.",steps:[
      {id:"wait",action:"Leave the meat in the fridge overnight.",timing:"advance-wait",duration_seconds:0},
      {id:"roast",action:"Roast the meat.",duration_seconds:1500}
    ]
  }});
  session.click("cook-next");
  assert.match(session.html,/Continue when this advance wait is complete/);
  assert.doesNotMatch(session.html,/id="timer-toggle"/);
  assert.equal(session.element("cook-next").textContent,"Wait complete");
  session.click("cook-next");
  assert.equal(session.text(),"25:00");
});

test("a safe integer timer duration remains running without overflowing its deadline",()=>{
  const session=cooking([],{recipe:{schema_version:5,cook_time:15,steps:[
    {id:"boil",action:"Boil the pasta.",timing:"hands-off",duration_seconds:Number.MAX_SAFE_INTEGER}
  ]}});
  session.click("cook-next");
  session.click("timer-toggle");
  session.returnAfter(60);
  assert.equal(session.intervals.size,1);
  assert.equal(session.element("timer-action").textContent,"Pause");
});

test("one tap starts the wait without starting the frying timer, including from pause",()=>{
  for(const paused of [true,false]) {
    const session=pastaSession();
    if(paused) {
      session.click("timer-toggle");
      session.tick(25);
      session.click("timer-toggle");
      assert.match(session.element("cook-meanwhile-action").textContent,/Resume/);
    }
    session.click("cook-meanwhile");
    session.tick(5);
    assert.equal(session.text(),"02:00");
    assert.equal(session.element("meal-time-1-2").textContent,paused?"09:30":"09:55");
    session.click("meal-timer-1-2");
    session.click("background-open");
    assert.equal(session.element("cook-meanwhile").hidden,true);
    assert.match(session.element("meal-time-1-4").textContent,/Ready/);
  }
});

test("silencing an interrupted task allows the next timer to sound without losing position",()=>{
  const audio=timerAudio();
  const session=pastaSession(audio);
  session.click("cook-meanwhile");
  session.click("timer-toggle");
  session.returnAfter(120);
  session.click("cook-silence");
  session.returnAfter(480);
  assert.deepEqual(audio.calls,["open","resume","play","stop","disconnect","play"]);
  assert.match(session.element("cook-due-text").textContent,/Both timers/);
  assert.equal(session.element("cook-silence").hidden,false);
  assert.match(session.html,/<h2[^>]+>Fry the onions/);
});

function riceRecipe() {
  return {schema_version:5,cook_time:40,ingredients:[
    {id:"rice",name:"Rice",prep:"Rinse well."},
    {id:"lime",name:"Lime",prep:"Slice."},
    {id:"onion",name:"Onion",prep:"Finely chop."},
    {id:"herbs",name:"Herbs",prep:"Roughly chop."}
  ],steps:[
    {id:"setup",action:"Bring the rice to a simmer.",ingredient_ids:["rice"],duration_seconds:0},
    {id:"wait",action:"Simmer covered.",duration_seconds:1200,timing:"hands-off"},
    {id:"check",action:"Remove from heat and add the lime.",duration_seconds:0},
    {id:"mix",action:"Mix everything.",ingredient_ids:["lime","onion","herbs"],duration_seconds:0}
  ]};
}
function markPrep(session,index) {
  session.element("prep-checklist").fire("change",{target:{dataset:{prepItem:String(index)},checked:true}});
}
test("early start protects setup and the immediate check, then resumes unfinished prep after an overrun",()=>{
  const recipe=riceRecipe();
  const session=cooking([],{recipe});
  assert.equal(session.element("cook-early").disabled,true);
  markPrep(session,0);
  assert.equal(session.element("cook-early").disabled,true);
  markPrep(session,1);
  assert.equal(session.element("cook-early").disabled,false);
  session.click("cook-early");
  assert.match(session.html,/Bring the/);
  session.click("cook-next");
  assert.match(session.element("cook-meanwhile-step").textContent,/Finish ingredient prep/);
  session.click("cook-meanwhile");
  assert.doesNotMatch(session.html,/data-prep-item="[01]"/);
  markPrep(session,2);
  session.returnAfter(1201);
  assert.match(session.html,/Finish ingredient prep/);
  session.click("cook-silence");
  session.click("meal-timer-1-2");
  session.click("background-open");
  assert.equal(session.element("cook-return").textContent,"Return to prep");
  session.click("cook-next");
  assert.match(session.html,/<h2[^>]+>Remove from heat/);
  session.click("cook-next");
  assert.match(session.html,/data-prep-item="2" checked/);
  assert.match(session.html,/data-prep-item="3"/);
  markPrep(session,3);
  session.click("cook-next");
  assert.match(session.html,/Mix everything/);
  session.click("cook-next");
  assert.equal(session.count(),0);
  session.click("cook-record");
  assert.equal(session.count(),1);
  assert.deepEqual(recipe,riceRecipe());
});

test("missing the prep window brings the saved checklist back after the check",()=>{
  const session=cooking([],{recipe:riceRecipe()});
  markPrep(session,0);
  markPrep(session,1);
  session.click("cook-early");
  session.click("cook-next");
  session.click("timer-toggle");
  session.returnAfter(481);
  assert.equal(session.element("cook-meanwhile").hidden,true);
  assert.match(session.element("cook-window-note").textContent,/12 min.*prep/);
  session.returnAfter(720);
  session.click("cook-next");
  assert.match(session.html,/Remove from heat/);
  session.click("cook-next");
  assert.match(session.html,/Finish ingredient prep/);
  session.click("cook-next");
  assert.match(session.html,/Mix everything/);
});

test("short, advanced, unlinked or timing-sensitive prep stays sequential",()=>{
  for(const modify of [
    recipe=>recipe.steps[1].duration_seconds=899,
    recipe=>recipe.steps[0].duration_seconds=60,
    recipe=>recipe.steps[2].duration_seconds=60,
    recipe=>recipe.advance_prep=true,
    recipe=>recipe.steps[3].ingredient_ids=[],
    recipe=>recipe.ingredients.slice(2).forEach(item=>item.prep="Chop and fry.")
  ]) {
    const recipe=riceRecipe();
    modify(recipe);
    const session=cooking([],{recipe});
    assert.doesNotMatch(session.html,/id="cook-early"/);
  }
});

test("Do later returns to the running wait and restores the normal order",()=>{
  const session=pastaSession();
  session.click("cook-meanwhile");
  session.tick(25);
  assert.equal(session.element("cook-back").textContent,"Do later");
  session.click("cook-back");
  assert.equal(session.text(),"09:35");
  assert.equal(session.element("cook-meanwhile").hidden,true);
  session.returnAfter(575);
  session.click("cook-next");
  assert.match(session.html,/<h2[^>]+>Check and drain/);
  session.click("cook-next");
  assert.match(session.html,/<h2[^>]+>Fry the onions/);
  assert.equal(session.text(),"02:00");
});

test("finishing saved prep only offers a linked task if the remaining time still fits",()=>{
  for(const elapsed of [60,1000]) {
    const recipe=riceRecipe();
    recipe.steps[3].after=["setup"];
    recipe.steps[3].meanwhile={step_id:"wait",minimum_seconds:300};
    const session=cooking([],{recipe});
    markPrep(session,0);
    markPrep(session,1);
    session.click("cook-early");
    session.click("cook-next");
    session.click("cook-meanwhile");
    markPrep(session,2);
    markPrep(session,3);
    session.returnAfter(elapsed);
    session.click("cook-next");
    assert.equal(session.element("cook-meanwhile").hidden,elapsed===1000);
    if(elapsed===60) assert.match(session.element("cook-meanwhile-step").textContent,/Mix everything/);
  }
});

function dinner(options={}) {
  const dishes=["Soup","Rice","Salad"].map((title,i)=>({
    id:title.toLowerCase(),title,servings:2,schema_version:5,
    ingredients:[{id:"onion",name:"Onion",quantity:"1",prep:i?"Slice":"Dice"},{id:"water",name:"Water",quantity:"250 mL"}],
    steps:[{id:"step-1",action:"Start "+title,ingredient_ids:["onion"],duration_seconds:[60,30,0][i]},
      {id:"serve",action:"Serve "+title,duration_seconds:0}]
  }));
  const tab=new Map();
  return cooking([],{
    recipe:dishes[0],catalog:dishes,favourites:{salad:true},scope:"family",
    sessionStorage:{getItem:key=>tab.get(key)??null,setItem:(key,value)=>tab.set(key,value),removeItem:key=>tab.delete(key)},
    selections:[{recipe:dishes[0],servings:4},{recipe:dishes[1],servings:2}],...options
  });
}

test("idle forecasts wake once a minute and format only visible steps until expanded",()=>{
  let formatters=0,labels=0;
  const measured=Object.create(Intl);
  measured.DateTimeFormat=class {
    constructor(){formatters++;}
    format(value){labels++;return String(Math.floor(value/60000));}
  };
  const selections=["Soup","Rice"].map(title=>({recipe:{id:title,title,steps:Array.from({length:8},(_,index)=>({
    action:"Stir "+title+" "+(index+1),duration_seconds:60
  }))}}));
  const ui=dinner({recipe:selections[0].recipe,selections,alertGlobals:{Intl:measured}});
  assert.equal(ui.intervals.size,0);
  assert.equal(labels,6); // One finish, two dishes and three visible steps.
  const finish=ui.element("meal-finish").textContent;
  ui.runTimeout(59000);
  assert.notEqual(ui.element("meal-finish").textContent,finish);
  assert.equal(labels,12);
  assert.deepEqual([...ui.timeouts.values()],[60000]);
  const later=ui.element("meal-later");
  later.open=true;
  later.fire("toggle");
  assert.equal(labels,12+3+16);
  assert.equal(ui.element("meal-order").innerHTML.match(/<li>/g).length,13);
  later.open=false;
  ui.click("dish-tab-1");
  ui.click("timer-toggle");
  assert.equal(ui.intervals.size,1);
  assert.equal(ui.timeouts.size,0);
  ui.click("meal-ingredients");
  const running=labels;
  ui.tick(3);
  assert.equal(labels-running,3*6);
  assert.equal(ui.element("meal-time-1-1").textContent,"00:57");
  assert.equal(formatters,1);
  ui.click("dish-tab-1");
  ui.click("timer-toggle");
  assert.equal(ui.intervals.size,0);
  assert.deepEqual([...ui.timeouts.values()],[57000]);
  ui.api.close();
  assert.equal(ui.timeouts.size,0);
});

test("inferred piece counts are pinned instead of scanning unrelated instructions again",()=>{
  const {CookSession}=runInNewContext(scheduling+"\n({CookSession});",{});
  const recipe={id:"rolls",servings:2,steps:[{action:"Shape 4 rolls."},{action:"Serve."}]};
  const [dish]=CookSession.create([{recipe,servings:4}]).dishes;
  let reads=0;
  Object.defineProperty(dish.steps[1],"action",{get(){reads++;return "Serve.";}});
  assert.equal(CookSession.action(dish,1),"Shape 8 rolls.");
  assert.equal(reads,0);
});

test("the meal plan staggers hands-off timers and budgets five minutes for ordinary untimed work",()=>{
  const {CookSession,MealSchedule}=runInNewContext(scheduling+"\n({CookSession,MealSchedule});",{});
  const dish=(id,seconds,extra={})=>({recipe:{id,schema_version:5,steps:[
    {id:"wait",action:"Bake",timing:"hands-off",duration_seconds:seconds,...extra}
  ]}});
  const meal=CookSession.create([dish("rice",600),dish("stew",1800)]);
  const plan=MealSchedule.plan(meal);
  assert.equal(plan.finish,1800);
  assert.equal(plan.rows[0].start,1200);
  assert.equal(plan.rows[0].end,plan.rows[1].end);
  assert.equal(plan.focus.dish.recipe.id,"stew");

  const active=CookSession.create([dish("pan",600,{action:"Whisk continuously",timing:undefined}),dish("mix",0,{timing:undefined})]);
  assert.equal(MealSchedule.plan(active).finish,900);
  active.dishes[0].timers.set(1,{remaining:120,startedAt:1000});
  assert.equal(MealSchedule.plan(active,61000).finish,360);
  active.dishes[0].timers.set(1,{remaining:0,startedAt:null,finished:true});
  assert.equal(MealSchedule.plan(active).focus.due,true);
  active.dishes[0].finished=true;
  assert.equal(MealSchedule.plan(active).finish,300);
});

test("untimed Finish steps take two minutes and explicit times still win",()=>{
  const {CookSession,MealSchedule}=runInNewContext(scheduling+"\n({CookSession,MealSchedule});",{});
  const meal=CookSession.create([{recipe:{id:"salad",steps:[
    {action:"Mix"},{stage:"finish",action:"Plate",duration_seconds:0},
    {stage:"finish",action:"Garnish",duration_seconds:45}
  ]}}]);
  assert.equal(MealSchedule.plan(meal).finish,300+120+45);
  meal.dishes[0].index=2;
  meal.dishes[0].work={index:2,start:1000,elapsed:0};
  assert.equal(MealSchedule.plan(meal,31000).finish,90+45);
  assert.equal(meal.dishes[0].timers.size,0);
});

test("a timed simmer opens quick prep immediately and both dishes share the eight minutes",()=>{
  const main={id:"main",title:"Chicken",schema_version:5,steps:[
    {id:"cook",action:"Return chicken to the pan. Simmer gently for 8–10 minutes.",duration_seconds:480}
  ]};
  const side={id:"side",title:"Side",steps:[
    {stage:"prep",action:"Wash the greens",duration_seconds:30}
  ]};
  const ui=dinner({recipe:main,selections:[{recipe:main},{recipe:side}]});
  assert.match(ui.element("meal-finish").textContent,/8 min left/);
  assert.match(ui.element("meal-overlap").textContent,/30 sec/);
  ui.click("cook-next");
  assert.doesNotMatch(ui.html,/id="cook-overlap"/);
  assert.match(ui.element("meal-eta").textContent,/8 min left/);
  assert.match(ui.element("cook-next").textContent,/Start wait/);
  ui.click("cook-next");
  assert.match(ui.html,/Wash the greens/);
  assert.equal(ui.text(),"00:30");
  assert.equal(ui.element("meal-time-1-1").textContent,"08:00");
  ui.click("cook-back");
  assert.match(ui.html,/Review · Step 1/);
  assert.equal(ui.read().active,1);
  ui.reload(10);
  assert.equal(ui.element("meal-time-1-1").textContent,"07:50");
  assert.match(ui.element("cook-next").textContent,/Resume meal/);
  ui.click("cook-next");
  assert.equal(ui.read().active,2);
  assert.equal(ui.text(),"00:30");
  ui.returnAfter(470);
  assert.equal(ui.read().active,1);
  assert.match(ui.element("cook-next").textContent,/Checked · Resume Side · Step 1/);
  ui.click("cook-next");
  assert.equal(ui.read().active,2);
  assert.equal(ui.text(),"00:30");
});

test("monitored countdowns keep the cook on the dish even when another task would fit",()=>{
  const side={id:"side",title:"Salad",steps:[{stage:"prep",action:"Wash the greens",duration_seconds:30}]};
  for(const step of [
    {action:"Simmer for 8 minutes.",timing:"hands-on"},
    {action:"Keep stirring while simmering for 8 minutes."},
    {action:"Monitor the sauce as it comes to a simmer for 8 minutes."},
    {action:"Simmer for 8 minutes. Do not leave unattended."},
    {action:"Simmer for 8 minutes, whisking occasionally."}
  ]) {
    const main={id:"main",title:"Sauce",schema_version:5,steps:[{id:"sauce",duration_seconds:480,...step}]};
    const ui=dinner({recipe:main,selections:[{recipe:main},{recipe:side}]});
    assert.match(ui.element("meal-finish").textContent,/8 min 30 sec left/);
    ui.click("cook-next");
    assert.doesNotMatch(ui.element("cook-next").textContent,/Start wait/);
    ui.click("timer-toggle");
    ui.returnAfter(15);
    assert.equal(ui.read().active,1);
    assert.equal(ui.text(),"07:45");
  }
});

test("an explicitly hands-off simmer opens a short side task when its timer starts",()=>{
  const main={id:"main",title:"Sauce",schema_version:5,steps:[
    {id:"sauce",action:"Leave the sauce covered on low heat.",duration_seconds:480,timing:"hands-off"}
  ]};
  const side={id:"side",title:"Salad",steps:[{stage:"prep",action:"Wash the greens",duration_seconds:30}]};
  const ui=dinner({recipe:main,selections:[{recipe:main},{recipe:side}]});
  ui.click("cook-next");
  assert.match(ui.element("cook-next").textContent,/Start wait/);
  ui.click("timer-toggle");
  assert.equal(ui.read().active,2);
  assert.equal(ui.element("meal-time-1-1").textContent,"08:00");
});

test("starting a wait on the dial opens a fitting task without delaying it until plating",()=>{
  const main={id:"main",title:"Stew",steps:[{action:"Simmer for 8 minutes",duration_seconds:480}]};
  const side={id:"side",title:"Salad",steps:[
    {stage:"cook",action:"Mix the dressing",duration_seconds:150},
    {stage:"finish",action:"Plate the salad"}
  ]};
  const ui=dinner({recipe:main,selections:[{recipe:main},{recipe:side}]});
  ui.click("cook-next");
  ui.click("timer-toggle");
  assert.equal(ui.read().active,2);
  assert.match(ui.html,/Mix the dressing/);
  assert.equal(ui.element("meal-time-1-1").textContent,"08:00");
  assert.equal(ui.text(),"02:30");
});

test("a simmer keeps giving the cook fitting steps until the next one is too long",()=>{
  for(const schema_version of [undefined,5]) {
    const main={id:"main",title:"Stew",steps:[{action:"Simmer for 8 minutes",duration_seconds:480}]};
    const side={id:"side",title:"Side",schema_version,steps:[
      {id:"wash",stage:"prep",action:"Wash the greens",duration_seconds:30},
      {id:"mix",stage:"cook",action:"Mix the dressing",duration_seconds:120},
      {id:"chop",stage:"prep",action:"Chop the herbs",duration_seconds:0},
      {id:"toast",stage:"cook",action:"Toast the seeds",duration_seconds:90}
    ]};
    const ui=dinner({recipe:main,selections:[{recipe:main},{recipe:side}]});
    ui.click("cook-next");
    ui.click("cook-next");
    for(const [seconds,action,left] of [[30,/Wash the greens/,"08:00"],[120,/Mix the dressing/,"07:30"],[300,/Chop the herbs/,"05:30"]]) {
      assert.equal(ui.read().active,2);
      assert.match(ui.html,action);
      assert.equal(ui.element("meal-time-1-1").textContent,left);
      if(seconds!==300) ui.click("timer-toggle");
      ui.returnAfter(seconds);
      ui.click("cook-next");
    }
    assert.equal(ui.read().active,1);
    assert.equal(ui.text(),"00:30");
    assert.equal(ui.element("cook-next").disabled,true);
    ui.returnAfter(30);
    assert.match(ui.element("cook-next").textContent,/Check and complete/);
    ui.click("cook-back");
    assert.match(ui.html,/Review · Step 3/);
    assert.match(ui.html,/Chop the herbs/);
  }
});

test("a follow-up wait starts straight after quick prep and both countdowns stay live",()=>{
  const main={id:"main",title:"Chicken",steps:[{action:"Simmer for 8 minutes",duration_seconds:480}]};
  const side={id:"side",title:"Sauce",schema_version:5,steps:[
    {id:"prep",action:"Cook the basil",stage:"prep",duration_seconds:30},
    {id:"sauce",action:"Simmer the tomatoes",timing:"hands-off",duration_seconds:300},
    {id:"season",action:"Season the sauce",duration_seconds:60}
  ]};
  const ui=dinner({recipe:main,selections:[{recipe:main},{recipe:side}]});
  ui.click("cook-next");
  ui.click("cook-next");
  ui.click("timer-toggle");
  ui.returnAfter(30);
  ui.click("cook-next");
  assert.match(ui.html,/Simmer the tomatoes/);
  assert.match(ui.element("cook-next").textContent,/Start wait/);
  ui.click("cook-next");
  ui.returnAfter(300);
  assert.equal(ui.text(),"00:00");
  assert.equal(ui.element("meal-time-1-1").textContent,"02:30");
  ui.click("cook-next");
  assert.equal(ui.read().active,2);
  assert.match(ui.html,/Season the sauce/);
});

test("after a fitting task the guide still opens delayed plating at serving time",()=>{
  const main={id:"main",title:"Stew",steps:[{action:"Simmer for 8 minutes",duration_seconds:480}]};
  const side={id:"side",title:"Salad",steps:[
    {stage:"prep",action:"Wash the greens",duration_seconds:30},
    {stage:"finish",action:"Plate the salad"}
  ]};
  const ui=dinner({recipe:main,selections:[{recipe:main},{recipe:side}]});
  ui.click("cook-next");
  ui.click("cook-next");
  ui.returnAfter(30);
  ui.click("cook-next");
  assert.equal(ui.read().active,1);
  assert.match(ui.element("cook-next").textContent,/Next task in/);
  ui.returnAfter(270);
  assert.equal(ui.read().active,2);
  assert.match(ui.html,/Plate the salad/);
  assert.equal(ui.element("meal-time-1-1").textContent,"03:00");
});

test("two twenty-minute dishes share elapsed time while monitored timers stay exclusive",()=>{
  const {CookSession,MealSchedule}=runInNewContext(scheduling+"\n({CookSession,MealSchedule});",{});
  const main={id:"main",steps:[{action:"Simmer for 8 mins",duration_seconds:480},
    {action:"Bake for 12 minutes",duration_seconds:720}]};
  const side={id:"side",steps:[{stage:"prep",action:"Slice",duration_seconds:30},
    {action:"Rest",duration_seconds:1170,timing:"hands-off"}]};
  const meal=CookSession.create([{recipe:main},{recipe:side}]);
  meal.dishes[0].timers.set(1,{remaining:480,startedAt:1000});
  const plan=MealSchedule.plan(meal,1000);
  assert.equal(plan.finish,1200);
  assert.equal(plan.focus.dish.recipe.id,"side");
  assert.equal(plan.focus.start,0);
  assert.equal(plan.rows[1].end,1200);
  for(const action of ["Simmer for 8 minutes, stirring constantly.","Bring to a simmer.","Simmer for 3 minutes.","Whisk over simmering water."]) {
    const dish=CookSession.create([{recipe:{id:"sauce",steps:[{action,duration_seconds:480}]}}]).dishes[0];
    assert.equal(CookSession.isWait(dish,1),false);
  }
  meal.dishes[0].timers.get(1).remaining=20;
  const late=MealSchedule.plan(meal,1000);
  assert.equal(late.focus.dish.recipe.id,"main");
  assert.ok(late.rows[1].start>=20);
});

test("Next guides both recipes through setup and launches two 30 minute waits without finishing either",()=>{
  const selections=["Main","Side"].map(title=>({recipe:{id:title,title,schema_version:5,
    ingredients:[{id:"onion",name:"Onion",quantity:"1",prep:"Dice"}],steps:[
      {id:"setup",action:"Prepare "+title,duration_seconds:0},
      {id:"wait",action:"Bake "+title,timing:"hands-off",duration_seconds:1800},
      {id:"check",action:"Check "+title,duration_seconds:0}
    ]}}));
  const ui=dinner({selections,recipe:selections[0].recipe});
  assert.match(ui.element("meal-upcoming").innerHTML,/Prepare Main[\s\S]*Prepare Side/);
  assert.match(ui.element("dish-wait-1").textContent,/30 min wait/);
  ui.click("cook-next");
  assert.match(ui.html,/Prepare Main/);
  assert.match(ui.element("meal-next-task").textContent,/Prepare Side/);
  ui.click("meal-order-link");
  assert.match(ui.element("meal-upcoming").innerHTML,/Prepare Side/);
  ui.click("cook-next");
  ui.click("cook-next");
  assert.match(ui.html,/Prepare Side/);
  ui.click("cook-next");
  assert.match(ui.element("cook-next").textContent,/Start wait/);
  const first=ui.read().active;
  ui.click("cook-back");
  assert.match(ui.html,/Review · Step 1/);
  assert.match(ui.html,/Prepare Side/);
  ui.key("ArrowLeft");
  assert.match(ui.html,/Prepare Main/);
  ui.reload();
  assert.match(ui.html,/Review · Step 1/);
  ui.key("ArrowRight");
  assert.match(ui.html,/Prepare Side/);
  ui.click("cook-next");
  assert.equal(ui.read().active,first);
  assert.match(ui.element("cook-next").textContent,/Start wait/);
  ui.click("cook-next");
  assert.notEqual(ui.read().active,first);
  assert.equal(ui.text(),"30:00");
  assert.equal(ui.element("meal-time-"+first+"-2").textContent,"30:00");
  ui.click("cook-next");
  assert.equal(ui.element("cook-next").disabled,true);
  ui.reload(60);
  for(const dish of ui.read().dishes) {
    assert.equal(dish.index,2);
    assert.deepEqual(Array.from(dish.completed),[1]);
    assert.ok(dish.timers[0][1].startedAt!==null);
    assert.match(ui.element("dish-time-"+dish.key).textContent,/min left/);
  }
  ui.returnAfter(1740);
  assert.equal(ui.element("cook-next").disabled,false);
  assert.match(ui.element("cook-next").textContent,/Check and complete/);
});

test("a running wait offers a short side near the end and calls the cook back on expiry",()=>{
  const main={id:"main",title:"Stew",schema_version:5,steps:[
    {id:"simmer",action:"Simmer",timing:"hands-off",duration_seconds:1800}
  ]};
  const side={id:"side",title:"Salad",steps:[{action:"Toss the salad"}]};
  const ui=dinner({recipe:side,selections:[{recipe:side},{recipe:main}]});
  assert.match(ui.html,/Finish together/);
  assert.match(ui.element("meal-forecast").innerHTML,/Start in 24 min/);
  ui.click("cook-next");
  assert.equal(ui.read().active,2);
  ui.click("timer-toggle");
  assert.equal(ui.element("meal-cue").disabled,true);
  ui.returnAfter(1440);
  assert.equal(ui.element("meal-cue").disabled,false);
  ui.click("meal-cue");
  assert.match(ui.html,/Toss the salad/);
  assert.equal(ui.element("meal-time-2-1").textContent,"06:00");
  ui.returnAfter(360);
  assert.equal(ui.read().active,2);
  assert.match(ui.element("cook-due-text").textContent,/Stew/);
  ui.click("cook-next");
  assert.equal(ui.read().active,1);
  assert.match(ui.html,/Toss the salad/);
});

test("a 30 minute bake and 20 minute side share one 30 minute meal forecast",()=>{
  const {CookSession,MealSchedule}=runInNewContext(scheduling+"\n({CookSession,MealSchedule});",{});
  const meal=CookSession.create([
    {recipe:{id:"main",steps:[{action:"Bake the lasagne in the oven at 180°C for 30–40 minutes.",duration_seconds:1800}]}},
    {recipe:{id:"side",steps:[{action:"Roast the potatoes for 20 minutes.",duration_seconds:1200}]}}
  ]);
  const plan=MealSchedule.plan(meal);
  assert.equal(plan.finish,1800);
  assert.equal(plan.rows[1].start,600);
  assert.equal(plan.rows[1].end,plan.rows[0].end);
});

test("linked prep counts only the part that spills past its timer",()=>{
  const {CookSession,MealSchedule}=runInNewContext(scheduling+"\n({CookSession,MealSchedule});",{});
  const meal=CookSession.create([{recipe:{id:"main",schema_version:5,steps:[
    {id:"wait",action:"Rest",timing:"hands-off",duration_seconds:300},
    {id:"prep",action:"Chop the herbs",stage:"prep",duration_seconds:0,after:[],
      meanwhile:{step_id:"wait",minimum_seconds:210}}
  ]}}]);
  const dish=meal.dishes[0];
  dish.timers.set(1,{remaining:300,startedAt:1000});
  assert.equal(MealSchedule.plan(meal,1000).finish,300);
  const later=MealSchedule.plan(meal,31000);
  assert.equal(later.finish,300);
  assert.equal(later.order[1].duration,30);
  assert.equal(later.order[1].resuming,true);
});

test("untimed prep uses a short gap, pauses for a simmer check and resumes after reload",()=>{
  const main={id:"main",title:"Stew",schema_version:5,steps:[
    {id:"simmer",action:"Simmer for 3 minutes",duration_seconds:180},
    {id:"serve",action:"Serve the stew",stage:"finish",duration_seconds:0}
  ]};
  const side={id:"side",title:"Salad",steps:[{stage:"prep",action:"Chop the cucumbers"}]};
  const ui=dinner({recipe:main,selections:[{recipe:main},{recipe:side}]});
  assert.match(ui.element("meal-finish").textContent,/7 min left/);
  ui.click("cook-next");
  ui.click("cook-next");
  assert.equal(ui.read().active,2);
  ui.returnAfter(180);
  assert.equal(ui.read().active,1);
  assert.match(ui.html,/Simmer for <span class="time-mention">3 minutes<\/span>/);
  assert.equal(ui.read().dishes[1].work.elapsed,180000);
  assert.equal(ui.read().dishes[1].work.start,null);
  ui.reload(40);
  assert.match(ui.element("cook-next").textContent,/Checked · Resume Salad · Step 1/);
  ui.click("cook-next");
  assert.equal(ui.read().active,2);
  assert.match(ui.html,/Chop the cucumbers/);
  assert.equal(ui.read().dishes[0].index,2);
  assert.equal(ui.read().dishes[1].work.elapsed,180000);
  assert.ok(ui.read().dishes[1].work.start!==null);
  assert.match(ui.element("meal-eta").textContent,/4 min left/);
  ui.click("cook-back");
  assert.match(ui.html,/Review · Step 1/);
  assert.match(ui.html,/Simmer for <span class="time-mention">3 minutes<\/span>/);
});

test("simultaneous waits return to the same timed task after both checks",()=>{
  const selections=["Rice","Sauce","Greens"].map((title,i)=>({recipe:{id:title,title,steps:[
    i===2?{action:"Toss the greens",duration_seconds:300}:{action:"Simmer",duration_seconds:120}
  ]}}));
  const ui=dinner({recipe:selections[0].recipe,selections});
  for(const key of [1,2,3]) {
    ui.click("dish-tab-"+key);
    ui.click("timer-toggle");
  }
  ui.returnAfter(120);
  assert.equal(ui.read().active,1);
  assert.match(ui.element("cook-next").textContent,/Check Sauce/);
  ui.click("cook-next");
  assert.equal(ui.read().active,2);
  assert.match(ui.element("cook-next").textContent,/Resume Greens/);
  ui.returnAfter(10);
  ui.click("cook-next");
  assert.equal(ui.read().active,3);
  assert.equal(ui.text(),"02:50");
  assert.equal(ui.read().dishes[0].finished,true);
  assert.equal(ui.read().dishes[1].finished,true);
});

test("guided waits open a delayed side when its start time arrives, leaving the timer running",()=>{
  const main={id:"main",title:"Stew",schema_version:5,steps:[
    {id:"wait",action:"Simmer",timing:"hands-off",duration_seconds:1800}
  ]};
  const side={id:"side",title:"Salad",steps:[{action:"Toss the salad"}]};
  const ui=dinner({recipe:main,selections:[{recipe:main},{recipe:side}]});
  ui.click("cook-next");
  ui.click("cook-next");
  assert.match(ui.element("cook-next").textContent,/Next task in/);
  ui.returnAfter(1440);
  assert.equal(ui.read().active,2);
  assert.match(ui.html,/Toss the salad/);
  assert.equal(ui.element("meal-time-1-1").textContent,"06:00");
});

test("untimed work pauses on the ingredients screen and resumes without an alarm",()=>{
  const main={id:"main",title:"Pasta",steps:[{action:"Mix"}, {action:"Plate"}]};
  const side={id:"side",title:"Salad",steps:[{action:"Toss"}]};
  const ui=dinner({recipe:main,selections:[{recipe:main},{recipe:side}]});
  assert.match(ui.element("meal-finish").textContent,/15 min left/);
  ui.click("cook-next");
  assert.doesNotMatch(ui.html,/id="timer-toggle"/);
  ui.returnAfter(120);
  ui.click("meal-ingredients");
  assert.match(ui.element("meal-finish").textContent,/13 min left/);
  ui.reload(60);
  assert.match(ui.element("meal-finish").textContent,/13 min left/);
  ui.click("cook-next");
  ui.returnAfter(60);
  ui.click("meal-ingredients");
  assert.match(ui.element("meal-finish").textContent,/12 min left/);
  assert.equal(ui.read().dishes[0].timers.length,0);
});

test("piece overrides scale ingredients and instructions, preserving single timers and batch progress",()=>{
  const naan={id:"naan",title:"Naan",schema_version:5,servings:14,
    ingredients:[{id:"flour",name:"Flour",quantity:"700 g"}],steps:[
      {id:"divide",action:"Divide into 14 balls, each 5 mm thick.",duration_seconds:0},
      {id:"fry",action:"Cook the naan individually for 2 minutes.",duration_seconds:120}
    ]};
  const ui=dinner({recipe:naan,selections:[{recipe:naan,servings:4}]});
  assert.match(ui.html,/into 4 balls, each 5 mm/);
  ui.click("meal-ingredients");
  assert.match(ui.html,/4 × 2 min · 8 min total/);
  ui.element("dish-servings-1").value="4";
  ui.element("dish-pieces-1").value="6";
  ui.element("dish-form-1").onsubmit({preventDefault(){}});
  ui.click("cook-confirm-action");
  assert.match(ui.html,/300 g/);
  ui.click("cook-next");
  assert.match(ui.html,/into 6 balls/);
  ui.click("cook-next");
  assert.match(ui.html,/Batch 1 of 6/);
  assert.equal(ui.text(),"02:00");
  ui.click("timer-toggle");
  ui.returnAfter(120);
  ui.click("cook-next");
  ui.reload();
  assert.match(ui.html,/Batch 2 of 6/);
  assert.equal(ui.text(),"02:00");
  assert.equal(ui.element("timer-toggle").getAttribute("aria-pressed"),"false");
  assert.match(naan.steps[0].action,/14 balls/);
});

test("explicit batch capacity wins over inferred times and includes the partial last run",()=>{
  const {CookSession,MealSchedule,RecipeSchedule}=runInNewContext(scheduling+"\n({CookSession,MealSchedule,RecipeSchedule});",{});
  const recipe={id:"side",yield_count:11,servings:2,steps:[
    {action:"Shape {count} meatballs.",duration_seconds:0},
    {action:"Fry individually.",duration_seconds:120,batch_size:4}
  ]};
  const meal=CookSession.create([{recipe,servings:2}]);
  const dish=meal.dishes[0];
  assert.equal(CookSession.action(dish,1),"Shape 11 meatballs.");
  assert.equal(MealSchedule.plan(meal).finish,300+3*120);
  dish.index=2;
  dish.batchesDone.set(2,1);
  dish.timers.set(2,{remaining:65,startedAt:null,paused:true});
  assert.equal(MealSchedule.plan(meal).finish,185);
  dish.batchesDone.set(2,2);
  assert.equal(CookSession.batch(dish,2).quantity,3);
  assert.equal(RecipeSchedule.batches({action:"Fry for 2 minutes each side."},11),1);
  assert.equal(RecipeSchedule.batches({action:"Cook the naan individually.",batch_size:0},11),1);
  assert.equal(RecipeSchedule.batches({action:"Make 11 naan. Each takes 2 minutes."},11),11);
  assert.equal(RecipeSchedule.baseYield({steps:[{action:"Bake at 180°C for 10 minutes."}]}),null);
  assert.equal(RecipeSchedule.baseYield({steps:[{action:"Shape 8 balls. Make 4 patties."}]}),null);
});

test("shopping list dishes start at the first selection's servings and can be resized separately",()=>{
  const ui=dinner();
  assert.match(ui.html,/Shared ingredients/);
  assert.deepEqual(Array.from(ui.read().dishes,dish=>dish.servings),[4,4]);
  const sections=ui.html.split('class="meal-prep-dish"');
  assert.equal(sections.length,3);
  assert.match(sections[1],/Prep for Soup[\s\S]*Onion[\s\S]*Dice[\s\S]*Water/);
  assert.match(sections[2],/Prep for Rice[\s\S]*Onion[\s\S]*Slice[\s\S]*Water/);
  assert.doesNotMatch(sections[1],/Slice/);
  assert.doesNotMatch(sections[2],/Dice/);
  assert.doesNotMatch(ui.html,/meal-total/);
  ui.element("meal-items").fire("change",{target:{checked:true,dataset:{dish:"1",item:"0"}}});
  ui.click("dish-tab-2");
  assert.doesNotMatch(ui.html,/data-prep-item="0" checked/);
  ui.click("dish-tab-1");
  assert.match(ui.html,/data-prep-item="0" checked/);
  assert.match(ui.html,/prep-quantity">2</);
  ui.click("meal-ingredients");
  ui.element("dish-servings-2").value="6";
  ui.element("dish-form-2").onsubmit({preventDefault(){}});
  assert.equal(ui.element("dish-servings-2").getAttribute("value"),"6");
  assert.match(ui.html,/data-dish="1" data-item="0" checked/);
  assert.equal(ui.recipe.servings,2);
  ui.click("dish-tab-2");
  ui.click("cook-next");
  assert.match(ui.html,/step-ingredient-quantity">3</);
});

test("added dishes use the first dish's current servings and scale from their own original quantities",()=>{
  const rice={id:"rice",title:"Rice",servings:8,
    ingredients:[{id:"rice",name:"Rice",quantity:"400 g",prep:"Rinse"}],
    steps:[{action:"Boil the rice",ingredient_ids:["rice"]}]};
  const salad={id:"salad",title:"Salad",servings:2,ingredients:[{name:"Onion",quantity:"1"}]};
  const ui=dinner({selections:undefined,catalog:[rice,salad],
    settings:{defaultServings:3,recipeServingCounts:{soup:4,rice:10}}});
  ui.click("meal-add");
  assert.match(ui.element("meal-results").innerHTML,/Rice<small>4 servings/);
  ui.choose(0);
  assert.equal(ui.element("dish-servings-2").getAttribute("value"),"4");
  assert.match(ui.html,/200 g/);
  ui.click("dish-tab-2");
  assert.match(ui.html,/prep-quantity">200 g</);
  ui.click("cook-next");
  assert.match(ui.html,/step-ingredient-quantity">200 g</);

  ui.click("meal-ingredients");
  ui.element("dish-servings-1").value="6";
  ui.element("dish-form-1").onsubmit({preventDefault(){}});
  ui.click("cook-confirm-action");
  ui.reload();
  ui.click("meal-add");
  ui.choose(0);
  assert.deepEqual(Array.from(ui.read().dishes,dish=>dish.servings),[6,6,6]);
  assert.match(ui.html,/300 g/);
  assert.equal(rice.servings,8);
  assert.equal(rice.ingredients[0].quantity,"400 g");
});

test("custom portions persist independently and can rejoin the starting dish",()=>{
  const ui=dinner();
  function change(key,n) {
    ui.element("dish-servings-"+key).value=String(n);
    ui.element("dish-form-"+key).onsubmit({preventDefault(){}});
  }
  const sizes=()=>Array.from(ui.read().dishes,dish=>dish.servings);
  change(2,2);
  ui.reload();
  change(1,5);
  assert.deepEqual(sizes(),[5,2]);
  ui.click("dish-match-2");
  assert.deepEqual(sizes(),[5,5]);
  change(1,7);
  assert.deepEqual(sizes(),[7,7]);
  ui.element("meal-linked").checked=false;
  change(1,3);
  assert.deepEqual(sizes(),[3,7]);
});

test("adding a dish without a serving count keeps the original amounts",()=>{
  const sauce={id:"sauce",title:"Sauce",ingredients:[{name:"Butter",quantity:"50 g"}]};
  const ui=dinner({selections:undefined,catalog:[sauce],settings:{defaultServings:4}});
  ui.click("meal-add");
  assert.doesNotMatch(ui.element("meal-results").innerHTML,/servings/);
  ui.choose(0);
  assert.equal(ui.read().dishes[1].servings,null);
  assert.match(ui.html,/Original amounts/);
  assert.match(ui.html,/50 g/);
});

test("adding a favourite from the picker preserves progress, alerts interrupt picking, and timers return to their dish",()=>{
  const ui=dinner({selections:undefined});
  ui.click("cook-next");
  ui.click("timer-toggle");
  ui.click("meal-add");
  ui.element("meal-hearts").checked=true;
  ui.element("meal-hearts").onchange();
  assert.match(ui.element("meal-results").innerHTML,/Salad/);
  assert.doesNotMatch(ui.element("meal-results").innerHTML,/Rice|Soup/);
  ui.choose(1);
  assert.match(ui.html,/Shared ingredients/);
  ui.click("dish-tab-2");
  ui.click("cook-next");
  ui.click("meal-add");
  assert.equal(ui.element("meal-picker").open,true);
  ui.returnAfter(65);
  assert.equal(ui.element("meal-picker").open,false);
  assert.match(ui.element("cook-due-text").textContent,/Soup · Step 1/);
  assert.match(ui.html,/Start Salad/);
  ui.click("meal-timer-1-1");
  ui.click("background-open");
  assert.equal(ui.text(),"00:00");
  ui.click("cook-next");
  ui.click("dish-tab-2");
  assert.match(ui.html,/Start Salad/);
});

test("a strip controls another dish without changing focus and closes when a timer expires",()=>{
  const ui=dinner();
  for(const key of [1,2]) {
    ui.click("dish-tab-"+key);
    ui.click("cook-next");
    ui.click("timer-toggle");
  }
  ui.click("meal-timer-1-1");
  assert.equal(ui.element("cook-timer-sheet-title").textContent,"Soup · Step 1");
  assert.equal(ui.element("background-open").textContent,"Go to step 1");
  assert.equal(ui.element("cook-timer-sheet-back").textContent,"Resume step 1 in Rice");
  ui.click("background-timer-plus");
  ui.tick(5);
  assert.equal(ui.element("background-timer-text").textContent,"01:55");
  assert.equal(ui.text(),"00:25");
  ui.returnAfter(25);
  assert.equal(ui.element("cook-timer-sheet").open,false);
  assert.equal(ui.element("meal-time-1-1").textContent,"01:30");
  assert.equal(ui.read().active,2);
  assert.match(ui.element("cook-due-text").textContent,/Rice/);
});

test("finishing another dish's step advances only that dish and saves both positions",()=>{
  const ui=dinner();
  for(const key of [2,1]) {
    ui.click("dish-tab-"+key);
    ui.click("cook-next");
    ui.click("timer-toggle");
  }
  ui.returnAfter(30);
  ui.click("meal-timer-2-1");
  ui.click("background-finish");
  assert.equal(ui.read().active,1);
  assert.equal(ui.text(),"00:30");
  assert.deepEqual(Array.from(ui.read().dishes,dish=>dish.index),[1,2]);
  ui.reload();
  ui.click("dish-tab-2");
  assert.match(ui.html,/Serve Rice/);
  assert.equal(ui.element("meal-time-1-1").textContent,"00:30");
});

test("Steps uses this meal's scaled amounts and reload returns to the active task",()=>{
  const ui=dinner();
  ui.click("dish-tab-2");
  ui.click("cook-next");
  const before=ui.read();
  ui.click("cook-steps");
  const steps=ui.element("cook-steps-sheet-body").innerHTML;
  assert.match(steps,/Start Rice/);
  assert.match(steps,/step-ingredient-quantity">2</);
  assert.doesNotMatch(steps,/Start Soup/);
  assert.deepEqual(ui.read(),before);
  ui.reload();
  assert.equal(ui.element("cook-steps-sheet").open,false);
  assert.match(ui.html,/Start Rice/);
  assert.equal(ui.read().active,2);
});

test("same step numbers have independent deadlines, one alarm and separate completion records",()=>{
  const audio=timerAudio();
  const rated=[];
  const ui=dinner({...audio,showRating:(node,id)=>rated.push(id)});
  for(const key of [1,2]) {
    ui.click("dish-tab-"+key);
    ui.click("cook-next");
    ui.click("timer-toggle");
  }
  assert.equal(ui.intervals.size,1);
  ui.tick(2);
  assert.equal(ui.text(),"00:28");
  assert.equal(ui.element("meal-time-1-1").textContent,"00:58");
  ui.returnAfter(70);
  assert.equal(audio.calls.filter(call=>call==="play").length,1);
  assert.match(ui.element("cook-due-text").textContent,/Soup · Step 1.*Rice · Step 1/);
  ui.click("cook-silence");
  ui.click("cook-next");
  assert.equal(ui.read().active,1);
  assert.equal(ui.text(),"00:00");
  ui.click("dish-tab-2");
  ui.click("cook-next");
  ui.click("cook-record");
  assert.equal(ui.cookCount("rice"),1);
  assert.equal(ui.cookCount("soup"),0);
  assert.deepEqual(rated,["rice"]);
  assert.equal(ui.element("meal-time-1-1").textContent,"Check now");
  ui.click("cook-next");
  assert.equal(ui.text(),"00:00");
  ui.click("dish-tab-2");
  assert.equal(ui.element("cook-record").disabled,true);
});

test("reload restores the focused dish, paused and overdue timers, snapshots and prep in the same collection",()=>{
  const ui=dinner();
  ui.click("dish-tab-1");
  ui.element("prep-checklist").fire("change",{target:{dataset:{prepItem:"0"},checked:true}});
  ui.click("cook-next");
  ui.click("timer-toggle");
  ui.tick(5);
  ui.click("timer-toggle");
  ui.click("dish-tab-2");
  ui.click("cook-next");
  ui.click("timer-toggle");
  ui.recipe.title="New version";
  assert.equal(ui.read("st-lucia"),null);
  ui.reload(40);
  assert.match(ui.html,/Start Rice/);
  assert.equal(ui.text(),"00:00");
  assert.equal(ui.element("meal-time-1-1").textContent,"Paused · 00:55");
  assert.match(ui.element("cook-due-text").textContent,/Rice/);
  ui.click("dish-tab-1");
  assert.equal(ui.text(),"00:55");
  ui.click("cook-back");
  assert.equal(ui.read().active,2);
  assert.match(ui.html,/Review · Step 1/);
  ui.click("cook-back");
  assert.match(ui.html,/Review · Prep/);
  ui.click("cook-back");
  ui.click("cook-back");
  assert.match(ui.html,/data-prep-item="0" checked/);
  assert.doesNotMatch(ui.html,/New version/);
  ui.click("cook-close");
  ui.click("cook-confirm-action");
  assert.equal(ui.read(),null);
});

test("removing or finishing one recipe never stops another dish's countdown",()=>{
  const ui=dinner();
  ui.click("dish-tab-1");
  ui.click("cook-next");
  ui.click("timer-toggle");
  ui.click("dish-tab-2");
  ui.click("cook-next");
  ui.click("timer-toggle");
  ui.click("meal-ingredients");
  ui.click("dish-remove-2");
  ui.click("cook-confirm-cancel");
  assert.equal(ui.read().dishes.length,2);
  ui.click("dish-remove-2");
  ui.click("cook-confirm-action");
  assert.equal(ui.read().dishes.length,1);
  ui.click("meal-add");
  ui.choose(1);
  ui.click("dish-tab-3");
  ui.click("cook-next");
  ui.click("cook-next");
  assert.equal(ui.read().active,1);
  ui.click("dish-tab-3");
  ui.click("cook-next");
  ui.tick(5);
  assert.equal(ui.intervals.size,1);
  assert.equal(ui.element("meal-time-1-1").textContent,"00:55");
  ui.click("cook-next");
  assert.equal(ui.text(),"00:55");
});

test("an earlier check on another dish limits Meanwhile without changing the order of either recipe",()=>{
  const ui=pastaSession({catalog:[{id:"rice",title:"Rice",schema_version:5,
    steps:[{id:"boil",action:"Rest rice",timing:"hands-off",duration_seconds:300}]}]});
  ui.click("timer-toggle");
  ui.click("meal-add");
  ui.choose(0);
  ui.click("dish-tab-2");
  assert.equal(ui.text(),"05:00");
  ui.click("timer-toggle");
  ui.click("dish-tab-1");
  assert.equal(ui.element("cook-meanwhile").hidden,false);
  ui.returnAfter(70);
  assert.equal(ui.element("cook-meanwhile").hidden,true);
  assert.equal(ui.text(),"08:50");
  assert.equal(ui.element("meal-time-2-1").textContent,"03:50");
});

test("a dish tab skips empty prep and Back returns to shared ingredients",()=>{
  const dishes=["Soup","Rice"].map(title=>({recipe:{id:title,title,ingredients:[],steps:[{action:"Serve "+title}]}}));
  const ui=dinner({selections:dishes});
  ui.click("dish-tab-2");
  assert.match(ui.html,/Serve Rice/);
  ui.click("cook-back");
  assert.match(ui.html,/Shared ingredients/);
});

test("shared prep can open the first step directly and stays usable when storage rejects writes",()=>{
  const ui=dinner({sessionStorage:{setItem(){throw Error("full");},removeItem(){}}});
  assert.equal(ui.element("cook-storage-warning").hidden,false);
  ui.element("meal-items").fire("change",{target:{checked:true,dataset:{dish:"1",item:"0"}}});
  ui.click("cook-next");
  assert.match(ui.html,/Start Soup/);
  ui.click("cook-back");
  assert.match(ui.html,/Shared ingredients/);
  assert.match(ui.html,/data-dish="1" data-item="0" checked/);
});

const notificationKey="lecoookboook.timer-alerts.v1";
function timerNotifications(permission="default",answer="granted") {
  const calls=[],shown=[];
  const Notification={permission,async requestPermission(){
    calls.push("permission");
    return Notification.permission=answer;
  }};
  const registration={async showNotification(title,options){shown.push({title,...options});}};
  return {
    calls,shown,options:{
      hidden:true,storage:new Map(),navigator:{serviceWorker:{async register(script){calls.push(script);},ready:Promise.resolve(registration)}},
      alertGlobals:{Notification,isSecureContext:true}
    }
  };
}
const settleAlerts=()=>new Promise(resolve=>setImmediate(resolve));

test("first timer requests permission once and hidden countdowns notify once",async()=>{
  const {calls,shown,options}=timerNotifications();
  const ui=cooking([1],{...options,recipe:{title:"Pasta"}});
  ui.click("cook-next");
  assert.doesNotMatch(ui.html,/timer-alert-toggle|timer-alert-note/);
  assert.deepEqual(calls,[]);
  ui.click("timer-toggle");
  assert.equal(ui.element("timer-action").textContent,"Pause");
  await settleAlerts();
  assert.equal(options.storage.get(notificationKey),"on");
  ui.click("timer-toggle");
  ui.click("timer-toggle");
  assert.deepEqual(calls,["permission","./timer-worker.js"]);
  ui.click("timer-plus-seconds");
  ui.returnAfter(65);
  await settleAlerts();
  assert.deepEqual(shown,[]);
  ui.returnAfter(5);
  ui.returnAfter(2);
  await settleAlerts();
  assert.deepEqual(shown.map(item=>item.body),["Pasta · Step 1"]);
});

test("dismissing or declining the first Meanwhile timer prompt is remembered across visits",async()=>{
  for(const answer of ["default","denied"]) {
    const {calls,shown,options}=timerNotifications("default",answer);
    const ui=pastaSession(options);
    ui.click("cook-meanwhile");
    ui.click("timer-toggle");
    await settleAlerts();
    assert.equal(options.storage.get(notificationKey),"off");
    assert.doesNotMatch(ui.html,/timer-alert-toggle|timer-alert-note/);
    const next=cooking([1],options);
    next.click("cook-next");
    next.click("timer-toggle");
    next.returnAfter(65);
    await settleAlerts();
    assert.deepEqual(calls,["permission"]);
    assert.deepEqual(shown,[]);
    assert.equal(next.element("timer-alarm-stop").hidden,false);
  }
});

test("previous timer notification choices survive a new session with browser permission",async()=>{
  for(const value of ["on","off"]) {
    const {calls,shown,options}=timerNotifications("granted");
    options.storage.set(notificationKey,value);
    const ui=cooking([1],options);
    ui.click("cook-next");
    ui.click("timer-toggle");
    ui.returnAfter(65);
    await settleAlerts();
    assert.deepEqual(calls,value==="on"?["./timer-worker.js"]:[]);
    assert.equal(shown.length,value==="on"?1:0);
  }
});

test("simultaneous hidden timers show both dishes in one notification",async()=>{
  const {options,shown,calls}=timerNotifications();
  const ui=dinner(options);
  for(const key of [1,2]) {
    ui.click("dish-tab-"+key);
    ui.click("cook-next");
    ui.click("timer-toggle");
  }
  await settleAlerts();
  assert.deepEqual(calls,["permission","./timer-worker.js"]);
  ui.returnAfter(65);
  await settleAlerts();
  assert.deepEqual(shown.map(item=>item.body),["Soup · Step 1\nRice · Step 1"]);
});

test("visible and permission-blocked timers keep the in-app alarm without system alerts",async()=>{
  for(const permission of ["granted","denied"]) {
    const {calls,shown,options}=timerNotifications(permission);
    const ui=cooking([1],{...options,hidden:permission==="denied"});
    ui.click("cook-next");
    ui.click("timer-toggle");
    await settleAlerts();
    ui.returnAfter(65);
    await settleAlerts();
    assert.equal(ui.element("timer-action").textContent,"Finished");
    assert.equal(ui.element("timer-alarm-stop").hidden,false);
    assert.deepEqual(shown,[]);
    assert.deepEqual(calls,permission==="denied"?[]:["./timer-worker.js"]);
  }
});

test("the notification worker returns to the originating cooking tab and falls back when it closes",async()=>{
  const handlers={},actions=[];
  const scope="https://example.test/LeCoookBoook/";
  const self={
    addEventListener:(name,handler)=>handlers[name]=handler,
    registration:{scope},
    clients:{
      async matchAll(){
        return [
          {id:"outside",url:"https://example.test/other/"},
          {id:"home",url:scope},
          {id:"first",url:scope+"#/cook/pasta"},
          {id:"origin",url:scope+"#/cook/pasta"}
        ].map(client=>({...client,focus:()=>actions.push(client.id)}));
      },
      openWindow:url=>actions.push(url)
    }
  };
  runInNewContext(readFileSync(join(__dirname,"..","timer-worker.js"),"utf8"),{self,URL});
  const {shown,options}=timerNotifications("granted");
  options.alertGlobals.MessageChannel=class {
    port1={close(){}};
    port2={postMessage:data=>this.port1.onmessage({data})};
  };
  const registration=await options.navigator.serviceWorker.ready;
  registration.active={postMessage:(data,ports)=>handlers.message({data,ports,source:{id:"origin"}})};
  const ui=cooking([1],options);
  ui.click("cook-next");
  ui.click("timer-toggle");
  await settleAlerts();
  ui.returnAfter(60);
  await settleAlerts();
  assert.equal(shown[0].data.clientId,"origin");
  let pending;
  async function click(data) {
    handlers.notificationclick({waitUntil:promise=>{pending=promise;},notification:{data,close(){}}});
    await pending;
  }
  await click(shown[0].data);
  await click({clientId:"outside"});
  await click();
  self.clients.matchAll=async()=>[{id:"other",url:scope+"#/cook/rice",focus:()=>actions.push("other")}];
  await click(shown[0].data);
  self.clients.matchAll=async()=>[];
  await click(shown[0].data);
  assert.deepEqual(actions,["origin","first","first","other",scope]);
});
