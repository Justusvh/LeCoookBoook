const CookbookSettings = (() => {
  const CATEGORY_FALLBACK = "Uncategorized";
  const MAIN_CATEGORY = "Main";
  const BREAD_CATEGORY = "Bread and Toppings";
  const DRINKS_CATEGORY = "Drinks";
  const CATEGORIES = [MAIN_CATEGORY,"Starter","Dessert","Sauce","Breakfast",BREAD_CATEGORY,DRINKS_CATEGORY,CATEGORY_FALLBACK];
  const meatTypeColors = Object.freeze({
    Poultry: "#B45309",
    Beef: "#B91C1C",
    Pork: "#BE185D",
    Fish: "#0369A1",
    Vegetarian: "#4D7C0F",
    Vegan: "#047857"
  });
  const meatTypes = Object.freeze(Object.keys(meatTypeColors));
  const backgrounds = Object.freeze([
    ["default", "Default"],
    ["christmas", "Christmas"],
    ["easter", "Easter"],
    ["StLucia", "St Lucia"]
  ].map(([name,label]) => Object.freeze({
    file:`${name}.png`, label, src:`assets/backgrounds/${name}.webp`, preview:`assets/backgrounds/${name}-preview.webp`
  })));

  const clone = value => JSON.parse(JSON.stringify(value));
  const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const nameKey = value => value.normalize("NFKC").toLocaleLowerCase("en");
  const categoryNames = new Map(CATEGORIES.map(name => [nameKey(name),name]));
  const searchLabels = new Map(CATEGORIES.map(name => [name,name]));
  for(const [alias,name] of [["Dinner",MAIN_CATEGORY],["Bread",BREAD_CATEGORY],["Drink",DRINKS_CATEGORY]]) {
    categoryNames.set(nameKey(alias),name);
    searchLabels.set(name,searchLabels.get(name)+"\n"+alias);
  }
  function categoryName(value,{fallback = CATEGORY_FALLBACK} = {}) {
    if(typeof value !== "string") return fallback;
    const key = nameKey(value).trim().replace(/\s+/g," ");
    return categoryNames.get(key) ?? fallback;
  }
  function categorySearchText(category) {
    return searchLabels.get(category);
  }
  function categoryFilter(values) {
    return [...new Set(values.map(value => categoryName(value)))];
  }
  function categories() {
    return [...CATEGORIES];
  }
  function normalizeRecipe(recipe) {
    if(!object(recipe)) throw new TypeError("A recipe must be a JSON object.");
    const version = Number.isSafeInteger(recipe.schema_version) && recipe.schema_version > 3 ? recipe.schema_version : 3;
    return {...clone(recipe),schema_version:version,category:categoryName(recipe.category)};
  }
  return {backgrounds,categories,categoryName,categorySearchText,categoryFilter,normalizeRecipe,meatTypes,meatTypeColors};
})();

if (typeof module !== "undefined" && module.exports) module.exports = CookbookSettings;
