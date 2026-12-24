import {defineConfig} from "@neon/config/v1";

export default defineConfig({
  buckets: {"recipe-photos":{access:"public_read"}},
  functions: {
    cookbook: {
      name:"Cookbook API",
      source:"./neon/function.mjs",
      externalPackages:["sharp"],
      env: {
        COOKBOOK_FRONTEND_URL: {value:process.env.COOKBOOK_FRONTEND_URL ?? "http://127.0.0.1:8000/", required:true, type:"config"},
        COOKBOOK_READ_ONLY: {value:process.env.COOKBOOK_READ_ONLY ?? "true", required:true, type:"config"},
        ...(process.env.COOKBOOK_GOOGLE_CLIENT_ID && {COOKBOOK_GOOGLE_CLIENT_ID:process.env.COOKBOOK_GOOGLE_CLIENT_ID}),
        ...(process.env.COOKBOOK_GOOGLE_CLIENT_SECRET && {COOKBOOK_GOOGLE_CLIENT_SECRET:process.env.COOKBOOK_GOOGLE_CLIENT_SECRET}),
        ...(process.env.COOKBOOK_ADMIN_EMAILS && {COOKBOOK_ADMIN_EMAILS:process.env.COOKBOOK_ADMIN_EMAILS}),
        ...(process.env.COOKBOOK_ADMIN_SUBJECTS && {COOKBOOK_ADMIN_SUBJECTS:process.env.COOKBOOK_ADMIN_SUBJECTS}),
        ...(process.env.COOKBOOK_NEON_USAGE_PROJECT_ID && {COOKBOOK_NEON_USAGE_PROJECT_ID:process.env.COOKBOOK_NEON_USAGE_PROJECT_ID}),
        ...(process.env.COOKBOOK_NEON_USAGE_API_KEY && {COOKBOOK_NEON_USAGE_API_KEY:process.env.COOKBOOK_NEON_USAGE_API_KEY})
      }
    }
  }
});
