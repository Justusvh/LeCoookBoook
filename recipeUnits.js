const RecipeUnits = (() => {
  const swappedRecipes = new Set();
  const units = new Map([
    ["ml", {kind:"volume", system:"metric", factor:1, aliases:["milliliter","milliliters","millilitre","millilitres"]}],
    ["cl", {kind:"volume", system:"metric", factor:10, aliases:["centiliter","centiliters","centilitre","centilitres"]}],
    ["dl", {kind:"volume", system:"metric", factor:100, aliases:["deciliter","deciliters","decilitre","decilitres"]}],
    ["l", {kind:"volume", system:"metric", factor:1000, aliases:["liter","liters","litre","litres"]}],
    ["g", {kind:"mass", system:"metric", factor:1, aliases:["gram","grams"]}],
    ["kg", {kind:"mass", system:"metric", factor:1000, aliases:["kilogram","kilograms","kgs"]}],
    ["tsp", {kind:"volume", system:"us", factor:4.92892159375, aliases:["teaspoon","teaspoons","tsps"]}],
    ["tbsp", {kind:"volume", system:"us", factor:14.78676478125, aliases:["tablespoon","tablespoons","tbs","tbsps","tbl","tbls"]}],
    ["cup", {kind:"volume", system:"us", factor:236.5882365, aliases:["cups","c"]}],
    ["fl oz", {kind:"volume", system:"us", factor:29.5735295625, aliases:["fluid ounce","fluid ounces","floz","fl.oz"]}],
    ["oz", {kind:"mass", system:"us", factor:28.349523125, aliases:["ounce","ounces"]}],
    ["lb", {kind:"mass", system:"us", factor:453.59237, aliases:["pound","pounds","lbs"]}]
  ]);
  const aliases = new Map([...units].flatMap(([name, unit]) =>
    [name,...unit.aliases].map(alias=>[alias,name])
  ));
  const packageCounts = [
    ["can","cans"],["tin","tins"],["jar","jars"],["bottle","bottles"],
    ["bag","bags"],["pack","packs"],["packet","packets"],["package","packages"],["carton","cartons"]
  ];
  const packageNames = new Set(packageCounts.flat());
  const counts = new Map([
    ["clove","cloves"],["slice","slices"],["piece","pieces"],["stick","sticks"],["pinch","pinches"],
    ["bunch","bunches"],["sprig","sprigs"],["handful","handfuls"],["head","heads"],["stalk","stalks"],
    ...packageCounts
  ].flatMap(([single,plural])=>[[single,[single,plural]],[plural,[single,plural]]]));
  const fractions = {"¼":1/4,"½":1/2,"¾":3/4,"⅓":1/3,"⅔":2/3,"⅛":1/8,"⅜":3/8,"⅝":5/8,"⅞":7/8};
  const vulgar = Object.keys(fractions).join("");
  const amountPattern = `(?:\\d+\\s+\\d+\\s*/\\s*\\d+|(?:\\d+\\s*)?[${vulgar}]|\\d+\\s*/\\s*\\d+|\\d+(?:[.,]\\d+)?|[.,]\\d+)`;
  const quantityPattern = new RegExp(`^(${amountPattern})(?:\\s*(?:[-–—]|to)\\s*(${amountPattern}))?(?:\\s*([a-z][a-z.\\s]*))?$`,"i");
  const numbers = new Intl.NumberFormat("en",{useGrouping:false,maximumSignificantDigits:3});

  function overrideValue(settings,key,id) {
    const overrides=settings[key];
    return overrides&&Object.hasOwn(overrides,id)?overrides[id]:null;
  }
  function alternateSystem(recipe) {
    let metric=0, us=0, first="";
    for (const {quantity} of recipe.ingredients||[]) {
      if (formatQuantity(quantity,"metric")!==quantity) {
        metric++;
        if(!first) first="metric";
      } else if (formatQuantity(quantity,"us")!==quantity) {
        us++;
        if(!first) first="us";
      }
    }
    return metric===us ? first : metric>us ? "metric" : "us";
  }
  function recipeSystem(recipe) {
    return (swappedRecipes.has(recipe.id)&&alternateSystem(recipe))||"original";
  }
  function saveValue(id,key,value) {
    const settings=Inventory.getSettings();
    const overrides=new Map(Object.entries(settings[key]||{}));
    if(value!==null) overrides.set(id,value); else overrides.delete(id);
    Inventory.saveSettings({...settings,[key]:Object.fromEntries(overrides)});
  }
  function swapSystem(recipe) {
    if(swappedRecipes.has(recipe.id)) swappedRecipes.delete(recipe.id);
    else if(alternateSystem(recipe)) swappedRecipes.add(recipe.id);
  }
  function servingCount(value) {
    if(typeof value!=="string"&&typeof value!=="number") return null;
    const count=Number(value);
    return Number.isSafeInteger(count)&&count>0?count:null;
  }
  function servingOverride(id,settings=Inventory.getSettings()) {
    return servingCount(overrideValue(settings,"recipeServingCounts",id));
  }
  function recipeServings(recipe,settings=Inventory.getSettings()) {
    const original=servingCount(recipe.servings);
    return original&&(servingOverride(recipe.id,settings)||servingCount(settings.defaultServings)||original);
  }
  function servingScale(recipe,settings=Inventory.getSettings()) {
    const original=servingCount(recipe.servings);
    return original?recipeServings(recipe,settings)/original:1;
  }
  function saveServingOverride(id,value) {
    saveValue(id,"recipeServingCounts",servingCount(value));
  }
  function readAmount(text) {
    const last=text.at(-1);
    if(Object.hasOwn(fractions,last)) return Number(text.slice(0,-1).trim())+fractions[last];
    const fraction=/^(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/.exec(text);
    if(fraction) return Number(fraction[1]||0)+Number(fraction[2])/Number(fraction[3]);
    // A group of three digits after a comma can be decimals or thousands.
    if(/^[1-9]\d*,\d{3}$/.test(text)) return NaN;
    return Number(text.replace(",","."));
  }
  function displayUnit(kind,system,value) {
    if(system==="metric") {
      if(kind==="mass") return value>=1000?"kg":"g";
      return value>=1000?"l":"ml";
    }
    if(kind==="mass") return value>=units.get("lb").factor?"lb":"oz";
    if(value>=units.get("cup").factor/4) return "cup";
    return value>=units.get("tbsp").factor?"tbsp":"tsp";
  }
  function unitName(value="") {
    return value.toLowerCase().replaceAll(".","").replace(/\s+/g," ").trim();
  }
  function convertibleAmount(value,unit="each") {
    if((typeof value!=="number"&&typeof value!=="string")||String(value).trim()==="") return null;
    if(typeof unit!=="string") return null;
    const amount=Number(value);
    if(!Number.isFinite(amount)||amount<0) return null;
    const name=unitName(unit);
    const definition=units.get(aliases.get(name));
    if(definition) {
      const baseAmount=amount*definition.factor;
      return Number.isFinite(baseAmount)?{amount:baseAmount,dimension:definition.kind}:null;
    }
    const count=["each","count","pc","pcs"].includes(name)?"piece":counts.get(name)?.[0];
    return count ? {amount,dimension:`count:${count}`} : null;
  }
  function pantryAmount(quantity,defaultUnit="each") {
    if(typeof quantity!=="string"&&typeof quantity!=="number") return null;
    const text=String(quantity).trim().replaceAll("⁄","/");
    const packageAmount=/^(.*?)\s*\(([^()]*)\)$/.exec(text);
    const match=(packageAmount?.[1]??text).match(quantityPattern);
    if(!match) return null;
    const [,first,last,unitText]=match;
    const amount=readAmount(first);
    if(last&&(!Number.isFinite(readAmount(last))||readAmount(last)<amount)) return null;
    if(packageAmount&&!packageNames.has(unitName(unitText))) return null;
    if(unitText) return convertibleAmount(amount,unitText);
    const preferred=convertibleAmount(1,defaultUnit);
    return convertibleAmount(amount,preferred?.dimension.startsWith("count:")?defaultUnit:"each");
  }
  function pantryQuantityLabel(quantity,unit) {
    const name=unitName(unit);
    const label=name==="each" ? "" : counts.get(name)?.[quantity===1?0:1] ??
      ({ml:"mL",l:"L"}[name]||unit);
    return `${numbers.format(quantity)}${label?` ${label}`:""}`;
  }
  function formatQuantity(quantity,system,scale=1) {
    const scaled=Number.isFinite(scale)&&scale>0&&scale!==1;
    const conversion=system==="metric"||system==="us";
    if(!scaled&&!conversion) return quantity;
    if(typeof quantity==="number") return scaled&&Number.isFinite(quantity)?numbers.format(quantity*scale):quantity;
    if(typeof quantity!=="string") return quantity;
    const text=quantity.trim().replaceAll("⁄","/");
    const packageAmount=/^(.*?)\s*\(([^()]*)\)$/.exec(text);
    const match=(packageAmount?.[1]??text).match(quantityPattern);
    if(!match) return quantity;
    const [,first,last,unitText=""]=match;
    const name=unitName(unitText);
    const unit=aliases.get(name);
    const count=counts.get(name);
    if(name&&!unit&&!count) return quantity;
    let packageSize="";
    if(packageAmount) {
      packageSize=packageAmount[2].trim().replace(/\s+each$/i,"");
      const contents=packageSize.match(quantityPattern);
      if(!scaled||!packageNames.has(name)||!contents||contents[2]||!aliases.has(unitName(contents[3]))) return quantity;
    }
    const definition=units.get(unit);
    const convert=conversion&&definition&&definition.system!==system;
    if(!scaled&&!convert) return quantity;
    const amounts=(last?[first,last]:[first]).map(value=>readAmount(value)*(scaled?scale:1));
    if(amounts.some(value=>!Number.isFinite(value))||amounts[0]>amounts.at(-1)) return quantity;
    const target=convert?displayUnit(definition.kind,system,amounts.at(-1)*definition.factor):unit;
    const ratio=convert?definition.factor/units.get(target).factor:1;
    const displayed=amounts.map(value=>numbers.format(value*ratio));
    const plural=displayed.at(-1)!=="1";
    const labels={cup:plural?"cups":"cup",ml:"mL",l:"L"};
    const label=count?.[Number(plural)]||labels[target]||target;
    const sizeNote=packageSize?` (${packageSize}${plural?" each":""})`:"";
    return `${displayed.join("–")}${label?` ${label}`:""}${sizeNote}`;
  }

  return {
    alternateSystem,recipeSystem,swapSystem,
    servingCount,servingOverride,recipeServings,servingScale,saveServingOverride,formatQuantity,
    convertibleAmount,pantryAmount,pantryQuantityLabel
  };
})();
