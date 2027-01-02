import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {PGlite} from "@electric-sql/pglite";
import {createNeonStore} from "../neon/store.mjs";
import CookbookSettings from "../frontend/cookbookSettings.js";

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

test("sign-in history backfills sessions and lets admins promote accounts after logout and expiry", async () => {
  const db = new PGlite();
  const query = async (statement, values) => {
    const result = await db.query(statement, values);
    return {...result, rowCount:result.rows.length};
  };
  const store = createNeonStore({query, connect:async () => ({query, release(){}})});
  const admin = {sub:"admin", email:"admin@example.com", role:"admin", authoritative:true};
  const otherAdmin = {sub:"other-admin", email:"other@example.com", authoritative:false};
  const reader = {sub:"reader\\one", email:"reader@example.com", authoritative:true};
  const legacy = {sub:"legacy", email:"legacy@example.com", authoritative:false};
  const config = {adminSubjects:[otherAdmin.sub]};
  const id = subject => createHash("sha256").update("cookbook-contributor:" + subject).digest("base64url");
  const now = Date.now();
  const recordSession = (key, identity, signedInAt) =>
    store.putAuthRecord("session", key, {identity, signedInAt}, now + 60_000);

  try {
    const schema = await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8");
    await db.exec(schema);
    await db.exec("DROP TRIGGER cookbook_remember_sign_in ON cookbook_auth_records");
    await recordSession("legacy-old", {...legacy, email:"old@example.com"}, now - 7_000);
    await recordSession("legacy-new", legacy, now - 6_000);
    await db.exec("UPDATE cookbook_auth_records SET expires_at = now() - interval '1 minute'");
    await db.exec(schema);

    await recordSession("admin", otherAdmin, now - 3_000);
    await recordSession("reader", reader, now - 2_000);
    await recordSession("reader-delayed", {...reader, email:"earlier@example.com"}, now - 4_000);
    await store.deleteAuthRecord("session", "reader");
    await store.deleteAuthRecord("session", "reader-delayed");
    assert.equal(await store.getSessionIdentity("reader"), null);
    assert.equal(await store.getSessionIdentity("legacy-new"), null);

    const list = await store.listContributors(admin, config);
    assert.deepEqual(list.contributors.map(({email, role}) => [email, role]),
      [[admin.email, "admin"], [otherAdmin.email, "admin"]]);
    assert.deepEqual(list.signInHistory, [
      {id:id(reader.sub), email:reader.email, role:"reader", signedInAt:now - 2_000},
      {id:id(otherAdmin.sub), email:otherAdmin.email, role:"admin", signedInAt:now - 3_000},
      {id:id(legacy.sub), email:legacy.email, role:"reader", signedInAt:now - 6_000}
    ]);
    const readerActor = {...reader, role:"reader"};
    await assert.rejects(() => store.listContributors(readerActor), {status:403, reason:"contributorRosterAdminRequired"});
    await assert.rejects(() => store.setContributor(readerActor, id(legacy.sub), true), {status:403});
    await assert.rejects(() => store.setContributor(admin, id(otherAdmin.sub), true, config), {status:404});

    for (const account of [reader, legacy]) {
      assert.deepEqual(await store.setContributor(admin, id(account.sub), true, config), {added:true});
      assert.equal(await store.isContributor(account.sub), true);
    }
    const updatedEmail = "updated@example.com";
    const reusedEmail = {sub:"new-subject", email:reader.email, authoritative:false};
    await recordSession("reader-renamed", {...reader, email:updatedEmail}, now - 1_000);
    await recordSession("reused-email", reusedEmail, now);
    const updated = await store.listContributors(admin, config);
    assert.equal(updated.contributors.find(entry => entry.id === id(reader.sub)).email, reader.email);
    assert.deepEqual(updated.signInHistory.find(entry => entry.id === id(reader.sub)),
      {id:id(reader.sub), email:updatedEmail, role:"writer", signedInAt:now - 1_000});
    await assert.rejects(() => store.setContributor(admin, id(reusedEmail.sub), true, config),
      {status:409, reason:"contributorExists"});
    assert.deepEqual(await store.setContributor(admin, id(reader.sub), false, config), {removed:true});
    assert.equal((await store.listContributors(admin, config)).signInHistory.find(entry => entry.id === id(reader.sub)).role, "reader");
  } finally {
    await db.close();
  }
});

test("repeat visits and sign-ins on one browser count one browser, one account and one author", async () => {
  const db = new PGlite();
  const query = (statement, values) => db.query(statement, values);
  const store = createNeonStore({query, connect:async () => ({query, release(){}})});
  const admin = {sub:"admin", email:"admin@example.com", role:"admin"};
  const reader = {sub:"reader", email:"reader@example.com", role:"reader"};
  const browser = "00000000-0000-4000-8000-000000000001";
  const now = Date.now();
  try {
    await db.exec(await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8"));
    for (const [index, title] of ["Soup", "Bread"].entries()) {
      await store.recordVisitor(browser);
      await store.putAuthRecord("session", title, {identity:reader, signedInAt:now + index}, now + 60_000);
      await store.createRecipe(reader, {id:title.toLowerCase(), title, servings:2});
      assert.deepEqual(await store.visitorStats(admin), {visitorCount:1, googleAccountCount:1, recipeAuthorCount:1});
    }
    await assert.rejects(() => store.visitorStats(reader), {status:403, reason:"cookbookAdminRequired"});
  } finally {
    await db.close();
  }
});

test("public catalog bootstraps a bounded snapshot and keeps batch revisions consistent", async () => {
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

test("St Lucia guests see only admin-tagged recipes while the normal catalog is unchanged", async () => {
  const db = new PGlite();
  const query = (statement, values) => db.query(statement, values);
  const store = createNeonStore({query, connect:async () => ({query, release(){}})});
  const admin = {sub:"admin", email:"admin@example.com", role:"admin", authoritative:true};
  const writer = {sub:"writer", email:"writer@example.com", role:"writer", authoritative:true};
  const adminRequired = {status:403, reason:"cookbookAdminRequired"};

  try {
    const schema = await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8");
    await db.exec(schema);
    await db.query("INSERT INTO cookbook_contributors (subject, email) VALUES ($1, $2)", [writer.sub, writer.email]);
    const soup = {id:"soup", title:"Soup", servings:4, advance_prep:true, advance_prep_note:"Prepare ahead. ".repeat(200)};
    await store.createRecipe(writer, soup);
    await store.createRecipe(writer, {id:"salad", title:"Salad", servings:2, stLucia:true});
    const normal = await store.manifest(null, {includeRecipes:true});
    assert.deepEqual(normal.recipes.map(recipe => recipe.id), ["salad", "soup"]);
    assert.deepEqual(await store.getStLuciaAccess(admin), {recipeIds:[], enabledRecipeIds:[]});
    const empty = await store.stLuciaCatalog();
    assert.deepEqual(empty.recipes, []);
    assert.deepEqual(await store.stLuciaCatalog(empty.revision), {revision:empty.revision, unchanged:true});
    await assert.rejects(() => store.getStLuciaAccess(writer), adminRequired);
    await assert.rejects(() => store.setStLuciaRecipe(writer, "soup", true), adminRequired);
    await assert.rejects(() => store.setStLuciaRecipe(admin, "soup", "true"), {status:400, reason:"invalidGuestRecipeAccess"});
    await assert.rejects(() => store.setStLuciaRecipe(admin, "missing", true), {status:404, reason:"recipeNotFound"});

    assert.deepEqual(await store.setStLuciaRecipe(admin, "soup", true), {enabled:true, visible:true});
    const onlySoup = await store.stLuciaCatalog(empty.revision);
    assert.notEqual(onlySoup.revision, empty.revision);
    assert.deepEqual(onlySoup.recipes, [normal.recipes[1]]);
    assert.deepEqual(await store.manifest(null, {includeRecipes:true}), normal);
    assert.deepEqual(await store.setStLuciaRecipe(admin, "soup", true), {enabled:true, visible:true});
    const unchanged = await store.stLuciaCatalog(onlySoup.revision);
    assert.deepEqual(unchanged, {revision:onlySoup.revision, unchanged:true});
    assert.ok(Buffer.byteLength(JSON.stringify(unchanged)) * 10 < Buffer.byteLength(JSON.stringify(onlySoup)));

    await db.exec(schema);
    assert.deepEqual(await store.getStLuciaAccess(admin), {recipeIds:["soup"], enabledRecipeIds:["soup"]});
    assert.deepEqual(await store.stLuciaCatalog(), onlySoup);
    await store.createRecipe(admin, {id:"bread", title:"Bread", servings:2});
    assert.deepEqual(await store.stLuciaCatalog(onlySoup.revision), unchanged);

    const {recipe:updated} = await store.updateRecipe(writer, "soup", {...soup, title:"Cook-up soup"},
      {contentVersion:normal.recipes[1].contentVersion});
    const edited = await store.stLuciaCatalog(onlySoup.revision);
    assert.equal(edited.recipes[0].title, "Cook-up soup");
    await store.rateRecipe(admin, "soup", 5);
    const rated = await store.stLuciaCatalog(edited.revision);
    assert.equal(rated.recipes[0].rating, 5);
    assert.equal(rated.recipes[0].contentVersion, updated.contentVersion);
    assert.notEqual(rated.revision, edited.revision);
    assert.deepEqual(await store.setStLuciaRecipe(admin, "soup", false), {enabled:false, visible:false});
    assert.deepEqual(await store.stLuciaCatalog(rated.revision), empty);
    await store.setStLuciaRecipe(admin, "soup", true);
    await store.removeRecipe(admin, "soup", {contentVersion:updated.contentVersion});
    await store.createRecipe(writer, soup);
    assert.deepEqual(await store.stLuciaCatalog(rated.revision), empty);
    await store.setStLuciaRecipe(admin, "salad", true);
    assert.deepEqual(await store.getStLuciaAccess(admin), {recipeIds:["salad"], enabledRecipeIds:["salad"]});
    assert.deepEqual((await store.stLuciaCatalog(empty.revision)).recipes, [normal.recipes[0]]);
  } finally {
    await db.close();
  }
});

test("recipe creation requires servings and partial edits cannot clear the count", async () => {
  const db = new PGlite();
  const query = (statement, values) => db.query(statement, values);
  const store = createNeonStore({query, connect:async () => ({query, release(){}})});
  const admin = {sub:"admin", email:"admin@example.com", role:"admin", authoritative:true};
  const soup = {id:"soup", title:"Soup"};
  const invalid = {status:400, reason:"invalidRecipe", message:/Servings/};
  try {
    await db.exec(await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8"));
    await assert.rejects(() => store.createRecipe(admin, soup), invalid);
    for (const servings of [null, 0, -1, 1.5, "2", Number.MAX_SAFE_INTEGER + 1]) {
      await assert.rejects(() => store.createRecipe(admin, {...soup, servings}), invalid);
    }
    const {recipe} = await store.createRecipe(admin, {...soup, servings:1});
    await assert.rejects(() => store.updateRecipe(admin, soup.id, {...recipe, servings:null}), invalid);
    const {recipe:edited} = await store.updateRecipe(admin, soup.id, {...soup, title:"Pea soup"},
      {contentVersion:recipe.contentVersion});
    assert.equal(edited.servings, 1);
  } finally {
    await db.close();
  }
});

test("public catalog and recipe writes ignore stored cookbook settings", async () => {
  const db = new PGlite();
  const query = (statement, values) => db.query(statement, values);
  const store = createNeonStore({query, connect:async () => ({query, release(){}})});
  const admin = {sub:"admin", email:"admin@example.com", role:"admin", authoritative:true};
  try {
    await db.exec(await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8"));
    const settings = {schema_version:1, categories:["Picnic"], meatTypeColors:{Fish:"#abcdef"}};
    await db.query("UPDATE cookbook_catalog SET revision = 2, settings = $1 WHERE singleton", [JSON.stringify(settings)]);
    assert.deepEqual(await store.manifest(), {revision:"2", entries:[]});
    assert.deepEqual(await store.changes("1"), {revision:"2", recipes:[], ratings:[], removed:[]});
    const {recipe} = await store.createRecipe(admin, {id:"soup", title:"Soup", servings:4, category:"Picnic"});
    assert.equal(recipe.category, "Uncategorized");
    const {recipe:main} = await store.createRecipe(admin, {id:"curry", title:"Curry", servings:4, category:"Dinner"});
    assert.equal(main.category, "Main");
    const {rows:[row]} = await db.query("SELECT settings FROM cookbook_catalog WHERE singleton");
    assert.deepEqual(row.settings, settings);
  } finally {
    await db.close();
  }
});

test("catalog deltas use a migration floor, preserve deletes, and send rating-only changes", async () => {
  const db = new PGlite();
  const query = (statement, values) => db.query(statement, values);
  const store = createNeonStore({query, connect:async () => ({query, release(){}})});
  const schema = await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8");
  const admin = {sub:"admin", email:"admin@example.com", role:"admin", authoritative:true};
  const recipe = id => ({id, title:id, servings:4});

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
      UPDATE cookbook_catalog SET revision = revision + 1;`);
    const latest = await store.manifest();
    await db.exec(schema);
    const delta = await store.changes(since);
    assert.deepEqual(delta, {
      revision:latest.revision,
      recipes:(await store.batch({revision:latest.revision, ids:["bread"]})).recipes,
      ratings:[{id:"soup", version:rated.version, contentVersion:since, rating:4, ratingCount:1}],
      removed:["legacy", "salad"]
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

test("Neon versions ratings separately from editable content and makes recipe writes replayable", async () => {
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
  const raw = {id, title:"Soup", servings:2, image_paths:["data:image/webp;base64,ZW1wdHk="]};
  const prepared = {...raw, image_paths:["https://photos.example/soup.webp"]};

  try {
    await db.exec(await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8"));
    await db.query("INSERT INTO cookbook_contributors (subject, email) VALUES ($1, $2)", [writer.sub, writer.email]);
    const {requestDigest} = await store.assertRecipeWritable(writer, id, {creating:true, saveId, requestInput:raw});
    statements.length = 0;
    const {recipe:created} = await store.createRecipe(writer, prepared, {saveId, requestDigest});
    assert.equal(typeof created.createdAt, "undefined", "creation metadata is returned only to admins");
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
    const adminView = (await store.updateRecipe(admin, id, {id, title:"Winter soup"},
      {contentVersion:updated.contentVersion})).recipe;
    assert.equal(adminView.author, writer.email);
    assert.equal(typeof adminView.createdAt, "string");
    assert.ok(Number.isFinite(Date.parse(adminView.createdAt)));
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
    const {recipe:replacement} = await store.createRecipe(writer, {id, title:"New soup", servings:4});
    assert.deepEqual(await store.removeRecipe(writer, id, removal), {recipe:replacement, publishedChanged:false});
    assert.deepEqual(await store.confirmSave(writer, id, saveId), {recipe:null});
    await db.query("DELETE FROM cookbook_contributors WHERE subject = $1", [writer.sub]);
    await assert.rejects(() => store.updateRecipe(writer, id, {id, title:"No access"},
      {contentVersion:replacement.contentVersion}), {status:403, reason:"contributorRequired"});
  } finally {
    await db.close();
  }
});

test("new recipes are experimental and only an admin can change their experimental status", async () => {
  const db = new PGlite();
  const query = (statement, values) => db.query(statement, values);
  const store = createNeonStore({query, connect:async () => ({query, release(){}})});
  const admin = {sub:"admin", email:"admin@example.com", role:"admin", authoritative:true};
  const writer = {sub:"writer", email:"writer@example.com", role:"writer", authoritative:true};
  const soup = {id:"soup", title:"Soup", servings:4};
  const bread = {id:"bread", title:"Bread"};
  const approvalRequired = {status:403, reason:"recipeApprovalAdminRequired"};

  try {
    await db.exec(await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8"));
    await store.importCatalog({recipes:[
      {...bread, creatorSub:writer.sub},
      {id:"curry", title:"Curry", experimental:true},
      {id:"pasta", title:"Pasta", experimental:false}
    ], contributors:[writer]});
    const {recipes:[legacy, importedExperimental, importedApproved]} = await store.manifest(null, {includeRecipes:true});
    assert.deepEqual([legacy, importedExperimental, importedApproved].map(({id, experimental}) => [id, experimental]),
      [["bread", undefined], ["curry", true], ["pasta", false]]);
    const {recipe:editedLegacy} = await store.updateRecipe(writer, bread.id, {...bread, title:"White bread"},
      {contentVersion:legacy.contentVersion});
    assert.equal(editedLegacy.experimental, undefined);

    const {recipe:created} = await store.createRecipe(writer, soup);
    assert.equal(created.experimental, true);
    const {recipe:createdByAdmin} = await store.createRecipe(admin, {id:"salad", title:"Salad", servings:2, experimental:false});
    assert.equal(createdByAdmin.experimental, true);
    const {recipe:edited} = await store.updateRecipe(writer, soup.id, {...soup, title:"Winter soup"},
      {contentVersion:created.contentVersion});
    assert.equal(edited.experimental, true);

    const approval = {id:edited.id, title:edited.title, experimental:false};
    const options = {contentVersion:edited.contentVersion, saveId:"approve_winter_soup_01"};
    await assert.rejects(() => store.updateRecipe(writer, edited.id, approval, options), approvalRequired);
    await assert.rejects(() => store.assertRecipeWritable(writer, edited.id, {
      ...options, requestInput:{...approval, image_paths:["data:image/webp;base64,ZW1wdHk="]}
    }), approvalRequired);
    await assert.rejects(() => store.updateRecipe(admin, edited.id, {...approval, experimental:"false"}, options),
      {status:400, reason:"invalidRecipe"});
    assert.deepEqual(await store.changes(edited.version), {revision:edited.version, unchanged:true});

    const {recipe:approved} = await store.updateRecipe(admin, edited.id, approval, options);
    assert.equal(approved.experimental, false);
    assert.notEqual(approved.contentVersion, edited.contentVersion);
    assert.deepEqual(await store.confirmSave(admin, edited.id, options.saveId), {recipe:approved});
    const {recipes:[published]} = await store.changes(edited.version);
    assert.equal(published.id, edited.id);
    assert.equal(published.experimental, false);

    const {recipe:editedApproved} = await store.updateRecipe(writer, edited.id, soup,
      {contentVersion:approved.contentVersion});
    assert.equal(editedApproved.experimental, false);
    const reopen = {...soup, experimental:true};
    await assert.rejects(() => store.updateRecipe(writer, edited.id, reopen,
      {contentVersion:editedApproved.contentVersion}), approvalRequired);
    const {recipe:reopened} = await store.updateRecipe(admin, edited.id, reopen,
      {contentVersion:editedApproved.contentVersion});
    assert.equal(reopened.experimental, true);
  } finally {
    await db.close();
  }
});

test("readers retain edit access to their own recipes and can record distinct cooks", async () => {
  const db = new PGlite();
  const query = async (statement, values) => {
    const result = await db.query(statement, values);
    return {...result, rowCount:result.rows.length};
  };
  const store = createNeonStore({query, connect:async () => ({query, release(){}})});
  const reader = {sub:"reader", email:"reader@example.com", role:"reader", authoritative:true};
  const secondReader = {sub:"second-reader", email:"second@example.com", role:"reader", authoritative:true};
  const admin = {sub:"admin", email:"admin@example.com", role:"admin", authoritative:true};
  try {
    await db.exec(await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8"));
    const saveId = "reader_create_soup_001";
    const {recipe} = await store.createRecipe(reader, {id:"reader-soup", title:"Reader soup", servings:4}, {saveId});
    assert.equal(recipe.experimental, true);
    assert.deepEqual(await store.confirmSave(reader, recipe.id, saveId), {recipe});
    assert.deepEqual(await store.confirmSave(secondReader, recipe.id, saveId), {recipe:null});
    assert.deepEqual(await store.confirmSave(reader, "other-recipe", saveId), {recipe:null});
    assert.equal(recipe.canModify, true);
    assert.deepEqual((await store.bootstrap(reader)).overlay.editableIds, [recipe.id]);
    assert.deepEqual((await store.bootstrap(secondReader)).overlay.editableIds, []);
    const edit = {id:recipe.id, title:"Reader soup with herbs"};
    const options = {contentVersion:recipe.contentVersion, saveId:"reader_update_soup_001"};
    const otherOwner = {status:403, reason:"recipeOwnedByAnotherAuthor"};
    await assert.rejects(() => store.assertRecipeWritable(secondReader, recipe.id, {...options, requestInput:edit}), otherOwner);
    await assert.rejects(() => store.updateRecipe(secondReader, recipe.id, edit, options), otherOwner);
    await assert.rejects(() => store.updateRecipe(reader, recipe.id, {...edit, experimental:false}, options),
      {status:403, reason:"recipeApprovalAdminRequired"});
    await assert.rejects(() => store.updateRecipe(reader, recipe.id, {...edit, human:true}, options),
      {status:403, reason:"humanMarkerOwnerRequired"});
    const {recipe:edited} = await store.updateRecipe(reader, recipe.id, edit, options);
    assert.equal(edited.title, edit.title);
    assert.equal(edited.canModify, true);
    assert.deepEqual(await store.confirmSave(reader, recipe.id, options.saveId), {recipe:edited});
    assert.deepEqual((await store.overlay(reader)).editableIds, [recipe.id]);
    assert.deepEqual((await store.overlay(secondReader)).editableIds, []);
    const contributor = {status:403, reason:"contributorRequired"};
    await assert.rejects(() => store.removeRecipe(reader, recipe.id, {contentVersion:edited.contentVersion}), contributor);
    await assert.rejects(() => store.rateRecipe(reader, recipe.id, 4), contributor);
    assert.deepEqual(await store.recordRecipeCook(reader, recipe.id), {peopleCooked:1});
    assert.deepEqual(await store.recordRecipeCook(reader, recipe.id), {peopleCooked:1});
    assert.deepEqual(await store.recordRecipeCook(secondReader, recipe.id), {peopleCooked:2});
    assert.deepEqual(await store.recipeCookCount(admin, recipe.id), {peopleCooked:2});
    await assert.rejects(() => store.recipeCookCount(reader, recipe.id), {status:403, reason:"cookbookAdminRequired"});
  } finally {
    await db.close();
  }
});

test("ghost visibility changes only on admin toggles and signed-in ghost views keep account details", async () => {
  const db = new PGlite();
  const query = (statement, values) => db.query(statement, values);
  const store = createNeonStore({query, connect:async () => ({query, release(){}})});
  const writer = {sub:"writer", email:"writer@example.com", role:"writer", authoritative:true};
  const other = {sub:"other", email:"other@example.com", role:"writer", authoritative:true};
  const admin = {sub:"admin", email:"admin@example.com", role:"admin", authoritative:true};
  const id = "soup";
  const soup = {id, title:"Soup", servings:4};
  try {
    await db.exec(await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8"));
    await store.importCatalog({recipes:[], contributors:[writer, other]});
    const {recipe:created} = await store.createRecipe(writer, {...soup, ghosted:true});
    assert.notEqual(created.ghosted, true);
    await store.setStLuciaRecipe(admin, id, true);
    await store.rateRecipe(writer, id, 5);
    await store.rateRecipe(other, id, 3);
    await store.rateRecipe(admin, id, 4);
    const before = await store.manifest();
    const guestBefore = await store.stLuciaCatalog();
    await assert.rejects(() => store.setRecipeGhosted(writer, id, true, created.contentVersion),
      {status:403, reason:"cookbookAdminRequired"});
    await assert.rejects(() => store.setRecipeGhosted(admin, id, "true", created.contentVersion),
      {status:400, reason:"invalidRecipe"});
    const hidden = await store.setRecipeGhosted(admin, id, true, created.contentVersion);
    assert.equal(hidden.ghosted, true);
    assert.equal(hidden.isOwner, false);
    assert.equal(hidden.canModify, true);
    assert.equal(hidden.author, writer.email);
    assert.ok(Number.isFinite(Date.parse(hidden.createdAt)));
    assert.equal(hidden.myRating, 4);
    assert.deepEqual(await store.manifest(null, {includeRecipes:true}), {revision:hidden.version, entries:[], recipes:[]});
    assert.deepEqual(await store.changes(before.revision), {revision:hidden.version, recipes:[], ratings:[], removed:[id]});
    const guestHidden = await store.stLuciaCatalog(guestBefore.revision);
    assert.deepEqual(guestHidden.recipes, []);
    assert.deepEqual(await store.getStLuciaAccess(admin), {recipeIds:[], enabledRecipeIds:[id]});
    assert.deepEqual(await store.setStLuciaRecipe(admin, id, false), {enabled:false, visible:false});
    assert.deepEqual(await store.getStLuciaAccess(admin), {recipeIds:[], enabledRecipeIds:[]});
    assert.deepEqual(await store.setStLuciaRecipe(admin, id, true), {enabled:true, visible:false});
    assert.deepEqual(await store.stLuciaCatalog(guestHidden.revision), {revision:guestHidden.revision, unchanged:true});
    await assert.rejects(() => store.batch({revision:hidden.version, ids:[id]}), {status:409, reason:"catalogChanged"});
    await assert.rejects(() => store.setRecipeGhosted(admin, id, false, created.contentVersion),
      {status:409, reason:"recipeConflict"});

    const publicLink = await store.directGhostRecipe(id);
    assert.equal(publicLink.canModify, false);
    assert.equal(publicLink.rating, 4);
    for (const field of ["author", "createdAt", "creator_sub", "author_email", "isOwner", "myRating"]) {
      assert.equal(Object.hasOwn(publicLink, field), false);
    }
    const owner = {...publicLink, canModify:true, isOwner:true, myRating:5};
    assert.deepEqual(await store.directGhostRecipe(id, writer), owner);
    assert.deepEqual(await store.myGhostRecipes(writer), {recipes:[owner]});
    assert.deepEqual(await store.directGhostRecipe(id, other), {...publicLink, isOwner:false, myRating:3});
    assert.deepEqual(await store.myGhostRecipes(other), {recipes:[]});
    assert.deepEqual(await store.directGhostRecipe(id, admin), hidden);
    assert.deepEqual(await store.ghostRecipes(admin), {recipes:[hidden]});
    assert.deepEqual(await store.myGhostRecipes(admin), {recipes:[]});
    await assert.rejects(() => store.ghostRecipes(writer), {status:403, reason:"cookbookAdminRequired"});

    const {recipe:rated} = await store.rateRecipe(writer, id, 4);
    assert.equal(rated.isOwner, true);
    assert.equal(rated.myRating, 4);
    const options = {contentVersion:hidden.contentVersion, saveId:"hidden_soup_overwrite_001"};
    const {recipe:edited} = await store.updateRecipe(writer, id, {...soup, servings:2, ghosted:false}, options);
    assert.equal(edited.ghosted, true);
    assert.equal(edited.isOwner, true);
    assert.deepEqual(await store.confirmSave(writer, id, options.saveId), {recipe:edited});
    const {recipe:overwritten} = await store.updateRecipe(admin, id, {...soup, ghosted:false}, {contentVersion:edited.contentVersion});
    assert.equal(overwritten.ghosted, true);
    assert.equal(overwritten.isOwner, false);
    const visible = await store.setRecipeGhosted(admin, id, false, overwritten.contentVersion);
    assert.equal(visible.ghosted, false);
    assert.equal(Object.hasOwn(visible, "isOwner"), false);
    const restored = await store.manifest(null, {includeRecipes:true});
    assert.deepEqual(restored.entries, [{id, version:visible.version}]);
    assert.deepEqual(await store.changes(overwritten.version),
      {revision:visible.version, recipes:restored.recipes, ratings:[], removed:[]});
    assert.deepEqual((await store.stLuciaCatalog(guestHidden.revision)).recipes, restored.recipes);
    assert.deepEqual(await store.getStLuciaAccess(admin), {recipeIds:[id], enabledRecipeIds:[id]});
    assert.equal(await store.directGhostRecipe(id), null);
    const {recipe:updated} = await store.updateRecipe(admin, id, {...soup, servings:3, ghosted:true},
      {contentVersion:visible.contentVersion});
    assert.equal(updated.ghosted, false);
    assert.deepEqual((await store.manifest()).entries, [{id, version:updated.version}]);

    const {recipe:own} = await store.createRecipe(admin, {id:"pie", title:"Pie", servings:2, ghosted:true});
    assert.notEqual(own.ghosted, true);
    const ownGhost = await store.setRecipeGhosted(admin, own.id, true, own.contentVersion);
    assert.equal(ownGhost.isOwner, true);
    assert.deepEqual(await store.myGhostRecipes(admin), {recipes:[ownGhost]});
  } finally {
    await db.close();
  }
});

test("Neon saves, edits and publishes a recipe's Meanwhile schedule and advance prep", async () => {
  const db = new PGlite();
  const query = (statement, values) => db.query(statement, values);
  const store = createNeonStore({query, connect:async () => ({query, release(){}})});
  const admin = {sub:"admin", email:"admin@example.com", role:"admin", authoritative:true};
  const recipe = {
    id:"marinated-pasta", title:"Marinated pasta topping", servings:4, schema_version:5, cook_time:20,
    advance_prep:true, advance_prep_note:"Marinate the topping for 24 hours.",
    steps:[
      {id:"marinate", action:"Marinate the topping for 24 hours.", timing:"advance-wait", duration_seconds:0},
      {id:"boil", action:"Boil the pasta for 10 minutes.", timing:"hands-off", duration_seconds:600},
      {id:"drain", action:"Check and drain the pasta.", duration_seconds:0},
      {id:"fry", action:"Fry the topping for 2 minutes.", timing:"hands-on", duration_seconds:120, after:["marinate"],
        meanwhile:{step_id:"boil", minimum_seconds:240}, produces:{id:"topping", name:"Fried topping"}},
      {id:"plate", action:"Serve with the fried topping.", duration_seconds:0, after:["drain"], prepared_ids:["topping"]}
    ]
  };
  try {
    await db.exec(await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8"));
    const {recipe:created} = await store.createRecipe(admin, recipe);
    assert.deepEqual(created.steps, recipe.steps);

    const changed = structuredClone(created);
    changed.cook_time = 22;
    changed.yield_count = 8;
    changed.steps[3].batch_size = 4;
    changed.steps[3].meanwhile.minimum_seconds = 300;
    const {recipe:updated} = await store.updateRecipe(admin, recipe.id, changed);
    const {revision} = await store.manifest();
    const {recipes:[published]} = await store.batch({revision, ids:[recipe.id]});
    assert.deepEqual(published.steps, changed.steps);
    assert.equal(published.cook_time, 22);
    assert.equal(published.yield_count, 8);
    await assert.rejects(() => store.updateRecipe(admin, recipe.id, {...updated, yield_count:null}),
      {status:400, reason:"invalidRecipe", message:/piece count/});
    assert.equal(published.advance_prep_note, recipe.advance_prep_note);

    const blocked = structuredClone(updated);
    blocked.steps[3].after = ["boil"];
    await assert.rejects(() => store.updateRecipe(admin, recipe.id, blocked),
      {status:400, reason:"invalidRecipe", message:/depends on the hands-off wait finishing/});
    blocked.steps[2].after = [];
    blocked.steps[3].after = ["drain"];
    await assert.rejects(() => store.updateRecipe(admin, recipe.id, blocked),
      {status:400, reason:"invalidRecipe", message:/cannot run before or during this hands-off wait/});
    await assert.rejects(() => store.updateRecipe(admin, recipe.id, {...updated, cook_time:1}),
      {status:400, reason:"invalidRecipe", message:/cover the longest step countdown/});
    await assert.rejects(() => store.updateRecipe(admin, recipe.id, {...updated, schema_version:4}),
      {status:400, reason:"invalidRecipe"});
    assert.deepEqual(await store.manifest(revision), {revision, unchanged:true});
  } finally {
    await db.close();
  }
});

test("all built-in backgrounds sync alongside favourites and unknown files are rejected", async () => {
  const db = new PGlite();
  const query = (statement, values) => db.query(statement, values);
  const store = createNeonStore({query, connect:async () => ({query, release(){}})});
  const reader = {sub:"reader", email:"reader@example.com", role:"reader"};
  try {
    await db.exec(await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8"));
    const favouriteRecipes = {soup:true};
    for (const {file} of CookbookSettings.backgrounds) {
      const first = {...reader, sub:"new-"+file};
      await store.savePreferences(first, {initial:{backgroundFile:file}, patch:{defaultServings:3}});
      await store.savePreferences(first, {patch:{favouriteRecipes}});
      assert.deepEqual(await store.getPreferences(first), {preferences:{backgroundFile:file, defaultServings:3, favouriteRecipes}});
      await store.savePreferences(reader, {patch:{backgroundFile:file}});
      await store.savePreferences(reader, {patch:{favouriteRecipes}});
      assert.deepEqual(await store.getPreferences(reader), {preferences:{backgroundFile:file, favouriteRecipes}});
    }
    await assert.rejects(() => store.savePreferences(reader, {patch:{backgroundFile:"unknown.png"}}),
      {status:400, reason:"invalidPreferences", invalidFields:["backgroundFile"]});
    await assert.rejects(() => store.savePreferences(reader, {initial:{backgroundFile:"unknown.png"}, patch:{defaultServings:-1}}),
      {status:400, reason:"invalidPreferences", invalidFields:["defaultServings","backgroundFile"]});
  } finally {
    await db.close();
  }
});

test("private Drive import preserves preferences, visitor IDs, and verified edit permissions", async () => {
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
    const legacy = (await store.manifest()).entries.find(({id}) => id === "legacy");
    const hidden = await store.setRecipeGhosted(admin, legacy.id, true, legacy.version);
    const verified = {...writer, role:"reader"};
    const unverified = {...verified, authoritative:false};
    assert.deepEqual((await store.overlay(verified)).editableIds, [legacy.id]);
    assert.deepEqual((await store.overlay(unverified)).editableIds, []);
    const owner = await store.directGhostRecipe(legacy.id, verified);
    assert.equal(owner.isOwner, true);
    assert.equal(owner.canModify, true);
    assert.deepEqual(await store.myGhostRecipes(verified), {recipes:[owner]});
    const unverifiedView = await store.directGhostRecipe(legacy.id, unverified);
    assert.equal(unverifiedView.isOwner, false);
    assert.equal(unverifiedView.canModify, false);
    assert.deepEqual(await store.myGhostRecipes(unverified), {recipes:[]});
    await store.setRecipeGhosted(admin, legacy.id, false, hidden.contentVersion);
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
    const visitorTotals = await store.visitorStats(admin);
    assert.deepEqual(visitorTotals, {visitorCount:1, googleAccountCount:0, recipeAuthorCount:2});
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

test("calendar IDs are private to each account and a stale link cannot replace another device's calendar", async () => {
  const db = new PGlite();
  try {
    await db.exec(await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8"));
    const store = createNeonStore(db);
    const actor = {sub:"reader",email:"reader@example.com",role:"reader"};
    const link = (calendarId,previousId=null) => store.savePlanCalendar(actor,{calendarId,previousId});
    const first = "first@group.calendar.google.com", second = "second@group.calendar.google.com";
    await assert.rejects(link("primary"),{reason:"invalidCalendar"});
    assert.equal(await link(first),first);
    assert.equal(await link(second),first);
    assert.equal(await store.getPlanCalendar({...actor,sub:"other"}),null);
    assert.equal(await link(second,first),second);
    assert.equal(await store.getPlanCalendar(actor),second);
  } finally { await db.close(); }
});

test("plans belong to one account and collection and reject stale edits", async () => {
  const db = new PGlite();
  try {
    await db.exec(await readFile(new URL("../neon/schema.sql", import.meta.url), "utf8"));
    const store = createNeonStore(db);
    const actor = {sub:"reader",email:"reader@example.com",role:"reader"};
    const other = {sub:"other",email:"other@example.com",role:"admin"};
    const plan = {id:"2ff1298d-d4b4-4a82-bf45-5764fc33088b",version:0,name:"Week 2",
      start:"2027-01-11",days:["soup",null,"rice"],dayServings:{2:6}};
    const save = input => store.savePlan(actor,"family",input);
    for(const invalid of [{dayServings:{3:2}},{dayServings:{1:1.5}},{days:[]},{days:[5]},{days:Array(91).fill(null)},{start:"2027-02-29"},
      {name:" "}]) {
      await assert.rejects(save({...plan,...invalid}),{reason:"invalidPlan"});
    }
    const first = (await save(plan)).plan;
    assert.deepEqual(first,{...plan,version:1});
    assert.deepEqual((await save(plan)).plan,first);
    assert.deepEqual(await store.getPlans(other,"family"),{plans:[]});
    assert.deepEqual(await store.getPlans(actor,"st-lucia"),{plans:[]});
    await assert.rejects(store.savePlan(other,"family",first),{reason:"planConflict"});
    const second = (await save({...plan,id:"d421df77-c28b-4481-a453-11a1b6419ccb",name:"Week 3"})).plan;
    const edited = (await save({...first,days:["soup","beans","rice"]})).plan;
    await assert.rejects(save(first),{reason:"planConflict"});
    assert.equal(edited.version,2);
    assert.deepEqual(await store.getPlans(actor,"family"),{plans:[edited,second]});
    const checklist = {unitSystem:"metric",defaultUnitSystem:"original",showRecipes:true,items:[],sortBy:"name",showDays:false};
    for(const slot of [first.id,second.id]) {
      await store.savePlanningState(actor,"family",slot,{version:0,state:checklist});
    }
    await assert.rejects(store.deletePlan(actor,"family",plan),{reason:"invalidPlan"});
    for(const args of [[actor,"family",first],[actor,"st-lucia",edited],[other,"family",edited]]) {
      await assert.rejects(store.deletePlan(...args),{reason:"planConflict"});
    }
    assert.equal((await store.getPlanningState(actor,"family",first.id)).version,1);
    assert.deepEqual(await store.deletePlan(actor,"family",edited),{deleted:true});
    assert.deepEqual(await store.getPlans(actor,"family"),{plans:[second]});
    assert.equal((await store.getPlanningState(actor,"family",first.id)).state,null);
    assert.deepEqual((await store.getPlanningState(actor,"family",second.id)).state,checklist);
    await assert.rejects(save(edited),{reason:"planConflict"});
    assert.deepEqual(await store.getPreferences(actor),{preferences:null});
  } finally { await db.close(); }
});

test("planner drafts and shopping lists are private, independently versioned and safe to retry",async()=>{
  const db = new PGlite();
  try {
    await db.exec(await readFile(new URL("../neon/schema.sql",import.meta.url),"utf8"));
    const store = createNeonStore(db);
    const actor = {sub:"reader",email:"reader@example.com",role:"reader"};
    const read = slot => store.getPlanningState(actor,"family",slot);
    const save = (slot,state,version=0) => store.savePlanningState(actor,"family",slot,{state,version});
    const id = "2ff1298d-d4b4-4a82-bf45-5764fc33088b";
    const draft = {id,version:0,name:"",start:"2027-01-11",days:["soup",null,"soup"],dayServings:{0:1}};
    const filters = {meat:[],category:["Main"],source:"all",ingredients:"!sugar",maxCookMinutes:45};
    const progress = {planId:id,shopping:true,draft};
    const settings = {unitSystem:"imperial",defaultUnitSystem:"original",showRecipes:true,
      items:[{id:'["tomato","mass",""]',quantity:"100 g"},{id:"onion",quantity:"2",removed:true},
        {id:"yogurt",quantity:"150 g",note:"small pot",checked:false}]};
    const planList = {...settings,sortBy:"date",showDays:true,extras:"Milk — 1 L\nBread",notes:"Bring bags"};
    const main = {...settings,selections:[{id:"soup",title:"Soup",servings:4,baseServings:2,
      ingredients:[{name:"Tomato",quantity:"50 g"}]}]};
    for(const [slot,state] of [["planner",progress],["filters",filters],["shopping",main],[id,planList]]) {
      assert.deepEqual(await save(slot,state),{version:1});
      assert.deepEqual(await save(slot,state),{version:1});
      assert.deepEqual(await read(slot),{version:1,state});
      for(const [user,collection] of [[actor,"st-lucia"],[{...actor,sub:"other"},"family"]]) {
        assert.deepEqual(await store.getPlanningState(user,collection,slot),{version:0,state:null});
      }
    }
    const cleared = {...main,selections:[],items:[]};
    assert.deepEqual(await save("shopping",cleared,1),{version:2});
    await assert.rejects(save("shopping",main,1),{reason:"planningConflict"});
    assert.deepEqual(await read("shopping"),{version:2,state:cleared});
    assert.deepEqual(await read(id),{version:1,state:planList});
    assert.deepEqual(await store.getPlans(actor,"family"),{plans:[]});
    await assert.rejects(store.getPlanningState(null,"family",id),{status:401});
    await assert.rejects(store.getPlanningState(actor,"other",id),{reason:"invalidCollection"});
    await assert.rejects(read("arbitrary"),{reason:"invalidPlanningSlot"});
    await assert.rejects(save(id,planList,-1),{reason:"invalidPlanningVersion"});
    for(const invalid of [{meat:["unknown"]},{source:"all users"},{category:["unknown"]},
      {maxCookMinutes:0},{maxCookMinutes:1.5},{maxCookMinutes:"30"},{maxCookMinutes:null}]) {
      await assert.rejects(save("filters",{...filters,...invalid},1),{reason:"invalidPlanningState"});
    }
    await assert.rejects(save("planner",{...progress,draft:{...draft,days:[]}}),{reason:"invalidPlan"});
    for(const [slot,state] of [["planner",{...progress,draft:{...draft,id:"wrong"}}],
      [id,{...planList,items:[{id:"onion",quantity:"2",removed:"yes"}]}],
      [id,{...planList,items:[{id:"yogurt",quantity:"150 g",note:42,checked:false}]}],
      [id,{...planList,extras:[]}],[id,{...planList,notes:null}],
      [id,{...planList,sortBy:"unknown"}],[id,{...planList,showDays:1}],[id,{...planList,items:[null]}],
      ["shopping",{...main,selections:[{...main.selections[0],servings:0}]}],["shopping",{...main,unitSystem:"bad"}]]) {
      await assert.rejects(save(slot,state),{reason:"invalidPlanningState"});
    }
  } finally { await db.close(); }
});

test("an unsaved plan keeps its validated checklist inside the private draft until replaced",async()=>{
  const db = new PGlite();
  try {
    await db.exec(await readFile(new URL("../neon/schema.sql",import.meta.url),"utf8"));
    const store = createNeonStore(db);
    const actor = {sub:"reader",email:"reader@example.com",role:"reader"};
    const read = slot => store.getPlanningState(actor,"family",slot);
    const save = (state,version=0) => store.savePlanningState(actor,"family","planner",{state,version});
    const planId = "2ff1298d-d4b4-4a82-bf45-5764fc33088b";
    const draft = {id:planId,version:0,name:"",days:["soup"],start:"2027-01-11"};
    const checklist = {unitSystem:"imperial",defaultUnitSystem:"original",showRecipes:true,showDays:true,
      items:[{id:"onion",quantity:"2",note:"red",checked:false}],sortBy:"date",notes:"Bring bags"};
    const state = {planId,draft,shopping:true,checklist};
    await assert.rejects(save({...state,checklist:{...checklist,showDays:1}}),{reason:"invalidPlanningState"});
    await assert.rejects(save({...state,draft:{...draft,version:1}}),{reason:"invalidPlanningState"});
    await assert.rejects(save({...state,draft:null}),{reason:"invalidPlanningState"});
    await save(state);
    assert.deepEqual(await read("planner"),{version:1,state});
    assert.deepEqual(await read(planId),{version:0,state:null});
    const next = "d421df77-c28b-4481-a453-11a1b6419ccb";
    const fresh = {planId:next,draft:{...draft,id:next,days:[null]},shopping:false,checklist:null};
    await save(fresh,1);
    assert.deepEqual(await read("planner"),{version:2,state:fresh});
    assert.deepEqual(await read(planId),{version:0,state:null});
  } finally { await db.close(); }
});
