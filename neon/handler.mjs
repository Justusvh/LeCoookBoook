import {createNeonAuth, publicActor} from "./auth.mjs";

const maxJsonBytes = 65_536;
const maxCatalogBatchBytes = 768 * 1024;
const maxRecipeBytes = 24 * 1024 * 1024;
const recipePath = /^\/api\/recipes\/([^/]+)(?:\/(rating|save-status|cooked))?$/;
const adminRecipeCookCountPath = /^\/api\/admin\/recipes\/([^/]+)\/cook-count$/;
const contributorPath = /^\/api\/contributors\/([^/]+)$/;
const stLuciaRecipePath = /^\/api\/admin\/st-lucia\/recipes\/([^/]+)$/;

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

async function readJson(request, maxBytes = maxJsonBytes, allowPlainText = false) {
  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json" && !(allowPlainText && contentType === "text/plain")) {
    throw error(415, "jsonRequired", "Send a JSON request.");
  }
  const tooLarge = () => error(413, "bodyTooLarge", maxBytes === maxRecipeBytes
    ? "This request is too large. Try smaller photos." : "This request is too large.");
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
    throw error(403, "contributorRequired", "Only contributors and cookbook admins can delete or rate shared recipes.");
  }
}

function requireAdmin(actor, reason = "cookbookAdminRequired") {
  if (actor.role !== "admin") throw error(403, reason, "Only cookbook administrators can do this.");
}

function usageDate(value) {
  const timestamp = typeof value === "string" ? Date.parse(value) : NaN;
  return timestamp > 0 ? new Date(timestamp).toISOString() : undefined;
}

export function createNeonHandler({frontendURL, backendOrigin, googleClientId, googleClientSecret, store, media,
  adminEmails = [], adminSubjects = [], readOnly = false, usageProjectId, usageApiKey, fetchImpl = fetch, now, logger = console}) {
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

  async function bootstrapSession(actor) {
    try { return await store.bootstrap(actor); }
    catch {
      // The session is already valid. Let the client retry the account reads separately.
      logger.error("Neon cookbook account bootstrap failed.");
      return {};
    }
  }

  async function projectUsage() {
    if (!usageProjectId || !/^[a-z0-9][a-z0-9-]*$/.test(usageProjectId)) return {};
    const usage = {projectId:usageProjectId};
    if (!usageApiKey) return usage;
    try {
      const response = await fetchImpl(`https://console.neon.tech/api/v2/projects/${encodeURIComponent(usageProjectId)}`, {
        headers:{Accept:"application/json", Authorization:`Bearer ${usageApiKey}`},
        signal:AbortSignal.timeout(3000),
        redirect:"error"
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("Neon project metrics request failed.");
      }
      const {project} = await response.json();
      if (project?.id !== usageProjectId) throw new Error("Unexpected Neon project metrics.");
      const {compute_time_seconds: compute, data_transfer_bytes: transfer} = project;
      if (Number.isSafeInteger(compute) && compute >= 0) usage.computeSeconds = compute;
      if (Number.isSafeInteger(transfer) && transfer >= 0) usage.transferBytes = transfer;
      if (usage.computeSeconds === undefined && usage.transferBytes === undefined) {
        throw new Error("Neon project metrics are missing.");
      }
      usage.periodStart = usageDate(project.consumption_period_start);
      usage.periodEnd = usageDate(project.consumption_period_end);
      return usage;
    } catch {
      logger.error("Neon cookbook project usage is unavailable.");
      return {...usage, projectUsageUnavailable:true};
    }
  }

  async function prepareRecipe(actor, id, recipe, options) {
    const uploads = Array.isArray(recipe.image_paths) &&
      recipe.image_paths.some(path => typeof path === "string" && /^data:/i.test(path));
    let requestDigest;
    if (uploads) {
      const preflight = await store.assertRecipeWritable(actor, id, {...options, requestInput:recipe});
      if (preflight.recipe) return {replay:preflight.recipe};
      if (!media) throw error(503, "photoStorageUnavailable", "Photo uploads are temporarily unavailable.");
      requestDigest = preflight.requestDigest;
    }
    const prepared = media && recipe.image_paths !== undefined
      ? await media.savePhotos(recipe, {actor, recipeId:id, saveId:options.saveId}) : recipe;
    return {prepared, ...(requestDigest && {requestDigest})};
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
        headers.set("Access-Control-Max-Age", "600");
        return send(204);
      }

      const authorization = request.headers.get("authorization");
      if (method === "POST" && pathname === "/auth/exchange") {
        const body = await readJson(request);
        const {actor, ...session} = await signIn().exchange(body);
        const bootstrap = body.bootstrap === true ? await bootstrapSession(actor) : {};
        return send(200, {...session, actor:publicActor(actor), ...bootstrap});
      }
      if (method === "POST" && pathname === "/auth/logout") {
        await signIn().logout(authorization);
        return send(204);
      }
      if (!pathname.startsWith("/api/")) throw notFound();

      if (method === "GET" && pathname === "/api/guest/st-lucia") {
        return send(200, await store.stLuciaCatalog(searchParams.get("since")));
      }
      if (method === "GET" && pathname === "/api/catalog/manifest") {
        const catalog = await store.manifest(searchParams.get("revision") ?? undefined, {
          includeRecipes:searchParams.get("includeRecipes") === "1"
        });
        return send(200, {...catalog,
          ...(!catalog.unchanged && {batchContentType:"text/plain"}),
          ...(searchParams.get("changes") === "1" && {changesSupported:true})});
      }
      if (method === "GET" && pathname === "/api/catalog/changes") {
        return send(200, await store.changes(searchParams.get("since")));
      }
      if (method === "POST" && pathname === "/api/catalog/batch") {
        return send(200, await store.batch(await readJson(request, maxCatalogBatchBytes, true)));
      }
      if (method === "POST" && pathname === "/api/visitors") {
        if (readOnly || !auth) return send(204);
        const {visitorId} = await readJson(request);
        return send(200, await store.recordVisitor(visitorId));
      }

      const publicRecipe = recipePath.exec(pathname);
      if (method === "GET" && publicRecipe && !publicRecipe[2]) {
        const directActor = authorization && auth ? await auth.authenticate(authorization) : null;
        const ghost = await store.directGhostRecipe(decodeURIComponent(publicRecipe[1]), directActor);
        if (!ghost) throw error(404, "recipeNotFound", "This recipe is unavailable at this link.");
        return send(200, ghost);
      }

      const actor = await signIn().authenticate(authorization);
      if (method === "GET" && pathname === "/api/session") {
        const bootstrap = searchParams.get("bootstrap") === "1" ? await bootstrapSession(actor) : {};
        return send(200, {actor:publicActor(actor), ...bootstrap});
      }
      if (method === "GET" && pathname === "/api/overlay") return send(200, await store.overlay(actor));
      if (method === "GET" && pathname === "/api/my-ghost-recipes") return send(200, await store.myGhostRecipes(actor));
      if (pathname === "/api/plan-calendar") {
        requireWritable();
        if (method === "GET") return send(200, {
          googleClientId, subject:actor.sub, calendarId:await store.getPlanCalendar(actor)
        });
        if (method === "PUT") return send(200, {
          calendarId:await store.savePlanCalendar(actor, await readJson(request, 2048))
        });
      }
      if (pathname === "/api/planning") {
        const collection = searchParams.get("collection");
        const slot = searchParams.get("slot");
        if (method === "GET") return send(200, await store.getPlanningState(actor, collection, slot));
        if (method === "PUT") {
          requireWritable();
          return send(200, await store.savePlanningState(actor, collection, slot, await readJson(request, 1024 * 1024)));
        }
      }
      if (pathname === "/api/plans") {
        const collection = searchParams.get("collection") ?? "family";
        if (method === "GET") return send(200, await store.getPlans(actor, collection));
        if (method === "DELETE") {
          requireWritable();
          return send(200, await store.deletePlan(actor, collection, await readJson(request)));
        }
        if (method === "PUT") {
          requireWritable();
          return send(200, await store.savePlan(actor, collection, await readJson(request, 256 * 1024)));
        }
      }
      if (method === "GET" && pathname === "/api/preferences") return send(200, await store.getPreferences(actor));
      if (method === "PUT" && pathname === "/api/preferences") {
        requireWritable();
        const {preferences, initialPreferences} = await readJson(request);
        return send(200, await store.savePreferences(actor, {patch:preferences, initial:initialPreferences}));
      }
      if (method === "GET" && pathname === "/api/visitors") {
        requireAdmin(actor);
        return send(200, await store.visitorStats(actor));
      }
      if (method === "GET" && pathname === "/api/admin/usage") {
        requireAdmin(actor);
        const [database, project] = await Promise.all([store.databaseUsage(actor), projectUsage()]);
        return send(200, {...database, ...project});
      }
      if (method === "GET" && pathname === "/api/admin/st-lucia") {
        requireAdmin(actor);
        return send(200, await store.getStLuciaAccess(actor));
      }
      if (method === "GET" && pathname === "/api/admin/ghost-recipes") {
        requireAdmin(actor);
        return send(200, await store.ghostRecipes(actor));
      }
      const cookCount = adminRecipeCookCountPath.exec(pathname);
      if (method === "GET" && cookCount) {
        requireAdmin(actor);
        return send(200, await store.recipeCookCount(actor, decodeURIComponent(cookCount[1])));
      }
      const ghostRecipe = /^\/api\/admin\/ghost-recipes\/([^/]+)$/.exec(pathname);
      if (method === "PUT" && ghostRecipe) {
        requireWritable();
        requireAdmin(actor);
        const {ghosted, contentVersion} = await readJson(request);
        return send(200, await store.setRecipeGhosted(actor, decodeURIComponent(ghostRecipe[1]), ghosted, contentVersion));
      }
      const stLuciaRecipe = stLuciaRecipePath.exec(pathname);
      if (method === "PUT" && stLuciaRecipe) {
        requireWritable();
        requireAdmin(actor);
        const {enabled} = await readJson(request);
        return send(200, await store.setStLuciaRecipe(actor, decodeURIComponent(stLuciaRecipe[1]), enabled));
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
        const {saveId, ...recipe} = await readJson(request, maxRecipeBytes);
        const {prepared, replay, requestDigest} = await prepareRecipe(actor, recipe.id, recipe, {saveId, creating:true});
        if (replay) return send(201, replay);
        const result = await store.createRecipe(actor, prepared, {saveId, requestDigest});
        return send(201, result.recipe);
      }
      const recipe = recipePath.exec(pathname);
      if (!recipe) throw notFound();
      const [, encodedId, action] = recipe;
      const id = decodeURIComponent(encodedId);
      if (method === "POST" && action === "cooked") {
        requireWritable();
        return send(200, await store.recordRecipeCook(actor, id));
      }
      if (method === "GET" && action === "save-status") {
        const result = await store.confirmSave(actor, id, searchParams.get("saveId"));
        return send(200, result.recipe);
      }
      requireWritable();
      if (method === "PUT" && !action) {
        const {saveId, contentVersion, ...body} = await readJson(request, maxRecipeBytes);
        const {prepared, replay, requestDigest} = await prepareRecipe(actor, id, body, {saveId, contentVersion});
        if (replay) return send(200, replay);
        const result = await store.updateRecipe(actor, id, prepared, {saveId, contentVersion, requestDigest});
        return send(200, result.recipe);
      }
      requireContributor(actor);
      if (method === "DELETE" && !action) {
        const {contentVersion, saveId} = await readJson(request);
        return send(200, await store.removeRecipe(actor, id, {contentVersion, saveId}));
      }
      if (method === "PATCH" && action === "rating") {
        const {rating} = await readJson(request);
        const result = await store.rateRecipe(actor, id, rating);
        return send(200, result.recipe);
      }
      throw error(405, "methodNotAllowed", "This action is unavailable for the selected endpoint.");
    } catch (failure) {
      if (failure instanceof URIError) {
        return send(400, {reason:"invalidPath", message:"This cookbook address is invalid."});
      }
      if (Number.isInteger(failure?.status) && failure.status >= 400 && failure.status <= 599 && failure.reason) {
        return send(failure.status, {reason:failure.reason, message:failure.message,
          ...(failure.invalidFields && {invalidFields:failure.invalidFields}),
          ...(failure.savedRecipe && {savedRecipe:failure.savedRecipe})});
      }
      logger.error("Unexpected Neon cookbook request failure.", {method});
      return send(500, {reason:"cookbookUnavailable", message:"The cookbook server could not complete this action. Try again."});
    }
  };
}
