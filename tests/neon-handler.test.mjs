import assert from "node:assert/strict";
import {createHash, generateKeyPairSync, randomBytes, sign} from "node:crypto";
import {test} from "node:test";
import {createNeonHandler} from "../neon/handler.mjs";

const frontendURL = "https://cook.example/recipes/";
const frontendOrigin = new URL(frontendURL).origin;
const backendOrigin = "https://cook-api.example";
const googleClientId = "cookbook.apps.googleusercontent.com";
const googleClientSecret = "fixture-secret";
const {privateKey, publicKey} = generateKeyPairSync("rsa", {modulusLength:2048});
const googleKey = {...publicKey.export({format:"jwk"}), alg:"RS256", use:"sig", kid:"cookbook-test"};

function googleToken(nonce, now) {
  const iat = Math.floor(now / 1000);
  const claims = {
    iss:"https://accounts.google.com", aud:googleClientId, nonce, sub:"google-user-42",
    email:"Cook@Gmail.com", email_verified:true, iat, exp:iat + 1800
  };
  const encode = object => Buffer.from(JSON.stringify(object)).toString("base64url");
  const token = `${encode({alg:"RS256", kid:googleKey.kid})}.${encode(claims)}`;
  return `${token}.${sign("RSA-SHA256", Buffer.from(token), privateKey).toString("base64url")}`;
}

function fixture({bootstrapFailure, ...overrides} = {}) {
  let time = Date.now();
  const records = new Map(), contributors = new Set(), calls = [];
  const keyFor = (kind, key) => `${kind}:${key}`;
  const recordFor = (kind, key) => {
    const record = records.get(keyFor(kind, key));
    return record?.expiresAt > time ? record.value : null;
  };
  const store = {
    async putAuthRecord(kind, key, value, expiresAt) { records.set(keyFor(kind, key), {value, expiresAt}); },
    async getAuthRecord(kind, key) { return recordFor(kind, key); },
    async getSessionIdentity(key) {
      const session = recordFor("session", key);
      return session && {identity:session.identity, isContributor:contributors.has(session.identity.sub)};
    },
    async consumeAuthRecord(kind, key) {
      const value = recordFor(kind, key);
      records.delete(keyFor(kind, key));
      return value;
    },
    async deleteAuthRecord(kind, key) { records.delete(keyFor(kind, key)); },
    async isContributor(subject) { return contributors.has(subject); },
    async manifest(knownRevision, {includeRecipes}) {
      calls.push(["manifest"]);
      if (knownRevision === "7") return {revision:"7", unchanged:true};
      return {revision:"7", entries:[{id:"soup",version:"2"}],
        ...(includeRecipes && {recipes:[{id:"soup", version:"2", contentVersion:"2", canModify:false}]})};
    },
    async batch({revision, ids}) {
      calls.push(["batch", ids]);
      if (revision !== "7") throw Object.assign(new Error("Reload the catalog."), {status:409, reason:"catalogChanged"});
      return {revision, recipes:[{id:"soup", canModify:false, contentVersion:"2"}]};
    },
    async changes(since) {
      calls.push(["changes", since]);
      return {revision:"7", recipes:[], ratings:[], removed:["salad"]};
    },
    async stLuciaCatalog(since) {
      calls.push(["stLuciaCatalog", since]);
      const revision = "guest-1";
      if (since === revision) return {revision, unchanged:true};
      return {revision, recipes:[{id:"soup", canModify:false}]};
    },
    async getStLuciaAccess(actor) {
      calls.push(["getStLuciaAccess", actor.role]);
      return {recipeIds:["soup"], enabledRecipeIds:["hidden", "soup"]};
    },
    async setStLuciaRecipe(actor, id, enabled) {
      calls.push(["setStLuciaRecipe", actor.role, id, enabled]);
      return {enabled, visible:false};
    },
    async directGhostRecipe(id, actor) {
      calls.push(["directGhostRecipe", id, actor?.role]);
      if (id !== "soup") return null;
      return {id, ghosted:true, canModify:Boolean(actor), ...(actor && {isOwner:true})};
    },
    async myGhostRecipes(actor) {
      calls.push(["myGhostRecipes", actor.sub]);
      return {recipes:[]};
    },
    async ghostRecipes(actor) {
      calls.push(["ghostRecipes", actor.role]);
      return {recipes:[]};
    },
    async setRecipeGhosted(actor, id, ghosted, contentVersion) {
      calls.push(["setRecipeGhosted", actor.role, id, ghosted, contentVersion]);
      return {id, ghosted, contentVersion:"4"};
    },
    async overlay(actor) {
      calls.push(["overlay", actor.sub]);
      return {catalogRevision:"7", editableIds:[], drafts:[], ratings:{}};
    },
    async getPlanCalendar(actor) {
      calls.push(["calendar",actor.sub]);
      return null;
    },
    async savePlanCalendar(actor,{calendarId}) {
      calls.push(["saveCalendar",actor.sub,calendarId]);
      return calendarId;
    },
    async getPlanningState(actor,collection,slot) {
      calls.push(["planning",actor.sub,collection,slot]);
      return {version:0,state:null};
    },
    async savePlanningState(actor,collection,slot,body) {
      calls.push(["savePlanning",actor.sub,collection,slot,body]);
      return {version:1};
    },
    async getPlans(actor,collection) {
      calls.push(["plans",actor.sub,collection]);
      return {plans:[]};
    },
    async deletePlan(actor,collection,plan) {
      calls.push(["deletePlan",actor.sub,collection,plan]);
      return {deleted:true};
    },
    async savePlan(actor,collection,plan) {
      calls.push(["savePlan",actor.sub,collection,plan]);
      return {plan};
    },
    async getPreferences(actor) {
      calls.push(["preferences", actor.sub]);
      return {preferences:{defaultServings:actor.sub === "google-user-42" ? 4 : 2}};
    },
    async databaseUsage(actor) {
      calls.push(["databaseUsage", actor.role]);
      return {databaseBytes:32 * 1024 ** 2};
    },
    async bootstrap(actor) {
      if (bootstrapFailure) throw bootstrapFailure;
      calls.push(["bootstrap", actor.sub]);
      return {preferences:{preferences:{defaultServings:4}},
        overlay:{catalogRevision:"7", editableIds:[], drafts:[], ratings:{}}};
    },
    async assertRecipeWritable(actor, id, options) {
      calls.push(["check", actor.sub, id, options]);
      if (id !== "soup") throw Object.assign(new Error("Only the recipe author can edit it."), {status:403, reason:"notOwner"});
      return options.saveId === "confirmed_photo_upload" ? {recipe:{id:"soup", contentVersion:"3"}}
        : {requestDigest:"upload:fixture"};
    },
    async createRecipe(actor, recipe, options) {
      calls.push(["create", actor.sub, recipe, options.saveId]);
      return {recipe:{...recipe, contentVersion:"3", canModify:true}};
    },
    async confirmSave(actor, id, saveId) {
      calls.push(["confirmSave", actor.sub, id, saveId]);
      return {recipe:{id, contentVersion:"3", canModify:true}};
    },
    async updateRecipe(actor, id, recipe, options) {
      calls.push(["update", actor.sub, id, recipe, options]);
      return {recipe:{...recipe, id, contentVersion:"3"}};
    }
  };
  function makeHandler(options = {}) {
    return createNeonHandler({
      frontendURL, backendOrigin, googleClientId, googleClientSecret, store, now:() => time,
      async fetchImpl(url, init) {
        if (url === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({keys:[googleKey]});
        assert.equal(url, "https://oauth2.googleapis.com/token");
        assert.equal(init.body.get("redirect_uri"), `${backendOrigin}/auth/callback`);
        calls.push(["google", init.body.get("code")]);
        return Response.json({id_token:googleToken(init.body.get("code"), time)});
      },
      ...overrides, ...options
    });
  }
  return {makeHandler, records, contributors, calls, advance:milliseconds => { time += milliseconds; }};
}

function request(path, {method = "GET", body, token, origin = frontendOrigin, headers} = {}) {
  const requestHeaders = new Headers(headers);
  if (origin) requestHeaders.set("Origin", origin);
  if (token) requestHeaders.set("Authorization", `Bearer ${token}`);
  if (body !== undefined && !requestHeaders.has("Content-Type")) requestHeaders.set("Content-Type", "application/json");
  return new Request(new URL(path, backendOrigin), {
    method, headers:requestHeaders, body:body === undefined ? undefined : JSON.stringify(body)
  });
}

async function handoff(makeHandler) {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const initiated = await makeHandler()(request(`/auth/start?challenge=${challenge}`, {origin:null}));
  assert.equal(initiated.status, 303);
  const google = new URL(initiated.headers.get("location"));
  assert.equal(google.origin, "https://accounts.google.com");
  assert.equal(google.searchParams.get("scope"), "openid email profile");
  const callbackPath = "/auth/callback?" + new URLSearchParams({
    state:google.searchParams.get("state"), code:google.searchParams.get("nonce")
  });
  const callback = await makeHandler()(request(callbackPath, {origin:null}));
  assert.equal(callback.status, 303);
  const location = new URL(callback.headers.get("location"));
  assert.equal(location.origin + location.pathname, frontendURL);
  const code = new URLSearchParams(location.hash.slice(1)).get("auth");
  assert.ok(code);
  return {code, verifier, callbackPath};
}

test("public catalog works without Google credentials and preserves revision conflicts", async () => {
  const {makeHandler} = fixture({googleClientId:"", googleClientSecret:""});
  const handler = makeHandler();
  const manifest = await handler(request("/api/catalog/manifest"));
  assert.equal(manifest.status, 200);
  assert.equal(manifest.headers.get("access-control-allow-origin"), frontendOrigin);
  assert.deepEqual(await manifest.json(), {
    revision:"7", entries:[{id:"soup",version:"2"}], batchContentType:"text/plain"
  });
  const bootstrap = await handler(request("/api/catalog/manifest?includeRecipes=1"));
  assert.deepEqual((await bootstrap.json()).recipes, [{id:"soup", version:"2", contentVersion:"2", canModify:false}]);
  const unchanged = await handler(request("/api/catalog/manifest?revision=7"));
  assert.deepEqual(await unchanged.json(), {revision:"7", unchanged:true});
  const withChanges = await handler(request("/api/catalog/manifest?revision=7&changes=1"));
  assert.deepEqual(await withChanges.json(), {revision:"7", unchanged:true, changesSupported:true});
  const changes = await handler(request("/api/catalog/changes?since=6"));
  assert.deepEqual(await changes.json(), {revision:"7", recipes:[], ratings:[], removed:["salad"]});
  const batch = await handler(request("/api/catalog/batch", {method:"POST", body:{revision:"7", ids:["soup"]}}));
  assert.deepEqual(await batch.json(), {revision:"7", recipes:[{id:"soup", canModify:false, contentVersion:"2"}]});
  const stale = await handler(request("/api/catalog/batch", {method:"POST", body:{revision:"6", ids:["soup"]}}));
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).reason, "catalogChanged");
  const start = await handler(request("/auth/start", {origin:null}));
  assert.equal(start.status, 503);
  assert.equal((await start.json()).reason, "signInUnavailable");
  const denied = await handler(request("/api/catalog/manifest", {origin:"https://different.example"}));
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("access-control-allow-origin"), null);
});

test("public catalog batch accepts simple cross-origin requests with all valid ID lengths", async () => {
  const {makeHandler, calls} = fixture();
  const handler = makeHandler();
  const headers = {"Content-Type":"text/plain; charset=UTF-8"};
  const body = {revision:"7", ids:Array.from({length:250}, (_, index) => String(index).padStart(3, "0") + "食".repeat(509))};
  const batch = await handler(request("/api/catalog/batch", {method:"POST", headers, body}));
  assert.equal(batch.status, 200);
  assert.deepEqual(calls, [["batch", body.ids]]);

  const preflight = await handler(request("/api/catalog/batch", {method:"OPTIONS"}));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-max-age"), "600");

  const auth = await handler(request("/auth/exchange", {method:"POST", headers, body:{}}));
  assert.equal(auth.status, 415);
  const oversized = await handler(request("/api/catalog/batch", {
    method:"POST", headers:{...headers, "Content-Length":String(800_000)}, body:{}
  }));
  assert.equal(oversized.status, 413);
});

test("St Lucia guests can read the catalog without signing in", async () => {
  const {makeHandler, calls} = fixture({googleClientId:"", googleClientSecret:"", readOnly:true});
  const handler = makeHandler();
  const response = await handler(request("/api/guest/st-lucia"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {revision:"guest-1", recipes:[{id:"soup", canModify:false}]});
  const refresh = await handler(request("/api/guest/st-lucia?since=guest-1"));
  assert.equal(refresh.status, 200);
  assert.deepEqual(await refresh.json(), {revision:"guest-1", unchanged:true});
  assert.deepEqual(calls, [["stLuciaCatalog", null], ["stLuciaCatalog", "guest-1"]]);
});

test("St Lucia recipe sharing requires an administrator and a writable backend", async () => {
  const {makeHandler, calls, contributors} = fixture();
  const handler = makeHandler();
  const {code, verifier} = await handoff(makeHandler);
  const signedIn = await handler(request("/auth/exchange", {method:"POST", body:{code, verifier}}));
  const {token, actor} = await signedIn.json();
  const path = "/api/admin/st-lucia";
  const recipe = "soup/1";
  const read = () => request(path, {token});
  const share = () => request(`${path}/recipes/${encodeURIComponent(recipe)}`, {method:"PUT", token, body:{enabled:true}});
  assert.equal((await handler(request(path))).status, 401);
  assert.equal((await handler(request(`${path}/recipes/soup`, {method:"PUT", body:{enabled:true}}))).status, 401);
  assert.equal((await handler(read())).status, 403);
  contributors.add(actor.sub);
  assert.equal((await handler(read())).status, 403);
  assert.equal((await handler(share())).status, 403);
  assert.deepEqual(calls.map(([name]) => name), ["google"]);

  const adminSubjects = [actor.sub];
  const preview = makeHandler({adminSubjects, readOnly:true});
  assert.deepEqual(await (await preview(read())).json(), {recipeIds:["soup"], enabledRecipeIds:["hidden", "soup"]});
  assert.equal((await preview(share())).status, 503);

  const admin = makeHandler({adminSubjects});
  assert.deepEqual(await (await admin(share())).json(), {enabled:true, visible:false});
  assert.deepEqual(calls.slice(1), [
    ["getStLuciaAccess", "admin"],
    ["setStLuciaRecipe", "admin", recipe, true]
  ]);
});

test("Google login is single-use across handlers and checks current roles without loading a catalog", async () => {
  const {makeHandler, records, calls, contributors} = fixture();
  const {code, verifier, callbackPath} = await handoff(makeHandler);
  const replay = await makeHandler()(request(callbackPath, {origin:null}));
  assert.equal(new URL(replay.headers.get("location")).hash, "#auth_error=invalid_state");
  const wrong = await makeHandler()(request("/auth/exchange", {method:"POST", body:{code, verifier:"x".repeat(43)}}));
  assert.equal(wrong.status, 400);

  const exchange = () => makeHandler()(request("/auth/exchange", {method:"POST", body:{code, verifier}}));
  const results = await Promise.all([exchange(), exchange()]);
  assert.deepEqual(results.map(({status}) => status).sort(), [200,400]);
  const {token, actor} = await results.find(result => result.ok).json();
  assert.deepEqual(actor, {sub:"google-user-42", email:"cook@gmail.com", role:"reader"});
  assert.equal(records.has(`session:${token}`), false);
  assert.equal((await makeHandler()(request("/api/session", {token}))).headers.get("cache-control"), "no-store");
  contributors.add(actor.sub);
  const updated = await makeHandler()(request("/api/session", {token}));
  assert.equal((await updated.json()).actor.role, "writer");
  assert.deepEqual(calls.map(([name]) => name), ["google"]);

  const overlay = await makeHandler()(request("/api/overlay", {token}));
  assert.equal((await overlay.json()).catalogRevision, "7");
  const preferences = await makeHandler()(request("/api/preferences", {token}));
  assert.deepEqual(await preferences.json(), {preferences:{defaultServings:4}});
  const logout = await makeHandler()(request("/auth/logout", {method:"POST", token}));
  assert.equal(logout.status, 204);
  assert.equal((await makeHandler()(request("/api/session", {token}))).status, 401);
});

test("account bootstrap includes private settings and overlay only after authentication", async () => {
  const {makeHandler, calls, contributors} = fixture();
  const {code, verifier} = await handoff(makeHandler);
  const handler = makeHandler();
  const path = "/api/session?bootstrap=1";
  assert.equal((await handler(request(path))).status, 401);
  assert.deepEqual(calls.map(([name]) => name), ["google"]);

  const exchange = await handler(request("/auth/exchange", {method:"POST", body:{code, verifier, bootstrap:true}}));
  const {actor, token, overlay, preferences} = await exchange.json();
  assert.deepEqual(actor, {sub:"google-user-42", email:"cook@gmail.com", role:"reader"});
  assert.deepEqual(preferences, {preferences:{defaultServings:4}});
  assert.equal(overlay.catalogRevision, "7");
  contributors.add(actor.sub);

  const restored = await handler(request(path, {token}));
  assert.equal(restored.headers.get("cache-control"), "no-store");
  assert.deepEqual(await restored.json(), {actor:{...actor, role:"writer"}, overlay, preferences});
  assert.deepEqual(calls.map(([name]) => name), ["google", "bootstrap", "bootstrap"]);
});

test("a failed account bootstrap still returns the session from a one-time exchange", async () => {
  const {makeHandler} = fixture({bootstrapFailure:new Error("Unavailable"), logger:{error(){}}});
  const {code, verifier} = await handoff(makeHandler);
  const response = await makeHandler()(request("/auth/exchange", {method:"POST", body:{code, verifier, bootstrap:true}}));
  assert.equal(response.status, 200);
  const {token, preferences, overlay} = await response.json();
  assert.match(token, /^[\w-]{43}$/);
  assert.equal(preferences, undefined);
  assert.equal(overlay, undefined);
});

test("Neon usage keeps branch and monthly project metrics private to cookbook admins", async () => {
  const {makeHandler, calls, contributors} = fixture();
  const {code, verifier} = await handoff(makeHandler);
  const signedIn = await makeHandler()(request("/auth/exchange", {method:"POST", body:{code, verifier}}));
  assert.equal(signedIn.status, 200);
  const {token, actor} = await signedIn.json();
  contributors.add(actor.sub);

  const path = "/api/admin/usage";
  const projectId = "cookbook-fixture-123456";
  const apiKey = "fixture-neon-api-key";
  const projectURL = `https://console.neon.tech/api/v2/projects/${projectId}`;
  const fetches = [];
  const options = {
    usageProjectId:projectId, usageApiKey:apiKey,
    async fetchImpl(url, {headers, redirect}) {
      fetches.push([url, headers.Authorization, redirect]);
      return Response.json({project:{
        id:projectId, compute_time_seconds:1800, data_transfer_bytes:12400,
        consumption_period_start:"2026-12-01T00:00:00Z", consumption_period_end:"2027-01-01T00:00:00Z",
        owner:{email:"owner@example.test"}
      }});
    }
  };
  const handler = makeHandler(options);
  assert.equal((await handler(request(path))).status, 401);
  const denied = await handler(request(path, {token}));
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).reason, "cookbookAdminRequired");
  assert.deepEqual(calls.map(([name]) => name), ["google"]);
  assert.deepEqual(fetches, []);

  const admin = makeHandler({...options, adminSubjects:[actor.sub]});
  const response = await admin(request(path, {token}));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    databaseBytes:32 * 1024 ** 2, projectId, computeSeconds:1800, transferBytes:12400,
    periodStart:"2026-12-01T00:00:00.000Z", periodEnd:"2027-01-01T00:00:00.000Z"
  });
  assert.deepEqual(fetches, [[projectURL, `Bearer ${apiKey}`, "error"]]);
  assert.deepEqual(calls.at(-1), ["databaseUsage", "admin"]);
});

test("readers can create, confirm and edit their recipes but cannot remove or rate shared recipes", async () => {
  const {makeHandler, calls} = fixture();
  const handler = makeHandler();
  const {code, verifier} = await handoff(makeHandler);
  const exchange = await handler(request("/auth/exchange", {method:"POST", body:{code, verifier}}));
  const {token, actor} = await exchange.json();
  assert.equal(actor.role, "reader");
  const saveId = randomBytes(16).toString("hex");
  const recipe = {id:"soup", title:"Soup", servings:4};
  const created = await handler(request("/api/recipes", {method:"POST", token, body:{...recipe, saveId}}));
  assert.equal(created.status, 201);
  assert.deepEqual(calls.at(-1), ["create", actor.sub, recipe, saveId]);
  const path = `/api/recipes/soup/save-status?saveId=${saveId}`;
  assert.equal((await handler(request(path))).status, 401);
  const status = await handler(request(path, {token}));
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), {id:"soup", contentVersion:"3", canModify:true});
  assert.deepEqual(calls.at(-1), ["confirmSave", actor.sub, "soup", saveId]);
  const edit = () => request("/api/recipes/soup", {method:"PUT", token, body:{...recipe, title:"Red soup", contentVersion:"3"}});
  assert.equal((await makeHandler({readOnly:true})(edit())).status, 503);
  assert.equal((await handler(edit())).status, 200);
  assert.deepEqual(calls.at(-1).slice(0, 3), ["update", actor.sub, "soup"]);
  for (const [method, suffix] of [["DELETE", ""], ["PATCH", "/rating"]]) {
    const response = await handler(request("/api/recipes/soup" + suffix, {method, token, body:{}}));
    assert.equal(response.status, 403);
    assert.equal((await response.json()).reason, "contributorRequired");
  }
});

test("ghost links use the signed-in actor when present and only admins can list all ghosts or change visibility", async () => {
  const {makeHandler, calls, contributors} = fixture();
  const handler = makeHandler();
  const {code, verifier} = await handoff(makeHandler);
  const exchange = await handler(request("/auth/exchange", {method:"POST", body:{code, verifier}}));
  const {token, actor} = await exchange.json();
  const link = "/api/recipes/soup";
  assert.deepEqual(await (await handler(request(link))).json(), {id:"soup", ghosted:true, canModify:false});
  assert.deepEqual(calls.at(-1), ["directGhostRecipe", "soup", undefined]);
  assert.equal((await (await handler(request(link, {token}))).json()).isOwner, true);
  assert.deepEqual(calls.at(-1), ["directGhostRecipe", "soup", "reader"]);
  for (const options of [{}, {token}]) {
    const miss = await handler(request("/api/recipes/salad", options));
    assert.equal(miss.status, 404);
    assert.equal((await miss.json()).reason, "recipeNotFound");
  }
  assert.equal((await handler(request("/api/my-ghost-recipes"))).status, 401);
  assert.equal((await handler(request("/api/my-ghost-recipes", {token}))).status, 200);
  assert.deepEqual(calls.at(-1), ["myGhostRecipes", actor.sub]);

  const all = "/api/admin/ghost-recipes";
  const toggle = () => request(all + "/soup", {token, method:"PUT", body:{ghosted:false, contentVersion:"3"}});
  assert.equal((await handler(toggle())).status, 403);
  contributors.add(actor.sub);
  assert.equal((await handler(request(all, {token}))).status, 403);
  assert.equal((await handler(toggle())).status, 403);
  const adminSubjects = [actor.sub];
  assert.equal((await makeHandler({adminSubjects, readOnly:true})(toggle())).status, 503);
  const admin = makeHandler({adminSubjects});
  assert.equal((await admin(request(all, {token}))).status, 200);
  assert.equal((await admin(toggle())).status, 200);
  assert.deepEqual(calls.slice(-2), [["ghostRecipes", "admin"], ["setRecipeGhosted", "admin", "soup", false, "3"]]);
});

test("photo edits check recipe ownership before uploading for readers and contributors", async () => {
  const steps = [];
  const {makeHandler, contributors, calls} = fixture({
    media:{async savePhotos(recipe, {recipeId}) {
      steps.push(recipeId);
      assert.equal(calls.at(-1)[0], "check");
      return {...recipe, image_paths:["https://photos.example/soup.webp"]};
    }}
  });
  const {code, verifier} = await handoff(makeHandler);
  const signedIn = await makeHandler()(request("/auth/exchange", {method:"POST", body:{code, verifier}}));
  const {token, actor} = await signedIn.json();
  const body = {id:"soup", title:"Soup", saveId:randomBytes(16).toString("hex"), contentVersion:"2",
    image_paths:["data:image/webp;base64,ZW1wdHk="]};
  const update = () => request("/api/recipes/soup", {method:"PUT", body, token});
  const preview = await makeHandler({readOnly:true})(update());
  assert.equal(preview.status, 503);
  assert.deepEqual(steps, []);
  for (const role of ["reader", "writer"]) {
    if (role === "writer") contributors.add(actor.sub);
    const otherRecipe = await makeHandler()(request("/api/recipes/salad", {method:"PUT", body:{...body, id:"salad"}, token}));
    assert.equal(otherRecipe.status, 403);
    assert.deepEqual(steps, []);
    const ok = await makeHandler()(update());
    assert.equal(ok.status, 200);
    assert.deepEqual((await ok.json()).image_paths, ["https://photos.example/soup.webp"]);
    assert.deepEqual(steps, ["soup"]);
    assert.deepEqual(calls.at(-1).slice(0, 3), ["update", actor.sub, "soup"]);
    assert.deepEqual(calls.at(-1).at(-1), {contentVersion:"2", saveId:body.saveId, requestDigest:"upload:fixture"});
    steps.length = 0;
  }

  const replay = await makeHandler({media:null})(request("/api/recipes/soup", {method:"PUT", token,
    body:{...body, saveId:"confirmed_photo_upload"}}));
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), {id:"soup", contentVersion:"3"});
  const textOnly = await makeHandler()(request("/api/recipes/soup", {method:"PUT", token,
    body:{id:"soup", title:"Updated soup", contentVersion:"3"}}));
  assert.equal(textOnly.status, 200);
  assert.deepEqual(steps, []);
  assert.equal(Object.hasOwn(await textOnly.json(), "image_paths"), false);
});

test("calendar settings require a writable cookbook and use the signed-in reader's account", async () => {
  const {makeHandler,calls} = fixture();
  const handler = makeHandler();
  const path = "/api/plan-calendar";
  assert.equal((await handler(request(path))).status,401);
  assert.equal((await handler(request(path,{method:"PUT",body:{}}))).status,401);
  const {code,verifier} = await handoff(makeHandler);
  const exchange = await handler(request("/auth/exchange",{method:"POST",body:{code,verifier}}));
  const {token,actor} = await exchange.json();
  const calendarId = "test@group.calendar.google.com";
  const change = () => request(path,{token,method:"PUT",body:{subject:"other",calendarId,previousId:null}});
  assert.equal((await makeHandler({readOnly:true})(change())).status,503);
  assert.deepEqual(await (await handler(request(path,{token}))).json(),{subject:actor.sub,googleClientId,calendarId:null});
  assert.deepEqual(await (await handler(change())).json(),{calendarId});
  assert.deepEqual(calls.slice(-2),[["calendar",actor.sub],["saveCalendar",actor.sub,calendarId]]);
});

test("private plans require sign-in, allow readers and respect read-only mode", async () => {
  const {makeHandler,calls} = fixture();
  const handler = makeHandler();
  const path = "/api/plans";
  assert.equal((await handler(request(path))).status,401);
  assert.equal((await handler(request(path,{method:"PUT",body:{}}))).status,401);
  const {code,verifier} = await handoff(makeHandler);
  const exchange = await handler(request("/auth/exchange",{method:"POST",body:{code,verifier}}));
  const {token,actor} = await exchange.json();
  assert.equal(actor.role,"reader");
  const change = () => request(path,{token,method:"PUT",body:{name:"Week 2"}});
  assert.equal((await makeHandler({readOnly:true})(change())).status,503);
  assert.deepEqual(await (await handler(change())).json(),{plan:{name:"Week 2"}});
  assert.deepEqual(await (await handler(request(path+"?collection=st-lucia",{token}))).json(),{plans:[]});
  assert.deepEqual(calls.slice(1),[["savePlan",actor.sub,"family",{name:"Week 2"}],["plans",actor.sub,"st-lucia"]]);
  const remove = token=>request(path+"?collection=st-lucia",{token,method:"DELETE",body:{id:"week",version:3}});
  assert.equal((await handler(remove())).status,401);
  assert.equal((await makeHandler({readOnly:true})(remove(token))).status,503);
  assert.deepEqual(await (await handler(remove(token))).json(),{deleted:true});
  assert.deepEqual(calls.at(-1),["deletePlan",actor.sub,"st-lucia",{id:"week",version:3}]);
});

test("planning data is private, scoped to the session and writable by readers outside read-only mode",async()=>{
  const {makeHandler,calls} = fixture();
  const handler = makeHandler();
  const path = "/api/planning?collection=st-lucia&slot=shopping";
  const body = {version:0,state:{},subject:"someone-else"};
  assert.equal((await handler(request(path))).status,401);
  assert.equal((await handler(request(path,{method:"PUT",body}))).status,401);
  const {code,verifier} = await handoff(makeHandler);
  const exchange = await handler(request("/auth/exchange",{method:"POST",body:{code,verifier}}));
  const {token,actor} = await exchange.json();
  const change = () => request(path,{method:"PUT",token,body});
  assert.equal((await makeHandler({readOnly:true})(change())).status,503);
  assert.deepEqual(await (await handler(request(path,{token}))).json(),{version:0,state:null});
  assert.deepEqual(await (await handler(change())).json(),{version:1});
  assert.deepEqual(calls.slice(-2),[["planning",actor.sub,"st-lucia","shopping"],
    ["savePlanning",actor.sub,"st-lucia","shopping",body]]);
});
