const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source=["inventory.js","cookbookSettings.js","forms.js"].map(file=>readFileSync(join(__dirname,"..",file),"utf8")).join("\n");
const plain=value=>JSON.parse(JSON.stringify(value));

function node(value="",selectors={}) {
  const listeners=new Map();
  const attributes=new Map();
  return {
    value:String(value??""),dataset:{},isConnected:true,disabled:false,validationMessage:"",innerHTML:"",textContent:"",hidden:false,inert:false,
    querySelector:selector=>selectors[selector],
    setAttribute(name,value) { attributes.set(name,String(value)); },
    getAttribute:name=>attributes.get(name)??null,
    removeAttribute(name) { attributes.delete(name); },
    scrollIntoView() { this.scrolledIntoView=true; },
    addEventListener(type,listener) {
      if(!listeners.has(type)) listeners.set(type,[]);
      listeners.get(type).push(listener);
    },
    async fire(type,event={}) {
      for(const listener of listeners.get(type)||[]) await listener({target:this,preventDefault(){},...event});
    },
    setCustomValidity(message) { this.validationMessage=message; },
    matches:()=>false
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
function editor(recipe,config={},options={}) {
  const storage=new Map();
  const fields=Object.fromEntries([
    ["title",recipe.title],["category",recipe.category||"Uncategorized"],["origin",recipe.origin],
    ["cook-time",recipe.cook_time],["servings",recipe.servings],
    ["meat-type",recipe.meat_type],["pot-count",recipe.pot_count],["emoji",recipe.imageEmoji]
  ].map(([key,value])=>[key,node(value)]));
  const ingredients=recipe.ingredients.map(ingredientRow);
  const steps=recipe.steps.map(stepRow);
  const ingredientManager=node(),stepBuilder=node();
  ingredientManager.querySelectorAll=()=>ingredients.map(item=>item.row);
  stepBuilder.querySelectorAll=()=>steps.map(item=>item.row);
  const saveButton=node();
  const emojiPreview=node();
  emojiPreview.textContent=recipe.imageEmoji||"🍽️";
  const emojiTrigger=node("",{"[data-emoji-preview]":emojiPreview});
  saveButton.innerHTML="Save Recipe";
  const cancelButton=node(),status=node();
  status.hidden=true;
  const page=node("",{"[data-save-recipe]":saveButton,"[data-back]":cancelButton,"#recipe-save-status":status});
  const selectors=Object.fromEntries(Object.entries(fields).map(([key,value])=>[`#${key}`,value]));
  Object.assign(selectors,{
    "#ingredient-manager":ingredientManager,"#step-builder":stepBuilder,
    "#choose-emoji":emojiTrigger,
    "[data-add-ingredient]":node(),"[data-add-step]":node()
  });
  const form=node("",selectors);
  form.closest=()=>page;
  form.reportValidity=()=>!fields["pot-count"].validationMessage;
  const emojiEvents=[],pickerCalls=[],draftChanges=[];
  fields.emoji.dispatchEvent=event=>{
    emojiEvents.push({type:event.type,bubbles:event.bubbles});
    if(event.bubbles) form.fire(event.type,{target:fields.emoji});
    return true;
  };
  const photos={
    snapshot:()=>[...recipe.image_paths],isBusy:()=>false,hasPendingURL:()=>false,
    ...options.photos
  };
  const {Forms,CookbookSettings}=runInNewContext(source+"\n({Forms,CookbookSettings});",{
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    document:{getElementById:()=>form},
    Event,EmojiPicker:{open:options=>pickerCalls.push(options)},
    RecipePhotos:{render:()=>"",bind:()=>photos}
  });
  CookbookSettings.set({...CookbookSettings.get(),...config});
  const saved=[];
  const isDirty=Forms.bindEditor(options.creating?null:recipe,{
    onCancel:options.onCancel,
    onDraftStateChange:dirty=>draftChanges.push(dirty),
    onSave:async result=>{saved.push(plain(result));return options.onSave ? options.onSave(result) : true;}
  });
  return {api:Forms,settings:CookbookSettings,fields,ingredients,steps,form,saved,isDirty,saveButton,cancelButton,status,emojiTrigger,emojiPreview,emojiEvents,pickerCalls,draftChanges};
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

test("recipe editors omit rating controls while ordinary edits preserve the existing rating",async()=>{
  const original=recipe({rating:5,imageEmoji:"👩🏽‍🍳"});
  const {api,fields,form,saved}=editor(original);
  for(const html of [api.renderEditor(),api.renderEditor(original)]) {
    assert.doesNotMatch(html,/<(?:select|input)\b[^>]*\bid="rating"/);
    assert.doesNotMatch(html,/<label[^>]*for="rating"/);
    assert.match(html,/<input id="emoji" type="hidden"/);
    assert.match(html,/<button[^>]*type="button"[^>]*id="choose-emoji"[^>]*aria-haspopup="dialog"/);
    assert.doesNotMatch(html,/maxlength="2"/);
  }
  fields.title.value="Updated curry";
  await form.fire("submit");
  assert.equal(saved[0].rating,5);
  assert.equal(saved[0].imageEmoji,"👩🏽‍🍳");
});

test("the emoji picker saves complete Unicode sequences and announces draft changes",async()=>{
  const {emojiTrigger,emojiPreview,emojiEvents,pickerCalls,draftChanges,fields,form,saved,isDirty}=editor(recipe({rating:4}));
  for(const value of ["👩🏽‍🍳","🇳🇿","👨‍👩‍👧‍👦",""]) {
    await emojiTrigger.fire("click");
    const picker=pickerCalls.at(-1);
    assert.equal(picker.trigger,emojiTrigger);
    assert.equal(picker.value,fields.emoji.value);
    picker.onSelect(value);
    assert.equal(fields.emoji.value,value);
    assert.equal(emojiPreview.textContent,value||"🍽️");
    assert.deepEqual(emojiEvents.at(-1),{type:"input",bubbles:true});
    assert.equal(draftChanges.at(-1),true);
    assert.equal(isDirty(),true);
    await form.fire("submit");
    assert.equal(saved.at(-1).imageEmoji,value);
    assert.equal(saved.at(-1).rating,4);
    assert.equal(isDirty(),false);
  }
});

test("new recipes retain the default rating without an editor rating field",async()=>{
  const {form,saved}=editor(recipe({rating:5}),{},{creating:true});
  await form.fire("submit");
  assert.equal(saved[0].rating,3);
});

for(const phase of ["photo preparation","persistence"]) {
  test(`emoji selection cannot open or change a draft during pending ${phase} and recovers after failure`,async()=>{
    let rejectPending;
    const operation=new Promise((resolve,reject)=>{rejectPending=reject;});
    const options=phase==="photo preparation"
      ? {photos:{hasPendingURL:()=>true,addPendingURL:()=>operation}}
      : {onSave:()=>operation};
    const {fields,form,emojiTrigger,emojiPreview,emojiEvents,pickerCalls,saved,isDirty}=editor(recipe({imageEmoji:"🥘"}),{},options);
    await emojiTrigger.fire("click");
    const previousPicker=pickerCalls[0];
    fields.title.value="Curry with a new title";
    const submission=form.fire("submit");
    assert.equal(saved.length,phase==="persistence"?1:0);
    assert.equal(form.inert,phase==="persistence");
    await emojiTrigger.fire("click");
    assert.equal(pickerCalls.length,1,"saving blocks opening another picker even before the form is inert");
    previousPicker.onSelect("👩🏽‍🍳");
    assert.equal(fields.emoji.value,"🥘");
    assert.equal(emojiPreview.textContent,"🥘");
    assert.equal(emojiEvents.length,0,"an already-open picker cannot change an active save");
    if(saved.length) assert.equal(saved[0].imageEmoji,"🥘");
    rejectPending(new Error("Could not finish saving."));
    await submission;
    assert.equal(isDirty(),true);
    await emojiTrigger.fire("click");
    assert.equal(pickerCalls.length,2,"the picker becomes usable after the failed save");
    pickerCalls.at(-1).onSelect("👩🏽‍🍳");
    assert.equal(fields.emoji.value,"👩🏽‍🍳");
    assert.equal(emojiPreview.textContent,"👩🏽‍🍳");
    assert.deepEqual(emojiEvents.at(-1),{type:"input",bubbles:true});
  });
}

test("saving shows immediate progress, blocks duplicate saves and restores controls on success",async()=>{
  let resolveSave;
  const operation=new Promise(resolve=>{resolveSave=resolve;});
  let cancelled=0;
  const {fields,form,saved,isDirty,saveButton,cancelButton,status}=editor(recipe(),{}, {
    onSave:()=>operation,onCancel:()=>cancelled++
  });
  fields.title.value="Updated curry";
  const submission=form.fire("submit");
  assert.equal(saved.length,1);
  assert.match(saveButton.innerHTML,/save-spinner.*Saving changes/);
  assert.equal(saveButton.getAttribute("aria-busy"),"true");
  assert.equal(saveButton.disabled,true);
  assert.equal(cancelButton.disabled,true);
  assert.equal(form.inert,true);
  assert.equal(status.textContent,"Saving changes…");
  assert.equal(status.getAttribute("role"),"status");
  assert.equal(status.hidden,false);
  await form.fire("submit");
  await cancelButton.fire("click");
  assert.equal(saved.length,1);
  assert.equal(cancelled,0);
  resolveSave(true);
  await submission;
  assert.equal(saveButton.innerHTML,"Save Recipe");
  assert.equal(saveButton.getAttribute("aria-busy"),null);
  assert.equal(saveButton.disabled,false);
  assert.equal(cancelButton.disabled,false);
  assert.equal(form.inert,false);
  assert.equal(status.hidden,true);
  assert.equal(isDirty(),false);
});

test("failed saves keep an accessible persistent error and draft so the same changes can be retried",async()=>{
  let rejectSave;
  let attempt=0;
  const operation=new Promise((resolve,reject)=>{rejectSave=reject;});
  const {fields,form,saved,isDirty,saveButton,cancelButton,status}=editor(recipe(),{}, {
    onSave:()=>++attempt===1 ? operation : true
  });
  fields.title.value="Curry with extra garlic";
  const submission=form.fire("submit");
  rejectSave(new Error("Could not save the recipe. Connect Drive again and retry."));
  await submission;
  assert.equal(status.hidden,false);
  assert.equal(status.dataset.state,"error");
  assert.equal(status.getAttribute("role"),"alert");
  assert.equal(status.getAttribute("aria-live"),"assertive");
  assert.equal(status.textContent,"Could not save the recipe. Connect Drive again and retry.");
  assert.equal(status.scrolledIntoView,true);
  assert.equal(fields.title.value,"Curry with extra garlic");
  assert.equal(isDirty(),true);
  assert.equal(saveButton.disabled,false);
  assert.equal(cancelButton.disabled,false);
  assert.equal(form.inert,false);
  assert.equal(saveButton.innerHTML,"Save Recipe");
  await form.fire("submit");
  assert.equal(saved.length,2);
  assert.deepEqual(saved[0],saved[1]);
  assert.equal(isDirty(),false);
  assert.equal(status.hidden,true);
});

test("declining a save clears progress and retains the unsaved draft without an error",async()=>{
  const {fields,form,isDirty,status,saveButton}=editor(recipe(),{}, {onSave:()=>false});
  fields.title.value="Another curry";
  await form.fire("submit");
  assert.equal(isDirty(),true);
  assert.equal(fields.title.value,"Another curry");
  assert.equal(status.hidden,true);
  assert.equal(status.textContent,"");
  assert.equal(saveButton.disabled,false);
});

test("pending photo preparation has progress and a caught failure before persistence begins",async()=>{
  let rejectPhoto;
  const operation=new Promise((resolve,reject)=>{rejectPhoto=reject;});
  let photoAttempts=0;
  const {fields,form,saved,isDirty,saveButton,cancelButton,status}=editor(recipe(),{}, {
    photos:{hasPendingURL:()=>true,addPendingURL:()=>{photoAttempts++;return operation;}}
  });
  fields.title.value="Curry with a photo";
  const submission=form.fire("submit");
  assert.match(saveButton.innerHTML,/Saving changes/);
  assert.equal(saveButton.disabled,true);
  assert.equal(cancelButton.disabled,true);
  assert.equal(saved.length,0);
  await form.fire("submit");
  assert.equal(photoAttempts,1);
  rejectPhoto(new Error("Could not prepare the photo."));
  await submission;
  assert.equal(saved.length,0);
  assert.equal(isDirty(),true);
  assert.equal(status.textContent,"Could not prepare the photo.");
  assert.equal(status.getAttribute("role"),"alert");
  assert.equal(status.hidden,false);
  assert.equal(saveButton.disabled,false);
  assert.equal(cancelButton.disabled,false);
  assert.equal(form.inert,false);
});

test("a failed photo check restores the form without persisting or hiding photo validation",async()=>{
  const {form,saved,isDirty,status,saveButton,cancelButton}=editor(recipe(),{}, {
    photos:{hasPendingURL:()=>true,addPendingURL:async()=>false}
  });
  await form.fire("submit");
  assert.equal(saved.length,0);
  assert.equal(isDirty(),true);
  assert.equal(status.hidden,true);
  assert.equal(saveButton.disabled,false);
  assert.equal(cancelButton.disabled,false);
  assert.equal(form.inert,false);
});

test("unexpected save errors receive a useful fallback message",async()=>{
  const {form,status}=editor(recipe(),{}, {onSave:()=>Promise.reject(null)});
  await form.fire("submit");
  assert.match(status.textContent,/Could not save the recipe.*changes are still here.*Try again/);
  assert.equal(status.getAttribute("role"),"alert");
});
