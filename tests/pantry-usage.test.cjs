const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source = ["inventory.js","recipeUnits.js"].map(file=>
  readFileSync(join(__dirname,"..",file),"utf8")
).join("\n");

function openPantry() {
  const saved=new Map();
  let writes=0;
  const localStorage={
    getItem:key=>saved.get(key)??null,
    setItem:(key,value)=>{ saved.set(key,value); writes++; }
  };
  const inventory=runInNewContext(source+"\nInventory;", {localStorage,navigator:{userAgent:"test"}});
  return {
    inventory,
    writeCount:()=>writes,
    pantry:()=>JSON.parse(saved.get("lecoookboook.pantry.v1"))
  };
}

test("review groups ingredient aliases and suggests scaled amounts in pantry units",()=>{
  const {inventory,pantry,writeCount}=openPantry();
  inventory.addPantryItem("Chicken",{quantity:0.4,unit:"kg"});
  inventory.addPantryItem("Onions",{quantity:2});
  inventory.addPantryItem("Garlic");
  inventory.addPantryItem("Salt",{quantity:10});
  inventory.addPantryItem("Bread",{quantity:5});
  inventory.addPantryItem("Tomato",{quantity:0});
  inventory.saveSettings({defaultServings:2});
  const writes=writeCount();
  const recipe={id:"curry",servings:4,ingredients:[
    {name:"Chicken",quantity:"1 kg"},
    {name:"Onions",quantity:"2"},
    {name:"Onion",quantity:"4"},
    {name:"Garlic",quantity:"4 cloves"},
    {name:"Salt",quantity:"to taste"},
    {name:"Tomatoes",quantity:"2"}
  ]};

  const rows=inventory.cookingReview(recipe);
  assert.deepEqual(Array.from(rows,row=>row.id),["chicken","onion","garlic","salt"]);
  assert.equal(rows[0].unit,"kg");
  assert.equal(rows[0].recipeAmount,0.5);
  assert.equal(rows[0].suggestedAmount,0.4);
  assert.equal(rows[1].recipeAmount,3);
  assert.equal(rows[1].suggestedAmount,2);
  assert.equal(rows[2].recipeAmount,2);
  assert.equal(rows[2].suggestedAmount,null);
  assert.equal(rows[3].recipeAmount,null);
  assert.equal(rows[3].suggestedAmount,null);
  assert.equal(writeCount(),writes,"Review does not update the pantry or cooking history");
  assert.deepEqual(pantry().cooked_history,[]);
});

test("review leaves its suggestion blank if any repeated ingredient amount cannot be compared",()=>{
  const {inventory}=openPantry();
  inventory.addPantryItem("Garlic",{quantity:4});
  const [garlic]=inventory.cookingReview({id:"sauce",ingredients:[
    {name:"Cloves of garlic",quantity:"2"},
    {name:"Garlic",quantity:"1 head"}
  ]});
  assert.equal(garlic.recipeAmount,null);
  assert.equal(garlic.suggestedAmount,null);
  assert.equal(garlic.quantity,4);
});

test("confirmation subtracts edited amounts and remembers depleted items in a single save",()=>{
  const {inventory,pantry,writeCount}=openPantry();
  inventory.addPantryItem("Chicken",{quantity:0.4,unit:"kg"});
  inventory.addPantryItem("Onion",{quantity:2});
  inventory.addPantryItem("Garlic",{quantity:2});
  inventory.addPantryItem("Salt");
  inventory.addPantryItem("Bread",{quantity:5});
  inventory.addPantryItem("Olive oil",{quantity:50});
  const writes=writeCount();

  assert.equal(inventory.completeCooking("curry",[
    {id:"chicken",amount:200,unit:"g"},
    {id:"chicken",amount:100,unit:"g"},
    {id:"onion",amount:1,unit:"each",outOfStock:true},
    {id:"garlic",amount:2,unit:"clove"},
    {id:"salt",outOfStock:true},
    {id:"bread",amount:0,unit:"slice"},
    {id:"olive-oil",amount:"",unit:"ml"}
  ]),4);

  assert.equal(writeCount(),writes+1);
  assert.deepEqual(pantry().items.map(({id,quantity})=>[id,quantity]),[
    ["chicken",0.3],["onion",0],["garlic",0],["salt",0],["bread",5],["olive-oil",50]
  ]);
  assert.deepEqual(pantry().owned_ingredients,["chicken","bread","olive-oil"]);
  assert.deepEqual(pantry().cooked_history,["curry"]);
  const stockedAgain=inventory.markPantryOnHand("Cloves of garlic");
  assert.equal(stockedAgain.quantity,null);
  assert.equal(stockedAgain.unit,"clove");
  assert.equal(pantry().items.length,6);
});

test("a stale incompatible unit or invalid edit leaves both stock and cooking history intact",()=>{
  const {inventory,pantry,writeCount}=openPantry();
  inventory.addPantryItem("Onion",{quantity:3});
  inventory.addPantryItem("Garlic",{quantity:5});
  inventory.updatePantryItem("garlic",{quantity:1,unit:"head"});
  const before=pantry();
  const writes=writeCount();

  assert.throws(()=>inventory.completeCooking("curry",[
    {id:"onion",outOfStock:true},{id:"garlic",amount:2,unit:"clove"}
  ]),{name:"PantryStockChanged",message:/Pantry amounts changed for Garlic/});
  assert.throws(()=>inventory.completeCooking("curry",[
    {id:"onion",amount:-1,unit:"each"}
  ]),/valid amount used for Onion/);
  assert.equal(writeCount(),writes);
  assert.deepEqual(pantry(),before);
});

test("finishing without changes records cooking without reducing stock",()=>{
  const {inventory,pantry}=openPantry();
  inventory.addPantryItem("Pasta",{quantity:400});
  inventory.completeCooking("pasta");
  inventory.completeCooking("pasta");
  assert.equal(pantry().items[0].quantity,400);
  assert.deepEqual(pantry().cooked_history,["pasta"]);
});
