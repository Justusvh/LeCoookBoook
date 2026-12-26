const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source=["inventory.js","cookbookSettings.js","recipeSchedule.js","forms.js","recipeImport.js"].map(file=>readFileSync(join(__dirname,"..","frontend",file),"utf8")).join("\n");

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
    "import-recipe-json","import-recipe-file","import-recipe-status","copy-import-error","import-back-to-prompt","import-skip-prompt"];
  const nodes=Object.fromEntries(ids.map(id=>[id,node()]));
  nodes["import-recipe-form"]=form;
  const json=nodes["import-recipe-json"],status=nodes["import-recipe-status"];
  nodes["copy-import-error"].hidden=true;
  json.value=JSON.stringify(recipe(),null,2);
  const selection={
    removeAllRanges() { this.range=null; },
    addRange(range) { this.range=range; }
  };
  const photos={
    snapshot:()=>[...(options.photos?.() || [])],
    isBusy:()=>Boolean(options.photosBusy?.()),
    hasPendingURL:()=>Boolean(options.pendingURL ? options.pendingURL() : options.photo),
    addPendingURL:()=>options.photo(photoPicker)
  };
  const api=runInNewContext(source+"\nRecipeImport;",{
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    document:{
      getElementById:id=>nodes[id],querySelectorAll:()=>[node(),node()],
      createRange:()=>({selectNodeContents(target) { this.target=target; }})
    },
    window:{getSelection:()=>selection},
    navigator:{clipboard:{readText:async()=>JSON.stringify(recipe()),writeText:options.writeText}},
    RecipePhotos:{render:()=>"",bind:()=>photos}
  });
  const isDirty=api.bind(async (result,isCurrent,editingId)=>{
    saves.push(JSON.parse(JSON.stringify(result)));
    return options.save ? options.save(result,isCurrent,editingId) : true;
  },message=>toasts.push(message),()=>{},options.getRecipes);
  return {api,nodes,submit,status,form,json,photoPicker,saves,toasts,selection,isDirty};
}

test("copying the prompt refreshes its preview and clipboard text with current cookbook cuisines",async()=>{
  let recipes=[{origin:"Peru"}],copied="";
  const {api,nodes}=importer({
    getRecipes:()=>recipes,
    writeText:async text=>{copied=text;}
  });
  const preview=api.render(recipes);
  assert.match(preview,/Existing cookbook cuisines are [^\n]*&quot;Peru&quot;/);
  assert.doesNotMatch(preview,/&quot;Lebanon&quot;/);

  recipes=[...recipes,{origin:"Lebanon"}];
  await nodes["copy-recipe-prompt"].fire("click");
  assert.match(copied,/Existing cookbook cuisines are [^\n]*"Lebanon"[^\n]*"Peru"/);
  assert.equal(copied,nodes["recipe-prompt"].textContent);
});

test("copy keeps the whole prompt under 8000 characters even with many cuisine suggestions",async()=>{
  const recipes=Array.from({length:300},(_,i)=>({origin:"Region "+i}));
  let copied="";
  const {api,nodes}=importer({
    getRecipes:()=>recipes,
    writeText:async text=>{copied=text;}
  });
  await nodes["copy-recipe-prompt"].fire("click");
  assert.ok(copied.length<8000,"Copied "+copied.length+" characters");
  assert.equal(copied,nodes["recipe-prompt"].textContent);
  assert.match(copied,/Existing cookbook cuisines are "Region \d+"(?:, "Region \d+")*\.\n/);
  assert.match(copied,/Never convert them to grams/);
  const example=/\x60{3}json\n([\s\S]*?)\n\x60{3}/.exec(copied)[1];
  assert.doesNotThrow(()=>api.parse(example));
});

test("import submits interleaved steps and second-resolution timers from schema version 4",async()=>{
  const {form,json,saves}=importer();
  const data=recipe();
  data.ingredients.push({id:"garlic",name:"Garlic",quantity:"1 clove"});
  const steps=[
    {section:"Cooking",stage:"cook",action:"Fry the mushrooms over medium heat for 30 seconds.",ingredient_ids:["mushrooms"],duration_seconds:30},
    {section:"Cooking",stage:"prep",action:"Mince the garlic while the mushrooms cook.",ingredient_ids:["garlic"],duration_seconds:0},
    {section:"Cooking",stage:"cook",action:"Stir in the garlic and fry for 15 seconds.",ingredient_ids:["garlic"],duration_seconds:15}
  ];
  json.value=JSON.stringify({...data,schema_version:4,steps});
  await form.fire("submit");
  assert.equal(saves.length,1);
  assert.equal(saves[0].schema_version,4);
  assert.deepEqual(saves[0].steps,steps);
});

test("import submits the prompt's Meanwhile steps and reviewed time for saving",async()=>{
  const {api,form,json,saves}=importer();
  json.value=/Example:\s*\n(\x60{3}json\n[\s\S]*?\n\x60{3})/.exec(api.getPrompt())[1];
  const example=JSON.parse(json.value.split("\n").slice(1,-1).join("\n"));
  await form.fire("submit");
  assert.equal(saves.length,1);
  assert.equal(saves[0].schema_version,5);
  assert.equal(saves[0].cook_time,example.cook_time);
  assert.deepEqual(saves[0].steps,example.steps);
});

test("import shows saving progress and blocks duplicate submissions while inputs stay editable",async()=>{
  const operation=deferred();
  const {submit,status,form,json,photoPicker,nodes,saves,isDirty}=importer({save:()=>operation.promise});
  const pending=form.fire("submit");
  assert.match(submit.textContent,/Saving changes/);
  assert.match(submit.innerHTML,/save-spinner/);
  assert.equal(submit.getAttribute("aria-busy"),"true");
  assert.equal(submit.disabled,true);
  assert.equal(json.readOnly,false);
  assert.equal(photoPicker.inert,false);
  assert.equal(nodes["import-recipe-file"].disabled,false);
  assert.equal(nodes["paste-recipe-output"].disabled,false);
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
  assert.equal(isDirty(),false);
});

test("import only marks the submitted text and photos saved and reuses the saved ID for newer edits",async()=>{
  const operation=deferred();
  const photos=["original.png"];
  let canOpen;
  const {form,json,status,saves,isDirty}=importer({
    photos:()=>photos,
    save(_recipe,isCurrent,editingId) {
      if (canOpen) {
        assert.equal(editingId,"stored-recipe-id");
        return {id:"stored-recipe-id"};
      }
      assert.equal(editingId,undefined);
      canOpen=isCurrent;
      return operation.promise;
    }
  });
  const original=json.value;
  const pending=form.fire("submit");
  assert.equal(canOpen(),true);
  json.value=JSON.stringify({...recipe(),title:"Edited mushrooms"});
  photos.push("new.png");
  await json.fire("input");
  assert.equal(status.dataset.state,"saving");
  assert.equal(canOpen(),false);

  operation.resolve({id:"stored-recipe-id"});
  await pending;
  assert.equal(saves[0].title,"Garlic mushrooms");
  assert.deepEqual(saves[0].image_paths,["original.png"]);
  assert.equal(isDirty(),true);
  assert.match(status.textContent,/newer changes/);
  const revised=json.value;
  json.value=original;
  photos.pop();
  assert.equal(isDirty(),false);

  json.value=revised;
  photos.push("new.png");
  await form.fire("submit");
  assert.equal(saves[1].id,"stored-recipe-id");
  assert.equal(saves[1].title,"Edited mushrooms");
  assert.deepEqual(saves[1].image_paths,["original.png","new.png"]);
  assert.equal(isDirty(),false);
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

test("Back to prompt remains usable and a background save cannot reopen a hidden import form",async()=>{
  const operation=deferred();
  let canOpen;
  const {nodes,form,json,isDirty}=importer({save:(_recipe,isCurrent)=>{
    canOpen=isCurrent;
    return operation.promise;
  }});
  const back=nodes["import-back-to-prompt"],output=nodes["recipe-import-output"],copy=nodes["recipe-import-copy"];
  await nodes["import-skip-prompt"].fire("click");
  const original=json.value;
  const pending=form.fire("submit");
  assert.equal(back.disabled,false);
  assert.equal(canOpen(),true);
  await back.fire("click");
  assert.equal(output.hidden,true);
  assert.equal(copy.hidden,false);
  assert.equal(canOpen(),false);
  operation.resolve(true);
  await pending;
  assert.equal(output.hidden,true);
  assert.equal(json.value,original);
  assert.equal(isDirty(),false);
});

test("inputs still being prepared prevent a pending import from opening the saved recipe",async()=>{
  const operation=deferred();
  let photosBusy=false,pendingURL=false,canOpen;
  const {form,isDirty}=importer({
    photosBusy:()=>photosBusy,
    pendingURL:()=>pendingURL,
    save(_recipe,isCurrent) { canOpen=isCurrent; return operation.promise; }
  });
  const pending=form.fire("submit");
  photosBusy=true;
  assert.equal(canOpen(),false);
  photosBusy=false;
  pendingURL=true;
  assert.equal(canOpen(),false);
  operation.resolve(true);
  await pending;
  assert.equal(isDirty(),true);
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

test("Copy error copies the displayed schema mismatch and disappears after an edit",async()=>{
  const clipboard=[];
  const {api,form,json,nodes,status,toasts}=importer({writeText:async text=>clipboard.push(text)});
  const copyError=nodes["copy-import-error"];
  assert.match(api.render(),/<button\b[^>]*id="copy-import-error"[^>]*\bhidden[^>]*>Copy error<\/button>/);

  json.value=JSON.stringify({...recipe(),schema_version:99});
  await form.fire("submit");
  assert.match(status.textContent,/Unsupported schema_version/);
  assert.equal(copyError.hidden,false);
  await copyError.fire("click");
  assert.deepEqual(clipboard,[status.textContent]);
  assert.deepEqual(toasts,["Import error copied"]);

  await json.fire("input");
  assert.equal(copyError.hidden,true);
});

test("Copy error selects a file error for manual copying when clipboard access fails",async()=>{
  const {nodes,selection,status,toasts}=importer({writeText:async()=>{throw new Error("Clipboard denied");}});
  const file=nodes["import-recipe-file"],copyError=nodes["copy-import-error"];
  file.files=[{text:async()=>{throw new Error("File unreadable");}}];
  await file.fire("change");
  assert.match(status.textContent,/Could not read that file/);
  assert.equal(copyError.hidden,false);

  await copyError.fire("click");
  assert.equal(selection.range?.target,status);
  assert.match(toasts.at(-1),/^Error selected\./);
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
  assert.equal(nodes["copy-import-error"].hidden,false);
  await nodes["paste-recipe-output"].fire("click");
  assert.match(status.textContent,/Output pasted/);
  assert.equal(status.hidden,false);
  assert.equal(status.dataset.state,undefined);
  assert.equal(status.getAttribute("role"),"status");
  assert.equal(status.getAttribute("aria-live"),"polite");
  assert.equal(nodes["copy-import-error"].hidden,true);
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
