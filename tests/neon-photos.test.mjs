import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import {createPhotoStore, normalizePhoto} from "../neon/photos.mjs";

const portrait = await sharp({create:{width:450, height:680, channels:3, background:"#61946c"}}).png().toBuffer();
const data = `data:image/png;base64,${portrait.toString("base64")}`;

test("normalizes portraits to bounded WebP details and covers", async () => {
  const {detail, cover} = await normalizePhoto(portrait);
  const full = await sharp(detail).metadata();
  const thumb = await sharp(cover).metadata();
  assert.deepEqual([full.format, full.width, full.height], ["webp", 768, 576]);
  assert.deepEqual([thumb.format, thumb.width, thumb.height], ["webp", 384, 288]);
  assert.ok(detail.length <= 160 * 1024);
  assert.ok(cover.length <= 48 * 1024);
  await assert.rejects(() => normalizePhoto(Buffer.from("not an image")), {status:400, reason:"invalidPhoto"});
});

test("uploads each new photo once per save and derives immutable covers without reuploading", async () => {
  const writes = [];
  const store = createPhotoStore({endpoint:"https://preview.example.com", region:"eu-central-1",
    client:{send:async command => { writes.push(command.input); }}});
  const saved = await store.savePhotos({id:"first", image_paths:[data, data], coverThumbnail:"https://unrelated.example.com/image"});
  assert.equal(writes.length, 2);
  assert.equal(saved.image_paths[0], saved.image_paths[1]);
  assert.equal(saved.coverThumbnail, saved.image_paths[0].replace("/detail.webp", "/cover.webp"));
  assert.ok(writes.every(write => write.ContentType === "image/webp" && write.CacheControl.includes("immutable")));
  assert.deepEqual(await store.savePhotos({...saved, title:"A new title"}), {...saved, title:"A new title"});
  assert.equal(writes.length, 2);

  const link = "https://example.com/photo.jpg";
  const reordered = await store.savePhotos({...saved, image_paths:[link, saved.image_paths[0]]});
  assert.deepEqual(reordered, {id:"first", image_paths:[link, saved.image_paths[0]]});
});
