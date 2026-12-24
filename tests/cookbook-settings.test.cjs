const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const inventorySource = readFileSync(join(__dirname,"..","frontend","inventory.js"),"utf8");
const settingsSource = readFileSync(join(__dirname,"..","frontend","cookbookSettings.js"),"utf8");
const personalKey = "lecoookboook.settings.v1";
const firstCookbook = "https://family-a.example";
const secondCookbook = "https://family-b.example";
const plain = value => JSON.parse(JSON.stringify(value));

function cookbook({storage = new Map(),backend = firstCookbook} = {}) {
  const control = {failWrite:false,failRead:false};
  const writes = [];
  const window = {LECOOOKBOOOK_CONFIG:{neonBackendUrl:backend}};
  const localStorage = {
    getItem:key => { if(control.failRead) throw Error("Denied"); return storage.get(key) ?? null; },
    setItem:(key,value) => { if(control.failWrite) throw Error("Quota exceeded"); storage.set(key,value); writes.push(key); }
  };
  const api = runInNewContext(`${inventorySource}\n${settingsSource}\n({settings:CookbookSettings,inventory:Inventory});`,{localStorage,window,Intl});
  return {...api,storage,writes,control,window};
}

test("shared defaults use meat type colors and leave device preferences intact",() => {
  const personal = JSON.stringify({theme:"dark",defaultServings:6,defaultUnitSystem:"imperial",backgroundSaturation:0,backgroundOpacity:0,backgroundFile:"christmas.png",originColors:{USA:"#123456"}});
  const storage = new Map([[personalKey,personal]]);
  const {settings,inventory,writes} = cookbook({storage});
  const value = settings.get();
  assert.deepEqual(plain(value.categories),["Dinner","Breakfast","Starter","Dessert","Drink","Sauce","Bread and Toppings"]);
  assert.equal(value.schema_version,1);
  assert.equal(value.maxPotCount,undefined);
  assert.deepEqual(plain(value.meatTypeColors),{Poultry:"#B45309",Beef:"#B91C1C",Pork:"#BE185D",Fish:"#0369A1",Vegetarian:"#4D7C0F",Vegan:"#047857"});
  assert.equal(Object.hasOwn(value,"originColors"),false);
  assert.equal(value.theme,undefined);
  assert.equal(value.defaultServings,undefined);
  assert.equal(value.defaultUnitSystem,undefined);
  assert.equal(value.backgroundSaturation,undefined);
  assert.equal(value.backgroundOpacity,undefined);
  assert.equal(value.backgroundFile,undefined);
  assert.equal(inventory.getSettings().backgroundSaturation,0);
  assert.equal(inventory.getSettings().backgroundOpacity,0);
  assert.equal(inventory.getSettings().backgroundFile,"christmas.png");
  assert.equal(storage.get(personalKey),personal);
  assert.deepEqual(writes,[]);
});

test("signed-out favourites survive reloads and stay separate by cookbook",() => {
  const {inventory,storage} = cookbook();
  inventory.saveDeviceFavourite(firstCookbook,null,"guest-recipe",true);
  inventory.saveDeviceFavourite(firstCookbook,null,"__proto__",true);
  inventory.saveDeviceFavourite(firstCookbook,null,"soup",true);
  inventory.saveDeviceFavourite(firstCookbook,null,"soup",false);
  inventory.saveDeviceFavourite(secondCookbook,null,"other-recipe",true);

  const refreshed = cookbook({storage}).inventory;
  assert.deepEqual(plain(refreshed.deviceFavouriteRecipes(firstCookbook,null)),{
    "guest-recipe":true,["__proto__"]:true
  });
  assert.deepEqual(plain(refreshed.deviceFavouriteRecipes(secondCookbook,null)),{"other-recipe":true});
});

test("settings are cached independently by cookbook and returned snapshots are isolated",() => {
  const {settings,window,storage} = cookbook();
  const firstKey = settings.cacheKey();
  settings.set({...settings.get(),categories:["Lunch"]});
  const snapshot = settings.get();
  snapshot.categories.push("Changed outside the store");
  snapshot.meatTypeColors.Poultry = "#000000";
  assert.deepEqual(plain(settings.get().categories),["Lunch"]);
  assert.equal(settings.get().meatTypeColors.Poultry,"#B45309");
  window.LECOOOKBOOOK_CONFIG.neonBackendUrl = secondCookbook;
  assert.notEqual(settings.cacheKey(),firstKey);
  assert.ok(settings.get().categories.includes("Dinner"));
  settings.set({...settings.get(),categories:["Supper"]});
  window.LECOOOKBOOOK_CONFIG.neonBackendUrl = firstCookbook;
  assert.deepEqual(plain(settings.get().categories),["Lunch"]);
  assert.deepEqual(plain(cookbook({storage,backend:secondCookbook}).settings.get().categories),["Supper"]);
});

test("normalization validates shared data, preserves unknown globals, and excludes personal fields",() => {
  const {settings} = cookbook();
  const normalized = settings.normalize({schema_version:1,categories:[" dinner ","DINNER","Lunch","uncategorized"],meatTypeColors:{Fish:"#abcdef"},maxPotCount:5,futureSetting:{enabled:true},theme:"dark",recipeServingCounts:{pasta:8},backgroundSaturation:0,backgroundOpacity:0,backgroundFile:"easter.png",cookingTextColors:{dark:{ingredients:"#fefefe"}},permanentIngredients:["Salt"],favouriteRecipes:{soup:true}});
  assert.deepEqual(plain(normalized.categories),["dinner","Lunch"]);
  assert.equal(normalized.meatTypeColors.Fish,"#ABCDEF");
  assert.equal(normalized.meatTypeColors.Vegan,"#047857");
  assert.deepEqual(plain(normalized.futureSetting),{enabled:true});
  assert.equal(normalized.maxPotCount,undefined);
  assert.equal(normalized.theme,undefined);
  assert.equal(normalized.recipeServingCounts,undefined);
  assert.equal(normalized.backgroundSaturation,undefined);
  assert.equal(normalized.favouriteRecipes,undefined);
  assert.equal(normalized.backgroundOpacity,undefined);
  assert.equal(normalized.backgroundFile,undefined);
  assert.equal(normalized.cookingTextColors,undefined);
  assert.equal(normalized.permanentIngredients,undefined);
  for(const categories of [["A/B"],["A\\B"],["A／B"],["A＼B"],["A\nB"],[""],["a".repeat(81)],"Dinner"]) {
    assert.throws(() => settings.normalize({categories}),/Category|categories/);
  }
  for(const meatTypeColors of [null,[],{Beef:"red"},{Fish:"#123"},{Italy:"#123456"}]) {
    assert.throws(() => settings.normalize({meatTypeColors}),/hex color/);
  }
  assert.throws(() => settings.normalize({schema_version:2}),/not supported/);
  assert.throws(() => settings.normalize(null),/JSON object/);
});

test("cached cookbook settings retain categories and use the new palette with obsolete fields",() => {
  const {settings,storage} = cookbook();
  storage.set(settings.cacheKey(),JSON.stringify({schema_version:1,categories:["Lunch"],originColors:{France:"#112233"},maxPotCount:"invalid"}));
  const cached=settings.get();
  assert.deepEqual(plain(cached.categories),["Lunch"]);
  assert.deepEqual(plain(cached.meatTypeColors),plain(settings.defaults().meatTypeColors));
  assert.equal(Object.hasOwn(cached,"originColors"),false);
  assert.equal(Object.hasOwn(cached,"maxPotCount"),false);
  settings.set(cached);
  assert.equal(Object.hasOwn(JSON.parse(storage.get(settings.cacheKey())),"maxPotCount"),false);
});

test("category lists retain old custom labels and give uncategorized recipes an explicit fallback",() => {
  const {settings} = cookbook();
  settings.set({...settings.get(),categories:["Dinner","Lunch"]});
  assert.equal(settings.categoryName(" dinner "),"Dinner");
  assert.equal(settings.categoryName(undefined),"Uncategorized");
  assert.equal(settings.categoryName("   "),"Uncategorized");
  assert.equal(settings.categoryName("Family favourites"),"Family favourites");
  assert.deepEqual(plain(settings.categories([{category:"DINNER"},{category:"Family favourites"},{category:"family favourites"},{}])),["Dinner","Lunch","Family favourites","Uncategorized"]);
});

test("cached Bread categories and existing recipes use Bread and Toppings",() => {
  const {settings,storage} = cookbook();
  storage.set(settings.cacheKey(),JSON.stringify({schema_version:1,categories:["Sauce"," bread ","Bread and Toppings","Picnic"]}));
  assert.deepEqual(plain(settings.get().categories),["Sauce","Bread and Toppings","Picnic"]);
  const recipe = {category:"BREAD"};
  assert.equal(settings.normalizeRecipe(recipe).category,"Bread and Toppings");
  assert.deepEqual(plain(settings.categories([recipe])),["Sauce","Bread and Toppings","Picnic","Uncategorized"]);
});

test("recipe normalization keeps IDs, photos, authors and future fields across legacy upgrades",() => {
  const {settings} = cookbook();
  const original = {id:"curry",title:"Curry",author:"alice",image_paths:["photo.webp"],ingredients:[{id:"onion",name:"Onion",quantity:"2",futureIngredientFlag:true}],steps:[{action:"Cook",ingredient_ids:["onion"]}],futureRecipeField:{source:"family"}};
  const normalized = settings.normalizeRecipe(original);
  assert.equal(normalized.schema_version,3);
  assert.equal(normalized.category,"Uncategorized");
  const {schema_version,category,...retained} = plain(normalized);
  assert.deepEqual(retained,original);
  normalized.ingredients[0].name = "Changed copy";
  assert.equal(original.ingredients[0].name,"Onion");
  assert.equal(original.category,undefined);
  assert.equal(settings.normalizeRecipe({...original,schema_version:7,category:"dinner"}).schema_version,7);
  assert.equal(settings.normalizeRecipe({...original,category:"dinner"}).category,"Dinner");
});

test("recipe schema upgrades preserve section and advance metadata without changing storage or future fields",()=>{
  const {settings,writes}=cookbook();
  const original={id:"overnight",schema_version:2,advance_prep:true,advance_prep_note:"Rest overnight.",
    ingredients:[{id:"dough",name:"Flour",quantity:"500 g",section:"Dough",extension:{source:"family"}}],
    steps:[{section:"Day before",action:"Mix and leave overnight.",extension:{version:9}}],
    section_extension:{order:["Day before","Cooking"]}
  };
  const before=plain(original);
  const result=settings.normalizeRecipe(original);
  assert.equal(result.schema_version,3);
  const {schema_version,category,...retained}=plain(result);
  const {schema_version:oldVersion,...expected}=before;
  assert.deepEqual(retained,expected);
  assert.deepEqual(writes,[]);
  result.ingredients[0].section="Changed copy";
  result.section_extension.order.push("Finish");
  assert.deepEqual(original,before);
  assert.equal(settings.normalizeRecipe({...original,schema_version:8}).schema_version,8);
  const legacySection={...original,ingredients:[{name:"Flour",section:{future_kind:"nested"}}]};
  assert.deepEqual(plain(settings.normalizeRecipe(legacySection).ingredients[0].section),{future_kind:"nested"});
});

test("failed writes and unsupported cached versions do not replace saved user data",() => {
  const {settings,control,storage} = cookbook();
  settings.set({...settings.get(),categories:["Lunch"]});
  const before = storage.get(settings.cacheKey());
  control.failWrite = true;
  assert.throws(() => settings.set({...settings.get(),categories:["Supper"]}),/Quota exceeded/);
  assert.deepEqual(plain(settings.get().categories),["Lunch"]);
  assert.equal(storage.get(settings.cacheKey()),before);
  const future = JSON.stringify({schema_version:9,categories:["Future"]});
  storage.set(settings.cacheKey(),future);
  const loaded = cookbook({storage}).settings;
  assert.ok(loaded.get().categories.includes("Dinner"));
  assert.equal(storage.get(loaded.cacheKey()),future);
  assert.throws(() => loaded.replace(JSON.parse(future)),/not supported/);
  assert.equal(storage.get(loaded.cacheKey()),future);
});
