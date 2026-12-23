import {setTimeout as delay} from "node:timers/promises";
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

async function uploadRecipes({endpoint, recipes, assets, photoStore}) {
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
        if (!photos.has(asset.key)) {
          const task = readPublic(endpoint, {action:"publicImage", recipeId:recipe.id, name, key:asset.key}).then(async ({base64}) => {
            if (typeof base64 !== "string") throw new Error(`The public photo for ${recipe.id} has no image data.`);
            const url = await photoStore.publishPhoto(Buffer.from(base64, "base64"));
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
  const args = new Set(process.argv.slice(2));
  if ([...args].some(arg => !["--dry-run", "--replace"].includes(arg))) {
    throw new Error("Usage: node [--env-file=.env.local] neon/import-public.mjs [--dry-run] [--replace]");
  }
  const endpoint = await sourceEndpoint();
  const catalog = await readPublic(endpoint, {action:"publicCatalog", snapshotVersion:null});
  if (!catalog.recipes?.length || !Array.isArray(catalog.assets) || !catalog.settings || !catalog.snapshotVersion) {
    throw new Error("The public cookbook did not return a versioned catalog with recipes and photo metadata.");
  }
  console.log(`Public snapshot contains ${catalog.recipes.length} recipes and ${catalog.assets.length} photo references.`);
  if (args.has("--dry-run")) return;
  const photoStore = createNeonPhotos();
  if (!process.env.DATABASE_URL || !photoStore) throw new Error("Load database and storage credentials for the intended Neon branch.");
  const pool = createNeonPool(process.env, 2);
  try {
    const store = createNeonStore(pool);
    const existing = new Set((await store.manifest()).entries.map(({id}) => id));
    const replace = args.has("--replace");
    const pending = catalog.recipes.filter(({id}) => replace || !existing.has(id));
    if (!pending.length) { console.log("All source recipes are already present."); return; }
    const recipes = await uploadRecipes({endpoint, recipes:pending, assets:catalog.assets, photoStore});
    const latest = await readPublic(endpoint, {action:"publicCatalog", snapshotVersion:catalog.snapshotVersion});
    if (!latest.unchanged || latest.snapshotVersion !== catalog.snapshotVersion) {
      throw new Error("The live catalog changed during the copy. Run the import again to use a coherent snapshot.");
    }
    const counts = await store.importCatalog({recipes, settings:catalog.settings}, {replace});
    console.log(JSON.stringify(counts));
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
