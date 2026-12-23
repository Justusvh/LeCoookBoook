const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const {gzipSync, gunzipSync} = require("node:zlib");

const script = readFileSync(path.join(__dirname, "../apps-script/Drive.gs"), "utf8");
const config = {driveFolderId:"cookbook", draftsFolderId:"drafts"};
const admin = {role:"admin", sub:"admin-id", email:"admin@example.test"};
const writer = {role:"writer", sub:"writer-id", email:"writer@example.test", authoritative:true};
const other = {role:"writer", sub:"other-id", email:"other@example.test"};
const reader = {role:"reader", sub:"reader-id", email:"reader@example.test"};
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==", "base64");
const dataPhoto = `data:image/png;base64,${png.toString("base64")}`;
const saveId = "93a89ee8-44ed-4db4-b000-640574d0d480";
const laterSaveId = "af548792-2249-438d-a001-120516935b63";
const plain = value => JSON.parse(JSON.stringify(value));
const defaultMeatTypeColors = {
  Poultry:"#B45309", Beef:"#B91C1C", Pork:"#BE185D", Fish:"#0369A1", Vegetarian:"#4D7C0F", Vegan:"#047857"
};

function fixture() {
  let counter = 0;
  let clock = 0;
  let now = Date.UTC(2026, 11, 21);
  let propertySweeps = 0;
  let locked = false;
  let failWrite = () => false;
  let onSleep = () => {};
  const items = new Map();
  const cached = new Map();
  const cacheLifetimes = new Map();
  const properties = new Map();

  function iterator(items) {
    let count = 0;
    return {hasNext:() => count < items.length, next:() => items[count++]};
  }

  function blob(contents, type = "application/octet-stream", name = "") {
    const bytes = typeof contents === "string" ? Buffer.from(contents, "utf8") : Buffer.from(contents);
    return {bytes, type, name, getBytes:() => [...bytes], getContentType:() => type, getDataAsString:() => bytes.toString("utf8")};
  }

  function add(id, name, parent, data) {
    const item = {
      id, name, parent, data, trashed:false, updated:++clock, access:"PRIVATE", editors:[], viewers:[],
      getId() { return this.id; },
      getName() { return this.name; },
      getParents() { return iterator(this.parent ? [items.get(this.parent)] : []); },
      isTrashed() { return this.trashed; },
      setTrashed(value) { this.trashed = value; return this; },
      getOwner() { return {getEmail:() => "operator@example.test"}; },
      getEditors() { return this.editors.map(email => ({getEmail:() => email})); },
      getViewers() { return this.viewers; },
      getSharingAccess() { return this.access; },
      getLastUpdated() { return new Date(this.updated); },
      getMimeType() { return this.data?.type || "application/vnd.google-apps.folder"; },
      getSize() { return this.data?.bytes.length || 0; },
      getBlob() { return this.data; },
      getThumbnail() { return null; },
      setContent(content) {
        if (failWrite(this, content)) throw new Error("Unsuccessful Drive write");
        this.data = blob(content, this.data.type, this.name);
        this.updated = ++clock;
        return this;
      },
      makeCopy(copyName, destination) {
        return add(`item-${++counter}`, copyName, destination.id, blob(this.data.bytes, this.data.type, copyName));
      },
      getFiles() { return iterator([...items.values()].filter(item => item.parent === this.id && item.data)); },
      getFolders() { return iterator([...items.values()].filter(item => item.parent === this.id && !item.data)); },
      getFilesByName(name) { return iterator([...items.values()].filter(item => item.parent === this.id && item.data && item.name === name)); },
      getFoldersByName(name) { return iterator([...items.values()].filter(item => item.parent === this.id && !item.data && item.name === name)); },
      createFolder(name) { return add(`item-${++counter}`, name, this.id); },
      createFile(contents) { return add(`item-${++counter}`, contents.name, this.id, contents); }
    };
    items.set(id, item);
    return item;
  }

  function lookup(id, file) {
    const item = items.get(id);
    if (!item || Boolean(item.data) !== file) throw new Error("Drive item unavailable");
    return item;
  }

  const context = {
    cookbookCatalogCacheSeconds:15 * 60,
    Date:class extends Date { static now() { return now; } },
    DriveApp:{Access:{PRIVATE:"PRIVATE"}, getFileById:id => lookup(id, true), getFolderById:id => lookup(id, false)},
    Utilities:{
      DigestAlgorithm:{SHA_256:"sha256"}, Charset:{UTF_8:"utf8"}, newBlob:blob,
      base64Encode:bytes => Buffer.from(bytes).toString("base64"),
      base64EncodeWebSafe:bytes => Buffer.from(bytes).toString("base64url"),
      base64Decode:encoded => [...Buffer.from(encoded, "base64")],
      gzip:value => blob(gzipSync(value.bytes), "application/gzip"),
      ungzip:value => blob(gunzipSync(value.bytes), "application/json"),
      computeDigest:(algorithm, contents) => [...createHash(algorithm).update(contents, "utf8").digest()],
      sleep(milliseconds) {
        assert.equal(locked, false);
        now += milliseconds;
        onSleep();
      }
    },
    CacheService:{getScriptCache:() => ({
      putAll(values, seconds) {
        for (const [key, value] of Object.entries(values)) {
          cached.set(key, value);
          cacheLifetimes.set(key, seconds);
        }
      },
      put:(key, value) => cached.set(key, value),
      get:key => cached.get(key) || null
    })},
    PropertiesService:{getScriptProperties:() => ({
      getProperty:key => properties.get(key) || null,
      getProperties:() => Object.fromEntries(properties),
      getKeys() { propertySweeps++; return [...properties.keys()]; },
      deleteProperty:key => properties.delete(key),
      setProperty:(key, value) => properties.set(key, value)
    })},
    LockService:{getScriptLock:() => ({
      tryLock() { if (locked) return false; locked = true; return true; },
      releaseLock() { locked = false; }
    })}
  };
  vm.runInNewContext(`${script}\nglobalThis.storage = AppsScriptDrive;`, context);
  add("root", "My Drive");
  add("cookbook", "Original cookbook", "root");
  add("drafts", "Private contributions", "root");
  add("outside", "Unrelated Drive folder", "root");
  return {
    items, blob, cached, cacheLifetimes, storage:context.storage, folder:(id, parent, name = id) => add(id, name, parent),
    put:(id, parent, name, contents, type = "application/json") => add(id, name, parent,
      blob(type === "application/json" ? JSON.stringify(contents) : contents, type, name)),
    fail:predicate => { failWrite = predicate; },
    onSleep:callback => { onSleep = callback; },
    properties, propertySweeps:() => propertySweeps,
    now:() => now,
    advanceTime:milliseconds => { now += milliseconds; },
    advanceDay:() => { now += 86400000; return Math.floor(now / 86400000); }
  };
}

function denied(operation, status, reason) {
  assert.throws(operation, error => error.status === status && error.reason === reason);
}

function legacyDraft(f, recipe, published = null) {
  const hash = value => createHash("sha256").update(value).digest("base64url");
  const folder = f.folder(`legacy-draft-${recipe.id}`, "drafts", `recipe-${hash(recipe.id)}`);
  const pending = {
    base:published ? hash(JSON.stringify(JSON.parse(published.getBlob().getDataAsString()))) : null,
    recipe:{category:"Uncategorized", author:writer.email, ...recipe}
  };
  f.put(`legacy-record-${recipe.id}`, folder.id, "contribution.json", {
    id:recipe.id, owner:writer.sub, publishedFileId:published?.id, pending
  });
  return folder;
}

const driveWriteKey = (kind, id) => `cookbook-drive-write:${kind}:${createHash("sha256").update(id).digest("base64url")}`;

function catalogSnapshot(title = "Soup") {
  return {
    revision:"initial",
    snapshotVersion:"v".repeat(43),
    catalog:{
      recipes:[{id:"soup", title, canModify:false, image_paths:["soup.png"]}],
      settings:{categories:["Dinner"]},
      assets:[{recipeId:"soup", name:"soup.png", key:"p".repeat(43), mimeType:"image/png"}]
    }
  };
}

test("the two private snapshot slots are independent and survive cache eviction", () => {
  const f = fixture();
  const {storage} = f;
  assert.equal(storage.readPublicSnapshot(config, "a"), null);
  const first = catalogSnapshot();
  storage.writePublicSnapshot(config, "a", first);
  const [file] = [...f.items.values()].filter(item => item.parent === "drafts");
  assert.match(file.name, /^published-catalog-[\w-]{43}-a\.json$/);
  const {payload} = JSON.parse(file.getBlob().getDataAsString());
  assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(payload, "base64")).toString("utf8")), first);

  f.cached.clear();
  f.items.get("cookbook").getFiles = () => assert.fail("Should not scan recipe files");
  assert.deepEqual(plain(storage.readPublicSnapshot(config, "a")), first);
  assert.equal(storage.readPublicSnapshot(config, "b"), null);
  const updated = {...catalogSnapshot("Updated soup"), revision:"updated"};
  storage.writePublicSnapshot(config, "b", updated);
  const stagedFile = [...f.items.values()].find(item => item.name.endsWith("-b.json"));
  assert.equal(stagedFile.parent, "drafts");
  assert.deepEqual(plain(storage.readPublicSnapshot(config, "a")), first);
  assert.deepEqual(plain(storage.readPublicSnapshot(config, "b")), updated);

  f.fail(item => item.id === stagedFile.id);
  assert.throws(() => storage.writePublicSnapshot(config, "b", catalogSnapshot("Failed stage")), /Unsuccessful Drive write/);
  f.fail(() => false);
  assert.deepEqual(plain(storage.readPublicSnapshot(config, "a")), first);
  assert.deepEqual(plain(storage.readPublicSnapshot(config, "b")), updated);

  f.folder("another-cookbook", "root");
  const anotherConfig = {...config, driveFolderId:"another-cookbook"};
  assert.equal(storage.readPublicSnapshot(anotherConfig, "a"), null);
  storage.writePublicSnapshot(anotherConfig, "a", updated);
  assert.deepEqual(plain(storage.readPublicSnapshot(anotherConfig, "a")), updated);
  assert.deepEqual(plain(storage.readPublicSnapshot(config, "a")), first);
});

test("the private snapshot can store a complete catalog larger than the uncompressed Drive document limit", () => {
  const f = fixture();
  const snapshot = catalogSnapshot();
  const ingredients = Array.from({length:60}, () => ({name:"A long pantry ingredient name", quantity:"2 tsp"}));
  snapshot.catalog.recipes = Array.from({length:900}, (_, index) => ({
    id:`recipe-${index}`, title:`Test recipe ${index}`, image_paths:[], canModify:false, ingredients
  }));
  snapshot.catalog.assets = [];
  assert.ok(Buffer.byteLength(JSON.stringify(snapshot)) > 2 * 1024 * 1024);
  f.storage.writePublicSnapshot(config, "a", snapshot);
  const [file] = [...f.items.values()].filter(item => item.parent === "drafts");
  assert.ok(file.getSize() < 2 * 1024 * 1024);
  assert.deepEqual(plain(f.storage.readPublicSnapshot(config, "a")), snapshot);
});

test("the public snapshot write lease waits for other writers while readers use the committed slot", () => {
  const f = fixture();
  const {storage} = f;
  const first = catalogSnapshot();
  storage.writePublicSnapshot(config, "a", first);
  const key = driveWriteKey("public-catalog", JSON.stringify([config.driveFolderId, config.draftsFolderId]));
  const started = f.now();
  f.properties.set(key, String(started + 20000));
  assert.deepEqual(plain(storage.readPublicSnapshot(config, "a")), first);
  assert.equal(f.now(), started);
  assert.equal(storage.withPublicSnapshotWrite(config, () => f.now()), started + 20000);
  assert.equal(f.properties.has(key), false);

  f.properties.set(key, String(f.now() + 60000));
  denied(() => storage.withPublicSnapshotWrite(config, () => assert.fail("Should not stage while another writer holds the lease")),
    503, "busy");
  assert.equal(f.now(), started + 20000 + 45000);
});

test("invalid or shared catalog snapshot files are ignored without weakening private Drive checks", () => {
  const f = fixture();
  const {storage} = f;
  const snapshot = catalogSnapshot();
  const invalid = structuredClone(snapshot);
  invalid.catalog.recipes[0].author = admin.email;
  denied(() => storage.writePublicSnapshot(config, "a", invalid), 503, "invalidCatalogSnapshot");
  denied(() => storage.writePublicSnapshot(config, "a", {...snapshot, scannedAt:f.now()}), 503, "invalidCatalogSnapshot");
  denied(() => storage.writePublicSnapshot(config, "unrelated", snapshot), 503, "invalidCatalogSlot");
  assert.equal(storage.readPublicSnapshot(config, "unrelated"), null);
  storage.writePublicSnapshot(config, "a", snapshot);
  const [file] = [...f.items.values()].filter(item => item.parent === "drafts");

  file.setContent(JSON.stringify({payload:gzipSync(JSON.stringify(invalid)).toString("base64")}));
  assert.equal(storage.readPublicSnapshot(config, "a"), null);
  file.setContent(JSON.stringify({payload:"not-gzip"}));
  assert.equal(storage.readPublicSnapshot(config, "a"), null);
  storage.writePublicSnapshot(config, "a", snapshot);

  file.viewers.push("viewer@example.test");
  assert.equal(storage.readPublicSnapshot(config, "a"), null);
  denied(() => storage.writePublicSnapshot(config, "a", snapshot), 503, "catalogSnapshotNotPrivate");
  file.viewers.length = 0;
  f.items.get("drafts").viewers.push("viewer@example.test");
  assert.equal(storage.readPublicSnapshot(config, "a"), null);
  denied(() => storage.writePublicSnapshot(config, "a", snapshot), 503, "draftsNotPrivate");
});

test("another recipe can save during a Drive write while the first recipe stays reserved through catalog publication", () => {
  const f = fixture();
  const first = {id:"first", title:"First", creatorSub:writer.sub};
  const second = {id:"second", title:"Second", creatorSub:writer.sub};
  f.put("first-file", "cookbook", "first.json", first);
  f.put("second-file", "cookbook", "second.json", second);
  f.fail(file => {
    if (file.id === "first-file") {
      denied(() => f.storage.rate(writer, first.id, 4, config), 503, "busy");
      const saved = f.storage.update(writer, second.id, {...second, title:"Second updated"}, config);
      assert.equal(saved.title, "Second updated");
    }
    return false;
  });
  f.storage.update(writer, first.id, {...first, title:"First updated"}, config, () => {
    denied(() => f.storage.remove(writer, first.id, config), 503, "busy");
    assert.deepEqual(plain(f.storage.exportCatalog(config)).recipes.map(recipe => recipe.title).sort(), ["First updated", "Second updated"]);
  });
  const limit = [...f.properties].find(([key]) => /^contribution-limit-[\w-]{43}$/.test(key));
  assert.equal(JSON.parse(limit[1]).hourly, 2);
  assert.equal(f.storage.rate(writer, first.id, 4, config).myRating, 4);
});

test("a recipe can reuse a legacy folder photo uploaded by another save", () => {
  const f = fixture();
  const first = {id:"first", title:"First", creatorSub:writer.sub};
  const second = {id:"second", title:"Second", creatorSub:writer.sub};
  f.put("first-file", "cookbook", "first.json", first);
  f.put("second-file", "cookbook", "second.json", second);
  const name = `image-${createHash("sha256").update(png.toString("base64")).digest("base64url")}.png`;
  const reserved = driveWriteKey("photo", JSON.stringify(["cookbook", name]));
  f.properties.set(reserved, String(f.now() + 600000));
  let waits = 0;
  f.onSleep(() => {
    assert.equal(++waits, 1);
    f.put("shared-photo", "cookbook", name, png, "image/png");
    f.properties.delete(reserved);
  });
  const saved = f.storage.update(writer, second.id, {...second, image_paths:[dataPhoto]}, config);
  assert.equal(waits, 1);
  assert.deepEqual(plain(saved.image_paths), [name]);
  assert.deepEqual([...f.items.values()].filter(item => item.name === name).map(item => item.id), ["shared-photo"]);
});

test("new recipes wait for the same missing category folder while other categories can save", () => {
  const f = fixture();
  f.folder("recipe-index", "cookbook", "recipes");
  const reserved = driveWriteKey("folder", JSON.stringify(["recipe-index", "dinner"]));
  f.properties.set(reserved, String(f.now() + 600000));
  let waits = 0;
  f.onSleep(() => {
    assert.equal(++waits, 1);
    const saved = f.storage.create(writer, {id:"eggs", title:"Eggs", category:"Breakfast"}, config);
    assert.equal(saved.id, "eggs");
    f.folder("dinner-category", "recipe-index", "dinner");
    f.properties.delete(reserved);
  });
  const saved = f.storage.create(writer, {id:"soup", title:"Soup", category:"Dinner"}, config);
  assert.equal(saved.id, "soup");
  assert.equal(waits, 1);
  assert.deepEqual([...f.items.values()].filter(item => item.name === "dinner").map(item => item.id), ["dinner-category"]);
  assert.deepEqual(plain(f.storage.exportCatalog(config)).recipes.map(recipe => recipe.id).sort(), ["eggs", "soup"]);
});

test("failed and expired recipe reservations allow a retry", () => {
  const f = fixture();
  const recipe = {id:"dinner", title:"Dinner", creatorSub:writer.sub};
  f.put("dinner-file", "cookbook", "dinner.json", recipe);
  const reserved = driveWriteKey("recipe", recipe.id);
  const abandoned = driveWriteKey("recipe", "abandoned");
  f.properties.set(reserved, String(f.now() + 600000));
  f.properties.set(abandoned, String(f.now() + 600000));
  denied(() => f.storage.update(writer, recipe.id, recipe, config), 503, "busy");
  f.advanceDay();
  f.fail(file => file.id === "dinner-file");
  assert.throws(() => f.storage.update(writer, recipe.id, recipe, config), /Unsuccessful Drive write/);
  assert.equal(f.properties.has(reserved), false);
  assert.equal(f.properties.has(abandoned), false);
  f.fail(() => false);
  assert.equal(f.storage.update(writer, recipe.id, {...recipe, title:"Dinner updated"}, config).title, "Dinner updated");
});

test("a recipe committed to Drive can be confirmed while its response and public catalog update are still pending", () => {
  const f = fixture();
  const input = {id:"salad", title:"  Chopped salad  ", image_paths:[dataPhoto]};
  const root = f.items.get("cookbook");
  const getFiles = root.getFiles;
  let saved;
  assert.throws(() => f.storage.create(writer, input, config, recipe => {
    saved = plain(recipe);
    root.getFiles = () => { throw new Error("Confirming a committed recipe should use its cached file location"); };
    assert.deepEqual(plain(f.storage.confirmSave(writer, input.id, saveId, config)), saved);
    denied(() => f.storage.confirmSave(writer, input.id, saveId, config, () => assert.fail("Cannot republish an in-flight save")),
      503, "busy");
    root.getFiles = getFiles;
    throw new Error("The catalog response was lost");
  }, saveId), /The catalog response was lost/);
  assert.equal(saved.title, "Chopped salad");
  assert.match(saved.image_paths[0], /^image-.+\.png$/);
  assert.equal(Object.hasOwn(saved, "saveReceipts"), false);
  assert.equal(f.storage.confirmSave(admin, input.id, saveId, config), null);
  denied(() => f.storage.confirmSave(reader, input.id, saveId, config), 403, "readerOnly");
  denied(() => f.storage.confirmSave(writer, input.id, "invalid", config), 400, "invalidRecipe");
  assert.equal(f.storage.confirmSave(writer, input.id, laterSaveId, config), null);
  assert.equal(f.storage.confirmSave(writer, "different-recipe", saveId, config), null);
  assert.equal(Object.hasOwn(f.storage.list(admin, config).recipes[0], "saveReceipts"), false);
  assert.equal(Object.hasOwn(f.storage.exportCatalog(config).recipes[0], "saveReceipts"), false);
  root.getFiles = () => { throw new Error("Retrying publication should locate only the saved recipe and its photo"); };
  assert.deepEqual(plain(f.storage.confirmSave(writer, input.id, saveId, config, (recipe, assets, replay) => {
    assert.equal(replay, true);
    assert.deepEqual(plain(recipe), saved);
    assert.deepEqual(plain(assets).map(asset => [asset.recipeId, asset.name]), [[saved.id, saved.image_paths[0]]]);
    denied(() => f.storage.update(writer, input.id, {...saved, title:"Edit from another request"}, config), 503, "busy");
  })), saved);
  root.getFiles = getFiles;
  f.cached.clear();
  assert.deepEqual(plain(f.storage.confirmSave(writer, input.id, saveId, config)), saved);
  const file = [...f.items.values()].find(item => item.name === "chopped-salad.json");
  file.parent = "outside";
  assert.equal(f.storage.confirmSave(writer, input.id, saveId, config), null);
});

test("replaying a recorded recipe save returns the current recipe without overwriting a later edit", () => {
  const f = fixture();
  const input = {id:"salad", title:"Chopped salad"};
  f.properties.set(driveWriteKey("recipe", input.id), String(f.now() + 600000));
  denied(() => f.storage.confirmSave(writer, input.id, saveId, config), 503, "busy");
  f.properties.delete(driveWriteKey("recipe", input.id));
  denied(() => f.storage.create(writer, input, config, undefined, "bad-id"), 400, "invalidRecipe");

  const saved = f.storage.create(writer, input, config, undefined, saveId);
  denied(() => f.storage.create(other, input, config, undefined, saveId), 409, "recipeAlreadyExists");
  const updatedInput = {...saved,title:"Newer salad"};
  const updated = f.storage.update(writer, input.id, updatedInput, config, undefined, laterSaveId);
  const file = [...f.items.values()].find(item => item.name === "chopped-salad.json");
  const writtenAt = file.getLastUpdated().getTime();

  let published;
  assert.deepEqual(plain(f.storage.create(writer, input, config, (recipe, _assets, replay) => {
    assert.equal(replay,true);
    published=plain(recipe);
  }, saveId)), plain(updated));
  assert.deepEqual(published,plain(updated));
  assert.deepEqual(plain(f.storage.update(writer, input.id, updatedInput, config, undefined, laterSaveId)), plain(updated));
  assert.equal(file.getLastUpdated().getTime(), writtenAt);
  const limit = [...f.properties].find(([key]) => /^contribution-limit-[\w-]{43}$/.test(key));
  assert.equal(JSON.parse(limit[1]).hourly, 2);

  const newest = f.storage.update(writer, input.id, {...updated,title:"Another edit"}, config);
  assert.deepEqual(plain(f.storage.confirmSave(writer, input.id, saveId, config)), plain(newest));
});

test("exports the existing flat and nested cookbook with only linked photos and public recipe fields", () => {
  const f = fixture();
  f.folder("recipe-index", "cookbook", "recipes");
  f.folder("dinner", "recipe-index");
  f.folder("soup-folder", "dinner");
  f.folder("old-folder", "cookbook", "flat-recipe");
  f.folder("backgrounds", "cookbook");
  f.put("old-doc", "old-folder", "recipe.json", {id:"old", title:"Old recipe", author:"past-owner@example.test", cook_time:20});
  f.put("root-doc", "cookbook", "old-root.json", {id:"root-recipe", title:"Root recipe"});
  f.put("nested-doc", "soup-folder", "soup.json", {
    id:"soup", title:"Soup", category:"Dinner", author:writer.email, driveId:"private1", pending:true,
    ingredients:[{id:"oil", name:"Olive oil", quantity:"2 tsp", notesOwner:writer.email}],
    steps:[
      {action:"Heat oil", ingredient_ids:["oil"], duration_seconds:25, notesOwner:writer.email,
        produces:{id:"oil-mixture", name:"Seasoned oil", notesOwner:writer.email}},
      {action:"Stir in the seasoned oil", prepared_ids:["oil-mixture"]}
    ],
    image_paths:["soup.png", "missing.jpg", "https://photos.example.test/soup.jpg", "../outside.png", "https://me:password@photos.example.test/no.jpg"]
  });
  const image = f.put("private-drive-photo-id", "soup-folder", "soup.png", png, "image/png");
  f.put("unlinked", "soup-folder", "unlinked.png", png, "image/png");
  f.put("settings", "cookbook", "cookbook-settings.json", {categories:["Dinner"], originColors:{France:"#123456"}, owner:admin.email});
  f.put("external", "outside", "recipe.json", {id:"outside", title:"Not a cookbook recipe"});
  f.put("background-decoy", "backgrounds", "decoy.json", {id:"background", title:"Not a recipe"});
  f.put("private-draft-decoy", "drafts", "recipe.json", {id:"private", title:"Private draft"});
  const exportConfig = {driveFolderId:config.driveFolderId};
  const result = plain(f.storage.exportCatalog(exportConfig));
  assert.deepEqual(result.recipes.map(recipe => recipe.id).sort(), ["old", "root-recipe", "soup"]);
  const soup = result.recipes.find(recipe => recipe.id === "soup");
  assert.deepEqual(soup, {
    id:"soup", title:"Soup", category:"Dinner",
    ingredients:[{id:"oil", name:"Olive oil", quantity:"2 tsp"}],
    steps:[
      {action:"Heat oil", ingredient_ids:["oil"], duration_seconds:25, produces:{id:"oil-mixture", name:"Seasoned oil"}},
      {action:"Stir in the seasoned oil", prepared_ids:["oil-mixture"]}
    ],
    image_paths:["soup.png", "missing.jpg", "https://photos.example.test/soup.jpg"], canModify:false
  });
  assert.deepEqual(result.settings, {schema_version:1, categories:["Dinner"], meatTypeColors:defaultMeatTypeColors});
  assert.equal(result.assets.length, 1);
  const [{key, name, recipeId, mimeType}] = result.assets;
  assert.match(key, /^[\w-]{43}$/);
  assert.equal(JSON.stringify(result).includes(image.id), false);
  assert.equal(name, "soup.png");
  assert.equal(recipeId, "soup");
  assert.equal(mimeType, "image/png");
  assert.deepEqual(plain(f.storage.exportPhoto(exportConfig, recipeId, name, key)), {mimeType, base64:png.toString("base64")});
  denied(() => f.storage.exportPhoto(config, recipeId, "unlinked.png", key), 404, "assetNotFound");
  image.updated++;
  denied(() => f.storage.exportPhoto(config, recipeId, name, key), 409, "photoChanged");
  const refreshed = f.storage.exportCatalog(config).assets[0];
  assert.notEqual(refreshed.key, key);
  image.parent = "outside";
  denied(() => f.storage.exportPhoto(config, recipeId, name, refreshed.key), 409, "photoChanged");
});

test("the public scan reuses the folder listing and indexes only linked usable photos", t => {
  const f = fixture();
  const folder = f.folder("recipe-folder", "cookbook");
  const doc = f.put("primary-doc", folder.id, "recipe.json", {
    id:"soup", title:"Soup", image_paths:["shared.png", "duplicate.png", "oversized.png"]
  });
  f.put("other-doc", folder.id, "second.json", JSON.stringify({
    id:"salad", title:"Salad", image_paths:["shared.png"]
  }), "text/plain");
  const photo = f.put("real-photo", folder.id, "shared.png", png, "image/png");
  const trashed = f.put("trashed-photo", folder.id, "shared.png", png, "image/png");
  trashed.trashed = true;
  f.put("duplicate-one", folder.id, "duplicate.png", png, "image/png");
  f.put("duplicate-two", folder.id, "duplicate.png", png, "image/png");
  const large = f.put("large-photo", folder.id, "oversized.png", png, "image/png");
  large.getSize = () => 9 * 1024 * 1024;
  f.put("unlinked-photo", folder.id, "unlinked.png", png, "image/png");
  f.put("shared-name-text", folder.id, "shared.png", "unrelated", "text/plain");
  f.put("settings", "cookbook", "cookbook-settings.json", {categories:["Dinner"]});
  f.folder("backgrounds", "cookbook");
  f.put("background", "backgrounds", "shared.png", png, "image/png");
  const listing = t.mock.method(folder, "getFiles");
  const name = t.mock.method(doc, "getName");
  const size = t.mock.method(photo, "getSize");
  const mimeType = t.mock.method(photo, "getMimeType");
  const id = t.mock.method(photo, "getId");
  folder.getFilesByName = () => assert.fail("The catalog should use its existing folder listing for photos");
  photo.getBlob = () => assert.fail("The catalog should load photo metadata without the image bytes");

  const catalog = plain(f.storage.exportCatalog(config));
  assert.deepEqual(catalog.recipes.map(recipe => recipe.id), ["soup", "salad"]);
  assert.deepEqual(catalog.assets.map(asset => [asset.recipeId, asset.name]), [["soup", "shared.png"], ["salad", "shared.png"]]);
  assert.equal(catalog.assets[0].key, catalog.assets[1].key);
  for (const method of [listing, name, size, mimeType, id]) assert.equal(method.mock.callCount(), 1);
});

test("an evicted public photo location is recovered without scanning the cookbook", () => {
  const f = fixture();
  const folder = f.folder("soup-folder", "cookbook");
  const recipe = {id:"soup", title:"Soup", image_paths:["soup.png"]};
  const file = f.put("recipe", folder.id, "recipe.json", recipe);
  const photo = f.put("photo", folder.id, "soup.png", png, "image/png");
  const {assets:[{recipeId, name, key}]} = f.storage.exportCatalog(config);
  assert.deepEqual([...f.cacheLifetimes].filter(([key]) => key.startsWith("export-")).map(([, seconds]) => seconds), [900]);
  const index = [...f.items.values()].find(item => item.name.startsWith("published-photo-locations-"));
  assert.equal(index.parent, config.draftsFolderId);
  const indexedAt = index.updated;
  f.advanceTime(1000);
  f.storage.exportCatalog(config);
  assert.equal(index.updated, indexedAt);

  let scans = 0;
  f.items.get("cookbook").getFiles = () => { scans++; throw new Error("Unexpected cookbook scan"); };
  f.cached.clear();
  assert.deepEqual(plain(f.storage.exportPhoto(config, recipeId, name, key)), {mimeType:"image/png", base64:png.toString("base64")});
  assert.equal([...f.cached.keys()].filter(key => key.startsWith("export-")).length, 1);
  denied(() => f.storage.exportPhoto(config, "unknown", name, key), 404, "assetNotFound");

  f.cached.clear();
  photo.updated++;
  denied(() => f.storage.exportPhoto(config, recipeId, name, key), 409, "photoChanged");
  photo.updated--;
  file.setContent(JSON.stringify({...recipe, image_paths:[]}));
  denied(() => f.storage.exportPhoto(config, recipeId, name, key), 404, "assetNotFound");
  file.setContent(JSON.stringify(recipe));
  const backgrounds = f.folder("backgrounds", config.driveFolderId);
  folder.parent = backgrounds.id;
  denied(() => f.storage.exportPhoto(config, recipeId, name, key), 404, "assetNotFound");
  folder.parent = config.draftsFolderId;
  denied(() => f.storage.exportPhoto(config, recipeId, name, key), 404, "assetNotFound");
  folder.parent = config.driveFolderId;
  f.items.get(config.draftsFolderId).editors.push("invited@example.test");
  denied(() => f.storage.exportPhoto(config, recipeId, name, key), 404, "assetNotFound");
  assert.equal(scans, 0);
});

test("an unchanged newer catalog scan protects the durable photo index from an older scan", () => {
  const f = fixture();
  const currentFolder = f.folder("current-folder", "cookbook");
  const olderFolder = f.folder("older-folder", "cookbook");
  const current = f.put("current-recipe", currentFolder.id, "recipe.json", {id:"soup", title:"Soup", image_paths:["soup.png"]});
  const older = f.put("older-recipe", "outside", "recipe.json", {id:"soup", title:"Soup", image_paths:["soup.png"]});
  f.put("current-photo", currentFolder.id, "soup.png", png, "image/png");
  const oldPhoto = f.put("older-photo", olderFolder.id, "soup.png", png, "image/png");
  const currentAsset = f.storage.exportCatalog(config).assets[0];

  f.advanceTime(1000);
  current.parent = "outside";
  older.parent = olderFolder.id;
  const readOlderPhotoSize = oldPhoto.getSize;
  oldPhoto.getSize = function() {
    older.parent = "outside";
    current.parent = currentFolder.id;
    f.advanceTime(1000);
    assert.deepEqual(plain(f.storage.exportCatalog(config).assets), [plain(currentAsset)]);
    return readOlderPhotoSize.call(this);
  };
  assert.notEqual(f.storage.exportCatalog(config).assets[0].key, currentAsset.key);

  f.cached.clear();
  f.items.get("cookbook").getFiles = () => { throw new Error("Unexpected cookbook scan"); };
  const {recipeId, name, key} = currentAsset;
  assert.deepEqual(plain(f.storage.exportPhoto(config, recipeId, name, key)), {mimeType:"image/png", base64:png.toString("base64")});
});

test("recipe photo reads use a smaller Drive thumbnail with its own MIME type", () => {
  const f = fixture();
  f.folder("soup-folder", "cookbook");
  f.put("recipe", "soup-folder", "recipe.json", {id:"soup", title:"Soup", image_paths:["soup.jpg"]});
  const photo = f.put("photo", "soup-folder", "soup.jpg", Buffer.alloc(512 * 1024), "image/jpeg");
  photo.getThumbnail = () => f.blob(png, "image/png");
  photo.getBlob = () => assert.fail("Should not load the full recipe photo");
  const [{recipeId, name, key}] = f.storage.exportCatalog(config).assets;
  const expected = {mimeType:"image/png", base64:png.toString("base64")};
  assert.deepEqual(plain(f.storage.exportPhoto(config, recipeId, name, key)), expected);
  assert.deepEqual(plain(f.storage.image(writer, recipeId, name, config)), expected);

  const preview = Buffer.alloc(192 * 1024);
  photo.getThumbnail = () => f.blob(preview, "image/png");
  assert.deepEqual(plain(f.storage.exportPhoto(config, recipeId, name, key)), {
    mimeType:"image/png", base64:preview.toString("base64")
  });
});

test("recipe photos fall back to the original when Drive has no usable smaller thumbnail", () => {
  const f = fixture();
  f.folder("soup-folder", "cookbook");
  f.put("recipe", "soup-folder", "recipe.json", {id:"soup", title:"Soup", image_paths:["soup.jpg"]});
  const original = Buffer.alloc(192 * 1024);
  const photo = f.put("photo", "soup-folder", "soup.jpg", original, "image/jpeg");
  const [{recipeId, name, key}] = f.storage.exportCatalog(config).assets;
  const expected = {mimeType:"image/jpeg", base64:original.toString("base64")};
  for (const thumbnail of [null, f.blob(png, "text/plain"), f.blob([], "image/png"), f.blob(original, "image/png")]) {
    photo.getThumbnail = () => thumbnail;
    assert.deepEqual(plain(f.storage.exportPhoto(config, recipeId, name, key)), expected);
  }
  photo.getThumbnail = () => { throw new Error("Drive thumbnail unavailable"); };
  assert.deepEqual(plain(f.storage.exportPhoto(config, recipeId, name, key)), expected);

  f.folder("backgrounds", "cookbook");
  const background = f.put("background", "backgrounds", "large.jpg", original, "image/jpeg");
  background.getThumbnail = () => f.blob(png, "image/png");
  assert.deepEqual(plain(f.storage.background(writer, "large.jpg", config)), expected);
});

test("contributors add public recipes and can change only recipes they created", () => {
  const f = fixture();
  const input = {
    id:"salad", title:"Chopped salad", category:"Starter", image_paths:[dataPhoto],
    cook_time:15, advance_prep:true, advance_prep_note:"Marinate overnight.", cook_time_excludes_advance_wait:true,
    author:other.email, creatorSub:other.sub, ingredients:[{id:"pepper", name:"Pepper", quantity:"1 tsp"}],
    steps:[
      {action:"Mix the dressing", ingredient_ids:["pepper"], produces:{id:"dressing", name:"Dressing"}},
      {action:"Toss with the dressing", prepared_ids:["dressing"], duration_seconds:10}
    ]
  };
  denied(() => f.storage.create(null, input, config), 401, "sessionRequired");
  denied(() => f.storage.create(reader, input, config), 403, "readerOnly");
  denied(() => f.storage.create(writer, {...input, cook_time_excludes_advance_wait:"true"}, config), 400, "invalidRecipe");
  const first = f.storage.create(writer, input, config);
  assert.equal(first.pending, undefined);
  assert.equal(first.canModify, true);
  assert.equal(first.author, undefined);
  assert.equal(first.cook_time_excludes_advance_wait, true);
  assert.deepEqual(plain(first.steps), input.steps);
  const [name] = first.image_paths;
  assert.match(name, /^image-[\w-]{43}\.png$/);
  const catalog = f.storage.exportCatalog(config);
  assert.equal(catalog.recipes[0].title, input.title);
  assert.equal(catalog.recipes[0].cook_time, 15);
  assert.equal(catalog.recipes[0].cook_time_excludes_advance_wait, true);
  assert.equal(catalog.assets[0].name, name);
  assert.equal(Object.hasOwn(catalog.recipes[0], "author"), false);
  assert.equal(Object.hasOwn(catalog.recipes[0], "creatorSub"), false);
  assert.equal(f.storage.list(reader, config).recipes[0].canModify, false);
  assert.equal(f.storage.list(reader, config).recipes[0].cook_time_excludes_advance_wait, true);
  assert.equal(f.storage.list(other, config).recipes[0].canModify, false);
  assert.equal(Object.hasOwn(f.storage.list(other, config).recipes[0], "author"), false);
  assert.equal(f.storage.list(admin, config).recipes[0].author, writer.email);
  assert.equal(Object.hasOwn(f.storage.list(admin, config).recipes[0], "creatorSub"), false);
  assert.equal(f.storage.image(other, input.id, name, config).base64, png.toString("base64"));
  assert.equal(f.storage.image(writer, input.id, name, config).base64, png.toString("base64"));
  denied(() => f.storage.create(other, input, config), 409, "recipeAlreadyExists");
  denied(() => f.storage.update(reader, input.id, first, config), 403, "readerOnly");
  denied(() => f.storage.update(other, input.id, {...first, creatorSub:other.sub}, config), 403, "recipeOwnedByAnotherAuthor");
  denied(() => f.storage.update({...other, email:writer.email}, input.id, first, config), 403, "recipeOwnedByAnotherAuthor");
  const original = [...f.items.values()].find(item => item.name === "chopped-salad.json");
  const stored = () => JSON.parse(original.getBlob().getDataAsString());
  assert.equal(stored().author, writer.email);
  assert.equal(stored().creatorSub, writer.sub);
  assert.equal(stored().cook_time_excludes_advance_wait, true);
  const renamedWriter = {...writer, email:"changed@example.test", authoritative:false};
  const updatedByCreator = f.storage.update(renamedWriter, input.id, {...first, title:"Garden salad"}, config);
  assert.equal(updatedByCreator.canModify, true);
  assert.equal(Object.hasOwn(updatedByCreator, "author"), false);
  const update = f.storage.update(admin, input.id, {...first, title:"Tomato salad", human:true,
    author:other.email, creatorSub:other.sub}, config);
  assert.equal(update.pending, undefined);
  assert.equal(update.human, true);
  assert.equal(update.author, writer.email);
  assert.equal(f.storage.list(writer, config).recipes[0].title, "Tomato salad");
  assert.equal(f.storage.exportCatalog(config).recipes[0].title, "Tomato salad");
  assert.equal(stored().title, "Tomato salad");
  assert.equal(stored().author, writer.email);
  assert.equal(stored().creatorSub, writer.sub);
  const beforeRating = stored();
  const rated = f.storage.rate(other, input.id, 4, config);
  assert.equal(rated.rating, 4);
  assert.equal(rated.canModify, false);
  assert.equal(Object.hasOwn(rated, "author"), false);
  assert.deepEqual(stored(), {...beforeRating, ratings:{[other.sub]:4}});
  assert.equal(f.storage.exportCatalog(config).recipes[0].rating, 4);
  const withoutAdvancePrep = f.storage.update(writer, input.id, {...first, advance_prep:false}, config);
  assert.equal(Object.hasOwn(withoutAdvancePrep, "cook_time_excludes_advance_wait"), false);
  assert.equal(Object.hasOwn(stored(), "cook_time_excludes_advance_wait"), false);
  denied(() => f.storage.remove(reader, input.id, config), 403, "readerOnly");
  denied(() => f.storage.remove(other, input.id, config), 403, "recipeOwnedByAnotherAuthor");
  assert.deepEqual(plain(f.storage.remove(renamedWriter, input.id, config)), {publishedChanged:true, recipe:null});
  assert.equal(f.storage.exportCatalog(config).recipes.length, 0);
});

test("new saves reuse verified recipe IDs and inspect current Drive files for duplicate IDs", () => {
  const f = fixture();
  const legacy = f.put("legacy-file", "cookbook", "legacy.json", {id:"old", title:"Legacy"});
  const readBlob = legacy.getBlob.bind(legacy);
  let reads = 0;
  legacy.getBlob = () => { reads++; return readBlob(); };
  f.storage.exportCatalog(config);
  assert.equal(reads, 1);

  assert.equal(f.storage.create(writer, {id:"salad", title:"Salad"}, config).id, "salad");
  denied(() => f.storage.create(other, {id:"old", title:"Another"}, config), 409, "recipeAlreadyExists");
  assert.equal(reads, 1);

  legacy.setContent(JSON.stringify({id:"new", title:"Legacy"}));
  denied(() => f.storage.create(writer, {id:"new", title:"New"}, config), 409, "recipeAlreadyExists");
  assert.equal(reads, 2);
  f.put("out-of-app-save", "cookbook", "new-file.json", {id:"fresh", title:"Fresh"});
  denied(() => f.storage.create(writer, {id:"fresh", title:"Fresh"}, config), 409, "recipeAlreadyExists");
  legacy.parent = "outside";
  assert.equal(f.storage.create(writer, {id:"new", title:"New"}, config).id, "new");
  assert.equal(reads, 2);
});

test("photo metadata from a new save matches a fresh public Drive scan", () => {
  const f = fixture();
  const input = {id:"salad", title:"Salad", image_paths:[dataPhoto, dataPhoto]};
  let photoAssets;
  const saved = f.storage.create(writer, input, config, (recipe, assets) => {
    assert.deepEqual(plain(recipe.image_paths), [assets[0].name, assets[0].name]);
    photoAssets = plain(assets);
  });
  const {key, name} = photoAssets[0];
  assert.equal(photoAssets.length, 1);
  const root = f.items.get("cookbook");
  const getFiles = root.getFiles;
  root.getFiles = () => { throw new Error("The indexed photo should not need a catalog scan"); };
  assert.deepEqual(plain(f.storage.exportPhoto(config, saved.id, name, key)), {mimeType:"image/png", base64:png.toString("base64")});
  f.cached.clear();
  assert.deepEqual(plain(f.storage.exportPhoto(config, saved.id, name, key)), {mimeType:"image/png", base64:png.toString("base64")});
  root.getFiles = getFiles;
  assert.deepEqual(plain(f.storage.exportCatalog(config).assets), photoAssets);
});

test("account ratings replace the voter's score and expose only a rounded average, count and the viewer's vote", () => {
  const f = fixture();
  const forged = {rating:3, ratingCount:9, myRating:3, ratings:{[writer.sub]:3}};
  const created = f.storage.create(writer, {id:"new", title:"New", ...forged}, config);
  for (const field of Object.keys(forged)) assert.equal(Object.hasOwn(created, field), false);

  const file = f.put("legacy-rated", "cookbook", "legacy.json", {id:"legacy", title:"Legacy", rating:3});
  const legacy = f.storage.list(writer, config).recipes.find(recipe => recipe.id === "legacy");
  assert.equal(legacy.rating, 3);
  assert.equal(Object.hasOwn(legacy, "ratingCount"), false);
  assert.equal(Object.hasOwn(legacy, "myRating"), false);

  const first = f.storage.rate(writer, legacy.id, 5, config);
  assert.equal(first.rating, 5);
  assert.equal(first.ratingCount, 1);
  assert.equal(first.myRating, 5);
  f.storage.rate(other, legacy.id, 4, config);
  const third = f.storage.rate(admin, legacy.id, 4, config);
  assert.equal(third.rating, 4.5);
  assert.equal(third.ratingCount, 3);
  assert.equal(third.myRating, 4);

  const renamedWriter = {...writer, email:"changed@example.test"};
  f.storage.rate(renamedWriter, legacy.id, 3, config);
  const edited = f.storage.update(admin, legacy.id, {id:legacy.id, title:"Updated", ...forged}, config);
  assert.equal(edited.rating, 3.5);
  assert.equal(edited.ratingCount, 3);
  assert.equal(edited.myRating, 4);
  assert.deepEqual(JSON.parse(file.getBlob().getDataAsString()).ratings, {[writer.sub]:3, [other.sub]:4, [admin.sub]:4});

  const writerView = f.storage.list(renamedWriter, config).recipes.find(recipe => recipe.id === legacy.id);
  assert.equal(writerView.myRating, 3);
  const readerView = f.storage.list(reader, config).recipes.find(recipe => recipe.id === legacy.id);
  const publicView = f.storage.exportCatalog(config).recipes.find(recipe => recipe.id === legacy.id);
  for (const view of [readerView, publicView]) {
    assert.equal(view.rating, 3.5);
    assert.equal(view.ratingCount, 3);
    assert.equal(Object.hasOwn(view, "myRating"), false);
  }
  for (const view of [first, third, edited, writerView, readerView, publicView]) {
    assert.equal(Object.hasOwn(view, "ratings"), false);
  }
});

test("legacy drafts stay private and still require an explicit admin approval", () => {
  const f = fixture();
  const input = {id:"salad", title:"Chopped salad", image_paths:["salad.png"]};
  const folder = legacyDraft(f, input);
  f.put("draft-photo", folder.id, "salad.png", png, "image/png");
  const first = f.storage.list(writer, config).recipes[0];
  assert.equal(first.pending, true);
  assert.equal(Object.hasOwn(first, "author"), false);
  assert.equal(f.storage.exportCatalog(config).recipes.length, 0);
  assert.equal(f.storage.list(other, config).recipes.length, 0);
  assert.equal(f.storage.list(admin, config).recipes[0].pendingRevision, first.pendingRevision);
  assert.equal(f.storage.list(admin, config).recipes[0].author, writer.email);
  denied(() => f.storage.image(other, input.id, "salad.png", config), 404, "assetNotFound");
  assert.equal(f.storage.image(writer, input.id, "salad.png", config).base64, png.toString("base64"));
  denied(() => f.storage.update(other, input.id, input, config), 404, "recipeNotFound");
  denied(() => f.storage.publish(writer, input.id, config, first.pendingRevision), 403, "cookbookAdminRequired");
  const revised = f.storage.update(writer, input.id, {...first, title:"Chopped garden salad"}, config);
  denied(() => f.storage.publish(admin, input.id, config, first.pendingRevision), 409, "recipeConflict");
  assert.equal(f.storage.exportCatalog(config).recipes.length, 0);
  const published = f.storage.publish(admin, input.id, config, revised.pendingRevision);
  assert.equal(published.pending, undefined);
  assert.equal(published.author, writer.email);
  const linkedWriter = {...writer, authoritative:false};
  assert.equal(f.storage.list(linkedWriter, config).recipes[0].canModify, true);
  const duplicateEmail = {...other, email:writer.email, authoritative:true};
  assert.equal(f.storage.list(duplicateEmail, config).recipes[0].canModify, false);
  assert.equal(f.storage.exportCatalog(config).recipes[0].title, "Chopped garden salad");
  assert.equal(f.storage.exportCatalog(config).assets[0].name, "salad.png");
});

test("the public scan warms private contributor metadata without adding it to the public catalog", () => {
  const f = fixture();
  const {storage} = f;
  const source = f.put("owner-file", "cookbook", "recipe.json", {
    id:"soup", title:"Soup", author:writer.email, creatorSub:writer.sub,
    ratings:{[writer.sub]:4, [other.sub]:2}, image_paths:["missing.png"]
  });
  const catalog = plain(storage.exportCatalog(config));
  assert.equal(catalog.recipes[0].rating, 3);
  for (const secret of [writer.email, writer.sub, other.sub, source.id]) {
    assert.equal(JSON.stringify(catalog).includes(secret), false);
  }
  f.items.get("cookbook").getFiles = () => { throw new Error("Warm contributor metadata should avoid a recipe scan"); };
  assert.deepEqual(plain(storage.contributorOverlay(writer, config)), {
    recipes:[{id:"soup", canModify:true, myRating:4, image_paths:["missing.png"]}], drafts:[]
  });
  assert.deepEqual(plain(storage.contributorOverlay(other, config)), {
    recipes:[{id:"soup", canModify:false, myRating:2}], drafts:[]
  });
  assert.deepEqual(plain(storage.contributorOverlay(admin, config)), {
    recipes:[{id:"soup", canModify:true, author:writer.email, image_paths:["missing.png"]}], drafts:[]
  });
  denied(() => storage.contributorOverlay(reader, config), 403, "readerOnly");
});

test("contributor metadata follows publication revisions and checks draft visibility on each refresh", () => {
  const f = fixture();
  const {storage} = f;
  const initial = {...config, publicRevision:"first"};
  const changed = {...config, publicRevision:"second"};
  const source = f.put("published", "cookbook", "recipe.json", {
    id:"soup", title:"Soup", author:writer.email, ratings:{[writer.sub]:3}
  });
  storage.exportCatalog(initial);
  source.setContent(JSON.stringify({id:"soup", title:"Soup", author:writer.email, ratings:{[writer.sub]:5}}));
  f.put("duplicate", "cookbook", "same-recipe.json", {id:"soup", title:"Another soup"});
  legacyDraft(f, {id:"soup", title:"Private soup draft"}, source);
  legacyDraft(f, {id:"new", title:"New private dish"});

  const writerView = plain(storage.contributorOverlay(writer, changed));
  assert.deepEqual(writerView.recipes,[{id:"soup", canModify:false, myRating:5}]);
  assert.deepEqual(writerView.drafts.map(({id, canModify}) => ({id, canModify})),
    [{id:"soup", canModify:false}, {id:"new", canModify:true}]);
  assert.deepEqual(plain(storage.contributorOverlay(other, changed)), {
    recipes:[{id:"soup", canModify:false}], drafts:[]
  });
  assert.equal(storage.contributorOverlay(admin, changed).drafts[0].author, writer.email);

  storage.update(writer, "new", {id:"new", title:"Updated private dish"}, changed);
  f.items.get("cookbook").getFiles = () => { throw new Error("Draft visibility should only need private records"); };
  assert.equal(storage.contributorOverlay(writer, changed).drafts.find(draft => draft.id === "new").title, "Updated private dish");
});

test("account preferences are private to the verified subject and merge changes without replacing existing settings", () => {
  const f = fixture();
  const {storage} = f;
  assert.deepEqual(plain(storage.getPreferences(reader,config)),{preferences:null});
  assert.deepEqual(plain(storage.savePreferences(reader,{theme:"dark"}, {
    defaultUnitSystem:"metric", cookingTextColors:{light:{ingredients:"#234ABC"}}
  },config)),{preferences:{theme:"dark", defaultUnitSystem:"metric", cookingTextColors:{light:{ingredients:"#234ABC"}}}});
  assert.deepEqual(plain(storage.savePreferences(reader,{defaultServings:4,cookingTextColors:{dark:{time:"#FF0066"}}}, {
    theme:"light", defaultUnitSystem:"imperial"
  },config)),{preferences:{theme:"dark",defaultUnitSystem:"metric",defaultServings:4,
    cookingTextColors:{light:{ingredients:"#234ABC"},dark:{time:"#FF0066"}}}});
  const sameSubject = {...reader,email:"another@example.test"};
  storage.savePreferences(sameSubject,{cookingTextColors:{light:null}},undefined,config);
  const saved = {theme:"dark",defaultUnitSystem:"metric",defaultServings:4,cookingTextColors:{dark:{time:"#FF0066"}}};
  assert.deepEqual(plain(storage.getPreferences(reader,config)),{preferences:saved});

  storage.savePreferences(reader,{favouriteRecipes:{soup:true}},undefined,config);
  assert.deepEqual(plain(storage.savePreferences(sameSubject,{favouriteRecipes:{"Noël cake":true}},undefined,config)),
    {preferences:{...saved,favouriteRecipes:{soup:true,"Noël cake":true}}});
  storage.savePreferences(reader,{favouriteRecipes:{soup:false}},undefined,config);
  const favourites = {preferences:{...saved,favouriteRecipes:{"Noël cake":true}}};
  assert.deepEqual(plain(storage.getPreferences(reader,config)),favourites);
  assert.deepEqual(plain(storage.sessionDetails(sameSubject,config)).preferences,favourites);
  assert.deepEqual(plain(storage.getPreferences({...reader,sub:"other-id"},config)),{preferences:null});
  assert.deepEqual(plain(storage.getPreferences(admin,config)),{preferences:null});
  assert.equal(f.items.get("drafts").getFiles().hasNext(),true);
  assert.equal(f.items.get("cookbook").getFiles().hasNext(),false);
  assert.equal(storage.exportCatalog(config).recipes.length,0);
  assert.equal(storage.list(admin,config).recipes.length,0);
  denied(() => storage.savePreferences(reader,{backgroundOpacity:101},undefined,config),400,"invalidPreferences");
  denied(() => storage.savePreferences(reader,{categories:["Dinner"]},undefined,config),400,"invalidPreferences");
  denied(() => storage.savePreferences(reader,{favouriteRecipes:["soup"]},undefined,config),400,"invalidPreferences");
  denied(() => storage.savePreferences(reader,{favouriteRecipes:{soup:1}},undefined,config),400,"invalidPreferences");
  denied(() => storage.savePreferences(reader,{favouriteRecipes:{" ":true}},undefined,config),400,"invalidPreferences");
  denied(() => storage.savePreferences(reader,{}, {cookingTextColors:{dark:{time:"invalid"}}},config),400,"invalidPreferences");
  f.items.get("drafts").access = "ANYONE";
  denied(() => storage.getPreferences(reader,config),503,"draftsNotPrivate");
});

test("visitor analytics durably counts browser IDs once and exposes only the total to admins", () => {
  const f = fixture();
  const {storage} = f;
  const first = "93a89ee8-44ed-4db4-b000-640574d0d480";
  const second = "af548792-2249-438d-a001-120516935b63";
  assert.deepEqual(plain(storage.visitorStats(admin,config)),{uniqueVisitors:0});
  for (const id of [null, first.toUpperCase(), `${first}\n`]) {
    denied(() => storage.recordVisitor(id,config),400,"invalidVisitorId");
  }
  assert.equal(f.items.get("drafts").getFolders().hasNext(),false);

  assert.deepEqual(plain(storage.recordVisitor(first,config)),{recorded:true});
  assert.deepEqual(plain(storage.recordVisitor(second,config)),{recorded:true});
  f.properties.clear();
  assert.deepEqual(plain(storage.recordVisitor(first,config)),{recorded:true});
  assert.deepEqual(plain(storage.visitorStats(admin,config)),{uniqueVisitors:2});
  denied(() => storage.visitorStats(reader,config),403,"cookbookAdminRequired");
  denied(() => storage.visitorStats(writer,config),403,"cookbookAdminRequired");
  const ledger = [...f.items.values()].find(item => item.name === "visitor-analytics");
  assert.equal(ledger.parent,"drafts");
  assert.equal(storage.exportCatalog(config).recipes.length,0);
  assert.equal(storage.list(admin,config).recipes.length,0);
});

test("failed visitor writes can retry and damaged visitor records never read as zero", () => {
  const f = fixture();
  const {storage} = f;
  const first = "93a89ee8-44ed-4db4-b000-640574d0d480";
  const second = "93a89ee8-44ed-4db4-b000-640574d0d481";
  storage.recordVisitor(first,config);
  f.fail(file => file.name === "visitors-9.json");
  assert.throws(() => storage.recordVisitor(second,config),/Unsuccessful Drive write/);
  assert.equal(storage.visitorStats(admin,config).uniqueVisitors,1);

  f.fail(() => false);
  storage.recordVisitor(second,config);
  assert.equal(storage.visitorStats(admin,config).uniqueVisitors,2);
  const shard = [...f.items.values()].find(item => item.name === "visitors-9.json");
  shard.setContent("[");
  denied(() => storage.recordVisitor(second,config),503,"visitorStatsUnavailable");
  denied(() => storage.visitorStats(admin,config),503,"visitorStatsUnavailable");
  assert.equal(shard.getBlob().getDataAsString(),"[");
});

test("rejects malformed, duplicate and forward prepared component links", () => {
  const f = fixture();
  const make = {action:"Mix the sauce", produces:{id:"sauce", name:"Sauce"}};
  const use = {action:"Add the sauce", prepared_ids:["sauce"]};
  const invalidSteps = [
    [use, make],
    [make, make],
    [{...make, ...use}],
    [use],
    [{...make, produces:{id:"", name:"Sauce"}}],
    [{...use, prepared_ids:"sauce"}]
  ];
  for (const steps of invalidSteps) {
    denied(() => f.storage.create(writer, {id:"salad", title:"Salad", steps}, config), 400, "invalidRecipe");
  }
});

test("legacy published recipes require a verified creator or an admin and preserve their metadata", () => {
  const f = fixture();
  f.folder("legacy", "cookbook");
  const legacy = f.put("legacy-file", "legacy", "recipe.json", {
    id:"legacy", title:"Legacy soup", author:writer.email, externalMetadata:{origin:"paper"}
  });
  const unverifiedEmail = {...writer, authoritative:false};
  assert.equal(f.storage.list(unverifiedEmail, config).recipes[0].canModify, false);
  denied(() => f.storage.update(unverifiedEmail, "legacy", {id:"legacy", title:"Changed soup"}, config), 403, "recipeOwnedByAnotherAuthor");
  denied(() => f.storage.update(other, "legacy", {id:"legacy", title:"Changed soup"}, config), 403, "recipeOwnedByAnotherAuthor");
  f.storage.update(writer, "legacy", {id:"legacy", title:"Better soup", author:other.email}, config);
  assert.deepEqual(JSON.parse(legacy.getBlob().getDataAsString()).externalMetadata, {origin:"paper"});
  assert.equal(JSON.parse(legacy.getBlob().getDataAsString()).author, writer.email);
  legacyDraft(f, {id:"legacy", title:"Private draft"}, legacy);
  const revised = f.storage.list(writer, config).recipes[0];
  legacy.setContent(JSON.stringify({...JSON.parse(legacy.getBlob().getDataAsString()), title:"Changed public recipe"}));
  assert.equal(f.storage.exportCatalog(config).recipes[0].title, "Changed public recipe");
  assert.equal(f.storage.list(writer, config).recipes[0].title, "Private draft");
  denied(() => f.storage.publish(admin, "legacy", config, revised.pendingRevision), 409, "recipeConflict");
  const withdrawn = f.storage.remove(writer, "legacy", config);
  assert.equal(withdrawn.publishedChanged, false);
  assert.equal(withdrawn.recipe.title, "Changed public recipe");
  assert.equal(withdrawn.recipe.canModify, true);
  assert.equal(f.storage.list(writer, config).recipes[0].title, "Changed public recipe");

  f.put("authorless", "cookbook", "imported.json", {id:"imported", title:"Imported recipe"});
  assert.equal(f.storage.list(writer, config).recipes.find(recipe => recipe.id === "imported").canModify, false);
  denied(() => f.storage.remove(writer, "imported", config), 403, "recipeOwnedByAnotherAuthor");
  const imported = f.storage.update(admin, "imported", {id:"imported", title:"Updated imported recipe", author:admin.email}, config);
  assert.equal(imported.canModify, true);
  assert.equal(Object.hasOwn(imported, "author"), false);
  assert.deepEqual(plain(f.storage.remove(admin, "imported", config)), {publishedChanged:true, recipe:null});
});

test("the owner can retry publishing a removal after the Drive file was already trashed", () => {
  const f = fixture();
  const recipe = {id:"to-remove",title:"Old recipe",image_paths:[]};
  f.storage.create(writer, recipe, config);
  assert.throws(() => f.storage.remove(writer, recipe.id, config, () => {
    throw new Error("Could not publish removal");
  }, null), /Could not publish removal/);
  assert.equal(f.storage.exportCatalog(config).recipes.length, 0);
  denied(() => f.storage.remove(other, recipe.id, config), 404, "recipeNotFound");

  const published = [];
  const result = {publishedChanged:true, recipe:null};
  assert.deepEqual(plain(f.storage.remove(writer, recipe.id, config, removal => published.push(plain(removal)), null)), result);
  assert.deepEqual(published, [result]);
  denied(() => f.storage.remove(writer, recipe.id, config), 404, "recipeNotFound");
});

test("a second admin can delete another account's recipe once Drive can trash the file", () => {
  const f = fixture();
  const secondAdmin = {role:"admin", sub:"second-admin-id", email:"second-admin@example.test"};
  const recipe = {id:"target", title:"Published", creatorSub:writer.sub};
  const published = f.put("target", "cookbook", "target.json", recipe);
  const setTrashed = published.setTrashed;
  published.setTrashed = () => { throw new Error("Access denied"); };
  const changes = [];
  const recordChange = removal => changes.push(plain(removal));

  denied(() => f.storage.remove(other, recipe.id, config, recordChange, null), 403, "recipeOwnedByAnotherAuthor");
  denied(() => f.storage.remove(reader, recipe.id, config, recordChange, null), 403, "readerOnly");
  denied(() => f.storage.remove(secondAdmin, recipe.id, config, recordChange, null), 503, "driveTrashFailed");
  assert.equal(published.isTrashed(), false);
  assert.deepEqual(changes, []);
  assert.equal(f.storage.exportCatalog(config).recipes[0].id, recipe.id);

  published.setTrashed = setTrashed;
  const result = {publishedChanged:true, recipe:null};
  assert.deepEqual(plain(f.storage.remove(secondAdmin, recipe.id, config, recordChange, null)), result);
  assert.deepEqual(changes, [result]);
  assert.deepEqual(plain(f.storage.exportCatalog(config).recipes), []);
});

test("a failed cleanup of a legacy contribution does not block public recipe deletion", () => {
  const f = fixture();
  const published = f.put("target", "cookbook", "target.json", {id:"target", title:"Published", creatorSub:writer.sub});
  const recordFolder = legacyDraft(f, {id:"target", title:"Draft"}, published);
  const revision = f.storage.list(admin, config).recipes[0].pendingRevision;
  f.storage.remove(admin, "target", config, undefined, revision);
  const stages = [];
  recordFolder.setTrashed = () => {
    stages.push("cleanup");
    throw new Error("Access denied");
  };
  const result = {publishedChanged:true, recipe:null};

  const removed = f.storage.remove(admin, "target", config, removal => {
    stages.push("publication");
    assert.deepEqual(plain(removal), result);
    assert.equal(published.isTrashed(), true);
  }, null);

  assert.deepEqual(plain(removed), result);
  assert.deepEqual(stages, ["publication", "cleanup"]);
  assert.equal(recordFolder.isTrashed(), false);
  assert.deepEqual(plain(f.storage.exportCatalog(config).recipes), []);
});

test("deletion uses the warm recipe ID cache and still detects new duplicates", () => {
  const f = fixture();
  const source = f.put("target", "cookbook", "target.json", {id:"target", title:"Target", creatorSub:writer.sub});
  const unrelated = f.put("unrelated", "cookbook", "unrelated.json", {id:"unrelated", title:"Unrelated"});
  f.storage.contributorOverlay(writer, config);
  unrelated.getBlob = () => { throw new Error("Deletion read an unrelated recipe body"); };

  const duplicate = f.put("new-duplicate", "cookbook", "new-duplicate.json", {id:"target", title:"Duplicate"});
  denied(() => f.storage.remove(writer, "target", config, undefined, null), 409, "recipeConflict");
  assert.equal(source.isTrashed(), false);
  assert.equal(duplicate.isTrashed(), false);
  duplicate.setTrashed(true);

  denied(() => f.storage.remove(other, "target", config, undefined, null), 403, "recipeOwnedByAnotherAuthor");
  assert.equal(source.isTrashed(), false);
  assert.deepEqual(plain(f.storage.remove(writer, "target", config, undefined, null)), {publishedChanged:true, recipe:null});
  assert.equal(source.isTrashed(), true);
});

test("deletion reads the current recipe ID when Drive does not return a file's modification time", () => {
  const f = fixture();
  const target = f.put("target", "cookbook", "target.json", {id:"target", title:"Target", creatorSub:writer.sub});
  const otherRecipe = {id:"legacy", title:"Legacy"};
  const legacy = f.put("legacy", "cookbook", "legacy.json", otherRecipe);
  f.storage.contributorOverlay(writer, config);
  legacy.getLastUpdated = () => { throw new Error("Modification time unavailable"); };
  legacy.setContent(JSON.stringify({...otherRecipe, id:"target"}));

  denied(() => f.storage.remove(admin, "target", config, undefined, null), 409, "recipeConflict");
  assert.equal(target.isTrashed(), false);
  assert.equal(legacy.isTrashed(), false);

  legacy.setContent(JSON.stringify(otherRecipe));
  assert.deepEqual(plain(f.storage.remove(admin, "target", config, undefined, null)), {publishedChanged:true, recipe:null});
  assert.equal(target.isTrashed(), true);
  assert.equal(legacy.isTrashed(), false);
});

test("retrying a draft withdrawal cannot delete the published recipe", () => {
  const f = fixture();
  const published = f.put("target", "cookbook", "target.json", {id:"target", title:"Published", creatorSub:writer.sub});
  legacyDraft(f, {id:"target", title:"Draft"}, published);
  const revision = f.storage.list(writer, config).recipes[0].pendingRevision;
  f.storage.update(writer, "target", {id:"target", title:"Updated draft"}, config);
  denied(() => f.storage.remove(writer, "target", config, undefined, revision), 409, "recipeConflict");
  denied(() => f.storage.remove(writer, "target", config, undefined, null), 409, "recipeConflict");
  assert.equal(f.storage.list(writer, config).recipes[0].title, "Updated draft");

  const currentRevision = f.storage.list(writer, config).recipes[0].pendingRevision;
  const withdrawn = f.storage.remove(writer, "target", config, undefined, currentRevision);
  assert.equal(withdrawn.publishedChanged, false);
  assert.equal(withdrawn.recipe.title, "Published");
  denied(() => f.storage.remove(writer, "target", config, undefined, currentRevision), 409, "recipeConflict");
  assert.equal(published.isTrashed(), false);
});

test("retries an approval after a metadata write failure without adding a duplicate", () => {
  const f = fixture();
  const folder = legacyDraft(f, {id:"pie", title:"Apple pie", image_paths:["pie.png"]});
  f.put("pie-photo", folder.id, "pie.png", png, "image/png");
  const draft = f.storage.list(writer, config).recipes[0];
  f.fail(file => file.name === "contribution.json");
  assert.throws(() => f.storage.publish(admin, draft.id, config, draft.pendingRevision), /Unsuccessful Drive write/);
  assert.equal(f.storage.exportCatalog(config).recipes.length, 1);
  f.fail(() => false);
  f.storage.publish(admin, draft.id, config, draft.pendingRevision);
  assert.equal(f.storage.exportCatalog(config).recipes.length, 1);
  assert.equal(f.storage.exportCatalog(config).assets.length, 1);
  assert.equal(f.storage.list(writer, config).recipes[0].canModify, true);
});

test("refuses shared or overlapping draft folders and rate-limits a verified writer account", () => {
  const f = fixture();
  f.items.get("drafts").parent = "cookbook";
  denied(() => f.storage.exportCatalog(config), 503, "storageNotConfigured");
  f.items.get("drafts").parent = "root";
  f.items.get("drafts").editors.push("invited@example.test");
  denied(() => f.storage.create(writer, {id:"one", title:"First"}, config), 503, "draftsNotPrivate");
  f.items.get("drafts").editors.length = 0;
  const input = {id:"one", title:"First"};
  f.storage.create(writer, input, config);
  for (let count = 1; count < 20; count++) f.storage.update(writer, input.id, {...input, title:`Change ${count}`}, config);
  denied(() => f.storage.update(writer, input.id, input, config), 429, "contributionRateLimited");
  assert.equal(f.storage.create(other, {id:"two", title:"Second"}, config).pending, undefined);
});

test("prunes expired contribution limits once on the next active day and preserves other properties", () => {
  const f = fixture();
  const writerKey = actor => `contribution-limit-${createHash("sha256").update(actor.sub).digest("base64url")}`;
  f.storage.create(writer, {id:"one", title:"First"}, config);
  f.storage.create(other, {id:"two", title:"Second"}, config);
  assert.equal(f.propertySweeps(), 1);
  assert.ok(f.properties.has(writerKey(other)));
  const activeKey = writerKey({sub:"active-writer"});
  const day = f.advanceDay();
  f.properties.set(activeKey, JSON.stringify({day, daily:2}));
  f.properties.set("other-setting", "retain");
  f.storage.update(writer, "one", {id:"one", title:"Changed"}, config);
  assert.equal(f.properties.has(writerKey(other)), false);
  assert.equal(JSON.parse(f.properties.get(writerKey(writer))).daily, 1);
  assert.equal(JSON.parse(f.properties.get(activeKey)).daily, 2);
  assert.equal(f.properties.get("other-setting"), "retain");
  f.storage.update(writer, "one", {id:"one", title:"Changed again"}, config);
  assert.equal(f.propertySweeps(), 2);
});

test("only admins change settings, images and ratings stay scoped, and settings retain stored metadata", () => {
  const f = fixture();
  const originColors = {France:"#123456"};
  const settings = f.put("settings", "cookbook", "cookbook-settings.json", {
    categories:["Dinner"], originColors, privateLabel:"retain"
  });
  f.folder("backgrounds", "cookbook");
  f.put("background", "backgrounds", "default.png", png, "image/png");
  assert.equal(f.storage.background(reader, "default.png", config).base64, png.toString("base64"));
  const before = f.storage.getSettings(reader, config);
  assert.deepEqual(plain(before), {schema_version:1, categories:["Dinner"], meatTypeColors:defaultMeatTypeColors});
  const draft = {...before, categories:["Dinner", "Dessert"], meatTypeColors:{Vegan:"#ccbbaa", Beef:"#bb8899"}};
  denied(() => f.storage.settings(writer, draft, before, config), 403, "cookbookAdminRequired");
  for (const meatTypeColors of [{France:"#123456"}, {Vegan:"#456"}, {Beef:"red"}, null]) {
    denied(() => f.storage.settings(admin, {...draft, meatTypeColors}, before, config), 400, "invalidCookbookSettings");
  }
  const next = {...draft, meatTypeColors:{...defaultMeatTypeColors, Beef:"#BB8899", Vegan:"#CCBBAA"}};
  const saved = plain(f.storage.settings(admin, draft, before, config));
  assert.deepEqual(saved, next);
  assert.deepEqual(Object.keys(saved.meatTypeColors), Object.keys(defaultMeatTypeColors));
  assert.deepEqual(JSON.parse(settings.getBlob().getDataAsString()), {...next, originColors, privateLabel:"retain"});
  assert.deepEqual(plain(f.storage.exportCatalog(config)).settings, next);
  denied(() => f.storage.settings(admin, draft, before, config), 409, "cookbookSettingsConflict");
  const item = f.storage.create(writer, {id:"cake", title:"Cake"}, config);
  const rated = f.storage.rate(other, item.id, 4, config);
  assert.equal(rated.rating, 4);
  f.storage.update(writer, item.id, {...rated, category:"New category", origin:"New cuisine"}, config);
  assert.deepEqual(plain(f.storage.getSettings(reader, config)), plain(next));
  denied(() => f.storage.rate(reader, item.id, 5, config), 403, "readerOnly");
});
