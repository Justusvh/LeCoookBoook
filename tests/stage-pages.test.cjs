const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { dirname, join, resolve } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const { stagePages } = require("../scripts/stage-pages.cjs");

const root = resolve(__dirname, "..");

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "lecoookboook-pages-"));
  t.after(() => {
    assert.equal(dirname(resolve(dir)), resolve(tmpdir()));
    rmSync(dir, {recursive:true, force:true});
  });
  return dir;
}

function config(root) {
  const context = {window:{}};
  runInNewContext(readFileSync(join(root, "frontend", "config.js"), "utf8"), context);
  return context.window.LECOOOKBOOOK_CONFIG;
}

test("the Pages CLI includes local entry points and copies the production config byte for byte", t => {
  const output = join(fixture(t), "site");
  const result = spawnSync(process.execPath, [join(root, "scripts", "stage-pages.cjs"), output], {encoding:"utf8"});
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readFileSync(join(output, "frontend", "config.js")), readFileSync(join(root, "frontend", "config.js")));
  const html = readFileSync(join(output, "index.html"), "utf8");
  const assets = [...html.matchAll(/(?:src|href)="([^"?:]+\.(?:js|css|png|webmanifest))(?:\?[^"\s]*)?"/g)];
  assert.ok(assets.length > 10);
  assert.ok(assets.some(([, file]) => file === "frontend/appInstall.js"), "missing app install script reference");
  for (const [, file] of assets) assert.ok(existsSync(join(output, file)), `missing ${file}`);

  const pagesURL = new URL("https://example.test/LeCoookBoook/");
  const stylesheet = readFileSync(join(output, "frontend", "styles.css"), "utf8");
  const defaultBackground = stylesheet.match(/--app-bg-image:\s*url\("([^"]+)"\)/)?.[1];
  assert.ok(defaultBackground, "missing default background URL");
  assert.equal(new URL(defaultBackground, new URL("frontend/styles.css", pagesURL)).href,
    new URL("assets/backgrounds/default.webp", pagesURL).href);
  for (const name of ["default", "christmas", "easter"]) {
    for (const suffix of [".webp", "-preview.webp"]) {
      const file = name + suffix;
      assert.ok(existsSync(join(output, "assets", "backgrounds", file)), `missing background ${file}`);
    }
  }
  const manifestLink = html.match(/<link\b(?=[^>]*\brel="manifest")[^>]*\bhref="([^"]+)"/)?.[1];
  assert.ok(manifestLink, "missing manifest link");
  const manifestURL = new URL(manifestLink, pagesURL);
  assert.equal(manifestURL.href, new URL("manifest.webmanifest", pagesURL).href);
  const manifest = JSON.parse(readFileSync(join(output, "manifest.webmanifest"), "utf8"));
  assert.equal(new URL(manifest.start_url, manifestURL).href, pagesURL.href);
  assert.equal(new URL(manifest.scope, manifestURL).href, pagesURL.href);
  assert.equal(manifest.display, "standalone");
  for (const [size, purpose] of [[192, "any"], [512, "any"], [512, "maskable"]]) {
    const icon = manifest.icons.find(icon => icon.sizes === `${size}x${size}` && (icon.purpose ?? "any") === purpose);
    assert.ok(icon, `missing ${size}x${size} ${purpose} icon in the manifest`);
    const iconURL = new URL(icon.src, manifestURL);
    assert.ok(iconURL.href.startsWith(pagesURL.href), `${icon.src} must resolve within the Pages site`);
    const png = readFileSync(join(output, iconURL.pathname.slice(pagesURL.pathname.length)));
    assert.equal(png.toString("ascii", 12, 16), "IHDR");
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [size, size]);
  }
  assert.match(html, /<link\b(?=[^>]*\brel="apple-touch-icon")[^>]*\bhref="assets\/apple-touch-icon\.png"/);
  assert.ok(existsSync(join(output, "vendor", "emoji-picker-element-data-1.9.0", "en.json")));
  for (const file of ["apps-script", "backend", ".env", ".github", "docs", "tests"]) assert.equal(existsSync(join(output, file)), false);
});

test("preview changes only the staged config and excludes unlisted files from public directories", t => {
  const folder = fixture(t);
  const source = stagePages({output:join(folder, "source")});
  const configPath = join("frontend", "config.js");
  const original = readFileSync(join(source, configPath), "utf8").replace(/\r?\n/g, "\r\n");
  writeFileSync(join(source, configPath), original);
  const extras = ["frontend/AGENTS.md", "assets/secret.json", "assets/backgrounds/AGENTS.md", "vendor/AGENTS.md"];
  for (const file of extras) writeFileSync(join(source, file), "do not publish");
  const output = stagePages({root:source, output:join(folder, "preview"), backendOrigin:"https://preview.example.com:8443/",
    privacyPolicyURL:"https://preview.example.com/privacy.html?a=b"});
  const settings = config(output);
  assert.equal(settings.googleAuthBackendUrl, "https://preview.example.com:8443");
  assert.equal(settings.privacyPolicyUrl, "https://preview.example.com/privacy.html?a=b");
  assert.equal(readFileSync(join(source, configPath), "utf8"), original);
  assert.doesNotMatch(readFileSync(join(output, configPath), "utf8"), /(?<!\r)\n/);
  for (const file of extras) assert.equal(existsSync(join(output, file)), false, `published ${file}`);
});

test("Pages fingerprints final script and stylesheet bytes independently", t => {
  const folder = fixture(t);
  const source = stagePages({output:join(folder, "source")});
  const htmlPath = join(source, "index.html");
  const html = readFileSync(htmlPath, "utf8").replace(/href="frontend\/styles\.css\?v=[^"]+"/,
    'href="./frontend/styles.css?theme=dark&amp;v=old#palette"');
  writeFileSync(htmlPath, `${html}\n<!-- <script src="frontend/app.js?v=comment"></script> -->`);

  const stage = (name, neonBackendURL) => {
    const output = stagePages({root:source, output:join(folder,name), neonBackendURL});
    const page = readFileSync(join(output, "index.html"), "utf8");
    return {page, assets:new Map([...page.matchAll(/(?:src|href)="(?:\.\/)?((?:frontend\/[^"?]+|version)\.(?:js|css))\?[^"#]*?v=([a-f0-9]{16})(?=["#])/g)]
      .map(([,file,fingerprint]) => [file,fingerprint]))};
  };

  const first = stage("first", "https://first.example");
  const second = stage("second", "https://second.example");
  assert.notEqual(first.assets.get("frontend/config.js"), second.assets.get("frontend/config.js"));
  assert.equal(first.assets.get("frontend/app.js"), second.assets.get("frontend/app.js"));
  assert.match(first.page, /href="\.\/frontend\/styles\.css\?theme=dark&amp;v=[a-f0-9]{16}#palette"/);
  assert.match(first.page, /<!-- <script src="frontend\/app\.js\?v=comment"><\/script> -->/);

  const versionPath = join(source, "version.js");
  writeFileSync(versionPath, `${readFileSync(versionPath, "utf8")}\n// Release version changed.\n`);
  const third = stage("third", "https://second.example");
  assert.notEqual(second.assets.get("version.js"), third.assets.get("version.js"));
  assert.equal(second.assets.get("frontend/app.js"), third.assets.get("frontend/app.js"));
  assert.equal(second.assets.get("frontend/styles.css"), third.assets.get("frontend/styles.css"));
});

test("loopback is supported and invalid configuration and reused outputs are rejected", t => {
  const folder = fixture(t);
  const output = stagePages({output:join(folder, "local"), backendOrigin:"http://127.0.0.1:8080"});
  assert.equal(config(output).googleAuthBackendUrl, "http://127.0.0.1:8080");
  assert.throws(() => stagePages({output}), {code:"EEXIST"});
  for (const backendOrigin of ["http://api.example.com", "https://api.example.com/path", "https://api.example.com/#", "https://user:pass@api.example.com", "api.example.com"]) {
    const invalid = join(folder, "invalid-backend");
    assert.throws(() => stagePages({output:invalid, backendOrigin}), /backend origin/);
    assert.equal(existsSync(invalid), false);
  }
  const invalid = join(folder, "invalid-privacy");
  assert.throws(() => stagePages({output:invalid, privacyPolicyURL:"javascript:alert(1)"}), /privacy policy URL.*HTTPS/);
  assert.equal(existsSync(invalid), false);
});

test("the Apps Script build configures the live endpoint without staging recipes or legacy Drive configuration", t => {
  const folder = fixture(t);
  const appsScriptURL = "https://script.google.com/macros/s/test-deployment/exec";
  const output = stagePages({output:join(folder, "site"), appsScriptURL});
  const settings = config(output);
  assert.equal(settings.appsScriptUrl, appsScriptURL);
  assert.equal(Object.hasOwn(settings, "appsScriptCatalogMode"), false);
  assert.equal(existsSync(join(output, "public-cookbook")), false);
  for (const field of ["googleAuthBackendUrl", "googleDriveFolderId", "googleOAuthClientId", "googleOAuthRedirectUri"]) {
    assert.equal(settings[field], "");
  }
  assert.throws(() => stagePages({output:join(folder, "developer"), appsScriptURL:appsScriptURL.replace("/exec", "/dev")}), /ending in \/exec/);
  assert.throws(() => stagePages({output:join(folder, "mixed"), appsScriptURL, backendOrigin:"https://api.example.com"}), /one cookbook service/);
});

test("the Neon preview uses only the configured Neon backend", t => {
  const folder = fixture(t);
  const output = stagePages({output:join(folder,"neon"),neonBackendURL:"https://preview.example.com/"});
  const settings = config(output);
  assert.equal(settings.neonBackendUrl,"https://preview.example.com");
  for (const field of ["appsScriptUrl","googleAuthBackendUrl","googleDriveFolderId","googleOAuthClientId","googleOAuthRedirectUri"]) {
    assert.equal(settings[field],"");
  }
  assert.throws(()=>stagePages({output:join(folder,"mixed"),neonBackendURL:"https://preview.example.com",
    appsScriptURL:"https://script.google.com/macros/s/test-deployment/exec"}),/one cookbook service/);
});

test("the Pages CLI keeps the previous Apps Script URL as a local favourite scope only", t => {
  const folder=fixture(t);
  const out=join(folder,"cutover");
  const previousAppsScriptURL="https://script.google.com/macros/s/test-deployment/exec";
  const neonBackendURL="https://cookbook-api.neon.example";
  const result=spawnSync(process.execPath,[join(root,"scripts","stage-pages.cjs"),out,
    "--neon-backend-url",neonBackendURL,"--previous-apps-script-url",previousAppsScriptURL],{encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
  assert.equal(config(out).previousAppsScript,previousAppsScriptURL);
  assert.equal(config(out).appsScriptUrl,"");
  assert.equal(config(out).neonBackendUrl,neonBackendURL);
  assert.throws(()=>stagePages({output:join(folder,"no-neon"),previousAppsScriptURL}),/requires a Neon backend/);
  assert.throws(()=>stagePages({output:join(folder,"invalid"),neonBackendURL,
    previousAppsScriptURL:previousAppsScriptURL.replace("/exec","/dev")}),/ending in \/exec/);

  const rollback=stagePages({root:out,output:join(folder,"rollback"),appsScriptURL:previousAppsScriptURL});
  assert.equal(config(rollback).previousAppsScript,"");
  assert.equal(config(rollback).neonBackendUrl,"");
  assert.equal(config(rollback).appsScriptUrl,previousAppsScriptURL);
});
