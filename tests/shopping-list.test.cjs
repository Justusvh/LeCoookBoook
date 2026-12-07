const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const unitsSource = readFileSync(join(__dirname,"..","recipeUnits.js"),"utf8");
const inventorySource = readFileSync(join(__dirname,"..","inventory.js"),"utf8");
const shoppingSource = readFileSync(join(__dirname,"..","shoppingList.js"),"utf8");
const KEY = "lecoookboook.shopping-list.v1";

function shopping({storage = new Map(),failRead = false,failWrite = false} = {}) {
  const localStorage = {
    getItem:key => { if(failRead) throw Error("Denied"); return storage.get(key) ?? null; },
    setItem:(key,value) => { if(failWrite) throw Error("Quota exceeded"); storage.set(key,value); }
  };
  const Forms = {escapeHtml:value => String(value).replace(/[&<>"']/g,char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[char]))};
  return runInNewContext(`${unitsSource}\n${inventorySource}\n${shoppingSource}\nShoppingList;`,{localStorage,Forms,Intl});
}
const recipe = (id,ingredients,servings = 2) => ({id,title:id,servings,ingredients:ingredients.map(([name,quantity]) => ({name,quantity}))});

test("scales selected recipes and combines aliases and compatible measurements",() => {
  const list = shopping();
  const recipes = [recipe("pasta",[["Tomatoes","500 g"],["Milk","100 ml"],["Onions","1"]]),recipe("soup",[["Tomato","0.5 kg"],["Milk","0.5 l"],["Onion","2"]])];
  const rows = list.generate(recipes,[{id:"pasta",servings:4},{id:"soup",servings:2}]);
  assert.equal(rows.length,3);
  assert.equal(rows.find(row => row.name === "Tomato").quantity,"1.5 kg");
  assert.equal(rows.find(row => row.name === "Milk").quantity,"700 mL");
  assert.equal(rows.find(row => row.name === "Onion").quantity,"4");
  assert.equal(rows.find(row => row.name === "Tomato").sources.length,2);
});

test("combines spoon measures without losing fractions and preserves incompatible dimensions",() => {
  const list = shopping();
  const recipes = [recipe("sauce",[["Olive Oil","1 tbsp"],["Olive Oil","1 1/2 tsp"],["Garlic","2 cloves"],["Garlic","1 head"],["Garlic","10 g"]])];
  const rows = list.generate(recipes,[{id:"sauce",servings:2}]);
  assert.equal(rows.find(row => row.name === "Olive Oil").quantity,"22.2 mL");
  assert.equal(rows.filter(row => row.name === "Garlic").length,3);
});

test("preserves ranges, package sizes and descriptive amounts instead of summing lower bounds",() => {
  const list = shopping();
  const recipes = [recipe("soup",[["Salt","to taste"],["Carrot","2–3"],["Canned Tomatoes","1 can (400 g)"],["Canned Tomatoes","1 can (800 g)"],["Milk","1,000 ml"]])];
  const rows = list.generate(recipes,[{id:"soup",servings:4}]);
  assert.equal(rows.length,5);
  assert.equal(rows.find(row => row.name === "Salt").quantity,"to taste");
  assert.equal(rows.find(row => row.name === "Salt").warning,"Check recipe amounts");
  assert.equal(rows.find(row => row.name === "Carrot").quantity,"4–6");
  assert.equal(rows.filter(row => row.name === "Canned Tomatoes").length,2);
  assert.equal(rows.find(row => row.quantity.includes("400 g")).quantity,"2 cans (400 g each)");
  assert.equal(rows.find(row => row.name === "Milk").quantity,"1,000 ml");
});

test("recipes without serving counts keep original quantities and zero quantities survive",() => {
  const list = shopping();
  const recipes = [recipe("sauce",[["Salt","0 g"],["Milk","100 ml"]],null)];
  const rows = list.generate(recipes,[{id:"sauce",servings:10}]);
  assert.equal(rows.find(row => row.name === "Salt").quantity,"0 g");
  assert.equal(rows.find(row => row.name === "Milk").quantity,"100 mL");
});

test("identical amounts that cannot be summed retain every recipe's demand",() => {
  const list = shopping();
  const recipes = [recipe("soup",[["Canned Tomatoes","1 can (400 g)"],["Canned Tomatoes","1 can (400 g)"]]),recipe("stew",[["Canned Tomatoes","1 can (400 g)"]])];
  const rows = list.generate(recipes,[{id:"soup",servings:2},{id:"stew",servings:2}]);
  assert.equal(rows.length,3);
  assert.equal(new Set(rows.map(row => row.id)).size,3);
  assert.equal(rows.filter(row => row.quantity === "1 can (400 g)").length,3);
});

test("detail additions persist, replace servings without duplicating recipes, and retain original scaling",() => {
  const storage = new Map();
  const first = shopping({storage});
  const pasta = recipe("pasta",[["Pasta","250 g"]],2);
  first.setRecipe(pasta,4);
  assert.equal(first.hasRecipe(pasta,4),true);
  assert.equal(first.hasRecipe(pasta,2),false);
  assert.equal(first.hasRecipe({...pasta,ingredients:[{name:"Pasta",quantity:"500 g"}]},4),false);
  assert.equal(first.getState().items[0].quantity,"500 g");
  const restored = shopping({storage});
  assert.equal(restored.getState().selections[0].baseServings,2);
  assert.equal(restored.hasRecipe(pasta,4),true);
  restored.setRecipe(pasta,6);
  assert.equal(restored.getState().items[0].quantity,"750 g");
  assert.equal(restored.getState().selections.length,1);
  restored.setRecipe(recipe("sauce",[["Pasta","250 g"]]),2);
  assert.equal(restored.getState().items[0].quantity,"1 kg");
});

test("ingredient-aware shopping totals combine flour cups with grams and keep stock as volume",() => {
  const list = shopping();
  const recipes = [recipe("pie",[["Flour","1 cup"],["Vegetable stock","1 cup"]]),recipe("sauce",[["Flour","120 g"],["Vegetable stock","250 ml"]])];
  const rows = list.generate(recipes,[{id:"pie",servings:2},{id:"sauce",servings:2}]);
  assert.equal(rows.length,2);
  assert.equal(rows.find(row=>row.name === "Flour").quantity,"240 g");
  assert.equal(rows.find(row=>row.name === "Flour").sources[0].quantity,"120 g");
  assert.equal(rows.find(row=>row.name === "Vegetable stock").quantity,"487 mL");
  const imperial = list.generate(recipes,[{id:"pie",servings:2},{id:"sauce",servings:2}],"imperial");
  assert.equal(imperial.find(row=>row.name === "Flour").quantity,"8.47 oz");
  assert.equal(imperial.find(row=>row.name === "Vegetable stock").quantity,"17.1 fl oz");
});

test("saved flour lists migrate from volume to mass before checkboxes are used",() => {
  const storage = new Map();
  const flour = recipe("bread",[["Flour","1 cup"]]);
  shopping({storage}).setRecipe(flour,2);
  const saved = JSON.parse(storage.get(KEY));
  saved.generated = JSON.stringify({version:2,selections:saved.selections});
  saved.items[0].id = JSON.stringify(["flour","volume",""]);
  saved.items[0].quantity = "237 mL";
  saved.items[0].checked = true;
  storage.set(KEY,JSON.stringify(saved));
  const list = shopping({storage});
  const html = list.render([flour]);
  assert.equal(list.getState().items[0].quantity,"120 g");
  assert.equal(list.getState().items[0].checked,false);
  assert.match(list.getState().items[0].id,/mass/);
  assert.match(html,/120 g/);
  assert.equal(JSON.parse(storage.get(KEY)).items[0].quantity,"120 g");
});

test("checked items survive regeneration only while their total amount stays the same",() => {
  const storage = new Map();
  const pasta = recipe("pasta",[["Pasta","250 g"]]);
  shopping({storage}).setRecipe(pasta,2);
  const saved = JSON.parse(storage.get(KEY));
  saved.items[0].checked = true;
  storage.set(KEY,JSON.stringify(saved));
  const list = shopping({storage});
  list.setRecipe(pasta,2);
  assert.equal(list.getState().items[0].checked,true);
  list.setRecipe(pasta,4);
  assert.equal(list.getState().items[0].checked,false);
});

test("opening a saved list automatically applies pending servings and updated recipe amounts",() => {
  const storage = new Map();
  const pasta = recipe("pasta",[["Pasta","250 g"]]);
  shopping({storage}).setRecipe(pasta,2);
  const saved = JSON.parse(storage.get(KEY));
  saved.selections[0].servings = 4;
  saved.items[0].checked = true;
  storage.set(KEY,JSON.stringify(saved));
  const list = shopping({storage});
  list.render([pasta]);
  assert.equal(list.getState().items[0].quantity,"500 g");
  assert.equal(list.getState().items[0].checked,false);
  assert.equal(JSON.parse(storage.get(KEY)).items[0].quantity,"500 g");
  assert.match(list.listText(),/4 servings/);
  list.render([recipe("pasta",[["Pasta","500 g"]])]);
  assert.equal(list.getState().items[0].quantity,"1 kg");
});

test("metric defaults convert totals and source amounts with a clean switch in the list header",() => {
  const list = shopping();
  const sauce = recipe("sauce",[["Olive Oil","1 tbsp"],["Butter","2 oz"],["Salt","to taste"]]);
  list.setRecipe(sauce,2);
  const state = list.getState();
  assert.equal(state.unitSystem,"metric");
  assert.equal(state.items.find(item => item.name === "Olive Oil").quantity,"14.8 mL");
  assert.equal(state.items.find(item => item.name === "Butter").sources[0].quantity,"56.7 g");
  const html = list.render([sauce]);
  assert.match(html,/role="switch" aria-label="Use imperial units" aria-checked="false"/);
  assert.doesNotMatch(html,/2 selected|1 selected|Your list updates automatically/);
});

test("switching units preserves checkmarks and raw recipe quantities and persists the display preference",() => {
  const storage = new Map();
  const sauce = recipe("sauce",[["Olive Oil","1/3 cup"],["Butter","1 kg"],["Salt","to taste"],["Canned Tomatoes","1 can (400 g)"]]);
  shopping({storage}).setRecipe(sauce,2);
  const saved = JSON.parse(storage.get(KEY));
  saved.items.forEach(item => { item.checked = true; });
  storage.set(KEY,JSON.stringify(saved));
  const list = shopping({storage});
  const before = JSON.stringify(list.getState().items);
  list.setUnitSystem("imperial");
  assert.equal(list.getState().unitSystem,"imperial");
  assert.match(list.listText(),/\[x\] Butter — 2.2 lb/);
  assert.match(list.listText(),/\[x\] Olive Oil — 2.78 fl oz/);
  assert.match(list.listText(),/\[x\] Canned Tomatoes — 1 can \(14.1 oz\)/);
  assert.match(list.listText(),/\[x\] Salt — to taste/);
  assert.equal(shopping({storage}).getState().unitSystem,"imperial");
  for(let index = 0; index < 10; index++) {
    list.setUnitSystem("metric");
    assert.match(list.listText(),/Olive Oil — 78.9 mL/);
    list.setUnitSystem("imperial");
  }
  assert.equal(JSON.stringify(list.getState().items),before);
  assert.equal(list.getState().selections[0].ingredients[0].quantity,"1/3 cup");
  list.setRecipe(recipe("pasta",[["Pasta","250 g"]]),2);
  assert.equal(list.getState().unitSystem,"imperial");
  assert.equal(list.getState().items.find(item => item.name === "Olive Oil").checked,true);
});

test("upgrading a saved spoon amount to metric keeps its checkmark",() => {
  const storage = new Map();
  const sauce = recipe("sauce",[["Olive Oil","1 tbsp"],["Olive Oil","1 1/2 tsp"]]);
  shopping({storage}).setRecipe(sauce,2);
  const saved = JSON.parse(storage.get(KEY));
  saved.generated = JSON.stringify(saved.selections);
  saved.items[0].quantity = "1.5 tbsp";
  saved.items[0].checked = true;
  delete saved.unitSystem;
  storage.set(KEY,JSON.stringify(saved));
  const list = shopping({storage});
  list.render([sauce]);
  assert.equal(list.getState().items[0].quantity,"22.2 mL");
  assert.equal(list.getState().items[0].checked,true);
  assert.equal(list.getState().unitSystem,"metric");
});

test("global unit defaults reset list display while manual switches and checked items are preserved",() => {
  const storage = new Map();
  const settingsKey = "lecoookboook.settings.v1";
  const setDefault = value => storage.set(settingsKey,JSON.stringify({defaultUnitSystem:value}));
  setDefault("imperial");
  const pasta = recipe("pasta",[["Pasta","1 kg"]]);
  const first = shopping({storage});
  first.setRecipe(pasta,2);
  assert.equal(first.getState().unitSystem,"imperial");
  assert.match(first.listText(),/2.2 lb/);
  first.setUnitSystem("metric");
  const saved = JSON.parse(storage.get(KEY));
  saved.items[0].checked = true;
  storage.set(KEY,JSON.stringify(saved));
  const list = shopping({storage});
  list.render([pasta]);
  assert.equal(list.getState().unitSystem,"metric");
  assert.equal(list.getState().items[0].checked,true);
  setDefault("metric");
  list.render([pasta]);
  assert.equal(list.getState().defaultUnitSystem,"metric");
  setDefault("imperial");
  list.render([pasta]);
  assert.equal(list.getState().unitSystem,"imperial");
  assert.match(list.listText(),/\[x\] Pasta — 2.2 lb/);
  setDefault("original");
  list.render([pasta]);
  assert.equal(list.getState().unitSystem,"metric");
  assert.match(list.listText(),/\[x\] Pasta — 1 kg/);
  list.setUnitSystem("imperial");
  list.resetUnitsToDefault();
  assert.equal(list.getState().unitSystem,"metric");
  assert.equal(list.getState().selections[0].ingredients[0].quantity,"1 kg");
  assert.equal(list.getState().items[0].checked,true);
});

test("storage failures do not falsely claim a list was saved",() => {
  const list = shopping({failRead:true,failWrite:true});
  assert.equal(list.getState().items.length,0);
  assert.throws(() => list.setRecipe(recipe("pasta",[["Pasta","250 g"]]),2),/Quota exceeded/);
  assert.throws(() => list.setUnitSystem("imperial"),/Quota exceeded/);
  assert.equal(list.getState().unitSystem,"metric");
  assert.equal(list.getState().items.length,0);
  assert.match(list.render([]),/saved list could not be read/);
});

test("stored user content is escaped and copied lists include quantities and checked state",() => {
  const list = shopping();
  list.setRecipe(recipe("<img src=x>",[["<script>alert(1)</script>","to taste"]]),4);
  const html = list.render([]);
  assert.doesNotMatch(html,/<script>/);
  assert.doesNotMatch(html,/<img src=x>/);
  assert.match(html,/&lt;script&gt;/);
  const text = list.listText();
  assert.match(text,/\[ \] .*to taste/);
  assert.match(text,/4 servings/);
});
