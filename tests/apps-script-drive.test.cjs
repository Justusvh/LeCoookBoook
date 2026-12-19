const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const source = readFileSync(join(__dirname, "..", "apps-script-proof", "ProofDrive.gs"), "utf8");
const proof = "lecoookboook-apps-script-v1";
const first = "00000000-0000-0000-0000-000000000001";
const second = "00000000-0000-0000-0000-000000000002";
const writerA = { sub:"1001", role:"writer" };
const writerB = { sub:"1002", role:"writer" };
const admin = { sub:"1003", role:"admin" };
const reader = { sub:"1004", role:"reader" };
const data = { title:"Toast", note:"Great with butter" };

function setup(overrides = {}) {
  const state = {
    parents:["proof-folder"], filename:"lecoookboook-apps-script-proof.json", mimeType:"application/json",
    folderTrashed:false, fileTrashed:false, operations:[], lockAvailable:true, locked:false,
    props:{PROOF_FILE_ID:"proof-file", PROOF_FOLDER_ID:"proof-folder"},
    content:JSON.stringify({ proof, recipes:[] }), ...overrides
  };
  const dir = id => ({ getId:() => id, isTrashed:() => state.folderTrashed });
  const generated = [first, second];
  const services = {
    DriveApp:{
      getFolderById(id) { state.operations.push(["folder", id]); return dir(id); },
      getFileById(id) {
        state.operations.push(["file", id]);
        if (state.unavailable) throw new Error("Confidential Google metadata");
        return {
          getId:() => id,
          isTrashed:() => state.fileTrashed,
          getName:() => state.filename,
          getMimeType:() => state.mimeType,
          getSize:() => Buffer.byteLength(state.content),
          getParents() {
            let index = 0;
            return { hasNext:() => index < state.parents.length, next:() => dir(state.parents[index++]) };
          },
          getBlob:() => ({getDataAsString() {
            state.operations.push(["read", id]);
            if (state.moveOnRead) state.parents = ["foreign-folder"];
            return state.content;
          }}),
          setContent(text) {
            assert.equal(state.locked, true);
            state.operations.push(["write", id]);
            state.content = text;
          }
        };
      }
    },
    PropertiesService:{getScriptProperties:() => ({getProperty:name => state.props[name]})},
    LockService:{getScriptLock:() => ({
      tryLock:() => state.locked = state.lockAvailable,
      releaseLock:() => { state.locked = false; }
    })},
    Utilities:{getUuid:() => generated.shift(), newBlob:text => ({getBytes:() => Buffer.from(text)})}
  };
  const drive = runInNewContext(`${source}\nProofDrive`, services);
  return { state, drive, writes:() => state.operations.filter(([action]) => action === "write").length,
    saved:() => JSON.parse(state.content).recipes };
}

test("writer can create and edit only their own proof recipe and verified creator is immutable", () => {
  const { drive, saved, writes } = setup();
  const created = drive.create(writerA, { ...data, id:second, creator:writerB.sub, fileId:"outside-drive" });
  assert.equal(created.id, first);
  assert.equal(created.canEdit, true);
  assert.equal(Object.hasOwn(created, "creator"), false);
  assert.equal(saved()[0].creator, writerA.sub);
  assert.equal(drive.list(writerB).recipes[0].canEdit, false);
  assert.throws(() => drive.update(writerB, { id:first, ...data, creator:writerB.sub, role:"admin" }), { code:"recipeOwnerRequired" });
  assert.equal(writes(), 1);
  drive.update(writerA, { id:first, title:"Jam toast", note:"", creator:writerB.sub });
  assert.equal(saved()[0].title, "Jam toast");
  assert.equal(saved()[0].creator, writerA.sub);
});

test("Reader can view, Reader cannot write, and Admin can edit without taking ownership", () => {
  const { drive, saved, writes } = setup();
  assert.throws(() => drive.list(null), { code:"sessionRequired" });
  const created = drive.create(writerA, data);
  assert.equal(drive.list(reader).recipes[0].title, "Toast");
  assert.equal(drive.list(reader).recipes[0].canEdit, false);
  assert.throws(() => drive.create(reader, data), { code:"readOnly" });
  assert.throws(() => drive.update(reader, { id:created.id, ...data }), { code:"readOnly" });
  drive.update(admin, { id:created.id, ...data, note:"Admin edit" });
  assert.equal(saved()[0].creator, writerA.sub);
  assert.equal(saved()[0].note, "Admin edit");
  assert.equal(writes(), 2);
});

test("Drive checks reject moved, linked, non-fixture and trashed files before writing", () => {
  for (const invalid of [
    { parents:["outside-folder"] }, { parents:["proof-folder", "outside-folder"] }, { parents:[] },
    { filename:"production-recipes.json" }, { mimeType:"application/vnd.google-apps.shortcut" },
    { folderTrashed:true }, { fileTrashed:true }, { content:JSON.stringify({ recipes:[] }) }
  ]) {
    const { state, drive, writes } = setup(invalid);
    assert.throws(() => drive.create(writerA, data), { code:"invalidFixture" });
    assert.equal(writes(), 0);
    assert.equal(state.locked, false);
  }
  const { state, drive, writes } = setup({ moveOnRead:true });
  assert.throws(() => drive.create(writerA, data), { code:"invalidFixture" });
  assert.deepEqual(state.operations.filter(([name]) => name === "file"), [["file", "proof-file"], ["file", "proof-file"]]);
  assert.equal(writes(), 0);
});

test("a busy proof can retry without losing previously saved recipes", () => {
  const { state, drive, saved, writes } = setup({ mimeType:"text/plain" });
  drive.create(writerA, data);
  state.lockAvailable = false;
  assert.throws(() => drive.create(writerB, data), { code:"busy" });
  assert.equal(writes(), 1);
  state.lockAvailable = true;
  drive.create(writerB, data);
  assert.equal(writes(), 2);
  assert.deepEqual(saved().map(item => item.creator), [writerA.sub, writerB.sub]);
  assert.equal(state.locked, false);
});

test("invalid inputs, missing settings and inaccessible Drive get safe errors", () => {
  const { drive, writes } = setup();
  assert.throws(() => drive.create(writerA, { title:" ", note:"" }), { code:"invalidRecipe" });
  assert.throws(() => drive.update(writerA, { id:first, ...data }), { code:"recipeMissing" });
  assert.equal(writes(), 0);
  assert.throws(() => setup({ props:{} }).drive.list(reader), { code:"proofNotConfigured" });
  assert.throws(() => setup({ unavailable:true }).drive.list(reader), error => {
    assert.equal(error.code, "driveUnavailable");
    assert.doesNotMatch(error.message, /Confidential/);
    return true;
  });
});
