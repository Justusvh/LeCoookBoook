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
    removeEventListener:type => listeners.delete(type),
    fire:(type, event) => listeners.get(type)(event),
    append(...elements) { this.children.push(...elements); },
    replaceChildren(...elements) { this.children = elements; },
    setAttribute(name, value) { this.attributes[name] = value; },
    focus() { this.focused = true; }
  };
}

function pickerWithEncoder(encode, mediaDevices) {
  const files = new Map();
  const attempts = [];
  const fileInput = node(), status = node(), previews = node();
  const trigger = {...node(), hidden:true};
  const capture = node(), cancel = node();
  const video = {...node(), videoWidth:1920, videoHeight:1080, async play() {}};
  const dialog = node({
    video,
    "[data-camera-opening]":node(),
    "[data-capture-photo]":capture,
    "[data-close-photo-camera]":cancel
  });
  Object.assign(dialog, {
    open:false,
    showModal() { this.open = true; },
    close() { this.open = false; }
  });
  const picker = node({
    'input[type="file"]':fileInput,
    "[data-paste-photo]":node(),
    "[data-photo-url]":node(),
    "[data-add-photo-url]":node(),
    "[data-photo-previews]":previews,
    "[data-photo-status]":status,
    "[data-open-photo-camera]":trigger,
    "[data-photo-camera]":mediaDevices ? dialog : undefined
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

  const createCanvas = () => ({
    getContext:() => ({drawImage() {}, fillRect() {}}),
    toBlob(callback, type, quality) {
      const attempt = {width:this.width, height:this.height, type, quality};
      attempts.push(attempt);
      queueMicrotask(() => callback(encode(attempt)));
    }
  });
  const api = runInNewContext(source + "\nRecipePhotos;", {
    Image, FileReader, setTimeout, clearTimeout,
    URL:{
      createObjectURL(file) { files.set("blob:source", file); return "blob:source"; },
      revokeObjectURL:url => files.delete(url)
    },
    navigator:{mediaDevices},
    window:node(),
    MutationObserver:class { observe() {} disconnect() {} },
    document:{body:node(), createElement:tag => tag === "canvas" ? createCanvas() : node()}
  });
  let finished;
  const photos = api.bind(form, null, () => { if (!picker.inert) finished?.(); });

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

  async function takePhoto() {
    capture.fire("click");
    assert.equal(photos.isBusy(), true);
    await new Promise(resolve => { finished = resolve; });
  }

  return {attach, attempts, status, previews, photos, fileInput, trigger, capture, cancel, video, takePhoto};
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

test("the camera button stays hidden when the browser reports only a microphone", async () => {
  let requests = 0;
  const {trigger} = pickerWithEncoder(undefined, {
    enumerateDevices:async () => [{kind:"audioinput"}],
    getUserMedia:async () => { requests++; }
  });
  await Promise.resolve();
  assert.equal(trigger.hidden, true);
  assert.equal(requests, 0);
});

test("the camera opens on click and saves a processed photo to the preview list", async () => {
  const requests = [];
  let stopped = 0;
  const stream = {getTracks:() => [{stop:() => { stopped++; }}]};
  const {trigger, capture, video, takePhoto, photos, attempts, previews} = pickerWithEncoder(
    ({type}) => encodedPhoto(type, 12), {
      enumerateDevices:async () => [{kind:"videoinput", label:"", deviceId:""}],
      getUserMedia:async options => { requests.push(options); return stream; }
    });
  await Promise.resolve();
  assert.equal(trigger.hidden, false);
  assert.equal(requests.length, 0);

  await trigger.fire("click");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].video.facingMode.ideal, "environment");
  assert.equal(video.srcObject, stream);
  assert.equal(capture.disabled, false);
  assert.equal(photos.isBusy(), true);

  const processing = takePhoto();
  assert.equal(stopped, 1);
  assert.equal(video.srcObject, null);
  await processing;
  const [photo] = photos.snapshot();
  assert.match(photo, /^data:image\/webp;base64,/);
  assert.equal(previews.children[0].children[0].src, photo);
  assert.equal(attempts[0].width, 768);
  assert.equal(attempts[0].height, 432);
  assert.equal(photos.isBusy(), false);
});

test("canceling while the camera request is pending stops tracks when it resolves", async () => {
  const permission = Promise.withResolvers();
  let stopped = 0;
  const {trigger, cancel, video, photos} = pickerWithEncoder(undefined, {
    enumerateDevices:async () => [{kind:"videoinput"}],
    getUserMedia:() => permission.promise
  });
  const opening = trigger.fire("click");
  assert.equal(photos.isBusy(), true);
  cancel.fire("click");
  assert.equal(photos.isBusy(), false);

  permission.resolve({getTracks:() => [{stop:() => { stopped++; }}]});
  await opening;
  assert.equal(stopped, 1);
  assert.equal(video.srcObject, null);
  assert.equal(photos.snapshot().length, 0);
});
