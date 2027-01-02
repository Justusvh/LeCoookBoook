const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const test = require("node:test");
const {runInNewContext} = require("node:vm");

const source = readFileSync(join(__dirname,"..","frontend","planningSync.js"),"utf8");
const nextTurn = () => new Promise(resolve=>setImmediate(resolve));

function setup(request,showRecovered,timers) {
  const values = new Map();
  const localStorage = {
    get length() { return values.size; },key:index=>[...values.keys()][index],
    setItem:(key,value)=>values.set(key,value),getItem:key=>values.get(key),removeItem:key=>values.delete(key)
  };
  const create = runInNewContext(source+"\ncreatePlanningSync;",{crypto,structuredClone,localStorage,CookbookConnection:{request},...timers});
  return {values,session:(sub="reader",collection="family",origin="https://api.example")=>
    create({origin,actor:{sub},token:"session"},collection,()=>{},showRecovered)};
}

test("typing backs up immediately, batches account writes and survives leaving before the timer fires",async()=>{
  const timers=new Set(), writes=[];
  const {session,values}=setup(async(path,{method,body})=>{
    if(!method) return {version:0,state:null};
    writes.push([body.version,body.state.note]);
    return {version:body.version+1};
  },null,{
    setTimeout(fn,delay) { assert.equal(delay,300); timers.add(fn); return fn; },
    clearTimeout:fn=>timers.delete(fn)
  });
  const sync=session();
  await sync.load("shopping");
  const type=note=>sync.save("shopping",{note},{typing:true});
  for(const note of ["f","fr","fre","fres","fresh"]) {
    type(note);
    assert.equal(values.size,1);
    assert.equal(JSON.parse([...values.values()][0]).state.note,note);
  }
  assert.equal(writes.length,0);
  assert.equal(timers.size,1);
  await [...timers][0]();
  assert.deepEqual(writes,[[0,"fresh"]]);
  assert.equal(values.size,0);
  type("fresh eggs");
  sync.save("shopping",{note:"fresh eggs",checked:true});
  assert.equal(timers.size,0);
  await nextTurn();
  assert.deepEqual(writes,[[0,"fresh"],[1,"fresh eggs"]]);
  type("free range");
  sync.close();
  assert.equal(timers.size,0);
  session().restore();
  await nextTurn();
  assert.deepEqual(writes,[[0,"fresh"],[1,"fresh eggs"],[2,"free range"]]);
  assert.equal(values.size,0);
});

test("an earlier request finishing while a note is being typed leaves the new edit queued",async()=>{
  const first=Promise.withResolvers(), writes=[];
  let delayed;
  const {session,values}=setup(async(path,{method,body})=>{
    if(!method) return {version:4,state:{}};
    writes.push([body.version,body.state.note]);
    return writes.length===1 ? first.promise : {version:6};
  },null,{
    setTimeout(fn) { delayed=fn; return fn; },
    clearTimeout(){ delayed=null; }
  });
  const sync=session();
  await sync.load("planner");
  sync.save("planner",{note:"old"});
  sync.save("planner",{note:"new"},{typing:true});
  first.resolve({version:5});
  await nextTurn();
  assert.deepEqual(writes,[[4,"old"]]);
  assert.equal(JSON.parse([...values.values()][0]).version,5);
  await delayed();
  assert.deepEqual(writes,[[4,"old"],[5,"new"]]);
  assert.equal(values.size,0);
});

test("creating a named checklist uses version zero and preserves a conflicting backup until explicit resolution",async()=>{
  const writes=[];
  const {session,values}=setup(async(path,{method,body})=>{
    if(!method) return {version:3,state:{items:["account"]}};
    writes.push(body.version);
    if(body.version===0) throw Object.assign(Error("changed"),{reason:"planningConflict"});
    return {version:4};
  });
  const sync=session(), draft={items:["draft"]};
  sync.save("plan-id",draft,{create:true});
  await nextTurn();
  assert.equal(sync.conflict(sync.pending()[0]),true);
  assert.throws(()=>sync.save("plan-id",{items:["other"]},{create:true}),/pending checklist/);
  assert.deepEqual(await sync.load("plan-id"),draft);
  assert.equal(values.size,1);
  assert.deepEqual(writes,[0]);
  await sync.replace(sync.pending()[0]);
  await nextTurn();
  assert.deepEqual(writes,[0,3]);
  assert.equal(values.size,0);
});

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

test("offline drafts from two tabs survive closing both and are resolved one at a time",async()=>{
  let online=false, account={version:4,state:{name:"Original"}};
  const writes=[], shown=[];
  const {session,values}=setup(async(path,{method,body})=>{
    assert.equal(path,"/api/planning?collection=family&slot=planner");
    if(!method) return account;
    if(!online) throw Error("offline");
    writes.push(body.state.name);
    assert.equal(body.version,account.version);
    account={version:account.version+1,state:body.state};
    return {version:account.version};
  },slot=>shown.push(slot));
  const a=session(), b=session();
  await Promise.all([a.load("planner"),b.load("planner")]);
  a.save("planner",{name:"Tab A"});
  b.save("planner",{name:"Tab B"});
  await nextTurn();
  a.close();
  b.close();
  assert.equal(values.size,2);
  online=true;
  const resumed=session();
  resumed.restore();
  resumed.retry();
  await nextTurn();
  assert.deepEqual(writes,[]);
  const [first]=resumed.pending();
  assert.equal(resumed.conflict(first),true);
  const keep=(await resumed.load("planner")).name;
  await resumed.replace(first);
  await nextTurn();
  assert.deepEqual(writes,[keep]);
  assert.equal(values.size,1);
  assert.deepEqual(shown,["planner"]);
  resumed.close();
  const reloaded=session();
  reloaded.restore();
  const [second]=reloaded.pending();
  assert.equal(reloaded.conflict(second),true);
  const discard=(await reloaded.load("planner")).name;
  assert.deepEqual([keep,discard].sort(),["Tab A","Tab B"]);
  reloaded.discard(second);
  assert.equal(values.size,0);
  assert.equal((await reloaded.load("planner")).name,keep);
});

test("discarding one shopping list backup preserves the other and its edits until confirmation",async()=>{
  const writes=[];
  let online=false;
  const {session,values}=setup(async(path,{method,body})=>{
    if(!method) return {version:2,state:{items:[]}};
    if(!online) throw Error("offline");
    writes.push(body.state.items);
    return {version:3};
  });
  const a=session(), b=session();
  await Promise.all([a.load("shopping"),b.load("shopping")]);
  a.save("shopping",{items:["milk"]});
  b.save("shopping",{items:["bread"]});
  await nextTurn();
  a.close();
  b.close();
  online=true;
  const sync=session();
  sync.restore();
  const [first]=sync.pending();
  const discarded=first.state.items[0];
  sync.discard(first);
  const remaining=await sync.load("shopping");
  assert.deepEqual([discarded,remaining.items[0]].sort(),["bread","milk"]);
  remaining.items.push("eggs");
  sync.save("shopping",remaining);
  assert.equal(values.size,1);
  assert.deepEqual(writes,[]);
  await sync.replace(sync.pending()[0]);
  await nextTurn();
  assert.deepEqual(writes,[remaining.items]);
  assert.equal(values.size,0);
});

test("two tabs continuing the same existing checklist backup fork independently",async()=>{
  const {session,values}=setup(async()=>{ throw Error("offline"); });
  const key='lecoookboook.planning.pending.v1.["https://api.example","reader","family"].plan-id';
  values.set(key,JSON.stringify({version:2,state:{items:["milk"]},submitted:null}));
  const a=session(), b=session();
  a.restore();
  b.restore();
  await nextTurn();
  assert.deepEqual(Array.from((await a.load("plan-id")).items),["milk"]);
  a.save("plan-id",{items:["milk","eggs"]});
  b.save("plan-id",{items:["milk","bread"]});
  await nextTurn();
  a.close();
  b.close();
  assert.equal(values.has(key),false);
  assert.deepEqual([...values.values()].map(raw=>JSON.parse(raw).state.items[1]).sort(),["bread","eggs"]);
  const resumed=session();
  resumed.restore();
  assert.equal(resumed.conflict(resumed.pending()[0]),true);
  resumed.forgetChecklist("plan-id");
  assert.equal(values.size,0);
  assert.equal(resumed.pending().length,0);
});

test("a late save confirmation cannot remove an earlier client's newer backup",async()=>{
  const ack=Promise.withResolvers();
  const {session,values}=setup(()=>ack.promise);
  const key='lecoookboook.planning.pending.v1.["https://api.example","reader","family"].shopping';
  values.set(key,JSON.stringify({version:1,state:{items:["milk"]}}));
  session().restore();
  const newer=JSON.stringify({version:1,state:{items:["bread"]}});
  values.set(key,newer);
  ack.resolve({version:2});
  await nextTurn();
  assert.equal(values.get(key),newer);
});
