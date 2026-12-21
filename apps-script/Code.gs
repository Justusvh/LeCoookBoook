const cookbookScriptURLPattern = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
const cookbookFrontendURLPattern = /^https:\/\/[a-z\d][a-z\d.-]*\.[a-z]{2,}(?:\/[A-Za-z0-9._~-]+)*\/?$/;
const cookbookDriveIdPattern = /^[A-Za-z0-9_-]+$/;
const cookbookHandoffErrors = new Set(["invalid_state", "denied", "google_error", "google_unavailable", "unverified_identity"]);
const cookbookMaxRequestBytes = 24 * 1024 * 1024;
const cookbookPublicRevisionProperty = "COOKBOOK_PUBLIC_REVISION";
const cookbookCatalogCacheSeconds = 120;
const cookbookCatalogChunkSize = 96 * 1024;
const cookbookCatalogMaxChunks = 16;

function cookbookConfig_() {
  const values = PropertiesService.getScriptProperties().getProperties();
  const get = name => values[`COOKBOOK_${name}`]?.trim() || "";
  const list = name => get(name).split(",").map(value => value.trim()).filter(Boolean);
  const config = {
    frontendURL:get("FRONTEND_URL"),
    redirectUri:get("SCRIPT_URL"),
    googleClientId:get("GOOGLE_CLIENT_ID"),
    googleClientSecret:get("GOOGLE_CLIENT_SECRET"),
    authKey:get("AUTH_KEY"),
    driveFolderId:get("DRIVE_FOLDER_ID"),
    draftsFolderId:get("DRAFTS_FOLDER_ID"),
    publicRevision:values[cookbookPublicRevisionProperty] || "initial",
    adminEmails:list("ADMIN_EMAILS"),
    adminSubjects:list("ADMIN_SUBJECTS")
  };
  if (!cookbookFrontendURLPattern.test(config.frontendURL) || !cookbookScriptURLPattern.test(config.redirectUri) ||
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
  // The text is fixed and the link is a validated HTTPS URL with a restricted fragment.
  const link = url ? `<p><a target="_top" referrerpolicy="no-referrer" href="${url}">Return to the cookbook</a></p>` : "";
  return HtmlService.createHtmlOutput(`<main><h1>Le CoookBoook</h1><p>${message}</p>${link}</main>`)
    .setTitle("Le CoookBoook").addMetaTag("viewport", "width=device-width, initial-scale=1");
}

function doGet(event) {
  let config;
  try { config = cookbookConfig_(); }
  catch { return cookbookPage_("The cookbook is waiting for its Google sign-in settings."); }
  const parameters = event?.parameter || {};
  if (!parameters.state && !parameters.code && !parameters.error) {
    return cookbookPage_("Open the cookbook to browse recipes or sign in.", config.frontendURL);
  }
  const repeated = ["state", "code", "error"].some(key => (event?.parameters?.[key]?.length || 0) > 1);
  let result;
  try { result = repeated ? {error:"invalid_state"} : cookbookAuthCallback_(parameters, config); }
  catch { result = {error:"google_unavailable"}; }
  if (cookbookAuthOpaqueValue.test(result?.code || "")) {
    return cookbookPage_("Google sign-in finished.", `${config.frontendURL}#auth=${result.code}`);
  }
  const error = cookbookHandoffErrors.has(result?.error) ? result.error : "google_unavailable";
  return cookbookPage_("Google sign-in needs attention. Return to the cookbook for details.", `${config.frontendURL}#auth_error=${error}`);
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
  try {
    const request = JSON.parse(body.contents);
    if (request && typeof request === "object" && !Array.isArray(request)) return request;
  } catch { /* Use the same error for all malformed requests. */ }
  throw cookbookAuthError_(400, "invalidRequest", "This cookbook request could not be read.");
}

function cookbookPublicCatalogChanged_(savedRecipe) {
  // A concurrent read of an earlier revision can only fill that older cache key.
  try {
    PropertiesService.getScriptProperties().setProperty(cookbookPublicRevisionProperty, Utilities.getUuid());
  } catch {
    throw Object.assign(cookbookAuthError_(503, "catalogRefreshFailed",
      "Your change was saved, but the public catalog could not refresh yet."), {savedRecipe});
  }
}

function cookbookAfterRecipeSave_(recipe) {
  if (!recipe.pending) cookbookPublicCatalogChanged_(recipe);
  return recipe;
}

function cookbookReadCachedCatalog_(cache, key) {
  try {
    const count = Number(cache.get(key));
    if (!Number.isInteger(count) || count < 1 || count > cookbookCatalogMaxChunks) return null;
    const keys = Array.from({length:count}, (_, index) => `${key}:${index}`);
    const chunks = cache.getAll(keys);
    if (keys.some(chunk => !chunks[chunk])) return null;
    const bytes = Utilities.base64Decode(keys.map(chunk => chunks[chunk]).join(""));
    const blob = Utilities.ungzip(Utilities.newBlob(bytes, "application/gzip"));
    return JSON.parse(blob.getDataAsString("UTF-8"));
  } catch {
    return null;
  }
}

function cookbookCacheCatalog_(cache, key, catalog) {
  try {
    const blob = Utilities.gzip(Utilities.newBlob(JSON.stringify(catalog), "application/json"));
    const packed = Utilities.base64Encode(blob.getBytes());
    const count = Math.ceil(packed.length / cookbookCatalogChunkSize);
    if (count > cookbookCatalogMaxChunks) return;
    const entries = {[key]:String(count)};
    for (let index = 0; index < count; index++) {
      const start = index * cookbookCatalogChunkSize;
      entries[`${key}:${index}`] = packed.slice(start, start + cookbookCatalogChunkSize);
    }
    cache.putAll(entries, cookbookCatalogCacheSeconds);
  } catch { /* Drive can still serve the current catalog if its cache is unavailable. */ }
}

function cookbookPublicCatalog_(config) {
  const key = `cookbook-public:v1:${config.driveFolderId}:${config.draftsFolderId}:${config.publicRevision}`;
  const cache = CacheService.getScriptCache();
  const cached = cookbookReadCachedCatalog_(cache, key);
  if (cached) return cached;

  const {recipes, settings, assets} = AppsScriptDrive.exportCatalog(config);
  const photoNames = new Set(assets.map(photo => JSON.stringify([photo.recipeId, photo.name])));
  const catalog = {settings, assets, recipes:recipes.map(recipe => ({
    ...recipe,
    image_paths:recipe.image_paths.filter(name => /^https:\/\//i.test(name) || photoNames.has(JSON.stringify([recipe.id, name])))
  }))};
  cookbookCacheCatalog_(cache, key, catalog);
  return catalog;
}

function cookbookAction_(request, config) {
  const {action, token, id, recipe, name} = request;
  switch (action) {
    case "probe": return {ready:true};
    case "publicCatalog": return cookbookPublicCatalog_(config);
    case "publicImage": return AppsScriptDrive.exportPhoto(config, request.recipeId, name, request.key);
    case "start": return {url:cookbookAuthStart_(request.challenge, config)};
    case "exchange": return cookbookAuthExchange_(request.code, request.verifier, config);
    case "logout": return cookbookAuthLogout_(token, config);
  }

  const identity = cookbookAuthSessionIdentity_(token, config);
  const actor = cookbookAuthActor_(identity, config);
  switch (action) {
    case "session": return {actor};
    case "contributors": return cookbookContributors_(actor, config);
    case "inviteContributor": return cookbookInviteContributor_(identity, request.email, config);
    case "acceptInvite": return cookbookAcceptInvite_(identity, request.invitation, config);
    case "removeContributor": return cookbookRemoveContributor_(identity, id, config);
  }
  cookbookRequireContributor_(actor);
  switch (action) {
    case "list": return AppsScriptDrive.list(actor, config);
    case "create": return cookbookAfterRecipeSave_(AppsScriptDrive.create(actor, recipe, config));
    case "update": return cookbookAfterRecipeSave_(AppsScriptDrive.update(actor, id, recipe, config));
    case "rate": return cookbookAfterRecipeSave_(AppsScriptDrive.rate(actor, id, request.rating, config));
    case "remove": {
      const result = AppsScriptDrive.remove(actor, id, config);
      if (result?.publishedChanged) cookbookPublicCatalogChanged_();
      return result;
    }
    case "getSettings": return AppsScriptDrive.getSettings(actor, config);
    case "settings": {
      const settings = AppsScriptDrive.settings(actor, request.draft, request.baseline, config);
      cookbookPublicCatalogChanged_();
      return settings;
    }
    case "image": return AppsScriptDrive.image(actor, id, name, config);
    case "background": return AppsScriptDrive.background(actor, name, config);
    case "publish": {
      if (actor.role !== "admin") throw cookbookAuthError_(403, "cookbookAdminRequired", "Only a cookbook admin can publish recipes.");
      if (typeof request.revision !== "string" || !cookbookAuthOpaqueValue.test(request.revision)) {
        throw cookbookAuthError_(409, "reviewRequired", "Open and review the current draft before publishing.");
      }
      return cookbookAfterRecipeSave_(AppsScriptDrive.publish(actor, id, config, request.revision));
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
