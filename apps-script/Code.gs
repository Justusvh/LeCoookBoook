const cookbookFrontendURLPattern = /^https:\/\/[a-z\d][a-z\d.-]*\.[a-z]{2,}\/(?:(?!\.{1,2}\/)[A-Za-z0-9._~-]+\/)*$/;
const cookbookDriveIdPattern = /^[A-Za-z0-9_-]+$/;
const cookbookMaxRequestBytes = 24 * 1024 * 1024;
const cookbookPublicRevisionProperty = "COOKBOOK_PUBLIC_REVISION";
const cookbookCatalogCacheSeconds = 15 * 60;
const cookbookCatalogChunkSize = 96 * 1024;
const cookbookCatalogMaxChunks = 16;

function cookbookConfig_() {
  const values = PropertiesService.getScriptProperties().getProperties();
  const get = name => values[`COOKBOOK_${name}`]?.trim() || "";
  const list = name => get(name).split(",").map(value => value.trim()).filter(Boolean);
  const config = {
    frontendURL:get("FRONTEND_URL"),
    googleClientId:get("GOOGLE_CLIENT_ID"),
    googleClientSecret:get("GOOGLE_CLIENT_SECRET"),
    authKey:get("AUTH_KEY"),
    driveFolderId:get("DRIVE_FOLDER_ID"),
    draftsFolderId:get("DRAFTS_FOLDER_ID"),
    publicRevision:values[cookbookPublicRevisionProperty] || "initial",
    adminEmails:list("ADMIN_EMAILS"),
    adminSubjects:list("ADMIN_SUBJECTS")
  };
  if (!cookbookFrontendURLPattern.test(config.frontendURL) ||
      !/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(config.googleClientId) || !config.googleClientSecret ||
      !cookbookAuthOpaqueValue.test(config.authKey) || !cookbookDriveIdPattern.test(config.driveFolderId) ||
      !cookbookDriveIdPattern.test(config.draftsFolderId) ||
      config.driveFolderId === config.draftsFolderId) {
    throw cookbookAuthError_(503, "setupRequired", "Configure the cookbook's Apps Script properties.");
  }
  return config;
}

function cookbookJson_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

function cookbookPage_(message, url) {
  // The text is fixed and the link is the validated cookbook URL.
  const link = url ? `<p><a target="_top" referrerpolicy="no-referrer" href="${url}">Return to the cookbook</a></p>` : "";
  return HtmlService.createHtmlOutput(`<main><h1>Le CoookBoook</h1><p>${message}</p>${link}</main>`)
    .setTitle("Le CoookBoook").addMetaTag("viewport", "width=device-width, initial-scale=1");
}

function doGet() {
  try { return cookbookPage_("Open the cookbook to browse recipes or sign in.", cookbookConfig_().frontendURL); }
  catch { return cookbookPage_("The cookbook is waiting for its Google sign-in settings."); }
}

function cookbookRequest_(event) {
  const body = event?.postData;
  const mediaType = typeof body?.type === "string" && body.type.split(";")[0].trim().toLowerCase();
  if (mediaType !== "text/plain" || typeof body.contents !== "string") {
    throw cookbookAuthError_(400, "invalidRequest", "Send the cookbook request as text/plain JSON.");
  }
  if (body.contents.length > cookbookMaxRequestBytes || Number(body.length) > cookbookMaxRequestBytes) {
    throw cookbookAuthError_(413, "bodyTooLarge", "This request is too large. Try smaller photos.");
  }
  let request;
  try { request = JSON.parse(body.contents); }
  catch { /* Report malformed requests consistently. */ }
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw cookbookAuthError_(400, "invalidRequest", "This cookbook request could not be read.");
  }
  if (request.action === "savePreferences" && (body.contents.length > 65536 || Number(body.length) > 65536)) {
    throw cookbookAuthError_(413, "preferencesTooLarge", "The account preferences are too large to save.");
  }
  return request;
}

function cookbookCatalogKey_(config, revision = config.publicRevision) {
  return `cookbook-public:v5:${config.driveFolderId}:${config.draftsFolderId}:${revision}`;
}

function cookbookPublicCatalogChanged_(config, applyChange, savedRecipe) {
  try {
    const revision = Utilities.getUuid();
    try {
      const cache = CacheService.getScriptCache();
      const previous = cookbookReadCachedCatalog_(cache, cookbookCatalogKey_(config));
      const next = previous && applyChange(previous.catalog);
      if (next) cookbookCacheCatalog_(cache, cookbookCatalogKey_(config, revision), next, previous.scannedAt);
    } catch { /* Readers can load the new revision from Drive if warming the cache fails. */ }

    const lock = LockService.getScriptLock();
    if (!lock.tryLock(25000)) throw new Error("The cookbook revision is busy.");
    try {
      const properties = PropertiesService.getScriptProperties();
      const previousRevision = properties.getProperty(cookbookPublicRevisionProperty) || "initial";
      // Only carry forward a catalog that includes every preceding acknowledged write.
      properties.setProperty(cookbookPublicRevisionProperty, previousRevision === config.publicRevision ? revision : Utilities.getUuid());
    } finally {
      lock.releaseLock();
    }
  } catch {
    try { CacheService.getScriptCache().remove(cookbookCatalogKey_(config)); }
    catch { /* The old cache expires on its normal schedule. */ }
    throw Object.assign(cookbookAuthError_(503, "catalogRefreshFailed",
      "Your change was saved, but the public catalog could not refresh yet."), {savedRecipe});
  }
}

function cookbookWithPublicRecipe_(catalog, recipe, savedAssets = []) {
  const {author, creatorSub, pending, pendingRevision, ratings, myRating, ...visible} = recipe;
  const photos = new Map(catalog.assets.filter(asset => asset.recipeId === recipe.id).map(asset => [asset.name, asset]));
  for (const asset of savedAssets) photos.set(asset.name, asset);
  if (visible.image_paths.some(name => !/^https?:\/\//i.test(name) && !photos.has(name))) return null;
  const image_paths = visible.image_paths.filter(name => /^https:\/\//i.test(name) || photos.has(name));
  const replacement = {...visible, image_paths, canModify:false};
  const recipes = catalog.recipes.some(item => item.id === recipe.id)
    ? catalog.recipes.map(item => item.id === recipe.id ? replacement : item)
    : [...catalog.recipes, replacement];
  const assets = catalog.assets.filter(asset => asset.recipeId !== recipe.id);
  for (const name of new Set(image_paths)) {
    if (photos.has(name)) assets.push(photos.get(name));
  }
  return {...catalog, recipes, assets};
}

function cookbookAfterRecipeSave_(config, recipe, assets) {
  if (!recipe.pending) cookbookPublicCatalogChanged_(config, catalog => cookbookWithPublicRecipe_(catalog, recipe, assets), recipe);
}

function cookbookReadCachedCatalog_(cache, key, knownVersion) {
  try {
    const {count, scannedAt, snapshotVersion} = JSON.parse(cache.get(key) || "{}");
    if (!Number.isInteger(count) || count < 1 || count > cookbookCatalogMaxChunks ||
        !/^[A-Za-z0-9_-]{43}$/.test(snapshotVersion) ||
        !Number.isFinite(scannedAt) || Date.now() >= scannedAt + cookbookCatalogCacheSeconds * 1000) return null;
    const keys = Array.from({length:count}, (_, index) => `${key}:${snapshotVersion}:${index}`);
    const chunks = cache.getAll(keys);
    if (keys.some(chunk => !chunks[chunk])) return null;
    if (knownVersion === snapshotVersion) return {unchanged:true, snapshotVersion};
    const bytes = Utilities.base64Decode(keys.map(chunk => chunks[chunk]).join(""));
    const blob = Utilities.ungzip(Utilities.newBlob(bytes, "application/gzip"));
    return {catalog:JSON.parse(blob.getDataAsString("UTF-8")), scannedAt, snapshotVersion};
  } catch {
    return null;
  }
}

function cookbookCacheCatalog_(cache, key, catalog, scannedAt) {
  const contents = JSON.stringify(catalog);
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, contents, Utilities.Charset.UTF_8);
  const snapshotVersion = Utilities.base64EncodeWebSafe(digest).replace(/=+$/, "");
  try {
    const blob = Utilities.gzip(Utilities.newBlob(contents, "application/json"));
    const packed = Utilities.base64Encode(blob.getBytes());
    const count = Math.ceil(packed.length / cookbookCatalogChunkSize);
    if (count > cookbookCatalogMaxChunks) return snapshotVersion;
    const entries = {[key]:JSON.stringify({count, scannedAt, snapshotVersion})};
    for (let index = 0; index < count; index++) {
      const start = index * cookbookCatalogChunkSize;
      entries[`${key}:${snapshotVersion}:${index}`] = packed.slice(start, start + cookbookCatalogChunkSize);
    }
    const secondsLeft = cookbookCatalogCacheSeconds - Math.ceil((Date.now() - scannedAt) / 1000);
    if (secondsLeft > 0) cache.putAll(entries, secondsLeft);
  } catch { /* Drive can still serve the current catalog if its cache is unavailable. */ }
  return snapshotVersion;
}

function cookbookPublicCatalog_(config, knownVersion) {
  const key = cookbookCatalogKey_(config);
  const cache = CacheService.getScriptCache();
  let snapshot = cookbookReadCachedCatalog_(cache, key, knownVersion);
  if (snapshot?.unchanged) return {...snapshot, catalogRevision:config.publicRevision};
  if (!snapshot) {
    const scannedAt = Date.now();
    const {recipes, settings, assets} = AppsScriptDrive.exportCatalog(config);
    const photoNames = new Set(assets.map(photo => JSON.stringify([photo.recipeId, photo.name])));
    const catalog = {settings, assets, recipes:recipes.map(recipe => ({
      ...recipe,
      image_paths:recipe.image_paths.filter(name => /^https:\/\//i.test(name) || photoNames.has(JSON.stringify([recipe.id, name])))
    }))};
    snapshot = {catalog, snapshotVersion:cookbookCacheCatalog_(cache, key, catalog, scannedAt)};
  }
  const {catalog, snapshotVersion} = snapshot;
  if (knownVersion === undefined) return catalog;
  if (knownVersion === snapshotVersion) return {unchanged:true, snapshotVersion, catalogRevision:config.publicRevision};
  return {...catalog, snapshotVersion, catalogRevision:config.publicRevision};
}

function cookbookSessionBootstrap_(token, config) {
  const {identity} = cookbookAuthSession_(token, config);
  const actor = cookbookAuthActor_(identity, config);
  try {
    const {preferences, overlay} = AppsScriptDrive.sessionDetails({...actor, authoritative:identity.authoritative}, config);
    return {actor, preferences, overlay:overlay && {...overlay, catalogRevision:config.publicRevision}};
  }
  catch { return {actor, preferences:null, overlay:null}; }
}

function cookbookAction_(request, config) {
  const {action, token, id, recipe, name, saveId} = request;
  switch (action) {
    case "probe": return {ready:true};
    case "publicCatalog": return cookbookPublicCatalog_(config, request.snapshotVersion);
    case "publicImage": return AppsScriptDrive.exportPhoto(config, request.recipeId, name, request.key);
    case "recordVisitor": return AppsScriptDrive.recordVisitor(request.visitorId, config);
    case "start": return {url:cookbookAuthStart_(request.challenge, config)};
    case "exchange": {
      const session = cookbookAuthExchange_(request.state, request.code, request.verifier, config);
      return request.bootstrap === true ? {...session, ...cookbookSessionBootstrap_(session.token, config)} : session;
    }
    case "session": return request.bootstrap === true ? cookbookSessionBootstrap_(token, config) : cookbookRestoreSession_(token, config);
    case "logout": return cookbookAuthLogout_(token, config);
  }

  const {identity} = cookbookAuthSession_(token, config);
  const actor = cookbookAuthActor_(identity, config);
  switch (action) {
    case "getPreferences": return AppsScriptDrive.getPreferences(actor, config);
    case "savePreferences": return AppsScriptDrive.savePreferences(actor, request.preferences, request.initialPreferences, config);
    case "visitorStats": return AppsScriptDrive.visitorStats(actor, config);
    case "contributors": return cookbookContributors_(identity, config);
    case "addContributor": return cookbookAddContributor_(identity, id, config);
    case "removeContributor": return cookbookRemoveContributor_(identity, id, config);
  }
  cookbookRequireContributor_(actor);
  const recipeActor = {...actor, authoritative:identity.authoritative};
  const afterRecipeSave = (saved, assets) => cookbookAfterRecipeSave_(config, saved, assets);
  switch (action) {
    case "list": return AppsScriptDrive.list(recipeActor, config);
    case "create": return AppsScriptDrive.create(actor, recipe, config, afterRecipeSave, saveId);
    case "update": return AppsScriptDrive.update(recipeActor, id, recipe, config, afterRecipeSave, saveId);
    case "confirmSave": return AppsScriptDrive.confirmSave(recipeActor, id, saveId, config);
    case "rate": return AppsScriptDrive.rate(recipeActor, id, request.rating, config, afterRecipeSave);
    case "remove": return AppsScriptDrive.remove(recipeActor, id, config, result => {
      if (result?.publishedChanged) cookbookPublicCatalogChanged_(config, catalog => ({
        ...catalog,
        recipes:catalog.recipes.filter(recipe => recipe.id !== id),
        assets:catalog.assets.filter(asset => asset.recipeId !== id)
      }));
    });
    case "getSettings": return AppsScriptDrive.getSettings(actor, config);
    case "settings": {
      const settings = AppsScriptDrive.settings(actor, request.draft, request.baseline, config);
      cookbookPublicCatalogChanged_(config, catalog => ({...catalog, settings}));
      return settings;
    }
    case "image": return AppsScriptDrive.image(actor, id, name, config);
    case "background": return AppsScriptDrive.background(actor, name, config);
    case "publish": {
      if (actor.role !== "admin") throw cookbookAuthError_(403, "cookbookAdminRequired", "Only a cookbook admin can publish recipes.");
      if (typeof request.revision !== "string" || !cookbookAuthOpaqueValue.test(request.revision)) {
        throw cookbookAuthError_(409, "reviewRequired", "Open and review the current draft before publishing.");
      }
      return AppsScriptDrive.publish(actor, id, config, request.revision, afterRecipeSave);
    }
    default: throw cookbookAuthError_(400, "invalidAction", "This cookbook action is unavailable.");
  }
}

function doPost(event) {
  try {
    const request = cookbookRequest_(event);
    const data = cookbookAction_(request, cookbookConfig_());
    return cookbookJson_({ok:true, data});
  } catch (error) {
    if (Number.isInteger(error?.status) && error.status >= 400 && error.status < 600 && typeof error.reason === "string") {
      return cookbookJson_({ok:false, status:error.status, reason:error.reason, message:error.message,
        ...(error.savedRecipe && {savedRecipe:error.savedRecipe})});
    }
    return cookbookJson_({ok:false, status:500, reason:"cookbookUnavailable", message:"The cookbook could not complete this request. Try again or contact a cookbook admin."});
  }
}
