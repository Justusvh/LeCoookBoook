import { authError, createGoogleSignIn, secret, secretPattern, verifyHandoffChallenge } from "../neon/google-identity.mjs";

export { createGoogleSignIn, verifyHandoffChallenge };

const stateLifetime = 15 * 60_000;
const handoffLifetime = 2 * 60_000;
const sessionLifetime = 60 * 60_000;

function expiringRecords(now, capacity) {
  const records = new Map();
  return {
    set(key, value, expiresAt) {
      for (const [id, record] of records) {
        if (record.expiresAt <= now()) records.delete(id);
      }
      if (records.size >= capacity) {
        throw authError(503, "signInBusy", "Sign-in is busy. Wait a moment and try again.");
      }
      records.set(key, { value, expiresAt });
    },
    get(key) {
      const record = records.get(key);
      if (!record) return undefined;
      if (record.expiresAt > now()) return record.value;
      records.delete(key);
      return undefined;
    },
    delete(key) { records.delete(key); }
  };
}

function authorizationToken(header) {
  return typeof header === "string" ? /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(header)?.[1] : undefined;
}

export function createAuth({adminEmails = [], writerEmails = [], adminSubjects = [], writerSubjects = [],
  now = Date.now, ...options}) {
  const google = createGoogleSignIn({...options, now});
  const adminEmailSet = new Set(adminEmails.map(email => email.trim().toLowerCase()));
  const writerEmailSet = new Set(writerEmails.map(email => email.trim().toLowerCase()));
  const adminSubjectSet = new Set(adminSubjects);
  const writerSubjectSet = new Set(writerSubjects);
  const states = expiringRecords(now, 1024);
  const handoffs = expiringRecords(now, 1024);
  const sessions = expiringRecords(now, 4096);

  function start(challenge) {
    const {state, attempt, url} = google.start(challenge);
    states.set(state, attempt, now() + stateLifetime);
    return url;
  }

  async function callback(params) {
    const state = params.get("state");
    const attempt = states.get(state);
    states.delete(state);
    const {identity, error} = await google.finish(params, attempt);
    if (error) return google.redirectToFrontend("auth_error", error);
    const {sub, email, authoritative} = identity;
    const admin = adminSubjectSet.has(sub) || (authoritative && adminEmailSet.has(email));
    const writer = writerSubjectSet.has(sub) || (authoritative && writerEmailSet.has(email));
    const actor = Object.freeze({sub, email, role:admin ? "admin" : writer ? "writer" : "reader"});
    const handoff = secret();
    handoffs.set(handoff, {actor, challenge:attempt.challenge}, now() + handoffLifetime);
    return google.redirectToFrontend("auth", handoff);
  }

  function exchange(payload) {
    const { code, verifier } = payload ?? {};
    const handoff = typeof code === "string" && secretPattern.test(code) ? handoffs.get(code) : undefined;
    if (!verifyHandoffChallenge(handoff?.challenge, verifier)) {
      throw authError(400, "invalidSignIn", "Google sign-in expired or could not be verified. Start sign-in again from the cookbook.");
    }
    const token = secret();
    const expiresAt = now() + sessionLifetime;
    sessions.set(token, handoff.actor, expiresAt);
    handoffs.delete(code);
    return { token, expiresAt, actor: handoff.actor };
  }

  function authenticate(header) {
    const actor = sessions.get(authorizationToken(header));
    if (!actor) throw authError(401, "sessionExpired", "Sign in to the cookbook with Google to continue.");
    return actor;
  }

  function logout(header) {
    sessions.delete(authorizationToken(header));
  }

  return { start, callback, exchange, authenticate, logout };
}
