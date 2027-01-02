const CookbookConnection = (() => {
  const HANDOFF_KEY = "lecoookboook.google-handoff.v1";
  const NEON_SESSION_KEY = "lecoookboook.neon-session.v1";
  const ST_LUCIA_ACCOUNT_KEY = "lecoookboook.st-lucia.account.v1";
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

  function backend() {
    const url = new URL(window.LECOOOKBOOOK_CONFIG?.neonBackendUrl);
    const local = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if ((!local && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) {
      throw new Error("The cookbook sign-in server URL is invalid.");
    }
    return url.origin + url.pathname.replace(/\/+$/, "");
  }

  function base64url(bytes) {
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function route(hash) {
    return typeof hash === "string" && hash.startsWith("#/") ? hash : "#/";
  }

  async function start() {
    const target = backend();
    if (!window.isSecureContext || !crypto.subtle) throw new Error("Open the hosted HTTPS cookbook to sign in with Google.");
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const challenge = base64url(new Uint8Array(digest));
    const pending = {verifier, route:route(location.hash), target};
    try { sessionStorage.setItem(HANDOFF_KEY, JSON.stringify(pending)); }
    catch { throw new Error("Safari could not keep this sign-in attempt. Allow site storage and try again in this tab."); }
    location.assign(`${target}/auth/start?${new URLSearchParams({challenge})}`);
  }

  function takeHandoff() {
    const response = new URLSearchParams(location.hash.slice(1));
    if (!response.has("auth") && !response.has("auth_error")) return null;
    let pending;
    try {
      pending = JSON.parse(sessionStorage.getItem(HANDOFF_KEY));
      sessionStorage.removeItem(HANDOFF_KEY);
    } catch { /* Remove the one-time callback from the address bar even without storage. */ }
    history.replaceState(history.state, "", route(pending?.route));
    if (response.has("auth_error")) return {error:errors[response.get("auth_error")] || errors.unavailable};
    const code = response.get("auth");
    if (!TOKEN.test(pending?.verifier || "") || !TOKEN.test(code || "") || pending.target !== backend()) {
      return {error:errors.invalid_state};
    }
    return {code, verifier:pending.verifier};
  }

  function accountStorage(guest) {
    return guest ? {storage:sessionStorage,key:ST_LUCIA_ACCOUNT_KEY}
      : {storage:localStorage,key:NEON_SESSION_KEY};
  }

  function loadAccount(guest) {
    try {
      const {storage,key} = accountStorage(guest);
      const saved = JSON.parse(storage.getItem(key));
      if (saved?.origin !== backend() || !validSession(saved)) return null;
      if (saved.expiresAt <= Date.now()) {
        storage.removeItem(key);
        return null;
      }
      return saved;
    } catch { return null; }
  }

  function clearAccount(token, guest) {
    if (token && loadAccount(guest)?.token !== token) return;
    try {
      const {storage,key} = accountStorage(guest);
      storage.removeItem(key);
    }
    catch { /* The active tab can still clear its in-memory session. */ }
  }

  const load = () => loadAccount(false);
  const clear = token => clearAccount(token,false);
  const loadStLuciaAccount = () => loadAccount(true);
  const clearStLuciaAccount = token => clearAccount(token,true);

  function endpoint(path) {
    return `${backend()}${path}`;
  }

  async function loadStLucia(since = null) {
    const query = since ? `?since=${encodeURIComponent(since)}` : "";
    const {revision, recipes, unchanged} = await request("/api/guest/st-lucia" + query, {timeout:30000}) ?? {};
    if (revision !== undefined && (typeof revision !== "string" || !/^[\w-]{1,128}$/.test(revision))) {
      throw invalidPublicCatalog();
    }
    if (unchanged === true) {
      if (!since || revision !== since || recipes !== undefined) throw invalidPublicCatalog();
      return {revision, unchanged:true};
    }
    if (!Array.isArray(recipes) || recipes.some(recipe => !validCatalogVersion(recipe?.version ?? recipe?.contentVersion))) {
      throw invalidPublicCatalog();
    }
    neonRecipeMap(recipes,recipes.map(recipe => ({id:recipe.id,version:recipe.version ?? recipe.contentVersion})));
    return {revision:revision ?? null, recipes};
  }

  const stLuciaAdminPath = "/api/admin/st-lucia";

  async function loadStLuciaAdmin(session) {
    const {recipeIds, enabledRecipeIds} = await request(stLuciaAdminPath, {token:session.token}) ?? {};
    const validIds = ids => Array.isArray(ids) && ids.every(id => typeof id === "string" && id);
    const enabled = validIds(enabledRecipeIds) && new Set(enabledRecipeIds);
    if (!enabled || !validIds(recipeIds) || recipeIds.some(id => !enabled.has(id))) {
      throw new Error("The cookbook server did not return valid St Lucia settings.");
    }
    return {recipeIds, enabledRecipeIds};
  }

  async function setStLuciaRecipe(session, id, enabled) {
    const result = await request(`${stLuciaAdminPath}/recipes/${encodeURIComponent(id)}`,
      {token:session.token,method:"PUT",body:{enabled}});
    if (typeof enabled !== "boolean" || result?.enabled !== enabled ||
        typeof result.visible !== "boolean" || (result.visible && !enabled)) {
      throw new Error("The cookbook server did not confirm the St Lucia tag.");
    }
    return {enabled, visible:result.visible};
  }

  function stLuciaUrl() {
    return new URL("stLucia", document.baseURI).href;
  }

  function cookbookUrl() {
    return new URL(".", document.baseURI).href;
  }

  async function cookbookQrCode(shareUrl) {
    const {qrcode} = await import("../vendor/qrcode-generator-2.0.4/qrcode.mjs");
    const code = qrcode(0,"M");
    code.addData(shareUrl);
    code.make();

    const cellSize = 8;
    const margin = 4 * cellSize;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = code.getModuleCount() * cellSize + 2 * margin;
    const context = canvas.getContext("2d");
    context.fillStyle = "white";
    context.fillRect(0,0,canvas.width,canvas.height);
    context.translate(margin,margin);
    code.renderTo2dContext(context,cellSize);
    return canvas.toDataURL("image/png");
  }

  function loadPublicCatalog({force=false} = {}) {
    if (publicCatalogLoad) return publicCatalogLoad;
    if (!force) {
      const cached = cachedPublicCatalog();
      if (freshNeonCatalog(cached)) return Promise.resolve(cached);
    }
    publicCatalogLoad = revalidateNeonCatalog().finally(() => { publicCatalogLoad = null; });
    return publicCatalogLoad;
  }

  function validCatalogVersion(value) {
    return typeof value === "string" && /^[1-9]\d{0,18}$/.test(value);
  }

  function validateNeonManifest(manifest) {
    const {revision,entries} = manifest || {};
    if (!validCatalogVersion(revision) || !Array.isArray(entries) || entries.some(entry =>
      typeof entry?.id !== "string" || !entry.id || !validCatalogVersion(entry.version)) ||
      new Set(entries.map(entry => entry.id)).size !== entries.length) throw invalidPublicCatalog();
    return {revision,entries};
  }

  function invalidPublicCatalog() { return new Error("The public cookbook has an invalid format."); }

  function neonRecipeMap(recipes, entries) {
    if (!Array.isArray(recipes) || recipes.some(recipe => typeof recipe?.id !== "string" ||
      recipe.pending || recipe.ghosted === true || recipe.canModify !== false ||
      ["author","createdAt","creatorSub","isOwner","ratings","myRating","pendingRevision","saveReceipts"].some(field => Object.hasOwn(recipe,field)))) {
      throw invalidPublicCatalog();
    }
    const versions = new Map(entries.map(({id,version}) => [id,version]));
    const byId = new Map(recipes.map(recipe => [recipe.id,recipe]));
    if (recipes.length !== entries.length || recipes.length !== byId.size || recipes.some(recipe =>
      !versions.has(recipe.id) || typeof recipe.title !== "string" || !recipe.title.trim() || !validCatalogVersion(recipe.contentVersion) ||
      (recipe.version === undefined ? recipe.contentVersion : recipe.version) !== versions.get(recipe.id))) throw invalidPublicCatalog();
    return byId;
  }

  function cachedPublicCatalog() {
    const origin = backend();
    const current = neonCatalogCache?.origin === origin ? neonCatalogCache.catalog : null;
    try {
      const raw = localStorage.getItem(NEON_CATALOG_KEY);
      if (current && raw === neonCatalogStorageValue) return current;
      neonCatalogStorageValue = raw;
      const saved = JSON.parse(raw);
      if (saved?.origin !== origin) return current;
      const {revision,entries} = validateNeonManifest(saved);
      neonRecipeMap(saved.recipes,entries);
      const needsManifest = saved.needsManifest === true;
      const changesSupported = saved.changesSupported === true;
      if (current && BigInt(current.catalogRevision) > BigInt(revision)) return current;
      if (current?.catalogRevision === revision && (current.needsManifest ||
        (!needsManifest && Boolean(current.changesSupported) === changesSupported))) return current;
      const catalog = {recipes:saved.recipes,entries,catalogRevision:revision,needsManifest,changesSupported};
      neonCatalogCache = {origin,catalog};
      return catalog;
    } catch { return current; }
  }

  function storeNeonCatalog(catalog) {
    const origin = backend();
    const {recipes,entries,catalogRevision,needsManifest,changesSupported} = catalog;
    neonCatalogCache = {origin,catalog};
    try {
      const raw = JSON.stringify({origin,revision:catalogRevision,entries,recipes,
        ...(needsManifest && {needsManifest}),...(changesSupported && {changesSupported})});
      localStorage.setItem(NEON_CATALOG_KEY, raw);
      neonCatalogStorageValue = raw;
    }
    catch { /* The full result is still usable in the active tab. */ }
  }

  function cachedNeonCatalogAt(revision) {
    const cached = cachedPublicCatalog();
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
    neonCatalogMutation++;
    try {
      localStorage.setItem(NEON_VALIDATION_KEY, JSON.stringify({origin:backend(),invalidated:Math.random()}));
    } catch { /* Other tabs may have to use their existing freshness window. */ }
  }

  function rememberNeonRecipe(result) {
    const {author,createdAt,creatorSub,isOwner,myRating,ratings,saveReceipts,...receipt} = result;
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
    const {revision,recipes,ratings,removed} = changes;
    if (changes.unchanged === true && revision === cached.catalogRevision) return cached;
    if (!validCatalogVersion(revision) || BigInt(revision) <= BigInt(cached.catalogRevision) ||
        !Array.isArray(recipes) || !Array.isArray(ratings) || !Array.isArray(removed)) throw invalidPublicCatalog();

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
    return {...cached,catalogRevision:revision,recipes:updatedRecipes,entries:updatedEntries};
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
      const cached = cachedPublicCatalog();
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
      const latest = cachedPublicCatalog();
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
    const {revision,entries} = validateNeonManifest(manifest);
    const updated = manifest.recipes === undefined ? await loadNeonRecipeBatch(manifest, cached) : neonRecipeMap(manifest.recipes,entries);
    return {entries,catalogRevision:revision,changesSupported,recipes:entries.map(({id}) => updated.get(id))};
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

  function forgetPublicRecipe(id) {
    const catalog = cachedPublicCatalog();
    invalidateNeonCatalog();
    neonRecipeReceipts.delete(id);
    if (catalog?.recipes.some(recipe => recipe.id === id)) {
      storeNeonCatalog({...catalog,recipes:catalog.recipes.filter(recipe => recipe.id !== id),
        entries:catalog.entries.filter(entry => entry.id !== id),needsManifest:true});
    }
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
      backend();
      const locks = window.navigator?.locks;
      // Share the initial ID across tabs and let the server deduplicate concurrent requests.
      const visitor = locks ? await locks.request(VISITOR_KEY, getVisitor) : getVisitor();
      const body = {visitorId:visitor.id};
      const result = await request("/api/visitors", {method:"POST",body,timeout:15000});
      if (result?.recorded === true && readVisitor()?.id === visitor.id) return;
    } catch { /* Recording a visit is optional and will retry on a subsequent load. */ }
  }

  function recordVisit() {
    if (window.LECOOOKBOOOK_CONFIG?.neonBackendUrl) visitRegistration ??= registerVisit();
    return visitRegistration;
  }

  async function loadVisitorStats(session) {
    await visitRegistration;
    const stats = await request("/api/visitors", {token:session.token});
    const isCount = value => Number.isSafeInteger(value) && value >= 0;
    if (isCount(stats?.visitorCount) && isCount(stats.googleAccountCount) &&
        (stats.recipeAuthorCount === undefined || isCount(stats.recipeAuthorCount))) {
      return stats;
    }

    // Pages can be ahead of the Neon Function. Browser-only counts need the admin sign-in history.
    let visitorCount = stats?.uniqueVisitors;
    if (Array.isArray(stats?.visitors)) {
      if (stats.visitors.some(visitor => typeof visitor?.id !== "string" ||
          Number.isNaN(Date.parse(visitor?.lastVisited)))) {
        throw new Error("The cookbook returned an invalid visitor list.");
      }
      visitorCount = stats.visitors.length;
    }
    if (!isCount(visitorCount)) throw new Error("The cookbook returned invalid visitor totals.");
    const {signInHistory} = await contributorRequest("contributors", session);
    return {visitorCount, googleAccountCount:signInHistory.length};
  }

  async function loadGhostRecipes(session) {
    const result = await request("/api/admin/ghost-recipes", {token:session.token});
    if (!Array.isArray(result?.recipes)) throw new Error("Could not load ghost recipes.");
    return result.recipes;
  }
  async function loadMyGhostRecipes(session) {
    const result = await request("/api/my-ghost-recipes", {token:session.token});
    if (!Array.isArray(result?.recipes)) throw new Error("Could not load your ghosted recipes.");
    return result.recipes;
  }
  async function recordCookedRecipe(session, id) {
    const result = await request(`/api/recipes/${encodeURIComponent(id)}/cooked`, {token:session.token,method:"POST"});
    if (!Number.isSafeInteger(result?.peopleCooked)||result.peopleCooked<1) {
      throw new Error("The cookbook did not return a valid people-cooked count.");
    }
    return result;
  }

  async function loadRecipeCookCount(session, id) {
    const result = await request(`/api/admin/recipes/${encodeURIComponent(id)}/cook-count`, {token:session.token});
    if (!Number.isSafeInteger(result?.peopleCooked)||result.peopleCooked<0) {
      throw new Error("The cookbook did not return a valid people-cooked count.");
    }
    return result;
  }

  async function setRecipeGhosted(session, recipe, ghosted) {
    return request(`/api/admin/ghost-recipes/${encodeURIComponent(recipe.id)}`, {
      token:session.token, method:"PUT", body:{ghosted, contentVersion:recipe.contentVersion}
    });
  }

  function responseError(status, detail) {
    const error = new Error(detail.message || `The cookbook server returned ${status}. Try again.`);
    return Object.assign(error, {status, reason:detail.reason, invalidFields:detail.invalidFields,
      savedRecipe:detail.savedRecipe, recipeSaved:Boolean(detail.savedRecipe)});
  }

  async function request(path, {token, method="GET", body, timeout=90000, saveId, keepalive=false, contentType="application/json"}={}) {
    if (saveId) body = {...body,saveId};
    const url = endpoint(path);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const payload = body && JSON.stringify(body);
      const response = await fetch(url, {
        method, credentials:"omit", cache:"no-store", redirect:"error", signal:controller.signal,
        headers:{...(token?{Authorization:`Bearer ${token}`} : {}), ...(body?{"Content-Type":contentType} : {})},
        ...(payload ? {body:payload} : {}),
        // Keep small, time-sensitive saves alive during navigation.
        ...(keepalive && payload && new TextEncoder().encode(payload).length<=32768 && {keepalive:true})
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        if (saveId && response.status >= 500 && !detail.reason) detail.reason = "cookbookUnavailable";
        throw responseError(response.status, detail);
      }
      if (response.status === 204) return;
      return await response.json();
    } catch (error) {
      if (controller.signal.aborted) throw Object.assign(new Error("The cookbook server took too long to respond. Check whether your change was saved before retrying."), {reason:"cookbookRequestTimeout"});
      if (saveId && error?.name === "SyntaxError") {
        const reason = method === "DELETE" ? "recipeRemovalUnconfirmed" : "recipeSaveUnconfirmed";
        throw Object.assign(new Error("The cookbook server did not confirm the change."), {reason});
      }
      if (error instanceof TypeError) throw Object.assign(new Error("Could not reach the cookbook server. Check your connection and try again."),
        {reason:"cookbookUnavailable"});
      throw error;
    } finally { clearTimeout(timer); }
  }

  function validSession(session) {
    return TOKEN.test(session?.token || "") && Number.isFinite(session.expiresAt) &&
      ["reader", "writer", "admin"].includes(session.actor?.role) && typeof session.actor.email === "string";
  }

  function rememberSession(session, guest = false) {
    if (!validSession(session) || session.expiresAt <= Date.now()) {
      throw new Error("The cookbook server did not establish a sign-in session. Try again.");
    }
    const saved = {...session, origin:backend()};
    try {
      const {storage,key} = accountStorage(guest);
      storage.setItem(key,JSON.stringify(saved));
    }
    catch { /* The active tab can still use the in-memory session. */ }
    return saved;
  }

  async function exchange(handoff, {bootstrap=false, guest=false} = {}) {
    const includeBootstrap = bootstrap && !guest;
    const body = includeBootstrap ? {...handoff, bootstrap:true} : handoff;
    const validation = includeBootstrap ? readNeonValidation() : null;
    const {preferences, overlay, ...session} = await request("/auth/exchange", {method:"POST", body});
    const authorization = rememberSession(session,guest);
    if (includeBootstrap) confirmCachedNeonCatalog(overlay, validation);
    return includeBootstrap ? {authorization, preferences, overlay} : authorization;
  }

  async function contributorRequest(action, session, fields={}) {
    if (!validSession(session) || session.expiresAt <= Date.now()) {
      throw responseError(401, {reason:"sessionExpired", message:"Sign in to the cookbook again to continue."});
    }
    const token = session.token;
    if (action === "contributors") {
      const roster = await request("/api/contributors", {token});
      if (!Array.isArray(roster?.contributors) || !Array.isArray(roster.signInHistory)) {
        throw new Error("Could not load the contributor roster and sign-in history.");
      }
      return roster;
    }
    if (action === "addContributor") return request("/api/contributors", {token,method:"POST",body:fields});
    if (action === "removeContributor") return request(`/api/contributors/${encodeURIComponent(fields.id)}`, {token,method:"DELETE"});
    throw new Error("Unknown cookbook contributor action.");
  }

  async function restoreContributor(session) {
    const validation = readNeonValidation();
    const {actor, preferences, overlay} = await request("/api/session?bootstrap=1", {token:session.token});
    const updated = {...session, actor};
    if (!validSession(updated) || typeof actor.sub !== "string" || (session.actor.sub && actor.sub !== session.actor.sub)) {
      throw responseError(401, {message:"The cookbook did not return this Google account. Sign in again to continue."});
    }
    const authorization = load()?.token === session.token ? rememberSession(updated) : updated;
    confirmCachedNeonCatalog(overlay, validation);
    return {authorization, preferences, overlay};
  }

  async function logout(token, {guest=false} = {}) {
    clearAccount(token,guest);
    if (token) await request("/auth/logout", {token, method:"POST"});
  }

  return {start, takeHandoff, load, clear, exchange, request, logout, cachedPublicCatalog, loadPublicCatalog,
    cachedNeonCatalogAt, invalidateNeonCatalog, forgetPublicRecipe, rememberNeonRecipe,
    recordVisit, loadVisitorStats, contributorRequest, restoreContributor,
    loadStLucia, loadStLuciaAccount, clearStLuciaAccount, loadStLuciaAdmin, loadGhostRecipes, loadMyGhostRecipes, setRecipeGhosted,
    recordCookedRecipe, loadRecipeCookCount,
    setStLuciaRecipe, stLuciaUrl, cookbookUrl, cookbookQrCode};
})();
