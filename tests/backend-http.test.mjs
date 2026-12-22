import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createAuth } from "../backend/auth.mjs";
import { createPreferencesStore } from "../backend/preferences.mjs";
import { createHandler } from "../backend/server.mjs";

const frontendOrigin = "https://example.github.io";
const frontendURL = `${frontendOrigin}/LeCoookBoook/`;
const backendOrigin = "https://cookbook-api.example.test";

async function listen(t, options) {
  const server = createServer(createHandler({ frontendOrigin, ...options }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("the top-level sign-in routes work without popup, Origin, cookie or client script dependencies", async t => {
  const auth = createAuth({ googleClientId: "client.apps.googleusercontent.com", googleClientSecret: "secret",
    backendOrigin, frontendURL });
  const url = await listen(t, { auth });
  const headers = { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" };
  const challenge = createHash("sha256").update("browser verifier").digest("base64url");
  const start = await fetch(`${url}/auth/start?challenge=${challenge}`, { redirect: "manual", headers });
  assert.equal(start.status, 303);
  assert.equal(start.headers.get("set-cookie"), null);
  assert.equal(start.headers.get("cache-control"), "no-store");
  assert.equal(start.headers.get("referrer-policy"), "no-referrer");
  const google = new URL(start.headers.get("location"));
  assert.equal(google.origin, "https://accounts.google.com");
  assert.equal(google.searchParams.get("redirect_uri"), `${backendOrigin}/auth/callback`);

  const params = new URLSearchParams({ error: "access_denied", state: google.searchParams.get("state"), return_to: "https://other.example.test/" });
  const callback = await fetch(`${url}/auth/callback?${params}`, { redirect: "manual", headers });
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get("location"), `${frontendURL}#auth_error=denied`);
  assert.equal(callback.headers.get("set-cookie"), null);
  assert.equal(callback.headers.get("cache-control"), "no-store");
});

test("only the configured Pages origin can use browser requests, and cookbook routes require a live session", async t => {
  const auth = createAuth({ googleClientId: "client.apps.googleusercontent.com", googleClientSecret: "secret",
    backendOrigin, frontendURL });
  const url = await listen(t, { auth });

  const browserHeaders = { Origin: frontendOrigin, "Content-Type": "application/json" };
  const rejectedOrigin = await fetch(`${url}/auth/exchange`, {
    method: "POST", headers: { ...browserHeaders, Origin: "https://other.example.test" }, body: "{}"
  });
  assert.equal(rejectedOrigin.status, 403);
  assert.equal(rejectedOrigin.headers.get("access-control-allow-origin"), null);
  const preflight = await fetch(`${url}/api/cookbook`, { method: "OPTIONS", headers: {
    Origin: frontendOrigin, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization"
  } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), frontendOrigin);
  assert.match(preflight.headers.get("access-control-allow-headers"), /Authorization/i);
  assert.equal(preflight.headers.get("access-control-allow-credentials"), null);
  const invalidHandoff = await fetch(`${url}/auth/exchange`, { method: "POST", headers: browserHeaders, body: "{}" });
  assert.equal(invalidHandoff.status, 400);
  assert.equal(invalidHandoff.headers.get("access-control-allow-origin"), frontendOrigin);
  assert.equal((await invalidHandoff.json()).reason, "invalidSignIn");
  const missingSession = await fetch(`${url}/api/cookbook`, { headers: { Origin: frontendOrigin } });
  assert.equal(missingSession.status, 401);
  assert.equal((await missingSession.json()).reason, "sessionExpired");
});

test("the public cookbook accepts only selected guest reads and still checks supplied sessions", async t => {
  const {authenticate} = createAuth({googleClientId:"client.apps.googleusercontent.com", googleClientSecret:"secret",
    backendOrigin, frontendURL});
  const reader = {role:"reader", sub:"reader-id", email:"reader@example.test"};
  const auth = {authenticate:header => header === "Bearer reader-session" ? reader : authenticate(header)};
  const recipes = [{id:"soup", title:"Soup", canModify:false}];
  const settings = {categories:["Dinner"], meatTypeColors:{Vegetarian:"#123456"}};
  const actors = [];
  const catalog = {
    list(actor) { actors.push(actor); return {recipes, settings}; },
    getSettings(actor) { assert.equal(actor, null); return settings; },
    recipeImage(actor, id, name) {
      assert.equal(actor, null);
      assert.equal(id, "soup");
      assert.equal(name, "soup.png");
      return {mimeType:"image/png", bytes:Buffer.from([1, 2, 3])};
    }
  };
  const url = await listen(t, {auth, catalog, publicCookbook:true});
  const headers = {Origin:frontendOrigin};
  const cookbook = await fetch(`${url}/api/cookbook`, {headers});
  assert.equal(cookbook.status, 200);
  assert.equal(cookbook.headers.get("access-control-allow-origin"), frontendOrigin);
  assert.deepEqual(await cookbook.json(), {recipes, settings});
  const guestSettings = await fetch(`${url}/api/settings`, {headers});
  assert.equal(guestSettings.status, 200);
  assert.deepEqual(await guestSettings.json(), settings);
  const photo = await fetch(`${url}/api/recipes/soup/image?name=soup.png`, {headers});
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get("content-type"), "image/png");
  assert.deepEqual(await photo.bytes(), Uint8Array.of(1, 2, 3));
  const signedIn = await fetch(`${url}/api/cookbook`, {headers:{...headers, Authorization:"Bearer reader-session"}});
  assert.equal(signedIn.status, 200);
  assert.deepEqual(actors, [null, reader]);

  const badSession = await fetch(`${url}/api/cookbook`, {headers:{...headers, Authorization:"Bearer invalid"}});
  assert.equal(badSession.status, 401);
  assert.equal((await badSession.json()).reason, "sessionExpired");
  const background = await fetch(`${url}/api/background?name=default.png`, {headers});
  assert.equal(background.status, 401);
  const mutations = [["POST", "recipes"], ["PUT", "recipes/soup"], ["DELETE", "recipes/soup"],
    ["PATCH", "recipes/soup/rating"], ["PUT", "settings"]];
  for (const [method, path] of mutations) {
    const guest = await fetch(`${url}/api/${path}`, {method, headers});
    assert.equal(guest.status, 401, `${method} ${path}`);
    const signedIn = await fetch(`${url}/api/${path}`, {method, headers:{...headers, Authorization:"Bearer reader-session"}});
    assert.equal(signedIn.status, 403, `${method} ${path}`);
    assert.equal((await signedIn.json()).reason, "readerOnly");
  }
});

test("reader preferences are durable and private to the verified account", async t => {
  const directory = await mkdtemp(join(tmpdir(), "lecoookboook-preferences-"));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const {authenticate} = createAuth({googleClientId:"client.apps.googleusercontent.com", googleClientSecret:"secret",
    backendOrigin, frontendURL});
  const reader = {role:"reader", sub:"reader-id", email:"first@example.test"};
  const auth = {authenticate(header) {
    if (header === "Bearer browser-one") return reader;
    if (header === "Bearer browser-two") return {...reader, email:"changed@example.test"};
    if (header === "Bearer another-account") return {...reader, sub:"different-id"};
    return authenticate(header);
  }};
  const start = () => listen(t, {auth, preferences:createPreferencesStore({directory}), publicCookbook:true});
  const url = await start();
  const request = (base, token, body) => fetch(`${base}/api/preferences`, {
    method:body ? "PUT" : "GET",
    headers:{Origin:frontendOrigin, ...(token ? {Authorization:`Bearer ${token}`} : {}),
      ...(body ? {"Content-Type":"application/json"} : {})},
    body:body ? JSON.stringify(body) : undefined
  });

  assert.equal((await request(url)).status, 401);
  assert.equal((await request(url, null, {preferences:{theme:"dark"}})).status, 401);
  assert.deepEqual(await (await request(url, "browser-one")).json(), {preferences:null});

  const initial = {theme:"light", defaultUnitSystem:"metric", cookingTextColors:{light:{time:"#010203"}}};
  const saved = await request(url, "browser-one", {initialPreferences:initial, preferences:{theme:"dark"}});
  assert.equal(saved.status, 200);
  assert.equal(saved.headers.get("cache-control"), "no-store");
  assert.deepEqual(await saved.json(), {preferences:{...initial, theme:"dark"}});
  assert.deepEqual(await (await request(url, "another-account")).json(), {preferences:null});

  const malformed = await request(url, "browser-one", {preferences:{meatTypeColors:{Vegetarian:"#abc123"}}});
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).reason, "invalidPreferences");
  for (const favouriteRecipes of [["soup"], {soup:1}, {" ":true}]) {
    const invalid = await request(url, "browser-one", {preferences:{favouriteRecipes}});
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).reason, "invalidPreferences");
  }
  const forged = await request(url, "another-account", {subject:reader.sub, preferences:{theme:"light"}});
  assert.equal(forged.status, 400);

  const restarted = await start();
  const changes = {cookingTextColors:{dark:{time:"#a1b2c3"}}, favouriteRecipes:{soup:true}};
  const results = await Promise.all([
    request(restarted, "browser-two", {initialPreferences:{theme:"light", defaultUnitSystem:"imperial"}, preferences:changes}),
    request(restarted, "browser-one", {preferences:{defaultServings:4, favouriteRecipes:{"Noël cake":true}}})
  ]);
  assert.deepEqual(results.map(result => result.status), [200, 200]);
  const persisted = {...initial, theme:"dark", defaultServings:4,
    cookingTextColors:{...initial.cookingTextColors, ...changes.cookingTextColors},
    favouriteRecipes:{soup:true,"Noël cake":true}};
  assert.deepEqual(await (await request(restarted, "browser-two")).json(), {preferences:persisted});
  assert.deepEqual(await (await request(restarted, "another-account")).json(), {preferences:null});
  const reset = await request(restarted, "browser-two", {preferences:{
    cookingTextColors:{dark:null}, defaultServings:null, favouriteRecipes:{soup:false}
  }});
  assert.equal(reset.status, 200);
  const afterRemoval = {preferences:{...persisted, cookingTextColors:initial.cookingTextColors,
    defaultServings:null, favouriteRecipes:{"Noël cake":true}}};
  assert.deepEqual(await reset.json(), afterRemoval);
  assert.deepEqual(await (await request(restarted, "browser-one")).json(), afterRemoval);
});
