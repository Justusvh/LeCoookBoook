const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const dependencies = ["inventory.js","cookbookSettings.js","recipeUnits.js","recipeSchedule.js","forms.js","cookSession.js"]
  .map(file => readFileSync(join(__dirname,"..","frontend",file),"utf8")).join("\n");
const appSource = readFileSync(join(__dirname,"..","frontend","app.js"),"utf8");
const instrumented = appSource.replace("return {init,toast};",
  `Forms.renderEditor=()=>"";
  Forms.bindEditor=(_recipe,options)=>{editor.options=options;return ()=>false;};
  return {route,renderEditor,refreshViewAfterConnection,markRendered:()=>{renderedHash=location.hash;},shell,renderDashboard,renderDetail,renderCook,renderHelp,renderPlanning,helpTopicContent,card,dietaryLabels,ingredientRows,detailSteps,advancePrepNotice,updateFilterSelection,getFilter:()=>filter,setRecipes:value=>{recipes=value;},setCatalogStatus:status=>{managedCatalogStatus=status;},setSession:session=>{managedAuthorization=session;catalogConnected=Boolean(session);},
    setGuestMode:()=>{stLuciaMode=true;stLuciaStatus="available";},setDraft:(recipe,error)=>submittedRecipeDrafts.set(recipe.id,{recipe,error})};`);
const plain = value => JSON.parse(JSON.stringify(value));
const cardIds = html => [...html.matchAll(/<article\b[^>]*\bdata-id="([^"]*)"/g)].map(match=>match[1]);

function recipe(id,fields = {}) {
  return {id,title:id,category:"Main",origin:"Italy",meat_type:"Vegetarian",cook_time:30,rating:4,pot_count:1,...fields};
}
function samples() {
  return [
    recipe("vegetarian-dinner"),
    recipe("vegan-sauce",{category:"Sauce",origin:"USA",meat_type:"Vegan",cook_time:15,rating:5,pot_count:0}),
    recipe("beef-dinner",{origin:"American",meat_type:"Beef",cook_time:45,rating:3,pot_count:2}),
    recipe("fish-starter",{category:"Starter",origin:"Japan",meat_type:"Fish",cook_time:60,rating:2,pot_count:3}),
    recipe("vegan-dinner",{origin:"France",meat_type:"Vegan"})
  ];
}
function dashboard(recipes = samples(), config, {
  mobile = false,deviceOnlyIds = [],ghosts = [],connection = {},storage = new Map(),navigator = {},href = "https://cook.example/LeCoookBoook/#/"
} = {}) {
  const nodes = new Map(), selections={}, editor={};
  const messages = [];
  const selectors=new Map();
  const deviceOnly=new Set(deviceOnlyIds);
  const instructions=[];
  const favouriteButtons=[];
  const timers=[];
  let now=0,timerId=0;
  const clock={
    setTimeout(callback,delay=0) {
      timers.push({id:++timerId,at:now+delay,callback});
      timers.sort((a,b)=>a.at-b.at);
      return timerId;
    },
    clearTimeout(id) {
      const index=timers.findIndex(timer=>timer.id===id);
      if(index!==-1) timers.splice(index,1);
    }
  };
  let session=null;
  const canCreateRecipe=()=>["reader","writer","admin"].includes(session?.actor.role);
  const node = () => {
    const listeners = new Map();
    return {
      innerHTML:"",dataset:{},open:false,isConnected:true,addEventListener:(type,listener)=>listeners.set(type,listener),
      fire(type,event={}) { return listeners.get(type)?.({target:this,currentTarget:this,...event}); },
      show() { this.open=true; this.modal=false; },
      showModal() { this.open=true; this.modal=true; },
      close() { this.open=false; },
      select() { this.selection=this.value; },
      replaceChildren() { this.innerHTML=""; },
      classList:{toggle(){}},
      remove(){},setAttribute(){},focus(){},querySelector(){return null;},querySelectorAll(){return [];}
    };
  };
  nodes.set("toast-region",{appendChild:toast=>messages.push(toast.textContent)});
  const document = {
    getElementById(id) { if(!nodes.has(id)) nodes.set(id,node()); return nodes.get(id); },
    createElement:()=>node(),
    querySelectorAll:selector=>{
      if(selector===".recipe-step-instruction") return instructions;
      if(selector==="[data-favourite-recipe]") return favouriteButtons;
      return [];
    },
    querySelector:selector => [".navbar",".detail-header"].includes(selector)?{offsetHeight:64}:selectors.get(selector)??null,activeElement:null
  };
  const location=new URL(href);
  const history={state:null,returns:0,back(){this.returns++;},replaceState(state,_title,url){
    this.state=state;
    location.href=new URL(url,location).href;
  }};
  document.baseURI=location.href;
  document.documentElement={dataset:{},style:{setProperty(){},removeProperty(){}}};
  const api = runInNewContext(`${dependencies}\n${instrumented}\nApp;`,{
    document,editor,matchMedia:()=>({matches:false}),EmojiPicker:{close(){}},
    window:{...clock,scrollTo(){},matchMedia:()=>({matches:mobile}),LECOOOKBOOOK_CONFIG:config,addEventListener(){},removeEventListener(){}},
    location,history,Intl,URL,navigator,...clock,
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    RecipePhotos:{cover:recipe=>recipe.image_paths?.[0]||"",thumbnail:recipe=>recipe.coverThumbnail||""},
    RecipeService:{
      canModifyRecipe:recipe=>!config?.neonBackendUrl||session?.actor.role==="admin"||(canCreateRecipe()&&recipe.canModify===true),
      save:async recipe=>{
        editor.saved=recipe;
        return {...recipe,contentVersion:"2",canModify:true};
      },
      canDeleteRecipe:recipe=>!config?.neonBackendUrl||deviceOnly.has(recipe.id)||["writer","admin"].includes(session?.actor.role),
      getGhostRecipe:id=>ghosts.find(recipe=>recipe.id===id),
      canRateRecipe:()=>["writer","admin"].includes(session?.actor.role),canCreateRecipe,canManageCookbook:()=>session?.actor.role==="admin",
      isDeviceOnlyRecipe:id=>deviceOnly.has(id),
      canUploadDeviceOnlyRecipe:id=>deviceOnly.has(id)&&canCreateRecipe()
    },
    CookbookConnection:{loadRecipeCookCount:async()=>({peopleCooked:0}),
      loadStLuciaAdmin:async()=>({recipeIds:[],enabledRecipeIds:[]}),...connection},
    CookMode:{close(){},open(recipe,exit,help,showRating,{catalog,cookRecorder}){
      selections.cookRecorder=cookRecorder;
      selections.anchor=recipe.id;
      selections.cooking=catalog();
      showRating(document.getElementById("cook-rating"));
    }},
    WeekPlanner:{mount(_root,options){selections.planner=options.recipes;}},
    ShoppingList:{setGuestRecipes(){},hasRecipe:()=>false,render:items=>{selections.shopping=items;return "<main>Shopping list</main>";},bind(){}}
  });
  api.setRecipes(recipes);
  return {
    api,editor,recipes,instructions,location,history,messages,selectors,selections,document,element:id=>document.getElementById(id),
    pendingTimers:()=>timers.length,
    tick(ms) {
      const end=now+ms;
      while(timers.length&&timers[0].at<=end) {
        const {at,callback}=timers.shift();
        now=at;
        callback();
      }
      now=end;
    },
    signIn(role,expiresAt=Date.now()+60000) {
      session={actor:{role},expiresAt};
      api.setSession(session);
    },
    select(key,value,checked = true) { api.updateFilterSelection(key,String(value),checked); },
    click(id) { return document.getElementById(id).fire("click"); },
    toggleFavourite(id,{detail=false}={}) {
      const button=node();
      button.dataset.favouriteRecipe=id;
      favouriteButtons.push(button);
      if(detail) this.detail(id);
      else this.render();
      let stopped=false;
      button.closest=selector=>selector==="[data-favourite-recipe]"?button:null;
      const target=detail?button:this.element("recipe-results");
      target.fire("click",{target:button,stopPropagation(){stopped=true;}});
      favouriteButtons.pop();
      assert.equal(stopped,true);
    },
    render(hash=location.hash) { location.hash=hash; api.renderDashboard(); return document.getElementById("app").innerHTML; },
    help() { api.renderHelp(); return document.getElementById("app").innerHTML; },
    openHelp() { this.click("page-help"); return document.getElementById("help-dialog-content").innerHTML; },
    detail(id) { api.renderDetail(id); return document.getElementById("app").innerHTML; },
    ids() { return cardIds(this.render()).sort(); },
    options(key) {
      const inputs=[...this.render().matchAll(new RegExp(`<input\\b[^>]*data-filter-option="${key}"[^>]*>`,"g"))];
      return inputs.map(([input])=>({
        value:input.match(/\bvalue="([^"]*)"/)[1],
        type:input.match(/\btype="([^"]*)"/)[1],
        checked:/\bchecked(?:\s|>)/.test(input)
      }));
    }
  };
}

test("the St Lucia dashboard uses the Recipes artwork with a guest-specific heading name",()=>{
  const page=dashboard();
  assert.match(page.render(),/<h1><img src="assets\/recipes-title\.webp" alt="Recipes"><\/h1>/);

  page.api.setGuestMode();
  const guest=page.render("#/guest/st-lucia");
  assert.match(guest,/<h1><img src="assets\/recipes-title\.webp" alt="St Lucia recipes"><\/h1>/);
  assert.match(guest,/<p class="recipe-count">5 recipes total<\/p>/);
});

test("St Lucia admins can edit, cancel and save without leaving either guest URL",async()=>{
  for(const path of ["stLucia",""]) {
    const hash="#/guest/st-lucia/recipe/sauce";
    const shared=recipe("sauce",{canModify:false,contentVersion:"1"});
    const page=dashboard([shared],{neonBackendUrl:"https://cookbook-api.neon.example"},{
      href:"https://cook.example/LeCoookBoook/"+path+hash
    });
    page.api.setGuestMode();
    page.signIn("reader");
    assert.match(page.detail(shared.id),/id="edit-detail"[^>]*\bhidden\b/);
    page.signIn("admin");
    await page.api.route();
    for(const cancel of [true,false]) {
      assert.doesNotMatch(page.element("app").innerHTML,/id="edit-detail"[^>]*\bhidden\b/);
      page.click("edit-detail");
      assert.equal(page.location.hash,hash+"/edit");
      await page.api.route();
      assert.match(page.element("app").innerHTML,/Edit Recipe/);
      assert.doesNotMatch(page.element("app").innerHTML,/id="delete-recipe"/);
      const {onCancel,onSave}=page.editor.options;
      if(cancel) onCancel();
      else {
        const saved=await onSave({...shared,title:"Fresh sauce"},()=>true,"sauce");
        assert.equal(page.editor.saved.contentVersion,"1");
        assert.equal(saved.contentVersion,"2");
      }
      assert.equal(page.location.hash,hash);
      assert.equal(page.location.pathname,"/LeCoookBoook/"+path);
      await page.api.route();
    }
    assert.match(page.element("app").innerHTML,/Fresh sauce/);
  }
});

test("saved St Lucia sharing and guest visibility are separate for a ghost",async()=>{
  const hidden=recipe("soup",{ghosted:true,contentVersion:"1"});
  const changes=[];
  const page=dashboard([],{neonBackendUrl:"https://cookbook-api.neon.example"},{
    ghosts:[hidden],connection:{
      loadStLuciaAdmin:async()=>({recipeIds:[],enabledRecipeIds:["soup"]}),
      async setStLuciaRecipe(_auth,id,enabled) { changes.push([id,enabled]); return {enabled,visible:false}; }
    }
  });
  page.signIn("admin");
  page.detail(hidden.id);
  await new Promise(resolve=>setImmediate(resolve));
  const status=page.element("st-lucia-recipe-status");
  assert.match(status.textContent,/Guests will see this recipe when it is unghosted/);
  await page.click("st-lucia-recipe");
  assert.match(status.textContent,/Sharing is off/);
  assert.equal(page.element("st-lucia-recipe").textContent,"Share when unghosted");
  await page.click("st-lucia-recipe");
  assert.match(status.textContent,/Sharing is saved/);
  assert.deepEqual(changes,[["soup",false],["soup",true]]);
});

test("recipe creation shortcuts follow the signed-in account's access",()=>{
  const page=dashboard([],{neonBackendUrl:"https://cookbook-api.neon.example"});
  const actions=/id="(?:add-recipe|empty-add)"/;
  const creationHelp=/Add Recipe|Import a recipe with AI|Add a recipe manually|Copy prompt|href="#\/add(?:\/manual)?"/;

  assert.doesNotMatch(page.render(),actions);
  assert.doesNotMatch(page.openHelp(),creationHelp);
  assert.doesNotMatch(page.help(),creationHelp);

  page.signIn("reader");
  assert.match(page.render(),actions);
  assert.match(page.openHelp(),/Choose <strong>Add Recipe<\/strong>/);
  assert.match(page.help(),creationHelp);

  page.signIn("writer");
  const home=page.render();
  assert.match(home,/id="add-recipe"/);
  assert.match(home,/id="empty-add"/);
  assert.match(page.openHelp(),/Choose <strong>Add Recipe<\/strong>/);
  const help=page.help();
  assert.match(help,/Import a recipe with AI/);
  assert.match(help,/Add a recipe manually/);
  assert.match(help,/<strong>Requires advanced prep<\/strong>/);
  assert.match(help,/<strong>Advanced prep wait<\/strong>.*<strong>Advanced prep note<\/strong>/);
  assert.match(help,/<h2>Coooking mode<\/h2>/);
  assert.match(help,/href="#\/add"/);
  assert.match(help,/href="#\/add\/manual"/);

  page.signIn("writer",Date.now()-1);
  assert.doesNotMatch(page.render(),actions);
  assert.doesNotMatch(page.openHelp(),creationHelp);
  assert.doesNotMatch(page.help(),creationHelp);
});

test("Help opens over the rendered recipe with recipe-specific guidance",()=>{
  const page=dashboard(samples(),{neonBackendUrl:"https://cookbook-api.neon.example"});
  const detail=page.detail("vegetarian-dinner");
  const help=page.openHelp();
  assert.equal(page.element("help-dialog").open,true);
  assert.equal(page.element("app").innerHTML,detail);
  assert.match(detail,/>Start coooking<\/button>/);
  assert.match(help,/Reading a recipe/);
  assert.match(help,/Start coooking/);
  assert.doesNotMatch(help,/Finding recipes|Using the shopping list|Import a recipe/);
});

test("a direct ghost link can start cooking without adding the recipe to meal selection",async()=>{
  const visible=recipe("soup");
  const ghost=recipe("secret",{ghosted:true,canModify:false,contentVersion:"1"});
  const page=dashboard([visible],{neonBackendUrl:"https://cookbook-api.neon.example"},{ghosts:[ghost]});
  const detail=page.detail(ghost.id);
  assert.match(detail,/Start coooking/);
  assert.doesNotMatch(detail,/id="add-shopping-list"|data-favourite-recipe/);
  assert.doesNotMatch(page.openHelp(),/Add to shopping list|Tap the heart/);
  assert.deepEqual(page.ids(),["soup"]);
  await page.api.renderPlanning(true);
  await page.api.renderPlanning(false);
  page.api.renderCook(ghost.id);
  assert.equal(page.selections.anchor,"secret");
  for(const key of ["planner","shopping","cooking"]) {
    assert.deepEqual(Array.from(page.selections[key],item=>item.id),["soup"]);
  }
});

test("reader owners can edit shared recipes but only contributors can delete or rate them",()=>{
  const own=recipe("own",{canModify:true,contentVersion:"2"});
  const other=recipe("other",{canModify:false,contentVersion:"1"});
  const page=dashboard([own,other],{neonBackendUrl:"https://cookbook-api.neon.example"});
  page.signIn("reader");
  const details=page.detail(own.id);
  assert.doesNotMatch(details,/id="edit-detail"[^>]*\bhidden\b|class="recipe-rating-star"/);
  assert.doesNotMatch(page.openHelp(),/bin beside|delete this recipe/);
  assert.match(page.detail(other.id),/id="edit-detail"[^>]*\bhidden\b/);
  page.api.renderEditor(own);
  assert.doesNotMatch(page.element("app").innerHTML,/id="delete-recipe"/);
  assert.doesNotMatch(page.openHelp(),/bin beside/);
  page.signIn("writer");
  const header={querySelector:()=>({})};
  page.element("recipe-form").closest=()=>({querySelector:()=>header});
  page.api.renderEditor(own);
  assert.match(page.element("app").innerHTML,/id="delete-recipe"/);
  assert.match(page.openHelp(),/bin beside/);
});

test("the last cooking page shares recipe rating controls and permissions",()=>{
  const page=dashboard([recipe("soup",{myRating:4})],{neonBackendUrl:"https://cookbook-api.neon.example"});
  const finish=()=>{
    page.api.renderCook("soup");
    return page.element("cook-rating").innerHTML;
  };
  page.location.hash="#/cook/soup";
  page.api.markRendered();
  assert.match(finish(),/recipe-rating-summary/);
  assert.match(finish(),/Sign in with a contributor account/);
  assert.doesNotMatch(finish(),/role="radio"/);
  page.signIn("writer");
  page.api.refreshViewAfterConnection();
  assert.equal((page.element("cook-rating").innerHTML.match(/role="radio"/g)||[]).length,5);
  assert.match(page.element("cook-rating").innerHTML,/data-rating="4"[^>]*aria-checked="true"/);
  page.signIn("reader");
  page.api.refreshViewAfterConnection();
  assert.match(page.element("cook-rating").innerHTML,/Contributor access/);
  assert.doesNotMatch(page.element("cook-rating").innerHTML,/role="radio"/);
  page.signIn("writer");
  page.api.setGuestMode();
  assert.doesNotMatch(finish(),/role="radio"/);
});

test("the shared cook action requires a signed-in shared recipe and keeps its original account",async()=>{
  const marks=[];
  const page=dashboard([recipe("soup"),recipe("local")],{neonBackendUrl:"https://cookbook-api.neon.example"},{
    deviceOnlyIds:["local"],connection:{recordCookedRecipe:async(auth,id)=>marks.push([auth.actor.role,id])}
  });
  page.api.renderCook("soup");
  const recorder=page.selections.cookRecorder;
  assert.equal(recorder("soup"),null);
  page.signIn("reader");
  assert.equal(recorder("local"),null);
  assert.equal(recorder("missing"),null);
  const mark=recorder("soup");
  await mark.send();
  page.signIn("writer");
  assert.throws(()=>mark.send(),/Sign in again/);
  page.signIn("reader",0);
  assert.equal(recorder("soup"),null);
  assert.deepEqual(marks,[["reader","soup"]]);
});

test("recipe details show the number of cooks saved in this browser",()=>{
  const storage=new Map([["lecoookboook.cooking-history.v1",JSON.stringify({"vegetarian-dinner":3})]]);
  const page=dashboard(samples(),undefined,{storage});
  assert.match(page.detail("vegetarian-dinner"),/Cooked 3 times/);
  assert.doesNotMatch(page.detail("fish-starter"),/Cooked 3 times/);
});

test("the header keeps labelled Settings and Help icons outside the overflow menu",()=>{
  const page=dashboard();
  const header=page.api.shell("").split('id="menu-toggle"')[0];
  for(const name of ["Settings","Help"]) {
    assert.match(header,new RegExp(`aria-label="${name}"[^>]*><svg [^>]*fill="none"[^>]*aria-hidden="true"`));
  }
  assert.match(header,/<svg class="favourite-heart"[^>]*fill="none"[^>]*>.*?<\/svg>Favourites/);
});

test("Help follows the planner into its own checklist and back without changing routes",async()=>{
  for(const guest of [false,true]) {
    const page=dashboard();
    if(guest) page.api.setGuestMode();
    const base=guest?"#/guest/st-lucia":"#";
    page.location.hash=base+"/planning";
    await page.api.renderPlanning(true);
    const plan=page.openHelp();
    assert.match(plan,/Max time \(min\)/);
    assert.match(plan,/Fill empty days/);
    assert.match(plan,/Delete plan/);
    assert.doesNotMatch(plan,/Add to calendar|Copy from this browser|Clear list|Priority by date/);

    page.selectors.set("#week-planner .plan-list",{});
    const checklist=page.openHelp();
    assert.match(checklist,/Priority by date/);
    assert.match(checklist,/Show days needed/);
    assert.match(checklist,/Show relevant recipe/);
    assert.doesNotMatch(checklist,/Generate plan|Clear list|Copy list from this browser/);
    page.selectors.clear();
    assert.equal(page.openHelp(),plan);

    page.location.hash=base+"/shopping-list";
    await page.api.renderPlanning(false);
    const shopping=page.openHelp();
    assert.match(shopping,/Clear list/);
    assert.match(shopping,/Copy list/);
    assert.doesNotMatch(shopping,/Generate plan|Priority by date|Show days needed|Copy list from this browser/);
  }
});

test("account, guest and expired sessions get the matching help topics",()=>{
  const page=dashboard([],{neonBackendUrl:"https://cookbook-api.neon.example"});
  const accountOnly=/Add to calendar|Copy from this browser|Copy list from this browser|Import browser favourites/;
  assert.doesNotMatch(page.help(),accountOnly);
  page.signIn("reader");
  const help=page.help();
  for(const label of ["Add to calendar","Copy from this browser","Copy list from this browser","Import browser favourites"]) {
    assert.ok(help.includes(label));
  }
  assert.doesNotMatch(help,/Administration|Approve recipe|Edit draft/);
  assert.match(page.api.helpTopicContent("access"),/edit recipes you created/);
  page.element("import-guest-favourites").hidden=true;
  assert.doesNotMatch(page.api.helpTopicContent("settings"),/Import browser favourites/);
  page.signIn("admin",0);
  assert.doesNotMatch(page.help(),accountOnly);
  assert.doesNotMatch(page.help(),/Administration|Approve recipe|Add Recipe/);

  page.api.setGuestMode();
  page.signIn("admin");
  const guest=page.help();
  assert.match(guest,/Guest plans and lists stay separate/);
  assert.match(guest,/Add to calendar/);
  assert.doesNotMatch(guest,/Administration|Share cookbook|Experimental|Approve recipe|Add Recipe|Download cookbook/);
});

test("recipe and draft guidance checks the current recipe's permissions each time Help opens",()=>{
  const own=recipe("own",{canModify:true,contentVersion:1,experimental:true});
  const other=recipe("other",{canModify:false,contentVersion:1});
  const page=dashboard([own,other],{neonBackendUrl:"https://cookbook-api.neon.example"});
  page.signIn("reader");
  assert.doesNotMatch(page.detail(own.id),/serving count in Edit/);
  assert.match(page.openHelp(),/<strong>Edit<\/strong>/);
  assert.doesNotMatch(page.openHelp(),/Choose a star|Approve recipe|St Lucia/);
  page.signIn("writer");
  page.detail(other.id);
  assert.match(page.openHelp(),/Choose a star/);
  assert.doesNotMatch(page.openHelp(),/<strong>Edit<\/strong>|Approve recipe|St Lucia/);
  page.detail(own.id);
  assert.match(page.openHelp(),/<strong>Edit<\/strong>/);
  assert.doesNotMatch(page.openHelp(),/Approve recipe|St Lucia/);
  page.signIn("admin");
  page.detail(own.id);
  assert.match(page.openHelp(),/Approve recipe/);
  assert.match(page.openHelp(),/St Lucia/);
  assert.doesNotMatch(page.openHelp(),/Mark experimental/);
  page.signIn("admin",0);
  assert.doesNotMatch(page.openHelp(),/Choose a star|<strong>Edit<\/strong>|Approve recipe|St Lucia/);

  page.signIn("writer");
  page.api.setDraft(own,"Save failed");
  page.detail(own.id);
  assert.match(page.openHelp(),/Edit draft/);
  assert.doesNotMatch(page.openHelp(),/Start coooking|Add to shopping list/);
  page.signIn("reader");
  assert.match(page.openHelp(),/Edit draft|Save Recipe/);
});

test("recipe details show admin metadata only to admins and follow the recipe's edit permission",()=>{
  const author="cook&co@example.test";
  const own=recipe("own",{canModify:true});
  const other=recipe("other",{author,canModify:false});
  const page=dashboard([own,other],{neonBackendUrl:"https://cookbook-api.neon.example"});
  const editHidden=/id="edit-detail"[^>]*\bhidden\b/;

  assert.doesNotMatch(page.detail(other.id),/recipe-admin-info|Added by|cook&amp;co/);
  assert.doesNotMatch(page.detail(other.id),/class="recipe-rating-star"/);
  assert.match(page.detail(own.id),editHidden);
  page.signIn("writer");
  assert.doesNotMatch(page.detail(own.id),editHidden);
  const otherDetail=page.detail(other.id);
  assert.match(otherDetail,editHidden);
  assert.doesNotMatch(otherDetail,/recipe-admin-info|Added by|cook&amp;co/);
  assert.match(otherDetail,/class="recipe-rating-star"/);

  page.signIn("admin");
  page.api.setRecipes([own,{...other,canModify:true}]);
  const adminDetail=page.detail(other.id);
  assert.match(adminDetail,/class="card recipe-admin-info"/);
  assert.match(adminDetail,/<dt>Added by<\/dt><dd>cook&amp;co@example\.test<\/dd>/);
  assert.match(adminDetail,/<dt>Added<\/dt><dd>Unknown<\/dd>/);
  assert.doesNotMatch(page.detail(other.id),editHidden);
  assert.doesNotMatch(page.detail(own.id),/cook&amp;co@example\.test/);

  page.signIn("admin",Date.now()-1);
  assert.doesNotMatch(page.detail(other.id),/recipe-admin-info|Added by|cook&amp;co/);
  assert.match(page.detail(other.id),editHidden);
});

test("a device-only recipe offers sign-in or upload according to contributor access",()=>{
  const local=recipe("local-sweet-potato");
  const shared=recipe("shared-sweet-potato",{canModify:true});
  const page=dashboard([local,shared],{neonBackendUrl:"https://cookbook-api.neon.example"},{deviceOnlyIds:[local.id]});

  const signedOut=page.detail(local.id);
  assert.match(signedOut,/<section\b[^>]*aria-labelledby="recipe-sync-heading"/);
  assert.match(signedOut,/<h2 id="recipe-sync-heading">Only on this device<\/h2>/);
  assert.match(signedOut,/<svg\b[^>]*class="recipe-sync-icon"[^>]*aria-hidden="true"/);
  assert.match(signedOut,/<button\b[^>]*data-recipe-upload-connect[^>]*>Sign in to upload<\/button>/);
  assert.doesNotMatch(signedOut,/Retry upload/);

  page.signIn("reader");
  const reader=page.detail(local.id);
  assert.match(reader,/Only on this device/);
  assert.match(reader,/Retry upload/);
  assert.doesNotMatch(reader,/Sign in to upload|ask a cookbook admin/i);

  page.signIn("writer");
  const contributor=page.detail(local.id);
  assert.match(contributor,/Only on this device/);
  assert.match(contributor,/<button\b[^>]*id="recipe-upload"(?![^>]*\bdisabled\b)[^>]*>Retry upload<\/button>/);
  assert.doesNotMatch(contributor,/Sign in to upload/);
  assert.doesNotMatch(page.detail(shared.id),/Only on this device|Retry upload/);
});

test("sharing a guest recipe sends its family cookbook detail link",async()=>{
  const shared=recipe("sauce / limón%",{title:"Lemon & pepper sauce"});
  const shares=[];
  const page=dashboard([shared],{neonBackendUrl:"https://cookbook-api.neon.example"},{
    href:"https://cook.example/LeCoookBoook/stLucia?preview=1#/guest/st-lucia/recipe/sauce",
    navigator:{async share(data){shares.push(plain(data));}}
  });
  page.api.setGuestMode();
  assert.match(page.detail(shared.id),/<button\b[^>]*id="share-recipe"/);
  await page.click("share-recipe");
  assert.deepEqual(shares,[{
    title:shared.title,url:"https://cook.example/LeCoookBoook/#/recipe/sauce%20%2F%20lim%C3%B3n%25"
  }]);
});

test("sharing an open draft uses the saved title when there is a saved recipe",async()=>{
  const saved=recipe("soup",{title:"Tomato soup"});
  const draft=recipe("stew",{title:"Unsubmitted stew"});
  const shares=[];
  const page=dashboard([saved],{neonBackendUrl:"https://cookbook-api.neon.example"},{
    navigator:{async share(data){shares.push(plain(data));}}
  });
  page.api.setDraft({...saved,title:"Draft tomato soup"});
  const detail=page.detail(saved.id);
  assert.match(detail,/Draft tomato soup/);
  assert.match(detail,/id="share-recipe"/);
  await page.click("share-recipe");
  assert.deepEqual(shares,[{title:saved.title,url:"https://cook.example/LeCoookBoook/#/recipe/soup"}]);

  page.api.setDraft(draft);
  assert.doesNotMatch(page.detail(draft.id),/id="share-recipe"/);
});

test("a failed native share copies the recipe link and a cancelled share leaves the clipboard alone",async()=>{
  const shared=recipe("soup");
  const copies=[];
  let failure="AbortError";
  const page=dashboard([shared],{neonBackendUrl:"https://cookbook-api.neon.example"},{
    navigator:{
      async share(){throw Object.assign(new Error(),{name:failure});},
      clipboard:{async writeText(value){copies.push(value);}}
    }
  });
  page.detail(shared.id);
  await page.click("share-recipe");
  assert.deepEqual(copies,[]);
  assert.deepEqual(page.messages,[]);

  failure="NotAllowedError";
  await page.click("share-recipe");
  assert.deepEqual(copies,["https://cook.example/LeCoookBoook/#/recipe/soup"]);
  assert.deepEqual(page.messages,["Recipe link copied."]);
});

test("sharing a device-only recipe copies its ingredients and instructions as text",async()=>{
  const local=recipe("soup",{
    title:"Tomato soup",ingredients:[{name:"Tomatoes",quantity:"500 g"}],
    steps:[{action:"Simmer until soft."}]
  });
  const copies=[];
  const page=dashboard([local],{neonBackendUrl:"https://cookbook-api.neon.example"},{
    deviceOnlyIds:[local.id],navigator:{clipboard:{async writeText(value){copies.push(value);}}}
  });
  assert.match(page.detail(local.id),/id="share-recipe"/);
  await page.click("share-recipe");
  assert.equal(copies.length,1);
  assert.match(copies[0],/^Tomato soup/);
  assert.match(copies[0],/500 g Tomatoes/i);
  assert.match(copies[0],/Simmer until soft\./);
  assert.doesNotMatch(copies[0],/https?:/);
  assert.deepEqual(page.messages,["Recipe copied."]);
});

test("a blocked clipboard opens the share dialog with the recipe link selected",async()=>{
  const shared=recipe("soup");
  const page=dashboard([shared],{neonBackendUrl:"https://cookbook-api.neon.example"},{
    navigator:{clipboard:{async writeText(){throw new Error("Clipboard denied");}}}
  });
  const detail=page.detail(shared.id);
  assert.match(detail,/<dialog\b[^>]*id="recipe-share-dialog"/);
  assert.match(detail,/<textarea\b[^>]*id="recipe-share-value"[^>]*\breadonly\b/);
  await page.click("share-recipe");
  assert.equal(page.element("recipe-share-dialog").open,true);
  const value=page.element("recipe-share-value");
  assert.equal(value.value,"https://cook.example/LeCoookBoook/#/recipe/soup");
  assert.equal(value.selection,value.value);
});

test("category groups use fixed card stripe colors for recipe meat types",() => {
  const original = recipe("buffalo-sauce",{category:"Sauce",meat_type:"Vegan"});
  const before = plain(original);
  const legacySettings = JSON.stringify({schema_version:1,meatTypeColors:{Vegan:"#123456",Vegetarian:"#654321"}});
  const storage = new Map([["lecoookboook.cookbook-settings.v1.local",legacySettings]]);
  const page = dashboard([
    original,
    recipe("curry",{origin:"India",meat_type:"Poultry"}),
    recipe("stew",{meat_type:"Beef"}),
    recipe("roast",{meat_type:"Pork"}),
    recipe("salmon",{meat_type:"Fish"}),
    recipe("pasta",{origin:"Italy",meat_type:"Vegetarian"}),
    recipe("legacy",{meat_type:undefined})
  ],undefined,{storage});
  const html = page.render();
  const cards = new Map([...html.matchAll(/<article class="card recipe-card" data-id="([^"]+)">(.*?)<\/article>/g)]
    .map(([,id,body])=>[id,body]));

  assert.match(html,/<h2 class="recipe-category-heading"[^>]*>Sauce<\/h2>/);
  assert.match(cards.get("buffalo-sauce"),/class="meat-type-stripe" style="background:#047857"/);
  assert.match(cards.get("curry"),/class="meat-type-stripe" style="background:#B45309"/);
  assert.match(cards.get("stew"),/class="meat-type-stripe" style="background:#B91C1C"/);
  assert.match(cards.get("roast"),/class="meat-type-stripe" style="background:#BE185D"/);
  assert.match(cards.get("salmon"),/class="meat-type-stripe" style="background:#0369A1"/);
  assert.match(cards.get("pasta"),/class="meat-type-stripe" style="background:#4D7C0F"/);
  assert.match(cards.get("legacy"),/class="meat-type-stripe" style="background:var\(--border\)"/);
  const sauce = cards.get("buffalo-sauce");
  assert.equal((sauce.match(/Vegan/g)||[]).length,1);
  assert.doesNotMatch(sauce,/Vegetarian|>Sauce</);
  assert.deepEqual(original,before);
  assert.deepEqual(plain(page.api.dietaryLabels("Vegan")),["Vegan","Vegetarian"]);
});

test("cards, rating filters, and Highest rated use personal votes before averages",()=>{
  const average=recipe("average",{rating:4.5,ratingCount:2});
  const lowVote=recipe("low-vote",{rating:5,ratingCount:4,myRating:2});
  const highVote=recipe("high-vote",{rating:3,ratingCount:3,myRating:5});
  const tied=recipe("tied",{rating:4.5});
  const unrated=recipe("unrated",{rating:undefined});
  const starter=recipe("starter",{rating:5,category:"Starter"});
  const page=dashboard([lowVote,tied,average,highVote,unrated,starter]);
  assert.match(page.api.card(average),/<span class="rating" title="Average rating">★ 4\.5 \(2\)<\/span>/);
  assert.match(page.api.card(lowVote),/<span class="rating" title="Your rating">★ 2<\/span>/);
  assert.doesNotMatch(page.api.card(unrated),/class="rating"|★/);

  page.render();
  const sort=page.element("recipe-sort");
  sort.value="rating-desc";
  sort.fire("change");
  const sorted=page.element("app").innerHTML;
  assert.match(sorted,/<option value="rating-desc" selected>Highest rated<\/option>/);
  assert.deepEqual(cardIds(sorted),["high-vote","average","tied","low-vote","unrated","starter"]);

  page.select("rating",4);
  assert.deepEqual(cardIds(page.render()),["high-vote","average","tied","starter"]);
});

test("recipe cards and details show total time as hours and minutes",()=>{
  const cases=[[45,"45 min"],[60,"1 hr"],[61,"1 hr 1 min"],[120,"2 hr"],[150,"2 hr 30 min"],["180","3 hr"]];
  const recipes=cases.map(([cook_time],index)=>recipe(`timed-${index}`,{cook_time}));
  const before=plain(recipes);
  const page=dashboard(recipes);
  cases.forEach(([,label],index)=>{
    const item=recipes[index];
    assert.ok(page.api.card(item).includes(`<div class="card-meta"><span class="time-mention">${label}</span>`));
    assert.ok(page.detail(item.id).includes(`<span class="tag time-mention">${label}</span>`));
  });
  assert.deepEqual(recipes,before);
});

test("recipe time uses the saved estimate and displays advance waits separately",()=>{
  const marinated=recipe("marinated",{schema_version:5,cook_time:120,advance_prep:true,advance_prep_note:"Marinate for 24 hours.",steps:[
    {id:"marinade",action:"Mix the marinade.",duration_seconds:300},
    {id:"marinate",action:"Marinate for 24 hours.",timing:"advance-wait",duration_seconds:0},
    {id:"roast",action:"Roast until done.",duration_seconds:0}
  ]});
  const multiDay=recipe("multi-day",{schema_version:5,cook_time:30,advance_prep:true,advance_prep_note:"Leave for 3 days.",steps:[
    {id:"wait",action:"Leave for 3 days.",timing:"advance-wait",duration_seconds:0}
  ]});
  const legacy=recipe("legacy-wait",{cook_time:150,advance_prep:true,advance_prep_note:"Chill for 2 hours ahead."});
  const items=[marinated,multiDay,legacy];
  const before=plain(items);
  const page=dashboard(items);

  for(const [item,label] of [[marinated,"2 hr"],[multiDay,"30 min"],[legacy,"2 hr 30 min"]]) {
    const card=page.api.card(item);
    assert.match(card,/class="advance-prep-badge"/);
    assert.ok(card.includes(`<span class="time-mention">${label}</span>`));
    assert.ok(page.detail(item.id).includes(`<span class="tag time-mention">${label}</span>`));
  }
  assert.match(page.api.card(marinated),/title="Marinate for 24 hours."/);
  assert.match(page.detail(marinated.id),/Marinate for <span class="time-mention">24 hours<\/span>/);
  assert.match(page.detail(multiDay.id),/Leave for <span class="time-mention">3 days<\/span>/);
  page.select("time",60);
  assert.deepEqual(page.ids(),["multi-day"]);
  assert.deepEqual(items,before);
});

test("recipe cards show the Spicy icon and omit the retired Human icon",()=>{
  const {api}=dashboard();
  const marked=api.card(recipe("marked",{spicy:true,human:true}));
  assert.match(marked,/aria-label="Spicy"[^>]*>🌶️/);
  assert.doesNotMatch(marked,/Human-written or tested|👤/);
  const older=api.card(recipe("older",{spicy:"true",human:false}));
  assert.doesNotMatch(older,/recipe-card-markers|aria-label="(?:Spicy|Human-written or tested)"/);
});

test("advance-prep cards require an explicit toggle and escape their timing note",()=>{
  const {api}=dashboard();
  const marked=recipe("overnight",{advance_prep:true,advance_prep_note:'Marinate <overnight> "covered"'});
  const before=plain(marked);
  const html=api.card(marked);
  assert.match(html,/class="advance-prep-badge"[^>]*>.* Advanced prep<\/span>/);
  assert.match(html,/title="Marinate &lt;overnight&gt; &quot;covered&quot;"/);
  assert.match(api.advancePrepNotice(marked),/ Advanced prep<\/strong>/);
  assert.match(api.advancePrepNotice(marked),/Marinate &lt;<span class="time-mention">overnight<\/span>&gt;/);
  for(const advance_prep of [undefined,false,"true",1]) {
    const unmarked={...marked,advance_prep,steps:[{section:"Day before"}]};
    assert.doesNotMatch(api.card(unmarked),/advance-prep-badge/);
    assert.equal(api.advancePrepNotice(unmarked),"");
  }
  assert.deepEqual(marked,before);
});

test("recipe details collect ingredients by section and preserve row quantities",()=>{
  const {api}=dashboard();
  const original=recipe("sections",{ingredients:[
    {name:"Rice",quantity:"100 g",section:"Sauce <hot>"},
    {name:"Onion",quantity:"1",section:"Rice"},
    {name:"Garlic",quantity:"2 cloves",section:"Sauce <hot>"},
    {name:"Salt",quantity:"to taste"}
  ]});
  const before=plain(original);
  const html=api.ingredientRows(original,"metric",2);
  assert.deepEqual([...html.matchAll(/<h3>(.*?)<\/h3>/g)].map(match=>match[1]),["Sauce &lt;hot&gt;","Rice","Other ingredients"]);
  assert.deepEqual([...html.matchAll(/data-ingredient-index="(\d+)"/g)].map(match=>Number(match[1])),[0,2,1,3]);
  assert.match(html,/200 g/);
  assert.match(html,/4 cloves/);
  assert.deepEqual(original,before);
  const legacy=api.ingredientRows({...original,ingredients:[{name:"Rice",quantity:"100 g"}]},"original",1);
  assert.doesNotMatch(legacy,/recipe-ingredient-section|<h3>/);
});

test("recipe instructions and per-piece totals follow the current servings",()=>{
  const {api}=dashboard();
  const original=recipe("naan",{servings:14,plannedServings:4,ingredients:[],steps:[
    {action:"Divide into 14 balls and roll to 5 mm."},
    {action:"Cook the naan individually for 2 minutes.",duration_seconds:120}
  ]});
  const {html,instructions}=api.detailSteps(original);
  assert.match(html,/into 4 balls and roll to 5 mm/);
  assert.match(html,/4 × 2 min · 8 min total/);
  assert.equal(instructions[1]("original",1).time,"14 × 2 min · 28 min total");
  assert.match(original.steps[0].action,/14 balls/);
});

test("step section runs keep global numbering and repeat titles without moving steps",()=>{
  const {api}=dashboard();
  const original=recipe("steps",{ingredients:[],steps:[
    {section:"Day before",action:"Marinate",ingredient_ids:[]},
    {section:"Cook today",action:"Sear",ingredient_ids:[]},
    {section:"Cook today",action:"Rest",ingredient_ids:[]},
    {section:"Day before",action:"Written order <retained>",ingredient_ids:[]}
  ]});
  const before=plain(original);
  const {html}=api.detailSteps(original);
  assert.deepEqual([...html.matchAll(/<h3>(.*?)<\/h3>/g)].map(match=>match[1]),["Day before","Coook today","Day before"]);
  assert.deepEqual([...html.matchAll(/class="step-number">(\d+)/g)].map(match=>match[1]),["1","2","3","4"]);
  assert.ok(html.indexOf("Marinate")<html.indexOf("Sear"));
  assert.ok(html.indexOf("Rest")<html.indexOf("Written order &lt;retained&gt;"));
  assert.deepEqual(original,before);
});

test("recipe instructions highlight ingredient names and keep legacy step instructions readable",()=>{
  const {api}=dashboard();
  const original=recipe("mentions",{ingredients:[
    {id:"garlic-sauce",name:"Garlic",section:"Sauce"},
    {id:"garlic-topping",name:"Garlic",section:"Topping"},
    {id:"garlic-powder",name:"Garlic powder",section:"Sauce"},
    {name:"Salt"}
  ],steps:[
    {stage:"cook",action:"Stir in the garlic.\n<Keep stirring> and add salt.",ingredient_ids:["garlic-topping"],heat:"high",duration:2},
    {action:"Add garlic powder and salt.",ingredient_ids:[]},
    {action:"Simmer",ingredient_ids:["garlic-sauce"],heat:"low"},
    {stage:"cook",action:"Cook",ingredient_ids:["garlic-powder"]}
  ]});
  const {html,ingredientSteps}=api.detailSteps(original);
  assert.match(html,/Stir in the <span class="cook-ingredient-mention">garlic<\/span>\.\n&lt;Keep stirring&gt;/);
  assert.match(html,/recipe-step-duration">2 min/);
  assert.match(html,/Simmer <span class="cook-ingredient-mention">Garlic<\/span>/);
  assert.match(html,/Coook <span class="cook-ingredient-mention">Garlic powder<\/span>/);
  assert.doesNotMatch(html,/step-meta|high|low|>Coook</);
  assert.deepEqual(original.ingredients.map(item=>plain(ingredientSteps.get(item))),[[3],[1],[2,4],[1,2]]);
  const rows=api.ingredientRows(original,"original",1,ingredientSteps);
  assert.deepEqual([...rows.matchAll(/aria-controls="([^"]+)"/g)].map(match=>match[1]),
    ["recipe-step-3","recipe-step-2 recipe-step-4","recipe-step-1","recipe-step-1 recipe-step-2"]);
});

test("recipe details show timer minutes and seconds alongside step instructions",()=>{
  const {api}=dashboard();
  const original=recipe("timer-steps",{ingredients:[],steps:[
    {action:"Whisk",duration_seconds:30},
    {action:"Warm",duration_seconds:90},
    {action:"Let it rest",duration:2},
    {action:"Serve",duration_seconds:0,duration:5}
  ]});
  const {html}=api.detailSteps(original);
  assert.deepEqual([...html.matchAll(/class="recipe-step-duration">([^<]+)/g)].map(match=>match[1]),
    ["30 sec","1 min 30 sec","2 min"]);
});

test("recipe instructions highlight ingredient tags and permanent names but link only recipe ingredients",()=>{
  const {api}=dashboard();
  const steak={id:"sirloin",name:"Sirloin steak",tags:["Beef","steak"]};
  const chillies={id:"red-chilli",name:"Red chilli",tags:["Chilli"]};
  const original=recipe("seasoned-steak",{ingredients:[steak,chillies],steps:[
    {action:"Season the steaks with salt and pepper. Add chilli flakes to the pan.",ingredient_ids:["sirloin"]},
    {action:"Sear the beef. Add a pinch of saltiness-adjusting seasoning.",ingredient_ids:[]}
  ]});
  const {html,ingredientSteps}=api.detailSteps(original);
  assert.deepEqual([...html.matchAll(/class="cook-ingredient-mention">([^<]+)/g)].map(match=>match[1]),
    ["steaks","salt","pepper","chilli","beef"]);
  assert.deepEqual([...ingredientSteps.keys()],[steak,chillies]);
  assert.deepEqual(plain(ingredientSteps.get(steak)),[1,2]);
  assert.deepEqual(plain(ingredientSteps.get(chillies)),[1]);
});

test("recipe details show where a component is made and used without linking its raw inputs to the later step",()=>{
  const lemon={id:"lemon",name:"Lemon juice",quantity:"2 tbsp",tags:["lemon"]};
  const soy={id:"soy",name:"Soy sauce",quantity:"1 tbsp"};
  const rice={id:"rice",name:"Rice",quantity:"200 g"};
  const original=recipe("dressed-rice",{ingredients:[lemon,soy,rice],steps:[
    {
      section:"Prep",
      action:"Whisk the lemon juice and soy sauce to make Lemon & Soy Dressing. Set aside a bowl for the crispy topping.",
      ingredient_ids:["lemon","soy"],
      produces:{id:"dressing",name:"Lemon & Soy Dressing"},
      prepared_ids:["topping"]
    },
    {
      section:"Assembly",
      action:"Pour the Lemon & Soy Dressing over the rice.",
      ingredient_ids:["rice"],
      prepared_ids:["dressing"]
    },
    {section:"Assembly",action:"Make the crispy topping.",produces:{id:"topping",name:"Crispy topping"}}
  ]});
  const page=dashboard([original]);
  const html=page.detail(original.id);
  const visibleText=html.replace(/<[^>]*>/g,"").replace(/\s+/g," ");
  assert.match(visibleText,/Makes Lemon &amp; Soy Dressing/);
  assert.match(visibleText,/Uses Lemon &amp; Soy Dressing from step 1/);
  assert.doesNotMatch(visibleText,/Uses Crispy topping/);
  assert.equal([...html.matchAll(/class="cook-ingredient-mention">Lemon &amp; Soy Dressing<\/span>/g)].length,2);
  assert.match(html,/Set aside a bowl for the crispy topping\./);

  const {ingredientSteps}=page.api.detailSteps(original);
  assert.deepEqual([...ingredientSteps.keys()],[lemon,soy,rice]);
  assert.deepEqual(plain(ingredientSteps.get(lemon)),[1]);
  assert.deepEqual(plain(ingredientSteps.get(soy)),[1]);
  assert.deepEqual(plain(ingredientSteps.get(rice)),[2]);
  const rows=page.api.ingredientRows(original,"original",1,ingredientSteps);
  assert.doesNotMatch(rows,/Lemon &amp; Soy Dressing|Crispy topping/);
});

test("recipe details highlight Celsius temperatures and times throughout instructions and prep notes",()=>{
  const {api}=dashboard();
  const original=recipe("oven",{advance_prep:true,advance_prep_note:"Chill for 2 hours below 4°C.",
    ingredients:[{name:"Butter",quantity:"100 g",prep:"Soften for 15 minutes at 20°C or <22°C."}],
    steps:[{action:"Bake the butter pastry at 350°F for 1 hour 30 minutes. Cool it to 20–22°C.",ingredient_ids:["butter"]}]
  });
  const {html}=api.detailSteps(original);
  assert.match(html,/class="cook-ingredient-mention">butter<\/span>/);
  assert.match(html,/class="temperature-mention">177°C<\/span> for <span class="time-mention">1 hour 30 minutes<\/span>/);
  assert.match(html,/class="temperature-mention">20–22°C<\/span>/);
  const ingredients=api.ingredientRows(original,"original",1);
  assert.match(ingredients,/class="time-mention">15 minutes<\/span>/);
  assert.match(ingredients,/class="temperature-mention">20°C<\/span> or &lt;<span class="temperature-mention">22°C<\/span>/);
  const notice=api.advancePrepNotice(original);
  assert.match(notice,/class="time-mention">2 hours<\/span>/);
  assert.match(notice,/class="temperature-mention">4°C<\/span>/);
});

test("the detail unit switch converts temperatures in place and back without editing the recipe",()=>{
  const original=recipe("oven",{advance_prep:true,advance_prep_note:"Chill to 4°C overnight.",
    ingredients:[{name:"Butter",quantity:"100 g",prep:"Soften at 20°C."}],
    steps:[{action:"Bake the butter pastry at 180°C (350°F) for 30 minutes."}]
  });
  const before=plain(original);
  const page=dashboard([original]);
  const html=page.detail(original.id);
  assert.match(html,/id="recipe-unit-swap"[^>]*>Show imperial units/);
  assert.match(html,/class="temperature-mention">180°C<\/span>/);

  const instruction={};
  const prep={dataset:{prepIndex:"0"}};
  const advance=page.element("recipe-advance-prep-note");
  page.instructions.push(instruction);
  page.element("recipe-ingredient-list").querySelectorAll=selector=>selector==="[data-prep-index]"?[prep]:[];
  page.click("recipe-unit-swap");
  assert.match(instruction.innerHTML,/<span class="temperature-mention">350°F<\/span> for <span class="time-mention">30 minutes<\/span>/);
  assert.match(prep.innerHTML,/class="temperature-mention">68°F<\/span>/);
  assert.match(advance.innerHTML,/class="temperature-mention">39°F<\/span>/);

  page.click("recipe-unit-swap");
  assert.match(instruction.innerHTML,/class="temperature-mention">180°C<\/span>/);
  assert.match(prep.innerHTML,/class="temperature-mention">20°C<\/span>/);
  assert.match(advance.innerHTML,/class="temperature-mention">4°C<\/span>/);
  assert.deepEqual(original,before);
});

test("Dinner and Main recipes share one section, filter and both search names",()=>{
  const page=dashboard([
    recipe("curry",{category:"Dinner"}),
    recipe("pasta",{category:"Main"}),
    recipe("soup",{category:"Starter"})
  ]);
  assert.deepEqual(page.options("category").map(option=>option.value),["Main","Starter"]);
  assert.match(page.render(),/<h2 class="recipe-category-heading"[^>]*>Main<\/h2>/);
  assert.doesNotMatch(page.render(),/>Dinner<\/h2>/);
  for(const query of ["main","DINNER"]) {
    page.api.getFilter().search=query;
    assert.deepEqual(page.ids(),["curry","pasta"]);
  }
  page.api.getFilter().search="";
  page.select("category","Main");
  assert.deepEqual(page.ids(),["curry","pasta"]);
  page.api.getFilter().search="main curry";
  assert.deepEqual(page.ids(),["curry"]);
});

test("multiple categories form a union and dietary selections intersect that union",() => {
  const page = dashboard();
  page.select("category","dinner");
  page.select("category","Sauce");
  assert.deepEqual(page.ids(),["beef-dinner","vegan-dinner","vegan-sauce","vegetarian-dinner"]);
  page.select("meat","Vegetarian");
  assert.deepEqual(page.ids(),["vegan-dinner","vegan-sauce","vegetarian-dinner"]);
  page.select("category","Sauce",false);
  assert.deepEqual(page.ids(),["vegan-dinner","vegetarian-dinner"]);
});

test("vegetarian defaults to vegan too and each checkbox can then be removed independently",() => {
  const page = dashboard();
  page.select("meat","Vegetarian");
  assert.deepEqual(plain(page.api.getFilter().meat).sort(),["Vegan","Vegetarian"]);
  page.select("meat","Vegan",false);
  assert.deepEqual(page.ids(),["vegetarian-dinner"]);
  page.select("meat","Vegan");
  page.select("meat","Vegetarian",false);
  assert.deepEqual(plain(page.api.getFilter().meat),["Vegan"]);
  assert.deepEqual(page.ids(),["vegan-dinner","vegan-sauce"]);
  page.select("meat","Vegan",false);
  assert.equal(page.ids().length,samples().length);
});

test("vegan-only selections stay specific while vegetarian search finds both classifications",() => {
  const page = dashboard();
  page.select("meat","Vegan");
  assert.deepEqual(page.ids(),["vegan-dinner","vegan-sauce"]);
  page.select("meat","Vegan",false);
  page.api.getFilter().search = "vegetarian";
  assert.deepEqual(page.ids(),["vegan-dinner","vegan-sauce","vegetarian-dinner"]);
  page.api.getFilter().search = "vegan";
  assert.deepEqual(page.ids(),["vegan-dinner","vegan-sauce"]);
});

test("multiple cuisines match normalized aliases and combine with other groups",() => {
  const page = dashboard();
  page.select("cuisine","United States");
  page.select("cuisine","Italy");
  assert.deepEqual(page.ids(),["beef-dinner","vegan-sauce","vegetarian-dinner"]);
  page.select("category","Main");
  assert.deepEqual(page.ids(),["beef-dinner","vegetarian-dinner"]);
  page.select("cuisine","United States",false);
  assert.deepEqual(page.ids(),["vegetarian-dinner"]);
});

test("new numeric selections replace earlier inclusive maximum and minimum thresholds",() => {
  const page = dashboard();
  page.select("time",30);
  assert.deepEqual(page.ids(),["vegan-dinner","vegan-sauce","vegetarian-dinner"]);
  page.select("time",15);
  assert.deepEqual(page.ids(),["vegan-sauce"]);
  page.select("time",30);
  page.select("rating",4);
  page.select("rating",5);
  assert.deepEqual(page.ids(),["vegan-sauce"]);
  page.select("rating",4);
  page.select("pots",1);
  assert.deepEqual(page.ids(),["vegan-dinner","vegan-sauce","vegetarian-dinner"]);
  page.select("pots",0);
  assert.deepEqual(page.ids(),["vegan-sauce"]);
  for(const [key,value] of [["time","30"],["rating","4"],["pots","0"]]) {
    assert.deepEqual(plain(page.api.getFilter()[key]),[value]);
    const options=page.options(key);
    assert.ok(options.every(option=>option.type==="radio"));
    assert.deepEqual(options.filter(option=>option.checked).map(option=>option.value),[value]);
  }
});

test("quick picks share the full panel, which opens as a sheet only on mobile",()=>{
  for(const mobile of [false,true]) {
    const page=dashboard(samples(),undefined,{mobile});
    const html=page.render();
    assert.deepEqual([...html.matchAll(/<fieldset data-filter="(\w+)">/g)].map(m=>m[1]),
      ["category","time","rating","cuisine","meat","pots"]);
    assert.match(html,/<details class="sort-menu"><summary aria-label="Sort recipes"/);
    assert.match(html,/<select class="input recipe-search-mode" id="recipe-search-mode"/);
    assert.doesNotMatch(html,/id="pick-time"/);
    const panel=page.element("filter-panel");
    for(const [id,mode] of [["pick-meat","meat"],["toggle-filters","all"]]) {
      page.click(id);
      assert.equal(panel.open,true);
      assert.equal(panel.dataset.mode,mode);
      assert.equal(panel.modal,mobile&&mode==="all");
    }
    page.click("show-recipes");
    assert.equal(panel.open,false);
    page.click("pick-meat");
    page.click("pick-meat");
    assert.equal(panel.open,false);
  }
});

test("quick picks update the count and let each selected value be removed independently",()=>{
  const page=dashboard();
  page.render();
  page.click("pick-meat");
  const groups=page.element("recipe-filters");
  groups.fire("change",{target:{dataset:{filterOption:"meat"},value:"Vegetarian",checked:true}});
  const chips=page.element("filter-chips");
  assert.match(chips.innerHTML,/data-remove-filter="meat" value="Vegetarian"/);
  assert.match(chips.innerHTML,/data-remove-filter="meat" value="Vegan"/);
  assert.equal(page.element("filter-count").textContent," (1)");
  assert.equal(page.element("show-recipes").textContent,"Show 3 recipes");
  page.click("show-recipes");
  chips.fire("click",{target:{closest:()=>({dataset:{removeFilter:"meat"},value:"Vegan"})}});
  assert.deepEqual(cardIds(page.element("recipe-results").innerHTML),["vegetarian-dinner"]);
  assert.equal(page.element("show-recipes").textContent,"Show 1 recipe");
  page.click("toggle-filters");
  groups.fire("click",{target:{dataset:{clearFilter:"meat"}}});
  assert.equal(chips.innerHTML,"");
  assert.equal(page.element("clear-filters").hidden,true);
  assert.equal(page.element("show-recipes").textContent,"Show 5 recipes");
});

test("active filter chips describe inclusive thresholds",()=>{
  const page=dashboard();
  page.select("time",30);
  page.select("rating",4);
  page.select("pots",1);
  const html=page.render();
  assert.match(html,/aria-label="Remove Up to 30 minutes"/);
  assert.match(html,/aria-label="Remove At or above 4 stars"/);
  assert.match(html,/aria-label="Remove Up to 1 pot"/);
});

test("the one-hour filter label keeps the inclusive 60-minute threshold",()=>{
  const page=dashboard([59,60,61].map(cook_time=>recipe(`timed-${cook_time}`,{cook_time})));
  const menu=page.render().match(/data-filter="time">([\s\S]*?)<\/fieldset>/)[1];
  assert.match(menu,/aria-label="Up to 1 hour"[^>]*value="60"[^>]*>\s*<span>≤ 60 min<\/span>/);
  page.select("time",60);
  assert.match(page.render(),/aria-label="Remove Up to 1 hour"/);
  assert.deepEqual(page.options("time").filter(option=>option.checked),[{value:"60",type:"radio",checked:true}]);
  assert.deepEqual(page.ids(),["timed-59","timed-60"]);
});

test("recipes default to title order within each category and can sort by displayed cooking time",()=>{
  const page=dashboard([
    recipe("untimed",{cook_time:undefined}),
    recipe("slow-starter",{title:"Apple soup",category:"Starter",cook_time:30}),
    recipe("slow-dinner",{cook_time:90}),
    recipe("marinated",{cook_time:155,advance_prep:true,advance_prep_note:"Marinate for 2 hours"}),
    recipe("invalid",{cook_time:-5}),
    recipe("z-fast-dinner",{cook_time:"20"}),
    recipe("a-fast-dinner",{cook_time:20}),
    recipe("fast-starter",{title:"Zucchini salad",category:"Starter",cook_time:10}),
    recipe("no-cook",{cook_time:0})
  ]);
  const alphabetical=["a-fast-dinner","invalid","marinated","no-cook","slow-dinner","untimed","z-fast-dinner","slow-starter","fast-starter"];
  const shortestFirst=["no-cook","z-fast-dinner","a-fast-dinner","slow-dinner","marinated","untimed","invalid","fast-starter","slow-starter"];
  const app=page.element("app");
  const initial=page.render();
  assert.match(initial,/<option value="title-asc" selected>Alphabetical<\/option>/);
  assert.deepEqual(cardIds(initial),alphabetical);

  const sort=page.element("recipe-sort");
  sort.value="time-asc";
  sort.fire("change");
  assert.deepEqual(cardIds(app.innerHTML),shortestFirst);

  page.select("time",45);
  assert.deepEqual(cardIds(page.render()),["no-cook","z-fast-dinner","a-fast-dinner","fast-starter","slow-starter"]);
  page.click("clear-filters");
  assert.deepEqual(cardIds(page.element("recipe-results").innerHTML),shortestFirst);

  page.click("switch-layout");
  assert.match(app.innerHTML,/class="recipe-grid list"/);
  assert.match(app.innerHTML,/<option value="time-asc" selected>/);
  assert.deepEqual(cardIds(app.innerHTML),shortestFirst);

  sort.value="title-asc";
  sort.fire("change");
  assert.deepEqual(cardIds(app.innerHTML),alphabetical);
});

test("pot filters use recorded counts and skip unknown values",() => {
  const page=dashboard([
    recipe("cold soup",{pot_count:0}),recipe("stew",{pot_count:"4"}),
    recipe("big batch",{pot_count:125}),recipe("legacy recipe",{pot_count:null})
  ]);
  assert.deepEqual(page.options("pots").map(option=>option.value),["0","4","125"]);
  page.select("pots",4);
  assert.deepEqual(page.ids(),["cold soup","stew"]);
  page.select("pots",125);
  assert.deepEqual(page.ids(),["big batch","cold soup","stew"]);
});

test("recipe search finds titles using their saved or displayed spelling",()=>{
  const page=dashboard([recipe("cook-book",{title:"Cook's Cooking Book"}),recipe("cookbook",{title:"Cookbook"})]);
  assert.match(page.render(),/<h3>Coook&#039;s Coooking Boook<\/h3>/);
  for(const query of ["Cook's Cooking Book","Coook's Coooking Boook"]) {
    page.api.getFilter().search=query;
    assert.deepEqual(page.ids(),["cook-book"]);
  }
});

test("the dashboard counts all recipes across searches, filters, and catalog changes",()=>{
  const page=dashboard();
  page.select("category","Main");
  page.api.getFilter().search="fish";
  const filtered=page.render();
  assert.match(filtered,/No recipes made the cut/);
  assert.match(filtered,/<p class="recipe-count">5 recipes total<\/p>/);

  page.api.setRecipes([recipe("one")]);
  assert.match(page.render(),/<p class="recipe-count">1 recipe total<\/p>/);

  page.api.setRecipes([]);
  assert.match(page.render(),/<p class="recipe-count">0 recipes total<\/p>/);
});

test("typing updates the query immediately and refreshes results and filter options after a pause",()=>{
  const page=dashboard();
  page.select("category","Main");
  const initialDashboard=page.render();
  assert.match(initialDashboard,/id="recipe-search-status"/);
  const search=page.element("search");
  const status=page.element("recipe-search-status");
  const results=page.element("recipe-results");
  const menus=page.element("recipe-filters");
  const initialResults=results.innerHTML;
  const initialMenus=menus.innerHTML;

  for(const query of ["v","ve","veg","vega","vegan"]) {
    search.value=query;
    search.fire("input");
    assert.equal(page.api.getFilter().search,query);
    page.tick(75);
    assert.match(status.textContent,/Searching…/);
    assert.ok(!status.hidden);
    assert.equal(page.element("app").innerHTML,initialDashboard);
    assert.equal(results.innerHTML,initialResults);
    assert.equal(menus.innerHTML,initialMenus);
  }
  page.tick(125);
  assert.equal(page.pendingTimers(),0);
  assert.deepEqual(cardIds(results.innerHTML),["vegan-dinner"]);
  assert.match(status.textContent,/1 recipe found/);
  assert.match(status.textContent,/Name or ingredient/);
  assert.doesNotMatch(status.textContent,/Searching…/);
  assert.match(menus.innerHTML,/data-filter-option="cuisine" value="France"/);
  assert.doesNotMatch(menus.innerHTML,/data-filter-option="cuisine" value="Italy"/);

  search.value="veganx";
  search.fire("input");
  page.tick(200);
  assert.match(results.innerHTML,/No recipes made the cut/);
  assert.match(status.textContent,/0 recipes found/);

  search.value="beef";
  search.fire("input");
  search.value="";
  search.fire("input");
  assert.equal(page.pendingTimers(),0);
  assert.deepEqual(cardIds(results.innerHTML).sort(),["beef-dinner","vegan-dinner","vegetarian-dinner"]);
  assert.match(status.textContent,/3 recipes found/);
  assert.match(menus.innerHTML,/data-filter-option="cuisine" value="Italy"/);
});

test("Enter applies search immediately except while the keyboard is composing text",()=>{
  const page=dashboard();
  page.render();
  const search=page.element("search");
  const status=page.element("recipe-search-status");
  const results=page.element("recipe-results");
  search.value="vegan";
  search.fire("input");
  search.fire("keydown",{key:"Enter",preventDefault(){}});
  assert.equal(page.pendingTimers(),0);
  assert.deepEqual(cardIds(results.innerHTML).sort(),["vegan-dinner","vegan-sauce"]);
  assert.match(status.textContent,/2 recipes found/);

  search.fire("compositionstart");
  search.value="";
  search.fire("input",{isComposing:true});
  assert.deepEqual(cardIds(results.innerHTML).sort(),["vegan-dinner","vegan-sauce"]);
  search.value="fi";
  search.fire("input",{isComposing:true});
  search.fire("keydown",{key:"Enter",isComposing:true,preventDefault(){}});
  page.tick(250);
  assert.deepEqual(cardIds(results.innerHTML).sort(),["vegan-dinner","vegan-sauce"]);
  search.value="fish";
  search.fire("compositionend");
  page.tick(200);
  assert.deepEqual(cardIds(results.innerHTML),["fish-starter"]);
  assert.equal(page.api.getFilter().search,"fish");
  assert.match(status.textContent,/1 recipe found/);

  search.value="";
  search.fire("input");
  assert.equal(page.pendingTimers(),0);
  assert.equal(cardIds(results.innerHTML).length,5);
  assert.match(status.textContent,/Name or ingredient/);
  assert.doesNotMatch(status.textContent,/Searching…|found/);
});

test("a keyboard can keep a word composing without leaving results stuck or searching twice",()=>{
  const page=dashboard();
  page.render();
  const search=page.element("search");
  const status=page.element("recipe-search-status");
  const results=page.element("recipe-results");
  const attributes=new Map();
  results.setAttribute=(name,value)=>attributes.set(name,value);
  search.value="v";
  search.fire("input");
  search.fire("compositionstart");
  search.value="fish";
  search.fire("input",{isComposing:true});
  page.tick(250);
  assert.equal(attributes.get("aria-busy"),"true");
  assert.match(status.textContent,/Searching…/);
  page.tick(250);
  assert.equal(attributes.get("aria-busy"),"false");
  assert.deepEqual(cardIds(results.innerHTML),["fish-starter"]);
  assert.match(status.textContent,/1 recipe found/);
  search.fire("compositionend");
  search.fire("input");
  assert.equal(page.pendingTimers(),0);
  assert.doesNotMatch(status.textContent,/Searching…/);
});

test("narrowing and widening a search keeps matching cards and their photos mounted",()=>{
  const page=dashboard([recipe("beef"),recipe("pasta",{coverThumbnail:"https://cook.example/pasta.webp"})]);
  const html=page.render();
  const search=page.element("search");
  const results=page.element("recipe-results");
  const photo={src:"https://cook.example/pasta.webp"};
  const pasta={dataset:{id:"pasta"},photo};
  const beef={dataset:{id:"beef"},nextElementSibling:pasta,remove(){grid.children.shift();}};
  const grid={children:[beef,pasta],get firstElementChild(){return this.children[0];}};
  pasta.insertAdjacentHTML=(where,markup)=>{
    assert.equal(where,"beforebegin");
    assert.deepEqual(cardIds(markup),["beef"]);
    grid.children.unshift(beef);
  };
  const main={dataset:{id:"Main"},querySelector:selector=>selector===".recipe-grid"?grid:null};
  const groups={children:[main],firstElementChild:main};
  results.querySelector=selector=>selector===".recipe-groups"?groups:null;
  assert.match(html,/pasta\.webp/);
  for(const query of ["pa","pasta",""]) {
    search.value=query;
    search.fire("input");
    page.tick(200);
    assert.deepEqual(grid.children.map(el=>el.dataset.id),query?["pasta"]:["beef","pasta"]);
    assert.equal(grid.children.at(-1),pasta);
    assert.equal(pasta.photo,photo);
  }
});

test("a same-page catalog refresh keeps the focused field and the pending word",()=>{
  const page=dashboard([],{neonBackendUrl:"https://cookbook-api.neon.example"});
  page.api.setCatalogStatus("loading");
  const initial=page.render();
  const search=page.element("search");
  const status=page.element("recipe-search-status");
  const results=page.element("recipe-results");
  const headers=[];
  const insertAdjacentHTML=(where,html)=>{assert.equal(where,"beforebegin");headers.push(html);};
  const toolbar={insertAdjacentHTML,parentElement:{insertAdjacentHTML}};
  search.closest=selector=>selector===".recipe-search"?toolbar:null;
  page.document.activeElement=search;
  search.value="tom";
  search.fire("input");
  page.tick(200);
  assert.doesNotMatch(status.textContent,/0 recipes found/);
  search.fire("compositionstart");
  search.value="tomato";
  search.selectionStart=3;
  search.fire("input",{isComposing:true});
  page.api.setRecipes([recipe("tomato-soup"),recipe("tom-yum")]);
  page.api.setCatalogStatus("available");
  page.render();
  assert.equal(page.element("app").innerHTML,initial);
  assert.match(headers.join(""),/2 recipes total/);
  assert.equal(search.selectionStart,3);
  assert.equal(search.value,"tomato");
  assert.deepEqual(cardIds(results.innerHTML).sort(),["tom-yum","tomato-soup"]);
  assert.match(status.textContent,/Searching…/);
  search.fire("compositionend");
  page.tick(200);
  assert.deepEqual(cardIds(results.innerHTML),["tomato-soup"]);
  assert.match(status.textContent,/1 recipe found/);
});

test("a delayed search cannot update a dashboard that has been left",()=>{
  const page=dashboard();
  page.render();
  const search=page.element("search");
  const results=page.element("recipe-results");
  const before=results.innerHTML;
  search.value="vegan";
  search.fire("input");
  search.isConnected=false;
  page.tick(200);
  assert.equal(results.innerHTML,before);
});

test("changing collection, search mode or filters applies the pending search once",()=>{
  for(const [id,target,expected,mode] of [
    ["recipe-search-scope",{value:"approved"},["curry","tomato-soup"],/Name or ingredient/],
    ["recipe-search-mode",{value:"name"},["tomato-salad","tomato-soup"],/Name only/],
    ["recipe-search-mode",{value:"ingredient"},["curry"],/Ingredient only/],
    ["recipe-filters",{dataset:{filterOption:"meat"},value:"Beef",checked:true},["curry"],/Name or ingredient/]
  ]) {
    const page=dashboard([
      recipe("tomato-soup"),recipe("tomato-salad",{experimental:true}),
      recipe("curry",{meat_type:"Beef",ingredients:[{name:"tomato"}]}),recipe("bread")
    ]);
    page.render();
    const search=page.element("search");
    const status=page.element("recipe-search-status");
    search.value="tomato";
    search.fire("input");
    assert.match(status.textContent,/Searching…/);
    page.element(id).fire("change",{target});
    assert.equal(page.pendingTimers(),0);
    assert.deepEqual(cardIds(page.element("recipe-results").innerHTML).sort(),expected);
    assert.match(status.textContent,mode);
    assert.doesNotMatch(status.textContent,/Searching…/);
  }
});

test("available options follow both the search and the other active filter groups",() => {
  const page = dashboard();
  const values=key=>page.options(key).map(option=>option.value);
  assert.deepEqual(values("category"),["Main","Starter","Sauce"]);
  page.select("category","Main");
  page.api.getFilter().search="vegetarian";
  assert.deepEqual(page.ids(),["vegan-dinner","vegetarian-dinner"]);
  assert.deepEqual(values("cuisine"),["France","Italy"]);
  assert.deepEqual(values("category"),["Main","Sauce"]);
  assert.deepEqual(values("time"),["30","45","60"]);
  assert.deepEqual(values("rating"),["3","4"]);
  assert.deepEqual(values("pots"),["1","2","3"]);
  assert.deepEqual(values("meat"),["Vegetarian","Vegan"]);
  assert.ok(page.options("category").every(option=>option.type==="checkbox"));
});

test("a search that excludes a selected option keeps it available to clear",() => {
  const page = dashboard();
  page.select("cuisine","Italy");
  page.api.getFilter().search="vegan-sauce";
  assert.deepEqual(page.ids(),[]);
  assert.deepEqual(page.options("cuisine"),[
    {value:"Italy",type:"checkbox",checked:true},
    {value:"United States",type:"checkbox",checked:false}
  ]);
  assert.deepEqual(page.options("category"),[]);
  assert.match(page.render(),/No recipes made the cut/);
  page.select("cuisine","Italy",false);
  assert.deepEqual(page.ids(),["vegan-sauce"]);
  assert.deepEqual(page.options("cuisine").map(option=>option.value),["United States"]);
});

test("the clear filters control resets all selections while retaining the search",() => {
  const page = dashboard();
  page.select("category","Sauce");
  page.select("meat","Vegetarian");
  page.select("cuisine","United States");
  page.select("time",15);
  page.select("rating",5);
  page.select("pots",0);
  page.api.getFilter().search = "vegetarian";
  assert.deepEqual(page.ids(),["vegan-sauce"]);
  page.click("clear-filters");
  assert.equal(page.api.getFilter().search,"vegetarian");
  for(const key of ["category","meat","cuisine","time","rating","pots"]) {
    assert.deepEqual(plain(page.api.getFilter()[key]),[]);
  }
  assert.deepEqual(page.ids(),["vegan-dinner","vegan-sauce","vegetarian-dinner"]);
});

test("main Planner navigation opens the last planning page and defaults to the shopping list",()=>{
  const storage=new Map();
  const page=dashboard(undefined,undefined,{storage});
  for(const base of ["#","#/guest/st-lucia"]) {
    if(base!=="#") page.api.setGuestMode();
    for(const route of ["/planning","/shopping-list"]) {
      page.render(base+route);
      const shell=page.api.shell("");
      const main=shell.match(/<nav class="recipe-tabs"[^>]*>(.*?)<\/nav>/s)[1];
      assert.equal((main.match(/aria-current="page"/g)||[]).length,1);
      assert.ok(main.includes('href="'+base+'/shopping-list" data-nav="'+base+'/shopping-list" aria-current="page"'));
      assert.match(main,/<\/svg>Planner<\/a>/);
      assert.equal(main.includes("Experimental"),base==="#");
      assert.doesNotMatch(shell,/<button[^>]+data-nav="[^"]*\/planning"/);
    }
  }
  storage.set("lecoookboook.planner-page","planning");
  page.location.hash="#/shopping-list";
  const expected=page.api.shell("").includes('href="#/guest/st-lucia/planning"')
    ? 'href="#/guest/st-lucia/planning" data-nav="#/guest/st-lucia/planning"'
    : 'href="#/planning" data-nav="#/planning"';
  assert.ok(page.api.shell("").includes(expected));
});

test("recipe tabs group shared status and personal favourites independently",()=>{
  const page=dashboard([
    recipe("apple"),
    recipe("bread",{category:"Bread",experimental:true}),
    recipe("carrot",{experimental:false})
  ]);

  const family=page.render();
  assert.match(family,/href="#\/"[^>]+aria-current="page"><svg[^>]+aria-hidden="true">.*?<\/svg>Recipes<\/a>/);
  assert.doesNotMatch(family,/favourites-only/);
  assert.deepEqual(cardIds(family),["apple","carrot"]);
  assert.match(family,/2 recipes total/);
  assert.match(page.render("#/favourites"),/Tap the heart on a recipe/);
  const experimental=page.render("#/experimental");
  assert.match(experimental,/href="#\/experimental"[^>]+aria-current="page"><svg[^>]+aria-hidden="true">.*?<\/svg>Experimental<\/a>/);
  assert.deepEqual(cardIds(experimental),["bread"]);

  page.render("#/");
  page.toggleFavourite("carrot");
  assert.match(page.detail("carrot"),/data-favourite-recipe="carrot"[^>]*aria-pressed="true"/);
  page.toggleFavourite("bread",{detail:true});

  const favourites=page.render("#/favourites");
  assert.match(favourites,/href="#\/favourites"[^>]+aria-current="page"><svg[^>]+aria-hidden="true">.*?<\/svg>Favourites<\/a>/);
  assert.match(favourites,/class="card-experimental">Experimental<\/span>/);
  assert.doesNotMatch(favourites,/value="favourites-first"/);
  assert.deepEqual(page.ids(),["bread","carrot"]);
  const search=page.element("search");
  search.value="carrot";
  search.fire("input");
  page.tick(200);
  assert.deepEqual(cardIds(page.element("recipe-results").innerHTML),["carrot"]);
  page.toggleFavourite("carrot");
  assert.match(page.render(),/No recipes made the cut/);
  search.value="";
  search.fire("input");
  assert.deepEqual(page.ids(),["bread"]);
  assert.match(page.render("#/"),/data-favourite-recipe="carrot"[^>]*aria-pressed="false"/);
});

test("Name only matches the displayed spelling without reading ingredients",()=>{
  let reads=0;
  const book=recipe("book",{title:"Cook Book"});
  Object.defineProperty(book,"ingredients",{get(){reads++;return [{name:"Sage"}];}});
  const page=dashboard([book]);
  page.render();
  const mode=page.element("recipe-search-mode");
  mode.value="name";
  mode.fire("change");
  page.api.getFilter().search="coook boook";
  assert.deepEqual(page.ids(),["book"]);
  assert.equal(reads,0);
  page.api.getFilter().search="sage";
  mode.value="ingredient";
  mode.fire("change");
  assert.deepEqual(page.ids(),["book"]);
  const first=reads;
  assert.ok(first>0);
  page.api.getFilter().search="sa";
  assert.deepEqual(page.ids(),["book"]);
  assert.equal(reads,first);
  page.api.setRecipes([recipe("book",{ingredients:[{name:"Thyme"}]})]);
  assert.deepEqual(page.ids(),[]);
});

test("a retained Experimental card gains and loses its badge in mixed search",()=>{
  const page=dashboard([recipe("soup",{experimental:true})]);
  assert.doesNotMatch(page.render("#/experimental"),/class="card-experimental"/);
  let badge=null;
  const meta={insertAdjacentHTML(position,markup){
    assert.match(markup,/class="card-experimental">Experimental/);
    badge={remove(){badge=null;}};
  }};
  const card={dataset:{id:"soup"},querySelector:selector=>selector===".card-meta"?meta:badge};
  const grid={children:[card],firstElementChild:card};
  const group={dataset:{id:"Main"},querySelector:()=>grid};
  const groups={children:[group],firstElementChild:group};
  const results=page.element("recipe-results");
  results.querySelector=selector=>selector===".recipe-groups"?groups:null;
  const search=page.element("search");
  for(const query of ["s","soup",""]) {
    search.value=query;
    search.fire("input");
    page.tick(200);
    assert.equal(Boolean(badge),Boolean(query));
  }
});

test("manual search collection scope works from Recipes and Experimental",()=>{
  const page=dashboard([
    recipe("family-soup",{title:"Tomato soup",meat_type:"Vegetarian"}),
    recipe("test-soup",{title:"Tomato soup experimental",experimental:true,meat_type:"Vegetarian"}),
    recipe("other",{title:"Carrot salad"})
  ]);
  page.api.getFilter().search="tomato";
  assert.deepEqual(page.ids(),["family-soup","test-soup"]);
  assert.match(page.render(),/class="card-experimental">Experimental/);

  page.select("meat","Vegetarian");
  assert.deepEqual(page.ids(),["family-soup","test-soup"]);

  assert.deepEqual(cardIds(page.render("#/experimental")),["family-soup","test-soup"]);
  const scope=page.element("recipe-search-scope");
  scope.value="approved";
  scope.fire("change");
  assert.deepEqual(page.ids(),["family-soup"]);
  scope.value="experimental";
  scope.fire("change");
  assert.deepEqual(page.ids(),["test-soup"]);
});

test("Favourites first sorts both shared collections",()=>{
  const page=dashboard([
    recipe("apple"),recipe("carrot"),
    recipe("bread",{experimental:true}),recipe("rice",{experimental:true})
  ]);
  page.toggleFavourite("carrot");
  page.render("#/experimental");
  page.toggleFavourite("rice");
  const sort=page.element("recipe-sort");
  sort.value="favourites-first";
  sort.fire("change");

  assert.deepEqual(cardIds(page.render()),["rice","bread"]);
  assert.deepEqual(cardIds(page.render("#/")),["carrot","apple"]);
  page.toggleFavourite("apple");
  assert.deepEqual(cardIds(page.element("app").innerHTML),["apple","carrot"]);
  assert.match(page.render("#/favourites"),/value="title-asc" selected/);
  assert.match(page.render("#/"),/value="favourites-first" selected/);
});

test("back from a recipe restores its originating tab or opens its status collection",()=>{
  const page=dashboard([recipe("bread",{experimental:true})]);
  for(const fromRecipeList of ["#/favourites","#/experimental",true,"#/planning"]) {
    page.location.hash="#/recipe/bread";
    page.history.state={fromRecipeList};
    page.detail("bread");
    if(fromRecipeList==="#/planning") assert.match(page.element("app").innerHTML,/Back to week planner/);
    page.click("back-detail");
  }
  assert.equal(page.history.returns,4);

  page.history.state=null;
  page.detail("bread");
  page.click("back-detail");
  assert.equal(page.location.hash,"#/experimental");
});

test("old custom categories appear with the uncategorized recipes",() => {
  const category = 'Family & "friends" <favourites>';
  const page = dashboard([recipe("custom",{category}),recipe("legacy",{category:undefined})]);
  const html = page.render();
  assert.match(html,/<h2 class="recipe-category-heading"[^>]*>Uncategorized<\/h2>/);
  assert.doesNotMatch(html,/Family &amp; &quot;friends&quot;/);
  page.select("category","Uncategorized");
  assert.deepEqual(page.ids(),["custom","legacy"]);
});

test("the dashboard and recipe page use the same cropped cover when available",()=>{
  const entry=recipe("soup",{coverThumbnail:"https://photos.example/cover.webp",image_paths:["https://photos.example/full.webp"]});
  const linked=recipe("bread",{image_paths:["https://photos.example/bread.jpg"]});
  const page=dashboard([entry,linked],{neonBackendUrl:"https://cookbook-api.neon.example"});
  const home=page.render();
  assert.match(home,/src="https:\/\/photos\.example\/cover\.webp"[^>]+width="384" height="288" loading="lazy"/);
  assert.doesNotMatch(home,/full\.webp/);
  assert.match(home,/src="https:\/\/photos\.example\/bread\.jpg"[^>]+loading="lazy"/);
  const detail=page.detail("soup");
  assert.match(detail,/src="https:\/\/photos\.example\/cover\.webp"[^>]+width="384" height="288">/);
  assert.doesNotMatch(detail,/full\.webp/);
  assert.match(page.detail("bread"),/src="https:\/\/photos\.example\/bread\.jpg"[^>]*>/);
});

test("signed-out favourites keep the original browser key available to the recovery build",()=>{
  const legacyGuestFavouritesScope="https://script.google.com/macros/s/test-deployment/exec";
  const legacyKey=`lecoookboook.favourites.v1.${JSON.stringify([legacyGuestFavouritesScope,null])}`;
  const storage=new Map([[legacyKey,JSON.stringify({soup:true})]]);
  const entries=[recipe("soup"),recipe("bread")];
  const neon=dashboard(entries,{
    neonBackendUrl:"https://cookbook-api.neon.example",legacyGuestFavouritesScope
  },{storage});
  assert.match(neon.render(),/data-favourite-recipe="soup"[^>]+aria-pressed="true"/);
  neon.toggleFavourite("soup");
  neon.toggleFavourite("bread");
  assert.deepEqual(JSON.parse(storage.get(legacyKey)),{bread:true});
  const separate=dashboard(entries,{neonBackendUrl:"https://preview-api.neon.example"},{storage});
  assert.match(separate.render(),/data-favourite-recipe="bread"[^>]+aria-pressed="false"/);
});

test("recipe details point from a wait to the optional work and back to the minimum window",()=>{
  const {api}=dashboard();
  const {html}=api.detailSteps(recipe("pasta",{schema_version:5,steps:[
    {id:"boil",action:"Boil the pasta.",duration_seconds:600,timing:"hands-off"},
    {id:"drain",action:"Drain the pasta.",duration_seconds:0},
    {id:"fry",action:"Fry the onions.",duration_seconds:120,after:[],meanwhile:{step_id:"boil",minimum_seconds:300}}
  ]}));
  assert.match(html,/Start this timer to work on step 3/);
  assert.match(html,/Meanwhile during step 1 with at least 5 min left/);
});

test("ingredient terms match names and tags, while ! excludes only listed ingredients", () => {
  const page=dashboard([
    recipe("cookies",{ingredients:[{name:"Brown sugar"},{name:"Oats"}]}),
    recipe("sugar-free",{ingredients:[{name:"Oats"},{name:"Cacao",tags:["chocolate"]}]}),
    recipe("rice",{ingredients:[{name:"White sugar"}]})
  ]);
  const search=query=>{page.api.getFilter().search=query; return page.ids();};
  assert.deepEqual(search("SUGAR"),["cookies","rice","sugar-free"]);
  assert.deepEqual(search("!sugar"),["sugar-free"]);
  assert.deepEqual(search("oats !sugar"),["sugar-free"]);
  assert.deepEqual(search('!"brown sugar" !chocolate'),["rice"]);
  assert.deepEqual(search("oats chocolate"),["sugar-free"]);
});
