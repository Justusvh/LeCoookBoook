const {createHash} = require("node:crypto");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");
const assert = require("node:assert/strict");

const source = readFileSync(join(__dirname, "..", "neon", "export-private.gs"), "utf8");
const sha = value => createHash("sha256").update(value).digest("base64url");
const owner = "owner@example.com";
const visitorId = "01234567-abcd-4123-a567-76543210abcd";
const privateArchive = "owner-archive-file";
const uploadUrl = "https://branch.storage.neon.tech/cookbook-cutover-private/archive.json?" +
  "X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=" + "a".repeat(64);

function iterator(items) {
  let index = 0;
  return {hasNext:() => index < items.length, next:() => items[index++]};
}

function fixture({operator = owner, changed = false, uploads = "", uploadStatus = 200} = {}) {
  const found = [];
  const logs = [];
  const sent = [];
  let reads = 0;
  const storedProperties = {
    COOKBOOK_AUTH_KEY:"excluded-auth-key",
    COOKBOOK_GOOGLE_CLIENT_SECRET:"excluded-client-secret",
    "cookbook-session:v1:excluded-key":JSON.stringify({identity:{sub:"excluded-session-sub"}}),
    ["cookbook-member:v1:" + sha("member:writer-sub")]:JSON.stringify({
      sub:"writer-sub", email:"writer@example.com", authoritative:false, joinedAt:1
    }),
    ...(uploads && {COOKBOOK_CUTOVER_UPLOAD_URL:uploads})
  };
  function blob(contents, type = "application/json", name = "") {
    const bytes = Buffer.from(contents);
    return {getDataAsString:() => bytes.toString("utf8"), getBytes:() => bytes, getContentType:() => type, name};
  }
  function item(id, name, email = owner) {
    return {getId:() => id, getName:() => name, isTrashed:() => false, getOwner:() => ({getEmail:() => email}),
      getSharingAccess:() => "PRIVATE", getViewers:() => [], getEditors:() => [], setTrashed() {}};
  }
  function file(id, name, value) {
    const document = Buffer.isBuffer(value) ? blob(value, "image/webp", name) : blob(JSON.stringify(value), undefined, name);
    return {...item(id, name), getMimeType:document.getContentType, getBlob:() => document,
      getSize:() => document.getBytes().length};
  }
  function folder(id, name, files = [], folders = []) {
    return {...item(id, name), getFiles:() => iterator(files), getFolders:() => iterator(folders),
      getFilesByName:name => iterator(files.filter(file => file.getName() === name)),
      getFoldersByName:name => iterator(folders.filter(folder => folder.getName() === name)),
      createFile(document) {
        found.push(JSON.parse(document.getDataAsString()));
        return item(privateArchive, document.name);
      }};
  }
  const soup = {id:"soup", title:"Soup", canModify:false, rating:4, ratingCount:1, image_paths:["published.webp"]};
  const salad = {id:"salad", title:"Salad", canModify:false, image_paths:[]};
  const legacy = {id:"legacy", title:"Legacy", canModify:false, image_paths:[]};
  const linked = {id:"linked", title:"Linked", canModify:false, image_paths:[]};
  const root = folder("public-root", "cookbook", [
    file("soup-json", "soup.json", {...soup, author:"owner@example.com", creatorSub:"owner-sub", ratings:{"writer-sub":4}}),
    file("pub-photo", "published.webp", Buffer.from("published photo")),
    file("salad-json", "salad.json", {...salad, author:"other@example.com"}),
    file("legacy-json", "legacy.json", {...legacy, author:"writer@example.com"}),
    file("linked-json", "linked.json", {...linked, author:"writer@example.com"})
  ]);
  const privateDraft = folder("soup-draft", "recipe-" + sha("soup"), [
    file("draft-json", "contribution.json", {id:"soup", owner:"writer-sub", publishedFileId:"soup-json", pending:{
      base:sha("source version"), recipe:{id:"soup", title:"New Soup", author:"writer@example.com",
        image_paths:["private.webp","published.webp","https://images.example/web.webp","absent.webp"],
        saveReceipts:[{id:"excluded-receipt", actor:"writer-sub"}]}
    }}),
    file("draft-photo", "private.webp", Buffer.from("private photo"))
  ]);
  const drafts = folder("drafts-root", "drafts", [
    file("prefs", "account-preferences-" + sha("unknown-reader-sub") + ".json", {theme:"dark", favouriteRecipes:{soup:true}})
  ], [
    privateDraft,
    folder("linked-draft", "recipe-" + sha("linked"), [file("linked-record", "contribution.json",
      {id:"linked", owner:"writer-sub", publishedFileId:"linked-json"})]),
    folder("salad-draft", "recipe-" + sha("salad"), [file("salad-record", "contribution.json",
      {id:"salad", owner:"unused-sub", publishedFileId:"other-file"})]),
    folder("visitors", "visitor-analytics", [file("shard-0", "visitors-0.json", [visitorId])])
  ]);
  const config = {driveFolderId:root.getId(), draftsFolderId:drafts.getId(), publicRevision:"a:source",
    adminEmails:[owner], adminSubjects:["owner-sub"]};
  const context = {
    cookbookMemberPrefix:"cookbook-member:v1:",
    cookbookMembershipRecord_:value => JSON.parse(value),
    cookbookMemberId_:sub => sha("member:" + sub),
    cookbookMembershipEmail_:email => typeof email === "string" && email.includes("@") ? email.trim().toLowerCase() : "",
    cookbookCatalogSlot_:revision => revision[0],
    cookbookConfig_:() => config,
    AppsScriptDrive:{readPublicSnapshot:() => ({revision:config.publicRevision,
      snapshotVersion:sha(reads++ > 0 && changed ? "changed" : "stable"),
      catalog:{recipes:[soup,salad,legacy,linked], settings:{categories:["Dinner"]}, assets:[]}})},
    PropertiesService:{getScriptProperties:() => ({getProperties:() => ({...storedProperties})})},
    DriveApp:{Access:{PRIVATE:"PRIVATE"}, getRootFolder:() => item("my-drive", "My Drive", operator),
      getFolderById:id => id === root.getId() ? root : drafts},
    Utilities:{newBlob:blob, DigestAlgorithm:{SHA_256:"sha256"}, Charset:{UTF_8:"utf8"},
      computeDigest:(algorithm, value, encoding) => createHash(algorithm).update(value, encoding).digest(),
      base64EncodeWebSafe:value => Buffer.from(value).toString("base64url"),
      base64Encode:value => Buffer.from(value).toString("base64")},
    UrlFetchApp:{fetch(url, options) { sent.push({url, options}); return {getResponseCode:() => uploadStatus}; }},
    console:{info(...line) { logs.push(line); }}
  };
  return {found, logs, sent, run:() => runInNewContext(source + "\nexportCookbookForNeon();", context)};
}

test("owner export keeps verified ownership, votes, unknown-reader preferences, visitor IDs and unpublished assets private", () => {
  const {found, logs, sent, run} = fixture({uploads:uploadUrl});
  run();
  assert.equal(found.length, 1);
  const [archive] = found;
  assert.equal(archive.snapshotVersion, sha("stable"));
  const [soup, salad, legacy, linked] = archive.recipes;
  assert.deepEqual(soup.ratings, {"writer-sub":4});
  assert.equal(soup.creatorSub, "owner-sub");
  assert.equal(salad.creatorSub, null);
  assert.equal(Object.hasOwn(legacy, "creatorSub"), false);
  assert.equal(linked.creatorSub, "writer-sub");
  assert.deepEqual(archive.legacyPreferences, [{subjectDigest:sha("unknown-reader-sub"),
    preferences:{theme:"dark", favouriteRecipes:{soup:true}}}]);
  assert.deepEqual(archive.visitors, [visitorId]);
  const [draft] = archive.pendingDrafts;
  assert.deepEqual(draft.assets.map(({source}) => source), ["private", "published", "external"]);
  assert.equal(draft.assets[0].base64, Buffer.from("private photo").toString("base64"));
  assert.deepEqual(draft.missingAssets, ["absent.webp"]);
  assert.equal(archive.counts.pendingDrafts, 1);
  assert.equal(archive.counts.draftPhotos, 2);
  assert.equal(logs[0][1].fileId, privateArchive);
  assert.doesNotMatch(JSON.stringify(archive), /excluded-|X-Amz/);
  assert.doesNotMatch(JSON.stringify(logs), /excluded-|X-Amz|@example\.com/);
  assert.equal(sent[0].options.followRedirects, false);
  assert.equal(sent[0].options.method, "put");
  assert.deepEqual(JSON.parse(Buffer.from(sent[0].options.payload).toString("utf8")), archive);
});

test("non-owners and changed source revisions cannot create an archive", () => {
  for (const [options, expected] of [[{operator:"other@example.com"}, /owner account/], [{changed:true}, /snapshot changed/]]) {
    const {found, sent, run} = fixture(options);
    assert.throws(run, expected);
    assert.deepEqual(found, []);
    assert.deepEqual(sent, []);
  }
});

test("an invalid target never receives data, and an upload failure retains the Drive export", () => {
  const invalid = fixture({uploads:uploadUrl.replace("neon.tech", "neon.tech.other.example")});
  assert.throws(invalid.run, /signed JSON upload/);
  assert.deepEqual(invalid.sent, []);
  assert.deepEqual(invalid.found, []);
  const failed = fixture({uploads:uploadUrl, uploadStatus:307});
  assert.throws(failed.run, /^Error: The private Drive archive was saved\. Its optional Neon upload failed\.$/);
  assert.equal(failed.found.length, 1);
  assert.equal(failed.sent[0].options.followRedirects, false);
});
