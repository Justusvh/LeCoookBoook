import {createReadStream} from "node:fs";
import {mkdtemp, readFile, realpath, rm, stat} from "node:fs/promises";
import {createServer} from "node:http";
import {tmpdir} from "node:os";
import {extname, isAbsolute, join, relative, resolve, sep} from "node:path";
import {Readable} from "node:stream";
import {pipeline} from "node:stream/promises";
import {parseEnv} from "node:util";
import {createCookbookFunction} from "../neon/function.mjs";
import pages from "./stage-pages.cjs";

const host = "127.0.0.1";
const port = 8000;
const origin = `http://${host}:${port}`;
const previewKeys = new Set([
  "COOKBOOK_NEON_USAGE_PROJECT_ID", "COOKBOOK_NEON_USAGE_API_KEY"
]);
const pageFiles = new Map([
  ["/", "index.html"],
  ["/stLucia", "stLucia.html"]
]);
const contentTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json"],
  [".webmanifest", "application/manifest+json"],
  [".png", "image/png"],
  [".webp", "image/webp"]
]);

function configurationError(message) {
  return Object.assign(new Error(message), {code:"previewConfiguration"});
}

async function readEnvironment(name, {optional = false} = {}) {
  try {
    return parseEnv(await readFile(new URL(`../${name}`, import.meta.url), "utf8"));
  } catch (error) {
    if (optional && error.code === "ENOENT") return {};
    throw configurationError(`Could not read ${name}. See the Neon guide for preview setup.`);
  }
}

function environmentURL(value) {
  try { return new URL(value); }
  catch { return null; }
}

async function loadConfiguration() {
  const [staging, auth, overrides] = await Promise.all([
    readEnvironment(".env.local"),
    readEnvironment(".env.neon-auth", {optional:true}),
    readEnvironment(".env.neon-preview", {optional:true})
  ]);
  const database = environmentURL(staging.DATABASE_URL);
  if (staging.NEON_BRANCH !== "cookbook-staging" ||
      !/^br-[a-z0-9][a-z0-9-]*$/.test(staging.NEON_BRANCH_ID ?? "") ||
      !/^\.compute(?:\.[a-z0-9-]+)+\.neon\.tech$/.test(staging.NEON_FUNCTION_HOST_SUFFIX ?? "") ||
      !["postgres:", "postgresql:"].includes(database?.protocol) || !database.hostname.endsWith(".neon.tech")) {
    throw configurationError(".env.local must contain the cookbook-staging Neon branch configuration.");
  }
  if (Object.keys(overrides).some(key => !previewKeys.has(key))) {
    throw configurationError(".env.neon-preview may only set Neon usage settings.");
  }

  const mediaEndpoint = environmentURL(staging.AWS_ENDPOINT_URL_S3);
  const stagingMedia = mediaEndpoint?.protocol === "https:" &&
    mediaEndpoint.hostname.startsWith(`${staging.NEON_BRANCH_ID}.`) && mediaEndpoint.hostname.endsWith(".neon.tech") &&
    staging.AWS_REGION && staging.AWS_ACCESS_KEY_ID && staging.AWS_SECRET_ACCESS_KEY;
  if (stagingMedia) {
    // The Object Storage client reads credentials from this process environment.
    delete process.env.AWS_PROFILE;
    for (const key of ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_CREDENTIAL_EXPIRATION"]) {
      if (staging[key]) process.env[key] = staging[key];
      else delete process.env[key];
    }
  }

  return {
    DATABASE_URL:staging.DATABASE_URL,
    NEON_BRANCH_ID:staging.NEON_BRANCH_ID,
    NEON_FUNCTION_HOST_SUFFIX:staging.NEON_FUNCTION_HOST_SUFFIX,
    AWS_ENDPOINT_URL_S3:stagingMedia ? staging.AWS_ENDPOINT_URL_S3 : undefined,
    AWS_REGION:stagingMedia ? staging.AWS_REGION : undefined,
    COOKBOOK_FRONTEND_URL:`${origin}/`,
    COOKBOOK_READ_ONLY:auth.COOKBOOK_READ_ONLY ?? "true",
    COOKBOOK_GOOGLE_CLIENT_ID:auth.COOKBOOK_GOOGLE_CLIENT_ID,
    COOKBOOK_GOOGLE_CLIENT_SECRET:auth.COOKBOOK_GOOGLE_CLIENT_SECRET,
    COOKBOOK_ADMIN_EMAILS:auth.COOKBOOK_ADMIN_EMAILS,
    COOKBOOK_ADMIN_SUBJECTS:auth.COOKBOOK_ADMIN_SUBJECTS,
    ...overrides
  };
}

function sendText(response, status, message) {
  response.writeHead(status, {"Content-Type":"text/plain; charset=utf-8", "Cache-Control":"no-store"});
  response.end(message);
}

async function serveFile(request, response, pathname, siteRoot) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("Allow", "GET, HEAD");
    return sendText(response, 405, "Method not allowed.");
  }
  const resolved = resolve(siteRoot, pageFiles.get(pathname) ?? `.${decodeURIComponent(pathname)}`);
  const fromRoot = relative(siteRoot, resolved);
  if (fromRoot === ".." || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
    return sendText(response, 404, "File not found.");
  }
  const path = await realpath(resolved);
  if (path !== resolved) return sendText(response, 404, "File not found.");
  const info = await stat(path);
  if (!info.isFile()) return sendText(response, 404, "File not found.");
  response.writeHead(200, {
    "Content-Type":contentTypes.get(extname(path)) ?? "text/plain; charset=utf-8",
    "Content-Length":info.size,
    "Cache-Control":"no-store",
    "X-Content-Type-Options":"nosniff"
  });
  if (request.method === "HEAD") return response.end();
  await pipeline(createReadStream(path), response);
}

function previewServer(cookbook, siteRoot) {
  return createServer(async (request, response) => {
    try {
      if (!request.url?.startsWith("/")) return sendText(response, 400, "Invalid request URL.");
      const url = new URL(`${origin}${request.url}`);
      if (url.pathname !== "/health" && !url.pathname.startsWith("/api/") && !url.pathname.startsWith("/auth/")) {
        return await serveFile(request, response, url.pathname, siteRoot);
      }
      const method = request.method;
      const body = method === "GET" || method === "HEAD" ? {} : {body:Readable.toWeb(request), duplex:"half"};
      const result = await cookbook.handle(new Request(url, {method, headers:request.headers, ...body}));
      for (const [name, value] of result.headers) response.setHeader(name, value);
      response.writeHead(result.status);
      if (!result.body || method === "HEAD") return response.end();
      await pipeline(Readable.fromWeb(result.body), response);
    } catch (error) {
      if (response.headersSent || response.destroyed) return response.destroy();
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return sendText(response, 404, "File not found.");
      if (error instanceof URIError) return sendText(response, 400, "Invalid request URL.");
      console.error("Local cookbook preview request failed.");
      sendText(response, 500, "Local cookbook preview request failed.");
    }
  });
}

async function runPreview() {
  const env = await loadConfiguration();
  const output = await mkdtemp(join(tmpdir(), "lecoookboook-neon-preview-"));
  let cookbook;
  try {
    const staged = pages.stagePages({output:join(output, "site"), neonBackendURL:origin});
    cookbook = createCookbookFunction(env);
    const server = previewServer(cookbook, await realpath(staged));
    await new Promise((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen(port, host, resolveListen);
    });
    console.log(`Neon cookbook preview listening on ${origin}/`);
    const close = () => server.close();
    process.once("SIGINT", close);
    process.once("SIGTERM", close);
    await new Promise(resolveClosed => server.once("close", resolveClosed));
    process.off("SIGINT", close);
    process.off("SIGTERM", close);
  } finally {
    try {
      await cookbook?.close();
    } finally {
      await rm(output, {recursive:true, force:true});
    }
  }
}

runPreview().catch(error => {
  const message = error.code === "previewConfiguration" ? error.message :
    error.code === "EADDRINUSE" ? `Port ${port} is already in use.` : "Could not start the Neon cookbook preview.";
  console.error(message);
  process.exitCode = 1;
});
