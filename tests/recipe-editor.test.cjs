const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source=["inventory.js","cookbookSettings.js","forms.js"].map(file=>readFileSync(join(__dirname,"..",file),"utf8")).join("\n");
const plain=value=>JSON.parse(JSON.stringify(value));

function node(value="",selectors={}) {
  const listeners=new Map();
  return {
    value:String(value??""),dataset:{},isConnected:true,disabled:false,validationMessage:"",
    querySelector:selector=>selectors[selector],
    addEventListener(type,listener) {
      if(!listeners.has(type)) listeners.set(type,[]);
      listeners.get(type).push(listener);
    },
    async fire(type,event={}) {
      for(const listener of listeners.get(type)||[]) await listener({target:this,preventDefault(){},...event});
    },
    setCustomValidity(message) { this.validationMessage=message; }
  };
}
function ingredientRow(ingredient) {
  const fields={
    ".ingredient-name":node(ingredient.name),".ingredient-quantity":node(ingredient.quantity),
    ".ingredient-prep":node(ingredient.prep)
  };
  const row=node("",fields);
  row.dataset.id=ingredient.id||"";
  return {row,fields};
}
function stepRow(step) {
  const fields={
    ".step-action":node(step.action),".step-heat":node(step.heat),".step-duration":node(step.duration),
    ".step-ingredients":node()
  };
  fields[".step-ingredients"].dataset.ids=(step.ingredient_ids||[]).join(",");
  const row=node("",fields);
  row.dataset.stage=step.stage||"";
  return {row,fields};
}
function recipe(fields={}) {
  return {
    id:"curry",title:"Curry",origin:"India",category:"Dinner",cook_time:30,servings:4,
    rating:3,meat_type:"Vegan",pot_count:1,imageEmoji:"",image_paths:["cover.webp"],
    ingredients:[{id:"rice",name:"Rice",quantity:"150 g",prep:"Rinse"}],
    steps:[{stage:"cook",action:"Simmer",ingredient_ids:["rice"],heat:"low",duration:15}],
    ...fields
  };
}
function editor(recipe,config={}) {
  const storage=new Map();
  const fields=Object.fromEntries([
    ["title",recipe.title],["category",recipe.category||"Uncategorized"],["origin",recipe.origin],
    ["cook-time",recipe.cook_time],["servings",recipe.servings],["rating",recipe.rating],
    ["meat-type",recipe.meat_type],["pot-count",recipe.pot_count],["emoji",recipe.imageEmoji]
  ].map(([key,value])=>[key,node(value)]));
  const ingredients=recipe.ingredients.map(ingredientRow);
  const steps=recipe.steps.map(stepRow);
  const ingredientManager=node(),stepBuilder=node();
  ingredientManager.querySelectorAll=()=>ingredients.map(item=>item.row);
  stepBuilder.querySelectorAll=()=>steps.map(item=>item.row);
  const saveButton=node();
  const page=node("",{"[data-save-recipe]":saveButton,"[data-back]":node()});
  const selectors=Object.fromEntries(Object.entries(fields).map(([key,value])=>[`#${key}`,value]));
  Object.assign(selectors,{
    "#ingredient-manager":ingredientManager,"#step-builder":stepBuilder,
    "[data-add-ingredient]":node(),"[data-add-step]":node()
  });
  const form=node("",selectors);
  form.closest=()=>page;
  form.reportValidity=()=>!fields["pot-count"].validationMessage;
  const {Forms,CookbookSettings}=runInNewContext(source+"\n({Forms,CookbookSettings});",{
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    document:{getElementById:()=>form},
    RecipePhotos:{render:()=>"",bind:()=>({
      snapshot:()=>[...recipe.image_paths],isBusy:()=>false,hasPendingURL:()=>false
    })}
  });
  CookbookSettings.set({...CookbookSettings.get(),...config});
  const saved=[];
  const isDirty=Forms.bindEditor(recipe,{onSave:async result=>{saved.push(plain(result));return true;}});
  return {api:Forms,settings:CookbookSettings,fields,ingredients,steps,form,saved,isDirty};
}

test("editing a category retains unknown recipe and row metadata after deletions",async()=>{
  const original=recipe({
    schema_version:5,author:"cook@example.com",source_url:"https://example.com/curry",
    sections:[{id:"sauce",title:"Sauce"}],future_metadata:{revision:7},
    ingredients:[
      {id:"rice",name:"Rice",quantity:"150 g",prep:"Rinse",section:"side",future:{kind:"first"}},
      {id:"lentils",name:"Lentils",quantity:"200 g",prep:"Rinse",section:"sauce",future:{kind:"second"}}
    ],
    steps:[
      {stage:"prep",action:"Rinse",ingredient_ids:["rice"],heat:"none",duration:0,section:"side"},
      {stage:"cook",action:"Simmer lentils",ingredient_ids:["lentils"],heat:"low",duration:20,section:"sauce",uses:{lentils:"200 g"}}
    ]
  });
  const before=plain(original);
  const {fields,ingredients,steps,form,saved,isDirty}=editor(original);
  fields.category.value="Starter";
  ingredients.shift();
  steps.shift();
  ingredients[0].fields[".ingredient-quantity"].value="250 g";
  ingredients[0].fields[".ingredient-prep"].value="";
  assert.equal(isDirty(),true);
  await form.fire("submit");
  assert.equal(saved.length,1);
  const result=saved[0];
  assert.equal(result.category,"Starter");
  assert.equal(result.schema_version,5);
  assert.equal(result.author,original.author);
  assert.equal(result.source_url,original.source_url);
  assert.deepEqual(result.sections,original.sections);
  assert.deepEqual(result.future_metadata,original.future_metadata);
  assert.equal(result.ingredients[0].id,"lentils");
  assert.equal(result.ingredients[0].quantity,"250 g");
  assert.equal(result.ingredients[0].section,"sauce");
  assert.deepEqual(result.ingredients[0].future,{kind:"second"});
  assert.equal(Object.hasOwn(result.ingredients[0],"prep"),false);
  assert.deepEqual(result.steps[0].uses,{lentils:"200 g"});
  assert.equal(result.steps[0].section,"sauce");
  assert.deepEqual(result.image_paths,["cover.webp"]);
  assert.deepEqual(original,before);
  assert.equal(isDirty(),false);
});

test("legacy category values remain selectable and survive an ordinary edit",async()=>{
  const original=recipe({category:"Family favourites"});
  const {api,fields,form,saved}=editor(original);
  const html=api.renderEditor(original);
  assert.match(html,/<label for="category">Category<\/label>/);
  assert.match(html,/<option value="Family favourites" selected>Family favourites<\/option>/);
  fields.title.value="Family curry";
  await form.fire("submit");
  assert.equal(saved[0].category,"Family favourites");
  assert.equal(saved[0].schema_version,2);
});

test("an unchanged legacy pot count above the maximum saves, while a new excessive count does not",async()=>{
  const {api,fields,form,saved}=editor(recipe({pot_count:6}),{maxPotCount:3});
  assert.match(api.renderEditor(recipe({pot_count:6})),/id="pot-count"[^>]*max="6"[^>]*value="6"/);
  await form.fire("submit");
  assert.equal(saved[0].pot_count,6);
  fields["pot-count"].value="5";
  await form.fire("submit");
  assert.equal(saved.length,1);
  assert.match(fields["pot-count"].validationMessage,/0 to 3.*existing count of 6/);
  fields["pot-count"].value="3";
  await form.fire("submit");
  assert.equal(saved[1].pot_count,3);
});

test("new rows do not inherit removed metadata and clearing servings removes the old override",async()=>{
  const {ingredients,fields,form,saved}=editor(recipe({ingredients:[
    {name:"Rice",quantity:"150 g",section:"side",future_flag:true}
  ]}));
  ingredients.splice(0,1,ingredientRow({name:"Pasta",quantity:"200 g"}));
  fields.servings.value="";
  await form.fire("submit");
  assert.equal(Object.hasOwn(saved[0],"servings"),false);
  assert.deepEqual(saved[0].ingredients,[{name:"Pasta",quantity:"200 g"}]);
});

test("the shared pot limit is used by a newly opened editor",()=>{
  const {api}=editor(recipe(),{maxPotCount:7});
  assert.match(api.renderEditor(),/id="pot-count"[^>]*max="7"[^>]*value="1"/);
});
