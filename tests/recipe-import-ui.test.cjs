const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source=["inventory.js","cookbookSettings.js","forms.js","recipeImport.js"].map(file=>readFileSync(join(__dirname,"..",file),"utf8")).join("\n");

function node(text="",selectors={}) {
  const listeners=new Map(),attributes=new Map(),classes=new Set();
  let markup=text;
  return {
    value:"",dataset:{},isConnected:true,disabled:false,hidden:false,inert:false,readOnly:false,files:[],
    get innerHTML() { return markup; },
    set innerHTML(value) { markup=value; },
    get textContent() { return markup.replace(/<[^>]*>/g,""); },
    set textContent(value) { markup=String(value); },
    querySelector:selector=>selectors[selector],
    setAttribute:(name,value)=>attributes.set(name,String(value)),
    getAttribute:name=>attributes.get(name)??null,
    removeAttribute:name=>attributes.delete(name),
    classList:{toggle(name,force) { if(force) classes.add(name); else classes.delete(name); }},
    focus() { this.focused=true; },
    scrollIntoView() { this.scrolledIntoView=true; },
    addEventListener(type,listener) {
      if(!listeners.has(type)) listeners.set(type,[]);
      listeners.get(type).push(listener);
    },
    async fire(type,event={}) {
      for(const listener of listeners.get(type)||[]) await listener({target:this,preventDefault(){},...event});
    }
  };
}

function recipe() {
  return {
    schema_version:2,title:"Garlic mushrooms",category:"Dinner",origin:"France",cook_time:15,servings:2,rating:4,
    meat_type:"Vegan",pot_count:1,
    ingredients:[{id:"mushrooms",name:"Mushrooms",quantity:"200 g",prep:"Slice"}],
    steps:[{stage:"cook",action:"Fry the mushrooms",ingredient_ids:["mushrooms"],heat:"medium",duration:5}]
  };
}

function deferred() {
  let resolve,reject;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
  return {promise,resolve,reject};
}

function importer(options={}) {
  const storage=new Map(),saves=[],toasts=[];
  const submit=node("Import recipe"),photoPicker=node();
  const form=node("",{'button[type="submit"]':submit,"[data-recipe-photos]":photoPicker});
  const ids=["copy-recipe-prompt","paste-recipe-output","recipe-import-copy","recipe-import-output",
    "import-manual-output","recipe-prompt-details","recipe-prompt","import-prompt-continue",
    "import-recipe-json","import-recipe-file","import-recipe-status","import-back-to-prompt","import-skip-prompt"];
  const nodes=Object.fromEntries(ids.map(id=>[id,node()]));
  nodes["import-recipe-form"]=form;
  const json=nodes["import-recipe-json"],status=nodes["import-recipe-status"];
  json.value=JSON.stringify(recipe(),null,2);
  const photos={
    snapshot:()=>[],isBusy:()=>false,hasPendingURL:()=>Boolean(options.photo),
    addPendingURL:()=>options.photo(photoPicker)
  };
  const api=runInNewContext(source+"\nRecipeImport;",{
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    document:{getElementById:id=>nodes[id],querySelectorAll:()=>[node(),node()]},
    navigator:{clipboard:{readText:async()=>JSON.stringify(recipe())}},
    RecipePhotos:{render:()=>"",bind:()=>photos}
  });
  const isDirty=api.bind(async result=>{
    saves.push(JSON.parse(JSON.stringify(result)));
    return options.save ? options.save(result) : true;
  },message=>toasts.push(message),()=>{});
  return {api,nodes,submit,status,form,json,photoPicker,saves,toasts,isDirty};
}

test("import immediately shows saving progress and blocks duplicate submissions until completion",async()=>{
  const operation=deferred();
  const {submit,status,form,json,photoPicker,saves}=importer({save:()=>operation.promise});
  const pending=form.fire("submit");
  assert.match(submit.textContent,/Saving changes/);
  assert.match(submit.innerHTML,/save-spinner/);
  assert.equal(submit.getAttribute("aria-busy"),"true");
  assert.equal(submit.disabled,true);
  assert.equal(json.readOnly,true);
  assert.equal(photoPicker.inert,true);
  assert.equal(status.dataset.state,"saving");
  assert.equal(status.getAttribute("role"),"status");
  await form.fire("submit");
  assert.equal(saves.length,1);
  operation.resolve(true);
  await pending;
  assert.equal(submit.textContent,"Import recipe");
  assert.equal(submit.getAttribute("aria-busy"),null);
  assert.equal(submit.disabled,false);
  assert.equal(json.readOnly,false);
  assert.equal(photoPicker.inert,false);
  assert.equal(status.hidden,true);
});

test("failed imports retain the draft and show a persistent actionable error, then allow retry",async()=>{
  const first=deferred(),second=deferred();
  let attempt=0;
  const {submit,status,form,json,saves,isDirty}=importer({save:()=>++attempt===1?first.promise:second.promise});
  const draft=json.value;
  const pending=form.fire("submit");
  first.reject(new Error("Your Google Drive session expired. Connect Drive again and retry."));
  await pending;
  assert.match(status.textContent,/Connect Drive again and retry/);
  assert.equal(status.dataset.state,"error");
  assert.equal(status.getAttribute("role"),"alert");
  assert.equal(status.getAttribute("aria-live"),"assertive");
  assert.equal(status.hidden,false);
  assert.equal(submit.disabled,false);
  assert.equal(submit.textContent,"Import recipe");
  assert.equal(json.value,draft);
  assert.equal(isDirty(),true);
  const retry=form.fire("submit");
  assert.equal(status.dataset.state,"saving");
  assert.equal(status.getAttribute("role"),"status");
  second.resolve(true);
  await retry;
  assert.equal(saves.length,2);
  assert.equal(status.hidden,true);
  assert.equal(status.textContent,"");
});

test("Back to prompt cannot hide save progress while persistence is pending",async()=>{
  const operation=deferred();
  const {nodes,form}=importer({save:()=>operation.promise});
  const back=nodes["import-back-to-prompt"],output=nodes["recipe-import-output"],copy=nodes["recipe-import-copy"];
  await nodes["import-skip-prompt"].fire("click");
  const pending=form.fire("submit");
  assert.equal(back.disabled,true);
  await back.fire("click");
  assert.equal(output.hidden,false);
  assert.equal(copy.hidden,true);
  operation.resolve(true);
  await pending;
  assert.equal(back.disabled,false);
  await back.fire("click");
  assert.equal(output.hidden,true);
  assert.equal(copy.hidden,false);
});

test("pending photo preparation shows progress, remains usable internally, and reports unexpected failures",async()=>{
  const operation=deferred();
  let preparations=0;
  const {form,submit,status,saves,photoPicker}=importer({photo:picker=>{
    preparations++;
    assert.equal(picker.inert,false);
    return operation.promise;
  }});
  const pending=form.fire("submit");
  assert.match(submit.textContent,/Saving changes/);
  assert.equal(submit.disabled,true);
  await form.fire("submit");
  assert.equal(preparations,1);
  operation.reject(new Error("Could not load the recipe photo. Check the image URL."));
  await pending;
  assert.equal(saves.length,0);
  assert.equal(photoPicker.inert,false);
  assert.equal(submit.disabled,false);
  assert.equal(status.hidden,false);
  assert.equal(status.getAttribute("role"),"alert");
  assert.match(status.textContent,/Check the image URL/);
});

test("invalid JSON receives an accessible validation error before any save begins",async()=>{
  const {form,json,submit,status,saves}=importer();
  json.value='{"title":"Incomplete"';
  await form.fire("submit");
  assert.equal(saves.length,0);
  assert.equal(submit.disabled,false);
  assert.equal(submit.textContent,"Import recipe");
  assert.equal(json.focused,true);
  assert.equal(status.hidden,false);
  assert.equal(status.dataset.state,"error");
  assert.equal(status.getAttribute("role"),"alert");
  assert.match(status.textContent,/complete JSON/);
});

test("declining overwrite clears progress without a success or failure message",async()=>{
  const {form,submit,status,json}=importer({save:()=>false});
  const draft=json.value;
  await form.fire("submit");
  assert.equal(submit.disabled,false);
  assert.equal(submit.textContent,"Import recipe");
  assert.equal(status.hidden,true);
  assert.equal(status.textContent,"");
  assert.equal(json.value,draft);
});

test("errors without details get a retry message and later clipboard output clears stale alert state",async()=>{
  const {form,submit,status,nodes}=importer({save:()=>Promise.reject({})});
  await form.fire("submit");
  assert.match(status.textContent,/Could not save the recipe.*changes are still here.*Try again/);
  assert.equal(submit.disabled,false);
  await nodes["paste-recipe-output"].fire("click");
  assert.match(status.textContent,/Output pasted/);
  assert.equal(status.hidden,false);
  assert.equal(status.dataset.state,undefined);
  assert.equal(status.getAttribute("role"),"status");
  assert.equal(status.getAttribute("aria-live"),"polite");
});

test("the empty import status stays hidden initially and after an error is cleared by editing",async()=>{
  const {api,form,json,status}=importer({save:()=>Promise.reject(new Error("Could not save. Try again."))});
  assert.match(api.render(),/<p\b[^>]*id="import-recipe-status"[^>]*\bhidden/);
  await form.fire("submit");
  assert.equal(status.hidden,false);
  await json.fire("input");
  assert.equal(status.hidden,true);
  assert.equal(status.textContent,"");
  assert.equal(status.dataset.state,undefined);
  assert.equal(status.getAttribute("role"),"status");
});
