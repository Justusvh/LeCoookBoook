const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const test = require("node:test");
const {runInNewContext} = require("node:vm");

const source = ["forms.js","planCalendar.js"].map(file =>
  readFileSync(join(__dirname,"..","frontend",file),"utf8")).join("\n");
const scope = "https://www.googleapis.com/auth/calendar.app.created";
const id = "shared@group.calendar.google.com";

async function calendar({subject="signed-in",grant=scope,failOnce=false} = {}) {
  const events = [], writes = [], links = [], auth = [];
  let calendarId = null;
  const CookbookConnection = {async request(path,{token,body}) {
    assert.equal(token,"cookbook-session");
    assert.equal(path,"/api/plan-calendar");
    if(!body) return {googleClientId:"client",subject:"signed-in",calendarId};
    links.push({...body});
    calendarId = body.calendarId;
    return {calendarId};
  }};
  const oauth2 = {initTokenClient(options) {
    auth.push(options);
    return {requestAccessToken() { options.callback({access_token:"google-token",scope:grant}); }};
  }};
  async function fetch(url,{headers,method,body}) {
    assert.equal(headers.Authorization,"Bearer google-token");
    const {hostname,pathname,searchParams} = new URL(url);
    if(hostname==="openidconnect.googleapis.com") return Response.json({sub:subject});
    assert.equal(hostname,"www.googleapis.com");
    if(method==="GET") {
      assert.equal(searchParams.get("privateExtendedProperty"),"cookbookPlan=family.week");
      return Response.json({items:events});
    }
    const value = JSON.parse(body);
    if(failOnce && pathname.endsWith("/events") && events.length===1) {
      failOnce = false;
      return new Response(null,{status:503});
    }
    writes.push({method,pathname,value});
    if(pathname.endsWith("/calendars")) return Response.json({id});
    if(method==="POST") events.push({...value,id:String(events.length)});
    if(method==="PATCH") Object.assign(events[Number(pathname.split("/").pop())],value);
    return Response.json({});
  }
  const submit = {},status = {},cancel = {focus(){}};
  const dialog = {
    isConnected:true,setAttribute(){},showModal(){ this.open = true; },
    querySelector(selector){ return selector==="button" ? cancel : selector==="[role=status]" ? status : submit; }
  };
  const planner = runInNewContext(source+"\nPlanCalendar;",{
    Intl,URL,AbortSignal,fetch,CookbookConnection,window:{google:{accounts:{oauth2}}},
    location:{href:"https://example.org/cookbook/?private=1#/planning"},document:{createElement:()=>dialog}
  });
  const meals = [
    {start:"2027-01-11",end:"2027-01-12",recipe:{id:"rice & beans",title:"Rice"}},
    {start:"2027-01-14",end:"2027-01-15",recipe:{id:"soup",title:"Soup"}}
  ];
  const open = () => planner.open({append(){}},{token:"cookbook-session",collection:"family",planId:"week",
    meals,recipeURL:id=>"#/recipe/"+encodeURIComponent(id),accountEmail:"signed-in@example.org"});
  await open();
  return {events,writes,links,auth,meals,status,open,submit:()=>submit.onclick()};
}

test("calendar export creates coooking once, links each day and updates the same plan by date",async () => {
  const ui = await calendar({failOnce:true});
  assert.equal(ui.auth.length,0);
  await ui.submit();
  assert.equal(ui.auth[0].scope,"openid "+scope);
  assert.equal(ui.auth[0].include_granted_scopes,false);
  assert.equal(ui.auth[0].login_hint,"signed-in");
  assert.match(ui.status.textContent,/1 of 2 added/);
  assert.equal(ui.writes[0].value.summary,"coooking");
  assert.equal(ui.events[0].summary,"Rice");
  assert.deepEqual(ui.events[0].start,{date:"2027-01-11"});
  assert.deepEqual(ui.events[0].end,{date:"2027-01-12"});
  assert.equal(ui.events[0].source.url,"https://example.org/cookbook/#/recipe/rice%20%26%20beans");
  assert.ok(ui.events[0].description.includes(ui.events[0].source.url));
  await ui.submit();
  assert.equal(ui.events[1].start.date,"2027-01-14");
  assert.equal(ui.events[1].summary,"Soup");
  ui.meals[0].recipe = {title:"Salad",id:"salad"};
  await ui.open();
  await ui.submit();
  assert.deepEqual(ui.links,[{calendarId:id,previousId:null}]);
  assert.deepEqual(ui.writes.map(write=>write.method),["POST","POST","POST","PATCH"]);
  assert.equal(ui.events[0].summary,"Salad");
  assert.equal(ui.events.length,2);
});

test("declining calendar access or choosing a different Google account prevents writes",async () => {
  for(const options of [{grant:"openid"},{subject:"other"}]) {
    const ui = await calendar(options);
    await ui.submit();
    assert.match(ui.status.textContent,/not granted|Choose the Google account/);
    assert.deepEqual(ui.writes,[]);
    assert.deepEqual(ui.links,[]);
  }
});
