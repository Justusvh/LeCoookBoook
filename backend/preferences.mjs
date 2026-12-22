import {createHash, randomUUID} from "node:crypto";
import {mkdir, readFile, rename, rm, writeFile} from "node:fs/promises";
import {homedir} from "node:os";
import {join} from "node:path";

const colorNames = new Set(["instructions", "ingredients", "temperature", "time"]);
const maxPreferencesBytes = 65536;
const isObject = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
const digest = value => createHash("sha256").update(value).digest("hex");
const isPercentage = (value, maximum) => value === null || (Number.isInteger(value) && value >= 0 && value <= maximum);

function validCookingTextColors(value) {
  if (!isObject(value)) return false;
  return Object.entries(value).every(([mode, colors]) => {
    if (mode !== "light" && mode !== "dark") return false;
    if (colors === null) return true;
    return isObject(colors) && Object.entries(colors).every(([name, color]) =>
      colorNames.has(name) && typeof color === "string" && /^#[\da-f]{6}$/i.test(color));
  });
}

const validators = {
  theme: value => ["system", "light", "dark"].includes(value),
  backgroundFile: value => [null, "", "default.png", "easter.png", "christmas.png"].includes(value),
  backgroundSaturation: value => isPercentage(value, 150),
  backgroundOpacity: value => isPercentage(value, 100),
  cookingTextColors: validCookingTextColors,
  permanentIngredients: value => Array.isArray(value) && value.length <= 100 && value.every(name =>
    typeof name === "string" && name.length <= 160 && Boolean(name.trim()) && !/[\x00-\x1f\x7f]/.test(name)),
  defaultUnitSystem: value => ["original", "metric", "imperial"].includes(value),
  defaultServings: value => value === null || (Number.isSafeInteger(value) && value > 0),
  favouriteRecipes: value => isObject(value) && Object.entries(value).every(([id, selected]) =>
    id.isWellFormed() && id.trim() && !/[\x00-\x1f\x7f]/.test(id) && typeof selected === "boolean")
};

function validPreferences(value) {
  return isObject(value) && Object.entries(value).every(([name, field]) =>
    Object.hasOwn(validators, name) && validators[name](field));
}

function mergePreferences(current, changes) {
  const updated = {...current, ...changes};
  if (Object.hasOwn(changes, "cookingTextColors")) {
    const colors = {...current?.cookingTextColors};
    for (const [mode, values] of Object.entries(changes.cookingTextColors)) {
      if (values === null) delete colors[mode];
      else colors[mode] = values;
    }
    updated.cookingTextColors = colors;
  }
  if (Object.hasOwn(changes, "favouriteRecipes")) {
    const favourites = {...current?.favouriteRecipes, ...changes.favouriteRecipes};
    updated.favouriteRecipes = Object.fromEntries(Object.entries(favourites).filter(([, selected]) => selected));
  }
  return updated;
}

async function readPreferences(file) {
  try {
    const preferences = JSON.parse(await readFile(file, "utf8"));
    if (!validPreferences(preferences)) throw new Error("Invalid saved account preferences.");
    return preferences;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export function createPreferencesStore({directory, deploymentOrigin}) {
  const storage = directory || join(homedir(), ".lecoookboook", "preferences", digest(deploymentOrigin));
  const pendingWrites = new Map();
  const fileFor = subject => join(storage, `${digest(subject)}.json`);

  async function get(subject) {
    return readPreferences(fileFor(subject));
  }

  async function save(subject, request) {
    const {preferences, initialPreferences} = request;
    if (Object.keys(request).some(name => name !== "preferences" && name !== "initialPreferences") ||
      !validPreferences(preferences) || (initialPreferences !== undefined && !validPreferences(initialPreferences))) {
      throw Object.assign(new Error("Check your preferences and try saving again."), {status:400, reason:"invalidPreferences"});
    }
    const file = fileFor(subject);
    const previousWrite = pendingWrites.get(file);
    const write = (async () => {
      // Serialize read and merge for concurrent saves to the same account.
      await previousWrite?.catch(() => {});
      const current = await readPreferences(file) ?? mergePreferences({}, initialPreferences || {});
      const updated = mergePreferences(current, preferences);
      const json = JSON.stringify(updated);
      if (Buffer.byteLength(json) > maxPreferencesBytes) {
        throw Object.assign(new Error("The account preferences are too large to save."), {status:413, reason:"preferencesTooLarge"});
      }
      await mkdir(storage, {recursive:true, mode:0o700});
      const temporary = join(storage, `${randomUUID()}.tmp`);
      try {
        await writeFile(temporary, json, {mode:0o600, flag:"wx", flush:true});
        await rename(temporary, file);
      } catch (error) {
        if (error.code !== "EEXIST") await rm(temporary, {force:true}).catch(() => {});
        throw error;
      }
      return updated;
    })();
    pendingWrites.set(file, write);
    try { return await write; }
    finally { if (pendingWrites.get(file) === write) pendingWrites.delete(file); }
  }

  return {get, save};
}
