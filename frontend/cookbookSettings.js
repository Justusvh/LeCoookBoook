const CookbookSettings = (() => {
  const CATEGORY_FALLBACK = "Uncategorized";
  const BREAD_CATEGORY = "Bread and Toppings";
  const DRINKS_CATEGORY = "Drinks";
  const CATEGORIES = ["Dinner","Starter","Dessert","Sauce","Breakfast",BREAD_CATEGORY,DRINKS_CATEGORY,CATEGORY_FALLBACK];
  const meatTypeColors = Object.freeze({
    Poultry: "#B45309",
    Beef: "#B91C1C",
    Pork: "#BE185D",
    Fish: "#0369A1",
    Vegetarian: "#4D7C0F",
    Vegan: "#047857"
  });
  const meatTypes = Object.freeze(Object.keys(meatTypeColors));

  const clone = value => JSON.parse(JSON.stringify(value));
  const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const nameKey = value => value.normalize("NFKC").toLocaleLowerCase("en");
  const categoryNames = new Map(CATEGORIES.map(name => [nameKey(name),name]));
  categoryNames.set("bread",BREAD_CATEGORY);
  categoryNames.set("drink",DRINKS_CATEGORY);
  function categoryName(value,{fallback = CATEGORY_FALLBACK} = {}) {
    if(typeof value !== "string") return fallback;
    const key = nameKey(value).trim().replace(/\s+/g," ");
    return categoryNames.get(key) ?? fallback;
  }
  function categories() {
    return [...CATEGORIES];
  }
  function normalizeRecipe(recipe) {
    if(!object(recipe)) throw new TypeError("A recipe must be a JSON object.");
    const version = Number.isSafeInteger(recipe.schema_version) && recipe.schema_version > 3 ? recipe.schema_version : 3;
    return {...clone(recipe),schema_version:version,category:categoryName(recipe.category)};
  }
  return {categories,categoryName,normalizeRecipe,meatTypes,meatTypeColors};
})();

if (typeof module !== "undefined" && module.exports) module.exports = CookbookSettings;
