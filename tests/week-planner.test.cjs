const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const test = require("node:test");
const {runInNewContext} = require("node:vm");

const source = ["cookbookSettings.js","forms.js","weekPlanner.js"]
  .map(file => readFileSync(join(__dirname,"..","frontend",file),"utf8")).join("\n");
const planner = runInNewContext(source+"\nWeekPlanner;",{Intl,crypto});

test("planner combines source, multiple classifications, categories and ingredient terms", () => {
  const plan = {source:"all",category:["Dinner"],meat:["Vegetarian","Vegan"],ingredients:"tomato !sugar"};
  const recipe = (id,meat_type,category="Dinner",extra=[]) =>
    ({id,title:"Tomato soup",meat_type,category,ingredients:[{name:"Tomatoes"},...extra]});
  const recipes = [recipe("a","Vegetarian"),recipe("b","Vegan"),recipe("c","Beef"),
    recipe("d","Vegan","Dinner",[{name:"Caster sugar"}]),recipe("e","Vegan","Starter"),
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

test("new plans start with Dinner only and preserve the chosen length", () => {
  const plan = planner.newPlan(5);
  assert.deepEqual([...plan.category],["Dinner"]);
  assert.equal(plan.days.length,5);
  assert.deepEqual(planner.matchingIds(plan,[{id:"a",category:"Starter"},{id:"b",category:"Dinner"}],{}),["b"]);
});

test("planner includes or excludes direct and nested tags, preserving multiword filters", () => {
  const plan = planner.newPlan();
  const recipes = [
    {id:"a",category:"Dinner",ingredients:[{name:"Tamari",tags:["Soy Sauce"]}]},
    {id:"b",category:"Dinner",ingredients:[{name:"Seasoning",tags:["salt"],ingredient:{tags:["soy sauce"]}}]},
    {id:"c",category:"Dinner",ingredients:[{name:"Soy milk"},{name:"Chilli sauce"}]}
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
