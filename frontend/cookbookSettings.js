const CookbookSettings = (() => {
  const CACHE_KEY = "lecoookboook.cookbook-settings.v1";
  const CATEGORY_FALLBACK = "Uncategorized";
  const BREAD_CATEGORY = "Bread and Toppings";
  const DRINKS_CATEGORY = "Drinks";
  const CATEGORIES = ["Dinner","Starter","Dessert","Sauce","Breakfast",BREAD_CATEGORY,DRINKS_CATEGORY,CATEGORY_FALLBACK];
  const DEFAULT_MEAT_TYPE_COLORS = {
    Poultry:"#B45309",Beef:"#B91C1C",Pork:"#BE185D",Fish:"#0369A1",Vegetarian:"#4D7C0F",Vegan:"#047857"
  };
  const PERSONAL_KEYS = ["theme","defaultServings","defaultUnitSystem","recipeServingCounts","recipeUnitSystems","unitSystem","backgroundSaturation","backgroundOpacity","backgroundFile","cookingTextColors","permanentIngredients","favouriteRecipes"];
  let memory = null, memoryKey = null;

  const clone = value => JSON.parse(JSON.stringify(value));
  const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const nameKey = value => value.normalize("NFKC").toLocaleLowerCase("en");
  const categoryNames = new Map(CATEGORIES.map(name => [nameKey(name),name]));
  categoryNames.set("bread",BREAD_CATEGORY);
  categoryNames.set("drink",DRINKS_CATEGORY);
  function cacheKey() {
    const config = typeof window !== "undefined" ? window.LECOOOKBOOOK_CONFIG : null;
    const origin = config?.neonBackendUrl?.trim();
    return `${CACHE_KEY}.${encodeURIComponent(origin || "local")}`;
  }
  function cleanMeatTypeColors(values) {
    if(!object(values)) throw new TypeError("Meat type colors must be an object of names and hex colors.");
    const colors = {...DEFAULT_MEAT_TYPE_COLORS};
    for(const [name,color] of Object.entries(values)) {
      if(!Object.hasOwn(colors,name) || typeof color !== "string" || !/^#[\da-f]{6}$/i.test(color)) {
        throw new TypeError("Use a supported meat type and a six-digit hex color.");
      }
      colors[name] = color.toUpperCase();
    }
    return colors;
  }
  function defaults() {
    return {schema_version:1,meatTypeColors:{...DEFAULT_MEAT_TYPE_COLORS}};
  }
  function normalize(value,{strict = true} = {}) {
    if(!object(value)) {
      if(strict) throw new TypeError("Cookbook settings must be a JSON object.");
      return defaults();
    }
    if(value.schema_version !== undefined && value.schema_version !== 1) {
      throw new Error("This cookbook settings version is not supported. Update the app before changing it.");
    }
    const result = {...clone(value),schema_version:1};
    result.meatTypeColors = value.meatTypeColors === undefined ? {...DEFAULT_MEAT_TYPE_COLORS} : cleanMeatTypeColors(value.meatTypeColors);
    delete result.categories;
    delete result.originColors;
    delete result.maxPotCount;
    PERSONAL_KEYS.forEach(key => { delete result[key]; });
    return result;
  }
  function get() {
    const key = cacheKey();
    if(memory === null || memoryKey !== key) {
      let next = defaults();
      try {
        const saved = localStorage.getItem(key);
        if(saved !== null) next = normalize(JSON.parse(saved));
      } catch { /* Leave unreadable or newer cached data intact. */ }
      memory = next;
      memoryKey = key;
    }
    return clone(memory);
  }
  function set(value,{persist=true}={}) {
    const next = normalize(value);
    const key = cacheKey();
    if(persist) localStorage.setItem(key,JSON.stringify(next));
    memory = next;
    memoryKey = key;
    return clone(next);
  }
  function replace(value) { return set(value); }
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
  return {get,set,replace,normalize,defaults,categories,categoryName,normalizeRecipe,cacheKey};
})();

if (typeof module !== "undefined" && module.exports) module.exports = CookbookSettings;
