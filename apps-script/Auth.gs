const cookbookAuthAuthorizationURL = "https://accounts.google.com/o/oauth2/v2/auth";
const cookbookAuthTokenURL = "https://oauth2.googleapis.com/token";
const cookbookAuthOpaqueValue = /^[A-Za-z0-9_-]{43}$/;
const cookbookAuthVerifier = /^[A-Za-z0-9._~-]{43,128}$/;
const cookbookAuthStatePrefix = "cookbook-auth:v1:state:";
const cookbookAuthStateSeconds = 15 * 60;
const cookbookAuthSessionMilliseconds = 7 * 24 * 60 * 60 * 1000;
const cookbookSessionPrefix = "cookbook-session:v1:";
const cookbookSessionCapacity = 256;
const cookbookSessionsPerAccount = 8;

function cookbookAuthError_(status, reason, message) {
  return Object.assign(new Error(message), {status, reason});
}

function cookbookAuthEncode_(values) {
  return Object.entries(values).map(([name,value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join("&");
}

function cookbookAuthBase64_(bytes) {
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, "");
}

function cookbookAuthChallenge_(verifier) {
  return cookbookAuthBase64_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, verifier, Utilities.Charset.UTF_8));
}

function cookbookAuthSecret_(purpose, key) {
  if (!cookbookAuthOpaqueValue.test(key || "")) throw cookbookAuthError_(503, "configuration", "The cookbook sign-in key is missing or invalid.");
  // The key provides the secret entropy. UUIDs provide distinct inputs across Apps Script executions.
  const input = `${purpose}:${Utilities.getUuid()}:${Utilities.getUuid()}`;
  return cookbookAuthBase64_(Utilities.computeHmacSha256Signature(input, key, Utilities.Charset.UTF_8));
}

function cookbookAuthWithLock_(action) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw cookbookAuthError_(503, "signInBusy", "Sign-in is busy. Wait a moment and try again.");
  try { return action(); }
  finally { lock.releaseLock(); }
}

function cookbookAuthStart_(challenge, config) {
  if (typeof challenge !== "string" || !cookbookAuthOpaqueValue.test(challenge)) {
    throw cookbookAuthError_(400, "invalidSignIn", "Start Google sign-in from the cookbook and try again.");
  }
  const state = cookbookAuthSecret_("state", config.authKey);
  const nonce = cookbookAuthSecret_("nonce", config.authKey);
  const pkceVerifier = cookbookAuthSecret_("pkce", config.authKey);
  const startedAt = Date.now();
  const attempt = {challenge, nonce, pkceVerifier, startedAt, expiresAt:startedAt + cookbookAuthStateSeconds * 1000};
  CacheService.getScriptCache().put(cookbookAuthStatePrefix + state, JSON.stringify(attempt), cookbookAuthStateSeconds);
  return `${cookbookAuthAuthorizationURL}?${cookbookAuthEncode_({
    client_id:config.googleClientId, redirect_uri:config.frontendURL, response_type:"code",
    scope:"openid email profile", access_type:"online", include_granted_scopes:"false", prompt:"select_account",
    state, nonce, code_challenge_method:"S256", code_challenge:cookbookAuthChallenge_(pkceVerifier)
  })}`;
}

function cookbookAuthIdentity_(identityToken, config, attempt) {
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
      typeof claims.sub !== "string" || !/^[\x21-\x7e]{1,255}$/.test(claims.sub) || claims.email_verified !== true) return null;
  const email = cookbookMembershipEmail_(claims.email);
  if (!email) return null;
  const authoritative = email.endsWith("@gmail.com") || (typeof claims.hd === "string" && Boolean(claims.hd));
  return {sub:claims.sub, email, authoritative};
}

function cookbookIsAdmin_(identity, config) {
  const {sub, email, authoritative} = identity;
  return config.adminSubjects.includes(sub) ||
    (authoritative && config.adminEmails.some(entry => cookbookMembershipEmail_(entry) === email));
}

function cookbookAuthActor_(identity, config) {
  const {sub, email} = identity;
  const role = cookbookIsAdmin_(identity, config) ? "admin" : cookbookMembershipForSubject_(sub) ? "writer" : "reader";
  return {sub, email, role};
}

function cookbookAuthEqual_(first, second) {
  if (typeof first !== "string" || first.length !== second.length) return false;
  let diff = 0;
  for (let index = 0; index < second.length; index++) diff |= first.charCodeAt(index) ^ second.charCodeAt(index);
  return diff === 0;
}

function cookbookSessionStorageKey_(token, config) {
  const input = `session:${config.googleClientId}:${token}`;
  const hash = Utilities.computeHmacSha256Signature(input, config.authKey, Utilities.Charset.UTF_8);
  return cookbookSessionPrefix + cookbookAuthBase64_(hash);
}

function cookbookSessionRecord_(value) {
  try {
    const record = JSON.parse(value);
    return record?.expiresAt > Date.now() && record.identity?.sub ? record : null;
  } catch { return null; }
}

function cookbookCreateSession_(identity, config) {
  // Called with the script lock held. Store only a keyed digest of the browser token.
  const properties = PropertiesService.getScriptProperties();
  const active = [];
  for (const [key, value] of Object.entries(properties.getProperties())) {
    if (!key.startsWith(cookbookSessionPrefix)) continue;
    const record = cookbookSessionRecord_(value);
    if (record) active.push({key, ...record});
    else properties.deleteProperty(key);
  }

  const accountSessions = active.filter(record => record.identity.sub === identity.sub)
    .sort((a, b) => a.expiresAt - b.expiresAt);
  if (accountSessions.length >= cookbookSessionsPerAccount) properties.deleteProperty(accountSessions[0].key);
  else if (active.length >= cookbookSessionCapacity) {
    throw cookbookAuthError_(503, "sessionCapacity", "The cookbook is at its sign-in capacity. Try again later.");
  }

  const token = cookbookAuthSecret_("session", config.authKey);
  const signedInAt = Date.now();
  const expiresAt = signedInAt + cookbookAuthSessionMilliseconds;
  properties.setProperty(cookbookSessionStorageKey_(token, config), JSON.stringify({identity, expiresAt}));
  return {token, expiresAt, actor:cookbookAcceptMatchingInvite_(identity, config, signedInAt)};
}

function cookbookAuthExchange_(state, code, verifier, config) {
  function invalid() {
    return cookbookAuthError_(400, "invalidSignIn", "Google sign-in expired or could not be verified. Start sign-in again from the cookbook.");
  }
  if (typeof state !== "string" || !cookbookAuthOpaqueValue.test(state) ||
      typeof code !== "string" || !code || code.length > 2048 ||
      typeof verifier !== "string" || !cookbookAuthVerifier.test(verifier)) throw invalid();

  const challenge = cookbookAuthChallenge_(verifier);
  const attempt = cookbookAuthWithLock_(() => {
    const cache = CacheService.getScriptCache();
    const key = cookbookAuthStatePrefix + state;
    const record = JSON.parse(cache.get(key) || "null");
    if (!record || record.expiresAt <= Date.now() || !cookbookAuthEqual_(record.challenge, challenge)) throw invalid();
    cache.remove(key);
    return record;
  });

  let status, identity;
  try {
    const response = UrlFetchApp.fetch(cookbookAuthTokenURL, {
      method:"post", contentType:"application/x-www-form-urlencoded", followRedirects:false,
      validateHttpsCertificates:true, muteHttpExceptions:true,
      payload:cookbookAuthEncode_({grant_type:"authorization_code", client_id:config.googleClientId,
        client_secret:config.googleClientSecret, redirect_uri:config.frontendURL, code, code_verifier:attempt.pkceVerifier})
    });
    status = response.getResponseCode();
    if (status === 200) identity = cookbookAuthIdentity_(JSON.parse(response.getContentText())?.id_token, config, attempt);
  } catch {
    throw cookbookAuthError_(503, "google_unavailable", "The cookbook could not reach Google to finish sign-in. Try again in a moment.");
  }
  if (status !== 200) throw cookbookAuthError_(502, "google_error", "Google did not complete sign-in. Try again or contact the cookbook administrator if this continues.");
  if (!identity) throw cookbookAuthError_(403, "unverified_identity", "Google could not verify this account for the cookbook. Try another Google account.");
  return cookbookAuthWithLock_(() => cookbookCreateSession_(identity, config));
}

function cookbookAuthSession_(token, config) {
  const key = typeof token === "string" && cookbookAuthOpaqueValue.test(token) && cookbookSessionStorageKey_(token, config);
  const record = key && cookbookSessionRecord_(PropertiesService.getScriptProperties().getProperty(key));
  if (!record) throw cookbookAuthError_(401, "sessionExpired", "Sign in to the cookbook again to continue.");
  return record;
}

function cookbookRestoreSession_(token, config) {
  const {identity} = cookbookAuthSession_(token, config);
  const actor = cookbookAuthActor_(identity, config);
  if (actor.role !== "reader" || !identity.authoritative) return {actor};
  return cookbookAuthWithLock_(() => {
    const {identity, expiresAt} = cookbookAuthSession_(token, config);
    const signedInAt = expiresAt - cookbookAuthSessionMilliseconds;
    return {actor:cookbookAcceptMatchingInvite_(identity, config, signedInAt)};
  });
}

function cookbookAuthLogout_(token, config) {
  if (typeof token === "string" && cookbookAuthOpaqueValue.test(token)) {
    PropertiesService.getScriptProperties().deleteProperty(cookbookSessionStorageKey_(token, config));
  }
}
