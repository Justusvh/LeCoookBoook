const proofAuthAuthorizationURL = "https://accounts.google.com/o/oauth2/v2/auth";
const proofAuthTokenURL = "https://oauth2.googleapis.com/token";
const proofAuthOpaqueValue = /^[A-Za-z0-9_-]{43}$/;
const proofAuthVerifier = /^[A-Za-z0-9._~-]{43,128}$/;
const proofAuthStateSeconds = 15 * 60;
const proofAuthHandoffSeconds = 2 * 60;
const proofAuthSessionSeconds = 30 * 60;

function proofAuthError_(status, reason, message) {
  return Object.assign(new Error(message), {status, reason});
}

function proofAuthEncode_(values) {
  return Object.entries(values).map(([name,value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join("&");
}

function proofAuthBase64_(bytes) {
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, "");
}

function proofAuthChallenge_(verifier) {
  return proofAuthBase64_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, verifier, Utilities.Charset.UTF_8));
}

function proofAuthSecret_(purpose, key) {
  if (!proofAuthOpaqueValue.test(key || "")) throw proofAuthError_(503, "configuration", "The proof sign-in key is missing or invalid.");
  // The key provides the secret entropy. UUIDs provide distinct inputs across Apps Script executions.
  const input = `${purpose}:${Utilities.getUuid()}:${Utilities.getUuid()}`;
  return proofAuthBase64_(Utilities.computeHmacSha256Signature(input, key, Utilities.Charset.UTF_8));
}

function proofAuthStore_(type, value, record, seconds) {
  CacheService.getScriptCache().put(`proof-auth:${type}:${value}`, JSON.stringify(record), seconds);
}

function proofAuthGet_(type, value) {
  const entry = CacheService.getScriptCache().get(`proof-auth:${type}:${value}`);
  if (!entry) return null;
  const record = JSON.parse(entry);
  return record.expiresAt > Date.now() ? record : null;
}

function proofAuthDelete_(type, value) {
  CacheService.getScriptCache().remove(`proof-auth:${type}:${value}`);
}

function proofAuthWithLock_(action) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw proofAuthError_(503, "signInBusy", "Sign-in is busy. Wait a moment and try again.");
  try { return action(); }
  finally { lock.releaseLock(); }
}

function proofAuthStart_(challenge, config) {
  if (typeof challenge !== "string" || !proofAuthOpaqueValue.test(challenge)) {
    throw proofAuthError_(400, "invalidSignIn", "Start Google sign-in from the proof page and try again.");
  }
  const state = proofAuthSecret_("state", config.authKey);
  const nonce = proofAuthSecret_("nonce", config.authKey);
  const pkceVerifier = proofAuthSecret_("pkce", config.authKey);
  const startedAt = Date.now();
  proofAuthStore_("state", state, {challenge, nonce, pkceVerifier, startedAt, expiresAt:startedAt + proofAuthStateSeconds * 1000}, proofAuthStateSeconds);
  return `${proofAuthAuthorizationURL}?${proofAuthEncode_({
    client_id:config.googleClientId, redirect_uri:config.redirectUri, response_type:"code",
    scope:"openid email profile", access_type:"online", include_granted_scopes:"false", prompt:"select_account",
    state, nonce, code_challenge_method:"S256", code_challenge:proofAuthChallenge_(pkceVerifier)
  })}`;
}

function proofAuthActor_(identityToken, config, attempt) {
  // Only accept an ID token in the response to our POST to Google's fixed HTTPS token endpoint.
  // That trusted exchange supplies token authenticity. Still bind the claims to this login and client.
  if (typeof identityToken !== "string" || identityToken.length > 16384 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(identityToken)) return null;
  let claims;
  try {
    const part = identityToken.split(".")[1];
    const padded = part + "=".repeat((4 - part.length % 4) % 4);
    claims = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(padded)).getDataAsString("UTF-8"));
  } catch { return null; }
  const seconds = Math.floor(Date.now() / 1000);
  if (!claims || !["https://accounts.google.com","accounts.google.com"].includes(claims.iss) || claims.aud !== config.googleClientId ||
      (claims.azp !== undefined && claims.azp !== config.googleClientId) || claims.nonce !== attempt.nonce ||
      !Number.isInteger(claims.exp) || claims.exp <= seconds || !Number.isInteger(claims.iat) ||
      claims.iat > seconds + 30 || claims.iat < Math.floor(attempt.startedAt / 1000) - 60 || claims.exp <= claims.iat ||
      typeof claims.sub !== "string" || !/^[\x21-\x7e]{1,255}$/.test(claims.sub) || claims.email_verified !== true ||
      typeof claims.email !== "string" || !/^[^@\s]+@[^@\s]+$/.test(claims.email)) return null;
  const email = claims.email.toLowerCase();
  const authoritative = email.endsWith("@gmail.com") || (typeof claims.hd === "string" && Boolean(claims.hd));
  const emailAllowed = entries => authoritative && (entries || []).some(entry => entry.toLowerCase() === email);
  const admin = (config.adminSubjects || []).includes(claims.sub) || emailAllowed(config.adminEmails);
  const writer = (config.writerSubjects || []).includes(claims.sub) || emailAllowed(config.writerEmails);
  return {sub:claims.sub,email,role:admin?"admin":writer?"writer":"reader"};
}

function proofAuthCallback_(params, config) {
  const {state, code, error} = params || {};
  if (typeof state !== "string" || !proofAuthOpaqueValue.test(state)) return {error:"invalid_state"};
  let attempt;
  try {
    attempt = proofAuthWithLock_(() => {
      const current = proofAuthGet_("state", state);
      if (current) proofAuthDelete_("state", state);
      return current;
    });
  } catch { return {error:"google_unavailable"}; }
  if (!attempt) return {error:"invalid_state"};
  if (error === "access_denied") return {error:"denied"};
  if (error || typeof code !== "string" || !code || code.length > 2048) return {error:"google_error"};

  try {
    const response = UrlFetchApp.fetch(proofAuthTokenURL, {
      method:"post", contentType:"application/x-www-form-urlencoded", followRedirects:false,
      validateHttpsCertificates:true, muteHttpExceptions:true,
      payload:proofAuthEncode_({grant_type:"authorization_code", client_id:config.googleClientId,
        client_secret:config.googleClientSecret, redirect_uri:config.redirectUri, code, code_verifier:attempt.pkceVerifier})
    });
    if (response.getResponseCode() !== 200) return {error:"google_error"};
    const actor = proofAuthActor_(JSON.parse(response.getContentText()).id_token, config, attempt);
    if (!actor) return {error:"unverified_identity"};
    const handoff = proofAuthSecret_("handoff", config.authKey);
    proofAuthStore_("handoff", handoff, {actor,challenge:attempt.challenge,expiresAt:Date.now() + proofAuthHandoffSeconds * 1000}, proofAuthHandoffSeconds);
    return {code:handoff};
  } catch { return {error:"google_unavailable"}; }
}

function proofAuthEqual_(first, second) {
  if (typeof first !== "string" || first.length !== second.length) return false;
  let diff = 0;
  for (let index = 0; index < second.length; index++) diff |= first.charCodeAt(index) ^ second.charCodeAt(index);
  return diff === 0;
}

function proofAuthExchange_(code, verifier, config) {
  function invalid() {
    return proofAuthError_(400, "invalidSignIn", "Google sign-in expired or could not be verified. Start sign-in again from the proof page.");
  }
  if (typeof code !== "string" || !proofAuthOpaqueValue.test(code) || typeof verifier !== "string" || !proofAuthVerifier.test(verifier)) throw invalid();
  return proofAuthWithLock_(() => {
    const handoff = proofAuthGet_("handoff", code);
    if (!handoff || !proofAuthEqual_(handoff.challenge, proofAuthChallenge_(verifier))) throw invalid();
    const token = proofAuthSecret_("session", config.authKey);
    const expiresAt = Date.now() + proofAuthSessionSeconds * 1000;
    proofAuthStore_("session", token, {actor:handoff.actor,expiresAt}, proofAuthSessionSeconds);
    proofAuthDelete_("handoff", code);
    return {token,expiresAt,actor:handoff.actor};
  });
}

function proofAuthAuthenticate_(token) {
  const record = typeof token === "string" && proofAuthOpaqueValue.test(token) ? proofAuthGet_("session", token) : null;
  if (!record) throw proofAuthError_(401, "sessionExpired", "Sign in to the proof again to continue.");
  return record.actor;
}

function proofAuthLogout_(token) {
  if (typeof token === "string" && proofAuthOpaqueValue.test(token)) proofAuthDelete_("session", token);
}
