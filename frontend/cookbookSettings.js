const CookbookSettings = (() => {
  const CACHE_KEY = "lecoookboook.cookbook-settings.v1";
  const CATEGORY_FALLBACK = "Uncategorized";
  const DEFAULT_CATEGORIES = ["Dinner","Breakfast","Starter","Dessert","Drink","Sauce","Bread"];
  const DEFAULT_MEAT_TYPE_COLORS = {
    Poultry:"#B45309",Beef:"#B91C1C",Pork:"#BE185D",Fish:"#0369A1",Vegetarian:"#4D7C0F",Vegan:"#047857"
  };
  const PERSONAL_KEYS = ["theme","defaultServings","defaultUnitSystem","recipeServingCounts","recipeUnitSystems","unitSystem","backgroundSaturation","backgroundOpacity","backgroundFile","cookingTextColors","permanentIngredients","favouriteRecipes"];
  let memory = null, memoryKey = null;

  const clone = value => JSON.parse(JSON.stringify(value));
  const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const nameKey = value => value.normalize("NFKC").toLocaleLowerCase("en");
  function cacheKey() {
    const config = typeof window !== "undefined" ? window.LECOOOKBOOOK_CONFIG : null;
    const folder = (!config?.appsScriptUrl && config?.neonBackendUrl) || config?.googleDriveFolderId;
    return `${CACHE_KEY}.${encodeURIComponent(typeof folder === "string" && folder.trim() ? folder.trim() : "local")}`;
  }
  function cleanCategory(value) {
    if(typeof value !== "string") throw new TypeError("Category names must be text.");
    const name = value.normalize("NFKC").trim().replace(/\s+/g," ");
    if(!name || name.length > 80 || /[\/\\\u0000-\u001f\u007f]/.test(value) || /[\/\\]/.test(name)) {
      throw new TypeError("Category names must contain 1–80 characters without slashes or control characters.");
    }
    return name;
  }
  function cleanCategories(values) {
    if(!Array.isArray(values)) throw new TypeError("Cookbook categories must be a list of names.");
    const names = new Map();
    for(const value of values) {
      const name = cleanCategory(value);
      const key = nameKey(name);
      if(key !== nameKey(CATEGORY_FALLBACK) && !names.has(key)) names.set(key,name);
    }
    return [...names.values()];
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
    return {schema_version:1,categories:[...DEFAULT_CATEGORIES],meatTypeColors:{...DEFAULT_MEAT_TYPE_COLORS}};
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
    result.categories = value.categories === undefined ? [...DEFAULT_CATEGORIES] : cleanCategories(value.categories);
    result.meatTypeColors = value.meatTypeColors === undefined ? {...DEFAULT_MEAT_TYPE_COLORS} : cleanMeatTypeColors(value.meatTypeColors);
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
  function categoryName(value,settings = get()) {
    if(value === undefined || value === null || value === "") return CATEGORY_FALLBACK;
    if(typeof value === "string" && !value.trim()) return CATEGORY_FALLBACK;
    const name = cleanCategory(value);
    const key = nameKey(name);
    if(key === nameKey(CATEGORY_FALLBACK)) return CATEGORY_FALLBACK;
    return settings.categories.find(label => nameKey(label) === key) || name;
  }
  function categories(recipes = []) {
    const names = new Map(get().categories.map(name => [nameKey(name),name]));
    for(const recipe of recipes) {
      const name = categoryName(recipe?.category);
      const key = nameKey(name);
      if(key !== nameKey(CATEGORY_FALLBACK) && !names.has(key)) names.set(key,name);
    }
    return [...names.values(),CATEGORY_FALLBACK];
  }
  function normalizeRecipe(recipe,settings) {
    if(!object(recipe)) throw new TypeError("A recipe must be a JSON object.");
    const version = Number.isSafeInteger(recipe.schema_version) && recipe.schema_version > 3 ? recipe.schema_version : 3;
    return {...clone(recipe),schema_version:version,category:categoryName(recipe.category,settings)};
  }
  return {get,set,replace,normalize,defaults,categories,categoryName,normalizeRecipe,cacheKey};
})();

if (typeof module !== "undefined" && module.exports) module.exports = CookbookSettings;
