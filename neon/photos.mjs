import {createHash} from "node:crypto";
import {PutObjectCommand, S3Client} from "@aws-sdk/client-s3";

const bucket = "recipe-photos";
const maxInputBytes = 8 * 1024 * 1024;
const maxInputPixels = 24 * 1024 * 1024;
const imageData = /^data:image\/(?:jpeg|png|gif|webp|avif);base64,([A-Za-z0-9+/]+={0,2})$/i;
const imageFormats = new Set(["jpeg", "png", "gif", "webp", "heif"]);
const photoSizes = [
  {name:"detail", width:768, height:576, fit:"contain", maxBytes:160 * 1024},
  {name:"cover", width:384, height:288, fit:"cover", maxBytes:48 * 1024}
];

function invalidPhoto(message, status = 400) {
  return Object.assign(new Error(message), {status, reason:status === 413 ? "photoTooLarge" : "invalidPhoto"});
}

function photoURL(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch { return null; }
}

async function encodeVariant(image, size) {
  const resized = image.clone().resize(size.width, size.height, {fit:size.fit, background:"#f5f2eb"});
  for (const quality of [78, 65, 50, 35, 20]) {
    const data = await resized.clone().webp({quality}).toBuffer();
    if (data.length <= size.maxBytes) return data;
  }
  throw invalidPhoto("The photo could not be compressed to the cookbook's size limit.", 413);
}

export async function normalizePhoto(bytes) {
  if (!bytes?.length) throw invalidPhoto("Choose a photo with image data.");
  if (bytes.length > maxInputBytes) throw invalidPhoto("A recipe photo is larger than 8 MB.", 413);
  const {default:sharp} = await import("sharp");
  try {
    const image = sharp(bytes, {limitInputPixels:maxInputPixels, animated:false}).autoOrient().flatten({background:"#f5f2eb"});
    const {format} = await image.metadata();
    if (!imageFormats.has(format)) throw invalidPhoto("Use a JPEG, PNG, GIF, WebP or AVIF photo.");
    const [detail, cover] = await Promise.all(photoSizes.map(size => encodeVariant(image, size)));
    return {detail, cover};
  } catch (error) {
    if (error?.reason) throw error;
    throw invalidPhoto("This image could not be read. Try a smaller JPEG, PNG or WebP photo.");
  }
}

export function createPhotoStore({endpoint, region, client}) {
  const origin = new URL(endpoint);
  if (origin.protocol !== "https:" || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
    throw new TypeError("Configure the Neon Object Storage HTTPS endpoint.");
  }
  client ??= new S3Client({endpoint, region, forcePathStyle:true, requestChecksumCalculation:"WHEN_REQUIRED"});
  const publicBase = new URL(`${bucket}/`, origin);

  function coverFor(value) {
    const url = photoURL(value);
    if (!url || url.origin !== publicBase.origin || url.search || url.hash) return null;
    const match = /^\/recipe-photos\/v1\/([a-f0-9]{64})\/detail\.webp$/.exec(url.pathname);
    return match && new URL(`v1/${match[1]}/cover.webp`, publicBase).href;
  }

  async function publishPhoto(bytes) {
    const {detail, cover} = await normalizePhoto(bytes);
    const id = createHash("sha256").update(detail).update(cover).digest("hex");
    const directory = `v1/${id}/`;
    await Promise.all(Object.entries({detail, cover}).map(([name, body]) => client.send(new PutObjectCommand({
      Bucket:bucket,
      Key:`${directory}${name}.webp`,
      Body:body,
      ContentType:"image/webp",
      CacheControl:"public, max-age=31536000, immutable"
    }))));
    return new URL(`${directory}detail.webp`, publicBase).href;
  }

  async function savePhotos(recipe) {
    if (recipe.image_paths !== undefined && !Array.isArray(recipe.image_paths)) {
      throw invalidPhoto("Recipe photos must be a list.");
    }
    const paths = recipe.image_paths ?? [];
    const uploaded = new Map();
    const images = [];
    for (const path of paths) {
      if (photoURL(path)) {
        images.push(path);
        continue;
      }
      const match = typeof path === "string" && imageData.exec(path);
      if (!match || match[1].length % 4) throw invalidPhoto("Upload a photo or provide an HTTP or HTTPS image URL.");
      if (match[1].length > Math.ceil(maxInputBytes / 3) * 4) throw invalidPhoto("A recipe photo is larger than 8 MB.", 413);
      if (!uploaded.has(path)) uploaded.set(path, await publishPhoto(Buffer.from(match[1], "base64")));
      images.push(uploaded.get(path));
    }
    const {coverThumbnail:submittedCover, ...fields} = recipe;
    const coverThumbnail = coverFor(images[0]);
    return {...fields, image_paths:images, ...(coverThumbnail && {coverThumbnail})};
  }

  return {publishPhoto, coverFor, savePhotos};
}

export function createNeonPhotos(env = process.env) {
  if (!env.AWS_ENDPOINT_URL_S3 || !env.AWS_REGION) return null;
  return createPhotoStore({endpoint:env.AWS_ENDPOINT_URL_S3, region:env.AWS_REGION});
}
