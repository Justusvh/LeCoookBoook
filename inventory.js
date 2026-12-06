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
  const ingredients = [
    ["meat","Chicken","Poultry"],["meat","Beef","Beef"],["meat","Pork","Pork"],["meat","Lamb","Lamb"],
    ["fish","Salmon","Fish"],["fish","Cod","Fish"],["fish","Tuna","Fish"],["fish","Shrimp","Fish"],
    ["dairy","Milk","Dairy"],["dairy","Butter","Dairy"],["dairy","Cream","Dairy"],["dairy","Cheddar","Dairy"],
    ["dairy","Parmesan","Dairy"],["dairy","Eggs","Dairy"],
    ["veg","Onion","Vegetable"],["veg","Garlic","Vegetable"],["veg","Tomato","Vegetable"],["veg","Carrot","Vegetable"],
    ["veg","Potato","Vegetable"],["veg","Bell Pepper","Vegetable"],["veg","Spinach","Vegetable"],["veg","Broccoli","Vegetable"],
    ["starch","Rice","Starch"],["starch","Pasta","Starch"],["starch","Bread","Starch"],["starch","Flour","Starch"]
  ].map(([category,name,group]) => ({ id:name.toLowerCase().replace(/[^a-z0-9]+/g,"-"), name, category, group }));

  function getPantry() {
    const fallback = {user_id:"device-"+navigator.userAgent.length,owned_ingredients:[],cooked_history:[]};
    try { return {...fallback,...JSON.parse(localStorage.getItem(KEY))}; } catch { return fallback; }
  }
  function savePantry(pantry) { localStorage.setItem(KEY,JSON.stringify(pantry)); }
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
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g,"-");
    return getPantry().owned_ingredients.includes(id);
  }
  return {ingredients,getPantry,savePantry,getSettings,saveSettings,isOwned,originKey,originName,originColors,registerOrigin};
})();
