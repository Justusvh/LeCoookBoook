import {readFile, writeFile} from "node:fs/promises";
import {setTimeout as delay} from "node:timers/promises";
import {parseArgs} from "node:util";
import {createNeonPool} from "./database.mjs";
import {createNeonPhotos} from "./photos.mjs";
import {createNeonStore} from "./store.mjs";

const configURL = "https://justusvh.github.io/LeCoookBoook/frontend/config.js";
const configEntry = /^\s*appsScriptUrl:\s*"(https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec)"/m;

async function sourceEndpoint() {
  const response = await fetch(configURL, {signal:AbortSignal.timeout(10_000)});
  if (!response.ok) throw new Error("Could not read the public cookbook configuration.");
  const match = configEntry.exec(await response.text());
  if (!match) throw new Error("The live cookbook has no Apps Script endpoint to import from.");
  return match[1];
}

async function readPublic(endpoint, request) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(endpoint, {
        method:"POST", headers:{"Content-Type":"text/plain"}, body:JSON.stringify(request),
        signal:AbortSignal.timeout(30_000)
      });
      if (!response.ok) throw Object.assign(new Error(`Public request failed (${response.status}).`), {status:response.status});
      const result = await response.json();
      if (result.ok && result.data) return result.data;
      throw Object.assign(new Error(`Public cookbook did not return ${request.action}.`), {status:result.error?.status});
    } catch (error) {
      if (attempt === 2 || (error.status && error.status < 500 && ![408, 429].includes(error.status))) throw error;
      await delay(500 * (attempt + 1));
    }
  }
}

async function uploadRecipes({endpoint, recipes, assets, photoStore, cachedPhotos}) {
  const byRecipe = new Map();
  const photos = new Map();
  for (const asset of assets) {
    if (!byRecipe.has(asset.recipeId)) byRecipe.set(asset.recipeId, new Map());
    byRecipe.get(asset.recipeId).set(asset.name, asset);
  }
  let next = 0;
  let completed = 0;
  let preparedPhotos = 0;
  const prepared = new Array(recipes.length);

  async function worker() {
    while (next < recipes.length) {
      const index = next++;
      const recipe = recipes[index];
      const images = [];
      for (const name of recipe.image_paths ?? []) {
        if (typeof name === "string" && /^https?:\/\//i.test(name)) {
          images.push(name);
          continue;
        }
        const asset = byRecipe.get(recipe.id)?.get(name);
        if (!asset?.key) throw new Error(`Missing public photo metadata for recipe ${recipe.id}.`);
        const cached = cachedPhotos.get(asset.key);
        if (cached && photoStore.coverFor(cached)) {
          images.push(cached);
          continue;
        }
        if (!photos.has(asset.key)) {
          const task = readPublic(endpoint, {action:"publicImage", recipeId:recipe.id, name, key:asset.key}).then(async ({base64}) => {
            if (typeof base64 !== "string") throw new Error(`The public photo for ${recipe.id} has no image data.`);
            const url = await photoStore.publishPhoto(Buffer.from(base64, "base64"));
            cachedPhotos.set(asset.key,url);
            preparedPhotos++;
            return url;
          });
          photos.set(asset.key, task);
        }
        images.push(await photos.get(asset.key));
      }
      const coverThumbnail = photoStore.coverFor(images[0]);
      prepared[index] = {...recipe, image_paths:images, ...(coverThumbnail && {coverThumbnail})};
      completed++;
      if (completed % 25 === 0 || completed === recipes.length) {
        console.log(`Prepared ${completed}/${recipes.length} recipes and ${preparedPhotos} photos.`);
      }
    }
  }

  // Keep the live Apps Script load bounded and report any failure before publishing to Postgres.
  const results = await Promise.allSettled(Array.from({length:Math.min(4, recipes.length)}, worker));
  const failure = results.find(result => result.status === "rejected");
  if (failure) throw failure.reason;
  return prepared;
}

async function main() {
  const {values:args} = parseArgs({options:{"dry-run":{type:"boolean"}, replace:{type:"boolean"},
    "owner-export":{type:"string"}, "photo-cache":{type:"string"}, "prepare-photos":{type:"boolean"}}});
  const endpoint = await sourceEndpoint();
  const live = await readPublic(endpoint, {action:"publicCatalog", snapshotVersion:null});
  if (!live.recipes?.length || !Array.isArray(live.assets) || !live.settings || !live.snapshotVersion) {
    throw new Error("The public cookbook did not return a versioned catalog with recipes and photo metadata.");
  }
  const owner = args["owner-export"] ? JSON.parse(await readFile(args["owner-export"],"utf8")) : null;
  if (owner) {
    const ids = new Set(owner.recipes?.map(({id}) => id));
    if (owner.formatVersion !== 1 || owner.snapshotVersion !== live.snapshotVersion ||
        !Array.isArray(owner.recipes) || owner.recipes.length !== live.recipes.length || ids.size !== live.recipes.length ||
        live.recipes.some(({id}) => !ids.has(id))) {
      throw new Error("The private export does not match the live recipe snapshot. Obtain a fresh export before importing.");
    }
    if (!Array.isArray(owner.contributors) || !Array.isArray(owner.legacyPreferences) ||
        !Array.isArray(owner.pendingDrafts) || !Array.isArray(owner.visitors)) {
      throw new Error("The owner export is missing account or draft records.");
    }
    if (owner.pendingDrafts.length) throw new Error(`The owner export contains ${owner.pendingDrafts.length} pending drafts. Resolve their migration before cutover.`);
    console.log(`Owner export contains ${owner.contributors.length} contributors, ${owner.legacyPreferences.length} preference records, and ${owner.visitors.length} visitor IDs.`);
  }
  const catalog = owner ? {...live, recipes:owner.recipes} : live;
  console.log(`Public snapshot contains ${catalog.recipes.length} recipes and ${catalog.assets.length} photo references.`);
  if (args["dry-run"]) return;
  const photoStore = createNeonPhotos();
  if (!photoStore) throw new Error("Load storage credentials for the intended Neon branch.");
  const cachePath = args["photo-cache"];
  const cachedPhotos = new Map();
  if (cachePath) {
    try {
      const entries = JSON.parse(await readFile(cachePath,"utf8"));
      for (const [key,url] of entries) if (typeof key === "string" && photoStore.coverFor(url)) cachedPhotos.set(key,url);
    } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  const prepare = async recipes => {
    try { return await uploadRecipes({endpoint, recipes, assets:catalog.assets, photoStore, cachedPhotos}); }
    finally { if (cachePath) await writeFile(cachePath,JSON.stringify([...cachedPhotos]),{mode:0o600}); }
  };
  if (args["prepare-photos"]) {
    if (!cachePath) throw new Error("Use --photo-cache with --prepare-photos to reuse the prepared images during cutover.");
    await prepare(catalog.recipes);
    return;
  }
  const pool = createNeonPool(process.env, 2);
  try {
    const store = createNeonStore(pool);
    const existing = new Set((await store.manifest()).entries.map(({id}) => id));
    const replace = Boolean(args.replace || owner);
    if (owner) {
      const sourceIds = new Set(catalog.recipes.map(({id}) => id));
      if ([...existing].some(id => !sourceIds.has(id))) {
        throw new Error("The target contains recipes absent from the source snapshot. Reconcile them before the owner import.");
      }
    }
    const pending = catalog.recipes.filter(({id}) => replace || !existing.has(id));
    if (!pending.length) { console.log("All source recipes are already present."); return; }
    const recipes = await prepare(pending);
    const latest = await readPublic(endpoint, {action:"publicCatalog", snapshotVersion:catalog.snapshotVersion});
    if (!latest.unchanged || latest.snapshotVersion !== catalog.snapshotVersion) {
      throw new Error("The live catalog changed during the copy. Run the import again to use a coherent snapshot.");
    }
    const counts = await store.importCatalog({recipes, settings:catalog.settings, ...(owner && {
      contributors:owner.contributors, legacyPreferences:owner.legacyPreferences,
      visitors:owner.visitors, pendingDrafts:owner.pendingDrafts
    })}, {replace});
    console.log(JSON.stringify(counts));
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
