const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source=readFileSync(join(__dirname,"..","frontend","inventory.js"),"utf8");
const historyKey="lecoookboook.cooking-history.v1";
const legacyKey="lecoookboook.pantry.v1";

function inventory(initial={},options={}) {
  const data=new Map(Object.entries(initial));
  const localStorage={
    getItem:key=>data.get(key)??null,
    setItem:(key,value)=>{
      if(options.writeError) throw options.writeError;
      data.set(key,value);
    }
  };
  const api=runInNewContext(source+"\nInventory;",{localStorage});
  return {api,data};
}

test("finishing cooking preserves legacy history without changing saved legacy data",()=>{
  const legacy=JSON.stringify({cooked_history:["soup"],items:[{name:"Rice",quantity:50}]});
  const {api,data}=inventory({[legacyKey]:legacy});
  assert.equal(api.cookCount("soup"),1);
  api.completeCooking("pasta");
  assert.equal(api.cookCount("pasta"),1);
  assert.equal(data.get(legacyKey),legacy);
  assert.deepEqual(JSON.parse(data.get(historyKey)),{soup:1,pasta:1});
});

test("St Lucia keeps preferences and cooking history separate from the family cookbook",()=>{
  const settingsKey="lecoookboook.settings.v1";
  const {api,data}=inventory({
    [legacyKey]:JSON.stringify({cooked_history:["family-soup"]}),
    [settingsKey]:JSON.stringify({theme:"dark"})
  });
  api.setGuestCollection("st-lucia");
  assert.equal(api.cookCount("family-soup"),0);
  assert.equal(api.getSettings().theme,"system");
  api.completeCooking("guest-soup");
  api.saveSettings({theme:"light"});
  assert.equal(api.cookCount("guest-soup"),1);
  assert.equal(api.getSettings().theme,"light");
  assert.equal(data.has(historyKey),false);
  assert.equal(JSON.parse(data.get(settingsKey)).theme,"dark");
});

test("St Lucia queues account favourites in separate browser storage",()=>{
  const {api}=inventory();
  const session={origin:"https://cookbook.example",actor:{sub:"account"}};
  api.savePendingFavouriteChanges(session,{normal:true});
  api.setGuestCollection("st-lucia");
  assert.deepEqual(Object.keys(api.pendingFavouriteChanges(session)),[]);
  api.savePendingFavouriteChanges(session,{guest:false});
  assert.equal(api.pendingFavouriteChanges(session).guest,false);
  api.setGuestCollection(null);
  assert.equal(api.pendingFavouriteChanges(session).normal,true);
});

test("recording another cook increments just that recipe across reloads",()=>{
  const {api,data}=inventory({[historyKey]:JSON.stringify(["pasta","soup"])});
  assert.equal(api.completeCooking("pasta"),2);
  assert.equal(api.completeCooking("pasta"),3);
  const reopened=inventory(Object.fromEntries(data)).api;
  assert.equal(reopened.cookCount("pasta"),3);
  assert.equal(reopened.cookCount("soup"),1);
  assert.equal(reopened.cookCount("beans"),0);
});

test("deleting a cooked recipe keeps other history and does not restore legacy entries",()=>{
  const {api}=inventory({[legacyKey]:JSON.stringify({cooked_history:["soup","pasta"]})});
  api.removeCookedRecipe("pasta");
  assert.equal(api.cookCount("soup"),1);
  api.removeCookedRecipe("soup");
  assert.equal(api.cookCount("soup"),0);
  assert.equal(api.cookCount("pasta"),0);
});

test("history ignores invalid values and handles malformed saved data",()=>{
  assert.deepEqual(inventory({[historyKey]:"not json"}).api.cookCount("soup"),0);
  assert.deepEqual(inventory({[historyKey]:JSON.stringify(["soup",null,7,"soup"])}).api.cookCount("soup"),1);
  assert.deepEqual(inventory({[legacyKey]:JSON.stringify({cooked_history:{soup:true}})}).api.cookCount("soup"),0);
});

test("failed history writes propagate without changing saved history",()=>{
  const writeError=new Error("Storage full");
  writeError.name="QuotaExceededError";
  const {api}=inventory({[historyKey]:JSON.stringify(["soup"])},{writeError});
  assert.throws(()=>api.completeCooking("pasta"),writeError);
  assert.throws(()=>api.removeCookedRecipe("soup"),writeError);
  assert.equal(api.cookCount("soup"),1);
});
