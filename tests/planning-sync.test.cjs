const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const test = require("node:test");
const {runInNewContext} = require("node:vm");

const source = readFileSync(join(__dirname,"..","frontend","planningSync.js"),"utf8");
const nextTurn = () => new Promise(resolve=>setImmediate(resolve));

function setup(request) {
  const values = new Map();
  const localStorage = {
    get length() { return values.size; },key:index=>[...values.keys()][index],
    setItem:(key,value)=>values.set(key,value),getItem:key=>values.get(key),removeItem:key=>values.delete(key)
  };
  const create = runInNewContext(source+"\ncreatePlanningSync;",{structuredClone,localStorage,CookbookConnection:{request}});
  return {values,session:(sub="reader",collection="family",origin="https://api.example")=>
    create({origin,actor:{sub},token:"session"},collection,()=>{})};
}

test("pending planning changes replay in order only for the same account, host and collection",async()=>{
  const requests = [];
  const first = Promise.withResolvers();
  const {session,values} = setup(async(path,{token,method,body})=>{
    assert.equal(path,"/api/planning?collection=family&slot=planner");
    assert.equal(token,"session");
    if(!method) return {version:4,state:{name:"Original"}};
    requests.push([body.version,body.state.name]);
    if(requests.length===1) return first.promise;
    return {version:body.version+1};
  });
  const sync = session();
  assert.equal((await sync.load("planner")).name,"Original");
  const plan = {name:"First"};
  sync.save("planner",plan);
  plan.name="Second";
  sync.save("planner",plan);
  plan.name="Third";
  sync.save("planner",plan);
  assert.equal((await sync.load("planner")).name,"Third");
  assert.deepEqual(requests,[[4,"First"]]);
  sync.close();
  first.resolve({version:5});
  await nextTurn();
  assert.equal(values.size,1);
  session("another").restore();
  session("reader","st-lucia").restore();
  session("reader","family","https://staging.example").restore();
  assert.equal(requests.length,1);
  const resumed = session();
  resumed.restore();
  await nextTurn();
  assert.deepEqual(requests,[[4,"First"],[4,"First"],[5,"Third"]]);
  assert.equal(values.size,0);
  assert.equal(resumed.pending().length,0);
});

test("a failed read cannot save a blank list, and a conflict waits for an explicit choice",async()=>{
  let readable=false;
  const versions=[];
  const {session,values} = setup(async(path,{method,body})=>{
    if(!readable) throw Error("offline");
    if(!method) return {version:versions.length?3:2,state:{items:[]}};
    versions.push(body.version);
    if(body.version===2) throw Object.assign(Error("changed"),{reason:"planningConflict"});
    return {version:4};
  });
  const sync = session();
  await assert.rejects(sync.load("shopping"),/offline/);
  assert.throws(()=>sync.save("shopping",{}),/Reload/);
  readable=true;
  await sync.load("shopping");
  sync.save("shopping",{items:["one"]});
  await nextTurn();
  sync.retry();
  const [entry] = sync.pending();
  assert.equal(sync.conflict(entry),true);
  assert.deepEqual(versions,[2]);
  assert.equal(values.size,1);
  await sync.replace(entry);
  await nextTurn();
  assert.deepEqual(versions,[2,3]);
  assert.equal(values.size,0);
});

test("deleting a plan forgets its unsynced checklist without dropping filter changes",async()=>{
  const {session,values} = setup(async(path,{method})=>{
    if(!method) return {version:0,state:null};
    throw Error("offline");
  });
  const sync=session();
  await sync.load("filters");
  await sync.load("plan-id");
  sync.save("filters",{source:"favourites"});
  sync.save("plan-id",{items:[]});
  await nextTurn();
  sync.forgetChecklist("plan-id");
  assert.equal(values.size,1);
  assert.deepEqual(Array.from(sync.pending(),entry=>entry.slot),["filters"]);
});
