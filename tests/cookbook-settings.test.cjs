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
const fixedCategories = ["Main","Starter","Dessert","Sauce","Breakfast","Bread and Toppings","Drinks","Uncategorized"];
const plain = value => JSON.parse(JSON.stringify(value));

function cookbook({storage = new Map()} = {}) {
  const writes = [];
  const localStorage = {
    getItem:key => storage.get(key) ?? null,
    setItem:(key,value) => { storage.set(key,value); writes.push(key); }
  };
  const api = runInNewContext(`${inventorySource}\n${settingsSource}\n({settings:CookbookSettings,inventory:Inventory});`,{localStorage,Intl});
  return {...api,storage,writes};
}

test("reading fixed classifications leaves saved device preferences intact",() => {
  const personal = JSON.stringify({theme:"dark",defaultServings:6,defaultUnitSystem:"imperial",backgroundSaturation:0,backgroundOpacity:0,backgroundFile:"christmas.png"});
  const storage = new Map([[personalKey,personal]]);
  const {settings,inventory,writes} = cookbook({storage});
  assert.deepEqual(plain(settings.categories()),fixedCategories);
  assert.deepEqual(plain(settings.meatTypes),["Poultry","Beef","Pork","Fish","Vegetarian","Vegan"]);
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

test("the category list stays fixed and unknown recipe labels fall back to Uncategorized",() => {
  const {settings} = cookbook();
  settings.categories().push("Picnic");
  assert.deepEqual(plain(settings.categories()),fixedCategories);
  assert.equal(settings.categoryName(" main "),"Main");
  assert.equal(settings.categoryName(" starter "),"Starter");
  assert.equal(settings.categoryName(undefined),"Uncategorized");
  assert.equal(settings.categoryName("   "),"Uncategorized");
  assert.equal(settings.categoryName("Family favourites"),"Uncategorized");
  const legacy = {category:"Lunch"};
  assert.equal(settings.normalizeRecipe(legacy).category,"Uncategorized");
  assert.equal(legacy.category,"Lunch");
});

test("existing recipes use the current names for Dinner, Bread and Drink",() => {
  const {settings} = cookbook();
  assert.equal(settings.normalizeRecipe({category:" dinner "}).category,"Main");
  assert.equal(settings.normalizeRecipe({category:"BREAD"}).category,"Bread and Toppings");
  assert.equal(settings.normalizeRecipe({category:"Drink"}).category,"Drinks");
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
  const main=settings.normalizeRecipe({...original,schema_version:7,category:"Dinner"});
  assert.equal(main.schema_version,7);
  assert.equal(main.category,"Main");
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
