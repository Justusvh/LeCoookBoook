import {createHash, randomBytes} from "node:crypto";
import {createGoogleSignIn, verifyHandoffChallenge} from "../backend/auth.mjs";

const stateLifetime = 15 * 60_000;
const handoffLifetime = 2 * 60_000;
const sessionLifetime = 7 * 24 * 60 * 60_000;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const bearerPattern = /^Bearer ([A-Za-z0-9_-]{43})$/i;

const error = (status, reason, message) => Object.assign(new Error(message), {status, reason});
const secret = () => randomBytes(32).toString("base64url");
const invalidSignIn = () => error(400, "invalidSignIn",
  "Google sign-in expired or could not be verified. Start sign-in again from the cookbook.");

export function publicActor({sub, email, role}) {
  return {sub, email, role};
}

export function createNeonAuth({store, googleClientId, googleClientSecret, frontendURL, backendOrigin,
  adminEmails = [], adminSubjects = [], fetchImpl, now = Date.now}) {
  const google = createGoogleSignIn({googleClientId, googleClientSecret, frontendURL, backendOrigin, fetchImpl, now});
  const emails = new Set(adminEmails.map(email => email.trim().toLowerCase()));
  const subjects = new Set(adminSubjects);
  const keyFor = token => createHash("sha256")
    .update(JSON.stringify([googleClientId, frontendURL, backendOrigin, token])).digest("base64url");

  async function actorFor(identity, isContributor) {
    const {sub, email, authoritative} = identity;
    if (subjects.has(sub) || (authoritative && emails.has(email))) return {...identity, role:"admin"};
    const writer = isContributor ?? await store.isContributor(sub);
    return {...identity, role:writer ? "writer" : "reader"};
  }

  async function start(challenge) {
    const {state, attempt, url} = google.start(challenge);
    await store.putAuthRecord("state", keyFor(state), attempt, now() + stateLifetime);
    return url;
  }

  async function callback(params) {
    const state = params.get("state");
    const repeated = ["state", "code", "error"].some(name => params.getAll(name).length > 1);
    if (repeated || !state || !tokenPattern.test(state)) {
      return google.redirectToFrontend("auth_error", "invalid_state");
    }

    const attempt = await store.consumeAuthRecord("state", keyFor(state));
    const result = await google.finish(params, attempt);
    if (result.error) return google.redirectToFrontend("auth_error", result.error);

    const handoff = secret();
    await store.putAuthRecord("handoff", keyFor(handoff), {identity:result.identity, challenge:attempt.challenge},
      now() + handoffLifetime);
    return google.redirectToFrontend("auth", handoff);
  }

  async function exchange({code, verifier}) {
    if (typeof code !== "string" || !tokenPattern.test(code)) throw invalidSignIn();
    const key = keyFor(code);
    const pending = await store.getAuthRecord("handoff", key);
    if (!verifyHandoffChallenge(pending?.challenge, verifier)) throw invalidSignIn();
    const handoff = await store.consumeAuthRecord("handoff", key);
    if (!handoff) throw invalidSignIn();

    const actor = await actorFor(handoff.identity);
    const token = secret();
    const signedInAt = now();
    const expiresAt = signedInAt + sessionLifetime;
    await store.putAuthRecord("session", keyFor(token), {identity:handoff.identity, signedInAt}, expiresAt);
    return {token, expiresAt, actor:publicActor(actor)};
  }

  async function authenticate(header) {
    const token = bearerPattern.exec(header || "")?.[1];
    const session = token && await store.getSessionIdentity(keyFor(token));
    if (!session) throw error(401, "sessionExpired", "Sign in to the cookbook with Google to continue.");
    return actorFor(session.identity, session.isContributor);
  }

  async function logout(header) {
    const token = bearerPattern.exec(header || "")?.[1];
    if (token) await store.deleteAuthRecord("session", keyFor(token));
  }

  return {start, callback, exchange, authenticate, logout};
}
