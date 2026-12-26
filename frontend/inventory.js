const Inventory = (() => {
  const HISTORY_KEY = "lecoookboook.cooking-history.v1";
  const LEGACY_HISTORY_KEY = "lecoookboook.pantry.v1";
  const SETTINGS_KEY = "lecoookboook.settings.v1";
  const ACCOUNT_PREFERENCES_KEY = "lecoookboook.account-preferences.v1";
  const FAVOURITES_KEY = "lecoookboook.favourites.v1";
  const PENDING_FAVOURITES_KEY = "lecoookboook.pending-favourites.v1";
  const preferenceKeys = ["theme","backgroundFile","backgroundSaturation","backgroundOpacity","cookingTextColors",
    "permanentIngredients","defaultUnitSystem","defaultServings","favouriteRecipes"];
  let accountPreferences = null;
  let guestCollection = null;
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
  const categories = [
    {id:"veg",label:"Fruit & vegetables"},
    {id:"meat",label:"Meat"},
    {id:"fish",label:"Fish & seafood"},
    {id:"dairy",label:"Dairy & eggs"},
    {id:"starch",label:"Grains & baking"},
    {id:"other",label:"Other"}
  ];
  const ingredientNames = new Map();
  const canTomatoNames = new Set(["tomato","tomatoes","chopped-tomatoes","diced-tomatoes","crushed-tomatoes"]);
  // Approximate ingredient weights use US recipe measures from:
  // https://www.kingarthurbaking.com/learn/ingredient-weight-chart
  // Keep each reference with its exact ingredient identity and aliases. A
  // preferred unit describes how to measure an ingredient, not its density.
  const ingredients = [
    ["meat","Chicken","Poultry","g"],
    ["meat","Chicken Thighs","Poultry","each",["Chicken Thigh","Boneless Chicken Thighs","Boneless Skinless Chicken Thighs"]],
    ["meat","Chicken Breast","Poultry","each",["Chicken Breasts","Boneless Chicken Breast","Boneless Skinless Chicken Breast"]],
    ["meat","Beef","Beef","g"],["meat","Ground Beef","Beef","g",["Minced Beef","Beef Mince"]],
    ["meat","Pork","Pork","g"],["meat","Lamb","Lamb","g"],
    ["fish","Salmon","Fish","g"],["fish","Cod","Fish","g"],["fish","Tuna","Fish","g"],
    ["fish","Shrimp","Fish","g",["Shrimps","Prawn","Prawns"]],
    ["dairy","Milk","Dairy","ml"],["dairy","Butter","Dairy","g",[],{grams:226,unit:"cup"}],
    ["dairy","Unsalted Butter","Dairy","g",[],{grams:226,unit:"cup"}],["dairy","Cream","Dairy","ml"],
    ["dairy","Heavy Cream","Dairy","ml"],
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
    ["starch","Flour","Starch","g",["All Purpose Flour","Plain Flour","Unbleached All Purpose Flour"],{grams:120,unit:"cup"}],
    ["starch","Bread Flour","Starch","g",[],{grams:120,unit:"cup"}],
    ["starch","Almond Flour","Starch","g",["Blanched Almond Flour"],{grams:96,unit:"cup"}],
    ["starch","Sugar","Baking","g",["Granulated Sugar","White Sugar","Granulated White Sugar","White Granulated Sugar"],{grams:198,unit:"cup"}],
    ["starch","Unsweetened Cocoa","Baking","g",["Unsweetened Cocoa Powder","Cocoa Unsweetened","Cocoa Powder Unsweetened"],{grams:84,unit:"cup"}],
    ["starch","Cornstarch","Baking","g",["Corn Starch"],{grams:112,unit:"cup"}],
    ["starch","Baking Powder","Baking","g",[],{grams:4,unit:"tsp"}],
    ["starch","Baking Soda","Baking","g",["Bicarbonate of Soda","Sodium Bicarbonate"],{grams:6,unit:"tsp"}],
    ["other","Olive Oil","Oil","ml"],["other","Vegetable Oil","Oil","ml"],
    ["other","Extra-virgin Olive Oil","Oil","ml"],
    ["other","Water","Liquid","ml"],["other","Vinegar","Condiment","ml"],
    ["other","Dry White Wine","Liquid","ml"],["other","Lemon Juice","Liquid","ml"],
    ["other","Apple Cider Vinegar","Condiment","ml"],["other","Hot Pepper Sauce","Condiment","ml"],
    ["other","Chicken Stock","Stock","ml",["Chicken Broth"]],
    ["other","Vegetable Stock","Stock","ml",["Vegetable Broth","Veg Stock","Veg Broth"]],
    ["other","Beef Stock","Stock","ml",["Beef Broth"]],
    ["other","Soy Sauce","Condiment","ml"],["other","Salt","Seasoning","g"],
    ["other","Black Pepper","Seasoning","g"],
    ["other","Ground Black Pepper","Seasoning","g",["Black Pepper Ground"]],
    ["other","Black Peppercorns","Seasoning","g",["Whole Black Peppercorns"]],
    ["other","Paprika","Seasoning","g"],["other","Ground Cumin","Seasoning","g",["Cumin Powder"]],
    ["other","Ground Cinnamon","Seasoning","g",["Cinnamon Powder"]],
    ["other","Ground Turmeric","Seasoning","g",["Turmeric Powder"]],
    ["other","Chilli Powder","Seasoning","g",["Chili Powder"]],
    ["other","Dried Oregano","Seasoning","g"],["other","Dried Basil","Seasoning","g"],
    ["other","Chickpeas","Legumes","g",["Chickpea","Garbanzo Beans"]],
    ["other","Canned Tomatoes","Canned","can",[
      "Tinned Tomatoes","Can of Tomatoes","Tin of Tomatoes",
      "Canned Chopped Tomatoes","Tinned Chopped Tomatoes","Chopped Canned Tomatoes","Chopped Tinned Tomatoes",
      "Chopped Tomatoes (Canned)","Chopped Tomatoes (Tinned)","Can of Chopped Tomatoes","Tin of Chopped Tomatoes",
      "Canned Diced Tomatoes","Tinned Diced Tomatoes","Canned Crushed Tomatoes","Tinned Crushed Tomatoes"
    ]]
  ].map(([category,name,group,unit,aliases=[],weightReference])=>{
    const measurement=unit==="g"?"mass":unit==="ml"?"volume":"count";
    const item={id:ingredientId(name),name,category,group,unit,measurement};
    if(weightReference) item.weightReference=weightReference;
    for (const alias of [name,...aliases]) ingredientNames.set(ingredientId(alias),item);
    return item;
  });

  function ingredientId(name) {
    return name.normalize("NFKD").toLowerCase().replace(/\p{M}/gu,"").replace(/[^\p{L}\p{N}]+/gu,"-").replace(/^-|-$/g,"");
  }
  function ingredientInfo(value,unit) {
    const name=typeof value==="string"?value.normalize("NFKC").trim().replace(/\s+/g," "):"";
    const id=ingredientId(name);
    const info=ingredientNames.get(id);
    if(unit==="can" && (canTomatoNames.has(id) || info?.id==="tomato")) return ingredientNames.get("canned-tomatoes");
    return info||{id,name,category:"other",group:"Other",unit:"each",measurement:"unknown"};
  }
  function setGuestCollection(collection) {
    guestCollection = collection;
  }
  function deviceKey(key) {
    return guestCollection ? `${key}.${guestCollection}` : key;
  }
  function cookingCounts() {
    try {
      const saved=localStorage.getItem(deviceKey(HISTORY_KEY));
      const history=saved===null&&!guestCollection ? JSON.parse(localStorage.getItem(LEGACY_HISTORY_KEY))?.cooked_history : JSON.parse(saved);
      // Earlier histories recorded only whether a recipe had ever been cooked.
      if(Array.isArray(history)) return new Map(history.filter(id=>typeof id==="string").map(id=>[id,1]));
      if(saved && history && typeof history==="object") {
        return new Map(Object.entries(history).filter(([,count])=>Number.isSafeInteger(count)&&count>0));
      }
    } catch { /* History may be unavailable in private browsing. */ }
    return new Map();
  }
  function cookCount(recipeId) {
    return cookingCounts().get(recipeId)||0;
  }
  function cookCountLabel(count) {
    return count===1?"Cooked once":`Cooked ${count} times`;
  }
  function completeCooking(recipeId) {
    const counts=cookingCounts();
    const count=(counts.get(recipeId)||0)+1;
    counts.set(recipeId,count);
    localStorage.setItem(deviceKey(HISTORY_KEY),JSON.stringify(Object.fromEntries(counts)));
    return count;
  }
  function removeCookedRecipe(recipeId) {
    const counts=cookingCounts();
    counts.delete(recipeId);
    localStorage.setItem(deviceKey(HISTORY_KEY),JSON.stringify(Object.fromEntries(counts)));
  }
  function getDeviceSettings() {
    const fallback = {theme:"system"};
    try { return {...fallback,...JSON.parse(localStorage.getItem(deviceKey(SETTINGS_KEY)))}; } catch { return fallback; }
  }
  function cachedAccountPreferences(session) {
    if (!session?.actor.sub || session.expiresAt <= Date.now()) return null;
    try {
      const saved = JSON.parse(localStorage.getItem(ACCOUNT_PREFERENCES_KEY));
      const preferences = saved?.preferences;
      if (saved?.origin === session.origin && saved.sub === session.actor.sub &&
          preferences && typeof preferences === "object" && !Array.isArray(preferences)) return preferences;
    } catch { /* The browser may not have a usable copy. */ }
    return null;
  }
  function setAccountPreferences(preferences, session) {
    accountPreferences = preferences === null ? null : Object.fromEntries(
      preferenceKeys.filter(key=>Object.hasOwn(preferences,key)).map(key=>[key,preferences[key]])
    );
    const sub = session?.actor.sub;
    if (!sub) return;
    try {
      localStorage.setItem(ACCOUNT_PREFERENCES_KEY, JSON.stringify({origin:session.origin, sub, preferences:accountPreferences}));
    } catch { /* Account preferences still work without browser storage. */ }
  }
  function getSettings() {
    const settings = getDeviceSettings();
    if (accountPreferences === null) return settings;
    for (const key of preferenceKeys) delete settings[key];
    return {...settings,theme:"system",...accountPreferences};
  }
  function saveSettings(settings) {
    if (accountPreferences !== null) {
      const device = getDeviceSettings();
      settings = {...settings};
      for (const key of preferenceKeys) {
        if (Object.hasOwn(device,key)) settings[key] = device[key];
        else delete settings[key];
      }
    }
    localStorage.setItem(deviceKey(SETTINGS_KEY),JSON.stringify(settings));
  }
  function accountFavouriteRecipes() {
    return accountPreferences === null ? null : accountPreferences.favouriteRecipes ?? {};
  }
  function pendingFavouritesKey(session) {
    const sub = session?.actor?.sub;
    const origin = session?.origin;
    if (typeof sub !== "string" || !sub || typeof origin !== "string" || !origin) return null;
    return `${deviceKey(PENDING_FAVOURITES_KEY)}.${JSON.stringify([origin,sub])}`;
  }
  function readFavourites(key) {
    if (!key) return {};
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
      return Object.fromEntries(Object.entries(saved).filter(([id,selected]) =>
        typeof selected === "boolean" && id.length <= 512 && id.trim() && !/[\x00-\x1f\x7f]/.test(id)));
    } catch { return {}; }
  }
  function pendingFavouriteChanges(session) {
    return readFavourites(pendingFavouritesKey(session));
  }
  function savePendingFavouriteChanges(session, changes) {
    const key = pendingFavouritesKey(session);
    if (!key) throw new TypeError("A cookbook account is required to save pending favourites.");
    if (Object.keys(changes).length) localStorage.setItem(key,JSON.stringify(changes));
    else localStorage.removeItem(key);
  }
  function deviceFavouritesKey(cookbook, subject) {
    return `${FAVOURITES_KEY}.${JSON.stringify([cookbook,subject])}`;
  }
  function deviceFavouriteRecipes(cookbook, subject) {
    return readFavourites(deviceFavouritesKey(cookbook, subject));
  }
  function saveDeviceFavourite(cookbook, subject, id, favourite) {
    const updated = {...deviceFavouriteRecipes(cookbook, subject),[id]:true};
    if (!favourite) delete updated[id];
    localStorage.setItem(deviceFavouritesKey(cookbook, subject),JSON.stringify(updated));
  }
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
  function cuisineNames(recipes) {
    const names = new Map();
    for (const {origin} of recipes) {
      const name = originName(origin);
      const key = nameKey(name);
      if (key && !names.has(key)) names.set(key, name);
    }
    return [...names.values()];
  }
  return {
    ingredients,categories,ingredientInfo,setGuestCollection,cookCount,cookCountLabel,completeCooking,removeCookedRecipe,
    getSettings,saveSettings,cachedAccountPreferences,setAccountPreferences,accountFavouriteRecipes,
    pendingFavouriteChanges,savePendingFavouriteChanges,
    deviceFavouriteRecipes,saveDeviceFavourite,originKey,originName,cuisineNames
  };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Inventory;
