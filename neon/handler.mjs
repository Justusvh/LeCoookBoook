import {createNeonAuth, publicActor} from "./auth.mjs";

const maxJsonBytes = 65_536;
const maxRecipeBytes = 24 * 1024 * 1024;
const recipePath = /^\/api\/recipes\/([^/]+)(?:\/(rating|publish|save-status))?$/;
const contributorPath = /^\/api\/contributors\/([^/]+)$/;

const error = (status, reason, message) => Object.assign(new Error(message), {status, reason});
const notFound = () => error(404, "notFound", "This cookbook endpoint does not exist.");
const missingSignIn = () => error(503, "signInUnavailable", "Google sign-in is unavailable on this cookbook preview.");

function applicationURL(value) {
  const url = new URL(value);
  const loopback = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((!loopback && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) {
    throw new TypeError("Cookbook URLs must use HTTPS, or HTTP for local development.");
  }
  return url;
}

async function readJson(request, maxBytes = maxJsonBytes) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw error(415, "jsonRequired", "Send a JSON request.");
  }
  const tooLarge = () => error(413, "bodyTooLarge", "This request is too large. Try smaller photos.");
  if (Number(request.headers.get("content-length")) > maxBytes) throw tooLarge();
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.body ?? []) {
    bytes += chunk.byteLength;
    if (bytes > maxBytes) throw tooLarge();
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch { /* Report malformed JSON and other invalid bodies consistently. */ }
  throw error(400, "invalidJson", "The request must contain a JSON object.");
}

function requireContributor(actor) {
  if (actor.role === "reader") {
    throw error(403, "contributorRequired", "Only cookbook contributors can change shared recipes.");
  }
}

function requireAdmin(actor, reason = "cookbookAdminRequired") {
  if (actor.role !== "admin") throw error(403, reason, "Only cookbook administrators can do this.");
}

export function createNeonHandler({frontendURL, backendOrigin, googleClientId, googleClientSecret, store, media,
  adminEmails = [], adminSubjects = [], readOnly = false, fetchImpl, now, logger = console}) {
  const frontend = applicationURL(frontendURL);
  const backend = applicationURL(backendOrigin);
  if (backend.pathname !== "/") throw new TypeError("The cookbook backend URL must be an origin.");
  const auth = googleClientId && googleClientSecret ? createNeonAuth({
    store, frontendURL:frontend.href, backendOrigin:backend.origin, googleClientId, googleClientSecret,
    adminEmails, adminSubjects, fetchImpl, now
  }) : null;
  const admins = {adminEmails, adminSubjects};

  function signIn() {
    if (!auth) throw missingSignIn();
    return auth;
  }

  function requireWritable() {
    if (readOnly) throw error(503, "readOnlyPreview", "Changes are disabled on this cookbook preview.");
  }

  async function prepareRecipe(actor, id, recipe, options) {
    const uploads = Array.isArray(recipe.image_paths) &&
      recipe.image_paths.some(path => typeof path === "string" && /^data:/i.test(path));
    if (uploads) {
      if (!media) throw error(503, "photoStorageUnavailable", "Photo uploads are temporarily unavailable.");
      await store.assertRecipeWritable(actor, id, options);
    }
    return media ? media.savePhotos(recipe, {actor, recipeId:id, saveId:options.saveId}) : recipe;
  }

  return async function handle(request) {
    const {pathname, searchParams} = new URL(request.url);
    const method = request.method;
    const origin = request.headers.get("origin");
    const headers = new Headers({
      "Cache-Control":"no-store", "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff", Vary:"Origin"
    });
    if (origin === frontend.origin) headers.set("Access-Control-Allow-Origin", frontend.origin);

    function send(status, data) {
      if (data === undefined) return new Response(null, {status, headers});
      const jsonHeaders = new Headers(headers);
      jsonHeaders.set("Content-Type", "application/json; charset=utf-8");
      return new Response(JSON.stringify(data), {status, headers:jsonHeaders});
    }

    function redirect(location) {
      headers.set("Location", location);
      return send(303);
    }

    try {
      if (method === "GET" && pathname === "/health") return send(200, {ok:true});
      if (method === "GET" && pathname === "/auth/start") {
        return redirect(await signIn().start(searchParams.get("challenge")));
      }
      if (method === "GET" && pathname === "/auth/callback") {
        return redirect(await signIn().callback(searchParams));
      }
      if (origin && origin !== frontend.origin) {
        throw error(403, "originDenied", "This website is not the configured cookbook.");
      }
      if (method === "OPTIONS") {
        headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
        headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
        return send(204);
      }

      const authorization = request.headers.get("authorization");
      if (method === "POST" && pathname === "/auth/exchange") {
        return send(200, await signIn().exchange(await readJson(request)));
      }
      if (method === "POST" && pathname === "/auth/logout") {
        await signIn().logout(authorization);
        return send(204);
      }
      if (!pathname.startsWith("/api/")) throw notFound();

      if (method === "GET" && pathname === "/api/catalog/manifest") {
        return send(200, await store.manifest(searchParams.get("revision") ?? undefined));
      }
      if (method === "POST" && pathname === "/api/catalog/batch") {
        return send(200, await store.batch(await readJson(request)));
      }
      if (method === "GET" && pathname === "/api/settings") return send(200, await store.getSettings());
      if (method === "POST" && pathname === "/api/visitors") {
        if (readOnly || !auth) return send(204);
        const {visitorId} = await readJson(request);
        return send(200, await store.recordVisitor(visitorId));
      }

      const actor = await signIn().authenticate(authorization);
      if (method === "GET" && pathname === "/api/session") return send(200, {actor:publicActor(actor)});
      if (method === "GET" && pathname === "/api/overlay") return send(200, await store.overlay(actor));
      if (method === "GET" && pathname === "/api/preferences") return send(200, await store.getPreferences(actor));
      if (method === "PUT" && pathname === "/api/preferences") {
        requireWritable();
        const {preferences, initialPreferences} = await readJson(request);
        return send(200, await store.savePreferences(actor, {patch:preferences, initial:initialPreferences}));
      }
      if (method === "PUT" && pathname === "/api/settings") {
        requireWritable();
        requireAdmin(actor);
        return send(200, await store.saveSettings(actor, await readJson(request)));
      }
      if (method === "GET" && pathname === "/api/visitors") {
        requireAdmin(actor);
        return send(200, await store.visitorStats(actor));
      }
      if (method === "GET" && pathname === "/api/contributors") {
        requireAdmin(actor, "contributorRosterAdminRequired");
        return send(200, await store.listContributors(actor, admins));
      }
      if (method === "POST" && pathname === "/api/contributors") {
        requireWritable();
        requireAdmin(actor, "contributorRosterAdminRequired");
        const {id} = await readJson(request);
        return send(200, await store.setContributor(actor, id, true, admins));
      }
      const contributor = contributorPath.exec(pathname);
      if (method === "DELETE" && contributor) {
        requireWritable();
        requireAdmin(actor, "contributorRosterAdminRequired");
        return send(200, await store.setContributor(actor, decodeURIComponent(contributor[1]), false, admins));
      }

      if (method === "POST" && pathname === "/api/recipes") {
        requireWritable();
        requireContributor(actor);
        const {saveId, ...recipe} = await readJson(request, maxRecipeBytes);
        const prepared = await prepareRecipe(actor, recipe.id, recipe, {saveId, creating:true});
        const result = await store.createRecipe(actor, prepared, {saveId});
        return send(201, result.recipe);
      }
      const recipe = recipePath.exec(pathname);
      if (!recipe) throw notFound();
      const [, encodedId, action] = recipe;
      const id = decodeURIComponent(encodedId);
      requireContributor(actor);
      if (method === "GET" && action === "save-status") {
        const result = await store.confirmSave(actor, id, searchParams.get("saveId"));
        return send(200, result.recipe);
      }
      requireWritable();
      if (method === "PUT" && !action) {
        const {saveId, contentVersion, ...body} = await readJson(request, maxRecipeBytes);
        const prepared = await prepareRecipe(actor, id, body, {saveId, contentVersion});
        const result = await store.updateRecipe(actor, id, prepared, {saveId, contentVersion});
        return send(200, result.recipe);
      }
      if (method === "DELETE" && !action) {
        const {contentVersion, pendingRevision, saveId} = await readJson(request);
        return send(200, await store.removeRecipe(actor, id, {contentVersion, pendingRevision, saveId}));
      }
      if (method === "PATCH" && action === "rating") {
        const {rating} = await readJson(request);
        const result = await store.rateRecipe(actor, id, rating);
        return send(200, result.recipe);
      }
      if (method === "POST" && action === "publish") {
        requireAdmin(actor);
        if (!store.publishRecipe) throw notFound();
        const {revision} = await readJson(request);
        const result = await store.publishRecipe(actor, id, {revision});
        return send(200, result.recipe);
      }
      throw error(405, "methodNotAllowed", "This action is unavailable for the selected endpoint.");
    } catch (failure) {
      if (failure instanceof URIError) {
        return send(400, {reason:"invalidPath", message:"This cookbook address is invalid."});
      }
      if (Number.isInteger(failure?.status) && failure.status >= 400 && failure.status <= 599 && failure.reason) {
        return send(failure.status, {reason:failure.reason, message:failure.message,
          ...(failure.savedRecipe && {savedRecipe:failure.savedRecipe})});
      }
      logger.error("Unexpected Neon cookbook request failure.", {method});
      return send(500, {reason:"cookbookUnavailable", message:"The cookbook server could not complete this action. Try again."});
    }
  };
}
