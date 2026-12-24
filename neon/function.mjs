import {createNeonPool} from "./database.mjs";
import {createNeonHandler} from "./handler.mjs";
import {createNeonStore} from "./store.mjs";

export function createCookbookFunction(env = process.env) {
  const pool = createNeonPool(env);
  pool.on("error", error => console.error("Neon cookbook database connection interrupted.", {code:error.code}));
  const store = createNeonStore(pool);
  const neonOrigin = env.NEON_BRANCH_ID && env.NEON_FUNCTION_HOST_SUFFIX
    ? `https://${env.NEON_BRANCH_ID}-cookbook${env.NEON_FUNCTION_HOST_SUFFIX}` : null;
  const list = name => (env[name] ?? "").split(",").map(item => item.trim()).filter(Boolean);
  let photoStore;
  const media = env.AWS_ENDPOINT_URL_S3 && env.AWS_REGION ? {
    async savePhotos(recipe) {
      photoStore ??= import("./photos.mjs").then(({createNeonPhotos}) => createNeonPhotos(env));
      return (await photoStore).savePhotos(recipe);
    }
  } : null;
  const handle = createNeonHandler({
    frontendURL:env.COOKBOOK_FRONTEND_URL ?? "http://127.0.0.1:8000/",
    backendOrigin:env.COOKBOOK_BACKEND_ORIGIN ?? neonOrigin ?? "http://127.0.0.1:8787/",
    googleClientId:env.COOKBOOK_GOOGLE_CLIENT_ID,
    googleClientSecret:env.COOKBOOK_GOOGLE_CLIENT_SECRET,
    adminEmails:list("COOKBOOK_ADMIN_EMAILS"),
    adminSubjects:list("COOKBOOK_ADMIN_SUBJECTS"),
    readOnly:env.COOKBOOK_READ_ONLY === "true",
    usageProjectId:env.COOKBOOK_NEON_USAGE_PROJECT_ID?.trim(),
    usageApiKey:env.COOKBOOK_NEON_USAGE_API_KEY?.trim(),
    store,
    media
  });
  return {handle, close:() => pool.end()};
}

let cookbook;
export default {
  fetch(request) {
    cookbook ??= createCookbookFunction();
    return cookbook.handle(request);
  }
};
