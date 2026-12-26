const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const frontendSource=file=>readFileSync(join(__dirname,"..","frontend",file),"utf8");
const dependencies=["inventory.js","recipeUnits.js","recipeSchedule.js","forms.js"].map(frontendSource).join("\n");
const source=["shoppingList.js","cookSession.js","cookMealView.js","timerAlerts.js","cookMode.js"].map(frontendSource).join("\n");

function cooking(durations=[5,2,0],options={}) {
  const elements=new Map(),rendered=new Set(),intervals=new Map();
  const storage=new Map([["lecoookboook.settings.v1",JSON.stringify(options.settings||{})]]);
  const documentEvents=new Map(),toasts=[];
  let intervalId=0,exits=0,markup="",now=1000;
  function node(tagName="div",attributes={},text="") {
    const listeners=new Map(),classes=new Set();
    return {
      tagName:tagName.toUpperCase(),style:{},dataset:{},textContent:text,disabled:attributes.disabled!==undefined,hidden:false,
      setAttribute:(name,value)=>{attributes[name]=String(value);},
      getAttribute:name=>attributes[name]??null,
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
    clearInterval:id=>intervals.delete(id)
  });
  const recipe={id:"pasta",ingredients:[],steps:durations.map(duration=>({stage:"cook",action:"Cook the pasta",duration})),...options.recipe};
  function open(saved) {
    api.open(recipe,()=>{exits++;},options.onHelp,options.showRating,{
      catalog:()=>options.catalog||[],favourites:()=>options.favourites||{},scope:options.scope,saved,
      selections:options.selections
    });
  }
  open();
  function element(id){const value=elements.get(id);assert.ok(value,`Expected #${id} to be rendered`);return value;}
  return {
    api,recipe,intervals,element,documentEvents,toasts,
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

test("recipes without prep notes have a clear empty state and still reach cooking steps",()=>{
  const session=cooking([0],{recipe:{ingredients:[{name:"Rice",quantity:"100 g"}]}});
  assert.match(session.html,/No ingredients need prep\. Continue to the coooking steps\./);
  assert.doesNotMatch(session.html,/class="prep-checklist"/);
  session.click("cook-next");
  assert.match(session.html,/Coook the pasta/);
  const noSteps=cooking([]);
  assert.match(noSteps.html,/No ingredient prep notes\./);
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
  session.click("cook-next");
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
  session.click("cook-next");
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
  session.click("cook-next");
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
  session.click("cook-next");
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
  session.click("cook-next");
  const matches=[...session.html.matchAll(/class="cook-ingredient-mention">([^<]+)<\/span>/g)].map(match=>match[1]);
  assert.deepEqual(matches,["onion","beef","steak","salt","pepper","butter"]);
  assert.match(session.html,/Onion<\/span><strong class="step-ingredient-quantity">1<\/strong>/);
  assert.match(session.html,/<li><span>Butter<\/span><\/li>/);
  assert.doesNotMatch(session.html,/Sirloin steak|500 g/);

  const cleared=cooking([],{recipe,settings:{permanentIngredients:[]}});
  cleared.click("cook-next");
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
  assert.equal(session.element("cook-timer-value-1").textContent,"05:59");
  session.click("timer-toggle");
  session.tick(5);
  session.click("timer-toggle");
  session.click("cook-back");
  assert.equal(session.text(),"05:54");
  assert.equal(session.element("timer-toggle").getAttribute("aria-pressed"),"true");
  assert.equal(session.element("cook-timer-value-2").textContent,"Paused · 01:55");
  session.click("cook-back");
  session.tick(10);
  session.click("cook-timer-return-2");
  assert.equal(session.text(),"01:55");
  assert.equal(session.element("cook-timer-value-1").textContent,"05:44");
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
  assert.equal(session.element("background-1-timer-text").textContent,"01:56");
});

test("Look ahead can be repeated from prep or an untimed step with Resume above the preview",()=>{
  const session=cooking([0,2,3,4]);
  for(const start of [0,1]) {
    session.click("cook-ahead");
    for(let index=start+1;index<=4;index++) {
      assert.match(session.html,new RegExp(`Preview · Step ${index}\\b`));
      assert.equal(session.element("cook-timers").hidden,false);
      assert.match(session.html,/id="cook-resume"[\s\S]*<strong>Resume<\/strong>[\s\S]*id="cook-step-heading"/);
      assert.equal(session.element("cook-next").textContent,"Look ahead →");
      assert.equal(session.element("cook-next").disabled,index===4);
      session.click("cook-next");
    }
    session.click("cook-resume");
    assert.match(session.html,start?/Step 1 of 4/:/Prepare ingredients/);
    assert.equal(session.element("cook-timers").hidden,true);
    assert.equal(session.count(),0);
    session.click("cook-next");
  }
});

test("a written-order timer can ring during a preview without advancing or recording the recipe",()=>{
  const session=cooking([1,2]);
  session.click("cook-next");
  session.click("timer-toggle");
  session.click("cook-ahead");
  assert.match(session.html,/Preview · Step 2 · 2 min/);
  assert.equal(session.element("cook-next").disabled,true);
  session.key("ArrowRight");
  session.tick(60);
  assert.match(session.element("cook-due-text").textContent,/Check step 1/);
  session.click("cook-silence");
  session.click("cook-resume");
  assert.equal(session.text(),"00:00");
  assert.equal(session.element("timer-alarm-stop").hidden,true);
  assert.equal(session.count(),0);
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
  session.click("background-2-timer-toggle");
  session.click("background-2-timer-plus");
  session.click("background-2-timer-minus-seconds");
  session.tick(5);
  assert.equal(session.element("background-2-timer-text").textContent,"10:40");
  assert.equal(session.element("background-2-timer-action").textContent,"Start");
  assert.equal(session.text(),"01:45");
  session.click("background-2-timer-toggle");
  session.tick(10);
  session.click("cook-timer-return-2");
  assert.equal(session.text(),"10:30");
  assert.equal(session.element("background-4-timer-text").textContent,"01:35");
});

test("looking ahead during Meanwhile previews pending steps without completing either active step",()=>{
  const session=pastaSession();
  session.click("cook-meanwhile");
  assert.equal(session.key(" "),true);
  session.click("cook-ahead");
  assert.equal(session.key(" "),false);
  assert.match(session.html,/id="cook-resume"[\s\S]*Step 4 · Fry the onions[\s\S]*id="cook-timer-return-2"/);
  assert.match(session.html,/Preview · Step 3/);
  assert.match(session.html,/<h2[^>]+>Check and drain/);
  assert.doesNotMatch(session.html,/id="timer-toggle"/);
  session.tick(5);
  assert.equal(session.element("cook-timer-value-2").textContent,"09:55");
  assert.equal(session.element("cook-timer-value-4").textContent,"01:55");
  session.key("ArrowRight");
  assert.match(session.html,/Preview · Step 5/);
  session.key("ArrowDown");
  assert.equal(session.count(),0);
  session.key("ArrowUp");
  assert.match(session.html,/Preview · Step 3/);
  session.key("ArrowLeft");
  assert.match(session.html,/<h2[^>]+>Fry the onions/);
  assert.equal(session.text(),"01:55");
  session.click("cook-ahead");
  session.returnAfter(115);
  assert.match(session.element("cook-due-text").textContent,/Check step 4/);
  session.click("cook-resume");
  session.click("cook-next");
  assert.equal(session.text(),"08:00");
  session.click("cook-ahead");
  session.click("cook-next");
  session.click("cook-resume");
  assert.equal(session.text(),"08:00");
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
  assert.equal(session.element("cook-timer-value-2").textContent,"09:50");
  session.click("timer-toggle");
  session.tick(120);
  assert.equal(session.text(),"00:00");
  assert.equal(session.element("cook-silence").hidden,false);
  assert.equal(session.element("cook-timer-value-2").textContent,"07:50");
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
  assert.equal(session.element("cook-timer-value-2").textContent,"Check now →");
  assert.match(session.element("cook-due-text").textContent,/Check step 2/);
  session.click("cook-timer-return-2");
  assert.equal(session.element("cook-silence").hidden,false);
  assert.equal(session.element("cook-timer-value-4").textContent,"00:55");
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
  assert.doesNotMatch(session.html,/id="cook-timer-row-4"/);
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
  assert.equal(session.element("cook-timer-value-2").textContent,"Check now →");
  assert.equal(session.text(),"00:00");
  assert.equal(session.count(),0);
  assert.deepEqual(audio.calls,["open","resume","play","stop","disconnect"]);
  session.click("cook-timer-return-2");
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
    assert.equal(session.element("cook-timer-value-2").textContent,paused?"09:30":"09:55");
    session.click("cook-timer-return-2");
    assert.equal(session.element("cook-meanwhile").hidden,true);
    assert.match(session.element("cook-timer-value-4").textContent,/Ready/);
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
  session.click("cook-timer-return-2");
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

test("combined ingredients include water and keep each dish's scaled portions and prep separate",()=>{
  const ui=dinner();
  assert.match(ui.html,/Shared ingredients/);
  assert.match(ui.html,/3 total/);
  assert.match(ui.html,/750 mL total/);
  assert.match(ui.html,/Dice/);
  assert.match(ui.html,/Slice/);
  ui.element("meal-items").fire("change",{target:{checked:true,dataset:{dish:"1",item:"0"}}});
  ui.click("dish-tab-2");
  assert.doesNotMatch(ui.html,/data-prep-item="0" checked/);
  ui.click("dish-tab-1");
  assert.match(ui.html,/data-prep-item="0" checked/);
  assert.match(ui.html,/prep-quantity">2</);
  ui.click("meal-ingredients");
  ui.element("dish-servings-2").value="6";
  ui.element("dish-form-2").onsubmit({preventDefault(){}});
  assert.match(ui.html,/5 total/);
  assert.match(ui.html,/data-dish="1" data-item="0" checked/);
  assert.equal(ui.recipe.servings,2);
  ui.click("dish-tab-2");
  ui.click("cook-next");
  assert.match(ui.html,/step-ingredient-quantity">3</);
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
  assert.equal(ui.text(),"00:00");
  ui.click("cook-next");
  ui.click("dish-tab-2");
  assert.match(ui.html,/Start Salad/);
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
  assert.equal(ui.element("meal-time-1-1").textContent,"00:58 →");
  ui.returnAfter(70);
  assert.equal(audio.calls.filter(call=>call==="play").length,1);
  assert.match(ui.element("cook-due-text").textContent,/Soup · Step 1.*Rice · Step 1/);
  ui.click("cook-silence");
  ui.click("cook-next");
  ui.click("cook-next");
  ui.click("cook-record");
  assert.equal(ui.cookCount("rice"),1);
  assert.equal(ui.cookCount("soup"),0);
  assert.deepEqual(rated,["rice"]);
  assert.equal(ui.element("meal-time-1-1").textContent,"Check now →");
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
  assert.equal(ui.element("meal-time-1-1").textContent,"Paused · 00:55 →");
  assert.match(ui.element("cook-due-text").textContent,/Rice/);
  ui.click("dish-tab-1");
  assert.equal(ui.text(),"00:55");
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
  ui.click("cook-next");
  ui.tick(5);
  assert.equal(ui.intervals.size,1);
  assert.equal(ui.element("meal-time-1-1").textContent,"00:55 →");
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
  ui.click("cook-next");
  ui.click("timer-toggle");
  ui.click("dish-tab-1");
  assert.equal(ui.element("cook-meanwhile").hidden,false);
  ui.returnAfter(70);
  assert.equal(ui.element("cook-meanwhile").hidden,true);
  assert.equal(ui.text(),"08:50");
  assert.equal(ui.element("meal-time-2-1").textContent,"03:50 →");
});

test("shared prep can open the first step directly and stays usable when storage rejects writes",()=>{
  const ui=dinner({sessionStorage:{setItem(){throw Error("full");},removeItem(){}}});
  assert.equal(ui.element("cook-storage-warning").hidden,false);
  ui.element("meal-items").fire("change",{target:{checked:true,dataset:{dish:"1",item:"0"}}});
  ui.click("cook-next");
  assert.match(ui.html,/Start Soup/);
  ui.click("cook-back");
  assert.match(ui.html,/data-prep-item="0" checked/);
});

function timerNotifications(permission="default") {
  const calls=[],shown=[];
  const Notification={permission,async requestPermission(){
    calls.push("permission");
    return Notification.permission="granted";
  }};
  const registration={async showNotification(title,options){shown.push({title,...options});}};
  return {
    calls,shown,options:{
      hidden:true,navigator:{serviceWorker:{async register(script){calls.push(script);},ready:Promise.resolve(registration)}},
      alertGlobals:{Notification,isSecureContext:true}
    }
  };
}
const settleAlerts=()=>new Promise(resolve=>setImmediate(resolve));

test("local timer alerts require opt-in and only fire once per hidden countdown",async()=>{
  const {calls,shown,options}=timerNotifications();
  const ui=cooking([1],{...options,recipe:{title:"Pasta"}});
  ui.click("cook-next");
  ui.click("timer-toggle");
  assert.deepEqual(calls,[]);
  ui.click("timer-alert-toggle");
  await settleAlerts();
  assert.deepEqual(calls,["permission","./timer-worker.js"]);
  assert.equal(ui.element("timer-alert-toggle").getAttribute("aria-pressed"),"true");
  ui.click("timer-plus-seconds");
  ui.returnAfter(65);
  await settleAlerts();
  assert.deepEqual(shown,[]);
  ui.returnAfter(5);
  ui.returnAfter(2);
  await settleAlerts();
  assert.deepEqual(shown.map(item=>item.body),["Pasta · Step 1"]);
  ui.click("timer-alert-toggle");
  ui.click("timer-toggle");
  ui.returnAfter(65);
  await settleAlerts();
  assert.equal(shown.length,1);
});

test("simultaneous hidden timers show both dishes in one notification",async()=>{
  const {options,shown}=timerNotifications();
  const ui=dinner(options);
  for(const key of [1,2]) {
    ui.click("dish-tab-"+key);
    ui.click("cook-next");
    ui.click("timer-toggle");
    if(key===1) {
      ui.click("timer-alert-toggle");
      await settleAlerts();
    }
  }
  ui.returnAfter(65);
  await settleAlerts();
  assert.deepEqual(shown.map(item=>item.body),["Soup · Step 1\nRice · Step 1"]);
});

test("visible and permission-blocked timers keep the in-app alarm without system alerts",async()=>{
  for(const permission of ["granted","denied"]) {
    const {calls,shown,options}=timerNotifications(permission);
    const ui=cooking([1],{...options,hidden:permission==="denied"});
    ui.click("cook-next");
    assert.equal(ui.element("timer-alert-toggle").disabled,permission==="denied");
    ui.click("timer-alert-toggle");
    await settleAlerts();
    ui.click("timer-toggle");
    ui.returnAfter(65);
    await settleAlerts();
    assert.equal(ui.element("timer-action").textContent,"Finished");
    assert.equal(ui.element("timer-alarm-stop").hidden,false);
    assert.deepEqual(shown,[]);
    assert.deepEqual(calls,permission==="denied"?[]:["./timer-worker.js"]);
  }
});

test("the notification worker uses the Pages scope and focuses an open cooking tab",async()=>{
  const handlers={},actions=[];
  const scope="https://example.test/LeCoookBoook/";
  const self={
    addEventListener:(name,handler)=>handlers[name]=handler,
    registration:{scope},
    clients:{
      async matchAll(){return ["https://example.test/other/",scope,scope+"#/cook/pasta"].map(url=>({url,focus:()=>actions.push(url)}));},
      openWindow:url=>actions.push(url)
    }
  };
  runInNewContext(readFileSync(join(__dirname,"..","timer-worker.js"),"utf8"),{self,URL});
  let pending;
  const click={waitUntil:promise=>{pending=promise;},notification:{close(){}}};
  handlers.notificationclick(click);
  await pending;
  self.clients.matchAll=async()=>[];
  handlers.notificationclick(click);
  await pending;
  assert.deepEqual(actions,[scope+"#/cook/pasta",scope]);
});
