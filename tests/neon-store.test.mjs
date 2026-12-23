import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {createNeonStore} from "../neon/store.mjs";

test("private import checks drafts and identity records before database writes", async () => {
  const store = createNeonStore({});
  await assert.rejects(() => store.importCatalog({recipes: [], pendingDrafts: [{id:"unpublished"}]}),
    {status:409, reason:"pendingDraftImportRequired"});
  await assert.rejects(() => store.importCatalog({recipes: [], legacyPreferences: [{subjectDigest:"bad", preferences:{}}]}),
    {status:400, reason:"invalidImportPreferences"});
  await assert.rejects(() => store.importCatalog({recipes: [], visitors: ["bad"]}),
    {status:400, reason:"invalidImportVisitors"});
  await assert.rejects(() => store.importCatalog({
    recipes: [],
    contributors: [{sub:"one", email:"writer@example.com"}, {sub:"two", email:"Writer@Example.com"}]
  }), {status:400, reason:"duplicateImportContributor"});
  const subjectDigest = createHash("sha256").update("subject").digest("base64url");
  await assert.rejects(() => store.importCatalog({
    recipes: [],
    legacyPreferences: [{subjectDigest, preferences:{}}, {subjectDigest, preferences:{theme:"dark"}}]
  }), {status:400, reason:"duplicateImportPreferences"});
});

// Set COOKBOOK_PGLITE_MODULE to a local @electric-sql/pglite module or file URL to run the SQL test.
const postgresModule = process.env.COOKBOOK_PGLITE_MODULE;
test("public catalog bootstraps a bounded snapshot and keeps batch revisions consistent", {
  skip: !postgresModule && "Requires an opt-in PGlite module"
}, async () => {
  const {PGlite} = await import(postgresModule);
  const db = new PGlite();
  const store = createNeonStore(db);
  try {
    await db.exec(await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8"));
    assert.deepEqual((await store.manifest(null, {includeRecipes:true})).recipes, []);
    await db.exec(`
      UPDATE cookbook_catalog SET revision = 3;
      INSERT INTO cookbook_recipes (id, creation_version, content_version, catalog_version, content, author_email)
      VALUES ('soup', 2, 2, 3, '{"id":"soup","title":"Soup"}', 'owner@example.com'),
             ('salad', 2, 2, NULL, '{"id":"salad","title":"Salad"}', NULL);
    `);
    const manifest = await store.manifest();
    assert.deepEqual(manifest.entries, [{id:"salad", version:"2"}, {id:"soup", version:"3"}]);
    assert.equal(Object.hasOwn(manifest, "recipes"), false);
    assert.deepEqual(await store.manifest("3", {includeRecipes:true}), {revision:"3", unchanged:true});

    const bootstrap = await store.manifest(null, {includeRecipes:true});
    const batch = await store.batch({revision:"3", ids:["soup", "salad"]});
    assert.deepEqual(bootstrap.recipes, batch.recipes);
    assert.deepEqual(batch.recipes.map(({version, contentVersion}) => [version, contentVersion]), [["2", "2"], ["3", "2"]]);
    assert.ok(batch.recipes.every(recipe => !recipe.canModify && !Object.hasOwn(recipe, "author")));

    await db.exec(`
      UPDATE cookbook_catalog SET revision = 4;
      UPDATE cookbook_recipes SET content_version = 4, content = content || jsonb_build_object('description', repeat('食', 134000));
    `);
    const large = await store.manifest(null, {includeRecipes:true});
    assert.equal(Object.hasOwn(large, "recipes"), false);
    assert.equal(large.entries.length, 2);
    assert.deepEqual(large.entries.map(({version}) => version), ["4", "4"]);
    assert.deepEqual(await store.changes("3"), {revision:"4", reset:true});
    await assert.rejects(() => store.batch({revision:"3", ids:["soup"]}), {status:409, reason:"catalogChanged"});
    await assert.rejects(() => store.batch({revision:"4", ids:["missing"]}), {status:409, reason:"catalogChanged"});

    await db.exec(`
      INSERT INTO cookbook_recipes (id, creation_version, content_version, content)
      SELECT id::text, 4, 4, '{}' FROM generate_series(1, 250) AS entries(id);
      UPDATE cookbook_recipes SET content = '{}' WHERE id IN ('soup', 'salad');
    `);
    const wide = await store.manifest(null, {includeRecipes:true});
    assert.equal(wide.entries.length, 252);
    assert.equal(Object.hasOwn(wide, "recipes"), false);
    assert.deepEqual(await store.changes("3"), {revision:"4", reset:true});
  } finally {
    await db.close();
  }
});

test("catalog deltas use a migration floor, preserve deletes, and send rating-only changes", {
  skip: !postgresModule && "Requires an opt-in PGlite module"
}, async () => {
  const {PGlite} = await import(postgresModule);
  const db = new PGlite();
  const query = (statement, values) => db.query(statement, values);
  const store = createNeonStore({query, connect:async () => ({query, release(){}})});
  const schema = await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8");
  const admin = {sub:"admin", email:"admin@example.com", role:"admin", authoritative:true};
  const recipe = id => ({id, title:id});

  try {
    await db.exec(`CREATE TABLE cookbook_catalog (singleton boolean PRIMARY KEY DEFAULT true,
      revision bigint NOT NULL, settings jsonb NOT NULL);
      INSERT INTO cookbook_catalog (revision, settings) VALUES (7, '{}');`);
    await db.exec(schema);
    assert.deepEqual(await store.changes("6"), {revision:"7", reset:true});
    assert.deepEqual(await store.changes("7"), {revision:"7", unchanged:true});
    assert.deepEqual(await store.changes("8"), {revision:"7", reset:true});
    await assert.rejects(() => store.changes("9223372036854775808"), {status:400, reason:"invalidCatalogRevision"});

    const {revision:since} = await store.importCatalog({recipes:["soup", "salad", "legacy"].map(recipe)});
    const {recipe:rated} = await store.rateRecipe(admin, "soup", 4);
    const {recipe:created} = await store.createRecipe(admin, recipe("bread"));
    await store.removeRecipe(admin, "salad", {contentVersion:since});
    // The deployed writer advances the revision in a separate statement after deleting.
    await db.exec(`DELETE FROM cookbook_recipes WHERE id = 'legacy';
      UPDATE cookbook_catalog SET revision = revision + 1, settings = '{"categories":["Lunch"]}';`);
    const latest = await store.manifest();
    await db.exec(schema);
    const delta = await store.changes(since);
    assert.deepEqual(delta, {
      revision:latest.revision,
      recipes:(await store.batch({revision:latest.revision, ids:["bread"]})).recipes,
      ratings:[{id:"soup", version:rated.version, contentVersion:since, rating:4, ratingCount:1}],
      removed:["legacy", "salad"],
      settings:latest.settings
    });

    const {recipe:replacement} = await store.createRecipe(admin, recipe("salad"));
    const recreated = await store.changes(since);
    assert.deepEqual(recreated.recipes.map(({id, version}) => [id, version]), [["bread", created.version], ["salad", replacement.version]]);
    assert.deepEqual(recreated.removed, ["legacy"]);
    await db.query("UPDATE cookbook_catalog SET revision = revision + 251 WHERE singleton");
    assert.deepEqual(await store.changes(recreated.revision), {revision:(await store.manifest()).revision, reset:true});
  } finally {
    await db.close();
  }
});

test("Neon versions ratings separately from editable content and makes recipe writes replayable", {
  skip: !postgresModule && "Requires an opt-in PGlite module"
}, async () => {
  const {PGlite} = await import(postgresModule);
  const db = new PGlite();
  const statements = [];
  const query = (statement, values) => {
    statements.push(statement);
    return db.query(statement, values);
  };
  const store = createNeonStore({query, connect:async () => ({query, release(){}})});
  const admin = {sub:"admin", email:"admin@example.com", role:"admin", authoritative:true};
  const writer = {sub:"writer", email:"writer@example.com", role:"writer", authoritative:true};
  const id = "soup";
  const saveId = "create_photo_recipe_001";
  const raw = {id, title:"Soup", image_paths:["data:image/webp;base64,ZW1wdHk="]};
  const prepared = {...raw, image_paths:["https://photos.example/soup.webp"]};

  try {
    await db.exec(await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8"));
    await db.query("INSERT INTO cookbook_contributors (subject, email) VALUES ($1, $2)", [writer.sub, writer.email]);
    const {requestDigest} = await store.assertRecipeWritable(writer, id, {creating:true, saveId, requestInput:raw});
    statements.length = 0;
    const {recipe:created} = await store.createRecipe(writer, prepared, {saveId, requestDigest});
    assert.equal(statements.length, 5);
    assert.equal(created.contentVersion, created.version);
    assert.deepEqual(await store.assertRecipeWritable(writer, id, {creating:true, saveId, requestInput:raw}), {recipe:created});
    await assert.rejects(() => store.assertRecipeWritable(writer, id, {creating:true, saveId,
      requestInput:{...raw, title:"Different soup"}}), {status:409, reason:"saveIdConflict"});

    statements.length = 0;
    const {recipe:rated} = await store.rateRecipe(admin, id, 4);
    assert.equal(statements.length, 5);
    assert.equal(rated.contentVersion, created.contentVersion);
    assert.notEqual(rated.version, created.version);
    const manifest = await store.manifest();
    assert.deepEqual(manifest.entries, [{id, version:rated.version}]);
    const {recipes:[published]} = await store.batch({revision:manifest.revision, ids:[id]});
    assert.equal(published.version, rated.version);
    assert.equal(published.contentVersion, created.contentVersion);
    assert.deepEqual(await store.manifest(manifest.revision), {revision:manifest.revision, unchanged:true});

    const options = {contentVersion:created.contentVersion, saveId:"update_photo_recipe_001"};
    const {recipe:updated} = await store.updateRecipe(writer, id, {id, title:"Winter soup"}, options);
    assert.equal(updated.rating, 4);
    assert.deepEqual(updated.image_paths, prepared.image_paths);
    assert.equal(updated.version, updated.contentVersion);
    assert.deepEqual(await store.updateRecipe(writer, id, {id, title:"Winter soup"}, options), {recipe:updated});
    await assert.rejects(() => store.updateRecipe(writer, id, {id, title:"Something else"},
      {contentVersion:created.contentVersion}), {status:409, reason:"recipeConflict"});

    const removal = {contentVersion:updated.contentVersion, saveId:"remove_photo_recipe_001"};
    await store.rateRecipe(admin, id, 5);
    assert.deepEqual(await store.removeRecipe(writer, id, removal), {recipe:null, publishedChanged:true});
    assert.deepEqual(await store.removeRecipe(writer, id, removal), {recipe:null, publishedChanged:true});
    assert.deepEqual(await store.confirmSave(writer, id, saveId), {recipe:null});
    const {recipe:replacement} = await store.createRecipe(writer, {id, title:"New soup"});
    assert.deepEqual(await store.removeRecipe(writer, id, removal), {recipe:replacement, publishedChanged:false});
    assert.deepEqual(await store.confirmSave(writer, id, saveId), {recipe:null});
    await db.query("DELETE FROM cookbook_contributors WHERE subject = $1", [writer.sub]);
    await assert.rejects(() => store.updateRecipe(writer, id, {id, title:"No access"},
      {contentVersion:replacement.contentVersion}), {status:403, reason:"contributorRequired"});
  } finally {
    await db.close();
  }
});

test("private Drive import preserves preferences, visitor IDs, and verified edit permissions", {
  skip: !postgresModule && "Requires an opt-in PGlite module"
}, async () => {
  const {PGlite} = await import(postgresModule);
  const db = new PGlite();
  const query = async (statement, values) => {
    const result = await db.query(statement, values);
    return {...result, rowCount:result.rows.length};
  };
  const store = createNeonStore({query, connect:async () => ({query, release(){}})});
  const schema = await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8");
  const writer = {sub:"writer", email:"writer@example.com", role:"writer", authoritative:true};
  const other = {sub:"other", email:"other@example.com", role:"writer", authoritative:true};
  const admin = {sub:"admin", email:"admin@example.com", role:"admin", authoritative:true};
  const reader = {sub:"reader", email:"reader@example.com", role:"reader", authoritative:false};
  const recipe = id => ({id, title:id});
  const visitor = "00000000-0000-4000-8000-000000000001";
  const subjectDigest = createHash("sha256").update(reader.sub).digest("base64url");

  try {
    await db.exec(schema);
    await db.exec(schema);
    const published = ["legacy", "linked", "blocked"].map(recipe);
    await store.importCatalog({recipes:published});
    const counts = await store.importCatalog({
      recipes: [
        {...recipe("legacy"), author:" Writer@Example.com "},
        {...recipe("linked"), author:writer.email, creatorSub:other.sub, ratings:{[other.sub]:4}},
        {...recipe("blocked"), author:writer.email, creatorSub:null}
      ],
      contributors: [writer, other],
      legacyPreferences: [{subjectDigest, preferences:{theme:"dark", defaultServings:3}}],
      visitors: [visitor, visitor]
    }, {replace:true});
    assert.deepEqual([counts.updated, counts.legacyPreferences, counts.visitors], [3, 1, 1]);
    assert.deepEqual((await store.overlay(writer)).editableIds, ["legacy"]);
    assert.deepEqual((await store.overlay({...writer, authoritative:false})).editableIds, []);
    assert.deepEqual((await store.overlay(other)).editableIds, ["linked"]);
    assert.deepEqual((await store.overlay(other)).ratings, {linked:4});
    const manifest = await store.manifest();
    const contentVersion = manifest.entries.find(({id}) => id === "legacy").version;
    await assert.rejects(() => store.updateRecipe({...writer, authoritative:false}, "legacy", recipe("legacy"), {contentVersion}),
      {status:403, reason:"recipeOwnedByAnotherAuthor"});
    assert.equal((await store.updateRecipe(writer, "legacy", recipe("legacy"), {contentVersion})).recipe.canModify, true);

    await store.importCatalog({recipes:[recipe("legacy"), {...recipe("linked"), ratings:{}}]}, {replace:true});
    assert.deepEqual((await store.overlay(writer)).editableIds, ["legacy"]);
    assert.deepEqual((await store.overlay(other)).ratings, {});

    assert.deepEqual(await store.getPreferences(reader), {preferences:{theme:"dark", defaultServings:3}});
    assert.deepEqual(await store.getPreferences(other), {preferences:null});
    const saved = await store.savePreferences(reader, {patch:{defaultServings:4}, initial:{theme:"light"}});
    assert.deepEqual(saved, {preferences:{theme:"dark", defaultServings:4}});
    await store.importCatalog({
      recipes: [],
      visitors: [visitor],
      contributors: [{...other, email:"new@example.com"}],
      legacyPreferences: [{subjectDigest, preferences:{theme:"light"}}]
    }, {replace:true});
    assert.deepEqual(await store.getPreferences(reader), saved);
    assert.deepEqual(await store.visitorStats(admin), {uniqueVisitors:1});
    assert.ok((await store.listContributors(admin)).contributors.some(({email}) => email === "new@example.com"));

    const current = await store.manifest();
    const {recipes:publicRows} = await store.batch({revision:current.revision, ids:["legacy", "linked", "blocked"]});
    assert.equal(publicRows.length, 3);
    for (const row of publicRows) {
      assert.equal(row.canModify, false);
      assert.equal(Object.hasOwn(row, "author"), false);
      assert.equal(Object.hasOwn(row, "creatorSub"), false);
    }
  } finally {
    await db.close();
  }
});
