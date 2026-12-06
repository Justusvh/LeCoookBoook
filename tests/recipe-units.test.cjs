const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source=readFileSync(join(__dirname,"..","recipeUnits.js"),"utf8");

function unitsWithSettings(initial={}) {
  let settings=initial;
  const Inventory={
    getSettings:()=>settings,
    saveSettings:value=>{ settings=value; }
  };
  return runInNewContext(source+"\nRecipeUnits;",{Inventory});
}

test("pantry comparisons normalize compatible amounts and leave unsupported quantities unknown",()=>{
  const units=unitsWithSettings();
  assert.equal(units.convertibleAmount(0.4,"kg").amount,400);
  assert.equal(units.pantryAmount("2–3 onions"),null);
  assert.equal(units.pantryAmount("2–3","each").amount,2);
  assert.equal(units.pantryAmount("2","clove").dimension,"count:clove");
  assert.equal(units.pantryAmount("2","g").dimension,"count:piece");
  assert.equal(units.pantryAmount("1 can (400 g)").dimension,"count:can");
  assert.equal(units.pantryAmount("to taste"),null);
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
  assert.equal(units.recipeSystem(curry),"us");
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

test("scales known measures and counts before converting",()=>{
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
  assert.equal(units.formatQuantity("2 handfuls, chopped","metric",2),"2 handfuls, chopped");
  assert.equal(units.formatQuantity("to taste","metric",2),"to taste");
  assert.equal(units.formatQuantity("250 g","metric",2),"500 g");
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
