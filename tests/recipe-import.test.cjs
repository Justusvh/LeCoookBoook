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

function markdownClipboard(source, whitespace="&#x20;") {
  const lines=source.split("\n");
  return '"'+lines.map((line,index)=>
    (index ? "\\"+whitespace+line : line)+(index<lines.length-1 ? "\\".repeat(3) : "")
  ).join("\n")+'"';
}

test("plain and fenced recipe JSON still import unchanged",()=>{
  const {api}=importer();
  const plain=JSON.stringify(recipe(),null,2);
  const expected=JSON.stringify(api.parse(plain));
  for(const copied of [plain,"  "+plain+"\n",`\x60\x60\x60json\n${plain}\n\x60\x60\x60`,`\x60\x60\x60\r\n${plain}\r\n\x60\x60\x60`]) {
    assert.equal(JSON.stringify(api.parse(copied)),expected);
  }
});

test("recipe JSON copied as a JSON string or with extra outer quotes is unwrapped",()=>{
  const {api}=importer();
  const plain=JSON.stringify(recipe(),null,2);
  const expected=JSON.stringify(api.parse(plain));
  for(const copied of [JSON.stringify(plain),JSON.stringify(JSON.stringify(plain)),'"'+plain+'"']) {
    assert.equal(JSON.stringify(api.parse(copied)),expected);
  }
});

test("Markdown clipboard line breaks and escaped whitespace import a complete recipe",()=>{
  const {api}=importer();
  const plain=JSON.stringify(recipe({schema_version:2,title:"Creamed Spinach",category:"Dinner",origin:"Unspecified",cook_time:25,servings:8}),null,2);
  const expected=JSON.stringify(api.parse(plain));
  for(const whitespace of ["&#x20;","&#32;"," "]) {
    assert.equal(JSON.stringify(api.parse(markdownClipboard(plain,whitespace))),expected);
  }
  for(const suffix of ["\\","\\\\","\\\\\\"]) {
    assert.equal(JSON.stringify(api.parse(plain.replace(/\n/g,suffix+"\n"))),expected);
  }
});

test("Markdown escapes around JSON punctuation are cleaned",()=>{
  const {api}=importer();
  const plain=JSON.stringify(recipe(),null,2);
  const expected=JSON.stringify(api.parse(plain));
  assert.equal(JSON.stringify(api.parse(plain.replace(/[{}\[\],:]/g,"\\$&"))),expected);
});

test("cleanup preserves literal recipe text, entities and legitimate JSON escapes",()=>{
  const {api}=importer();
  const plain=JSON.stringify(recipe({
    title:'Chef "Ada" &amp; mushrooms',
    ingredients:[{id:"mushrooms",name:"Mushrooms",quantity:"200 g",prep:'Keep &#x20;, &#32;, &quot;, *bold* and \\_ as written.'}],
    steps:[{stage:"cook",action:'Read C:\\Recipes\\spinach.txt; say "done".\nUse the marked \\n line.',ingredient_ids:["mushrooms"],heat:"medium",duration:5}]
  }),null,2);
  const expected=JSON.stringify(api.parse(plain));
  for(const copied of [plain,JSON.stringify(plain),markdownClipboard(plain)]) {
    assert.equal(JSON.stringify(api.parse(copied)),expected);
  }
});

test("cleanup rejects incomplete, malformed or ambiguous recipe JSON",()=>{
  const {api}=importer();
  const plain=JSON.stringify(recipe(),null,2);
  for(const copied of [
    plain.slice(0,-1),
    markdownClipboard(plain.slice(0,-1)),
    plain.replace(/\n}$/,",\n}"),
    plain+"\n"+plain,
    `\x60\x60\x60json\n${plain}\n\x60\x60\x60\n\x60\x60\x60json\n${plain}\n\x60\x60\x60`
  ]) {
    assert.throws(()=>api.parse(copied),/JSON/i);
  }
  for(const copied of ["[]",JSON.stringify("[]"),"null","42",JSON.stringify("just a sentence")]) {
    assert.throws(()=>api.parse(copied),/JSON object|recipe JSON/i);
  }
});

test("cleaned clipboard output still receives recipe schema validation",()=>{
  const {api}=importer();
  const invalid=JSON.stringify(recipe({steps:[{action:"Cook",ingredient_ids:["missing"],heat:"low",duration:1}]}),null,2);
  assert.throws(()=>api.parse(markdownClipboard(invalid)),/ingredient_ids must be an array of IDs from ingredients/);
});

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
  const example=JSON.parse(/Example:\s*\n\x60{3}json\n([\s\S]*?)\n\x60{3}/.exec(prompt)[1]);
  assert.equal(example.category,"Picnic");
  assert.equal(example.pot_count,0);
  assert.equal(parse(example).title,"Lemon Chickpea Salad");
  assert.equal(example.ingredients.find(ingredient=>ingredient.name==="Olive oil").quantity,"1 tbsp");
});

test("the prompt requests an easily copied JSON code block without encoded wrapping",()=>{
  const {api}=importer();
  const prompt=api.getPrompt();
  assert.match(prompt,/exactly one fenced code block labeled json/);
  assert.match(prompt,/code block[’']s Copy button/);
  assert.match(prompt,/Do not wrap the object in quotation marks, serialize it as a JSON string, or add Markdown escaping or HTML entities/);
  assert.doesNotMatch(prompt,/no Markdown fences/);
  const example=/Example:\s*\n(\x60{3}json\n[\s\S]*?\n\x60{3})/.exec(prompt)[1];
  assert.doesNotThrow(()=>api.parse(example));
});

test("the prompt distinguishes solid mass from liquid volume and prioritizes source metric amounts",()=>{
  const prompt=importer().api.getPrompt();
  assert.match(prompt,/measured solids in g or kg.*liquids in mL or L/);
  assert.match(prompt,/Prefer metric weights or volumes supplied by the source recipe for larger measurements/);
  assert.match(prompt,/ingredient-specific weight equivalent or density/);
  assert.match(prompt,/1 cup of plain\/all-purpose flour is approximately 120 g/);
  assert.match(prompt,/1 cup of stock is approximately 237 mL/);
  assert.match(prompt,/Never convert 1 cup of flour to 237 g or 237 mL/);
  assert.match(prompt,/do not assume every cup is 250 mL/);
  assert.match(prompt,/retain its original cup or spoon measurement instead of inventing a conversion or expressing a dry ingredient as mL/);
  assert.match(prompt,/A missing conversion alone does not require clarification/);
  assert.match(prompt,/same quantities in prep notes and step instructions.*including preserved tsp and tbsp/);
});

test("the prompt preserves practical spoon measures for solids and liquids",()=>{
  const prompt=importer().api.getPrompt();
  assert.match(prompt,/Preserve source teaspoon and tablespoon amounts as tsp and tbsp for both solids and liquids/);
  assert.match(prompt,/keep "1\/2 tsp black pepper" and "1 tbsp olive oil" rather than replacing them with grams or mL/);
  assert.match(prompt,/Do not invent spoon equivalents when the source supplies only a weight or metric volume/);
});

test("the prompt examples keep counts, metric package sizes and practical spoon measures",()=>{
  const {api,settings,parse}=importer();
  for(const maxPotCount of [1,3]) {
    settings.set({...settings.get(),maxPotCount});
    const prompt=api.getPrompt();
    assert.match(prompt,/Preserve useful counts such as eggs, onions, cloves, cans, and pinches/);
    assert.match(prompt,/keep "to taste"/);
    assert.match(prompt,/"1 can \(400 g\)" or "1 bottle \(500 mL\)"/);
    const example=JSON.parse(/Example:\s*\n\x60{3}json\n([\s\S]*?)\n\x60{3}/.exec(prompt)[1]);
    assert.doesNotThrow(()=>parse(example));
    assert.equal(example.ingredients.find(ingredient=>ingredient.name==="Chickpeas").quantity,"1 can (400 g)");
    assert.equal(example.ingredients.find(ingredient=>ingredient.name==="Olive oil").quantity,"1 tbsp");
    for(const ingredient of example.ingredients) assert.doesNotMatch(ingredient.quantity,/\b(?:cups?|oz|lb)\b/i);
  }
});

test("source cup, spoon and weight quantities remain importable without invented conversions",()=>{
  const {parse}=importer();
  const result=parse(recipe({ingredients:[
    {name:"Flour",quantity:"1 cup"},{name:"Stock",quantity:"1 cup"},
    {name:"Black pepper",quantity:"1/2 tsp"},{name:"Olive oil",quantity:"1 tbsp"},
    {name:"Baking powder",quantity:"4 g"}
  ],steps:[]}));
  assert.equal(result.ingredients[0].quantity,"1 cup");
  assert.equal(result.ingredients[1].quantity,"1 cup");
  assert.equal(result.ingredients[2].quantity,"1/2 tsp");
  assert.equal(result.ingredients[3].quantity,"1 tbsp");
  assert.equal(result.ingredients[4].quantity,"4 g");
});

test("category support retains ingredient-reference and stage-order validation",()=>{
  const {parse}=importer();
  assert.throws(()=>parse(recipe({category:"Dinner",steps:[{action:"Cook",ingredient_ids:["missing"],heat:"low",duration:1}]})),/ingredient_ids must be an array of IDs from ingredients/);
  assert.throws(()=>parse(recipe({category:"Dinner",steps:[
    {stage:"finish",action:"Serve",ingredient_ids:[],heat:"none",duration:0},
    {stage:"cook",action:"Cook",ingredient_ids:[],heat:"low",duration:1}
  ]})),/out of order/);
});
