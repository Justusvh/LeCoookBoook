const Inventory = (() => {
  const KEY = "lecoookboook.pantry.v1";
  const SETTINGS_KEY = "lecoookboook.settings.v1";
  const regionNames = new Intl.DisplayNames("en", {type:"region", fallback:"none"});
  const originAliases = new Map([
    ["us", "United States"], ["usa", "United States"], ["unitedstates", "United States"],
    ["unitedstatesofamerica", "United States"], ["theunitedstates", "United States"],
    ["theunitedstatesofamerica", "United States"], ["american", "United States"],
    ["gb", "United Kingdom"], ["gbr", "United Kingdom"], ["uk", "United Kingdom"],
    ["unitedkingdom", "United Kingdom"], ["greatbritain", "United Kingdom"],
    ["unitedkingdomofgreatbritainandnorthernireland", "United Kingdom"],
    ["uae", "United Arab Emirates"], ["unitedarabemirates", "United Arab Emirates"],
    ["czechrepublic", "Czechia"], ["czechia", "Czechia"],
    ["turkey", "Türkiye"], ["turkiye", "Türkiye"],
    ["republicofkorea", "South Korea"], ["southkorea", "South Korea"],
    ["vietnam", "Vietnam"],
    ["ivorycoast", "Côte d’Ivoire"], ["cotedivoire", "Côte d’Ivoire"],
    ["unknown", "Unspecified"], ["notspecified", "Unspecified"]
  ]);
  const minorWords = new Set(["and", "of", "the", "de", "del", "la", "y"]);
  const originPalette = ["#0369A1", "#047857", "#B45309", "#BE185D", "#6D28D9", "#B91C1C", "#0F766E", "#4338CA"];
  const categories = [
    {id:"veg",label:"Fruit & vegetables"},
    {id:"meat",label:"Meat"},
    {id:"fish",label:"Fish & seafood"},
    {id:"dairy",label:"Dairy & eggs"},
    {id:"starch",label:"Grains & baking"},
    {id:"other",label:"Other"}
  ];
  const pantryUnits = [
    {label:"Count",options:[
      {value:"each",label:"Each"},{value:"clove",label:"Cloves"},{value:"head",label:"Heads"},
      {value:"slice",label:"Slices"},{value:"can",label:"Cans"},{value:"bunch",label:"Bunches"}
    ]},
    {label:"Weight",options:[
      {value:"g",label:"g"},{value:"kg",label:"kg"},{value:"oz",label:"oz"},{value:"lb",label:"lb"}
    ]},
    {label:"Volume",options:[
      {value:"ml",label:"mL"},{value:"l",label:"L"},{value:"cup",label:"Cups"},
      {value:"tbsp",label:"tbsp"},{value:"tsp",label:"tsp"},{value:"fl oz",label:"fl oz"}
    ]}
  ];
  const ingredientNames = new Map();
  const canTomatoNames = new Set(["tomato","tomatoes","chopped-tomatoes","diced-tomatoes","crushed-tomatoes"]);
  const ingredients = [
    ["meat","Chicken","Poultry","g"],
    ["meat","Chicken Thighs","Poultry","each",["Chicken Thigh","Boneless Chicken Thighs","Boneless Skinless Chicken Thighs"]],
    ["meat","Chicken Breast","Poultry","each",["Chicken Breasts","Boneless Chicken Breast","Boneless Skinless Chicken Breast"]],
    ["meat","Beef","Beef","g"],["meat","Ground Beef","Beef","g",["Minced Beef","Beef Mince"]],
    ["meat","Pork","Pork","g"],["meat","Lamb","Lamb","g"],
    ["fish","Salmon","Fish","g"],["fish","Cod","Fish","g"],["fish","Tuna","Fish","g"],
    ["fish","Shrimp","Fish","g",["Shrimps","Prawn","Prawns"]],
    ["dairy","Milk","Dairy","ml"],["dairy","Butter","Dairy","g"],["dairy","Cream","Dairy","ml"],
    ["dairy","Cheddar","Dairy","g",["Cheddar Cheese"]],["dairy","Parmesan","Dairy","g",["Parmesan Cheese"]],
    ["dairy","Yogurt","Dairy","g",["Yoghurt"]],["dairy","Eggs","Dairy","each",["Egg"]],
    ["veg","Onion","Vegetable","each",["Onions"]],
    ["veg","Garlic","Vegetable","clove",["Garlic Clove","Garlic Cloves","Clove of Garlic","Cloves of Garlic","Fresh Garlic"]],
    ["veg","Tomato","Vegetable","each",["Tomatoes","Fresh Tomato","Fresh Tomatoes"]],
    ["veg","Carrot","Vegetable","each",["Carrots"]],["veg","Potato","Vegetable","each",["Potatoes"]],
    ["veg","Bell Pepper","Vegetable","each",["Bell Peppers","Capsicum","Capsicums"]],
    ["veg","Spinach","Vegetable","g"],["veg","Broccoli","Vegetable","g"],
    ["veg","Lemon","Fruit","each",["Lemons"]],["veg","Lime","Fruit","each",["Limes"]],
    ["veg","Apple","Fruit","each",["Apples"]],["veg","Mushrooms","Vegetable","g",["Mushroom"]],
    ["starch","Rice","Starch","g"],["starch","Pasta","Starch","g"],["starch","Bread","Starch","slice"],
    ["starch","Flour","Starch","g",["All Purpose Flour","Plain Flour"]],["starch","Sugar","Baking","g",["Granulated Sugar"]],
    ["other","Olive Oil","Oil","ml"],["other","Vegetable Oil","Oil","ml"],
    ["other","Soy Sauce","Condiment","ml"],["other","Salt","Seasoning","g"],
    ["other","Black Pepper","Seasoning","g"],["other","Chickpeas","Legumes","g",["Chickpea","Garbanzo Beans"]],
    ["other","Canned Tomatoes","Canned","can",[
      "Tinned Tomatoes","Can of Tomatoes","Tin of Tomatoes",
      "Canned Chopped Tomatoes","Tinned Chopped Tomatoes","Chopped Canned Tomatoes","Chopped Tinned Tomatoes",
      "Chopped Tomatoes (Canned)","Chopped Tomatoes (Tinned)","Can of Chopped Tomatoes","Tin of Chopped Tomatoes",
      "Canned Diced Tomatoes","Tinned Diced Tomatoes","Canned Crushed Tomatoes","Tinned Crushed Tomatoes"
    ]]
  ].map(([category,name,group,unit,aliases=[]])=>{
    const item={id:ingredientId(name),name,category,group,unit};
    for (const alias of [name,...aliases]) ingredientNames.set(ingredientId(alias),item);
    return item;
  });
  const categoryIds = new Set(categories.map(category=>category.id));
  const unitIds = new Set(pantryUnits.flatMap(group=>group.options.map(option=>option.value)));

  function ingredientId(name) {
    return name.normalize("NFKD").toLowerCase().replace(/\p{M}/gu,"").replace(/[^\p{L}\p{N}]+/gu,"-").replace(/^-|-$/g,"");
  }
  function ingredientInfo(value,unit) {
    const name=typeof value==="string"?value.normalize("NFKC").trim().replace(/\s+/g," "):"";
    const id=ingredientId(name);
    const info=ingredientNames.get(id);
    if(unit==="can" && (canTomatoNames.has(id) || info?.id==="tomato")) return ingredientNames.get("canned-tomatoes");
    return info||{id,name,category:"other",group:"Other",unit:"each"};
  }
  function recipeStockInfo(ingredient) {
    const info=ingredientInfo(ingredient?.name);
    const source=RecipeUnits.pantryAmount(ingredient?.quantity,info.unit);
    const amount=source?.dimension==="count:tin"?{...source,dimension:"count:can"}:source;
    return {info:amount?.dimension==="count:can"?ingredientInfo(ingredient?.name,"can"):info,amount};
  }
  function recipeStockUnit(info,amount) {
    const dimension=amount?.dimension;
    if(!dimension || RecipeUnits.convertibleAmount(1,info.unit)?.dimension===dimension) return info.unit;
    if(dimension==="mass") return "g";
    if(dimension==="volume") return "ml";
    const count=dimension==="count:piece"?"each":dimension.slice("count:".length);
    return unitIds.has(count)?count:info.unit;
  }
  function recipeIngredientInfo(name,quantity) {
    const {info,amount}=recipeStockInfo({name,quantity});
    return ingredientNames.has(info.id)?info:{...info,unit:recipeStockUnit(info,amount)};
  }
  function recipeStockDefaults(ingredient,item,scale=1) {
    const {info,amount}=recipeStockInfo(ingredient);
    const unit=item?.unit??recipeStockUnit(info,amount);
    const measure=RecipeUnits.convertibleAmount(1,unit);
    const quantity=amount && measure && amount.dimension===measure.dimension && Number.isFinite(scale) && scale>0
      ? amount.amount/measure.amount*scale : null;
    return {quantity:Number.isFinite(quantity)&&quantity>0?roundedQuantity(quantity):null,unit};
  }
  function legacyIngredientName(id) {
    return typeof id==="string"?id.replace(/-/g," ").replace(/\p{L}/u,c=>c.toUpperCase()):"";
  }
  function readQuantity(value) {
    if(value===undefined || value===null) return null;
    if(typeof value==="string" && !value.trim()) return null;
    if(typeof value!=="number" && typeof value!=="string") return NaN;
    return Number(typeof value==="string"?value.replace(",","."):value);
  }
  function legacyCansIdPrefix(id) {
    return `${id}:cans:`;
  }
  function mergeCannedStock(items,legacyItems) {
    const info=ingredientNames.get("canned-tomatoes");
    for (const legacy of legacyItems) {
      const current=items.get(info.id);
      if(!current) {
        items.set(info.id,{...legacy,id:info.id,name:info.name});
        continue;
      }
      const total=(current.quantity??0)+(legacy.quantity??0);
      if(current.unit===legacy.unit && Number.isFinite(total)) {
        current.quantity=total===0 && (current.quantity===null || legacy.quantity===null)?null:total;
        continue;
      }
      const prefix=legacyCansIdPrefix(legacy.id);
      let suffix=1;
      while(items.has(`${prefix}${suffix}`)) suffix++;
      const id=`${prefix}${suffix}`;
      items.set(id,{...legacy,id});
    }
  }
  function normalizePantry(saved) {
    const record=saved && typeof saved==="object"?saved:{};
    const rows=Array.isArray(record.items)?record.items:(Array.isArray(record.owned_ingredients)
      ?record.owned_ingredients.map(id=>({name:legacyIngredientName(id)})) : []);
    const items=new Map();
    const legacyCannedItems=[];
    for(const row of rows) {
      if(!row || typeof row!=="object") continue;
      const name=row.name||legacyIngredientName(row.id);
      const info=ingredientInfo(name);
      if(!info.id) continue;
      const amount=readQuantity(row.quantity);
      const item={
        id:info.id,
        name:info.name,
        category:categoryIds.has(row.category)?row.category:info.category,
        quantity:Number.isFinite(amount)&&amount>=0?amount:null,
        unit:unitIds.has(row.unit)?row.unit:info.unit
      };
      if(ingredientInfo(name,item.unit).id===info.id) {
        items.set(item.id,item);
      } else if(typeof row.id==="string" && row.id.startsWith(legacyCansIdPrefix(item.id))) {
        items.set(row.id,{...item,id:row.id});
      } else {
        legacyCannedItems.push(item);
      }
    }
    mergeCannedStock(items,legacyCannedItems);
    return {
      user_id:typeof record.user_id==="string"?record.user_id:"device-"+navigator.userAgent.length,
      owned_ingredients:[...items.values()].filter(item=>item.quantity!==0).map(item=>item.id),
      items:[...items.values()],
      cooked_history:Array.isArray(record.cooked_history)?record.cooked_history:[]
    };
  }
  function getPantry() {
    try { return normalizePantry(JSON.parse(localStorage.getItem(KEY))); }
    catch { return normalizePantry(null); }
  }
  function savePantry(pantry) { localStorage.setItem(KEY,JSON.stringify(normalizePantry(pantry))); }
  function stockItem(info, details, previous) {
    const quantity=readQuantity(details.quantity===undefined?previous?.quantity:details.quantity);
    if(quantity!==null && (!Number.isFinite(quantity) || quantity<0)) {
      throw new Error("Enter zero or a positive amount, or leave it blank to mark it on hand.");
    }
    const category=details.category??previous?.category??info.category;
    const unit=details.unit??previous?.unit??info.unit;
    if(!categoryIds.has(category)) throw new Error("Choose an ingredient category.");
    if(!unitIds.has(unit)) throw new Error("Choose a supported unit.");
    const name=previous?.id===info.id?previous.name:info.name;
    return {id:info.id,name,category,quantity,unit};
  }
  function saveStockItem(pantry,index,item) {
    if(index>=0) pantry.items[index]=item;
    else pantry.items.push(item);
    savePantry(pantry);
    return item;
  }
  function addPantryItem(name, options={}) {
    const info=ingredientInfo(name,options.unit);
    if(!info.id) throw new Error("Enter an ingredient name.");
    const pantry=getPantry();
    const index=pantry.items.findIndex(item=>item.id===info.id);
    return saveStockItem(pantry,index,stockItem(info,options,pantry.items[index]));
  }
  function updatePantryItem(id, options) {
    const pantry=getPantry();
    const index=pantry.items.findIndex(item=>item.id===id);
    if(index<0) throw new Error("This ingredient is no longer in the pantry.");
    const previous=pantry.items[index];
    const unit=options.unit??previous.unit;
    const info=unit===previous.unit?previous:ingredientInfo(previous.name,unit);
    if(info.id!==id && pantry.items.some(item=>item.id===info.id)) {
      throw new Error(`${info.name} is already in your pantry.`);
    }
    return saveStockItem(pantry,index,stockItem(info,options,previous));
  }
  function removePantryItem(id) {
    const pantry=getPantry();
    pantry.items=pantry.items.filter(item=>item.id!==id);
    savePantry(pantry);
  }
  function markPantryOnHand(name,recipeQuantity) {
    const info=recipeIngredientInfo(name,recipeQuantity);
    return markStockPresent(info,info.unit);
  }
  function markStockPresent(info,unit) {
    if(!info.id) throw new Error("Enter an ingredient name.");
    const pantry=getPantry();
    const index=pantry.items.findIndex(item=>item.id===info.id);
    const existing=pantry.items[index];
    if(existing && existing.quantity!==0) return existing;
    return saveStockItem(pantry,index,stockItem(info,{quantity:null,unit:existing?.unit??unit},existing));
  }
  function addRecipeStock(ingredient,quantity,unit) {
    const {info:recipeInfo,amount}=recipeStockInfo(ingredient);
    const purchased=readQuantity(quantity);
    const info=purchased!==null && unit==="can"?ingredientInfo(recipeInfo.name,unit):recipeInfo;
    if(!info.id) throw new Error("Enter an ingredient name.");
    if(purchased===null) return markStockPresent(info,recipeStockUnit(info,amount));
    if(!Number.isFinite(purchased) || purchased<=0) {
      throw new Error("Enter an amount above zero, or leave it blank to mark it on hand.");
    }
    const pantry=getPantry();
    const index=pantry.items.findIndex(item=>item.id===info.id);
    const existing=pantry.items[index];
    const purchaseUnit=unit??existing?.unit??recipeStockUnit(info,amount);
    if(!unitIds.has(purchaseUnit)) throw new Error("Choose a supported unit.");
    const addition=RecipeUnits.convertibleAmount(purchased,purchaseUnit);
    if(!addition || addition.amount<=0) throw new Error("Enter a valid amount to add.");
    if(!existing?.quantity) {
      return saveStockItem(pantry,index,stockItem(info,{quantity:purchased,unit:purchaseUnit},existing));
    }
    const measure=RecipeUnits.convertibleAmount(1,existing.unit);
    if(!measure || addition.dimension!==measure.dimension) {
      throw new Error(`Choose a unit compatible with the amount of ${existing.name} already in your pantry.`);
    }
    const total=roundedQuantity(existing.quantity+addition.amount/measure.amount);
    return saveStockItem(pantry,index,stockItem(info,{quantity:total},existing));
  }
  function markPantryOutOfStock(id) {
    return updatePantryItem(id,{quantity:0});
  }
  function pantryStatus(ingredient,pantry=getPantry(),scale=1) {
    const {info,amount:need}=recipeStockInfo(ingredient);
    const item=pantry.items.find(entry=>entry.id===info.id);
    if(!item) return {status:"missing",item:null};
    if(item.quantity===0) return {status:"missing",item};
    if(item.quantity===null) return {status:"available",item};
    const stock=RecipeUnits.convertibleAmount(item.quantity,item.unit);
    if(need && stock && need.dimension===stock.dimension && Number.isFinite(scale) && scale>0) {
      const required=need.amount*scale;
      const tolerance=Math.max(1,required)*1e-10;
      if(stock.amount+tolerance<required) return {status:"short",item};
    }
    return {status:"available",item};
  }
  function roundedQuantity(amount) {
    return Number(amount.toPrecision(12));
  }
  function cookingReview(recipe, pantry=getPantry()) {
    const stock=new Map(pantry.items.map(item=>[item.id,item]));
    const review=new Map();
    const scale=RecipeUnits.servingScale(recipe);
    for (const ingredient of recipe.ingredients||[]) {
      const {info,amount:need}=recipeStockInfo(ingredient);
      const item=stock.get(info.id);
      if(!item || item.quantity===0) continue;

      const row=review.get(item.id)??{
        id:item.id,name:item.name,quantity:item.quantity,unit:item.unit,recipeAmount:0
      };
      if(row.recipeAmount!==null) {
        const measure=RecipeUnits.convertibleAmount(1,item.unit);
        const total=need&&measure&&need.dimension===measure.dimension
          ? row.recipeAmount+need.amount/measure.amount*scale : NaN;
        // A missing or unconvertible line also makes a repeated ingredient's total unknown.
        row.recipeAmount=Number.isFinite(total)?total:null;
      }
      review.set(item.id,row);
    }
    return Array.from(review.values(),row=>{
      const recipeAmount=row.recipeAmount===null?null:roundedQuantity(row.recipeAmount);
      const suggestedAmount=row.quantity===null||recipeAmount===null?null:Math.min(recipeAmount,row.quantity);
      return {...row,recipeAmount,suggestedAmount};
    });
  }
  function completeCooking(recipeId, changes=[]) {
    const pantry=getPantry();
    const byId=new Map(changes.map(change=>[change.id,change]));
    let updated=0;
    pantry.items=pantry.items.map(item=>{
      const change=byId.get(item.id);
      if(!change || item.quantity===0) return item;
      if(change.outOfStock===true) {
        updated++;
        return {...item,quantity:0};
      }
      const amount=readQuantity(change.amount);
      if(amount===null || amount===0) return item;
      if(!Number.isFinite(amount) || amount<0) throw new Error(`Enter a valid amount used for ${item.name}.`);
      const used=RecipeUnits.convertibleAmount(amount,change.unit);
      const stock=RecipeUnits.convertibleAmount(item.quantity,item.unit);
      if(!used) throw new Error(`Enter a valid amount used for ${item.name}.`);
      if(!stock || used.dimension!==stock.dimension) {
        const error=new Error(`Pantry amounts changed for ${item.name}. Go back to cooking and open the review again.`);
        error.name="PantryStockChanged";
        throw error;
      }

      updated++;
      const remaining=stock.amount-used.amount;
      const quantity=remaining<=stock.amount*1e-10 ? 0 : roundedQuantity(item.quantity*(remaining/stock.amount));
      return {...item,quantity};
    });
    if(!pantry.cooked_history.includes(recipeId)) pantry.cooked_history.push(recipeId);
    savePantry(pantry);
    return updated;
  }
  function getSettings() {
    const fallback = {theme:"system",originColors:{India:"#FF9933",France:"#0055A4",Italy:"#009246"}};
    try { return {...fallback,...JSON.parse(localStorage.getItem(SETTINGS_KEY))}; } catch { return fallback; }
  }
  function saveSettings(settings) { localStorage.setItem(SETTINGS_KEY,JSON.stringify(settings)); }
  function cleanOrigin(value) {
    return typeof value === "string" ? value.normalize("NFKC").trim().replace(/\s+/g, " ") : "";
  }
  function nameKey(name) {
    return name.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  }
  function canonicalOrigin(value) {
    const name = cleanOrigin(value);
    const key = nameKey(name);
    if (!key) return "";
    if (originAliases.has(key)) return originAliases.get(key);
    if (/^n\s*\/\s*a$/i.test(name)) return "Unspecified";
    if (/^[a-z]{2}$/i.test(name) && key !== "zz") {
      const region = regionNames.of(key.toUpperCase());
      if (region) return originAliases.get(nameKey(region)) ?? region;
    }
    return name.toLowerCase().replace(/\p{L}+/gu, (word, index) =>
      index && minorWords.has(word) ? word : word[0].toUpperCase() + word.slice(1)
    );
  }
  function originKey(value) {
    return nameKey(canonicalOrigin(value));
  }
  function originName(value, knownNames = []) {
    const name = canonicalOrigin(value);
    const key = nameKey(name);
    const known = knownNames.find(label => originKey(label) === key);
    return known ? canonicalOrigin(known) : name;
  }
  function defaultOriginColor(name) {
    const key = originKey(name);
    let index = 0;
    for (const char of key) index = (index * 31 + char.codePointAt(0)) % originPalette.length;
    return originPalette[index];
  }
  function originColors(recipes = []) {
    const colors = new Map();
    for (const [name, color] of Object.entries(getSettings().originColors ?? {})) {
      const label = originName(name, [...colors.keys()]);
      if (label && (!colors.has(label) || cleanOrigin(name) === label)) colors.set(label, color);
    }
    for (const recipe of recipes) {
      const label = originName(recipe.origin, [...colors.keys()]);
      if (label && !colors.has(label)) colors.set(label, defaultOriginColor(label));
    }
    return Object.fromEntries(colors);
  }
  function registerOrigin(value) {
    const settings = getSettings();
    const colors = originColors();
    const label = originName(value, Object.keys(colors));
    if (label && !Object.hasOwn(colors, label)) {
      settings.originColors = {...colors, [label]: defaultOriginColor(label)};
      saveSettings(settings);
    }
    return label;
  }
  function isOwned(name) {
    const id=ingredientInfo(name).id;
    return getPantry().items.some(item=>item.id===id && item.quantity!==0);
  }
  return {
    ingredients,categories,pantryUnits,ingredientInfo,recipeIngredientInfo,getPantry,savePantry,addPantryItem,updatePantryItem,
    removePantryItem,markPantryOnHand,markPantryOutOfStock,recipeStockDefaults,addRecipeStock,pantryStatus,
    cookingReview,completeCooking,
    isOwned,getSettings,saveSettings,
    originKey,originName,originColors,registerOrigin
  };
})();
