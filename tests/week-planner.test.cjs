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
    if(!nodes.has(selector)) nodes.set(selector,{value:"",querySelector,addEventListener(){}});
    return nodes.get(selector);
  }
  const root = {isConnected:true,querySelector,querySelectorAll:()=>[]};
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

test("new plans start with Main only and preserve the chosen length", () => {
  const plan = planner.newPlan(5);
  assert.deepEqual([...plan.category],["Main"]);
  assert.equal(plan.days.length,5);
  assert.deepEqual(planner.matchingIds(plan,[{id:"a",category:"Starter"},{id:"b",category:"Dinner"}],{}),["b"]);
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

test("planner includes or excludes direct and nested tags, preserving multiword filters", () => {
  const plan = planner.newPlan();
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
  assert.doesNotMatch(html,/Active/);
  assert.match(html,/aria-current="true"/);
  assert.match(html,/Completed[\s\S]*data-period="past"[\s\S]*Old &amp; done/);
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

test("Add to calendar is restricted to the current session and disabled for an empty plan", async () => {
  const localStorage = {getItem:()=>null};
  const CookbookConnection = {request:async()=>({plans:[]})};
  const ui = runInNewContext(source+"\nWeekPlanner;",{Intl,crypto,localStorage,CookbookConnection});
  for(const token of [null,"expired","current"]) {
    const {root,nodes} = plannerPage();
    await ui.mount(root,{token,collection:"family",recipes:[],isSignedIn:value=>value==="current",
      favourites:()=>({}),filterSelect:()=>"",onDirty(){},accountEmail:"reader@example.com"});
    assert.equal(root.innerHTML.includes("Add to calendar"),token==="current");
    if(token==="current") assert.equal(nodes.get("#plan-calendar").disabled,true);
  }
});
