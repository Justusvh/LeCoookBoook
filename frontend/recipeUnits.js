const RecipeUnits = (() => {
  const swappedRecipes = new Map();
  let swapDefault = null;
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
  const fractionEntries = Object.entries(fractions);
  const vulgar = Object.keys(fractions).join("");
  const amountPattern = `(?:\\d+\\s+\\d+\\s*[/⁄]\\s*\\d+|(?:\\d+\\s*)?[${vulgar}]|\\d+\\s*[/⁄]\\s*\\d+|\\d+(?:[.,]\\d+)?|[.,]\\d+)`;
  const quantityPattern = new RegExp(
    `^(${amountPattern})(?:\\s*(?:[-–—]|to)\\s*(${amountPattern}))?(?:\\s*(\\p{L}[^\\p{N}()\\r\\n]*?))?(?:\\s*\\(([^()]*)\\))?$`,"iu"
  );
  const numbers = new Intl.NumberFormat("en",{useGrouping:false,maximumSignificantDigits:3});
  const spoonUnits = new Set(["tsp","tbsp"]);
  const fractionalUnits = new Set(["cup",...spoonUnits]);
  const smallSpoonVolume = units.get("cup").factor/4;

  function ingredientInfo(ingredient) {
    const name=typeof ingredient==="string"?ingredient:ingredient?.name;
    return typeof name==="string"&&name.trim()?Inventory.ingredientInfo(name):null;
  }
  function ingredientWeight(ingredient) {
    return ingredientInfo(ingredient)?.weightReference||null;
  }
  function ingredientMeasure(amount,dimension,ingredient) {
    const reference=dimension==="volume"?ingredientWeight(ingredient):null;
    if(!reference) return {amount,dimension};
    const mass=amount/units.get(reference.unit).factor*reference.grams;
    return Number.isFinite(mass)?{amount:mass,dimension:"mass"}:null;
  }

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
    if(!first) {
      const notes=[
        ...(recipe.ingredients||[]).map(ingredient=>ingredient.prep),
        ...(recipe.steps||[]).map(step=>step.action),
        recipe.advance_prep===true?recipe.advance_prep_note:""
      ];
      return notes.some(Forms.hasTemperatures)?"us":"";
    }
    return metric===us ? first : metric>us ? "metric" : "us";
  }
  function defaultSystem(settings=Inventory.getSettings()) {
    const preference=settings?.defaultUnitSystem;
    const system=preference==="metric"||preference==="imperial"?preference:"original";
    if(arguments.length===0&&swapDefault!==system) {
      swappedRecipes.clear();
      swapDefault=system;
    }
    return system;
  }
  function recipeSystem(recipe) {
    const preference=defaultSystem();
    const temporary=swappedRecipes.get(recipe.id);
    return temporary?.preference===preference?temporary.system:preference;
  }
  function recipeSwapTarget(recipe) {
    const system=recipeSystem(recipe);
    const preference=defaultSystem();
    if(system!==preference) return preference;
    if(preference!=="original") return "original";
    const alternate=alternateSystem(recipe);
    return alternate==="us"?"imperial":alternate;
  }
  function saveValue(id,key,value) {
    const settings=Inventory.getSettings();
    const overrides=new Map(Object.entries(settings[key]||{}));
    if(value!==null) overrides.set(id,value); else overrides.delete(id);
    Inventory.saveSettings({...settings,[key]:Object.fromEntries(overrides)});
  }
  function swapSystem(recipe) {
    const target=recipeSwapTarget(recipe);
    if(!target) return;
    const preference=defaultSystem();
    if(target===preference) swappedRecipes.delete(recipe.id);
    else swappedRecipes.set(recipe.id,{preference,system:target});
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
    const fraction=/^(?:(\d+)\s+)?(\d+)\s*[/⁄]\s*(\d+)$/.exec(text);
    if(fraction) return Number(fraction[1]||0)+Number(fraction[2])/Number(fraction[3]);
    // A group of three digits after a comma can be decimals or thousands.
    if(/^[1-9]\d*,\d{3}$/.test(text)) return NaN;
    return Number(text.replace(",","."));
  }
  function parseQuantity(quantity,scale=1) {
    if(typeof quantity==="number") {
      const amount=quantity*scale;
      return Number.isFinite(amount)&&amount>=0?{amounts:[amount],unitText:""}:null;
    }
    if(typeof quantity!=="string") return null;
    const match=quantity.trim().match(quantityPattern);
    if(!match) return null;
    const [,first,last,unitText="",note]=match;
    // A package size stays fixed per package. Other notes with a second
    // number may describe an equivalent amount, so leave those intact.
    if(scale!==1&&note&&/\p{N}/u.test(note)&&!packageNames.has(unitName(unitText))) return null;
    const amounts=(last?[first,last]:[first]).map(value=>readAmount(value)*scale);
    if(amounts.some(value=>!Number.isFinite(value))||amounts[0]>amounts.at(-1)) return null;
    return {amounts,unitText,note};
  }
  function canScaleQuantity(quantity,scale) {
    return Number.isFinite(scale)&&scale>0&&parseQuantity(quantity,scale)!==null;
  }
  function formatKitchenAmount(value) {
    if(value<0) return numbers.format(value);
    const whole=Math.floor(value);
    // Allow for floating-point arithmetic when scaling or combining amounts.
    const tolerance=Math.min(1e-8,8*Number.EPSILON*Math.max(1,value));
    const fraction=fractionEntries.find(([,part])=>Math.abs(value-whole-part)<=tolerance);
    return fraction ? `${whole?`${whole} `:""}${fraction[0]}` : numbers.format(value);
  }
  function isSingularAmount(value) {
    return value==="1"||Object.hasOwn(fractions,value);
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
  function normalizedAmount({amounts,unitText},defaultUnit) {
    const amount=amounts[0];
    if(unitText) return convertibleAmount(amount,unitText);
    const preferred=convertibleAmount(1,defaultUnit);
    return convertibleAmount(amount,preferred?.dimension.startsWith("count:")?defaultUnit:"each");
  }
  function parseAmount(quantity,defaultUnit="each") {
    const parsed=parseQuantity(quantity);
    if(!parsed||(parsed.note!==undefined&&!packageNames.has(unitName(parsed.unitText)))) return null;
    return normalizedAmount(parsed,defaultUnit);
  }
  function ingredientAmount(quantity,ingredient,defaultUnit="each") {
    const parsed=parseQuantity(quantity);
    // Ranges and package descriptions have no single exact amount to combine.
    if(!parsed||parsed.amounts.length!==1||parsed.note!==undefined) return null;
    const normalized=normalizedAmount(parsed,defaultUnit);
    const measured=normalized?ingredientMeasure(normalized.amount,normalized.dimension,ingredient):null;
    return measured?{...measured,unit:aliases.get(unitName(parsed.unitText))||null}:null;
  }
  function quantityLabel(quantity,unit,formatAmount=formatKitchenAmount) {
    const name=unitName(unit);
    const amount=formatAmount(quantity);
    const label=name==="each" ? "" : counts.get(name)?.[isSingularAmount(amount)?0:1] ??
      ({ml:"mL",l:"L"}[name]||unit);
    return `${amount}${label?` ${label}`:""}`;
  }
  function quantityNote(note,name,plural,formatSize=size=>size) {
    if(note===undefined) return "";
    if(!packageNames.has(name)) return ` (${note})`;
    const size=formatSize(note.trim().replace(/\s+each$/i,""));
    return ` (${size}${plural?" each":""})`;
  }
  function formatQuantity(quantity,system,scale=1) {
    if(system==="imperial") return formatShoppingQuantity(quantity,system,scale);
    const scaled=Number.isFinite(scale)&&scale>0&&scale!==1;
    const conversion=system==="metric"||system==="us";
    if(!scaled&&(!conversion||typeof quantity==="number")) return quantity;
    const parsed=parseQuantity(quantity,scaled?scale:1);
    if(!parsed) return quantity;
    const {amounts,unitText,note}=parsed;
    const name=unitName(unitText);
    const unit=aliases.get(name);
    const count=counts.get(name);
    const definition=units.get(unit);
    const convert=conversion&&definition&&definition.system!==system;
    if(!scaled&&!convert) return quantity;
    const target=convert?displayUnit(definition.kind,system,amounts.at(-1)*definition.factor):unit;
    const ratio=convert?definition.factor/units.get(target).factor:1;
    const showFraction=!convert&&(!definition||fractionalUnits.has(target));
    const displayed=amounts.map(value=>showFraction?formatKitchenAmount(value):numbers.format(value*ratio));
    const plural=!isSingularAmount(displayed.at(-1));
    const labels={cup:plural?"cups":"cup",ml:"mL",l:"L"};
    const label=count?.[Number(plural)]||labels[target]||target||unitText;
    const sizeNote=quantityNote(note,name,plural);
    return `${displayed.join("–")}${label?` ${label}`:""}${sizeNote}`;
  }

  function formatRecipeQuantity(quantity,system,scale=1,ingredient) {
    return system==="metric"||system==="imperial"
      ? formatIngredientQuantity(quantity,system,scale,ingredient,true) : formatQuantity(quantity,system,scale);
  }

  function shoppingDisplayUnit(dimension,system,value) {
    if(dimension==="mass") {
      if(system==="imperial") return value>=units.get("lb").factor
        ? {factor:units.get("lb").factor,label:"lb"} : {factor:units.get("oz").factor,label:"oz"};
      return value>=1000 ? {factor:1000,label:"kg"} : {factor:1,label:"g"};
    }
    if(dimension==="volume") {
      // These are UK imperial measures. Recipe input cups, spoons and fluid
      // ounces continue to use the existing US recipe conversion factors.
      if(system==="imperial") return value>=568.26125
        ? {factor:568.26125,label:"pt"} : {factor:28.4130625,label:"fl oz"};
      return value>=1000 ? {factor:1000,label:"L"} : {factor:1,label:"mL"};
    }
    return null;
  }
  function shoppingMeasuredLabel(amounts,dimension,system,options={}) {
    const {ingredient,sourceUnits=[],decimal=false}=options;
    const info=ingredientInfo(ingredient);
    const reference=info?.weightReference;
    const spoonsOnly=sourceUnits.length>0&&sourceUnits.every(unit=>spoonUnits.has(unit));
    let displayed=amounts;
    let target;
    // Keep small dry spoon totals readable. Convert back from the unrounded
    // normalized mass only when every contributing amount was a spoon measure.
    if(dimension==="mass"&&reference&&spoonsOnly) {
      const volumes=amounts.map(amount=>amount/reference.grams*units.get(reference.unit).factor);
      if(volumes.at(-1)<smallSpoonVolume) {
        displayed=volumes;
        target=spoonDisplayUnit(volumes.at(-1));
      }
    }
    if(dimension==="volume"&&info&&info.measurement!=="volume") {
      if(spoonsOnly) target=spoonDisplayUnit(amounts.at(-1));
      else {
        // Unknown density never turns a dry cup into grams or millilitres.
        // Retain a source volume unit while still adding compatible measures.
        const unit=sourceUnits.find(unit=>unit==="cup")||sourceUnits.find(unit=>units.get(unit)?.kind==="volume");
        if(unit) {
          target={factor:units.get(unit).factor,label:({ml:"mL",l:"L"}[unit]||unit)};
        }
      }
    }
    target=target||shoppingDisplayUnit(dimension,system,amounts.at(-1));
    if(!target) return "";
    const formatter=!decimal&&fractionalUnits.has(target.label)?formatKitchenAmount:numbers.format;
    const values=displayed.map(amount=>formatter(amount/target.factor));
    const label=target.label==="cup"&&!isSingularAmount(values.at(-1))?"cups":target.label;
    return `${values.join("–")} ${label}`;
  }
  function spoonDisplayUnit(volume) {
    const unit=volume>=units.get("tbsp").factor?"tbsp":"tsp";
    return {factor:units.get(unit).factor,label:unit};
  }
  function formatShoppingAmount(baseAmount,dimension,system="metric",options={}) {
    if(typeof baseAmount!=="number"||!Number.isFinite(baseAmount)||baseAmount<0) return "";
    const measured=shoppingMeasuredLabel([baseAmount],dimension,system,options);
    if(measured) return measured;
    if(typeof dimension==="string"&&dimension.startsWith("count:")) {
      const unit=dimension==="count:piece"?"each":dimension.slice("count:".length);
      return quantityLabel(baseAmount,unit,options.decimal?numbers.format:formatKitchenAmount);
    }
    return "";
  }
  function formatShoppingQuantity(quantity,system="metric",scale=1,ingredient) {
    return formatIngredientQuantity(quantity,system,scale,ingredient);
  }
  function formatIngredientQuantity(quantity,system,scale,ingredient,preserveSpoons=false) {
    if(system==="original") return formatQuantity(quantity,"original",scale);
    const ratio=Number.isFinite(scale)&&scale>0?scale:1;
    const parsed=parseQuantity(quantity,ratio);
    if(!parsed) return quantity;
    const {amounts,unitText,note}=parsed;
    const name=unitName(unitText);
    const definition=units.get(aliases.get(name));
    const count=counts.get(name);
    const genericCount=["each","count","pc","pcs"].includes(name);
    if(ratio===1&&name&&!definition&&!count&&!genericCount) return quantity;
    if(definition) {
      // Cooking amounts keep their original spoons even when a scaled shopping
      // total would use weight. Package contents follow the same recipe rule.
      if(preserveSpoons&&spoonUnits.has(aliases.get(name))) return formatQuantity(quantity,"original",ratio);
      const measures=amounts.map(value=>ingredientMeasure(value*definition.factor,definition.kind,ingredient));
      if(measures.some(value=>!value||!Number.isFinite(value.amount))) return quantity;
      const measured=shoppingMeasuredLabel(measures.map(value=>value.amount),measures[0].dimension,system,{ingredient,sourceUnits:[aliases.get(name)]});
      return measured+quantityNote(note,name,false);
    }
    const displayed=amounts.map(formatKitchenAmount);
    const plural=!isSingularAmount(displayed.at(-1));
    const label=count?.[Number(plural)]||(genericCount&&name!=="each"?(plural?"pieces":"piece"):unitText);
    const sizeNote=quantityNote(note,name,plural,size=>formatIngredientQuantity(size,system,1,ingredient,preserveSpoons));
    return `${displayed.join("–")}${label?` ${label}`:""}${sizeNote}`;
  }

  return {
    alternateSystem,defaultSystem,recipeSystem,recipeSwapTarget,swapSystem,
    servingCount,servingOverride,recipeServings,servingScale,saveServingOverride,formatQuantity,formatRecipeQuantity,
    canScaleQuantity,convertibleAmount,parseAmount,ingredientAmount,quantityLabel,formatShoppingQuantity,formatShoppingAmount
  };
})();
