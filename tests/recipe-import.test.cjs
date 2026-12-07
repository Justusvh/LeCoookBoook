const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source=["inventory.js","cookbookSettings.js","forms.js","recipeImport.js"].map(file=>readFileSync(join(__dirname,"..",file),"utf8")).join("\n");

function importer(settings={}) {
  const storage=new Map();
  const {RecipeImport,CookbookSettings}=runInNewContext(source+"\n({RecipeImport,CookbookSettings});",{
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    RecipePhotos:{render:()=>""}
  });
  CookbookSettings.set({...CookbookSettings.get(),...settings});
  return {api:RecipeImport,settings:CookbookSettings,parse:data=>RecipeImport.parse(JSON.stringify(data))};
}
function recipe(fields={}) {
  return {
    title:"Garlic mushrooms",origin:"France",cook_time:15,servings:2,rating:4,
    meat_type:"Vegan",pot_count:1,
    ingredients:[{id:"mushrooms",name:"Mushrooms",quantity:"200 g",prep:"Slice"}],
    steps:[{stage:"cook",action:"Fry the mushrooms",ingredient_ids:["mushrooms"],heat:"medium",duration:5}],
    ...fields
  };
}

test("legacy imports gain schema version 2 and a category without trusting supplied identities",()=>{
  const {parse}=importer();
  const result=parse(recipe({id:"another-recipe",author:"other@example.com",image_paths:["remote.webp"]}));
  assert.equal(result.schema_version,2);
  assert.equal(result.category,"Uncategorized");
  assert.equal(result.id,"garlic-mushrooms");
  assert.equal(Object.hasOwn(result,"author"),false);
  assert.deepEqual(Array.from(result.image_paths),[]);
  assert.equal(result.ingredients[0].prep,"Slice");
  assert.equal(result.steps[0].stage,"cook");
});

test("version 1 and 2 imports accept configured categories with their canonical labels",()=>{
  const {parse}=importer({categories:["Dinner","Picnic"]});
  for(const schema_version of [1,2]) {
    const result=parse(recipe({schema_version,category:"  picnic  "}));
    assert.equal(result.category,"Picnic");
    assert.equal(result.schema_version,2);
  }
});

test("unsupported categories and schema versions fail with actionable errors",()=>{
  const {parse}=importer();
  assert.throws(()=>parse(recipe({category:"Brunch"})),/category must be one of.*Add other categories in cookbook settings first/);
  assert.throws(()=>parse(recipe({schema_version:3,category:"Dinner"})),/Unsupported schema_version/);
  assert.throws(()=>parse(recipe({category:7})),/category must be a nonempty string/);
});

test("import uses the current shared pot limit rather than clamping a recipe",()=>{
  const {parse,settings}=importer({maxPotCount:2});
  assert.equal(parse(recipe({pot_count:2})).pot_count,2);
  assert.throws(()=>parse(recipe({pot_count:3})),/pot_count must be a whole number from 0 to 2/);
  settings.set({...settings.get(),maxPotCount:5});
  assert.equal(parse(recipe({pot_count:5})).pot_count,5);
});

test("the copied prompt and its valid example reflect changed cookbook settings",()=>{
  const {api,settings,parse}=importer();
  settings.set({...settings.get(),categories:["Picnic"],maxPotCount:1});
  const prompt=api.getPrompt();
  assert.match(prompt,/- schema_version: 2\./);
  assert.match(prompt,/- category: exactly one of "Picnic", "Uncategorized"/);
  assert.match(prompt,/- pot_count: integer from 0 to 1/);
  const example=JSON.parse(/Example:\s*\n([\s\S]*?)\n\s*Recipe to convert:/.exec(prompt)[1]);
  assert.equal(example.category,"Picnic");
  assert.equal(example.pot_count,0);
  assert.equal(parse(example).title,"Lemon Chickpea Salad");
});

test("category support retains ingredient-reference and stage-order validation",()=>{
  const {parse}=importer();
  assert.throws(()=>parse(recipe({category:"Dinner",steps:[{action:"Cook",ingredient_ids:["missing"],heat:"low",duration:1}]})),/ingredient_ids must be an array of IDs from ingredients/);
  assert.throws(()=>parse(recipe({category:"Dinner",steps:[
    {stage:"finish",action:"Serve",ingredient_ids:[],heat:"none",duration:0},
    {stage:"cook",action:"Cook",ingredient_ids:[],heat:"low",duration:1}
  ]})),/out of order/);
});
