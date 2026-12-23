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
