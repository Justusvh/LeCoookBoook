const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {join}=require("node:path");
const {test}=require("node:test");
const {runInNewContext}=require("node:vm");

const source=readFileSync(join(__dirname,"..","frontend","app.js"),"utf8");
const dependencies=["cookbookSettings.js","forms.js"]
  .map(file=>readFileSync(join(__dirname,"..","frontend",file),"utf8")).join("\n");
const exposed=source.replace("return {init,toast};",`route=()=>{};
return {
  renderRecipeRating,bindRecipeRating,setRatingControls,bindDevRefresh,applyCookingTextColors,bindPermanentIngredients,bindGlobal,updateConnectionControls,
  privacyPolicyUrl,renderSettingsActions,renderAdminSettings,bindContributorSettings,bindVisitorSettings,bindNeonUsageSettings,helpTopicContent,refreshViewAfterConnection,
  applyTheme,
  configure(options) {
    if(Object.hasOwn(options,"recipes")) recipes=options.recipes;
    if(Object.hasOwn(options,"connected")) catalogConnected=options.connected;
    if(Object.hasOwn(options,"managedAuthorization")) managedAuthorization=options.managedAuthorization;
    if(Object.hasOwn(options,"renderedHash")) renderedHash=options.renderedHash;
    if(Object.hasOwn(options,"connecting")) connectingCookbook=options.connecting;
    if(Object.hasOwn(options,"leavingForGoogle")) leavingForGoogle=options.leavingForGoogle;
    if(Object.hasOwn(options,"sendingPreferences")) sendingAccountPreferences=options.sendingPreferences;
    if(Object.hasOwn(options,"refreshing")) refreshingApp=options.refreshing;
    if(Object.hasOwn(options,"pending")) { pendingRatings.clear(); options.pending.forEach(([id,rating])=>pendingRatings.set(id,rating)); }
  },
  records:()=>recipes,
  state:()=>({refreshing:refreshingApp,pending:[...pendingRatings.keys()]}),
  connecting:()=>connectingCookbook
};`);
assert.notEqual(exposed,source);
const plain=value=>JSON.parse(JSON.stringify(value));
const recipe=(id="soup",rating=3)=>({id,rating,ratingCount:1,myRating:rating,title:"Soup",author:"another-cook@example.com",ingredients:[],steps:[]});

function deferred() {
  let resolve,reject;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
  return {promise,resolve,reject};
}
async function settle() {for(let turn=0;turn<8;turn++) await Promise.resolve();}

function controls(options={}) {
  const elements=new Map(),messages=[],writes=[],refreshes=[],navigations=[];
  const styles=new Map();
  const document={
    getElementById:id=>elements.get(id)??null,activeElement:null,
    querySelector:()=>null,querySelectorAll:()=>[],
    baseURI:"https://cook.example/LeCoookBoook/",
    addEventListener(){},
    documentElement:{dataset:{},style:{setProperty:(name,value)=>styles.set(name,value),removeProperty:name=>styles.delete(name)}}
  };
  function node(id="") {
    const listeners=new Map(),attributes=new Map();
    let disabled=false;
    const element={
      id,dataset:{},textContent:"",hidden:false,inert:false,isConnected:true,tabIndex:0,
      get disabled(){return disabled;},
      set disabled(value){disabled=Boolean(value);if(disabled&&document.activeElement===element) document.activeElement=document.body;},
      setAttribute:(name,value)=>attributes.set(name,String(value)),
      getAttribute:name=>attributes.get(name)??null,
      removeAttribute:name=>attributes.delete(name),
      addEventListener(type,listener){if(!listeners.has(type)) listeners.set(type,[]);listeners.get(type).push(listener);},
      async fire(type,details={}) {
        const event={target:element,currentTarget:element,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;},...details};
        for(const listener of listeners.get(type)||[]) await listener(event);
        return event;
      },
      focus(){if(!disabled&&element.isConnected) document.activeElement=element;},
      remove(){element.isConnected=false;}
    };
    if(id) elements.set(id,element);
    return element;
  }
  document.body=node("body");
  document.activeElement=document.body;
  document.createElement=()=>node();
  const app=node("app"),toast=node("toast-region");
  toast.appendChild=element=>messages.push(element.textContent);
  const devButton=node("dev-refresh"),devStatus=node("dev-refresh-status");
  devButton.textContent="Dev: Refresh app";
  devStatus.hidden=true;
  const location={hash:options.hash??"#/recipe/soup",replace:url=>navigations.push(url)};
  const initial=options.recipes??[recipe()];
  const browserEvents=new Map();
  const api=runInNewContext(dependencies+"\n"+exposed+"\nApp;",{
    document,location,URL,Error,AppInstall:options.appInstall,confirm:options.confirm,setTimeout:()=>0,window:{
      LECOOOKBOOOK_CONFIG:options.config??(options.neon?{neonBackendUrl:"https://cookbook-api.neon.example"}:{}),
      addEventListener(name,listener){browserEvents.set(name,listener);},
      removeEventListener(name){browserEvents.delete(name);}
    },
    CookbookConnection:{contributorRequest:options.contributorRequest,loadVisitorStats:options.loadVisitorStats,request:options.request},
    RecipeService:{
      canManageCookbook:()=>options.admin??false,
      canCreateRecipe:()=>options.connected??false,
      canRateRecipe:()=>!options.neon||options.connected===true,
      getGhostRecipe:()=>undefined,
      canModifyRecipe:()=>false,
      getCache:()=>options.recipeCache??initial,
      async rate(id,rating) {writes.push({id,rating});return options.rate?await options.rate(id,rating):{...initial.find(item=>item.id===id),rating,ratingCount:1,myRating:rating};}
    },
    DevRefresh:{async refresh(settings){refreshes.push(settings);return options.refresh?await options.refresh(settings):"https://cook.example/?_dev_reload=new#/settings";}}
  });
  api.configure({
    recipes:initial,
    connected:options.connected??false,
    managedAuthorization:options.admin&&options.neon?{actor:{role:"admin"},token:"session",expiresAt:Date.now()+60_000}:null
  });
  let group,buttons=[];
  function mountRating(record) {
    group?.remove();
    buttons.forEach(button=>button.remove());
    group=node("recipe-rating");
    group.dataset.recipeId=record.id;
    buttons=[1,2,3,4,5].map(rating=>{const button=node();button.dataset.rating=String(rating);return button;});
    group.querySelectorAll=()=>buttons;
    node("recipe-rating-summary");
    node("recipe-rating-status");
    node("edit-detail");
    api.setRatingControls(record);
    api.bindRecipeRating(record.id);
    return buttons;
  }
  mountRating(initial[0]);
  api.bindDevRefresh();
  return {
    api,document,location,messages,writes,refreshes,navigations,app,devButton,devStatus,mountRating,styles,node,browserEvents,
    get group(){return group;},get buttons(){return buttons;},
    element:id=>elements.get(id),
    filled:()=>buttons.filter(button=>button.dataset.filled==="true").length,
    checked:()=>buttons.filter(button=>button.getAttribute("aria-checked")==="true").map(button=>Number(button.dataset.rating))
  };
}

test("Settings uses the bundled privacy policy unless given a public HTTPS link",()=>{
  const policy=privacyPolicyUrl=>controls({config:{privacyPolicyUrl}}).api.privacyPolicyUrl();
  for(const url of ["","not a URL","javascript:alert(1)","https://user@example.com/"]) {
    assert.equal(policy(url),"privacy.html");
  }
  assert.equal(policy("https://example.com/policy"),"https://example.com/policy");
});

test("Settings offers Download beside Share cookbook while installation is available",()=>{
  let available=true;
  const appInstall={available:()=>available};
  const {api}=controls({neon:true,appInstall});
  assert.match(api.renderSettingsActions(),/Share cookbook<\/button>\s*<button [^>]*data-install-entry[^>]*>.*Download<\/button>/);
  assert.match(controls({appInstall}).api.renderSettingsActions(),/data-install-entry/);
  available=false;
  assert.match(api.renderSettingsActions(),/Share cookbook/);
  assert.doesNotMatch(api.renderSettingsActions(),/data-install-entry/);
});

test("returning from Google through the browser back-forward cache re-enables both sign-in buttons",()=>{
  const {api,node,browserEvents}=controls();
  const navButton=node("cookbook-auth"),settingsButton=node("settings-cookbook-auth");
  navButton.disabled=true;
  settingsButton.disabled=true;
  api.configure({connecting:true,leavingForGoogle:true});
  api.bindGlobal();
  browserEvents.get("pageshow")({persisted:true});
  assert.equal(api.connecting(),false);
  assert.equal(navButton.disabled,false);
  assert.equal(settingsButton.disabled,false);
});

test("cooking color settings apply separate overrides and reset to theme defaults",()=>{
  const {api,styles}=controls();
  api.applyCookingTextColors({instructions:"#181818",ingredients:"#227766",temperature:"#C23911",time:"#1840AC"});
  assert.deepEqual(Object.fromEntries(styles),{
    "--cook-instruction-color":"#181818","--cook-ingredient-color":"#227766",
    "--temperature-color":"#C23911","--time-color":"#1840AC"
  });
  api.applyCookingTextColors({temperature:"#B34D17",time:"not a color"});
  assert.deepEqual(Object.fromEntries(styles),{"--temperature-color":"#B34D17"});
  api.applyCookingTextColors();
  assert.equal(styles.size,0);
});

test("the built-in background resolves from the page location on GitHub Pages",()=>{
  const {api,styles}=controls();
  api.applyTheme({theme:"light",backgroundFile:"easter.png"});
  assert.equal(styles.get("--app-bg-image"), 'url("https://cook.example/LeCoookBoook/assets/backgrounds/easter.webp")');
});

test("removing a permanent ingredient clears matching pending input while keeping other names",async()=>{
  const {api,node}=controls();
  const list=node("permanent-ingredients"),empty=node("permanent-ingredients-empty");
  const form=node("permanent-ingredient-form"),input=node("permanent-ingredient-name");
  list.children=[];
  input.value="sALt";
  input.setCustomValidity=message=>{input.validationMessage=message;};
  input.reportValidity=()=>!input.validationMessage;
  let updates=0;
  api.bindPermanentIngredients(["Salt","Pepper"],()=>{updates++;});
  await form.fire("submit");
  assert.match(input.validationMessage,/already on the list/);
  assert.equal(updates,0);

  const firstRemove={dataset:{removePermanentIngredient:"0"}};
  const clickRemove=()=>list.fire("click",{target:{closest:()=>firstRemove}});
  await clickRemove();
  assert.equal(input.value,"");
  assert.equal(input.validationMessage,"");
  assert.match(list.innerHTML,/<span>Pepper<\/span>/);
  assert.match(list.innerHTML,/aria-label="Remove Pepper"><svg class="delete-icon"/);
  assert.doesNotMatch(list.innerHTML,/<span>Salt<\/span>/);
  assert.equal(updates,1);

  input.value="Za'atar";
  await clickRemove();
  assert.equal(empty.hidden,false);
  assert.equal(input.value,"Za'atar");
  assert.equal(list.innerHTML,"");
  assert.equal(updates,2);
  await form.fire("submit");
  assert.equal(empty.hidden,true);
  assert.match(list.innerHTML,/<span>Za&#039;atar<\/span>/);
  assert.equal(updates,3);
});

test("recipe rating displays and selects the viewer's own vote",async()=>{
  const ui=controls();
  const html=ui.api.renderRecipeRating({...recipe("soup",4),rating:4.5,ratingCount:3});
  assert.match(html,/role="radiogroup" aria-label="Your rating"/);
  assert.match(html,/id="recipe-rating-summary" title="Your rating">★ 4<\/span>/);
  assert.equal((html.match(/role="radio"/g)||[]).length,5);
  assert.equal((html.match(/data-filled="true"/g)||[]).length,4);
  assert.equal((html.match(/aria-checked="true"/g)||[]).length,1);
  assert.match(html,/data-rating="4"[^>]*aria-checked="true"[^>]*tabindex="0"/);
  assert.doesNotMatch(html,/disabled|<select/);
  const unrated=ui.api.renderRecipeRating({id:"unrated"});
  assert.match(unrated,/Not rated/);
  assert.doesNotMatch(unrated,/data-filled="true"|aria-checked="true"/);
  assert.match(unrated,/data-rating="1"[^>]*tabindex="0"/);
  await ui.buttons[4].fire("click");
  assert.deepEqual(ui.writes,[{id:"soup",rating:5}]);
  assert.equal(ui.filled(),5);
  assert.deepEqual(ui.checked(),[5]);
  assert.equal(ui.api.records()[0].author,"another-cook@example.com");
});

test("the first vote can equal the displayed average and replaces it in the summary",async()=>{
  const {myRating,...otherVotes}={...recipe(),ratingCount:2};
  const ui=controls({recipes:[otherVotes],rate:()=>({...otherVotes,ratingCount:3,myRating:3})});
  assert.deepEqual(ui.checked(),[]);
  assert.equal(ui.element("recipe-rating-summary").textContent,"★ 3 (2)");
  assert.equal(ui.element("recipe-rating-summary").title,"Average rating");
  await ui.buttons[2].fire("click");
  assert.deepEqual(ui.writes,[{id:"soup",rating:3}]);
  assert.deepEqual(ui.checked(),[3]);
  assert.equal(ui.element("recipe-rating-summary").textContent,"★ 3");
  assert.equal(ui.element("recipe-rating-summary").title,"Your rating");
  assert.equal(ui.api.records()[0].ratingCount,3);
});

test("stars remain interactive while rating saves and only the latest queued choice is written",async()=>{
  const first=deferred(),latest=deferred(),original=recipe();
  const ui=controls({recipes:[original],rate:(_id,rating)=>(rating===5?first:latest).promise});
  const firstStar=ui.buttons[4];
  firstStar.focus();
  const saving=firstStar.fire("click");
  assert.deepEqual(ui.checked(),[5]);
  assert.equal(ui.api.records()[0].rating,3);
  assert.equal(ui.group.getAttribute("aria-busy"),null);
  assert.ok(ui.buttons.every(star=>!star.disabled));
  assert.equal(ui.document.activeElement,firstStar);
  assert.equal(ui.element("edit-detail").disabled,true);
  assert.equal(ui.element("recipe-rating-status").textContent,"Saving rating…");

  const event=await firstStar.fire("keydown",{key:"ArrowRight"});
  assert.equal(event.defaultPrevented,true);
  assert.equal(ui.document.activeElement,ui.buttons[0]);
  assert.deepEqual(ui.checked(),[1]);
  await ui.buttons[2].fire("click");
  assert.deepEqual(ui.checked(),[3],"The last saved value can also be queued while a different value is saving");
  await ui.buttons[1].fire("click");
  assert.deepEqual(ui.checked(),[2]);
  assert.deepEqual(ui.writes,[{id:"soup",rating:5}]);

  const opening=ui.api.renderRecipeRating(original);
  assert.match(opening,/data-rating="2"[^>]*aria-checked="true"/);
  assert.match(opening,/Saving rating…/);
  assert.doesNotMatch(opening,/aria-busy|disabled/);
  ui.mountRating(original);
  const latestStar=ui.buttons[1];
  latestStar.focus();
  assert.deepEqual(ui.checked(),[2]);
  assert.equal(ui.element("edit-detail").disabled,true);

  const savedFirst={...original,rating:5,myRating:5,title:"Latest shared title"};
  first.resolve(savedFirst);
  await settle();
  assert.deepEqual(ui.writes,[{id:"soup",rating:5},{id:"soup",rating:2}]);
  assert.deepEqual(ui.api.records()[0],savedFirst);
  assert.deepEqual(ui.checked(),[2]);
  assert.equal(ui.element("recipe-rating-status").textContent,"Saving rating…");
  assert.deepEqual(ui.messages,[]);

  const savedLatest={...savedFirst,rating:2,myRating:2};
  latest.resolve(savedLatest);
  await saving;
  assert.deepEqual(ui.api.records()[0],savedLatest);
  assert.equal(original.rating,3);
  assert.equal(ui.element("edit-detail").disabled,false);
  assert.equal(ui.document.activeElement,latestStar);
  assert.equal(ui.element("recipe-rating-status").textContent,"2 out of 5 stars");
  assert.deepEqual(ui.messages,["Rating saved."]);
  await latestStar.fire("click");
  assert.equal(ui.writes.length,2,"Selecting the saved rating needs no additional write");
});

test("failure of the latest rating restores the last confirmed stars and allows retry",async()=>{
  const first=deferred();
  let attempts=0;
  const ui=controls({rate:async(id,rating)=>{
    attempts++;
    if(attempts===1) return first.promise;
    if(attempts===2) throw new Error("Offline");
    return recipe(id,rating);
  }});
  const saving=ui.buttons[4].fire("click");
  await ui.buttons[3].fire("click");
  first.resolve(recipe("soup",5));
  await saving;
  assert.deepEqual(ui.writes,[{id:"soup",rating:5},{id:"soup",rating:4}]);
  assert.equal(ui.filled(),5);
  assert.deepEqual(ui.checked(),[5]);
  assert.equal(ui.api.records()[0].rating,5);
  assert.ok(ui.buttons.every(star=>!star.disabled));
  assert.equal(ui.messages.length,1);
  assert.match(ui.messages.at(-1),/Could not save your rating.*Try again/);
  await ui.buttons[3].fire("click");
  assert.equal(ui.filled(),4);
  assert.equal(ui.api.records()[0].rating,4);
});

test("a failed earlier rating does not discard the latest choice",async()=>{
  const first=deferred();
  const ui=controls({rate:(id,rating)=>rating===5?first.promise:recipe(id,rating)});
  const saving=ui.buttons[4].fire("click");
  await ui.buttons[0].fire("click");
  first.reject(new Error("Offline"));
  await saving;
  assert.deepEqual(ui.writes,[{id:"soup",rating:5},{id:"soup",rating:1}]);
  assert.equal(ui.api.records()[0].rating,1);
  assert.deepEqual(ui.checked(),[1]);
  assert.deepEqual(ui.messages,["Rating saved."]);
});

test("a rating write does not block or overwrite a different recipe's rating",async()=>{
  const soupWrite=deferred(),saladWrite=deferred(),first=recipe(),other=recipe("salad",2);
  const ui=controls({recipes:[first,other],rate:id=>(id==="soup"?soupWrite:saladWrite).promise});
  const saving=ui.buttons[4].fire("click");
  ui.location.hash="#/recipe/salad";
  ui.mountRating(other);
  const savingOther=ui.buttons[3].fire("click");
  assert.deepEqual(ui.writes,[{id:"soup",rating:5},{id:"salad",rating:4}]);
  soupWrite.resolve({...first,rating:5,myRating:5});
  await saving;
  assert.equal(ui.api.records()[0].rating,5);
  assert.deepEqual(ui.checked(),[4]);
  assert.equal(ui.group.dataset.recipeId,"salad");
  assert.equal(ui.element("recipe-rating-status").textContent,"Saving rating…");
  saladWrite.resolve({...other,rating:4,myRating:4});
  await savingOther;
  assert.equal(ui.api.records()[1].rating,4);
});

test("a changed cookbook session keeps the reconnected collection and same-ID star display intact",async()=>{
  const operation=deferred(),first=recipe(),replacement={...recipe("soup",1),title:"Soup from another collection"};
  const ui=controls({connected:true,rate:()=>operation.promise});
  const saving=ui.buttons[4].fire("click");
  await ui.buttons[3].fire("click");
  ui.api.configure({recipes:[replacement]});
  ui.mountRating(replacement);
  operation.reject(Object.assign(new Error("The cookbook connection changed. Try again."),{
    recipeSaved:true,savedRecipe:{...first,rating:5},reason:"cookbookSessionChanged"
  }));
  await saving;
  assert.deepEqual(ui.writes,[{id:"soup",rating:5}]);
  assert.deepEqual(plain(ui.api.records()),[replacement]);
  assert.equal(ui.filled(),1);
  assert.deepEqual(ui.checked(),[1]);
  assert.match(ui.messages.at(-1),/cookbook connection changed/);
});

test("rating timeout stops queued writes and reports the unconfirmed save",async()=>{
  const operation=deferred();
  const ui=controls({connected:true,rate:()=>operation.promise});
  const saving=ui.buttons[4].fire("click");
  await ui.buttons[0].fire("click");
  operation.reject(Object.assign(new Error("The cookbook server took too long to respond. Check whether your change was saved before retrying."),{reason:"cookbookRequestTimeout"}));
  await saving;
  assert.deepEqual(ui.writes,[{id:"soup",rating:5}]);
  assert.deepEqual(ui.checked(),[3]);
  assert.equal(ui.element("edit-detail").disabled,false);
  assert.match(ui.messages.at(-1),/check .*whether .*saved/i);
});

test("rating waits for a cookbook connection and does not start during an app refresh",async()=>{
  const ui=controls();
  ui.api.configure({connecting:true});
  await ui.buttons[4].fire("click");
  assert.deepEqual(ui.writes,[]);
  assert.match(ui.messages.at(-1),/Wait for the cookbook connection/);
  ui.api.configure({connecting:false,refreshing:true});
  await ui.buttons[4].fire("click");
  assert.deepEqual(ui.writes,[]);
  assert.equal(ui.filled(),3);
});

test("arrow keys, Home and End move focus and save the selected star, including wrapping",async()=>{
  for(const [from,key,expected] of [[3,"ArrowRight",4],[3,"ArrowUp",4],[3,"ArrowLeft",2],[3,"ArrowDown",2],[3,"Home",1],[3,"End",5],[1,"ArrowLeft",5],[5,"ArrowRight",1]]) {
    const ui=controls();
    ui.buttons[from-1].focus();
    const event=await ui.buttons[from-1].fire("keydown",{key});
    await settle();
    assert.equal(event.defaultPrevented,true);
    assert.equal(ui.document.activeElement,ui.buttons[expected-1]);
    assert.deepEqual(ui.writes,[{id:"soup",rating:expected}]);
    assert.deepEqual(ui.checked(),[expected]);
  }
});

test("Enter and Space keep native button activation without a duplicate keyboard save",async()=>{
  for(const key of ["Enter"," "]) {
    const ui=controls();
    const event=await ui.buttons[3].fire("keydown",{key});
    assert.equal(event.defaultPrevented,false);
    assert.deepEqual(ui.writes,[]);
    await ui.buttons[3].fire("click");
    assert.deepEqual(ui.writes,[{id:"soup",rating:4}]);
  }
});

test("Dev refresh shows progress, makes the app inert and prevents duplicate refreshes",async()=>{
  const operation=deferred(),ui=controls({hash:"#/settings",neon:true,connected:true,admin:true,refresh:()=>operation.promise});
  const refreshing=ui.devButton.fire("click");
  assert.equal(ui.refreshes.length,1);
  assert.equal(ui.devButton.disabled,true);
  assert.equal(ui.devButton.getAttribute("aria-busy"),"true");
  assert.equal(ui.devButton.textContent,"Refreshing app…");
  assert.equal(ui.devStatus.hidden,false);
  assert.equal(ui.devStatus.getAttribute("role"),"status");
  assert.match(ui.devStatus.textContent,/Loading the latest app files/);
  assert.equal(ui.app.inert,true);
  assert.equal(ui.api.state().refreshing,true);
  await ui.devButton.fire("click");
  assert.equal(ui.refreshes.length,1);
  const target="https://cook.example/?_dev_reload=new#/settings";
  ui.refreshes[0].navigate(target);
  operation.resolve(target);
  await refreshing;
  assert.deepEqual(ui.navigations,[target]);
  assert.equal(ui.app.inert,false);
  assert.equal(ui.api.state().refreshing,false);
  assert.equal(ui.devButton.disabled,false);
  assert.equal(ui.devButton.getAttribute("aria-busy"),null);
});

test("Dev refresh errors remain visible, restore controls and allow retry",async()=>{
  let attempts=0;
  const ui=controls({hash:"#/settings",neon:true,connected:true,admin:true,refresh:async()=>{if(++attempts===1) throw new Error("Check your connection and try again.");}});
  await ui.devButton.fire("click");
  assert.equal(ui.devStatus.getAttribute("role"),"alert");
  assert.equal(ui.devStatus.hidden,false);
  assert.match(ui.devStatus.textContent,/Could not refresh the app.*Check your connection and try again/);
  assert.equal(ui.app.inert,false);
  assert.equal(ui.devButton.disabled,false);
  assert.equal(ui.devButton.textContent,"Dev: Refresh app");
  assert.deepEqual(ui.navigations,[]);
  await ui.devButton.fire("click");
  assert.equal(ui.refreshes.length,2);
  assert.equal(ui.devStatus.getAttribute("role"),"status");
});

test("a Dev refresh does not navigate away after the route, page, or permission changes",async()=>{
  for(const change of ["route","page","permission"]) {
    const operation=deferred(),ui=controls({hash:"#/settings",neon:true,connected:true,admin:true,refresh:()=>operation.promise});
    const refreshing=ui.devButton.fire("click");
    if(change==="route") ui.location.hash="#/recipe/soup";
    if(change==="page") ui.devButton.isConnected=false;
    if(change==="permission") ui.api.configure({connected:false});
    ui.refreshes[0].navigate("https://cook.example/?_dev_reload=new#/settings");
    operation.resolve();
    await refreshing;
    assert.deepEqual(ui.navigations,[]);
    assert.equal(ui.app.inert,false);
  }
});

test("Dev refresh waits for account preference saves, rating writes and cookbook connections",async()=>{
  for(const flags of [{sendingPreferences:{theme:"dark"}},{pending:[["soup",5]]},{connecting:true}]) {
    const ui=controls({hash:"#/settings",neon:true,connected:true,admin:true});
    ui.api.configure(flags);
    await ui.devButton.fire("click");
    assert.deepEqual(ui.refreshes,[]);
    assert.equal(ui.app.inert,false);
    assert.equal(ui.devButton.disabled,false);
    assert.match(ui.messages.at(-1),/current save or cookbook connection to finish/);
  }
});

test("the Administration panel and developer refresh require an active cookbook administrator",async()=>{
  for(const options of [{}, {connected:true}, {connected:true,admin:true}]) {
    const ui=controls({hash:"#/settings",config:{neonBackendUrl:"https://cookbook-api.neon.example"},...options});
    const section=ui.node("admin-settings");
    const authorization=options.connected?{actor:{role:options.admin?"admin":"writer"},expiresAt:Date.now()+60_000}:null;
    ui.api.configure({managedAuthorization:authorization});
    ui.api.updateConnectionControls();
    assert.equal(section.hidden,!options.admin);
    if(options.admin) {
      ui.api.configure({managedAuthorization:{...authorization,expiresAt:0}});
      ui.api.updateConnectionControls();
      assert.equal(section.hidden,true);
    }
    await ui.devButton.fire("click");
    assert.deepEqual(ui.refreshes,[]);
  }
});

test("Administration shows visitor tools and omits the contributor roster",()=>{
  const activeUntil=Date.now()+60_000;
  for(const [role,expiresAt,neon,connected,visible] of [
    [undefined,activeUntil,true,false,false],
    ["reader",activeUntil,true,true,false],
    ["writer",activeUntil,true,true,false],
    ["admin",0,true,true,false],
    ["admin",activeUntil,false,true,false],
    ["admin",activeUntil,true,true,true]
  ]) {
    const {api}=controls({neon,connected,admin:role==="admin"});
    api.configure({managedAuthorization:role?{actor:{role},expiresAt}:null});
    const markup=api.renderAdminSettings();
    const help=api.helpTopicContent("settings");
    assert.equal(help.includes("<h2>Administration</h2>"),visible);
    assert.doesNotMatch(help,/Meat type colors/i);
    if(!visible) {
      assert.equal(markup,"");
      continue;
    }
    const panel=markup.indexOf('id="admin-settings"');
    assert.ok(panel>=0);
    for(const id of ["visitor-settings","neon-usage-settings","dev-settings"]) {
      assert.ok(markup.indexOf(`id="${id}"`)>panel,id);
    }
    assert.doesNotMatch(markup,/contributor-settings|contributor-list/);
    assert.match(markup,/id="toggle-admin-preview">View as non-admin<\/button>/);
    assert.doesNotMatch(markup,/id="st-lucia-settings"/);
    assert.doesNotMatch(markup,/cookbook-settings|Meat type colors|add-category|cookbook-categories/i);
  }
});

test("Neon usage rings show the percentage of each available allowance",async()=>{
  const requests=[];
  const databaseBytes=32 * 1024 ** 2;
  const responses=[
    {databaseBytes,computeSeconds:25 * 3600,transferBytes:0},
    {databaseBytes,transferBytes:6e9},
    {databaseBytes,databaseScope:"database",transferBytes:1e6}
  ];
  const {api,node}=controls({neon:true,connected:true,admin:true,hash:"#/settings",request:async(path,{token})=>{
    requests.push([path,token]);
    return responses.shift();
  }});
  api.configure({renderedHash:"#/settings"});
  node("neon-usage-settings");
  const metrics=node("neon-usage-metrics"),refresh=node("refresh-neon-usage");
  node("neon-usage-status");
  node("neon-usage-console");

  function usageMetric(label) {
    const card=metrics.innerHTML.split(`<dt>${label}</dt>`)[1].split("</div>")[0];
    const fields=[...card.matchAll(/<dd\b[^>]*>(.*?)<\/dd>/g)];
    return {amount:fields[0][1].replace(/<[^>]+>/g,""),indicator:fields[1][1]};
  }
  const percent=ratio=>ratio.toLocaleString(undefined,{style:"percent",maximumFractionDigits:1});
  function assertRing(label,percentage,fill,expectedAmount) {
    const {amount,indicator}=usageMetric(label);
    const tag=indicator.match(/<span\b[^>]*role="meter"[^>]*>/)?.[0];
    assert.ok(tag, label);
    assert.match(tag,/class="neon-usage-ring(?: |")/);
    assert.ok(tag.includes(`aria-label="${label} used"`));
    assert.ok(tag.includes(`aria-valuenow="${fill}"`));
    assert.ok(tag.includes(`aria-valuetext="${percentage}"`));
    assert.equal(indicator.replace(/<[^>]+>/g,""),percentage);
    assert.equal(amount,expectedAmount);
  }
  function assertUnavailable(label,expectedAmount) {
    const {amount,indicator}=usageMetric(label);
    assert.equal(amount,expectedAmount);
    assert.match(indicator,/<span class="neon-usage-ring" aria-hidden="true">—<\/span>/);
  }

  api.bindNeonUsageSettings();
  await settle();
  assert.doesNotMatch(metrics.innerHTML,/<meter\b/);
  assertRing("Branch storage",percent(32/1024),3.125,`32 of ${(1024).toLocaleString()} MiB`);
  assertRing("Monthly compute",percent(0.25),25,"25 of 100 CU-hours");
  assertRing("Monthly transfer",percent(0),0,"0 of 5 GB");

  await refresh.fire("click");
  assertUnavailable("Monthly compute","100 CU-hours included");
  assertRing("Monthly transfer",percent(1.2),100,"6 of 5 GB");

  await refresh.fire("click");
  assertUnavailable("Database storage","32 MiB");
  assertRing("Monthly transfer",`&lt;${percent(0.001)}`,0.02,"&lt;0.01 of 5 GB");
  assert.deepEqual(requests,[
    ["/api/admin/usage","session"],
    ["/api/admin/usage","session"],
    ["/api/admin/usage","session"]
  ]);
});

test("visitor stats can refresh in place and discard results when administrator access changes",async()=>{
  const pending=deferred(), requests=[];
  const {api,node,document}=controls({neon:true,connected:true,admin:true,hash:"#/settings",loadVisitorStats:async session=>{
    requests.push(session);
    if(requests.length===1) throw new Error("Offline");
    if(requests.length===2) return {visitorCount:7,googleAccountCount:2};
    return pending.promise;
  }});
  const authorization={actor:{role:"admin"},token:"session",expiresAt:Date.now()+60_000};
  api.configure({managedAuthorization:authorization,renderedHash:"#/settings"});
  const panel=node("admin-settings"),list=node("visitor-list"),status=node("visitor-status");
  node("visitor-settings");
  const refresh=node("refresh-visitor-count");
  api.bindVisitorSettings();
  assert.match(status.textContent,/Loading visitor totals/);
  assert.equal(refresh.getAttribute("aria-disabled"),"true");
  await refresh.fire("click");
  await settle();
  assert.deepEqual(requests,[authorization]);
  assert.match(status.textContent,/Use Refresh to try again/);

  refresh.focus();
  await refresh.fire("click");
  assert.equal(document.activeElement,refresh);
  assert.match(list.innerHTML,/visitor-summary/);
  assert.match(list.innerHTML,/<dt>Visitors<\/dt><dd>9<\/dd>/);
  assert.match(list.innerHTML,/<dt>Sign-ins<\/dt><dd>2<\/dd>/);
  assert.match(list.innerHTML,/<dt>Authors<\/dt><dd>1<\/dd>/);
  assert.equal(status.textContent,"");
  assert.equal(refresh.getAttribute("aria-disabled"),null);

  const previousTotals=list.innerHTML;
  const reloading=refresh.fire("click");
  api.configure({managedAuthorization:{...authorization,actor:{role:"writer"}}});
  api.refreshViewAfterConnection();
  assert.equal(panel.isConnected,false);
  pending.resolve({visitorCount:0,googleAccountCount:0,recipeAuthorCount:0});
  await reloading;
  assert.equal(list.innerHTML,previousTotals);
  await refresh.fire("click");
  assert.deepEqual(requests,[authorization,authorization,authorization]);
});

function mountContributorPanel({api,node}) {
  const panel=node("contributor-settings");
  const list=node("contributor-list");
  const refresh=node("refresh-contributors");
  const contributors=node("current-contributors");
  const history=node("contributor-history");
  const search=node("contributor-search");
  const pages=node("contributor-pages");
  const pageStatus=node("contributor-page-status");
  const previous=node("contributor-previous");
  const next=node("contributor-next");
  const status=node("contributor-status");
  search.value="";
  api.bindContributorSettings();
  return {panel,list,refresh,contributors,history,search,pages,pageStatus,previous,next,status};
}

test("the administrator roster shows full email addresses and is removed when access changes",async()=>{
  const reload=deferred(), requests=[];
  const roster={
    contributors:[{id:"member",email:"member&family@example.org",role:"writer"}],
    signInHistory:[{id:"reader",email:"reader@example.org",role:"reader",signedInAt:Date.UTC(2024,0,1)}]
  };
  const ui=controls({neon:true,connected:true,admin:true,hash:"#/settings",contributorRequest:async action=>{
    requests.push(action);
    return requests.length===1?roster:reload.promise;
  }});
  const {api,node}=ui;
  const authorization={actor:{role:"admin"},token:"session",expiresAt:Date.now()+60_000};
  api.configure({managedAuthorization:authorization,renderedHash:"#/settings"});
  const adminPanel=node("admin-settings");
  const {panel,list,history,contributors,refresh}=mountContributorPanel(ui);
  await settle();
  assert.deepEqual(requests,[]);
  panel.open=true;
  await panel.fire("toggle");
  await settle();
  assert.ok(list.innerHTML.includes('aria-label="Remove contributor member&amp;family@example.org"'));
  assert.ok(list.innerHTML.includes('<span class="contributor-email">member&amp;family@example.org</span>'));
  await history.fire("click");
  assert.ok(list.innerHTML.includes('<span class="contributor-email">reader@example.org</span>'));
  assert.ok(list.innerHTML.includes('aria-label="Add as contributor (reader@example.org)"'));
  assert.match(list.innerHTML,/Last sign-in/);
  assert.match(list.innerHTML,/<time\b[^>]*datetime="2024-01-01T00:00:00\.000Z"/);
  await contributors.fire("click");

  panel.open=false;
  await panel.fire("toggle");
  panel.open=true;
  await panel.fire("toggle");
  assert.deepEqual(requests,["contributors"]);
  await refresh.fire("click");
  api.configure({managedAuthorization:{...authorization,actor:{role:"writer"}}});
  api.refreshViewAfterConnection();
  assert.equal(adminPanel.isConnected,false);
  reload.resolve({...roster,contributors:[{id:"new",email:"new@example.org",role:"writer"}]});
  await settle();
  assert.equal(list.innerHTML.includes("new@example.org"),false);
  await refresh.fire("click");
  assert.deepEqual(requests,["contributors","contributors"]);
});

test("paginated contributor views show sign-ins and move readers as their access changes",async()=>{
  const members=Array.from({length:7},(_,index)=>({id:`member-${index}`,email:`cook${index}@example.org`,role:"writer"}));
  const pastReaders=Array.from({length:6},(_,index)=>({id:`reader-${index}`,email:`reader${index}@example.org`,role:"reader"}));
  const signedInAt=Date.UTC(2024,0,2);
  const readerSignIn=Date.UTC(2024,0,1);
  const reader={id:"offline-reader",email:"away@example.org",role:"reader"};
  const admin={id:"admin",email:"admin@example.org",role:"admin"};
  const requests=[];
  let added=false;
  const ui=controls({neon:true,connected:true,admin:true,hash:"#/settings",confirm:()=>true,
    contributorRequest:async (action,_authorization,fields)=>{
      requests.push([action,fields?.id]);
      if(action==="addContributor") { added=true; return {added:true}; }
      if(action==="removeContributor") { added=false; return {removed:true}; }
      const currentReader={...reader,role:added?"writer":"reader"};
      return {
        contributors:[admin,...members,...(added?[currentReader]:[])],
        signInHistory:[admin,...members.slice(0,-1),...pastReaders].map(account=>({...account,signedInAt}))
          .concat({...currentReader,signedInAt:readerSignIn})
      };
    }
  });
  const {panel,list,contributors,history,search,pages,pageStatus,previous,next,status}=mountContributorPanel(ui);
  panel.open=true;
  await panel.fire("toggle");
  await settle();
  assert.equal(pages.hidden,false);
  assert.equal(pageStatus.textContent,"Page 1 of 2");
  assert.equal(list.innerHTML.match(/<li\b/g)?.length,5);
  assert.equal(previous.getAttribute("aria-disabled"),"true");
  assert.match(list.innerHTML,/>Administrator</);
  assert.match(list.innerHTML,/<time\b[^>]*datetime="2024-01-02T00:00:00\.000Z"/);
  assert.doesNotMatch(list.innerHTML,/data-add-contributor|reader0@example\.org/);
  assert.doesNotMatch(list.innerHTML,/data-remove-contributor="admin"/);
  await next.fire("click");
  assert.equal(pageStatus.textContent,"Page 2 of 2");
  assert.equal(list.innerHTML.match(/<li\b/g)?.length,3);
  assert.equal(next.getAttribute("aria-disabled"),"true");
  assert.match(list.innerHTML,/cook6@example.org/);
  const cookWithoutSignIn=list.innerHTML.split(/<li\b/).find(row=>row.includes("cook6@example.org"));
  assert.doesNotMatch(cookWithoutSignIn,/<time\b/);
  await previous.fire("click");
  assert.equal(pageStatus.textContent,"Page 1 of 2");

  await history.fire("click");
  assert.equal(history.getAttribute("aria-pressed"),"true");
  assert.equal(contributors.getAttribute("aria-pressed"),"false");
  assert.equal(pageStatus.textContent,"Page 1 of 2");
  assert.equal(list.innerHTML.match(/<li\b/g)?.length,5);
  assert.match(list.innerHTML,/reader0@example\.org/);
  assert.doesNotMatch(list.innerHTML,/cook\d|admin@example|data-remove-contributor/);
  await next.fire("click");
  assert.equal(pageStatus.textContent,"Page 2 of 2");
  assert.equal(list.innerHTML.match(/<li\b/g)?.length,2);
  assert.match(list.innerHTML,/reader5@example\.org/);
  search.value=" AWAY ";
  await search.fire("input");
  assert.equal(pages.hidden,true);
  assert.equal(pageStatus.textContent,"");
  assert.equal(list.innerHTML.match(/<li\b/g)?.length,1);
  assert.doesNotMatch(list.innerHTML,/cook\d|admin@example/);
  assert.match(list.innerHTML,/data-add-contributor="offline-reader"/);
  await list.fire("click",{target:{closest:()=>({dataset:{addContributor:reader.id}})}});
  await settle();
  assert.deepEqual(requests.slice(-2),[["addContributor",reader.id],["contributors",undefined]]);
  assert.match(status.textContent,/Contributor added/);
  assert.doesNotMatch(list.innerHTML,/away@example\.org/);
  await contributors.fire("click");
  assert.equal(pages.hidden,true);
  assert.equal(pageStatus.textContent,"");
  assert.match(list.innerHTML,/away@example\.org/);
  assert.match(list.innerHTML,/data-remove-contributor="offline-reader"/);
  assert.match(list.innerHTML,/<time\b[^>]*datetime="2024-01-01T00:00:00\.000Z"/);
  await list.fire("click",{target:{closest:()=>({dataset:{removeContributor:reader.id}})}});
  await settle();
  assert.deepEqual(requests.slice(-2),[["removeContributor",reader.id],["contributors",undefined]]);
  assert.match(status.textContent,/Contributor removed/);
  assert.doesNotMatch(list.innerHTML,/away@example\.org/);
  await history.fire("click");
  assert.match(list.innerHTML,/data-add-contributor="offline-reader"/);
});
