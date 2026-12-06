const Inventory = (() => {
  const KEY = "lecoookboook.pantry.v1";
  const SETTINGS_KEY = "lecoookboook.settings.v1";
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
  function isOwned(name) {
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g,"-");
    return getPantry().owned_ingredients.includes(id);
  }
  return {ingredients,getPantry,savePantry,getSettings,saveSettings,isOwned};
})();
