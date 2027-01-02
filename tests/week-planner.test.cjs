const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const test = require("node:test");
const {runInNewContext} = require("node:vm");

const source = ["cookbookSettings.js","forms.js","weekPlanner.js"]
  .map(file => readFileSync(join(__dirname,"..","frontend",file),"utf8")).join("\n");
const planner = runInNewContext(source+"\nWeekPlanner;",{Intl,crypto});

function plannerPage() {
  const nodes = new Map();
  function querySelector(selector) {
    if(!nodes.has(selector)) nodes.set(selector,{value:"",querySelector,addEventListener(){},focus(){},
      validity:{valid:true},reportValidity(){return this.validity.valid;}});
    return nodes.get(selector);
  }
  const root = {isConnected:true,querySelector,querySelectorAll:()=>[],scrollIntoView(){}};
  return {root,nodes};
}

test("planner combines source, multiple classifications, categories and ingredient terms", () => {
  const plan = {source:"all",category:["Main"],meat:["Vegetarian","Vegan"],ingredients:"tomato !sugar"};
  const recipe = (id,meat_type,category="Main",extra=[]) =>
    ({id,title:"Tomato soup",meat_type,category,ingredients:[{name:"Tomatoes"},...extra]});
  const recipes = [recipe("a","Vegetarian"),recipe("b","Vegan"),recipe("c","Beef"),
    recipe("d","Vegan","Main",[{name:"Caster sugar"}]),recipe("e","Vegan","Starter"),
    {...recipe("f","Vegetarian"),ingredients:[]}];
  const matches = () => planner.matchingIds(plan,recipes,{b:true,d:true});
  assert.deepEqual(matches(),["a","b"]);
  plan.source="favourites";
  assert.deepEqual(matches(),["b"]);
  plan.ingredients="!tomato";
  assert.deepEqual(matches(),[]);
});

test("the planner uses saved cooking minutes up to the limit without adding advanced prep waits", () => {
  const plan = planner.recipeFilters();
  const recipes = [
    {id:"marinated",cook_time:30,advance_prep:true,advance_prep_note:"Marinate overnight.",
      steps:[{timing:"advance-wait",duration_seconds:0}]},
    {id:"fast",cook_time:"20"},{id:"slow",cook_time:31},{id:"unknown"},{id:"invalid",cook_time:-1},
    {id:"other",category:"Starter",cook_time:10}
  ].map(recipe=>({category:"Main",...recipe}));
  const matches = () => planner.matchingIds(plan,recipes,{fast:true});
  assert.deepEqual(matches(),["marinated","fast","slow","unknown","invalid"]);
  plan.maxCookMinutes = 30;
  assert.deepEqual(matches(),["marinated","fast"]);
  plan.source = "favourites";
  assert.deepEqual(matches(),["fast"]);
});

test("changing or clearing the time limit updates open day choices and generation, keeping filled days",async()=>{
  const saved = {...planner.newPlan(2),name:"Week",days:["slow",null],version:1,maxCookMinutes:45};
  const localStorage = {getItem:()=>JSON.stringify([saved])};
  const ui = runInNewContext(source+"\nWeekPlanner;",{Intl,structuredClone,localStorage,
    Option:class {constructor(title,id){this.value=id;}}});
  const {root,nodes} = plannerPage();
  const select = {options:[{}],add(option){this.options.push(option);}};
  root.querySelectorAll = selector => selector===".plan-empty" ? [select] : [];
  await ui.mount(root,{collection:"family",favourites:()=>({}),filterSelect:()=>"",onDirty(){},
    recipes:[{id:"fast",title:"Soup",category:"Main",cook_time:25},{id:"slow",title:"Stew",category:"Main",cook_time:45}],
    recipeURL:id=>"#/recipe/"+id,artwork:()=>"",formatTime:()=>""});
  assert.match(root.innerHTML,/id="plan-max-time"[^>]+value="45"/);
  const input = nodes.get("#plan-max-time"), days = nodes.get("#plan-days");
  function limit(value,valid=true) {
    Object.assign(input,{value,valueAsNumber:Number(value),validity:{valid}});
    input.oninput({target:input});
    days.onpointerdown({target:{closest:()=>select}});
    return select.options.slice(1).map(option=>option.value);
  }
  assert.deepEqual(limit("25"),["fast"]);
  assert.equal(nodes.get("#plan-matches").textContent,"1 matching recipe.");
  assert.deepEqual(limit("0",false),[]);
  assert.equal(nodes.get("#plan-fill").disabled,true);
  assert.deepEqual(limit(""),["fast","slow"]);
  assert.deepEqual(limit("25"),["fast"]);
  nodes.get("#plan-fill").onclick();
  assert.match(days.innerHTML,/href="#\/recipe\/slow"[\s\S]*href="#\/recipe\/fast"/);
});

test("mobile day picker searches filtered recipe names and assigns the selected day",async()=>{
  const ui = runInNewContext(source+"\nWeekPlanner;",{Intl,crypto,structuredClone,localStorage:{getItem:()=>null}});
  const {root,nodes} = plannerPage();
  await ui.mount(root,{collection:"family",favourites:()=>({}),filterSelect:()=>"",onDirty(){},
    recipes:[{id:"soup",title:"Tomato Soup",category:"Main"},{id:"rice",title:"Rice",category:"Main"},
      {id:"starter",title:"Tomato Soup Starter",category:"Starter"}],
    recipeURL:id=>"#/recipe/"+id,artwork:()=>"",formatTime:()=>""});
  const days = nodes.get("#plan-days");
  const dialog = root.querySelector("#plan-recipe-dialog");
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  const button = {closest:()=>({dataset:{day:"2"}}),getAttribute:()=>"Choose a recipe for Wednesday"};
  const open = () => days.onclick({target:{closest:selector=>selector==="button.plan-empty"?button:null}});
  open();
  const search = nodes.get("#plan-recipe-search"), results = nodes.get("#plan-recipe-results");
  assert.equal(dialog.open,true);
  assert.match(results.innerHTML,/Rice/);
  search.value = "missing";
  search.oninput();
  assert.match(results.innerHTML,/No matching recipes/);
  search.value = "SOUP tom";
  search.oninput();
  assert.match(results.innerHTML,/Tomato Soup/);
  assert.doesNotMatch(results.innerHTML,/Rice|Starter/);
  results.onclick({target:{closest:()=>({dataset:{choice:"soup"}})}});
  assert.equal(dialog.open,false);
  assert.match(days.innerHTML,/data-day="2"(?:(?!<\/li>)[\s\S])*href="#\/recipe\/soup"/);
});

test("fill uses each match before repeating and leaves the plan alone without matches", () => {
  const days = Array(7).fill(null);
  const ids = ["soup","rice","bread"];
  const filled = planner.fillDays(days,ids);
  assert.equal(filled.length,7);
  assert.deepEqual(new Set(filled.slice(0,3)),new Set(ids));
  assert.deepEqual(new Set(filled.slice(3,6)),new Set(ids));
  assert.ok(ids.includes(filled[6]));
  assert.deepEqual(planner.fillDays(days,[]),days);
  assert.deepEqual(planner.fillDays(days,["soup"]),Array(7).fill("soup"));
});

test("gap filling respects occupied days, avoids removed recipes and swaps just two slots", () => {
  const days = ["steak",null,"soup",null];
  const filled = planner.fillDays(days,["soup","rice","beans"],[null,"rice"]);
  assert.deepEqual(filled,["steak","beans","soup","rice"]);
  planner.swapDays(filled,0,3);
  assert.deepEqual(filled,["rice","beans","soup","steak"]);
  assert.deepEqual(planner.fillDays(filled,["cake"]),filled);
});

test("new plans start today with Main only and preserve the chosen length", () => {
  class LocalDate extends Date {
    constructor(...args) { super(...(args.length ? args : ["2026-12-31T23:59:59"])); }
  }
  const ui = runInNewContext(source+"\nWeekPlanner;",{Intl,crypto,Date:LocalDate});
  const plan = ui.newPlan(5);
  assert.equal(plan.start,"2026-12-31");
  const filters = ui.recipeFilters();
  assert.deepEqual([...filters.category],["Main"]);
  assert.equal(plan.days.length,5);
  assert.deepEqual(planner.matchingIds(filters,[{id:"a",category:"Starter"},{id:"b",category:"Dinner"}],{}),["b"]);
});

test("opening a saved Dinner filter selects Main without making the plan dirty",async()=>{
  const saved={...planner.newPlan(1),name:"Week",category:["Dinner","Sauce"],version:1};
  const localStorage={getItem:()=>JSON.stringify([saved])};
  const CookbookConnection={request:async()=>({plans:[saved]})};
  const ui=runInNewContext(source+"\nWeekPlanner;",{Intl,structuredClone,localStorage,CookbookConnection});
  for(const token of [null,"signed-in"]) {
    const {root,nodes} = plannerPage();
    let selected;
    await ui.mount(root,{token,collection:"family",recipes:[{id:"rice",category:"Main"}],
      favourites:()=>({}),isSignedIn:()=>false,onDirty(){},
      filterSelect(key,label,options,plan) {
        if(key==="category") selected=[...plan.category];
        return "";
      }});
    assert.deepEqual(selected,["Main","Sauce"]);
    assert.equal(nodes.get("#plan-matches").textContent,"1 matching recipe.");
    assert.equal(nodes.get("#save-plan").disabled,true);
  }
  assert.deepEqual(saved.category,["Dinner","Sauce"]);
});

test("signed-in filters persist independently when starting, reopening and reloading plans",async()=>{
  const saved = {...planner.newPlan(1),name:"Previous",version:2,source:"all",category:["Starter"]};
  const filters = {source:"favourites",category:[],meat:["Vegan"],ingredients:"!sugar",maxCookMinutes:40};
  const state = new Map([["filters",filters]]);
  const writes = [];
  const account = {
    load:async slot=>structuredClone(state.get(slot)),
    save(slot,value) { state.set(slot,structuredClone(value)); writes.push(slot); }
  };
  const CookbookConnection = {request:async()=>({plans:[saved]})};
  const ui = runInNewContext(source+"\nWeekPlanner;",{Intl,crypto,structuredClone,CookbookConnection});
  let shown;
  const options = {collection:"family",token:"user",account,isSignedIn:()=>true,onDirty(){},
    filterSelect(key,label,list,settings){shown=structuredClone(settings);return "";},
    recipes:[],favourites:()=>({})};
  const {root,nodes} = plannerPage();
  await ui.mount(root,options);
  assert.deepEqual(shown,filters);
  nodes.get("#plan-max-time").oninput({target:{value:"25",valueAsNumber:25,validity:{valid:true}}});
  assert.equal(nodes.get("#save-plan").disabled,true);
  nodes.get("#new-plan").onclick();
  assert.deepEqual(shown,{...filters,maxCookMinutes:25});
  assert.equal(state.get("planner").draft.name,"");
  nodes.get("#plan-picker").onclick({target:{closest:selector=>selector==="[data-plan]"?
    {dataset:{plan:saved.id},hasAttribute:()=>false}:null}});
  assert.equal(state.get("planner").planId,saved.id);
  await ui.mount(plannerPage().root,options);
  assert.deepEqual(shown,{...filters,maxCookMinutes:25});
  assert.deepEqual(writes,["filters","planner","planner"]);
});

test("deleting the open browser plan requires confirmation and leaves a new plan with the same filters",async()=>{
  const saved = {...planner.newPlan(2),name:"My week",version:1,maxCookMinutes:35};
  let plans = [saved], cleared, progress;
  const localStorage = {getItem:()=>JSON.stringify(plans),setItem:(key,value)=>{plans=JSON.parse(value);}};
  const sessionStorage = {getItem:()=>null,setItem:(key,value)=>{progress=JSON.parse(value);}};
  const ShoppingList = {removePlanList:id=>{cleared=id;}};
  const ui = runInNewContext(source+"\nWeekPlanner;",{Intl,crypto,structuredClone,localStorage,sessionStorage,ShoppingList});
  const {root,nodes} = plannerPage();
  await ui.mount(root,{collection:"family",recipes:[],favourites:()=>({}),filterSelect:()=>"",onDirty(){},toast(){}});
  const dialog=root.querySelector("#plan-delete-dialog");
  dialog.showModal=()=>{dialog.open=true;};
  dialog.close=()=>{dialog.open=false;};
  const remove={dataset:{deletePlan:saved.id}};
  nodes.get("#plan-picker").onclick({target:{closest:()=>remove}});
  assert.equal(dialog.open,true);
  assert.match(nodes.get("#plan-delete-message").textContent,/My week/);
  assert.deepEqual(plans,[saved]);
  await nodes.get("#plan-delete-confirm").onclick();
  assert.equal(dialog.open,false);
  assert.deepEqual(plans,[]);
  assert.equal(cleared,saved.id);
  assert.notEqual(progress.planId,saved.id);
  assert.equal(progress.filters.maxCookMinutes,35);
  assert.doesNotMatch(root.innerHTML,/My week/);
});

test("the grip, date and photo swap days while the full recipe text opens the recipe",async () => {
  const saved = {...planner.newPlan(1),start:"2027-01-11",days:["soup"],version:1};
  const localStorage = {getItem:()=>JSON.stringify([saved])};
  const ui = runInNewContext(source+"\nWeekPlanner;",{Intl,structuredClone,localStorage});
  const {root,nodes} = plannerPage();
  await ui.mount(root,{collection:"family",favourites:()=>({}),filterSelect:()=>"",onDirty(){},
    recipes:[{id:"soup",title:"Pea soup",category:"Main",meat_type:"Vegan",cook_time:20}],
    recipeURL:id=>"#/recipe/"+id,artwork:()=>'<img src="soup.jpg">',formatTime:minutes=>minutes+" min"});
  const row = nodes.get("#plan-days").innerHTML;
  const handle = row.match(/<button [^>]*draggable="true"[^>]*>(.*?)<\/button>/s)[1];
  assert.match(handle,/⠿.*Mon.*11 Jan.*<img src="soup.jpg">/s);
  const link = row.match(/<a [^>]*href="#\/recipe\/soup"[^>]*>(.*?)<\/a>/s)[1];
  assert.match(link,/Pea soup<small>Vegan · 20 min<\/small>/);
  assert.doesNotMatch(link,/plan-photo|plan-date|<img/);
});

test("Clear all waits for confirmation and keeps the dates and filters",async()=>{
  const saved = {...structuredClone(planner.newPlan(2)),name:"Week",start:"2027-01-11",days:["soup","soup"],version:1,meat:["Vegan"]};
  const localStorage = {getItem:()=>JSON.stringify([saved])};
  let draft;
  const sessionStorage = {getItem:()=>null,setItem:(key,value)=>{ draft=JSON.parse(value).draft; }};
  const ui = runInNewContext(source+"\nWeekPlanner;",{Intl,structuredClone,localStorage,sessionStorage});
  const {root,nodes} = plannerPage();
  await ui.mount(root,{collection:"family",favourites:()=>({}),filterSelect:()=>"",onDirty(){},
    recipes:[{id:"soup",category:"Main",title:"Soup",meat_type:"Vegan"}],
    recipeURL:id=>"#/recipe/"+id,artwork:()=>"",formatTime:()=>""});
  const dialog = nodes.get("#plan-clear-dialog");
  dialog.showModal = () => { dialog.open=true; };
  dialog.close = () => { dialog.open=false; };
  assert.match(root.innerHTML,/<form method="dialog"[^>]*>\s*<button[^>]*autofocus>Cancel/);
  nodes.get("#plan-clear").onclick();
  assert.equal(dialog.open,true);
  dialog.close();
  assert.equal(nodes.get("#plan-progress").textContent,"2 of 2 days filled");
  assert.equal(draft,undefined);

  nodes.get("#plan-clear").onclick();
  nodes.get("#plan-clear-confirm").onclick();
  assert.equal(dialog.open,false);
  const {meat,...schedule} = saved;
  assert.deepEqual(draft,{...schedule,days:[null,null]});
  assert.equal(nodes.get("#plan-clear").disabled,true);
  assert.equal(nodes.get("#plan-fill").textContent,"Generate plan");
});

test("removing a meal offers Fill empty days and filling the last gap restores Save",async()=>{
  const localStorage = {getItem:()=>null};
  const ui = runInNewContext(source+"\nWeekPlanner;",{Intl,crypto,localStorage});
  const {root,nodes} = plannerPage();
  await ui.mount(root,{collection:"family",favourites:()=>({}),filterSelect:()=>"",onDirty(){},
    recipes:[{id:"soup",category:"Main",title:"Soup"}],
    recipeURL:id=>"#/recipe/"+id,artwork:()=>"",formatTime:()=>""});
  const fill = nodes.get("#plan-fill"), save = nodes.get("#save-plan");
  assert.match(root.innerHTML,/placeholder="World Nom-ination" value=""/);
  assert.doesNotMatch(root.innerHTML,/plan-tip|plan-scope/);
  assert.equal(fill.textContent,"Generate plan");
  fill.onclick();
  assert.equal(fill.hidden,true);
  assert.match(save.className,/button-primary/);
  nodes.get("#plan-days").onclick({target:{closest:selector=>selector==="[data-remove]"?{dataset:{remove:"5"}}:null}});
  assert.equal(fill.hidden,false);
  assert.equal(fill.disabled,false);
  assert.equal(fill.textContent,"Fill empty days");
  assert.match(save.className,/button-ghost/);
  assert.equal(nodes.get("#plan-progress").textContent,"6 of 7 days filled");
  fill.onclick();
  assert.equal(nodes.get("#plan-progress").textContent,"7 of 7 days filled");
  assert.equal(fill.hidden,true);
  assert.match(save.className,/button-primary/);
  assert.equal(save.disabled,false);
});

test("planner includes or excludes direct and nested tags, preserving multiword filters", () => {
  const plan = planner.recipeFilters();
  const recipes = [
    {id:"a",category:"Main",ingredients:[{name:"Tamari",tags:["Soy Sauce"]}]},
    {id:"b",category:"Main",ingredients:[{name:"Seasoning",tags:["salt"],ingredient:{tags:["soy sauce"]}}]},
    {id:"c",category:"Main",ingredients:[{name:"Soy milk"},{name:"Chilli sauce"}]}
  ];
  const filter = {term:"soy sauce",exclude:false};
  plan.ingredients = planner.ingredientQuery([],"soy sauce");
  assert.equal(plan.ingredients,'"soy sauce"');
  assert.deepEqual(planner.matchingIds(plan,recipes,{}),["a","b"]);
  filter.exclude = true;
  plan.ingredients = planner.ingredientQuery([filter]);
  assert.equal(plan.ingredients,'!"soy sauce"');
  assert.deepEqual(planner.matchingIds(plan,recipes,{}),["c"]);
  assert.equal(planner.ingredientQuery([filter],"Soy sauce, !salt"),'"Soy sauce" !salt');
  assert.equal(planner.ingredientQuery([],"tomato !sugar"),"tomato !sugar");
});

test("Save keeps guest plans in this browser and sends signed-in changes only to the account", async () => {
  const cache = new Map(), requests = [];
  const localStorage = {getItem:key => cache.get(key),setItem:(key,value) => cache.set(key,value)};
  const CookbookConnection = {async request(path,{token,method,body}) {
    requests.push({path,token,method,body});
    if(token==="expired") throw new Error("Session expired");
    if(method==="DELETE") return {deleted:true};
    return {plan:{...body,version:1}};
  }};
  const storage = runInNewContext(source.replace("return {mount,newPlan,", "return {storage,mount,newPlan,")+
    "\nWeekPlanner.storage;",{Intl,localStorage,CookbookConnection});
  const guest = storage("family");
  await guest.save({...planner.newPlan(),name:"Guest week"});
  assert.equal(requests.length,0);
  assert.equal((await storage("family").load())[0].name,"Guest week");
  const accountPlan = {...planner.newPlan(),name:"Account week"};
  await storage("family","signed-in").save(accountPlan);
  assert.equal(requests[0].path,"/api/plans?collection=family");
  assert.equal(requests[0].token,"signed-in");
  assert.equal(requests[0].method,"PUT");
  assert.equal(requests[0].body,accountPlan);
  await storage("family","signed-in").remove({...accountPlan,version:1});
  assert.equal(requests[1].method,"DELETE");
  assert.deepEqual({...requests[1].body},{id:accountPlan.id,version:1});
  await assert.rejects(storage("family","expired").save(accountPlan),/Session expired/);
  assert.deepEqual(Array.from(await guest.load(),plan=>plan.name),["Guest week"]);
});

test("picker uses inclusive local dates independently of saved status", () => {
  const plan = {id:"week",name:"New Year",status:"active",start:"2026-12-30",days:Array(4).fill(null)};
  const period = date => planner.planPeriod(plan,new Date(date));
  assert.equal(period("2026-12-29T23:59:59"),"future");
  assert.equal(period("2026-12-30T00:00:00"),"current");
  assert.equal(period("2027-01-02T23:59:59"),"current");
  assert.equal(period("2027-01-03T00:00:00"),"past");
  const completed = {...plan,name:"Old & done",id:"past",status:"completed",start:"2001-01-02"};
  const local = {...plan,name:"Browser",id:"future",start:"2999-01-01"};
  const html = planner.planPicker([plan,completed],[local],plan);
  assert.doesNotMatch(html,/Active|Completed|>Old</);
  assert.match(html,/aria-current="true"/);
  assert.match(html,/data-period="past"[\s\S]*Old &amp; done/);
  assert.match(html,/data-delete-plan="past"/);
  assert.doesNotMatch(html,/data-delete-plan="future"/);
  assert.match(html,/Copy from this browser[\s\S]*data-period="future" data-copy/);
});

test("scheduled meals keep the original day of repeated recipes across gaps and month ends", () => {
  const soup = {id:"soup",title:"Soup"};
  const plan = {start:"2026-12-31",days:["soup",null,"missing","soup"]};
  const meals = planner.scheduledMeals(plan,new Map([[soup.id,soup]]));
  assert.deepEqual(JSON.parse(JSON.stringify(meals)),[
    {recipe:soup,dayNumber:1,day:"Thu 31 Dec",start:"2026-12-31",end:"2027-01-01"},
    {recipe:soup,dayNumber:4,day:"Sun 3 Jan",start:"2027-01-03",end:"2027-01-04"}
  ]);
});

test("plan portions apply to repeated meals with independent overrides by day",async()=>{
  const soup = {id:"soup",category:"Main",title:"Soup",servings:2};
  const saved = {...planner.newPlan(3),name:"Week",days:["soup",null,"soup"],dayServings:{2:6},version:1};
  let draft, defaultServings = 4;
  const localStorage = {getItem:()=>JSON.stringify([saved])};
  const sessionStorage = {getItem:()=>null,setItem:(key,value)=>{ draft=JSON.parse(value).draft; }};
  const ui = runInNewContext(source+"\nWeekPlanner;",{Intl,crypto,structuredClone,localStorage,sessionStorage});
  const {root,nodes} = plannerPage();
  await ui.mount(root,{collection:"family",defaultServings,saveDefaultServings:value=>{ defaultServings=value; },favourites:()=>({}),filterSelect:()=>"",onDirty(){},recipes:[soup],
    recipeURL:(id,count)=>"#/recipe/"+id+"?servings="+count,artwork:()=>"",formatTime:()=>""});
  assert.match(root.innerHTML,/id="plan-servings"[^>]*value="4"/);
  const days = nodes.get("#plan-days");
  assert.match(days.innerHTML,/soup\?servings=4[\s\S]*soup\?servings=6/);
  const counts = () => Array.from(ui.scheduledMeals(draft || saved,new Map([["soup",soup]]),defaultServings),meal=>meal.recipe.plannedServings);
  nodes.get("#plan-servings").oninput({target:{value:"5",valueAsNumber:5,validity:{valid:true}}});
  nodes.get("#plan-servings").onchange({target:nodes.get("#plan-servings")});
  assert.equal(defaultServings,5);
  assert.equal(nodes.get("#save-plan").disabled,true);
  assert.equal(draft,undefined);
  assert.deepEqual(counts(),[5,6]);
  const input = {dataset:{dayServings:"2"},matches:()=>true,validity:{valid:true},closest:()=>({querySelector:()=>null})};
  days.oninput({target:{...input,value:"",valueAsNumber:NaN}});
  assert.deepEqual(counts(),[5,5]);
  days.oninput({target:{...input,value:"3",valueAsNumber:3}});
  assert.deepEqual(counts(),[5,3]);
  assert.equal(Object.hasOwn(draft,"servings"),false);
  assert.deepEqual(draft.dayServings,{2:3});
  assert.equal(soup.servings,2);
  assert.equal(soup.plannedServings,undefined);
});

test("drafts and saved plans keep their dates while new plans start today and inherit the user count",async()=>{
  class LocalDate extends Date {
    constructor(...args) { super(...(args.length ? args : ["2027-01-05T00:15:00"])); }
  }
  const old = {...planner.newPlan(2),name:"Previous",start:"2026-12-01",version:1};
  const empty = {...planner.newPlan(2),start:"2026-12-15"};
  for(const draft of [null,empty,{...empty,days:["soup",null]}]) {
    const localStorage = {getItem:()=>JSON.stringify([old])};
    const sessionStorage = {getItem:()=>JSON.stringify({planId:draft?.id || old.id,draft}),setItem(){}};
    const ui = runInNewContext(source+"\nWeekPlanner;",{Intl,crypto,Date:LocalDate,structuredClone,localStorage,sessionStorage});
    const {root,nodes} = plannerPage();
    let count = 4;
    await ui.mount(root,{collection:"family",defaultServings:count,saveDefaultServings:value=>{ count=value; },
      favourites:()=>({}),filterSelect:()=>"",onDirty(){},recipes:[]});
    const start = () => root.innerHTML.match(/id="plan-start"[^>]*value="([^"]+)"/)[1];
    assert.equal(start(),draft?.start ?? old.start);
    if(!draft) {
      const field = nodes.get("#plan-servings");
      field.oninput({target:{value:"6",valueAsNumber:6,validity:{valid:true}}});
      field.onchange({target:field});
      nodes.get("#new-plan").onclick();
      assert.equal(count,6);
      assert.equal(start(),"2027-01-05");
      assert.match(root.innerHTML,/id="plan-servings"[^>]*value="6"/);
      assert.doesNotMatch(root.innerHTML,/plan-servings-tip/);
    }
  }
});

test("removing, clearing or trimming the last meal preserves an explicit future start through reload",async()=>{
  let backup;
  const localStorage = {getItem:()=>null};
  const sessionStorage = {getItem:()=>backup,setItem:(key,value)=>{backup=value;}};
  const load = () => runInNewContext(source+"\nWeekPlanner;",{Intl,crypto,localStorage,sessionStorage,confirm:()=>true});
  const options = {collection:"family",recipes:[{id:"soup",category:"Main",title:"Soup"}],
    favourites:()=>({}),filterSelect:()=>"",onDirty(){},recipeURL:()=>"#",artwork:()=>"",formatTime:()=>""};
  const {root,nodes} = plannerPage();
  await load().mount(root,options);
  const start = nodes.get("#plan-start"), days = nodes.get("#plan-days");
  start.value = "2099-12-01";
  start.onchange({target:start});
  const add = () => days.onchange({target:{matches:()=>true,value:"soup",closest:()=>({dataset:{day:"3"}})}});
  const expectEmpty = () => {
    assert.equal(start.value,"2099-12-01");
    const {draft} = JSON.parse(backup);
    assert.equal(draft.start,start.value);
    assert.equal(draft.days.some(Boolean),false);
  };
  add();
  days.onclick({target:{closest:selector=>selector==="[data-remove]"?{dataset:{remove:"3"}}:null}});
  expectEmpty();
  add();
  nodes.get("#plan-clear-dialog").close=()=>{};
  nodes.get("#plan-clear-confirm").onclick();
  expectEmpty();
  add();
  const length = nodes.get("#plan-length");
  length.valueAsNumber=2;
  length.onchange({target:length});
  expectEmpty();
  const next=plannerPage();
  await load().mount(next.root,options);
  assert.match(next.root.innerHTML,/id="plan-start"[^>]*value="2099-12-01"/);
  assert.equal(next.nodes.get("#plan-progress").textContent,"0 of 2 days filled");
});

test("draft checks follow planner recovery and discard, and move to a new checklist only on named save",async()=>{
  for(const token of [null,"signed-in"]) {
    const browser=new Map(), slots=new Map();
    let draft,back,session;
    const localStorage={getItem:key=>browser.get(key),setItem:(key,value)=>browser.set(key,value)};
    const sessionStorage={getItem:()=>session,setItem:(key,value)=>{session=value;}};
    const account={
      load:async slot=>slots.get(slot),
      save(slot,state,options){ slots.set(slot,structuredClone(state)); if(slot!=="planner") assert.equal(options.create,true); }
    };
    const CookbookConnection={request:async(path,{method,body})=>method ? {plan:{...body,version:1}} : {plans:[]}};
    const ShoppingList={
      showPlanList(page,plan,meals,toast,backToPlan,source){ draft=source; back=backToPlan; },
      saveBrowserPlanList(id,data){ slots.set(id,structuredClone(data)); }
    };
    const options={collection:"family",token,account,isSignedIn:()=>true,toast(){},favourites:()=>({}),
      recipes:[{id:"soup",category:"Main",title:"Soup"}],filterSelect:()=>"",onDirty(){},
      recipeURL:()=>"#",artwork:()=>"",formatTime:()=>""};
    async function open() {
      const {root,nodes}=plannerPage();
      const ui=runInNewContext(source+"\nWeekPlanner;",{Intl,crypto,structuredClone,localStorage,sessionStorage,
        ShoppingList,CookbookConnection,confirm:()=>true});
      await ui.mount(root,options);
      return nodes;
    }
    const progress=()=>token ? slots.get("planner") : JSON.parse(session);
    let nodes=await open();
    const checks={items:[{id:"onion",quantity:"2"}],notes:"Bring bags"};
    function edit() {
      nodes.get("#plan-fill").onclick();
      nodes.get("#plan-shop").onclick();
      assert.equal(draft.checklist,null);
      draft.save(checks,{typing:true});
      assert.deepEqual(progress().checklist,checks);
      assert.equal(slots.has(progress().planId),false);
    }
    edit();
    const discarded=progress().planId;
    back();
    nodes.get("#new-plan").onclick();
    assert.equal(progress().checklist,null);
    assert.notEqual(progress().planId,discarded);
    edit();
    const id=progress().planId;
    draft=null;
    nodes=await open();
    assert.deepEqual(structuredClone(draft.checklist),checks);
    back();
    nodes.get("#plan-name").value="Week";
    await nodes.get("#save-plan").onclick();
    assert.deepEqual(slots.get(id),checks);
    assert.equal(slots.has(discarded),false);
    assert.equal(progress().draft,null);
    assert.equal(Object.hasOwn(progress(),"checklist"),false);
  }
});

test("Add to calendar is restricted to the current session and disabled for an empty plan", async () => {
  const localStorage = {getItem:()=>null};
  const CookbookConnection = {request:async()=>({plans:[]})};
  const ui = runInNewContext(source+"\nWeekPlanner;",{Intl,crypto,localStorage,CookbookConnection});
  for(const token of [null,"expired","current"]) {
    const {root,nodes} = plannerPage();
    await ui.mount(root,{token,collection:"family",recipes:[],isSignedIn:value=>value==="current",
      favourites:()=>({}),filterSelect:()=>"",onDirty(){},accountEmail:"reader@example.com"});
    assert.equal(root.innerHTML.includes("Add to calendar"),token==="current");
    assert.doesNotMatch(root.innerHTML,/reader@example.com|Drafts sync|Drafts stay/);
    if(token==="current") assert.equal(nodes.get("#plan-calendar").disabled,true);
  }
});

test("an unfinished guest plan survives a recipe visit and tab reload without creating a named plan",async()=>{
  const session = new Map();
  const sessionStorage = {getItem:key=>session.get(key),setItem:(key,value)=>session.set(key,value)};
  const localStorage = {getItem:()=>null,setItem:assert.fail};
  const load = () => runInNewContext(source+"\nWeekPlanner;",{Intl,crypto,structuredClone,localStorage,sessionStorage});
  let opened, dirty;
  const options = {collection:"family",recipes:[{id:"soup",category:"Main",title:"Soup",cook_time:30}],
    favourites:()=>({}),filterSelect:()=>"",onDirty:check=>{ dirty=check; },recipeURL:id=>"#/recipe/"+id,
    artwork:()=>"",formatTime:()=>"",openRecipe:href=>{ opened=href; }};
  const {root,nodes} = plannerPage();
  await load().mount(root,options);
  nodes.get("#plan-name").oninput({target:{value:"Half done"}});
  nodes.get("#plan-max-time").oninput({target:{value:"35",valueAsNumber:35,validity:{valid:true}}});
  const days = nodes.get("#plan-days");
  days.onchange({target:{matches:()=>true,value:"soup",closest:()=>({dataset:{day:"3"}})}});
  assert.equal(dirty(),false);
  assert.doesNotMatch(days.innerHTML,/target="_blank"/);
  days.onclick({preventDefault(){},target:{closest:selector=>selector===".plan-recipe"?{getAttribute:()=>"#/recipe/soup"}:null}});
  assert.equal(opened,"#/recipe/soup");
  const next = plannerPage();
  await load().mount(next.root,options);
  assert.match(next.root.innerHTML,/value="Half done"/);
  assert.match(next.root.innerHTML,/id="plan-max-time"[^>]+value="35"/);
  assert.match(next.nodes.get("#plan-days").innerHTML,/data-day="3"[\s\S]*href="#\/recipe\/soup"/);
  assert.equal(next.nodes.get("#plan-progress").textContent,"1 of 7 days filled");
  const separate = plannerPage();
  await load().mount(separate.root,{...options,collection:"st-lucia"});
  assert.doesNotMatch(separate.root.innerHTML,/Half done/);
});

test("returning from a recipe restores the signed-in draft and scroll without waiting for the server",async()=>{
  let reads=0,scrollY,backup;
  const saved = {...planner.newPlan(1),days:["rice"],version:3,name:"Week"};
  const CookbookConnection = {request:async()=>{ reads++; return {plans:[saved]}; }};
  const ui = runInNewContext(source+"\nWeekPlanner;",{Intl,structuredClone,CookbookConnection,
    requestAnimationFrame:fn=>fn(),window:{scrollTo:(x,y)=>{ scrollY=y; }}});
  const options = {collection:"family",token:"signed-in",isSignedIn:()=>true,
    account:{load:async()=>null,save:(slot,state)=>{ backup=structuredClone(state); }},
    recipes:[{id:"rice",category:"Main",title:"Rice"}],favourites:()=>({}),filterSelect:()=>"",onDirty(){},
    recipeURL:id=>"#/recipe/"+id,artwork:()=>"",formatTime:()=>"",openRecipe(){}};
  const {root,nodes} = plannerPage();
  await ui.mount(root,options);
  nodes.get("#plan-name").oninput({target:{value:"Edited"}});
  assert.equal(backup.draft.name,"Edited");
  assert.equal(backup.draft.version,3);
  nodes.get("#plan-days").onclick({preventDefault(){},target:{closest:()=>({getAttribute:()=>"#/recipe/rice"})}});
  const next = plannerPage();
  await ui.mount(next.root,{...options,scrollY:562});
  assert.equal(reads,1);
  assert.equal(scrollY,562);
  assert.match(next.root.innerHTML,/value="Edited"/);
  assert.equal(next.nodes.get("#save-plan").disabled,false);

  const other = plannerPage();
  const account = {load:async slot=>slot==="planner" ? backup : null,save:assert.fail};
  await ui.mount(other.root,{...options,account});
  assert.equal(reads,2);
  assert.match(other.root.innerHTML,/value="Edited"/);
  assert.equal(other.nodes.get("#save-plan").disabled,false);
});

test("touch reordering suppresses native selection on the handle and swaps the intended rows",()=>{
  const listeners = {};
  const rows = [0,1].map(index=>({index,classList:{add(){},remove(){}},getBoundingClientRect:()=>({top:50,height:80})}));
  const manager = {addEventListener:(type,fn)=>{listeners[type]=fn;},contains:row=>rows.includes(row)};
  const document = {elementFromPoint:()=>({closest:()=>rows[1]})};
  const forms = runInNewContext(source+"\nForms;",{Intl,document});
  let captured,prevented=false,swap;
  const handle = {closest:()=>rows[0],setPointerCapture:id=>{captured=id;}};
  forms.bindRowReordering(manager,{rowSelector:".plan-day",handleSelector:".ingredient-drag-handle",swap:true},
    (from,to)=>{ swap=[from.index,to.index]; });
  const event = {isPrimary:true,pointerType:"touch",button:0,pointerId:42,clientX:5,clientY:20,
    target:{closest:()=>handle},preventDefault(){ prevented=true; }};
  listeners.pointerdown(event);
  assert.equal(captured,42);
  assert.equal(prevented,true);
  listeners.pointermove({...event,clientY:95});
  listeners.pointerup({...event,clientY:95});
  assert.deepEqual(swap,[0,1]);
});
