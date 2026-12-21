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
  return {api,data,history:()=>Array.from(api.getCookedHistory())};
}

test("finishing cooking preserves legacy history without changing saved legacy data",()=>{
  const legacy=JSON.stringify({cooked_history:["soup"],items:[{name:"Rice",quantity:50}]});
  const {api,data,history}=inventory({[legacyKey]:legacy});
  assert.deepEqual(history(),["soup"]);
  api.completeCooking("pasta");
  assert.deepEqual(history(),["soup","pasta"]);
  assert.equal(data.get(legacyKey),legacy);
  assert.deepEqual(JSON.parse(data.get(historyKey)),["soup","pasta"]);
});

test("finishing the same recipe twice keeps one history entry",()=>{
  const {api,history}=inventory();
  api.completeCooking("pasta");
  api.completeCooking("pasta");
  assert.deepEqual(history(),["pasta"]);
});

test("deleting a cooked recipe keeps other history and does not restore legacy entries",()=>{
  const {api,history}=inventory({[legacyKey]:JSON.stringify({cooked_history:["soup","pasta"]})});
  api.removeCookedRecipe("pasta");
  assert.deepEqual(history(),["soup"]);
  api.removeCookedRecipe("soup");
  assert.deepEqual(history(),[]);
});

test("history ignores invalid values and handles malformed saved data",()=>{
  assert.deepEqual(inventory({[historyKey]:"not json"}).history(),[]);
  assert.deepEqual(inventory({[historyKey]:JSON.stringify(["soup",null,7,"soup"])}).history(),["soup"]);
  assert.deepEqual(inventory({[legacyKey]:JSON.stringify({cooked_history:{soup:true}})}).history(),[]);
});

test("failed history writes propagate without changing saved history",()=>{
  const writeError=new Error("Storage full");
  writeError.name="QuotaExceededError";
  const {api,history}=inventory({[historyKey]:JSON.stringify(["soup"])},{writeError});
  assert.throws(()=>api.completeCooking("pasta"),writeError);
  assert.throws(()=>api.removeCookedRecipe("soup"),writeError);
  assert.deepEqual(history(),["soup"]);
});
