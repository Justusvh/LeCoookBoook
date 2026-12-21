const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source=readFileSync(join(__dirname,"..","frontend","recipeUnits.js"),"utf8");
const inventorySource=readFileSync(join(__dirname,"..","frontend","inventory.js"),"utf8");
const formsSource=readFileSync(join(__dirname,"..","frontend","forms.js"),"utf8");

function unitsWithSettings(initial={}) {
  let settings=initial;
  const Inventory=runInNewContext(inventorySource+"\nInventory;",{localStorage:{getItem:()=>null}});
  Inventory.getSettings=()=>settings;
  Inventory.saveSettings=value=>{ settings=value; };
  return runInNewContext(formsSource+"\n"+source+"\nRecipeUnits;",{Inventory});
}

test("amount parsing normalizes compatible measures and leaves unsupported quantities unknown",()=>{
  const units=unitsWithSettings();
  assert.equal(units.convertibleAmount(0.4,"kg").amount,400);
  assert.equal(units.parseAmount("2–3 onions"),null);
  assert.equal(units.parseAmount("2–3","each").amount,2);
  assert.equal(units.parseAmount("2","clove").dimension,"count:clove");
  assert.equal(units.parseAmount("2","g").dimension,"count:piece");
  assert.equal(units.parseAmount("1 can (400 g)").dimension,"count:can");
  assert.equal(units.parseAmount("to taste"),null);
});

test("converts customary and metric quantities within their dimensions",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatQuantity("1 cup","metric"),"237 mL");
  assert.equal(units.formatQuantity("1 fl oz","metric"),"29.6 mL");
  assert.equal(units.formatQuantity("1 oz","metric"),"28.3 g");
  assert.equal(units.formatQuantity("500g","us"),"1.1 lb");
  assert.equal(units.formatQuantity("5 mL","us"),"1.01 tsp");
  assert.equal(units.formatQuantity("15 ml","us"),"1.01 tbsp");
});

test("understands fractions, decimal commas and same-unit ranges",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatQuantity("1 ½ cups","metric"),"355 mL");
  assert.equal(units.formatQuantity("1 1/2 cups","metric"),"355 mL");
  assert.equal(units.formatQuantity("½ cup","metric"),"118 mL");
  assert.equal(units.formatQuantity("1⁄2 cup","metric"),"118 mL");
  assert.equal(units.formatQuantity("1–2 tbsp","metric"),"14.8–29.6 mL");
  assert.equal(units.formatQuantity("1 to 2 tbsp","metric"),"14.8–29.6 mL");
  assert.equal(units.formatQuantity("1,5 L","us"),"6.34 cups");
});

test("leaves ambiguous and already-matching quantities untouched",()=>{
  const units=unitsWithSettings();
  for(const quantity of ["to taste","3 cloves","1 spoon","1 packed cup","1 cup chopped","1,000 ml","1/0 cup"]) {
    assert.equal(units.formatQuantity(quantity,"metric"),quantity);
  }
  assert.equal(units.formatQuantity("1,000 ml","us"),"1,000 ml");
  assert.equal(units.formatQuantity("250 g","metric"),"250 g");
  assert.equal(units.formatQuantity("1 cup","original"),"1 cup");
});

test("original measurements are the starting view and swapping applies only to that recipe",()=>{
  const previousSettings={unitSystem:"metric",recipeUnitSystems:{curry:"us"}};
  const units=unitsWithSettings(previousSettings);
  const curry={id:"curry",ingredients:[{quantity:"500 g"},{quantity:"1 cup"},{quantity:"200 mL"}]};
  const soup={id:"soup",ingredients:[{quantity:"2 cups"}]};
  assert.equal(units.recipeSystem(curry),"original");
  units.swapSystem(curry);
  assert.equal(units.recipeSystem(curry),"imperial");
  assert.equal(units.recipeSystem(soup),"original");
  assert.equal(unitsWithSettings(previousSettings).recipeSystem(curry),"original");
  units.swapSystem(curry);
  assert.equal(units.recipeSystem(curry),"original");
});

test("the alternate system converts the most amounts, with the first convertible amount breaking ties",()=>{
  const units=unitsWithSettings();
  const recipe=quantities=>({id:"soup",ingredients:quantities.map(quantity=>({quantity}))});
  assert.equal(units.alternateSystem(recipe(["100 mL","2 cups","1 tbsp"])),"metric");
  assert.equal(units.alternateSystem(recipe(["100 mL","2 cups"])),"us");
  assert.equal(units.alternateSystem(recipe(["2 cups","100 mL"])),"metric");
  assert.equal(units.alternateSystem(recipe(["2 cloves","to taste","1,000 mL","1 can (400 g)"])),"");
});

test("scales quantities before converting familiar measures",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatQuantity("2 tbsp","metric",0.5),"14.8 mL");
  assert.equal(units.formatQuantity("1–2 tbsp","metric",2),"29.6–59.1 mL");
  assert.equal(units.formatQuantity("2","original",0.5),"1");
  assert.equal(units.formatQuantity(2,"original",0.5),"1");
  assert.equal(units.formatQuantity("2 cloves","original",0.5),"1 clove");
  assert.equal(units.formatQuantity("2 cloves","metric",2),"4 cloves");
  assert.equal(units.formatQuantity("1 can (400 g)","metric",2),"2 cans (400 g each)");
  assert.equal(units.formatQuantity("2 cans (400 g each)","us",0.5),"1 can (400 g)");
  assert.equal(units.formatQuantity("1 can (400 g)","us"),"1 can (400 g)");
  assert.equal(units.formatQuantity("2 handfuls, chopped","metric",2),"4 handfuls, chopped");
  assert.equal(units.formatQuantity("to taste","metric",2),"to taste");
  assert.equal(units.formatQuantity("250 g","metric",2),"500 g");
});

test("custom units scale in every recipe and shopping display",()=>{
  const units=unitsWithSettings();
  for(const system of ["original","metric","imperial"]) {
    assert.equal(units.formatRecipeQuantity("2 schmeckles",system,1),"2 schmeckles");
    assert.equal(units.formatRecipeQuantity("2 schmeckles",system,2),"4 schmeckles");
    assert.equal(units.formatRecipeQuantity("½–1 Esslöffel",system,2),"1–2 Esslöffel");
    assert.equal(units.formatShoppingQuantity("1⁄2 heaped scoop",system,2),"1 heaped scoop");
  }
  assert.equal(units.alternateSystem({ingredients:[{quantity:"2 schmeckles"}]}),"");
  assert.equal(units.ingredientAmount("2 schmeckles","Salt"),null);
  assert.equal(units.canScaleQuantity("2 schmeckles",2),true);
  for(const quantity of ["to taste","1,000 ml","1/0 cup","3–2 tbsp","1 cup plus 2 tbsp","2 cups or ½ L","2 tbsp (30 mL)"]) {
    assert.equal(units.formatRecipeQuantity(quantity,"metric",2),quantity);
    assert.equal(units.canScaleQuantity(quantity,2),false);
  }
});

test("serving defaults and overrides require a valid source count",()=>{
  const units=unitsWithSettings({defaultServings:6});
  const recipe={id:"pasta",servings:4};
  assert.equal(units.recipeServings(recipe),6);
  assert.equal(units.servingScale(recipe),1.5);
  units.saveServingOverride("pasta",2);
  assert.equal(units.recipeServings(recipe),2);
  assert.equal(units.servingScale(recipe),0.5);
  assert.equal(recipe.servings,4);
  assert.equal(units.servingScale({id:"pasta"}),1);
  assert.equal(units.servingScale({id:"other",servings:0}),1);
  units.saveServingOverride("pasta",null);
  assert.equal(units.recipeServings(recipe),6);
  assert.equal(units.servingCount(2.5),null);
});

test("shopping quantities consistently show metric units including recipe source amounts",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatShoppingQuantity("1 tbsp"),"14.8 mL");
  assert.equal(units.formatShoppingQuantity("1 oz"),"28.3 g");
  assert.equal(units.formatShoppingQuantity("2 cups","metric",2),"946 mL");
  assert.equal(units.formatShoppingQuantity("1500 g"),"1.5 kg");
  assert.equal(units.formatShoppingQuantity("1.5 L"),"1.5 L");
  assert.equal(units.formatShoppingAmount(1500,"mass"),"1.5 kg");
  assert.equal(units.formatShoppingAmount(14.78676478125,"volume"),"14.8 mL");
});

test("shopping imperial mode uses actual UK imperial volume measures",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatShoppingAmount(28.4130625,"volume","imperial"),"1 fl oz");
  assert.equal(units.formatShoppingAmount(568.26125,"volume","imperial"),"1 pt");
  assert.equal(units.formatShoppingQuantity("1 L","imperial"),"1.76 pt");
  assert.equal(units.formatShoppingQuantity("100 ml","imperial"),"3.52 fl oz");
  assert.equal(units.formatShoppingQuantity("1 kg","imperial"),"2.2 lb");
  assert.equal(units.formatShoppingAmount(28.349523125,"mass","imperial"),"1 oz");
  // Source recipe fluid ounces retain their established US convention.
  assert.equal(units.formatShoppingQuantity("1 fl oz","imperial"),"1.04 fl oz");
  assert.equal(units.formatQuantity("1 L","us"),"4.23 cups");
});

test("shopping quantity ranges and fractions scale before their final conversion",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatShoppingQuantity("1–2 tbsp","metric",2),"29.6–59.1 mL");
  assert.equal(units.formatShoppingQuantity("1/2–1 lb","metric",2),"454–907 g");
  assert.equal(units.formatShoppingQuantity("100–1000 ml","imperial"),"0.176–1.76 pt");
  assert.equal(units.formatShoppingQuantity("½ cup","metric",2),"237 mL");
  assert.equal(units.formatShoppingQuantity("1,5 l","imperial"),"2.64 pt");
});

test("shopping package sizes convert independently of scaled package counts",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatShoppingQuantity("1 can (400 g)","imperial"),"1 can (14.1 oz)");
  assert.equal(units.formatShoppingQuantity("1 can (400 g)","imperial",2),"2 cans (14.1 oz each)");
  assert.equal(units.formatShoppingQuantity("2 cans (1 lb each)","metric",0.5),"1 can (454 g)");
  assert.equal(units.formatShoppingQuantity("1 bottle (1 L)","imperial",2),"2 bottles (1.76 pt each)");
  assert.equal(units.formatShoppingQuantity("1 can (small)","metric",2),"2 cans (small each)");
});

test("shopping helpers retain counts and descriptive quantities without inferring dimensions",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatShoppingQuantity("2 cloves","imperial",0.5),"1 clove");
  assert.equal(units.formatShoppingQuantity("2","metric",2),"4");
  assert.equal(units.formatShoppingQuantity(2,"imperial",2),"4");
  assert.equal(units.formatShoppingAmount(3,"count:clove","imperial"),"3 cloves");
  assert.equal(units.formatShoppingAmount(2,"count:piece"),"2");
  assert.equal(units.formatShoppingQuantity("1 packed cup","imperial",2),"2 packed cup");
  assert.equal(units.formatShoppingQuantity("1 cup chopped","imperial",2),"2 cup chopped");
  for(const quantity of ["to taste","1,000 ml","1/0 cup","3–2 tbsp"]) {
    assert.equal(units.formatShoppingQuantity(quantity,"imperial",2),quantity);
  }
});

test("shopping conversions remain stable when toggled repeatedly from raw quantities",()=>{
  const units=unitsWithSettings();
  const quantity="1/3 cup";
  const original=units.parseAmount(quantity).amount;
  const expectedMetric=units.formatShoppingQuantity(quantity,"metric",7);
  const expectedImperial=units.formatShoppingQuantity(quantity,"imperial",7);
  assert.equal(expectedMetric,"552 mL");
  assert.equal(expectedImperial,"19.4 fl oz");
  for(let index=0;index<10;index++) {
    assert.equal(units.formatShoppingAmount(original*7,"volume","metric"),expectedMetric);
    assert.equal(units.formatShoppingAmount(original*7,"volume","imperial"),expectedImperial);
  }
});

test("the saved default unit preference is read for every recipe and survives a new session",()=>{
  const recipe={id:"soup",ingredients:[{quantity:"1 cup"}]};
  for(const preference of ["original","metric","imperial"]) {
    const settings={defaultUnitSystem:preference};
    const units=unitsWithSettings(settings);
    assert.equal(units.defaultSystem(),preference);
    assert.equal(units.recipeSystem(recipe),preference);
    assert.equal(unitsWithSettings(settings).recipeSystem(recipe),preference);
  }
  const units=unitsWithSettings();
  for(const value of [undefined,null,"us","Metric",false,0,{},[]]) {
    assert.equal(units.defaultSystem({defaultUnitSystem:value}),"original");
  }
  assert.equal(units.defaultSystem(null),"original");
});

test("forced metric and imperial preferences temporarily swap to original and back per recipe",()=>{
  const curry={id:"curry",ingredients:[{quantity:"500 g"}]};
  const soup={id:"soup",ingredients:[{quantity:"1 cup"}]};
  for(const preference of ["metric","imperial"]) {
    const units=unitsWithSettings({defaultUnitSystem:preference});
    assert.equal(units.recipeSwapTarget(curry),"original");
    units.swapSystem(curry);
    assert.equal(units.recipeSystem(curry),"original");
    assert.equal(units.recipeSystem(soup),preference);
    assert.equal(units.recipeSwapTarget(curry),preference);
    units.swapSystem(curry);
    assert.equal(units.recipeSystem(curry),preference);
  }
});

test("recipe-default swaps expose metric or imperial targets while counts need no conversion",()=>{
  const units=unitsWithSettings();
  const metric={id:"metric",ingredients:[{quantity:"500 g"}]};
  const customary={id:"customary",ingredients:[{quantity:"1 cup"}]};
  const counts={id:"counts",ingredients:[{quantity:"3 cloves"}]};
  assert.equal(units.recipeSwapTarget(metric),"imperial");
  assert.equal(units.recipeSwapTarget(customary),"metric");
  assert.equal(units.recipeSwapTarget(counts),"");
  units.swapSystem(counts);
  assert.equal(units.recipeSystem(counts),"original");
  units.swapSystem(customary);
  assert.equal(units.recipeSystem(customary),"metric");
  assert.equal(units.recipeSwapTarget(customary),"original");
});

test("recipes with temperatures and no convertible quantities can swap to Imperial",()=>{
  const units=unitsWithSettings();
  const count={quantity:"1"};
  const recipes=[
    {id:"step",ingredients:[count],steps:[{action:"Bake at 180°C."}]},
    {id:"prep",ingredients:[{...count,prep:"Chill to 4°C."}]},
    {id:"advance",ingredients:[count],advance_prep:true,advance_prep_note:"Rest below 40°F overnight."}
  ];
  for(const recipe of recipes) {
    assert.equal(units.recipeSwapTarget(recipe),"imperial");
    units.swapSystem(recipe);
    assert.equal(units.recipeSystem(recipe),"imperial");
    units.swapSystem(recipe);
    assert.equal(units.recipeSystem(recipe),"original");
  }
  assert.equal(units.recipeSwapTarget({id:"turn",steps:[{action:"Rotate the pan 90°."}]}),"");
});

test("changing the default invalidates temporary swaps for the current recipe and other recipes",()=>{
  const settings={defaultUnitSystem:"metric"};
  const units=unitsWithSettings(settings);
  const curry={id:"curry",ingredients:[{quantity:"500 g"}]};
  const soup={id:"soup",ingredients:[{quantity:"1 cup"}]};
  units.swapSystem(curry);
  assert.equal(units.recipeSystem(curry),"original");
  settings.defaultUnitSystem="imperial";
  assert.equal(units.recipeSystem(curry),"imperial");
  assert.equal(units.recipeSwapTarget(curry),"original");
  units.swapSystem(soup);
  assert.equal(units.recipeSystem(soup),"original");
  settings.defaultUnitSystem="metric";
  assert.equal(units.recipeSystem(curry),"metric");
  settings.defaultUnitSystem="imperial";
  assert.equal(units.recipeSystem(soup),"imperial");
});

test("recipe display uses forced systems for package contents without changing original or legacy US formatting",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatRecipeQuantity("1 can (14 oz)","metric",2),"2 cans (397 g each)");
  assert.equal(units.formatRecipeQuantity("1 bottle (1 L)","imperial",2),"2 bottles (1.76 pt each)");
  assert.equal(units.formatRecipeQuantity("1 can (400 g)","original",2),"2 cans (400 g each)");
  assert.equal(units.formatRecipeQuantity("1 can (400 g)","original"),"1 can (400 g)");
  assert.equal(units.formatRecipeQuantity("1 L","us"),"4.23 cups");
  assert.equal(units.formatQuantity("1 L","imperial"),"1.76 pt");
  assert.equal(units.formatQuantity("1 L","us"),"4.23 cups");
});

test("settings reads invalidate swaps even when the preference changes twice before revisiting a recipe",()=>{
  const settings={defaultUnitSystem:"metric"};
  const units=unitsWithSettings(settings);
  const curry={id:"curry",ingredients:[{quantity:"500 g"}]};
  units.swapSystem(curry);
  assert.equal(units.recipeSystem(curry),"original");
  // Inspecting a supplied settings object validates it without changing live
  // temporary recipe choices.
  assert.equal(units.defaultSystem({defaultUnitSystem:"imperial"}),"imperial");
  assert.equal(units.recipeSystem(curry),"original");
  settings.defaultUnitSystem="imperial";
  assert.equal(units.defaultSystem(),"imperial");
  settings.defaultUnitSystem="metric";
  assert.equal(units.defaultSystem(),"metric");
  assert.equal(units.recipeSystem(curry),"metric");
});

test("ingredient-aware metric quantities use flour weights while stock stays liquid volume",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatRecipeQuantity("1 cup","metric",1,"Flour"),"120 g");
  assert.equal(units.formatShoppingQuantity("1 cup","metric",1,{name:"Plain Flour"}),"120 g");
  assert.equal(units.formatRecipeQuantity("1 cup","metric",1,{name:"Chicken stock"}),"237 mL");
  assert.equal(units.formatShoppingQuantity("1 tbsp","metric",1,"All-purpose flour"),"1 tbsp");
  assert.equal(units.formatShoppingQuantity("1 tsp","metric",1,"Baking powder"),"1 tsp");
  assert.equal(units.formatShoppingQuantity("1/2 tsp","metric",1,"Baking soda"),"½ tsp");
});

test("different flour types use their own exact-name references without generic flour matching",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatShoppingQuantity("1 cup","metric",1,"Bread flour"),"120 g");
  assert.equal(units.formatShoppingQuantity("1 cup","metric",1,"Almond flour"),"96 g");
  assert.equal(units.formatShoppingQuantity("1 cup","metric",1,"  ALL-PURPOSE   FLOUR  "),"120 g");
  for(const name of ["Millet flour","Whole wheat flour","Gluten-free flour","Flour blend","Sifted flour","Almond meal","Flourless cake mix"]) {
    assert.equal(units.formatShoppingQuantity("1 cup","metric",1,name),"1 cup");
  }
});

test("ingredient-specific fractions and ranges scale from raw amounts before formatting",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatRecipeQuantity("1 1/2 cups","metric",2,"Flour"),"360 g");
  assert.equal(units.formatRecipeQuantity("½ cup","metric",2,"Almond flour"),"96 g");
  assert.equal(units.formatShoppingQuantity("1/2–1 cup","metric",2,"Flour"),"120–240 g");
  assert.equal(units.formatShoppingQuantity("1–2 tbsp","metric",2,"Flour"),"15–30 g");
  assert.equal(units.formatShoppingQuantity("1 cup","metric",10,"Flour"),"1.2 kg");
});

test("ingredient-aware imperial quantities use weight without converting existing mass a second time",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatRecipeQuantity("1 cup","imperial",1,"Flour"),"4.23 oz");
  assert.equal(units.formatShoppingQuantity("1 cup","imperial",4,"Flour"),"1.06 lb");
  assert.equal(units.formatRecipeQuantity("100 g","metric",2,"Flour"),"200 g");
  assert.equal(units.formatRecipeQuantity("1 oz","metric",1,"Flour"),"28.3 g");
  assert.equal(units.formatRecipeQuantity("100 g","imperial",1,"Chicken stock"),"3.53 oz");
});

test("known ingredient identities never alter original amounts, descriptive text or bare counts",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatRecipeQuantity("1 cup","original",1,"Flour"),"1 cup");
  assert.equal(units.formatRecipeQuantity("1 cup","original",2,"Flour"),"2 cups");
  assert.equal(units.formatShoppingQuantity("1 cup","original",1,"Flour"),"1 cup");
  assert.equal(units.formatRecipeQuantity("to taste","metric",2,"Flour"),"to taste");
  assert.equal(units.formatRecipeQuantity("1 packed cup","metric",2,"Flour"),"2 packed cup");
  assert.equal(units.formatRecipeQuantity("2","metric",2,"Flour"),"4");
  assert.equal(units.formatShoppingQuantity("1 cup","metric",1,null),"237 mL");
  assert.equal(units.formatShoppingQuantity("1 cup","metric",1,{id:"flour"}),"237 mL");
});

test("package sizes use ingredient density only for explicit original volume contents",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatShoppingQuantity("1 bag (2 cups)","metric",2,"Flour"),"2 bags (240 g each)");
  assert.equal(units.formatRecipeQuantity("1 bag (2 cups)","imperial",1,"Flour"),"1 bag (8.47 oz)");
  assert.equal(units.formatShoppingQuantity("1 bottle (2 cups)","metric",2,"Chicken stock"),"2 bottles (473 mL each)");
  assert.equal(units.formatShoppingQuantity("1 bag (200 g)","metric",2,"Flour"),"2 bags (200 g each)");
  assert.equal(units.formatRecipeQuantity("1 bag (2 cups)","original",2,"Flour"),"2 bags (2 cups each)");
});

test("ingredientAmount combines exact ingredient-aware measures without changing generic parsing",()=>{
  const units=unitsWithSettings();
  const flour=units.ingredientAmount("1/3 cup",{name:"Flour"});
  assert.equal(flour.amount,40);
  assert.equal(flour.dimension,"mass");
  assert.equal(units.ingredientAmount("1 cup","Chicken stock").dimension,"volume");
  assert.equal(units.ingredientAmount("100 g","Flour").amount,100);
  assert.equal(units.ingredientAmount("2","Garlic","clove").dimension,"count:clove");
  assert.equal(units.ingredientAmount("2","Flour","g").dimension,"count:piece");
  for(const quantity of ["1–2 cups","1 bag (2 cups)","to taste","1 packed cup","1/0 cup","1,000 ml"]) {
    assert.equal(units.ingredientAmount(quantity,"Flour"),null);
  }
  assert.equal(units.parseAmount("1 cup").dimension,"volume");
  assert.equal(units.parseAmount("1 cup").amount,236.5882365);
  for(let index=0;index<10;index++) {
    assert.equal(units.formatShoppingQuantity("1/3 cup","metric",7,"Flour"),"280 g");
    assert.equal(units.formatShoppingQuantity("1/3 cup","imperial",7,"Flour"),"9.88 oz");
    assert.equal(units.formatShoppingAmount(flour.amount*7,"mass"),"280 g");
  }
});

test("recipe spoons stay practical in every system for dry, liquid and unknown ingredients",()=>{
  const units=unitsWithSettings();
  for(const system of ["original","metric","imperial"]) {
    for(const name of ["Black pepper","Baking powder","Flour","Olive oil","Custom seasoning"]) {
      assert.equal(units.formatRecipeQuantity("½ tsp",system,1,{name}),"½ tsp");
      assert.equal(units.formatRecipeQuantity("1 tbsp",system,2,{name}),"2 tbsp");
      assert.equal(units.formatRecipeQuantity("1–2 teaspoons",system,0.5,{name}),"½–1 tsp");
      assert.equal(units.formatRecipeQuantity("1 tablespoon",system,10,{name}),"10 tbsp");
    }
  }
  assert.equal(units.formatRecipeQuantity("4 g","metric",1,"Baking powder"),"4 g");
  assert.equal(units.formatRecipeQuantity("4 g","imperial",1,"Baking powder"),"0.141 oz");
  assert.equal(units.formatRecipeQuantity("5 mL","metric",1,"Olive oil"),"5 mL");
});

test("recipe package contents preserve spoons independently of package count and shopping display",()=>{
  const units=unitsWithSettings();
  for(const system of ["metric","imperial"]) {
    assert.equal(units.formatRecipeQuantity("1 jar (1 tsp)",system,2,"Olive oil"),"2 jars (1 tsp each)");
    assert.equal(units.formatRecipeQuantity("2 packets (½ tsp each)",system,0.5,"Baking powder"),"1 packet (½ tsp)");
  }
  assert.equal(units.formatShoppingQuantity("1 bottle (1 tsp)","metric",2,"Olive oil"),"2 bottles (4.93 mL each)");
});

test("shopping converts large known dry spoon amounts only after the combined threshold",()=>{
  const units=unitsWithSettings();
  for(const system of ["metric","imperial"]) {
    assert.equal(units.formatShoppingQuantity("1 tsp",system,1,"Baking powder"),"1 tsp");
    assert.equal(units.formatShoppingQuantity("1–2 tbsp",system,1,"Flour"),"1–2 tbsp");
    assert.equal(units.formatShoppingQuantity("4 tbsp",system,1,"Black pepper"),"4 tbsp");
    assert.equal(units.formatRecipeQuantity("1 tbsp",system,4,"Flour"),"4 tbsp");
  }
  assert.equal(units.formatShoppingQuantity("1 tbsp","metric",4,"Flour"),"30 g");
  assert.equal(units.formatShoppingQuantity("12 tsp","metric",1,"Baking powder"),"48 g");
  assert.equal(units.formatShoppingQuantity("4 tbsp","imperial",1,"Flour"),"1.06 oz");
  assert.equal(units.formatShoppingQuantity("1 tbsp","metric",1,"Olive oil"),"14.8 mL");
});

test("dry and unknown volumes retain source units without assuming a density",()=>{
  const units=unitsWithSettings();
  for(const name of ["Black pepper","Ground black pepper","Black peppercorns","Millet flour","Homemade seasoning"]) {
    assert.equal(units.formatRecipeQuantity("1 cup","metric",1,name),"1 cup");
    assert.equal(units.formatShoppingQuantity("½ cup","imperial",2,name),"1 cup");
    assert.equal(units.formatShoppingQuantity("1 tsp","metric",2,name),"2 tsp");
    assert.equal(units.ingredientAmount("1 tsp",name).dimension,"volume");
  }
  assert.equal(units.ingredientAmount("1 teaspoon","Baking powder").unit,"tsp");
  assert.equal(units.ingredientAmount("4 grams","Baking powder").unit,"g");
  assert.equal(units.formatRecipeQuantity("1 cup","metric",1,"Vegetable broth"),"237 mL");
});

test("recipe and shopping displays retain common fractions in cups, spoons and counts",()=>{
  const units=unitsWithSettings();
  for(const system of ["metric","imperial"]) {
    assert.equal(units.formatRecipeQuantity("1/3 cups",system,1,"Kalamata olives"),"⅓ cup");
    assert.equal(units.formatRecipeQuantity("1/3 cup",system,4,"Kalamata olives"),"1 ⅓ cups");
    assert.equal(units.formatRecipeQuantity("1/3–2/3 cup",system,1,"Kalamata olives"),"⅓–⅔ cup");
    assert.equal(units.formatRecipeQuantity("1/2",system,1,"Onion"),"½");
    assert.equal(units.formatRecipeQuantity("1 tsp",system,1/3,"Black pepper"),"⅓ tsp");
    assert.equal(units.formatShoppingQuantity("0.32 cup",system,1,"Kalamata olives"),"0.32 cups");
  }
  assert.equal(units.formatRecipeQuantity("1/3 cups","original",1,"Kalamata olives"),"1/3 cups");
  assert.equal(units.formatRecipeQuantity("2 cups","original",1/3,"Kalamata olives"),"⅔ cup");
});

test("liquid cups and butter from the catalogue convert to metric measures",()=>{
  const units=unitsWithSettings();
  assert.equal(units.formatRecipeQuantity("1/3 cup","metric",1,"Dry white wine"),"78.9 mL");
  assert.equal(units.formatRecipeQuantity("1 cup","metric",1,"Heavy cream"),"237 mL");
  assert.equal(units.formatRecipeQuantity("1/2 cup","metric",1,"Unsalted butter"),"113 g");
  assert.equal(units.formatRecipeQuantity("1/2 cup","original",1,"Unsalted butter"),"1/2 cup");
});

test("preserved cup labels use displayed totals despite floating point accumulation",()=>{
  const units=unitsWithSettings();
  let total=units.parseAmount("½ cup").amount;
  for(let index=0;index<24;index++) total+=units.parseAmount("1 tsp").amount;
  assert.equal(units.formatShoppingAmount(total,"volume","metric",{ingredient:"Black pepper",sourceUnits:["cup","tsp"]}),"1 cup");
});
