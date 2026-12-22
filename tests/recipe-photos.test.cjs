const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source = ["forms.js","recipePhotos.js"].map(file =>
  readFileSync(join(__dirname, "..", "frontend", file), "utf8")).join("\n");
const maxBytes = 128 * 1024;

function node(children = {}) {
  const listeners = new Map();
  return {
    inert:false, isConnected:true, textContent:"", children:[], attributes:{},
    querySelector:selector => children[selector],
    addEventListener:(type, listener) => listeners.set(type, listener),
    fire:(type, event) => listeners.get(type)(event),
    append(...elements) { this.children.push(...elements); },
    replaceChildren(...elements) { this.children = elements; },
    setAttribute(name, value) { this.attributes[name] = value; },
    focus() { this.focused = true; }
  };
}

function pickerWithEncoder(encode) {
  const files = new Map();
  const attempts = [];
  const fileInput = node(), status = node(), previews = node();
  const picker = node({
    'input[type="file"]':fileInput,
    "[data-paste-photo]":node(),
    "[data-photo-url]":node(),
    "[data-add-photo-url]":node(),
    "[data-photo-previews]":previews,
    "[data-photo-status]":status
  });
  const form = node({"[data-recipe-photos]":picker});

  class Image {
    set src(url) {
      const {width, height} = files.get(url);
      this.naturalWidth = width;
      this.naturalHeight = height;
      queueMicrotask(() => this.onload());
    }
  }

  class FileReader {
    async readAsDataURL(blob) {
      const contents = Buffer.from(await blob.arrayBuffer());
      this.result = `data:${blob.type};base64,${contents.toString("base64")}`;
      this.onload();
    }
  }

  const canvas = {
    getContext:() => ({drawImage() {}, fillRect() {}}),
    toBlob(callback, type, quality) {
      const attempt = {width:this.width, height:this.height, type, quality};
      attempts.push(attempt);
      queueMicrotask(() => callback(encode(attempt)));
    }
  };
  const api = runInNewContext(source + "\nRecipePhotos;", {
    Image, FileReader, setTimeout, clearTimeout,
    URL:{
      createObjectURL(file) { files.set("blob:source", file); return "blob:source"; },
      revokeObjectURL:url => files.delete(url)
    },
    document:{createElement:tag => tag === "canvas" ? canvas : node()}
  });
  let finished;
  const photos = api.bind(form, null, () => { if (!picker.inert) finished(); });

  async function attach(file, {paste = false} = {}) {
    const operation = new Promise(resolve => { finished = resolve; });
    if (paste) {
      form.fire("paste", {clipboardData:{files:[file]}, preventDefault() {}});
    } else {
      fileInput.files = [file];
      fileInput.fire("change");
    }
    assert.equal(photos.isBusy(), true);
    await operation;
    assert.equal(photos.isBusy(), false);
    assert.equal(files.size, 0);
    return Array.from(photos.snapshot());
  }

  return {attach, attempts, status, previews, photos, fileInput};
}

function encodedPhoto(type, bytes) {
  return new Blob([new Uint8Array(bytes)], {type});
}

test("large uploaded photos preserve their aspect ratio and retry until they fit the file budget", async () => {
  const {attach, attempts, previews, photos, fileInput} = pickerWithEncoder(({width, type}) =>
    encodedPhoto(type, width === 768 ? maxBytes + 1 : maxBytes));
  const [photo] = await attach({type:"image/jpeg", width:4000, height:3000});

  assert.match(photo, /^data:image\/webp;base64,/);
  assert.equal(Buffer.from(photo.split(",")[1], "base64").length, maxBytes);
  assert.equal(attempts[0].width, 768);
  assert.ok(attempts[1].quality < attempts[0].quality);
  assert.ok(attempts.at(-1).width < 768);
  for (const {width, height} of attempts) assert.equal(height, Math.round(width * 3 / 4));
  const remove = previews.children[0].children.at(-1);
  assert.equal(remove.attributes["aria-label"], "Remove photo 1");
  assert.match(remove.innerHTML, /<svg class="delete-icon"[^>]+aria-hidden="true"/);
  remove.fire("click");
  assert.equal(photos.snapshot().length, 0);
  assert.equal(fileInput.focused, true);
});

test("a small pasted photo keeps its dimensions and falls back to JPEG when the browser returns an oversized PNG", async () => {
  const {attach, attempts} = pickerWithEncoder(({type}) =>
    type === "image/webp" ? encodedPhoto("image/png", maxBytes + 1) : encodedPhoto(type, 4000));
  const [photo] = await attach({type:"image/png", width:128, height:256}, {paste:true});

  assert.match(photo, /^data:image\/jpeg;base64,/);
  assert.deepEqual(attempts.map(({width, height, type}) => ({width, height, type})), [
    {width:128, height:256, type:"image/webp"},
    {width:128, height:256, type:"image/jpeg"}
  ]);
});

test("a photo that cannot fit the file budget is reported and excluded from the save", async () => {
  const {attach, status} = pickerWithEncoder(({type}) => encodedPhoto(type, maxBytes + 1));

  assert.deepEqual(await attach({type:"image/jpeg", width:1440, height:720}), []);
  assert.match(status.textContent, /try a smaller/i);
});
