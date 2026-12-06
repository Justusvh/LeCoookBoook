const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const key = "lecoookboook.pantry.v1";
const sources = ["inventory.js","recipeUnits.js"].map(file=>readFileSync(join(__dirname,"..",file),"utf8"));

function openPantry(storage=new Map()) {
  const localStorage = {
    getItem:key=>storage.get(key)??null,
    setItem:(key,value)=>storage.set(key,value)
  };
  return runInNewContext(sources.join("\n")+"\nInventory;", {localStorage,navigator:{userAgent:"test"}});
}

test("migrates the existing browser pantry and keeps cook history after any change",()=>{
  const storage=new Map([[key,JSON.stringify({
    user_id:"original-device",
    owned_ingredients:["onion","garlic","onion","my-spice"],
    cooked_history:["seed-chicken-curry"]
  })]]);
  const pantry=openPantry(storage);

  assert.equal(pantry.getPantry().items.length,3);
  assert.equal(pantry.getPantry().items[0].name,"Onion");
  assert.equal(pantry.getPantry().items[0].quantity,null);
  assert.equal(pantry.getPantry().items[1].unit,"clove");
  assert.equal(pantry.getPantry().items[2].name,"My spice");
  pantry.updatePantryItem("garlic",{quantity:2});
  pantry.removePantryItem("my-spice");

  const saved=JSON.parse(storage.get(key));
  assert.equal(saved.user_id,"original-device");
  assert.deepEqual(saved.cooked_history,["seed-chicken-curry"]);
  assert.deepEqual(saved.owned_ingredients,["onion","garlic"]);
  assert.equal(openPantry(storage).getPantry().items[1].quantity,2);
});

test("items can be added, changed, and removed immediately without duplicate aliases",()=>{
  const storage=new Map();
  const pantry=openPantry(storage);
  assert.equal(pantry.ingredientInfo("ALL-PURPOSE flour").unit,"g");
  assert.equal(pantry.ingredientInfo("Boneless Chicken Thighs").unit,"each");
  assert.equal(pantry.ingredientInfo("milk").unit,"ml");
  assert.equal(pantry.ingredientInfo("onions").unit,"each");

  const onion=pantry.addPantryItem("Onions",{quantity:"1"});
  assert.equal(onion.id,"onion");
  assert.equal(pantry.addPantryItem(" onion ").quantity,1);
  assert.equal(pantry.getPantry().items.length,1);
  const custom=pantry.addPantryItem("  Miso   Paste ",{category:"other",unit:"tbsp",quantity:"2,5"});
  assert.equal(custom.name,"Miso Paste");
  assert.equal(custom.quantity,2.5);
  assert.equal(openPantry(storage).getPantry().items[1].quantity,2.5);

  assert.throws(()=>pantry.updatePantryItem(custom.id,{quantity:-1}),/zero or a positive amount/);
  pantry.updatePantryItem(custom.id,{quantity:null});
  assert.equal(openPantry(storage).getPantry().items[1].quantity,null);
  pantry.removePantryItem(onion.id);
  pantry.removePantryItem(custom.id);
  assert.equal(openPantry(storage).getPantry().items.length,0);
});

test("remembered empty items preserve their details across reload and restock",()=>{
  const storage=new Map();
  const pantry=openPantry(storage);
  const oil=pantry.addPantryItem("Olive oil",{category:"other",unit:"tbsp",quantity:2});
  pantry.markPantryOutOfStock(oil.id);
  const restored=openPantry(storage);
  assert.equal(restored.getPantry().items[0].quantity,0);
  assert.equal(restored.getPantry().owned_ingredients.length,0);
  assert.equal(restored.isOwned("olive oil"),false);
  const status=restored.pantryStatus({name:"Olive oil",quantity:"1 tbsp"});
  assert.equal(status.status,"missing");
  assert.equal(status.item.id,oil.id);

  const stocked=restored.markPantryOnHand("olive oil");
  assert.equal(stocked.quantity,null);
  assert.equal(stocked.unit,"tbsp");
  assert.equal(stocked.category,"other");
  assert.equal(restored.isOwned("Olive Oil"),true);
  assert.equal(restored.getPantry().items.length,1);
  restored.removePantryItem(oil.id);
  assert.equal(openPantry(storage).getPantry().items.length,0);
});

test("marking a recipe ingredient on hand uses its canonical name without overriding existing stock",()=>{
  const pantry=openPantry();
  const onion=pantry.markPantryOnHand("Onions");
  assert.equal(onion.id,"onion");
  assert.equal(onion.name,"Onion");
  assert.equal(onion.quantity,null);
  assert.equal(onion.unit,"each");

  pantry.updatePantryItem(onion.id,{quantity:3});
  assert.equal(pantry.markPantryOnHand("onion").quantity,3);
  pantry.updatePantryItem(onion.id,{quantity:0});
  assert.equal(pantry.isOwned("Onion"),false);
  assert.equal(pantry.markPantryOnHand("Onions").quantity,null);
  assert.equal(pantry.getPantry().items.length,1);
});

test("registering a new recipe ingredient can infer its unit without assuming its quantity",()=>{
  const pantry=openPantry();
  const stock=pantry.markPantryOnHand("Chicken Stock","2 cups");
  assert.equal(stock.unit,"ml");
  assert.equal(stock.quantity,null);
  assert.equal(pantry.markPantryOnHand("Cannellini beans","1 can (400 g)").unit,"can");
  assert.equal(pantry.markPantryOnHand("Flour","2 cups").unit,"g");

  pantry.updatePantryItem(stock.id,{quantity:0,unit:"l"});
  assert.equal(pantry.markPantryOnHand("Chicken Stock","2 cups").unit,"l");
});

test("recipe stock defaults honor servings, saved units, and explicit package counts",()=>{
  const pantry=openPantry();
  const flour={name:"Flour",quantity:"500 g"};
  const saved=pantry.addPantryItem("Flour",{quantity:0.25,unit:"kg"});
  const scaled=pantry.recipeStockDefaults(flour,saved,1.5);
  assert.equal(scaled.unit,"kg");
  assert.equal(scaled.quantity,0.75);
  assert.equal(pantry.recipeStockDefaults({name:"Flour",quantity:"1 cup"},saved).quantity,null);
  assert.equal(pantry.recipeStockDefaults({name:"Flour",quantity:"to taste"},saved).quantity,null);
  assert.equal(pantry.recipeStockDefaults(flour,saved,0).quantity,null);

  const chickpeas=pantry.recipeStockDefaults({name:"Chickpeas",quantity:"2 tins (400 g each)"});
  assert.equal(chickpeas.unit,"can");
  assert.equal(chickpeas.quantity,2);
  const spinach=pantry.recipeStockDefaults({name:"Spinach",quantity:"1 bunch"});
  assert.equal(spinach.unit,"bunch");
  assert.equal(spinach.quantity,1);
  const oil=pantry.recipeStockDefaults({name:"Olive oil",quantity:"0.5 l"});
  assert.equal(oil.unit,"ml");
  assert.equal(oil.quantity,500);
});

test("adding recipe stock converts compatible purchases and keeps the saved amount on invalid input",()=>{
  const storage=new Map();
  const pantry=openPantry(storage);
  const flour={name:"Plain flour",quantity:"500 g"};
  pantry.addPantryItem("Flour",{quantity:200,unit:"g",category:"other"});
  const updated=pantry.addRecipeStock(flour,"0,5","kg");
  assert.equal(updated.quantity,700);
  assert.equal(updated.unit,"g");
  assert.equal(updated.category,"other");
  assert.equal(pantry.addRecipeStock(flour,"","cup").quantity,700);
  assert.throws(()=>pantry.addRecipeStock(flour,1,"cup"),/compatible/);
  assert.throws(()=>pantry.addRecipeStock(flour,0,"g"),/above zero/);
  assert.throws(()=>pantry.addRecipeStock(flour,-1,"g"),/above zero/);
  assert.throws(()=>pantry.addRecipeStock(flour,Infinity,"g"),/above zero/);
  assert.throws(()=>pantry.addRecipeStock(flour,Number.MAX_VALUE,"kg"),/valid amount/);
  assert.throws(()=>pantry.addRecipeStock(flour,1,"sack"),/supported unit/);
  const restored=openPantry(storage).getPantry();
  assert.equal(restored.items.length,1);
  assert.equal(restored.items[0].quantity,700);
});

test("adding recipe stock starts tracking new, empty, and unmeasured foods",()=>{
  const pantry=openPantry();
  const stock={name:"Chicken stock",quantity:"2 cups"};
  const unmeasured=pantry.addRecipeStock(stock,null);
  assert.equal(unmeasured.quantity,null);
  assert.equal(unmeasured.unit,"ml");
  const added=pantry.addRecipeStock(stock,1,"cup");
  assert.equal(added.quantity,1);
  assert.equal(added.unit,"cup");
  pantry.markPantryOutOfStock(added.id);
  assert.equal(pantry.addRecipeStock(stock,null).unit,"cup");
  pantry.markPantryOutOfStock(added.id);
  const restored=pantry.addRecipeStock(stock,1,"l");
  assert.equal(restored.quantity,1);
  assert.equal(restored.unit,"l");
  assert.equal(pantry.getPantry().items.length,1);
  assert.equal(pantry.addRecipeStock({name:"Garlic",quantity:"4 cloves"},6).quantity,6);
});

test("canned tomato aliases work in recipe stock and cooking review without merging fresh tomatoes",()=>{
  const pantry=openPantry();
  pantry.addPantryItem("Fresh tomatoes",{quantity:4});
  const canned={name:"Chopped tomatoes",quantity:"2 tins (400 g each)"};
  const added=pantry.addRecipeStock(canned,1,"can");
  assert.equal(added.name,"Canned Tomatoes");
  assert.equal(pantry.pantryStatus(canned).status,"short");
  assert.equal(pantry.pantryStatus({name:"Chopped tomatoes",quantity:"4"}).status,"missing");
  pantry.addRecipeStock({name:"Tinned chopped tomatoes",quantity:"1 can"},1,"can");
  const status=pantry.pantryStatus(canned);
  assert.equal(status.status,"available");
  assert.equal(status.item.quantity,2);
  const rows=pantry.cookingReview({id:"sauce",ingredients:[canned]});
  assert.equal(rows.length,1);
  assert.equal(rows[0].id,"canned-tomatoes");
  assert.equal(rows[0].suggestedAmount,2);
  assert.equal(pantry.getPantry().items.length,2);
});

test("saved chopped tomatoes measured in cans migrate with their quantity and category",()=>{
  const storage=new Map([[key,JSON.stringify({items:[
    {id:"chopped-tomatoes",name:"Chopped tomatoes",quantity:2,unit:"can",category:"veg"},
    {id:"tomato",name:"Tomato",quantity:4,unit:"each",category:"veg"}
  ]})]]);
  const pantry=openPantry(storage);
  const canned={name:"Chopped tomatoes",quantity:"1 can (400 g)"};
  const saved=pantry.pantryStatus(canned).item;
  assert.equal(saved.id,"canned-tomatoes");
  assert.equal(saved.quantity,2);
  assert.equal(saved.category,"veg");
  assert.equal(pantry.addRecipeStock(canned,1,"can").quantity,3);
  assert.equal(pantry.addRecipeStock({name:"Chopped tomatoes",quantity:"400 g"},1,"can").quantity,4);
  assert.equal(pantry.pantryStatus({name:"Tomato",quantity:"4"}).item.quantity,4);
  assert.equal(openPantry(storage).getPantry().items.length,2);
});

test("saved canned tomato aliases merge into the known stock and keep the canonical category",()=>{
  for(const [legacyQuantity,currentQuantity,expected] of [
    [2,3,5],[2,null,2],[null,3,3],[2,0,2],[0,3,3],[0,null,null],[0,0,0]
  ]) {
    const legacy={id:"chopped-tomatoes",name:"Chopped tomatoes",quantity:legacyQuantity,unit:"can",category:"veg"};
    const current={id:"canned-tomatoes",name:"Canned Tomatoes",quantity:currentQuantity,unit:"can",category:"other"};
    for (const items of [[legacy,current],[current,legacy]]) {
      const storage=new Map([[key,JSON.stringify({items})]]);
      const pantry=openPantry(storage);
      pantry.addPantryItem("Flour");
      const restored=openPantry(storage).getPantry().items.filter(item=>item.id!=="flour");
      assert.equal(restored.length,1);
      assert.equal(restored[0].id,"canned-tomatoes");
      assert.equal(restored[0].category,"other");
      assert.equal(restored[0].quantity,expected);
    }
  }
});

test("saved canned tomato amounts in different units stay distinct and editable",()=>{
  const storage=new Map([[key,JSON.stringify({items:[
    {id:"tomato",name:"Tomato",quantity:2,unit:"can",category:"veg"},
    {id:"canned-tomatoes",name:"Canned Tomatoes",quantity:400,unit:"g",category:"other"}
  ]})]]);
  const pantry=openPantry(storage);
  const legacy=pantry.getPantry().items.find(item=>item.unit==="can");
  assert.notEqual(legacy.id,"tomato");
  assert.notEqual(legacy.id,"canned-tomatoes");
  assert.equal(legacy.quantity,2);
  assert.equal(pantry.pantryStatus({name:"Tomato",quantity:"2"}).status,"missing");
  assert.equal(pantry.updatePantryItem(legacy.id,{quantity:3,unit:"can"}).id,legacy.id);
  pantry.markPantryOutOfStock(legacy.id);
  pantry.updatePantryItem(legacy.id,{quantity:null});
  pantry.addPantryItem("Tomato",{quantity:4});

  const restored=openPantry(storage).getPantry().items;
  assert.equal(restored.length,3);
  assert.equal(restored.find(item=>item.id===legacy.id).quantity,null);
  assert.equal(restored.find(item=>item.id===legacy.id).category,"veg");
  assert.equal(restored.find(item=>item.id==="canned-tomatoes").quantity,400);
  assert.equal(restored.find(item=>item.id==="tomato").quantity,4);
});

test("saved canned tomato amounts that would overflow remain separately editable",()=>{
  const storage=new Map([[key,JSON.stringify({items:[
    {id:"chopped-tomatoes",name:"Chopped tomatoes",quantity:Number.MAX_VALUE,unit:"can",category:"veg"},
    {id:"canned-tomatoes",name:"Canned Tomatoes",quantity:Number.MAX_VALUE,unit:"can",category:"other"}
  ]})]]);
  const pantry=openPantry(storage);
  const legacy=pantry.getPantry().items.find(item=>item.id!=="canned-tomatoes");
  assert.equal(legacy.quantity,Number.MAX_VALUE);
  assert.equal(pantry.updatePantryItem(legacy.id,{quantity:1}).id,legacy.id);

  const restored=openPantry(storage).getPantry().items;
  assert.equal(restored.length,2);
  assert.equal(restored.find(item=>item.id===legacy.id).quantity,1);
  assert.equal(restored.find(item=>item.id==="canned-tomatoes").quantity,Number.MAX_VALUE);
});

test("quantity shortfalls stay distinct from missing stock and follow recipe serving scale",()=>{
  const pantry=openPantry();
  pantry.addPantryItem("Chicken",{quantity:400});
  pantry.addPantryItem("Onions",{quantity:1});
  pantry.addPantryItem("Garlic",{quantity:2});
  pantry.addPantryItem("Pasta");
  const saved=pantry.getPantry();
  const chicken={name:"Chicken",quantity:"500 g"};

  assert.equal(pantry.pantryStatus(chicken,saved).status,"short");
  assert.equal(pantry.pantryStatus(chicken,saved,0.5).status,"available");
  assert.equal(pantry.pantryStatus({name:"Onion",quantity:"2"},saved).status,"short");
  assert.equal(pantry.pantryStatus({name:"Garlic cloves",quantity:"4 cloves"},saved).status,"short");
  assert.equal(pantry.pantryStatus({name:"Pasta",quantity:"300 g"},saved).status,"available");
  assert.equal(pantry.pantryStatus({name:"Tomatoes",quantity:"4"},saved).status,"missing");
  assert.equal(pantry.isOwned("Chicken"),true);
});

test("equivalent units compare, but unlike dimensions and unrelated ingredient variants do not",()=>{
  const pantry=openPantry();
  pantry.addPantryItem("All-purpose flour",{quantity:0.4,unit:"kg"});
  pantry.addPantryItem("Olive oil",{quantity:0.1,unit:"l"});
  pantry.addPantryItem("Chicken thighs",{quantity:4,unit:"each"});
  pantry.addPantryItem("Garlic",{quantity:1,unit:"head"});

  assert.equal(pantry.pantryStatus({name:"Flour",quantity:"400 g"}).status,"available");
  assert.equal(pantry.pantryStatus({name:"Flour",quantity:"450 g"}).status,"short");
  assert.equal(pantry.pantryStatus({name:"Flour",quantity:"2 cups"}).status,"available");
  assert.equal(pantry.pantryStatus({name:"Bread flour",quantity:"400 g"}).status,"missing");
  assert.equal(pantry.pantryStatus({name:"Olive oil",quantity:"1 cup"}).status,"short");
  assert.equal(pantry.pantryStatus({name:"Boneless skinless chicken thighs",quantity:"500 g"}).status,"available");
  assert.equal(pantry.pantryStatus({name:"Chicken breast",quantity:"500 g"}).status,"missing");
  assert.equal(pantry.pantryStatus({name:"Garlic",quantity:"4 cloves"}).status,"available");
});
