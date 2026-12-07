const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source=readFileSync(join(__dirname,"..","cookMode.js"),"utf8");

function cooking(durations=[5,2,0]) {
  const elements=new Map(),rendered=new Set(),intervals=new Map();
  let intervalId=0,exits=0;
  function node(tagName="div",attributes={},text="") {
    const listeners=new Map(),classes=new Set();
    return {
      tagName:tagName.toUpperCase(),dataset:{},textContent:text,
      setAttribute:(name,value)=>{attributes[name]=String(value);},
      getAttribute:name=>attributes[name]??null,
      classList:{toggle(name,force){if(force) classes.add(name);else classes.delete(name);}},
      focus(){this.focused=true;},
      addEventListener(type,listener){
        if(!listeners.has(type)) listeners.set(type,[]);
        listeners.get(type).push(listener);
      },
      click(){for(const listener of listeners.get("click")||[]) listener({target:this});},
      remove(){for(const id of rendered) elements.delete(id);rendered.clear();}
    };
  }
  const app=node();
  app.insertAdjacentHTML=(position,html)=>{
    for(const match of html.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*\bid="([^"]+)"[^>]*)>/gi)) {
      const attributes=Object.fromEntries(Array.from(match[2].matchAll(/([\w-]+)="([^"]*)"/g),item=>[item[1],item[2]]));
      const text=html.slice(match.index+match[0].length).split("<")[0];
      elements.set(match[3],node(match[1],attributes,text));
      rendered.add(match[3]);
    }
  };
  elements.set("app",app);
  const document={
    documentElement:{},
    getElementById:id=>elements.get(id)??null,
    querySelector:()=>null
  };
  const api=runInNewContext(source+"\nCookMode;",{
    document,navigator:{userActivation:{isActive:false}},
    Forms:{escapeHtml:value=>String(value),ingredientName:()=>""},
    RecipeUnits:{recipeSystem:()=>"metric",servingScale:()=>1},
    setInterval(callback,delay){assert.equal(delay,1000);intervals.set(++intervalId,callback);return intervalId;},
    clearInterval:id=>intervals.delete(id)
  });
  const recipe={id:"pasta",ingredients:[],steps:durations.map(duration=>({stage:"cook",action:"Cook the pasta",duration}))};
  api.open(recipe,()=>{exits++;});
  function element(id){const value=elements.get(id);assert.ok(value,`Expected #${id} to be rendered`);return value;}
  return {
    api,recipe,intervals,element,
    click:id=>element(id).click(),
    text:()=>element("timer-text").textContent,
    tick(seconds=1){for(let second=0;second<seconds;second++) for(const callback of [...intervals.values()]) callback();},
    get exits(){return exits;}
  };
}

test("clicking the timer starts, pauses and resumes the same countdown",()=>{
  const session=cooking();
  session.click("cook-next");
  assert.equal(session.element("timer-toggle").tagName,"BUTTON");
  assert.equal(session.text(),"05:00");
  assert.equal(session.element("timer-toggle").getAttribute("aria-pressed"),"false");
  assert.equal(session.element("timer-toggle").getAttribute("aria-label"),"Start timer");
  session.click("timer-toggle");
  assert.equal(session.intervals.size,1);
  assert.equal(session.element("timer-toggle").getAttribute("aria-pressed"),"true");
  assert.equal(session.element("timer-toggle").getAttribute("aria-label"),"Pause timer");
  session.tick(3);
  assert.equal(session.text(),"04:57");
  session.click("timer-toggle");
  assert.equal(session.intervals.size,0);
  assert.equal(session.element("timer-toggle").getAttribute("aria-pressed"),"false");
  session.tick(10);
  assert.equal(session.text(),"04:57");
  session.click("timer-toggle");
  session.tick();
  assert.equal(session.text(),"04:56");
  assert.equal(session.intervals.size,1);
});

test("minute adjustments preserve seconds and the running or paused state",()=>{
  const session=cooking();
  session.click("cook-next");
  session.click("timer-minus");
  assert.equal(session.text(),"04:00");
  assert.equal(session.intervals.size,0);
  session.click("timer-plus");
  assert.equal(session.text(),"05:00");
  assert.equal(session.intervals.size,0);
  session.click("timer-toggle");
  session.tick(7);
  session.click("timer-plus");
  assert.equal(session.text(),"05:53");
  assert.equal(session.intervals.size,1);
  session.click("timer-minus");
  assert.equal(session.text(),"04:53");
  session.tick();
  assert.equal(session.text(),"04:52");
  session.click("timer-toggle");
  session.click("timer-plus");
  session.tick(3);
  assert.equal(session.text(),"05:52");
  assert.equal(session.intervals.size,0);
  assert.equal(session.recipe.steps[0].duration,5);
});

test("subtracting to zero stops the timer and adding time keeps it paused",()=>{
  const session=cooking([1]);
  session.click("cook-next");
  session.click("timer-toggle");
  session.tick(3);
  session.click("timer-minus");
  assert.equal(session.text(),"00:00");
  assert.equal(session.intervals.size,0);
  assert.equal(session.element("timer-toggle").getAttribute("aria-pressed"),"false");
  session.click("timer-minus");
  assert.equal(session.text(),"00:00");
  session.click("timer-plus");
  assert.equal(session.text(),"01:00");
  assert.equal(session.intervals.size,0);
  session.click("timer-toggle");
  session.tick();
  assert.equal(session.text(),"00:59");
});

test("a completed countdown stops and clicking restarts with the recipe duration immediately",()=>{
  const session=cooking([1/60]);
  session.click("cook-next");
  assert.equal(session.text(),"00:01");
  session.click("timer-toggle");
  session.tick();
  assert.equal(session.text(),"00:00");
  assert.equal(session.intervals.size,0);
  assert.equal(session.element("timer-toggle").getAttribute("aria-label"),"Start timer");
  assert.equal(session.element("timer-toggle").getAttribute("aria-pressed"),"false");
  session.click("timer-toggle");
  assert.equal(session.text(),"00:01");
  assert.equal(session.intervals.size,1);
});

test("changing steps clears the timer and restores each step's recipe duration",()=>{
  const session=cooking();
  assert.equal(session.element("cook-step-heading").focused,true);
  session.click("cook-next");
  session.click("timer-plus");
  session.click("timer-toggle");
  session.tick();
  session.click("cook-next");
  assert.equal(session.intervals.size,0);
  assert.equal(session.text(),"02:00");
  session.click("cook-back");
  assert.equal(session.text(),"05:00");
  assert.equal(session.element("timer-toggle").getAttribute("aria-pressed"),"false");
  session.click("cook-next");
  session.click("timer-toggle");
  session.click("cook-next");
  assert.equal(session.intervals.size,0);
  assert.throws(()=>session.element("timer-toggle"),/Expected #timer-toggle/);
  session.tick(10);
});

test("exiting cooking clears the active countdown",()=>{
  const session=cooking();
  session.click("cook-next");
  session.click("timer-toggle");
  session.click("cook-close");
  assert.equal(session.intervals.size,0);
  assert.equal(session.exits,1);
  assert.throws(()=>session.element("cooking-overlay"),/Expected #cooking-overlay/);
  session.tick(10);
});
