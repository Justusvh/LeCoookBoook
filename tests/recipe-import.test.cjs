const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source=["inventory.js","cookbookSettings.js","recipeSchedule.js","forms.js","recipeImport.js"].map(file=>readFileSync(join(__dirname,"..","frontend",file),"utf8")).join("\n");

function importer() {
  const storage=new Map();
  const api=runInNewContext(source+"\nRecipeImport;",{
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    RecipePhotos:{render:()=>""}
  });
  return {api,parse:data=>api.parse(JSON.stringify(data))};
}
function recipe(fields={}) {
  return {
    title:"Garlic mushrooms",origin:"France",cook_time:15,servings:2,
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

test("plain JSON and single Markdown JSON fences import unchanged",()=>{
  const {api}=importer();
  const plain=JSON.stringify(recipe(),null,2);
  const expected=JSON.stringify(api.parse(plain));
  for(const copied of [
    plain,
    "  "+plain+"\n",
    `\x60\x60\x60json\n${plain}\n\x60\x60\x60`,
    `\x60\x60\x60\r\n${plain}\r\n\x60\x60\x60`,
    ` \x60\x60\x60\x60 JSON\t\r\n${plain.replaceAll("\n","\r\n")}\r\n   \x60\x60\x60\x60\x60`,
    `   ~~~\tjson \n${plain}\n  ~~~\t`
  ]) {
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
    `\x60\x60\x60json\n${plain}\n\x60\x60\x60\n\x60\x60\x60json\n${plain}\n\x60\x60\x60`,
    `\x60\x60\x60\x60json\n${plain}\n\x60\x60\x60`,
    `~~~json\n${plain}\n\x60\x60\x60`,
    `Here is the recipe.\n~~~json\n${plain}\n~~~`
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

test("legacy imports gain schema version 3 and a category without trusting supplied identities",()=>{
  const {parse}=importer();
  const result=parse(recipe({id:"another-recipe",author:"other@example.com",image_paths:["remote.webp"]}));
  assert.equal(result.schema_version,3);
  assert.equal(result.category,"Uncategorized");
  assert.equal(result.id,"garlic-mushrooms");
  assert.equal(Object.hasOwn(result,"author"),false);
  assert.deepEqual(Array.from(result.image_paths),[]);
  assert.equal(result.ingredients[0].prep,"Slice");
  assert.equal(result.steps[0].stage,"cook");
});

test("imports start unrated even when the JSON supplies a rating",()=>{
  const {api,parse}=importer();
  const result=parse(recipe({rating:3,ratingCount:2,myRating:4,ratings:{"cook@example.com":4}}));
  for(const data of [result,parse(recipe()),parse(recipe({rating:"five stars"}))]) {
    for(const field of ["rating","ratingCount","myRating","ratings"]) {
      assert.equal(Object.hasOwn(data,field),false);
    }
  }
  const prompt=api.getPrompt();
  assert.match(prompt,/Leave out recipe ratings and review counts/);
  const example=/Example:\s*\n(\x60{3}json\n[\s\S]*?\n\x60{3})/.exec(prompt)[1];
  assert.equal(Object.hasOwn(api.parse(example),"rating"),false);
});

test("import accepts explicit Spicy booleans and ignores Human flags",()=>{
  const {api,parse}=importer();
  for(const spicy of [true,false,undefined]) {
    const result=parse(recipe({spicy,human:true}));
    assert.equal(result.spicy,spicy);
    assert.equal(Object.hasOwn(result,"spicy"),spicy!==undefined);
    assert.equal(Object.hasOwn(result,"human"),false);
  }
  for(const spicy of ["true",1,null,{}]) {
    assert.throws(()=>parse(recipe({spicy})),/spicy must be a boolean when provided/);
  }
  assert.match(api.getPrompt(),/spicy: optional boolean\. Set true if the source describes the dish as spicy/);
});

test("the prompt uses cuisine and imports accept both cuisine and the legacy origin key",()=>{
  const {api,parse}=importer();
  const prompt=api.getPrompt();
  assert.match(prompt,/- cuisine: the full English name/);
  const example=JSON.parse(/Example:\s*\n\x60{3}json\n([\s\S]*?)\n\x60{3}/.exec(prompt)[1]);
  assert.equal(example.cuisine,"Italian");
  assert.equal(parse(example).origin,"Italian");
  assert.equal(parse(recipe()).origin,"France");
  assert.equal(parse(recipe({cuisine:"US"})).origin,"United States");
  for(const cuisine of [null,7," "]) {
    assert.throws(()=>parse(recipe({cuisine})),/cuisine must be a nonempty string/);
  }
});

test("the prompt recommends existing cookbook cuisines and allows a new cuisine",()=>{
  const {api,parse}=importer();
  const prompt=api.getPrompt([{origin:"West African"},{origin:"US"},{origin:"Spain"},{origin:"USA"},{origin:"Unspecified"}]);
  assert.match(prompt,/Existing cookbook cuisines are "Spain", "United States", "West African"\./);
  assert.match(prompt,/Reuse an existing name exactly when it fits\. If none fits, use a new cuisine name/);
  assert.match(prompt,/Use "Unspecified" if the cuisine is unknown\./);
  assert.equal(parse(recipe({cuisine:"Ethiopian"})).origin,"Ethiopian");
});

test("legacy imports retain minute timers and heat with their canonical category labels",()=>{
  const {parse}=importer();
  for(const schema_version of [undefined,1,2,3]) {
    const result=parse(recipe({schema_version,category:"  starter  "}));
    assert.equal(result.category,"Starter");
    assert.equal(result.schema_version,3);
    assert.equal(result.steps[0].duration,5);
    assert.equal(result.steps[0].heat,"medium");
    assert.equal(Object.hasOwn(result.steps[0],"duration_seconds"),false);
  }
  const step=recipe().steps[0];
  assert.throws(()=>parse(recipe({steps:[{...step,duration:1.5}]})),/Step 1 duration must be a whole number/);
  assert.throws(()=>parse(recipe({steps:[{...step,heat:undefined}]})),/Step 1 heat must be none, low, medium, or high/);
});

test("schema version 4 uses whole seconds and keeps heat guidance in the action",()=>{
  const {parse}=importer();
  const action="Fry the mushrooms over medium heat for 30 seconds.";
  const step={stage:"cook",action,ingredient_ids:["mushrooms"],section:"Cooking"};
  const fromVersion4=fields=>parse(recipe({schema_version:4,category:"starter",steps:[{...step,...fields}]}));
  for(const duration_seconds of [0,30,95,Number.MAX_SAFE_INTEGER]) {
    const result=fromVersion4({duration_seconds,duration:5,heat:"high"});
    assert.equal(result.schema_version,4);
    assert.equal(result.category,"Starter");
    assert.deepEqual(JSON.parse(JSON.stringify(result.steps[0])),{...step,duration_seconds});
  }
  assert.equal(fromVersion4({duration_seconds:30}).steps[0].duration_seconds,30);
  for(const duration_seconds of [undefined,null,-1,1.5,"30",Number.MAX_SAFE_INTEGER+1]) {
    assert.throws(()=>fromVersion4({duration_seconds,duration:5}),/Step 1 duration_seconds must be a whole number 0 or greater/);
  }
});

test("unversioned recipes with a seconds timer request schema version 4",()=>{
  const {parse}=importer();
  const modern=recipe({steps:[{action:"Serve the mushrooms.",ingredient_ids:["mushrooms"],duration_seconds:0}]});
  assert.throws(()=>parse(modern),/Missing schema_version[^\n]*"schema_version": 4[^\n]*duration_seconds/);
  assert.equal(parse({...modern,schema_version:4}).steps[0].duration_seconds,0);
});

test("imports use Celsius in notes and instructions without changing elapsed time or countdowns",()=>{
  const {parse}=importer();
  const action="Bake at 350°F (180°C) for 15–18 minutes.\nUse the 350–400 °F setting for the next batch.";
  for(const schema_version of [undefined,1,2,3,4]) {
    const timing=schema_version===4?{duration_seconds:0}:{heat:"medium",duration:0};
    const step={stage:"cook",action,ingredient_ids:["mushrooms"],...timing};
    const result=parse(recipe({
      schema_version,cook_time:95,advance_prep:true,advance_prep_note:"Chill at 39°F for at least 4 hours.",
      ingredients:[{...recipe().ingredients[0],prep:"Bring to 68 °F for 20 minutes."}],steps:[step]
    }));
    assert.equal(result.cook_time,95);
    assert.equal(result.advance_prep_note,"Chill at 4°C for at least 4 hours.");
    assert.equal(result.ingredients[0].prep,"Bring to 20°C for 20 minutes.");
    assert.deepEqual(JSON.parse(JSON.stringify(result.steps[0])),{
      ...step,action:"Bake at 180°C for 15–18 minutes.\nUse the 177–204°C setting for the next batch."
    });
  }
});

test("unsupported categories and schema versions fail with actionable errors",()=>{
  const {parse}=importer();
  assert.throws(()=>parse(recipe({category:"Brunch"})),/category must be one of Main, Starter, Dessert, Sauce, Breakfast, Bread and Toppings, Drinks, Uncategorized/);
  for(const schema_version of [0,6,"3","4","5",null]) {
    assert.throws(()=>parse(recipe({schema_version,category:"Dinner"})),/Unsupported schema_version/);
  }
  assert.throws(()=>parse(recipe({category:7})),/category must be a nonempty string/);
});

test("import accepts whole pot counts without a cookbook limit",()=>{
  const {parse}=importer();
  for(const pot_count of [0,5,105,Number.MAX_SAFE_INTEGER]) {
    assert.equal(parse(recipe({pot_count})).pot_count,pot_count);
  }
  for(const pot_count of [-1,1.5,"3",Number.MAX_SAFE_INTEGER+1]) {
    assert.throws(()=>parse(recipe({pot_count})),/pot_count must be a whole number 0 or greater/);
  }
});

test("the import prompt explains categories and the parser accepts old category names",()=>{
  const {api,parse}=importer();
  const prompt=api.getPrompt();
  assert.match(prompt,/Use "Main" for main courses/);
  assert.doesNotMatch(prompt,/"Dinner"/);
  assert.equal(parse(recipe({category:"Dinner"})).category,"Main");
  assert.match(prompt,/Use "Bread and Toppings" for bread recipes and standalone toppings or spreads intended for bread\./);
  assert.equal(parse(recipe({category:"Bread and Toppings"})).category,"Bread and Toppings");
  assert.equal(parse(recipe({category:"Bread"})).category,"Bread and Toppings");
  assert.equal(parse(recipe({category:"Drink"})).category,"Drinks");
});

test("the copied prompt and its example use the fixed recipe categories and meat types",()=>{
  const {api,parse}=importer();
  const prompt=api.getPrompt();
  assert.match(prompt,/- schema_version: 5\./);
  assert.match(prompt,/- category: exactly one of "Main", "Starter", "Dessert", "Sauce", "Breakfast", "Bread and Toppings", "Drinks", "Uncategorized"\./);
  assert.match(prompt,/- meat_type: one of Poultry, Beef, Pork, Fish, Vegetarian, Vegan\./);
  assert.throws(()=>parse(recipe({meat_type:"Other"})),/meat_type must be one of/);
  assert.match(prompt,/- pot_count: a nonnegative whole number/);
  assert.doesNotMatch(prompt,/maximum pot count/);
  const example=JSON.parse(/Example:\s*\n\x60{3}json\n([\s\S]*?)\n\x60{3}/.exec(prompt)[1]);
  assert.equal(example.category,"Main");
  assert.equal(example.pot_count,2);
  assert.equal(parse(example).title,"Pasta with Fried Onions");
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

test("the prompt requires explicit ingredient IDs and an estimated serving count when needed",()=>{
  const {api,parse}=importer();
  const prompt=api.getPrompt();
  assert.match(prompt,/- servings: required positive whole number.*stated serving count.*range.*midpoint.*yield.*estimate from the ingredient amounts/i);
  assert.match(prompt,/Give every ingredient row an explicit id/i);
  assert.match(prompt,/ingredient_ids[^\n]*verbatim|verbatim[^\n]*ingredient_ids/i);
  const example=JSON.parse(/Example:\s*\n\x60{3}json\n([\s\S]*?)\n\x60{3}/.exec(prompt)[1]);
  const ids=new Set(example.ingredients.map(ingredient=>ingredient.id));
  assert.equal(ids.size,example.ingredients.length);
  for(const id of ids) assert.match(id,/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.ok(example.steps.every(step=>step.ingredient_ids.every(id=>ids.has(id))));
  assert.equal(parse(example).servings,2);
});

test("imports require a positive whole number of servings",()=>{
  const {parse}=importer();
  for(const servings of [undefined,null,"",0,-1,1.5,"4",Number.MAX_SAFE_INTEGER+1]) {
    assert.throws(()=>parse(recipe({servings})),/servings must be a whole number 1 or greater/);
  }
  assert.equal(parse(recipe({servings:1})).servings,1);
});

test("the prompt limits ingredients and instructions to the supplied recipe",()=>{
  const prompt=importer().api.getPrompt();
  assert.match(prompt,/every ingredient explicitly named in the recipe's ingredient list or method/);
  assert.match(prompt,/Never add, infer, substitute, or replace ingredients on your own/);
  assert.match(prompt,/Salt, pepper, oil, water, garnishes, and sides are included only when the recipe explicitly calls for them as ingredients/);
  assert.match(prompt,/Always translate the recipe into English and use generic ingredient names/);
  assert.match(prompt,/mixed-language sources[^\n]*section titles, prep notes, advanced prep notes, step instructions, and prepared-component names in English/);
  assert.match(prompt,/Keep generic culinary terms already established in English/);
  assert.match(prompt,/generic English ingredient name everywhere the ingredient appears, including ingredients mentioned only in the method/);
  assert.match(prompt,/Remove manufacturer names, retailer names, brands, and product lines from every ingredient reference[^\n]*steps, tags, and IDs/);
  assert.match(prompt,/"Chicken breast" for "WIESENHOF Hähnchenbrust" and "Sear the chicken breast\." for "WIESENHOF-Hähnchenbrust anbraten\."/);
  assert.match(prompt,/If the source names only a brand, use its generic ingredient name when the product is clear\. Ask me to clarify an ambiguous product/);
  assert.match(prompt,/Preserve the ingredient's exact identity, including significant qualifiers/);
  assert.match(prompt,/Ignore suggested substitutions, variations, serving suggestions/);
  assert.match(prompt,/Never copy example ingredients, amounts, or instructions/);
  assert.match(prompt,/Keep the ingredient rows in source order/);
  assert.match(prompt,/Preserve the source's sequence and dependencies, even when stage labels alternate or repeat/);
  assert.match(prompt,/check every ingredient row, prep note, and step against the source/);
  assert.match(prompt,/Reread the complete recipe for untranslated text and verify that every ingredient reference uses a generic English name/);
});

test("the prompt distinguishes solid mass from liquid volume and prioritizes source metric amounts",()=>{
  const prompt=importer().api.getPrompt();
  assert.match(prompt,/measured solids in g or kg.*liquids in mL or L/);
  assert.match(prompt,/Prefer metric weights or volumes supplied by the source recipe for larger measurements/);
  assert.match(prompt,/ingredient-specific weight equivalent or density/);
  assert.match(prompt,/1 cup of plain\/all-purpose flour is approximately 120 g.*US cup with a matching reference/);
  assert.match(prompt,/1 cup of stock is approximately 237 mL/);
  assert.match(prompt,/Never use water's density to convert flour/);
  assert.match(prompt,/US customary cup is about 237 mL.*250 mL for a standard metric cup/);
  assert.match(prompt,/Do not assume a convention from the dish's cuisine/);
  assert.match(prompt,/Every ingredient measured in cups must have a metric amount in quantity and its cup measure in prep/);
  assert.match(prompt,/Look for the recipe card's metric toggle or printed metric equivalent first/);
  assert.match(prompt,/quantity "237 mL" and prep "Source measure for the original batch: 1 US cup\."/);
  assert.match(prompt,/Do not repeat this fixed reference amount in prep instructions or cooking steps/);
  assert.match(prompt,/If a cup conversion cannot be verified, ask me.*Wait for the answer before returning JSON\. Never put a cup-only amount in quantity/);
  assert.match(prompt,/Keep quantities consistent in prep notes, advanced prep notes, and step instructions.*including preserved tsp and tbsp/);
  assert.match(prompt,/When a step uses the full listed amount, refer to the ingredient by name and link its ID/);
  assert.match(prompt,/preserve the split using a fraction of the total.*Reconcile those portions with the listed total/);
});

test("the prompt preserves practical spoon measures for solids and liquids",()=>{
  const prompt=importer().api.getPrompt();
  assert.match(prompt,/Preserve source teaspoon and tablespoon amounts as tsp and tbsp for both solids and liquids/);
  assert.match(prompt,/keep "1\/2 tsp black pepper" and "1 tbsp olive oil" rather than replacing them with grams or mL/);
  assert.match(prompt,/"1 heaped tsp" or "1 Australian tbsp" when the source specifies a 20 mL tablespoon/);
  assert.match(prompt,/Do not invent spoon equivalents when the source supplies only a weight or metric volume/);
});

test("the prompt keeps counts, metric package sizes and practical spoon measures",()=>{
  const {api,parse}=importer();
  const prompt=api.getPrompt();
  assert.match(prompt,/Preserve useful counts such as eggs, onions, cloves, cans, and pinches/);
  assert.match(prompt,/keep "to taste"/);
  assert.match(prompt,/"1 can \(400 g\)" or "1 bottle \(500 mL\)"/);
  assert.match(prompt,/For half of a 20 g pack, write "1\/2 pack \(20 g\)".*or "10 g"/);
  assert.match(prompt,/For an upper limit, use a number first, such as "120 mL \(maximum\)"/);
  assert.match(prompt,/Keep genuine source ranges with one unit.*Do not put two equivalents such as "1 cup \(250 mL\)" in quantity/);
  assert.match(prompt,/For "juice of 1\/2 lemon", use name "Lemon", quantity "1\/2"/);
  const example=JSON.parse(/Example:\s*\n\x60{3}json\n([\s\S]*?)\n\x60{3}/.exec(prompt)[1]);
  assert.doesNotThrow(()=>parse(example));
  assert.equal(example.ingredients.find(ingredient=>ingredient.name==="Onion").quantity,"1");
  assert.equal(example.ingredients.find(ingredient=>ingredient.name==="Olive oil").quantity,"1 tbsp");
  for(const ingredient of example.ingredients) assert.doesNotMatch(ingredient.quantity,/\b(?:cups?|oz|lb)\b/i);
});

test("the prompt models reusable components without adding them to the ingredient list",()=>{
  const {api,parse}=importer();
  const prompt=api.getPrompt();
  assert.match(prompt,/produces\.id to prepared_ids, an array of strings even for one component/i);
  assert.match(prompt,/Do not repeat the component's ingredients unless the step adds more of them separately/);
  const example=JSON.parse(/Example:\s*\n\x60{3}json\n([\s\S]*?)\n\x60{3}/.exec(prompt)[1]);
  const result=parse(example);
  const maker=result.steps.find(step=>step.produces);
  assert.deepEqual(Array.from(maker.ingredient_ids),["olive-oil","onion"]);
  assert.equal(result.ingredients.some(ingredient=>ingredient.id===maker.produces.id),false);
  const consumers=result.steps.filter(step=>step.prepared_ids?.includes(maker.produces.id));
  assert.equal(consumers.length,1);
  assert.ok(consumers.every(step=>step.ingredient_ids.every(id=>!maker.ingredient_ids.includes(id))));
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

test("import retains metric quantities and source cup notes as separate values",()=>{
  const {parse}=importer();
  const ingredients=[
    {id:"flour",name:"Plain flour",quantity:"35 g",prep:"Source measure for the original batch: 1/4 cup."},
    {id:"stock",name:"Stock",quantity:"250 mL",prep:"Source measure for the original batch: 1 cup."}
  ];
  const result=parse(recipe({schema_version:4,ingredients,steps:[]}));
  assert.deepEqual(JSON.parse(JSON.stringify(result.ingredients)),ingredients);
});

test("category support retains ingredient-reference and stage-label validation",()=>{
  const {parse}=importer();
  assert.throws(()=>parse(recipe({category:"Main",steps:[{action:"Cook",ingredient_ids:["missing"],heat:"low",duration:1}]})),/ingredient_ids must be an array of IDs from ingredients/);
  assert.throws(()=>parse(recipe({category:"Main",steps:[{...recipe().steps[0],stage:"serve"}]})),/Step 1 stage must be prep, cook, or finish/);
});

test("sectioned imports retain source order, component amounts and explicit ingredient references",()=>{
  const {parse}=importer();
  const original=recipe({schema_version:3,advance_prep:true,advance_prep_note:"  Marinate overnight.  ",
    ingredients:[
      {id:"oil-marinade",name:"Olive oil",quantity:"2 tbsp",section:"  Marinade \n ingredients  "},
      {id:"oil-topping",name:"Olive oil",quantity:"1 tsp",section:"Topping"}
    ],
    steps:[
      {section:" Day   before ",stage:"prep",action:"Mix the marinade and leave overnight.",ingredient_ids:["oil-marinade"],heat:"none",duration:0},
      {section:"Day before",stage:"finish",action:"Cover the marinade.",ingredient_ids:[],heat:"none",duration:0},
      {section:"Cooking",stage:"prep",action:"Warm the pan.",ingredient_ids:[],heat:"low",duration:0},
      {section:"Cooking",stage:"finish",action:"Add the topping.",ingredient_ids:["oil-topping"],heat:"none",duration:0}
    ]
  });
  const before=JSON.stringify(original);
  const result=parse(original);
  assert.equal(result.advance_prep,true);
  assert.equal(result.advance_prep_note,"Marinate overnight.");
  assert.deepEqual(Array.from(result.ingredients,item=>[item.id,item.section,item.quantity]),[
    ["oil-marinade","Marinade ingredients","2 tbsp"],["oil-topping","Topping","1 tsp"]
  ]);
  assert.deepEqual(Array.from(result.steps,item=>item.section),["Day before","Day before","Cooking","Cooking"]);
  assert.deepEqual(Array.from(result.steps.at(-1).ingredient_ids),["oil-topping"]);
  assert.equal(JSON.stringify(original),before);
});

test("prepared component links survive legacy and current imports across sections",()=>{
  const {parse}=importer();
  for(const schema_version of [3,4]) {
    const timing=schema_version===4?{duration_seconds:0}:{heat:"none",duration:0};
    const result=parse(recipe({schema_version,steps:[
      {section:"Sauce",action:"Make the mushroom sauce.",ingredient_ids:["mushrooms"],produces:{id:"mushroom-sauce",name:"  Mushroom   sauce  "},prepared_ids:[],...timing},
      {section:"Assembly",action:"Add the mushroom sauce.",ingredient_ids:[],prepared_ids:["mushroom-sauce","mushroom-sauce"],...timing}
    ]}));
    assert.equal(result.schema_version,schema_version);
    assert.equal(result.ingredients.length,1);
    assert.deepEqual({...result.steps[0].produces},{id:"mushroom-sauce",name:"Mushroom sauce"});
    assert.equal(Object.hasOwn(result.steps[0],"prepared_ids"),false);
    assert.deepEqual(Array.from(result.steps[1].ingredient_ids),[]);
    assert.deepEqual(Array.from(result.steps[1].prepared_ids),["mushroom-sauce"]);
  }
});

test("prepared component links require the right namespace and an earlier unique producer",()=>{
  const {parse}=importer();
  const make={action:"Make the mushroom sauce.",ingredient_ids:["mushrooms"],produces:{id:"sauce",name:"Mushroom sauce"},duration_seconds:0};
  const use={action:"Add the mushroom sauce.",ingredient_ids:[],prepared_ids:["sauce"],duration_seconds:0};
  const parseSteps=(...steps)=>parse(recipe({schema_version:4,steps}));
  assert.throws(()=>parseSteps(use,make),/Step 1 prepared_ids.*earlier steps/);
  assert.throws(()=>parseSteps({...make,prepared_ids:["sauce"]}),/Step 1 prepared_ids.*earlier steps/);
  assert.throws(()=>parseSteps(make,{...use,prepared_ids:["mushrooms"]}),/Step 2 prepared_ids.*earlier steps/);
  assert.throws(()=>parseSteps(make,{...use,ingredient_ids:["sauce"]}),/Step 2 ingredient_ids.*IDs from ingredients/);
  assert.throws(()=>parseSteps(make,make),/Step 2 produces needs a unique id/);
  assert.throws(()=>parseSteps({...make,produces:{...make.produces,name:"  "}}),/Step 1 produces name must be a nonempty string/);
  assert.throws(()=>parseSteps(make,{...use,prepared_ids:"sauce"}),/Step 2 prepared_ids must be an array/);
});

test("imports preserve the order and links of interleaved prep and cook steps within one section",()=>{
  const {parse}=importer();
  for (const schema_version of [undefined,1,2,3,4]) {
    const timing=schema_version===4?{duration_seconds:0}:{heat:"none",duration:0};
    const cooking=schema_version===4?{duration_seconds:300}:{heat:"medium",duration:5};
    const steps=[
      {section:"Cooking",stage:"prep",action:"Warm the pan.",ingredient_ids:[],...timing},
      {section:"Cooking",stage:"cook",action:"Fry half the mushrooms for 5 minutes.",ingredient_ids:["mushrooms"],...cooking},
      {section:"  Cooking  ",stage:"prep",action:"Slice the remaining mushrooms while the first batch cooks.",ingredient_ids:["mushrooms"],produces:{id:"sliced-mushrooms",name:"Sliced mushrooms"},...timing},
      {section:"Cooking",stage:"cook",action:"Add the sliced mushrooms to the pan.",ingredient_ids:[],prepared_ids:["sliced-mushrooms"],...timing}
    ];
    const result=parse(recipe({schema_version,steps}));
    assert.deepEqual(JSON.parse(JSON.stringify(result.steps)),steps.map(step=>({...step,section:"Cooking"})));
  }
});

test("optional section titles validate types and omit blank values",()=>{
  const {parse}=importer();
  const original=recipe();
  for(const section of [null,7,true,{},[]]) {
    assert.throws(()=>parse(recipe({ingredients:[{...original.ingredients[0],section}]})),/Ingredient 1 section must be a string/);
    assert.throws(()=>parse(recipe({steps:[{...original.steps[0],section}]})),/Step 1 section must be a string/);
  }
  const result=parse(recipe({ingredients:[{...original.ingredients[0],section:"  \n "}],steps:[{...original.steps[0],section:" "}]}));
  assert.equal(Object.hasOwn(result.ingredients[0],"section"),false);
  assert.equal(Object.hasOwn(result.steps[0],"section"),false);
});

test("ingredient tags are normalized for every supported import version and preserve step IDs",()=>{
  const {parse}=importer();
  const ingredient={name:"Sirloin steak",quantity:"250 g",tags:[" Steak ","steak","  Beef   steak  ","beef steak"," ","beef"]};
  for(const schema_version of [undefined,1,2,3,4]) {
    const timing=schema_version===4?{duration_seconds:30}:{heat:"high",duration:1};
    const step={action:"Sear the steak",ingredient_ids:["sirloin-steak"],...timing};
    const data=recipe({schema_version,meat_type:"Beef",ingredients:[ingredient],steps:[step]});
    const result=parse(data);
    assert.deepEqual(Array.from(result.ingredients[0].tags),["Steak","Beef steak","beef"]);
    assert.equal(result.ingredients[0].id,"sirloin-steak");
    assert.deepEqual(Array.from(result.steps[0].ingredient_ids),["sirloin-steak"]);
  }
  const data=recipe({ingredients:[ingredient],steps:[{action:"Sear the steak",ingredient_ids:["steak"],heat:"high",duration:1}]});
  assert.throws(()=>parse(data),/ingredient_ids must be an array of IDs from ingredients/);
});

test("optional ingredient tags validate their array shape and omit empty lists",()=>{
  const {parse}=importer();
  const data=tags=>recipe({ingredients:[{...recipe().ingredients[0],tags}]});
  for(const tags of [null,"steak",{},true,[null],["steak",7],[["steak"]]]) {
    assert.throws(()=>parse(data(tags)),/Ingredient 1 tags must be an array of strings/);
  }
  for(const tags of [undefined,[],[" ","\t\n"]]) {
    assert.equal(Object.hasOwn(parse(data(tags)).ingredients[0],"tags"),false);
  }
});

test("advance-prep imports use strict booleans and do not silently discard timing notes",()=>{
  const {parse}=importer();
  assert.equal(parse(recipe()).advance_prep,false);
  assert.equal(parse(recipe({advance_prep:true})).advance_prep,true);
  assert.equal(Object.hasOwn(parse(recipe({advance_prep:false,advance_prep_note:"  "})),"advance_prep_note"),false);
  for(const advance_prep of ["true",1,null,{}]) {
    assert.throws(()=>parse(recipe({advance_prep})),/advance_prep must be a boolean/);
  }
  assert.throws(()=>parse(recipe({cook_time_excludes_advance_wait:"true"})),/cook_time_excludes_advance_wait must be a boolean/);
  for(const advance_prep_note of [null,7,{},[]]) {
    assert.throws(()=>parse(recipe({advance_prep:true,advance_prep_note})),/advance_prep_note must be a string/);
  }
  for(const advance_prep of [false,undefined]) {
    assert.throws(()=>parse(recipe({advance_prep,advance_prep_note:"Chill 4 hours."})),/Set advance_prep to true/);
  }
  assert.equal(parse(recipe({steps:[{...recipe().steps[0],section:"Day before"}]})).advance_prep,false);
});

test("legacy imports preserve recorded totals and only retain an explicit advance-wait confirmation",()=>{
  const {parse}=importer();
  const legacy=recipe({advance_prep:true,advance_prep_note:"Soak for 1 day before cooking.",cook_time:1500});
  const imported=parse(legacy);
  assert.equal(imported.cook_time,1500);
  assert.equal(imported.advance_prep_note,legacy.advance_prep_note);
  assert.equal(Object.hasOwn(imported,"cook_time_excludes_advance_wait"),false);
  for (const confirmed of [false,true]) {
    const result=parse({...legacy,cook_time_excludes_advance_wait:confirmed});
    assert.equal(result.cook_time,1500);
    assert.equal(result.cook_time_excludes_advance_wait,confirmed);
  }
  assert.equal(Object.hasOwn(parse(recipe({cook_time_excludes_advance_wait:true})),"cook_time_excludes_advance_wait"),false);
});

test("schema 5 imports keep advance waits separate from the reviewed elapsed time",()=>{
  const {parse}=importer();
  for (const [wait,cook_time] of [["24 hours",120],["3 days",30]]) {
    const note=`Marinate for ${wait} before cooking.`;
    const steps=[
      {id:"prepare-marinade",action:"Mix the marinade.",ingredient_ids:[],duration_seconds:0},
      {id:"marinate",action:note,ingredient_ids:["mushrooms"],duration_seconds:0,timing:"advance-wait"},
      {id:"cook",action:"Cook the mushrooms.",ingredient_ids:["mushrooms"],duration_seconds:0}
    ];
    const data=recipe({schema_version:5,cook_time,advance_prep:true,advance_prep_note:note,steps});
    const result=parse(data);
    assert.equal(result.cook_time,cook_time);
    assert.deepEqual(JSON.parse(JSON.stringify(result.steps)),steps);
    assert.equal(Object.hasOwn(result,"cook_time_excludes_advance_wait"),false);
    assert.throws(()=>parse({...data,cook_time:undefined}),/cook_time must be a whole number 1 or greater/);
    assert.throws(()=>parse({...data,advance_prep_note:undefined}),/needs an advanced prep note for the advance wait/);
    assert.throws(()=>parse({...data,steps:[steps[0],{...steps[1],duration_seconds:86400},steps[2]]}),/leave its timer at zero/);
  }
});

test("the schema 5 prompt describes sections, ingredient tags, Celsius and natural timing",()=>{
  const {api,parse}=importer();
  const prompt=api.getPrompt();
  assert.match(prompt,/- advance_prep: a boolean/);
  assert.match(prompt,/- advance_prep_note: optional string/);
  assert.doesNotMatch(prompt,/cook_time_excludes_advance_wait/);
  assert.match(prompt,/A section title alone does not imply advanced prep/);
  assert.match(prompt,/separate amounts in different sections[^\n]*unique[^\n]*IDs/i);
  assert.match(prompt,/Automatically add a tags array of useful alternate names for each ingredient/);
  assert.match(prompt,/\["chicken"\] for "Chicken thighs" or \["sugar", "superfine sugar"\] for "Caster sugar"/);
  assert.match(prompt,/Each tag refers to the existing ingredient\. Preserve the full ingredient name and use its ID in ingredient_ids/);
  assert.match(prompt,/The stage label describes the individual step/);
  assert.match(prompt,/checklist of only ingredients with nonblank prep notes/);
  assert.match(prompt,/Do not invent a waiting time/);
  assert.match(prompt,/Use 30 for a 30-second whisk and 300 for a 5-minute simmer/);
  assert.match(prompt,/Include any heat level, oven temperature, or appliance power from the recipe in action/);
  assert.match(prompt,/total elapsed minutes as a positive integer.*Use 90 for 1 hour 30 minutes/);
  assert.match(prompt,/cook_time: .*Count hands-on advanced prep.*Exclude passive advanced prep waits, including marinating and overnight refrigeration/);
  assert.match(prompt,/Write all temperatures in °C in step instructions, ingredient prep and advanced prep notes/);
  assert.match(prompt,/Convert Fahrenheit using \(°F − 32\) × 5 ÷ 9/);
  assert.match(prompt,/with fan always 20°C below conventional/);
  assert.match(prompt,/Convert to Celsius first, round the conventional setting to the nearest 10°C, and subtract 20°C for fan/);
  assert.match(prompt,/If the source gives only a fan setting, convert it to Celsius, round it to the nearest 10°C, and add 20°C for conventional/);
  assert.match(prompt,/350°F conventional becomes "180°C conventional or 160°C fan"/);
  assert.match(prompt,/Keep concrete times and ranges in natural text even when the step has a timer/);
  assert.match(prompt,/Give each frying, baking, roasting, simmering, or other cooking step a countdown/);
  assert.match(prompt,/"Roast for 15–18 minutes until crisp", set duration_seconds to 900/);
  assert.match(prompt,/For 24 hours of marinating plus 2 hours of cooking, cook_time is 120/);
  assert.match(prompt,/For a required 3-day wait plus 30 minutes of prep and cooking, cook_time is 30/);
  assert.match(prompt,/Keep the required wait in the action and advance_prep_note/);
  assert.match(prompt,/one cook doing one focused task alongside a single hands-off wait/);
  assert.match(prompt,/at least 2 minutes to switch back/);
  assert.match(prompt,/twice the usual prep time/);
  assert.match(prompt,/independent bake, soak or covered rice simmer/);
  assert.match(prompt,/Never treat frying.*as hands-off/);
  assert.match(prompt,/untimed return action immediately after the wait/);
  assert.match(prompt,/ask me for an elapsed-time estimate before returning JSON/);
  const sample=JSON.parse(/Example:\s*\n\x60{3}json\n([\s\S]*?)\n\x60{3}/.exec(prompt)[1]);
  assert.equal(sample.schema_version,5);
  assert.equal(sample.advance_prep,false);
  assert.ok(sample.ingredients.every(item=>item.section));
  assert.deepEqual(sample.ingredients.find(item=>item.name==="Dried spaghetti").tags,["pasta","spaghetti"]);
  assert.ok(sample.steps.some(step=>step.action.includes("spaghetti")&&step.ingredient_ids.includes("dried-spaghetti")));
  assert.ok(sample.steps.every(item=>item.section));
  assert.deepEqual(sample.steps.slice(0,3).map(step=>[step.section,step.stage]),[
    ["Cooking","prep"],["Cooking","cook"],["Cooking","cook"]
  ]);
  assert.ok(sample.steps.every(item=>!Object.hasOwn(item,"duration")&&!Object.hasOwn(item,"heat")));
  assert.deepEqual(JSON.parse(JSON.stringify(parse(sample).steps)),sample.steps);
});

test("the example joins the Meanwhile task to the main recipe and rejects a conflicting link",()=>{
  const {api,parse}=importer();
  const sample=JSON.parse(/Example:\s*\n\x60{3}json\n([\s\S]*?)\n\x60{3}/.exec(api.getPrompt())[1]);
  const {steps}=sample;
  const host=steps.find(step=>step.id==="boil-pasta");
  const side=steps.find(step=>step.id==="fry-onions");
  assert.equal(host.timing,"hands-off");
  assert.equal(host.duration_seconds,600);
  assert.equal(side.duration_seconds,120);
  assert.deepEqual(side.meanwhile,{step_id:host.id,minimum_seconds:300});
  assert.deepEqual(side.after,["start-pasta"]);
  assert.ok(steps.findIndex(step=>step.id==="drain-pasta")<steps.indexOf(side));
  assert.deepEqual(steps.at(-1).after,["drain-pasta",side.id]);
  assert.throws(()=>parse({...sample,schema_version:4}),/Use "schema_version": 5/);
  assert.throws(()=>parse({...sample,steps:steps.map(step=>step===side?{...side,after:[host.id]}:step)}),/depends on the hands-off wait finishing/);
});
