const CookbookConnection = (() => {
  const HANDOFF_KEY = "lecoookboook.google-handoff.v1";
  const SESSION_KEY = "lecoookboook.cookbook-session.v1";
  const SCRIPT_SESSION_KEY = "lecoookboook.apps-script-session.v1";
  const NEON_SESSION_KEY = "lecoookboook.neon-session.v1";
  const PUBLIC_CATALOG_KEY = "lecoookboook.live-public-catalog.v1";
  const NEON_CATALOG_KEY = "lecoookboook.neon-public-catalog.v1";
  const NEON_VALIDATION_KEY = "lecoookboook.neon-public-validation.v1";
  const NEON_CATALOG_FRESH_MS = 60_000;
  const NEON_BATCH_LIMIT = 250;
  const NEON_RECENT_RECIPE_LIMIT = 32;
  const neonRecipeReceipts = new Map();
  const VISITOR_KEY = "lecoookboook.visitor.v1";
  const VISITOR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const TOKEN = /^[A-Za-z0-9_-]{43}$/;
  let visitRegistration;
  let publicCatalogLoad;
  let neonCatalogCache = null;
  let neonCatalogStorageValue;
  let neonCatalogMutation = 0;
  const errors = {
    denied:"Google sign-in was cancelled or declined. Sign in again when ready.",
    invalid_state:"This sign-in attempt expired. Start again in the same browser tab.",
    unverified_identity:"Google could not verify this account for the cookbook. Try another Google account.",
    google_error:"Google did not complete sign-in. Try again or contact the cookbook administrator if this continues.",
    google_unavailable:"The cookbook could not reach Google to finish sign-in. Try again in a moment.",
    unavailable:"The cookbook could not complete Google sign-in. Try again or contact the cookbook administrator."
  };

  function appsScriptMode() { return Boolean(window.LECOOOKBOOOK_CONFIG?.appsScriptUrl); }
  function neonMode() { return !appsScriptMode() && Boolean(window.LECOOOKBOOOK_CONFIG?.neonBackendUrl); }

  function scriptURL() {
    const url = window.LECOOOKBOOOK_CONFIG.appsScriptUrl;
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url)) {
      throw new Error("The cookbook Apps Script deployment URL is invalid.");
    }
    return url;
  }

  function backend() {
    const config = window.LECOOOKBOOOK_CONFIG;
    const neon = neonMode();
    const url = new URL(neon ? config.neonBackendUrl : config.googleAuthBackendUrl);
    const local = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if ((!local && url.protocol !== "https:") || url.username || url.password || (!neon && url.pathname !== "/") || url.search || url.hash) {
      throw new Error("The cookbook sign-in server URL is invalid.");
    }
    return neon ? url.origin + url.pathname.replace(/\/+$/, "") : url.origin;
  }

  function base64url(bytes) {
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function route(hash) {
    return typeof hash === "string" && hash.startsWith("#/") ? hash : "#/";
  }

  async function start() {
    const script = appsScriptMode();
    const target = script ? scriptURL() : backend();
    if (!window.isSecureContext || !crypto.subtle) throw new Error("Open the hosted HTTPS cookbook to sign in with Google.");
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const challenge = base64url(new Uint8Array(digest));
    const pending = {verifier, route:route(location.hash), target};
    let authorizationURL;
    if (script) {
      const {url} = await scriptRequest("start", {challenge});
      const google = new URL(url);
      const params = google.searchParams;
      const state = params.get("state");
      if (google.origin !== "https://accounts.google.com" || google.pathname !== "/o/oauth2/v2/auth" ||
          google.username || google.password || !TOKEN.test(state || "") ||
          params.get("response_type") !== "code" || params.get("scope")?.split(/\s+/).sort().join(" ") !== "email openid profile") {
        throw new Error("The cookbook returned an invalid Google sign-in link.");
      }
      if (params.get("redirect_uri") !== new URL("./", location.href).href) {
        throw new Error("Open the hosted cookbook to sign in with Google.");
      }
      pending.state = state;
      authorizationURL = google.href;
    } else {
      authorizationURL = `${target}/auth/start?${new URLSearchParams({challenge})}`;
    }
    try { sessionStorage.setItem(HANDOFF_KEY, JSON.stringify(pending)); }
    catch { throw new Error("Safari could not keep this sign-in attempt. Allow site storage and try again in this tab."); }
    location.assign(authorizationURL);
  }

  function takeHandoff() {
    const script = appsScriptMode();
    const response = new URLSearchParams(script ? location.search : location.hash.slice(1));
    const keys = script ? ["state", "code", "error"] : ["auth", "auth_error"];
    if (!keys.some(key => response.has(key))) return null;
    let pending;
    try {
      pending = JSON.parse(sessionStorage.getItem(HANDOFF_KEY));
      sessionStorage.removeItem(HANDOFF_KEY);
    } catch { /* Remove the one-time callback from the address bar even without storage. */ }
    history.replaceState(history.state, "", (script ? location.pathname : "") + route(pending?.route));
    if (script) {
      const state = response.get("state");
      const code = response.get("code");
      if (!TOKEN.test(pending?.verifier || "") || pending.target !== scriptURL() || !TOKEN.test(state || "") ||
          state !== pending.state || keys.some(key => response.getAll(key).length > 1) ||
          (response.has("error") && response.has("code"))) return {error:errors.invalid_state};
      if (response.has("error")) return {error:response.get("error") === "access_denied" ? errors.denied : errors.google_error};
      if (!code || code.length > 2048) return {error:errors.invalid_state};
      return {code, state, verifier:pending.verifier};
    }
    if (response.has("auth_error")) return {error:errors[response.get("auth_error")] || errors.unavailable};
    const code = response.get("auth");
    if (!TOKEN.test(pending?.verifier || "") || !TOKEN.test(code || "") || (neonMode() && pending.target !== backend())) {
      return {error:errors.invalid_state};
    }
    return {code, verifier:pending.verifier};
  }

  function load() {
    try {
      const {key, storage, persistent} = sessionSlot();
      const saved = JSON.parse(storage.getItem(key));
      if (saved?.origin !== sessionBackend() || !validSession(saved)) return null;
      if (persistent && saved.expiresAt <= Date.now()) {
        storage.removeItem(key);
        return null;
      }
      return saved;
    } catch { return null; }
  }

  function clear(token) {
    if (token && load()?.token !== token) return;
    try {
      const {key, storage} = sessionSlot();
      storage.removeItem(key);
    } catch {}
  }

  function sessionBackend() { return appsScriptMode() ? scriptURL() : backend(); }

  function sessionSlot() {
    const key = appsScriptMode() ? SCRIPT_SESSION_KEY : neonMode() ? NEON_SESSION_KEY : SESSION_KEY;
    const persistent = key !== SESSION_KEY;
    return {key, persistent, storage:persistent ? localStorage : sessionStorage};
  }

  function endpoint(path) {
    return `${backend()}${path}`;
  }

  function validatePublicCatalog({recipes,settings,assets,snapshotVersion,catalogRevision} = {}) {
    if (!Array.isArray(recipes) || !settings || typeof settings !== "object" || Array.isArray(settings) || !Array.isArray(assets) ||
        (snapshotVersion !== undefined && (typeof snapshotVersion !== "string" || !TOKEN.test(snapshotVersion))) ||
        recipes.some(recipe => typeof recipe?.id !== "string" || recipe.pending || recipe.canModify !== false ||
          Object.hasOwn(recipe,"author") || Object.hasOwn(recipe,"creatorSub"))) {
      throw new Error("The public cookbook has an invalid format.");
    }
    return {recipes,settings,assets,...(snapshotVersion && {snapshotVersion}),
      ...(typeof catalogRevision === "string" && {catalogRevision})};
  }

  function cachedPublicCatalog() {
    if (neonMode()) return cachedNeonCatalog();
    try {
      const saved = JSON.parse(localStorage.getItem(PUBLIC_CATALOG_KEY));
      return saved?.origin === scriptURL() ? validatePublicCatalog(saved.catalog) : null;
    } catch { return null; }
  }

  function cachePublicCatalog(catalog) {
    try { localStorage.setItem(PUBLIC_CATALOG_KEY, JSON.stringify({origin:scriptURL(), catalog})); }
    catch { /* The live cookbook is still usable without browser storage. */ }
  }

  async function revalidatePublicCatalog() {
    const cached = cachedPublicCatalog();
    const snapshotVersion = cached?.snapshotVersion ?? null;
    const result = await scriptRequest("publicCatalog", {snapshotVersion}, {timeout:45000});
    if (result?.unchanged === true && snapshotVersion && result.snapshotVersion === snapshotVersion) {
      return {...cached, unchanged:true, catalogRevision:result.catalogRevision ?? cached.catalogRevision};
    }
    const catalog = validatePublicCatalog(result);
    cachePublicCatalog(catalog);
    return catalog;
  }

  function loadPublicCatalog({force=false} = {}) {
    if (publicCatalogLoad) return publicCatalogLoad;
    if (neonMode() && !force) {
      const cached = cachedNeonCatalog();
      if (freshNeonCatalog(cached)) return Promise.resolve(cached);
    }
    const load = neonMode() ? revalidateNeonCatalog : revalidatePublicCatalog;
    publicCatalogLoad ??= load().finally(() => { publicCatalogLoad = null; });
    return publicCatalogLoad;
  }

  function validCatalogVersion(value) {
    return typeof value === "string" && /^[1-9]\d{0,18}$/.test(value);
  }

  function validateNeonManifest(manifest) {
    const {revision,settings,entries} = manifest || {};
    if (!validCatalogVersion(revision) || !Array.isArray(entries) || entries.some(entry =>
      typeof entry?.id !== "string" || !entry.id || !validCatalogVersion(entry.version)) ||
      new Set(entries.map(entry => entry.id)).size !== entries.length) throw invalidPublicCatalog();
    CookbookSettings.normalize(settings, {strict:true});
    return {revision,settings,entries};
  }

  function invalidPublicCatalog() { return new Error("The public cookbook has an invalid format."); }

  function neonRecipeMap(recipes, entries) {
    validatePublicCatalog({recipes,settings:{},assets:[]});
    const versions = new Map(entries.map(({id,version}) => [id,version]));
    const byId = new Map(recipes.map(recipe => [recipe.id,recipe]));
    if (recipes.length !== entries.length || recipes.length !== byId.size || recipes.some(recipe =>
      !versions.has(recipe.id) || typeof recipe.title !== "string" || !recipe.title.trim() || !validCatalogVersion(recipe.contentVersion) ||
      (recipe.version === undefined ? recipe.contentVersion : recipe.version) !== versions.get(recipe.id) ||
      ["ratings","myRating","pendingRevision","saveReceipts"].some(field => Object.hasOwn(recipe,field)))) throw invalidPublicCatalog();
    return byId;
  }

  function cachedNeonCatalog() {
    const origin = backend();
    const current = neonCatalogCache?.origin === origin ? neonCatalogCache.catalog : null;
    try {
      const raw = localStorage.getItem(NEON_CATALOG_KEY);
      if (current && raw === neonCatalogStorageValue) return current;
      neonCatalogStorageValue = raw;
      const saved = JSON.parse(raw);
      if (saved?.origin !== origin) return current;
      const {revision,settings,entries} = validateNeonManifest(saved);
      neonRecipeMap(saved.recipes,entries);
      const needsManifest = saved.needsManifest === true;
      const changesSupported = saved.changesSupported === true;
      if (current && BigInt(current.catalogRevision) > BigInt(revision)) return current;
      if (current?.catalogRevision === revision && (current.needsManifest ||
        (!needsManifest && Boolean(current.changesSupported) === changesSupported))) return current;
      const catalog = {recipes:saved.recipes,settings,entries,catalogRevision:revision,assets:[],needsManifest,changesSupported};
      neonCatalogCache = {origin,catalog};
      return catalog;
    } catch { return current; }
  }

  function storeNeonCatalog(catalog) {
    const origin = backend();
    const {recipes,settings,entries,catalogRevision,needsManifest,changesSupported} = catalog;
    neonCatalogCache = {origin,catalog};
    try {
      const raw = JSON.stringify({origin,revision:catalogRevision,settings,entries,recipes,
        ...(needsManifest && {needsManifest}),...(changesSupported && {changesSupported})});
      localStorage.setItem(NEON_CATALOG_KEY, raw);
      neonCatalogStorageValue = raw;
    }
    catch { /* The full result is still usable in the active tab. */ }
  }

  function cachedNeonCatalogAt(revision) {
    if (!neonMode()) return null;
    const cached = cachedNeonCatalog();
    return cached && cached.catalogRevision === revision && !cached.needsManifest ? cached : null;
  }

  function readNeonValidation() {
    try { return localStorage.getItem(NEON_VALIDATION_KEY); }
    catch { return null; }
  }

  function freshNeonCatalog(catalog) {
    if (!catalog || catalog.needsManifest) return false;
    try {
      const validation = JSON.parse(readNeonValidation());
      if (validation?.origin !== backend() || validation.revision !== catalog.catalogRevision) return false;
      if (!Number.isFinite(validation.checkedAt)) return false;
      const age = Date.now() - validation.checkedAt;
      return age >= 0 && age < NEON_CATALOG_FRESH_MS;
    } catch { return false; }
  }

  function markNeonCatalogChecked(catalog, previousValidation) {
    try {
      // Another tab can invalidate this revision while the request is in flight.
      if (readNeonValidation() !== previousValidation) return;
      localStorage.setItem(NEON_VALIDATION_KEY, JSON.stringify({
        origin:backend(),revision:catalog.catalogRevision,checkedAt:Date.now()
      }));
    } catch { /* The snapshot is still usable when browser storage is blocked. */ }
  }

  function confirmCachedNeonCatalog(overlay, previousValidation) {
    const cached = cachedNeonCatalogAt(overlay?.catalogRevision);
    if (cached) markNeonCatalogChecked(cached, previousValidation);
  }

  function invalidateNeonCatalog() {
    if (!neonMode()) return;
    neonCatalogMutation++;
    try {
      localStorage.setItem(NEON_VALIDATION_KEY, JSON.stringify({origin:backend(),invalidated:Math.random()}));
    } catch { /* Other tabs may have to use their existing freshness window. */ }
  }

  function rememberNeonRecipe(result) {
    if (!neonMode()) return;
    const {author,creatorSub,myRating,ratings,saveReceipts,...receipt} = result;
    const recipe = {...receipt,canModify:false};
    const version = recipe.version === undefined ? recipe.contentVersion : recipe.version;
    if (!validCatalogVersion(version) || recipe.pending) return;
    try { neonRecipeMap([recipe],[{id:recipe.id,version}]); }
    catch { return; }
    invalidateNeonCatalog();
    const previous = neonRecipeReceipts.get(recipe.id);
    if (previous && BigInt(previous.version) > BigInt(version)) return;
    neonRecipeReceipts.delete(recipe.id);
    neonRecipeReceipts.set(recipe.id,{origin:backend(),version,recipe});
    if (neonRecipeReceipts.size > NEON_RECENT_RECIPE_LIMIT) neonRecipeReceipts.delete(neonRecipeReceipts.keys().next().value);
  }

  function applyNeonCatalogChanges(cached, changes) {
    const {revision,recipes,ratings,removed,settings=cached.settings} = changes;
    if (changes.unchanged === true && revision === cached.catalogRevision) return cached;
    if (!validCatalogVersion(revision) || BigInt(revision) <= BigInt(cached.catalogRevision) ||
        !Array.isArray(recipes) || !Array.isArray(ratings) || !Array.isArray(removed)) throw invalidPublicCatalog();
    if (settings !== cached.settings) CookbookSettings.normalize(settings, {strict:true});

    const since = BigInt(cached.catalogRevision), through = BigInt(revision);
    const changedVersion = version => validCatalogVersion(version) && BigInt(version) > since && BigInt(version) <= through;
    const entries = recipes.map(recipe => ({id:recipe?.id,version:recipe?.version}));
    if (!entries.every(({version}) => changedVersion(version))) throw invalidPublicCatalog();
    const changesById = neonRecipeMap(recipes, entries);
    const updated = new Map(cached.recipes.map(recipe => [recipe.id,recipe]));
    for (const [id,recipe] of changesById) {
      if (BigInt(recipe.contentVersion) > BigInt(recipe.version)) throw invalidPublicCatalog();
      updated.set(id,recipe);
    }
    const seen = new Set(changesById.keys());
    for (const patch of ratings) {
      const {id,version,contentVersion,rating,ratingCount} = patch || {};
      const previous = updated.get(id);
      if (!previous || seen.has(id) || !changedVersion(version) || previous.contentVersion !== contentVersion ||
          (rating !== undefined && (!Number.isFinite(rating) || rating < 0 || rating > 5)) ||
          (ratingCount !== undefined && (!Number.isSafeInteger(ratingCount) || ratingCount < 1))) throw invalidPublicCatalog();
      const {rating:oldRating,ratingCount:oldRatingCount,...content} = previous;
      updated.set(id,{...content,version,...(rating !== undefined && {rating}),...(ratingCount !== undefined && {ratingCount})});
      seen.add(id);
    }
    for (const id of removed) {
      if (typeof id !== "string" || !id || seen.has(id)) throw invalidPublicCatalog();
      updated.delete(id);
      seen.add(id);
    }
    const updatedRecipes = [...updated.values()];
    const updatedEntries = updatedRecipes.map(({id,version,contentVersion}) => ({id,version:version ?? contentVersion}));
    return {...cached,settings,catalogRevision:revision,recipes:updatedRecipes,entries:updatedEntries};
  }

  async function loadNeonCatalogChanges(cached) {
    let changes;
    try { changes = await request(`/api/catalog/changes?since=${cached.catalogRevision}`, {timeout:30000}); }
    catch (error) {
      // Older Function revisions may route an unknown public request through sign-in.
      if ([401,404,405].includes(error.status) || error.reason === "signInUnavailable") return null;
      throw error;
    }
    if (!changes || !validCatalogVersion(changes.revision)) throw invalidPublicCatalog();
    return changes.reset === true ? null : applyNeonCatalogChanges(cached, changes);
  }

  async function revalidateNeonCatalog() {
    for (let attempt = 0; attempt < 2; attempt++) {
      const cached = cachedNeonCatalog();
      const mutation = neonCatalogMutation;
      const validation = readNeonValidation();
      const requestedRevision = attempt === 0 && !cached?.needsManifest ? cached?.catalogRevision : undefined;
      let catalog = requestedRevision && cached.changesSupported ? await loadNeonCatalogChanges(cached) : null;
      if (mutation !== neonCatalogMutation) continue;
      if (!catalog) {
        try { catalog = await loadNeonManifest(cached, requestedRevision); }
        catch (error) {
          if (error.reason === "catalogChanged" && attempt === 0) continue;
          throw error;
        }
      }
      if (!catalog || mutation !== neonCatalogMutation) continue;
      const latest = cachedNeonCatalog();
      if (latest && latest !== cached && BigInt(latest.catalogRevision) >= BigInt(catalog.catalogRevision)) {
        if (!latest.needsManifest) return latest;
        continue;
      }
      if (catalog !== cached) storeNeonCatalog(catalog);
      markNeonCatalogChecked(catalog, validation);
      for (const [id,receipt] of neonRecipeReceipts) {
        if (BigInt(receipt.version) <= BigInt(catalog.catalogRevision)) neonRecipeReceipts.delete(id);
      }
      return catalog;
    }
    throw invalidPublicCatalog();
  }

  async function loadNeonManifest(cached, requestedRevision) {
    const query = new URLSearchParams({changes:"1"});
    if (requestedRevision) query.set("revision",requestedRevision);
    else if (!cached) query.set("includeRecipes","1");
    const manifest = await request(`/api/catalog/manifest?${query}`, {timeout:30000});
    const changesSupported = manifest?.changesSupported === true;
    if (manifest?.unchanged === true) {
      if (!requestedRevision || manifest.revision !== requestedRevision) return null;
      return Boolean(cached.changesSupported) === changesSupported ? cached : {...cached,changesSupported};
    }
    const {revision,settings,entries} = validateNeonManifest(manifest);
    const updated = manifest.recipes === undefined ? await loadNeonRecipeBatch(manifest, cached) : neonRecipeMap(manifest.recipes,entries);
    return {settings,entries,catalogRevision:revision,assets:[],changesSupported,recipes:entries.map(({id}) => updated.get(id))};
  }

  async function loadNeonRecipeBatch({revision,entries,batchContentType}, cached) {
    const versions = new Map(cached?.entries.map(({id,version}) => [id,version]));
    const updated = new Map(cached?.recipes.map(recipe => [recipe.id,recipe]));
    const origin = backend();
    const missing = entries.filter(({id,version}) => {
      if (versions.get(id) === version) return false;
      const receipt = neonRecipeReceipts.get(id);
      if (receipt?.origin !== origin || receipt.version !== version) return true;
      updated.set(id,receipt.recipe);
      return false;
    });
    const contentType = batchContentType === "text/plain" ? "text/plain" : "application/json";
    for (let offset = 0; offset < missing.length; offset += NEON_BATCH_LIMIT) {
      const wanted = missing.slice(offset,offset+NEON_BATCH_LIMIT);
      const batch = await request("/api/catalog/batch", {method:"POST",contentType,timeout:30000,
        body:{revision,ids:wanted.map(({id}) => id)}});
      if (batch?.revision !== revision) throw invalidPublicCatalog();
      for (const [id,recipe] of neonRecipeMap(batch.recipes, wanted)) updated.set(id,recipe);
    }
    return updated;
  }

  async function confirmPublicRemoval(id) {
    // A request already in flight could have started before the removal.
    const catalog = await revalidatePublicCatalog();
    return !catalog.recipes.some(recipe => recipe.id === id);
  }

  function forgetPublicRecipe(id) {
    const catalog = cachedPublicCatalog();
    if (neonMode()) {
      invalidateNeonCatalog();
      neonRecipeReceipts.delete(id);
      if (catalog?.recipes.some(recipe => recipe.id === id)) {
        storeNeonCatalog({...catalog,recipes:catalog.recipes.filter(recipe => recipe.id !== id),
          entries:catalog.entries.filter(entry => entry.id !== id),needsManifest:true});
      }
      return;
    }
    if (!catalog?.recipes.some(recipe => recipe.id === id)) return;
    cachePublicCatalog({settings:catalog.settings,
      recipes:catalog.recipes.filter(recipe => recipe.id !== id),
      assets:catalog.assets.filter(asset => asset.recipeId !== id)});
  }

  function readVisitor() {
    try { return JSON.parse(localStorage.getItem(VISITOR_KEY)); }
    catch { return null; }
  }

  function getVisitor() {
    const saved = readVisitor();
    if (typeof saved?.id === "string" && saved.id.length === 36 && VISITOR_ID.test(saved.id)) return saved;
    const visitor = {id:crypto.randomUUID()};
    localStorage.setItem(VISITOR_KEY, JSON.stringify(visitor));
    return visitor;
  }

  async function registerVisit() {
    try {
      const target = neonMode() ? backend() : scriptURL();
      const locks = window.navigator?.locks;
      // Share the initial ID across tabs and let the server deduplicate concurrent requests.
      const visitor = locks ? await locks.request(VISITOR_KEY, getVisitor) : getVisitor();
      if (visitor.recordedFor === target) return;
      const body = {visitorId:visitor.id};
      const result = neonMode() ? await request("/api/visitors", {method:"POST",body,timeout:15000})
        : await scriptRequest("recordVisitor", body, {timeout:15000});
      if (result?.recorded === true && readVisitor()?.id === visitor.id) {
        localStorage.setItem(VISITOR_KEY, JSON.stringify({...visitor, recordedFor:target}));
      }
    } catch { /* Recording a visit is optional and will retry on a subsequent load. */ }
  }

  function recordVisit() {
    if (appsScriptMode() || neonMode()) visitRegistration ??= registerVisit();
    return visitRegistration;
  }

  async function loadVisitorStats(session) {
    await visitRegistration;
    const stats = neonMode() ? await request("/api/visitors", {token:session.token}) : await contributorRequest("visitorStats", session);
    if (!Number.isSafeInteger(stats?.uniqueVisitors) || stats.uniqueVisitors < 0) {
      throw new Error("The cookbook returned an invalid visitor count.");
    }
    return stats;
  }

  async function loadPublicPhoto({recipeId,name,key}) {
    const address = new URL(location.pathname, location.origin);
    address.searchParams.set("public-recipe-photo-v2", key);
    let cache;
    try {
      cache = await window.caches?.open("lecoookboook.public-recipe-photos.v1");
      const hit = await cache?.match(address.href);
      if (hit) return await hit.blob();
    } catch { /* Private browsing can disable the photo cache. */ }

    // Let recipes reach the page before requesting photos that need the network.
    if (publicCatalogLoad) await publicCatalogLoad.catch(() => null);
    const photo = await scriptRequest("publicImage", {recipeId,name,key}, {binary:true,timeout:20000});
    if (cache && photo.size <= 2 * 1024 * 1024) void cachePublicPhoto(cache,address.href,photo);
    return photo;
  }

  async function cachePublicPhoto(cache,address,photo) {
    try {
      await cache.put(address, new Response(photo));
      const keys = await cache.keys();
      await Promise.all(keys.slice(0, Math.max(0, keys.length - 40)).map(key => cache.delete(key)));
    } catch { /* The requested photo can be displayed without caching it. */ }
  }

  function responseError(status, detail) {
    const error = new Error(detail.message || `The cookbook server returned ${status}. Try again.`);
    return Object.assign(error, {status, reason:detail.reason, savedRecipe:detail.savedRecipe, recipeSaved:Boolean(detail.savedRecipe)});
  }

  async function scriptRequest(action, fields, {binary=false,timeout=90000}={}) {
    const removing = action === "remove";
    const unconfirmed = removing ? "recipeRemovalUnconfirmed"
      : action === "create" || action === "update" ? "recipeSaveUnconfirmed" : undefined;
    const recipeWrite = Boolean(unconfirmed);
    const controller = recipeWrite ? new AbortController() : null;
    const signal = controller?.signal ?? AbortSignal.timeout(timeout);
    const deadline = Date.now() + timeout;
    const abortWhenOverdue = () => {
      if (Date.now() >= deadline) controller.abort();
    };
    let timer;
    if (recipeWrite) {
      timer = setTimeout(() => controller.abort(), timeout);
      // The active-time timeout can pause while the phone or browser tab is suspended.
      window.addEventListener("pageshow", abortWhenOverdue);
      document.addEventListener("visibilitychange", abortWhenOverdue);
    }
    try {
      // A simple POST can follow the ContentService redirect without cookies or a preflight.
      const response = await fetch(scriptURL(), {
        method:"POST", headers:{"Content-Type":"text/plain;charset=UTF-8"},
        body:JSON.stringify({action,...fields}), credentials:"omit", redirect:"follow", cache:"no-store", signal
      });
      if (!response.ok) {
        const reason = response.status >= 500 ? unconfirmed : undefined;
        throw responseError(response.status, {reason});
      }
      const result = await response.json().catch(() => {
        const error = new Error("Apps Script did not return cookbook data. Check the deployment and try again.");
        if (unconfirmed) error.reason = unconfirmed;
        throw error;
      });
      if (result?.ok !== true) throw responseError(result?.status || 500, result || {});
      if (!binary) return result.data;
      const {mimeType,base64} = result.data || {};
      if (!/^image\/(?:png|jpeg|webp|gif|avif)$/.test(mimeType || "") || typeof base64 !== "string") {
        throw new Error("Apps Script did not return a supported image.");
      }
      return new Blob([Uint8Array.from(atob(base64), character => character.charCodeAt(0))], {type:mimeType});
    } catch (error) {
      if (signal.aborted) {
        const message = removing ? "The cookbook took too long to confirm this removal."
          : action === "confirmSave" ? "The cookbook took too long to check this save."
          : timeout < 90000 ? "The public cookbook took too long to respond."
          : "Apps Script took too long to respond. Check whether your change was saved before retrying.";
        throw Object.assign(new Error(message), {reason:removing ? unconfirmed : "driveRequestTimeout"});
      }
      if (error instanceof TypeError) {
        const unavailable = new Error("Could not reach Apps Script. Check your connection and try again.");
        if (unconfirmed) unavailable.reason = unconfirmed;
        throw unavailable;
      }
      throw error;
    } finally {
      if (recipeWrite) {
        clearTimeout(timer);
        window.removeEventListener("pageshow", abortWhenOverdue);
        document.removeEventListener("visibilitychange", abortWhenOverdue);
      }
    }
  }

  function routeScriptRequest(path, {token, method, body, binary, timeout, saveId}) {
    const send = (action, fields) => scriptRequest(action, {token,...fields}, {binary,timeout});
    if (path === "/auth/exchange") return scriptRequest("exchange", body);
    if (path === "/auth/logout") return send("logout");
    if (path === "/api/cookbook") return token ? send("list") : loadPublicCatalog();
    if (!token) throw responseError(401, {reason:"sessionRequired", message:"Sign in to change the cookbook."});
    if (path === "/api/preferences") return method === "PUT" ? send("savePreferences", body) : send("getPreferences");
    if (path === "/api/settings") return method === "PUT" ? send("settings", body) : send("getSettings");
    if (path === "/api/recipes" && method === "POST") return send("create", {recipe:body,saveId});
    const {pathname,searchParams} = new URL(path,"https://cookbook.invalid");
    const name = searchParams.get("name");
    if (pathname === "/api/background") return send("background", {name});
    const recipe = /^\/api\/recipes\/([^/]+)(?:\/(image|rating|publish|save-status))?$/.exec(pathname);
    if (!recipe) throw new Error("Unknown Apps Script cookbook action.");
    const id = decodeURIComponent(recipe[1]);
    if (recipe[2] === "image") return send("image", {id,name});
    if (recipe[2] === "rating") return send("rate", {id,rating:body.rating});
    if (recipe[2] === "publish") return send("publish", {id,revision:body.revision});
    if (recipe[2] === "save-status") return send("confirmSave", {id,saveId:searchParams.get("saveId")});
    return method === "DELETE" ? send("remove", {id,pendingRevision:body?.pendingRevision}) : send("update", {id,recipe:body,saveId});
  }

  async function request(path, {token, method="GET", body, binary=false, timeout=90000, saveId, contentType="application/json"}={}) {
    if (appsScriptMode()) return routeScriptRequest(path, {token,method,body,binary,timeout,saveId});
    const neonWrite = neonMode() && saveId;
    if (neonWrite) body = {...body,saveId};
    const url = endpoint(path);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url, {
        method, credentials:"omit", cache:"no-store", redirect:"error", signal:controller.signal,
        headers:{...(token?{Authorization:`Bearer ${token}`} : {}), ...(body?{"Content-Type":contentType} : {})},
        ...(body?{body:JSON.stringify(body)} : {})
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        if (neonWrite && response.status >= 500 && !detail.reason) detail.reason = "cookbookUnavailable";
        throw responseError(response.status, detail);
      }
      if (response.status === 204) return;
      return await (binary ? response.blob() : response.json());
    } catch (error) {
      if (controller.signal.aborted) throw Object.assign(new Error("The cookbook server took too long to respond. Check whether your change was saved before retrying."), {reason:"driveRequestTimeout"});
      if (neonWrite && error?.name === "SyntaxError") {
        const reason = method === "DELETE" ? "recipeRemovalUnconfirmed" : "recipeSaveUnconfirmed";
        throw Object.assign(new Error("The cookbook server did not confirm the change."), {reason});
      }
      if (error instanceof TypeError) throw Object.assign(new Error("Could not reach the cookbook server. Check your connection and try again."),
        neonMode() ? {reason:"cookbookUnavailable"} : {});
      throw error;
    } finally { clearTimeout(timer); }
  }

  function validSession(session) {
    return TOKEN.test(session?.token || "") && Number.isFinite(session.expiresAt) &&
      ["reader", "writer", "admin"].includes(session.actor?.role) && typeof session.actor.email === "string";
  }

  function rememberSession(session) {
    if (!validSession(session) || session.expiresAt <= Date.now()) {
      throw new Error("The cookbook server did not establish a sign-in session. Try again.");
    }
    const saved = {...session, origin:sessionBackend()};
    try {
      const {key, storage} = sessionSlot();
      storage.setItem(key, JSON.stringify(saved));
    }
    catch { /* The active tab can still use the in-memory session. */ }
    return saved;
  }

  async function exchange(handoff, {bootstrap=false} = {}) {
    const body = bootstrap ? {...handoff, bootstrap:true} : handoff;
    const validation = bootstrap && neonMode() ? readNeonValidation() : null;
    const {preferences, overlay, ...session} = await request("/auth/exchange", {method:"POST", body});
    const authorization = rememberSession(session);
    if (bootstrap && neonMode()) confirmCachedNeonCatalog(overlay, validation);
    return bootstrap ? {authorization, preferences, overlay} : authorization;
  }

  async function contributorRequest(action, session, fields={}) {
    if (!appsScriptMode() && !neonMode()) throw responseError(403, {reason:"contributionsUnavailable", message:"Contributor management is unavailable."});
    if (!validSession(session) || session.expiresAt <= Date.now()) {
      throw responseError(401, {reason:"sessionExpired", message:"Sign in to the cookbook again to continue."});
    }
    const token = session.token;
    if (!neonMode()) return scriptRequest(action, {...fields,token});
    if (action === "contributors") return request("/api/contributors", {token});
    if (action === "addContributor") return request("/api/contributors", {token,method:"POST",body:fields});
    if (action === "removeContributor") return request(`/api/contributors/${encodeURIComponent(fields.id)}`, {token,method:"DELETE"});
    throw new Error("Unknown cookbook contributor action.");
  }

  async function restoreContributor(session) {
    const neon = neonMode();
    const validation = neon ? readNeonValidation() : null;
    const {actor, preferences, overlay} = neon
      ? await request("/api/session?bootstrap=1", {token:session.token})
      : await contributorRequest("session", session, {bootstrap:true});
    const updated = {...session, actor};
    if (!validSession(updated) || typeof actor.sub !== "string" || (session.actor.sub && actor.sub !== session.actor.sub)) {
      throw new Error("The cookbook did not return this Google account. Sign in again to continue.");
    }
    const authorization = load()?.token === session.token ? rememberSession(updated) : updated;
    if (neon) confirmCachedNeonCatalog(overlay, validation);
    return {authorization, preferences, overlay};
  }

  async function logout(token) {
    clear(token);
    if (token) await request("/auth/logout", {token, method:"POST"});
  }

  return {start, takeHandoff, load, clear, exchange, endpoint, request, logout, cachedPublicCatalog, loadPublicCatalog, loadPublicPhoto,
    cachedNeonCatalogAt, invalidateNeonCatalog, confirmPublicRemoval, forgetPublicRecipe, rememberNeonRecipe,
    recordVisit, loadVisitorStats, contributorRequest, restoreContributor};
})();
