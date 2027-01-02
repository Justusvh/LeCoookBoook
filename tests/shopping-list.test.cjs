const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const unitsSource = readFileSync(join(__dirname,"..","frontend","recipeUnits.js"),"utf8");
const inventorySource = readFileSync(join(__dirname,"..","frontend","inventory.js"),"utf8");
const formsSource = readFileSync(join(__dirname,"..","frontend","forms.js"),"utf8");
const shoppingSource = readFileSync(join(__dirname,"..","frontend","shoppingList.js"),"utf8");
const KEY = "lecoookboook.shopping-list.v1";

function shopping({storage = new Map(),failRead = false,failWrite = false,clipboard,document,observeUnits} = {}) {
  const localStorage = {
    getItem:key => { if(failRead) throw Error("Denied"); return storage.get(key) ?? null; },
    setItem:(key,value) => { if(failWrite) throw Error("Quota exceeded"); storage.set(key,value); }
  };
  const {ShoppingList,RecipeUnits} = runInNewContext(`${unitsSource}\n${inventorySource}\n${formsSource}\n${shoppingSource}\n({ShoppingList,RecipeUnits});`,
    {localStorage,Intl,structuredClone,document,navigator:{clipboard}});
  observeUnits?.(RecipeUnits);
  return ShoppingList;
}
const recipe = (id,ingredients,servings = 2) => ({id,title:id,servings,ingredients:ingredients.map(([name,quantity]) => ({name,quantity}))});

test("the St Lucia shopping list keeps only currently shared recipes without changing the family list",() => {
  const storage = new Map();
  const familyRecipe = recipe("Family casserole",[["Onion","1"]]);
  const sharedRecipe = recipe("Guest soup",[["Carrot","2"]]);
  const removedRecipe = recipe("Removed stew",[["Garlic","3 cloves"]]);
  shopping({storage}).setRecipe(familyRecipe);

  const guest = shopping({storage});
  guest.setGuestCollection("st-lucia");
  guest.setGuestRecipes([sharedRecipe,removedRecipe]);
  guest.setRecipe(familyRecipe);
  guest.setRecipe(sharedRecipe,4);
  guest.setRecipe(removedRecipe);

  const returningGuest = shopping({storage});
  returningGuest.setGuestCollection("st-lucia");
  returningGuest.setGuestRecipes([sharedRecipe]);
  const html = returningGuest.render([sharedRecipe]);
  assert.match(html,/Guest soup/);
  assert.doesNotMatch(html,/Removed stew|Garlic|Family casserole/);
  assert.equal(returningGuest.getState().selections[0].servings,4);
  assert.doesNotMatch(returningGuest.listText(),/Garlic|Onion/);
  assert.doesNotMatch(storage.get(`${KEY}.st-lucia`),/Removed stew/);
  assert.match(shopping({storage}).render([familyRecipe]),/Family casserole/);
});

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

test("dry spoon amounts combine as spoons while liquids retain shopping volumes",() => {
  const list = shopping();
  const recipes = [
    recipe("sauce",[["Black Pepper","1 tbsp"],["Baking powder","1 tsp"],["Olive Oil","1 tbsp"]]),
    recipe("stew",[["Black Pepper","1 1/2 tsp"],["Baking powder","1/2 tsp"],["Olive Oil","1 1/2 tsp"]])
  ];
  const rows = list.generate(recipes,[{id:"sauce",servings:2},{id:"stew",servings:2}]);
  assert.equal(rows.find(row => row.name === "Black Pepper").quantity,"1 ½ tbsp");
  assert.equal(rows.find(row => /baking powder/i.test(row.name)).quantity,"1 ½ tsp");
  assert.equal(rows.find(row => row.name === "Olive Oil").quantity,"22.2 mL");
  assert.equal(rows.find(row => row.name === "Black Pepper").sources[1].quantity,"1 ½ tsp");
  assert.equal(rows.find(row => /baking powder/i.test(row.name)).sources[0].quantity,"1 tsp");
});

test("unknown and dry ingredients without weight references keep volume units at any size",() => {
  const list = shopping();
  const recipes = [recipe("mix",[["Mystery seasoning","1 tsp"],["Mystery seasoning","1 tsp"],["Black Pepper","1 tbsp"],["Millet flour","1 cup"]])];
  const rows = list.generate(recipes,[{id:"mix",servings:8}]);
  assert.equal(rows.find(row => row.name === "Mystery seasoning").quantity,"2 ⅔ tbsp");
  assert.equal(rows.find(row => row.name === "Black Pepper").quantity,"4 tbsp");
  assert.equal(rows.find(row => row.name === "Millet flour").quantity,"4 cups");
  assert.ok(rows.every(row => !/mL|\bg\b/.test(row.quantity)));
});

test("spoon totals use weight at a quarter cup only with a known ingredient reference",() => {
  const list = shopping();
  const recipes = [recipe("first",[["Baking powder","2 tbsp"]]),recipe("second",[["Baking powder","2 tbsp"]])];
  const small = list.generate(recipes,[{id:"first",servings:2}]);
  assert.equal(small[0].quantity,"2 tbsp");
  const combined = list.generate(recipes,[{id:"first",servings:2},{id:"second",servings:2}]);
  assert.equal(combined[0].quantity,"48 g");
  assert.ok(combined[0].sources.every(source => source.quantity === "2 tbsp"));
  const scaled = list.generate(recipes,[{id:"first",servings:4}],"imperial");
  assert.equal(scaled[0].quantity,"1.69 oz");
});

test("explicit mass stays mass when combined with reliable spoon equivalents",() => {
  const list = shopping();
  const recipes = [recipe("mix",[["Baking powder","1 tsp"],["Baking powder","2 g"],["Black Pepper","1 tsp"],["Black Pepper","2 g"]])];
  const rows = list.generate(recipes,[{id:"mix",servings:2}]);
  assert.equal(rows.find(row => /baking powder/i.test(row.name)).quantity,"6 g");
  const pepper = rows.filter(row => row.name === "Black Pepper");
  assert.equal(pepper.length,2);
  assert.deepEqual(Array.from(pepper,row => row.quantity).sort(),["1 tsp","2 g"]);
});

test("dry spoon ranges scale and retain their structure in source amounts and copied lists",() => {
  const list = shopping();
  list.setRecipe(recipe("sauce",[["Black Pepper","1/2–1 tsp"],["Baking soda","1/2 tsp"]]),4);
  const rows = list.getState().items;
  const pepper = rows.find(row => row.name === "Black Pepper");
  assert.equal(pepper.quantity,"1–2 tsp");
  assert.equal(pepper.sources[0].quantity,"1–2 tsp");
  assert.equal(rows.find(row => /baking soda/i.test(row.name)).quantity,"1 tsp");
  assert.match(list.listText(),/Black Pepper — 1–2 tsp/);
  assert.doesNotMatch(list.listText(),/mL/);
});

test("preserves ranges, package sizes and descriptive amounts instead of summing lower bounds",() => {
  const list = shopping();
  const recipes = [recipe("soup",[["Salt","to taste"],["Carrot","2–3"],["Canned Tomatoes","1 can (400 g)"],["Canned Tomatoes","1 can (800 g)"],["Milk","1,000 ml"]])];
  const rows = list.generate(recipes,[{id:"soup",servings:4}]);
  assert.equal(rows.length,5);
  assert.equal(rows.find(row => row.name === "Salt").quantity,"to taste");
  assert.equal(rows.find(row => row.name === "Salt").warning,"Check recipe amounts");
  assert.equal(rows.find(row => row.name === "Carrot").quantity,"4–6");
  assert.equal(rows.find(row => row.name === "Carrot").warning,"");
  assert.equal(rows.filter(row => row.name === "Canned Tomatoes").length,2);
  assert.equal(rows.find(row => row.quantity.includes("400 g")).quantity,"2 cans (400 g each)");
  assert.equal(rows.find(row => row.name === "Milk").quantity,"1,000 ml");
  assert.equal(rows.find(row => row.name === "Milk").warning,"Check recipe amounts");
});

test("saved shopping lists scale custom units without combining unrelated amounts",() => {
  const storage = new Map();
  const sauce = recipe("sauce",[["Salt","2 schmeckles"]]);
  const stew = recipe("stew",[["Salt","2 schmeckles"]]);
  const first = shopping({storage});
  first.setRecipe(sauce,4);
  first.setRecipe(stew,2);
  const saved = JSON.parse(storage.get(KEY));
  saved.generated = JSON.stringify({version:6,selections:saved.selections});
  const oldItem = saved.items.find(item => item.sources[0].title === "sauce");
  oldItem.id = oldItem.id.replace("4 schmeckles","2 schmeckles");
  oldItem.quantity = "2 schmeckles";
  oldItem.sources[0].quantity = "2 schmeckles";
  oldItem.sources[0].note = "Check amount for 4 servings";
  oldItem.warning = "Check recipe amounts";
  oldItem.checked = true;
  storage.set(KEY,JSON.stringify(saved));

  const list = shopping({storage});
  list.render([sauce,stew]);
  const rows = list.getState().items;
  assert.deepEqual(Array.from(rows,item => item.quantity),["2 schmeckles","4 schmeckles"]);
  const scaled = rows[1];
  assert.equal(scaled.sources[0].quantity,"4 schmeckles");
  assert.equal(scaled.sources[0].note,"");
  assert.equal(scaled.warning,"");
  assert.equal(scaled.checked,false);
  assert.match(list.listText(),/Salt — 4 schmeckles/);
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

test("only a non-empty list with every item checked celebrates completion",() => {
  const page = shoppingPage();
  const list = shopping({document:{getElementById:() => page}});
  assert.doesNotMatch(list.render([]),/Aisle done!/);
  const soup = recipe("soup",[["Carrot","2"],["Onion","1"]]);
  list.setRecipe(soup);
  list.bind([soup]);
  const [first,last] = list.getState().items;
  const check = (item,checked) => page.querySelector(".shopping-items").change({
    target:{matches:() => true,dataset:{shoppingItemId:item.id},checked}
  });
  const progress = page.querySelector(".shopping-progress");
  check(first,true);
  assert.equal(progress.textContent,"1 of 2 picked up");
  check(last,true);
  assert.equal(progress.textContent,"2 of 2 picked up. Aisle done!");
  assert.equal(page.querySelector("#shopping-print").disabled,true);
  assert.equal(page.querySelector(".shopping-printout").textContent,"");
  check(first,false);
  assert.equal(page.querySelector("#shopping-print").disabled,false);
  assert.equal(page.querySelector(".shopping-printout").textContent,"Carrot — 2");
  assert.equal(progress.textContent,"1 of 2 picked up");
});

test("the recipe search starts empty and saved selections stay editable when their recipes are unavailable",() => {
  const storage = new Map();
  shopping({storage}).setRecipe(recipe("pasta",[["Pasta","250 g"]]),4);
  const list = shopping({storage});
  const html = list.render([recipe("pumpkin soup",[["Pumpkin","500 g"]])]);

  assert.match(html,/id="shopping-search" type="search"/);
  assert.match(html,/id="shopping-search-results"[^>]+ hidden><\/ul>/);
  assert.doesNotMatch(html,/pumpkin soup/);
  assert.match(html,/data-shopping-servings="pasta"[^>]+ value="4"/);
  assert.match(html,/data-shopping-remove="pasta"/);
  assert.match(html,/id="shopping-show-recipes">Show relevant recipe<\/label>/);
  assert.match(html,/<strong>Pasta<\/strong> <span class="shopping-item-quantity">500 g<\/span>/);
  assert.match(html,/<small class="shopping-item-sources">pasta: 500 g<\/small>/);
  assert.match(list.listText(),/Pasta — 500 g/);
});

test("the entire shopping search result adds the recipe and leaves the remaining matches",() => {
  const page = shoppingPage();
  const document = {getElementById:id=>id==="shopping-page" ? page : page.querySelector("#"+id),querySelector:page.querySelector};
  const list = shopping({document});
  const search = page.querySelector("#shopping-search");
  search.value = "soup";
  list.bind([recipe("pea soup",[["Peas","200 g"]]),recipe("onion soup",[["Onion","1"]])]);
  const results = page.querySelector("#shopping-search-results");
  assert.match(results.innerHTML,/<li><button [^>]*data-shopping-add="pea soup" aria-label="Add pea soup">pea soup<\/button><\/li>/);
  results.click({target:{closest:()=>({dataset:{shoppingAdd:"pea soup"}})}});
  assert.equal(list.getState().selections[0].id,"pea soup");
  assert.doesNotMatch(results.innerHTML,/pea soup/);
  assert.match(results.innerHTML,/onion soup/);
});

test("ingredient-aware shopping totals combine flour cups with grams and keep stock as volume",() => {
  const list = shopping();
  const recipes = [recipe("pie",[["Flour","1 cup"],["Vegetable stock","1 cup"]]),recipe("sauce",[["Flour","120 g"],["Vegetable stock","250 ml"]])];
  const rows = list.generate(recipes,[{id:"pie",servings:2},{id:"sauce",servings:2}]);
  assert.equal(rows.length,2);
  assert.equal(rows.find(row=>row.name === "Flour").quantity,"240 g");
  assert.equal(rows.find(row=>row.name === "Flour").sources[0].quantity,"120 g");
  assert.equal(rows.find(row=>row.name === "Vegetable Stock").quantity,"487 mL");
  const imperial = list.generate(recipes,[{id:"pie",servings:2},{id:"sauce",servings:2}],"imperial");
  assert.equal(imperial.find(row=>row.name === "Flour").quantity,"8.47 oz");
  assert.equal(imperial.find(row=>row.name === "Vegetable Stock").quantity,"17.1 fl oz");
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

test("plain water is skipped in new and saved lists while other water ingredients remain",() => {
  const storage = new Map();
  const soup = recipe("soup",[
    [" WATER ","500 mL"],["Plain water","as needed"],["Cold tap water","1 cup"],["Water (boiling)","1 L"],
    ["Carrot","2"],["Coconut water","1 cup"],["Sparkling water","250 mL"]
  ]);
  shopping({storage}).setRecipe(soup);
  const saved = JSON.parse(storage.get(KEY));
  assert.deepEqual(saved.items.map(item => item.name),["Carrot","Coconut water","Sparkling water"]);
  saved.generated = JSON.stringify({version:4,selections:saved.selections});
  saved.items[0].checked = true;
  saved.items.push({id:JSON.stringify(["water","volume",""]),name:"Water",quantity:"500 mL",checked:true,sources:[]});
  storage.set(KEY,JSON.stringify(saved));

  const list = shopping({storage});
  const html = list.render([]);
  assert.doesNotMatch(html,/<strong>Water<\/strong>/);
  assert.match(html,/1 of 3 picked up/);
  assert.equal(list.listText(),"Coconut water — 1 cup\nSparkling water — 250 mL");
  const restored = JSON.parse(storage.get(KEY));
  assert.deepEqual(restored.items.map(item => item.name),["Carrot","Coconut water","Sparkling water"]);
  assert.equal(restored.items[0].checked,true);
  assert.equal(restored.selections[0].ingredients[0].name,"WATER");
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
  assert.equal(list.listText(),"Pasta — 500 g");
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
  saved.items.find(item => item.name === "Butter").checked = true;
  storage.set(KEY,JSON.stringify(saved));
  const list = shopping({storage});
  const before = JSON.stringify(list.getState().items);
  list.setUnitSystem("imperial");
  assert.equal(list.getState().unitSystem,"imperial");
  assert.equal(list.listText(),"Canned Tomatoes — 1 can (14.1 oz)\nOlive Oil — 2.78 fl oz\nSalt — to taste");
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
  assert.equal(list.getState().items.find(item => item.name === "Butter").checked,true);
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

test("old millilitre and gram displays migrate to dry spoons without losing checkmarks",() => {
  const storage = new Map();
  const sauce = recipe("sauce",[["Black Pepper","1 tsp"],["Baking powder","1 tsp"]]);
  shopping({storage}).setRecipe(sauce,2);
  const saved = JSON.parse(storage.get(KEY));
  saved.generated = JSON.stringify({version:3,selections:saved.selections});
  for(const item of saved.items) {
    item.quantity = item.name === "Black Pepper" ? "4.93 mL" : "4 g";
    item.checked = true;
  }
  storage.set(KEY,JSON.stringify(saved));
  const list = shopping({storage});
  const html = list.render([sauce]);
  assert.ok(list.getState().items.every(item => item.quantity === "1 tsp" && item.checked));
  assert.ok(JSON.parse(storage.get(KEY)).items.every(item => item.quantity === "1 tsp" && item.checked));
  assert.doesNotMatch(html,/4\.93 mL|4 g/);
  assert.equal(JSON.parse(list.getState().generated).version,7);
  list.setRecipe(sauce,4);
  assert.ok(list.getState().items.every(item => item.quantity === "2 tsp" && !item.checked));
});

test("saved list keeps checks when rounded cups and counts become fractions",() => {
  const storage = new Map();
  const salad = recipe("salad",[["Kalamata olives","1/3 cup"],["Onion","1/3"]]);
  shopping({storage}).setRecipe(salad,2);
  const saved = JSON.parse(storage.get(KEY));
  saved.generated = JSON.stringify({version:5,selections:saved.selections});
  for(const item of saved.items) {
    item.quantity = item.name === "Onion" ? "0.333" : "0.333 cups";
    item.checked = true;
  }
  storage.set(KEY,JSON.stringify(saved));
  const list = shopping({storage});
  list.render([salad]);
  const items = list.getState().items;
  assert.deepEqual(Array.from(items,item => item.quantity),["⅓ cup","⅓"]);
  assert.ok(items.every(item => item.checked));
  list.setRecipe(salad,4);
  assert.ok(list.getState().items.every(item => !item.checked));
});

test("checked dry spoon items stay on the checklist and are omitted from copies",() => {
  const storage = new Map();
  const sauce = recipe("sauce",[["Black Pepper","1/2 tsp"],["Baking powder","1 tbsp"]]);
  shopping({storage}).setRecipe(sauce,2);
  const saved = JSON.parse(storage.get(KEY));
  saved.items.forEach(item => { item.checked = true; });
  storage.set(KEY,JSON.stringify(saved));
  const list = shopping({storage});
  for(const system of ["imperial","metric","imperial","metric"]) {
    list.setUnitSystem(system);
    assert.equal(list.listText(),"");
    const html = list.render([sauce]);
    assert.match(html,/id="shopping-copy" disabled/);
    assert.match(html,/½ tsp/);
    assert.match(html,/1 tbsp/);
    assert.doesNotMatch(html,/mL|fl oz|0\.423 oz/);
  }
  const restored = shopping({storage});
  assert.equal(restored.listText(),"");
  assert.equal(restored.getState().selections[0].ingredients[0].quantity,"1/2 tsp");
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
  assert.match(list.render([pasta]),/2.2 lb/);
  assert.equal(list.getState().unitSystem,"imperial");
  setDefault("original");
  assert.match(list.render([pasta]),/1 kg/);
  assert.equal(list.getState().unitSystem,"metric");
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

test("stored user content is escaped on the page and copied as ingredient and amount",() => {
  const list = shopping();
  list.setRecipe(recipe("<img src=x> Cook",[["<script>alert(1)</script>","see Book"]]));
  const html = list.render([]);
  assert.doesNotMatch(html,/<script>/);
  assert.doesNotMatch(html,/<img src=x>/);
  assert.match(html,/&lt;script&gt;/);
  assert.match(html,/&lt;img src=x&gt; Coook/);
  assert.equal(list.listText(),"<script>alert(1)</script> — see Boook");
  assert.equal(list.getState().selections[0].title,"<img src=x> Cook");
  assert.equal(list.getState().selections[0].ingredients[0].quantity,"see Book");
});

test("repeat meals count separately without changing the main shopping list",() => {
  const list = shopping();
  list.setRecipe(recipe("pasta",[["Onion","1"]]),2);
  const soup = recipe("soup",[["Tomato","200 g"]]);
  const rows = list.generate([soup],[{id:"soup",servings:2},{id:"soup",servings:2}]);
  assert.equal(rows[0].quantity,"400 g");
  assert.equal(rows[0].sources.length,2);
  assert.equal(list.getState().selections.length,1);
  assert.equal(list.getState().selections[0].id,"pasta");
});

test("repeated packages and ranges show a multiple only for identical portions",()=>{
  const dish = recipe("Stew",[["Canned Tomatoes","1 can (400 g)"],["Carrot","2–3"],["Rice","200 g"]]);
  const servings = [2,4,2].map(servings => ({id:dish.id,servings}));
  const list = shopping();
  const items = list.generate([dish],servings);
  const amounts = name => Array.from(items.filter(item => item.name===name),item => item.quantity).sort();
  assert.deepEqual(amounts("Canned Tomatoes"),["2 cans (400 g each)","2 × 1 can (400 g)"]);
  assert.deepEqual(amounts("Carrot"),["2 × 2–3","4–6"]);
  assert.deepEqual(amounts("Rice"),["800 g"]);
  const imperial = list.generate([dish],servings,"imperial").find(item => item.quantity==="2 × 1 can (14.1 oz)");
  assert.deepEqual(Array.from(imperial.sources,source => source.quantity),["1 can (14.1 oz)","1 can (14.1 oz)"]);
});

function shoppingPage() {
  const controls = new Map();
  return {
    querySelectorAll:()=>[],
    set innerHTML(html) { this.html = html; controls.clear(); },
    querySelector(selector) {
      if(!controls.has(selector)) controls.set(selector,{value:"",querySelector:()=>null,addEventListener(type,fn){ this[type]=fn; },focus(){}});
      return controls.get(selector);
    }
  };
}

test("adding and removing a repeat updates the checklist, copy and print and clears old checks",async()=>{
  const dish = recipe("Stew",[["Canned Tomatoes","1 can (400 g)"],["Carrot","2–3"],["Rice","200 g"]]);
  const meals = [
    {recipe:dish,dayNumber:1,day:"Mon",start:"2027-01-04"},
    {recipe:dish,dayNumber:3,day:"Wed",start:"2027-01-06"}
  ];
  let copied;
  const list = shopping({clipboard:{writeText:text=>{ copied=text; }}});
  const page = shoppingPage();
  const open = count => list.showPlanList(page,{id:"week"},meals.slice(0,count),assert.fail);
  function checkAll() {
    for(const {id} of list.generate([],[dish])) {
      page.querySelector(".shopping-items").change({target:{matches:()=>true,dataset:{shoppingItemId:id},checked:true}});
    }
    assert.equal(page.querySelector(".shopping-printout").textContent,"");
  }
  async function expectList(expected) {
    assert.match(page.html,/0 of 3 picked up/);
    assert.equal(page.querySelector(".shopping-printout").textContent,expected);
    await page.querySelector("#shopping-copy").click();
    assert.equal(copied,expected);
  }
  const once = "Canned Tomatoes — 1 can (400 g)\nCarrot — 2–3\nRice — 200 g";
  const twice = "Canned Tomatoes — 2 × 1 can (400 g)\nCarrot — 2 × 2–3\nRice — 400 g";
  await open(1);
  checkAll();
  await open(2);
  assert.match(page.html,/2 × 1 can \(400 g\)/);
  assert.match(page.html,/2 × 2–3/);
  await expectList(twice);
  await open(1);
  await expectList(once);
  await open(2);
  checkAll();
  await open(2);
  assert.match(page.html,/3 of 3 picked up/);
  await open(1);
  await expectList(once);
});

test("rechecking a repeated package keeps the account's custom note",async()=>{
  const list = shopping();
  const dish = recipe("Stew",[["Canned Tomatoes","1 can (400 g)"]]);
  const [{id,quantity}] = list.generate([],[dish]);
  let saved = {unitSystem:"metric",defaultUnitSystem:"original",showRecipes:false,sortBy:"name",showDays:false,
    items:[{id,quantity,note:"No added salt",checked:true}]};
  list.setAccount({load:async()=>saved,save:(_,data)=>{ saved=structuredClone(data); }});
  const page = shoppingPage();
  await list.showPlanList(page,{id:"week"},[
    {recipe:dish,dayNumber:1,day:"Mon",start:"2027-01-04"},
    {recipe:dish,dayNumber:3,day:"Wed",start:"2027-01-06"}
  ],assert.fail);
  assert.match(page.html,/0 of 1 picked up/);
  assert.deepEqual(saved.items,[{id,quantity:"2 × 1 can (400 g)",note:"No added salt",checked:false}]);
});

test("a plan shows each ingredient date once and keeps both toggles across unit changes", () => {
  const list = shopping();
  const soup = recipe("soup",[["Tomato","100 g"],["Tomatoes","50 g"]]);
  const rice = recipe("rice",[["Rice","200 g"]]);
  const meals = [
    {recipe:soup,dayNumber:1,day:"Mon 4 Jan",start:"2027-01-04"},
    {recipe:rice,dayNumber:3,day:"Wed 6 Jan",start:"2027-01-06"},
    {recipe:soup,dayNumber:4,day:"Thu 7 Jan",start:"2027-01-07"}
  ];
  const page = shoppingPage();
  let returned = false;
  list.showPlanList(page,{name:"Week",id:"week"},meals,assert.fail,() => { returned = true; });
  assert.match(page.html,/<div class="shopping-list-heading">\s*<button [^>]*id="back-to-plan">← Week planner<\/button>/);
  assert.match(page.html,/id="shopping-show-days">Show days needed/);
  assert.match(page.html,/300 g<\/span>/);
  const dates = () => Array.from(page.html.matchAll(/<small class="shopping-item-days">(.*?)<\/small>/g),match => match[1]);
  assert.deepEqual(dates(),[
    '<time datetime="2027-01-06" data-timing="early">Wed 6 Jan</time>',
    '<time datetime="2027-01-04" data-timing="early">Mon 4 Jan</time> <time datetime="2027-01-07" data-timing="middle">Thu 7 Jan</time>'
  ]);
  const before = dates();
  page.querySelector("#shopping-show-days").checked = true;
  page.querySelector("#shopping-show-days").change();
  page.querySelector("#shopping-show-recipes").checked = true;
  page.querySelector("#shopping-show-recipes").change();
  page.querySelector("#shopping-unit-toggle").click();
  assert.equal(page.querySelector("#shopping-show-days").checked,true);
  assert.equal(page.querySelector("#shopping-show-recipes").checked,true);
  assert.deepEqual(dates(),before);
  page.querySelector("#back-to-plan").onclick();
  assert.equal(returned,true);
  assert.doesNotMatch(list.render([]),/back-to-plan|shopping-show-days|shopping-item-days|shopping-sort/);
});

test("plan shopping lists sort by first use, retain checks and copy in the chosen order",async () => {
  const storage = new Map();
  let copied;
  const list = shopping({storage,clipboard:{writeText:text => { copied = text; }}});
  const page = shoppingPage();
  const plan = {id:"new-year",name:"New Year"};
  const meals = [
    {recipe:recipe("soup",[["Tomato","1"],["Onion","2"]]),dayNumber:5,day:"Thu 31 Dec",start:"2026-12-31"},
    {recipe:recipe("salad",[["Carrot","3"],["Tomato","2"]]),dayNumber:6,day:"Fri 1 Jan",start:"2027-01-01"}
  ];
  const names = () => Array.from(page.html.matchAll(/<strong>([^<]+)<\/strong>/g),match => match[1]);
  function sortBy(value) {
    const sort = page.querySelector("#shopping-sort");
    sort.value = value;
    sort.change();
  }
  list.showPlanList(page,plan,meals,() => {});
  assert.match(page.html,/value="name" selected>Alphabetically/);
  assert.deepEqual(names(),["Carrot","Onion","Tomato"]);
  assert.doesNotMatch(page.html,/shopping-day-heading/);
  sortBy("date");
  assert.deepEqual(names(),["Onion","Tomato","Carrot"]);
  const sections = page.html.split('<h3 class="shopping-day-heading">').slice(1);
  assert.equal(sections.length,2);
  assert.match(sections[0],/data-timing="middle">Day 5 · Thu 31 Dec<\/time><\/h3>.*Onion.*Tomato/s);
  assert.match(sections[1],/data-timing="late">Day 6 · Fri 1 Jan<\/time><\/h3>.*Carrot/s);
  const onion = list.generate([],meals.map(meal => meal.recipe)).find(item => item.name === "Onion");
  page.querySelector(".shopping-items").change({target:{matches:() => true,dataset:{shoppingItemId:onion.id},checked:true}});
  await page.querySelector("#shopping-copy").click();
  assert.equal(copied,"Tomato — 3\nCarrot — 3");
  page.querySelector("#shopping-show-days").checked = true;
  page.querySelector("#shopping-show-days").change();
  await page.querySelector("#shopping-copy").click();
  assert.equal(copied,"Tomato — 3 · Thu 31 Dec, Fri 1 Jan\nCarrot — 3 · Fri 1 Jan");

  const printText = () => page.querySelector(".shopping-printout").textContent;
  assert.equal(printText(),"Tomato — 3\nCarrot — 3");
  const extras = page.querySelector("#shopping-extras");
  extras.value = " Milk — 1 L \n\nApples — 6";
  extras.input();
  const notes = page.querySelector("#shopping-notes");
  notes.value = "Bring bags";
  notes.input();
  sortBy("name");
  assert.equal(printText(),"Carrot — 3\nTomato — 3\nMilk — 1 L\nApples — 6\n\nBring bags");
  sortBy("date");
  await page.querySelector("#shopping-copy").click();
  assert.equal(copied,"Tomato — 3 · Thu 31 Dec, Fri 1 Jan\nCarrot — 3 · Fri 1 Jan");

  shopping({storage}).showPlanList(page,plan,meals,assert.fail);
  assert.equal(printText(),"Tomato — 3\nCarrot — 3\nMilk — 1 L\nApples — 6\n\nBring bags");
  assert.equal(page.querySelector("#shopping-show-days").checked,true);
  assert.match(page.html,/value="date" selected>Priority by date/);
  assert.deepEqual(names(),["Onion","Tomato","Carrot"]);
  sortBy("name");
  assert.deepEqual(names(),["Carrot","Onion","Tomato"]);
  assert.match(page.html,/checked><span>\s*<strong>Onion<\/strong>/);
});

test("account selections, portions, checks and display choices resume on another device without changing guest data",async()=>{
  const storage = new Map(), saved = new Map();
  const account = {load:async id=>structuredClone(saved.get(id)),save:(id,state)=>saved.set(id,structuredClone(state))};
  const page = shoppingPage();
  const document = {getElementById:()=>page};
  const list = shopping({storage,document});
  const pasta = recipe("Pasta",[["Pasta","250 g"]]);
  list.setRecipe(recipe("Guest",[["Garlic","2"]]));
  const guest = storage.get(KEY);
  list.setAccount(account);
  await list.loadAccount();
  assert.match(list.render([pasta]),/Copy list from this browser/);
  assert.equal(saved.size,0);
  list.setRecipe(pasta,4);
  list.setUnitSystem("imperial");
  list.bind([pasta]);
  page.querySelector("#shopping-show-recipes").checked=true;
  page.querySelector("#shopping-show-recipes").change();
  const id = list.getState().items[0].id;
  page.querySelector(".shopping-items").change({target:{matches:()=>true,dataset:{shoppingItemId:id},checked:true}});
  const other = shopping({failRead:true,failWrite:true});
  other.setAccount(account);
  await other.loadAccount();
  assert.equal(other.hasRecipe(pasta,4),true);
  assert.equal(other.getState().unitSystem,"imperial");
  assert.equal(other.getState().showRecipes,true);
  assert.equal(other.listText(),"");
  other.setRecipe(pasta,6);
  assert.equal(other.getState().items[0].checked,false);
  assert.equal(other.getState().showRecipes,true);
  list.setAccount(null);
  assert.equal(list.getState().selections[0].id,"Guest");
  assert.equal(storage.get(KEY),guest);
});

test("removing a grocery persists across serving changes without altering the recipe",()=>{
  const storage = new Map(), page = shoppingPage();
  const document = {getElementById:()=>page,querySelector:page.querySelector};
  const soup = recipe("Soup",[["Carrot","2"],["Onion","1"]]);
  const list = shopping({storage,document});
  list.setRecipe(soup);
  list.bind([soup]);
  const id = list.getState().items[0].id;
  page.querySelector(".shopping-items").click({target:{closest:()=>({dataset:{dismiss:id}})}});
  const resumed = shopping({storage,document});
  resumed.setRecipe(soup,4);
  assert.equal(resumed.listText(),"Onion — 2");
  assert.match(resumed.render([soup]),/Removed items \(1\)/);
  assert.equal(resumed.hasRecipe(soup,4),true);
  resumed.bind([soup]);
  page.querySelector("#shopping-removed").click({target:{closest:()=>({dataset:{restore:id}})}});
  assert.equal(shopping({storage}).listText(),"Carrot — 4\nOnion — 2");
});

test("plan removals sync separately from ticks and stay out of progress, copies and print",async()=>{
  const saved = new Map();
  const account = {load:async id=>saved.get(id),save:(id,state)=>saved.set(id,structuredClone(state))};
  const soup = recipe("Soup",[["Carrot","2"],["Onion","1"]]);
  let copied;
  async function open(id) {
    const list = shopping({clipboard:{writeText:value=>{ copied=value; }}});
    list.setAccount(account);
    const page = shoppingPage();
    await list.showPlanList(page,{id},[{recipe:soup,dayNumber:1,day:"Mon",start:"2027-01-04"}],assert.fail);
    return page;
  }
  const [carrot,onion] = shopping().generate([],[soup]);
  const page = await open("one");
  page.querySelector(".shopping-items").click({target:{closest:()=>({dataset:{dismiss:carrot.id}})}});
  const resumed = await open("one");
  assert.doesNotMatch(resumed.html,/<strong>Carrot<\/strong>/);
  assert.match(resumed.html,/0 of 1 picked up/);
  assert.equal(resumed.querySelector(".shopping-printout").textContent,"Onion — 1");
  await resumed.querySelector("#shopping-copy").click();
  assert.equal(copied,"Onion — 1");
  resumed.querySelector(".shopping-items").change({target:{matches:()=>true,dataset:{shoppingItemId:onion.id},checked:true}});
  assert.equal(resumed.querySelector(".shopping-progress").textContent,"1 of 1 picked up. Aisle done!");
  assert.match((await open("two")).html,/0 of 2 picked up/);
  resumed.querySelector("#shopping-removed").click({target:{closest:()=>({dataset:{restore:carrot.id}})}});
  assert.equal((await open("one")).querySelector(".shopping-printout").textContent,"Carrot — 2");
});

test("editing a 90-day draft uses displayed units and does not reconvert meals while typing, checking or copying",async()=>{
  const page=shoppingPage(), storage=new Map();
  let copied, conversions=0;
  const list=shopping({storage,clipboard:{writeText:value=>{copied=value;}},observeUnits(units){
    const format=units.formatShoppingQuantity;
    units.formatShoppingQuantity=(...args)=>{ conversions++; return format(...args); };
  }});
  const dish=recipe("Toast",[["Butter","10 g"]]);
  const [{id}]=list.generate([],[dish]);
  const meals=Array.from({length:90},(_,i)=>({recipe:dish,dayNumber:i+1,day:"Day "+(i+1),start:"2027-01-04"}));
  const draft={checklist:null,save(data,options){ this.checklist=structuredClone(data); this.typing=options?.typing; }};
  list.setAccount({load:assert.fail,save:assert.fail});
  const open=()=>list.showPlanList(page,{id:"draft"},meals,assert.fail,()=>{},draft);
  await open();
  assert.equal(page.querySelector(".shopping-printout").textContent,"Butter — 900 g");
  page.querySelector("#shopping-unit-toggle").click();
  const amount=page.html.match(/class="shopping-item-quantity">([^<]+)</)[1];
  assert.match(amount,/ lb$/);
  assert.ok(conversions>=90);
  conversions=0;
  const rows=page.querySelector(".shopping-items"), visible={};
  const input={matches:()=>true,dataset:{itemNote:id},hidden:true,focus(){},closest:()=>({querySelector:()=>visible})};
  const button={classList:{contains:()=>true},setAttribute(){},closest:()=>({querySelector:()=>input})};
  const pencil=()=>rows.click({target:{closest:()=>button}});
  pencil();
  assert.equal(input.value,amount);
  for(const value of ["s","sa","sal","salt","salted",""]) {
    input.value=value;
    rows.input({target:input});
    assert.equal(draft.typing,true);
    assert.equal(visible.textContent,value || amount);
    assert.equal(page.querySelector(".shopping-printout").textContent,"Butter — "+(value || amount));
  }
  pencil();
  pencil();
  assert.equal(input.value,amount);
  await page.querySelector("#shopping-copy").click();
  assert.equal(copied,"Butter — "+amount);
  rows.change({target:{matches:()=>true,dataset:{shoppingItemId:id},checked:true}});
  assert.equal(page.querySelector(".shopping-printout").textContent,"");
  assert.equal(conversions,0);
  assert.deepEqual(draft.checklist.items,[{id,quantity:"900 g"}]);
  assert.equal(storage.size,0);
  await open();
  assert.match(page.html,/1 of 1 picked up/);
  list.setAccount(null);
  list.saveBrowserPlanList("draft",draft.checklist);
  await list.showPlanList(page,{id:"draft"},meals,assert.fail);
  assert.match(page.html,/1 of 1 picked up/);
});

test("a serving change updates the quantity editor and the fallback after clearing a custom note",()=>{
  const page=shoppingPage(), fields=new Map();
  const row={querySelector(selector){
    if(!fields.has(selector)) fields.set(selector,{dataset:{},setAttribute(){}});
    return fields.get(selector);
  }};
  const servings={dataset:{shoppingServings:"Toast"},value:"4",reportValidity:()=>true,
    addEventListener(type,fn){this[type]=fn;}};
  page.querySelectorAll=selector=>selector==="[data-shopping-servings]" ? [servings] : [];
  const rows=page.querySelector(".shopping-items");
  rows.children=[row];
  const list=shopping({document:{getElementById:()=>page}});
  const dish=recipe("Toast",[["Butter","200 g"]]);
  list.setRecipe(dish);
  list.setUnitSystem("imperial");
  list.bind([dish]);
  servings.change();
  const editor=row.querySelector("[data-item-note]"), visible=row.querySelector(".shopping-item-quantity");
  assert.equal(editor.value,"14.1 oz");
  Object.assign(editor,{matches:()=>true,closest:()=>row,value:"one pack"});
  rows.input({target:editor});
  servings.value="2";
  servings.change();
  assert.equal(editor.value,"one pack");
  editor.value="";
  rows.input({target:editor});
  assert.equal(visible.textContent,"7.05 oz");
  assert.equal(page.querySelector(".shopping-printout").textContent,"Butter — 7.05 oz");
});

test("item notes follow scaled amounts, sync without ticking, and dismiss the last undo",async()=>{
  const saved = new Map();
  const account = {load:async id=>saved.get(id),save:(id,state)=>saved.set(id,structuredClone(state))};
  const dish = recipe("Breakfast",[["Yogurt","100 g"],["Apple","1"]]);
  let copied;
  async function open() {
    const list = shopping({clipboard:{writeText:value=>{ copied=value; }}});
    list.setAccount(account);
    const page = shoppingPage();
    const meals = [4,1].map((plannedServings,index)=>({recipe:{...dish,plannedServings},dayNumber:index+1,day:"Day "+index,start:"2027-01-04"}));
    await list.showPlanList(page,{id:"breakfast"},meals,assert.fail);
    return page;
  }
  const [apple,yogurt] = shopping().generate([],[dish]);
  const page = await open();
  page.querySelector(".shopping-items").click({target:{closest:()=>({dataset:{dismiss:apple.id}})}});
  assert.match(page.html,/data-undo=/);
  const rows = page.querySelector(".shopping-items");
  let dismissed = false;
  rows.querySelector = () => ({parentElement:rows,remove(){ dismissed=true; }});
  const edit = (page,value) => page.querySelector(".shopping-items").input({target:{
    matches:()=>true,dataset:{itemNote:yogurt.id},value,closest:()=>({querySelector:()=>({})})
  }});
  edit(page,"small pot");
  assert.equal(dismissed,true);
  const resumed = await open();
  assert.match(resumed.html,/0 of 1 picked up/);
  assert.equal(resumed.querySelector(".shopping-printout").textContent,"Yogurt — small pot");
  await resumed.querySelector("#shopping-copy").click();
  assert.equal(copied,"Yogurt — small pot");
  edit(resumed,"");
  assert.equal((await open()).querySelector(".shopping-printout").textContent,"Yogurt — 250 g");
});

test("each account plan syncs its own checks, display settings, extra ingredients and notes",async()=>{
  const saved = new Map();
  const account = {load:async id=>saved.get(id),save:(id,state)=>saved.set(id,structuredClone(state))};
  const meals = [{recipe:recipe("Soup",[["Onion","2"]]),dayNumber:1,day:"Mon 4 Jan",start:"2027-01-04"}];
  async function open(id) {
    const list = shopping({failRead:true,failWrite:true});
    list.setAccount(account);
    const page = shoppingPage();
    await list.showPlanList(page,{id},meals,assert.fail);
    return page;
  }
  const page = await open("one");
  const extras = page.querySelector("#shopping-extras");
  extras.value = "Milk — 1 L\nBread";
  extras.input();
  const notes = page.querySelector("#shopping-notes");
  notes.value = "Bring bags";
  notes.input();
  for(const name of ["#shopping-show-recipes","#shopping-show-days"]) {
    page.querySelector(name).checked=true;
    page.querySelector(name).change();
  }
  page.querySelector("#shopping-unit-toggle").click();
  page.querySelector("#shopping-sort").value="date";
  page.querySelector("#shopping-sort").change();
  const id = shopping().generate([],meals.map(meal=>meal.recipe))[0].id;
  page.querySelector(".shopping-items").change({target:{matches:()=>true,dataset:{shoppingItemId:id},checked:true}});
  assert.equal(saved.size,1);
  const resumed = await open("one");
  assert.equal(resumed.querySelector("#shopping-extras").value,extras.value);
  assert.equal(resumed.querySelector("#shopping-notes").value,notes.value);
  assert.equal(resumed.querySelector(".shopping-printout").textContent,"Milk — 1 L\nBread\n\nBring bags");
  assert.match(resumed.html,/aria-checked="true"/);
  assert.match(resumed.html,/value="date" selected/);
  assert.match(resumed.html,/1 of 1 picked up\. Aisle done!/);
  assert.equal(resumed.querySelector("#shopping-show-days").checked,true);
  assert.equal(resumed.querySelector("#shopping-show-recipes").checked,true);
  const separate = await open("two");
  assert.equal(separate.querySelector("#shopping-extras").value,"");
  assert.equal(separate.querySelector("#shopping-notes").value,"");
  assert.match(separate.html,/0 of 1 picked up/);
  assert.equal(separate.querySelector("#shopping-show-days").checked,false);
  for(const field of ["#shopping-extras","#shopping-notes"]) {
    const input = resumed.querySelector(field);
    input.value = "";
    input.input();
  }
  assert.equal((await open("one")).querySelector(".shopping-printout").textContent,"");
});

test("coooking from the main shopping list uses the selected servings without changing shopping checks",()=>{
  const page=shoppingPage();
  const storage=new Map();
  const list=shopping({storage,document:{getElementById:()=>page}});
  const dishes=[recipe("rice",[["Rice","200 g"]]),recipe("soup",[["Tomato","100 g"]]),recipe("pie",[["Flour","80 g"]])];
  dishes.forEach((dish,i)=>list.setRecipe(dish,i+2));
  const html=list.render(dishes);
  assert.match(html,/data-cook-selection="rice"/);
  assert.match(html,/id="shopping-cook" disabled/);
  const choices=dishes.map(({id})=>({dataset:{cookSelection:id},checked:false,addEventListener(type,fn){this[type]=fn;}}));
  page.querySelectorAll=selector=>selector==="[data-cook-selection]"?choices:[];
  let selected;
  const before=storage.get(KEY);
  list.bind(dishes,{onCook:items=>selected=items});
  choices[0].checked=choices[2].checked=true;
  choices[2].change();
  const button=page.querySelector("#shopping-cook");
  assert.equal(button.disabled,false);
  button.click();
  assert.deepEqual(Array.from(selected,item=>[item.id,item.servings]),[["rice",2],["pie",4]]);
  assert.equal(storage.get(KEY),before);
});
