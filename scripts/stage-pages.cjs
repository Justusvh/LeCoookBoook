const { copyFileSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } = require("node:fs");
const { dirname, join, resolve } = require("node:path");
const { parseArgs } = require("node:util");

const projectRoot = resolve(__dirname, "..");
const configFile = "frontend/config.js";
const publicFiles = [
  "index.html", "manifest.webmanifest", "version.js",
  "frontend/app.js", "frontend/appInstall.js", configFile, "frontend/cookMode.js",
  "frontend/cookbookConnection.js", "frontend/cookbookSettings.js", "frontend/devRefresh.js",
  "frontend/driveOAuthCache.js", "frontend/emojiPicker.js", "frontend/forms.js", "frontend/inventory.js",
  "frontend/recipeImport.js", "frontend/recipePhotos.js", "frontend/recipeService.js", "frontend/recipeUnits.js",
  "frontend/shoppingList.js", "frontend/styles.css", "frontend/versionBadge.js",
  "assets/recipes-title.png", "assets/settings.png", "assets/shopping-list.png",
  "assets/app-icon-192.png", "assets/app-icon-512.png", "assets/app-icon-maskable-512.png", "assets/apple-touch-icon.png",
  "assets/backgrounds/christmas.png", "assets/backgrounds/default.png", "assets/backgrounds/easter.png",
  "vendor/README.md", "vendor/emoji-picker-element-1.30.0/LICENSE", "vendor/emoji-picker-element-1.30.0/database.js",
  "vendor/emoji-picker-element-1.30.0/picker.js", "vendor/emoji-picker-element-data-1.9.0/LICENSE",
  "vendor/emoji-picker-element-data-1.9.0/en.json"
];

function parsePublicURL(value, label) {
  let url;
  try { url = new URL(value); } catch { /* Report the option without echoing user input. */ }
  if (!url || url.username || url.password) throw new Error(`${label} must be an absolute URL without credentials.`);
  return url;
}

function appsScriptDeploymentURL(value) {
  const url = parsePublicURL(value, "The Apps Script URL");
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url.href)) {
    throw new Error("Use the public Apps Script web app URL ending in /exec.");
  }
  return url.href;
}

function updateConfig(source, field, value) {
  const property = new RegExp(`^([\\t ]*${field}:[\\t ]*)"(?:[^"\\\\]|\\\\.)*"(?=[\\t ]*,?[\\t ]*\\r?$)`, "gm");
  if ([...source.matchAll(property)].length !== 1) throw new Error(`Expected one ${field} string in ${configFile}.`);
  return source.replace(property, (_, prefix) => prefix + JSON.stringify(value));
}

function stagePages({root = projectRoot, output, backendOrigin, appsScriptURL, neonBackendURL, previousAppsScriptURL, privacyPolicyURL} = {}) {
  if (typeof output !== "string" || !output.trim()) throw new Error("Specify a new Pages output directory.");
  if ([backendOrigin, appsScriptURL, neonBackendURL].filter(value => value !== undefined).length > 1) {
    throw new Error("Choose one cookbook service for this build.");
  }
  if (previousAppsScriptURL !== undefined && neonBackendURL === undefined) {
    throw new Error("A previous Apps Script URL requires a Neon backend URL.");
  }
  const target = resolve(output);
  const source = realpathSync(root);
  const files = publicFiles.map(file => {
    const path = join(source, file);
    if (realpathSync(path) !== path || !statSync(path).isFile()) throw new Error(`Expected a regular public file at ${file}.`);
    return {path, file};
  });
  let config = readFileSync(join(source, configFile), "utf8");
  if (backendOrigin !== undefined) {
    const url = parsePublicURL(backendOrigin, "The backend origin");
    const local = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if ((!local && url.protocol !== "https:") || url.href !== `${url.origin}/`) {
      throw new Error("The backend origin must be HTTPS or HTTP on localhost, with no path, query or fragment.");
    }
    config = updateConfig(config, "googleAuthBackendUrl", url.origin);
    config = updateConfig(config, "appsScriptUrl", "");
    config = updateConfig(config, "neonBackendUrl", "");
    config = updateConfig(config, "previousAppsScript", "");
  }
  if (appsScriptURL !== undefined) {
    config = updateConfig(config, "appsScriptUrl", appsScriptDeploymentURL(appsScriptURL));
    for (const field of ["googleAuthBackendUrl", "neonBackendUrl", "previousAppsScript", "googleDriveFolderId", "googleOAuthClientId", "googleOAuthRedirectUri"]) {
      config = updateConfig(config, field, "");
    }
  }
  if (neonBackendURL !== undefined) {
    const url = parsePublicURL(neonBackendURL, "The Neon backend URL");
    const local = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if ((!local && url.protocol !== "https:") || url.search || url.hash) {
      throw new Error("The Neon backend URL must be HTTPS or HTTP on localhost, with no query or fragment.");
    }
    config = updateConfig(config, "neonBackendUrl", url.origin + url.pathname.replace(/\/+$/, ""));
    config = updateConfig(config, "previousAppsScript", previousAppsScriptURL === undefined ? "" : appsScriptDeploymentURL(previousAppsScriptURL));
    for (const field of ["appsScriptUrl", "googleAuthBackendUrl", "googleDriveFolderId", "googleOAuthClientId", "googleOAuthRedirectUri"]) {
      config = updateConfig(config, field, "");
    }
  }
  if (privacyPolicyURL !== undefined) {
    const url = parsePublicURL(privacyPolicyURL, "The privacy policy URL");
    if (url.protocol !== "https:") throw new Error("The privacy policy URL must use HTTPS.");
    config = updateConfig(config, "privacyPolicyUrl", url.href);
  }

  mkdirSync(target);
  for (const {path, file} of files) {
    const destination = join(target, file);
    mkdirSync(dirname(destination), {recursive:true});
    if (file === configFile && (backendOrigin !== undefined || appsScriptURL !== undefined || neonBackendURL !== undefined || privacyPolicyURL !== undefined)) {
      writeFileSync(destination, config, "utf8");
    } else copyFileSync(path, destination);
  }
  return target;
}

if (require.main === module) {
  try {
    const {values, positionals} = parseArgs({allowPositionals:true, options:{
      "backend-origin":{type:"string"}, "apps-script-url":{type:"string"}, "neon-backend-url":{type:"string"},
      "previous-apps-script-url":{type:"string"},
      "privacy-policy-url":{type:"string"}, help:{type:"boolean"}
    }});
    if (values.help) {
      console.log("Usage: node scripts/stage-pages.cjs <new-output-directory> [--backend-origin <origin> | --apps-script-url <url> | --neon-backend-url <url> [--previous-apps-script-url <url>]] [--privacy-policy-url <url>]");
    } else {
      if (positionals.length !== 1) throw new Error("Specify one new Pages output directory. Use --help for usage.");
      const output = stagePages({output:positionals[0], backendOrigin:values["backend-origin"],
        appsScriptURL:values["apps-script-url"], neonBackendURL:values["neon-backend-url"],
        previousAppsScriptURL:values["previous-apps-script-url"], privacyPolicyURL:values["privacy-policy-url"]});
      console.log(`Staged Pages files in ${output}`);
    }
  } catch (error) {
    console.error(error.code === "EEXIST" ? "The Pages output directory already exists. Choose a new directory." : error.message);
    process.exitCode = 1;
  }
}

module.exports = {stagePages};
