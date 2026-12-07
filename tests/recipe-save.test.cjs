const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source=readFileSync(join(__dirname,"..","app.js"),"utf8");
const draft={id:"spinach",title:"Creamed Spinach",origin:"Unspecified",ingredients:[],steps:[]};

function saveWorkflow({shared=false,records=[],save=async recipe=>recipe,approve=true}={}) {
  const messages=[],writes=[];
  let reads=0;
  const location={hash:"#/add"};
  const form={isConnected:true};
  // Exercise the real private save workflow without starting the app or Drive.
  const exposed=source.replace("return {init,toast};",`return {
    saveManualRecipe,saveAndOpen,
    configure(connected,cached) { driveConnected=connected; recipes=cached; },
    recipes:()=>recipes
  };`);
  assert.notEqual(exposed,source);
  const api=runInNewContext(exposed+"\nApp;",{
    Error,console,location,confirm:()=>approve,
    document:{
      getElementById:id=>id==="toast-region" ? {appendChild:node=>messages.push(node.textContent)} : {},
      createElement:()=>({remove(){}})
    },
    window:{addEventListener(){},removeEventListener(){}},
    setTimeout:()=>0,
    Forms:{recipeId:title=>title.toLowerCase().replace(/\s+/g,"-")},
    Inventory:{originKey:value=>value.toLowerCase(),originName:value=>value,originColors:()=>({}),registerOrigin(){}},
    RecipeService:{
      async save(recipe) { writes.push(recipe); return await save(recipe); },
      async list() { reads++; return records; },
      isRecipeAuthor:()=>true
    }
  });
  api.configure(shared,records);
  return {api,form,location,messages,writes,reads:()=>reads};
}

test("recipe save waits for persistence before announcing success or navigating",async()=>{
  let complete;
  const pending=new Promise(resolve=>{complete=resolve;});
  const {api,form,location,messages,writes}=saveWorkflow({shared:true,save:()=>pending});
  const saving=api.saveManualRecipe(draft,form);
  assert.equal(writes.length,1);
  assert.equal(location.hash,"#/add");
  assert.deepEqual(messages,[]);
  complete(draft);
  assert.equal(await saving,true);
  assert.equal(location.hash,"#/recipe/spinach");
  assert.deepEqual(messages,["Recipe saved to Google Drive."]);
});

test("Drive save failures reach the editor with an actionable message and no success",async()=>{
  const failure=Object.assign(new Error("Unauthorized"),{status:401});
  const {api,form,location,messages}=saveWorkflow({shared:true,save:async()=>{throw failure;}});
  await assert.rejects(api.saveManualRecipe(draft,form),/Could not save the recipe.*session expired.*Connect Drive again.*changes are still here/);
  assert.equal(location.hash,"#/add");
  assert.deepEqual(messages,[]);
});

test("local save failures explain browser storage recovery",async()=>{
  for(const [name,message] of [["QuotaExceededError",/out of storage.*Free up/],["SecurityError",/blocking site storage.*Allow storage/]]) {
    const failure=Object.assign(new Error("Storage unavailable"),{name});
    const {api,form,location}=saveWorkflow({save:async()=>{throw failure;}});
    await assert.rejects(api.saveManualRecipe(draft,form),message);
    assert.equal(location.hash,"#/add");
  }
});

test("timed-out saves explain that the result needs checking before retry",async()=>{
  const failure=Object.assign(new Error("Timeout"),{reason:"driveRequestTimeout"});
  const {api,form,location}=saveWorkflow({shared:true,save:async()=>{throw failure;}});
  await assert.rejects(api.saveManualRecipe(draft,form),/Could not confirm the save.*whether the recipe was saved before trying again/);
  assert.equal(location.hash,"#/add");
});

test("partial Drive saves update memory and report the issue without another Drive load",async()=>{
  for(const [reason,message] of [["recipeCacheWriteFailed",/saved to Google Drive.*local copy.*site storage/],["folderMoveFailed",/recipe was saved.*previous folder.*Save again/]]) {
    const saved={...draft,rating:5};
    const failure=Object.assign(new Error("Partial save"),{recipeSaved:true,reason,savedRecipe:saved});
    const {api,form,location,messages,reads}=saveWorkflow({shared:true,records:[draft],save:async()=>{throw failure;}});
    await assert.rejects(api.saveManualRecipe(saved,form),message);
    assert.equal(api.recipes()[0].rating,5);
    assert.equal(reads(),0);
    assert.equal(location.hash,"#/add");
    assert.deepEqual(messages,[]);
  }
});

test("declining a recipe overwrite cancels saving without an error or write",async()=>{
  const {api,form,writes,messages}=saveWorkflow({records:[{...draft,id:"existing"}],approve:false});
  assert.equal(await api.saveManualRecipe(draft,form),false);
  assert.deepEqual(writes,[]);
  assert.deepEqual(messages,[]);
});
