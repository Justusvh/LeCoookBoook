const proofScriptURLPattern_ = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
const proofFrontendURLPattern_ = /^https:\/\/[a-z\d][a-z\d.-]*\.[a-z]{2,}(?:\/[A-Za-z0-9._~-]+)*\/?$/;
const proofTokenPattern_ = /^[A-Za-z0-9_-]{43}$/;
const proofHandoffErrors_ = new Set(["invalid_state", "denied", "google_error", "google_unavailable", "unverified_identity"]);
const proofDriveErrors_ = Object.freeze({sessionRequired:401, readOnly:403, recipeOwnerRequired:403, recipeMissing:404,
  invalidRecipe:400, proofNotConfigured:503, invalidFixture:503, driveUnavailable:503, busy:503, fixtureFull:409});

function proofConfig_() {
  const properties = PropertiesService.getScriptProperties().getProperties();
  const get = name => properties[`PROOF_${name}`]?.trim() || "";
  const list = name => get(name).split(",").map(item => item.trim()).filter(Boolean);
  const frontendURL = get("FRONTEND_URL");
  const redirectUri = get("SCRIPT_URL");
  const googleClientId = get("GOOGLE_CLIENT_ID");
  const googleClientSecret = get("GOOGLE_CLIENT_SECRET");
  const authKey = get("AUTH_KEY");
  if (!proofFrontendURLPattern_.test(frontendURL) || !proofScriptURLPattern_.test(redirectUri) ||
      !googleClientId.endsWith(".apps.googleusercontent.com") || !googleClientSecret || !proofTokenPattern_.test(authKey)) {
    throw Object.assign(new Error("The proof needs its Apps Script and visitor OAuth settings in Script Properties."), {status:503, reason:"setupRequired"});
  }
  return {frontendURL, redirectUri, googleClientId, googleClientSecret, authKey,
    adminEmails:list("ADMIN_EMAILS"), writerEmails:list("WRITER_EMAILS"), adminSubjects:list("ADMIN_SUBJECTS"), writerSubjects:list("WRITER_SUBJECTS")};
}

function proofJson_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

function proofPage_(message, url) {
  // Message text is fixed. The link is a validated HTTPS URL with a base64url fragment.
  const link = url ? `<p><a target="_top" referrerpolicy="no-referrer" href="${url}">Return to the cookbook test</a></p>` : "";
  return HtmlService.createHtmlOutput(`<main><h1>LeCoookBoook test</h1><p>${message}</p>${link}</main>`)
    .setTitle("LeCoookBoook test").addMetaTag("viewport", "width=device-width, initial-scale=1");
}

function doGet(event) {
  let config;
  try { config = proofConfig_(); }
  catch { return proofPage_("The cookbook test is waiting for its Google sign-in settings."); }
  const params = event?.parameter || {};
  if (!params.state && !params.code && !params.error) return proofPage_("Open the Pages test to sign in.", config.frontendURL);
  const repeated = ["state", "code", "error"].some(key => (event?.parameters?.[key]?.length || 0) > 1);
  let result;
  try { result = repeated ? {error:"invalid_state"} : proofAuthCallback_(params,config); }
  catch { result = {error:"google_unavailable"}; }
  if (proofTokenPattern_.test(result?.code || "")) {
    return proofPage_("Google sign-in finished.", `${config.frontendURL}#auth=${result.code}`);
  }
  const error = proofHandoffErrors_.has(result?.error) ? result.error : "google_unavailable";
  return proofPage_("Google sign-in needs attention. Return to the test for details.", `${config.frontendURL}#auth_error=${error}`);
}

function proofRequest_(event) {
  const body = event?.postData;
  if (body?.type?.split(";")[0] !== "text/plain" || typeof body.contents !== "string" || body.contents.length > 4096) {
    throw Object.assign(new Error("Send a small test request from the Pages preview."), {status:400, reason:"invalidRequest"});
  }
  try {
    const request = JSON.parse(body.contents);
    if (request && typeof request === "object" && !Array.isArray(request)) return request;
  } catch { /* Use the same error for malformed JSON and other invalid bodies. */ }
  throw Object.assign(new Error("This test request could not be read."), {status:400, reason:"invalidRequest"});
}

function doPost(event) {
  try {
    const {action, challenge, code, verifier, token, recipe} = proofRequest_(event);
    const config = proofConfig_();
    if (action === "probe") return proofJson_({ok:true, data:{ready:true}});
    if (action === "start") return proofJson_({ok:true, data:{url:proofAuthStart_(challenge, config)}});
    if (action === "exchange") return proofJson_({ok:true, data:proofAuthExchange_(code, verifier, config)});
    if (action === "logout") { proofAuthLogout_(token); return proofJson_({ok:true}); }
    const actor = proofAuthAuthenticate_(token);
    if (action === "list") return proofJson_({ok:true, data:ProofDrive.list(actor)});
    if (action === "create") return proofJson_({ok:true, data:ProofDrive.create(actor, recipe)});
    if (action === "update") return proofJson_({ok:true, data:ProofDrive.update(actor, recipe)});
    return proofJson_({ok:false, status:400, reason:"invalidAction", message:"This action is unavailable in the test."});
  } catch (error) {
    if (Number.isInteger(error?.status) && (error.reason || error.code)) {
      return proofJson_({ok:false, status:error.status, reason:error.reason || error.code, message:error.message});
    }
    if (Object.prototype.hasOwnProperty.call(proofDriveErrors_,error?.code)) {
      return proofJson_({ok:false, status:proofDriveErrors_[error.code], reason:error.code, message:error.message});
    }
    return proofJson_({ok:false, status:500, reason:"proofUnavailable", message:"The Apps Script test could not complete this request. Check the script setup and Drive test file."});
  }
}
