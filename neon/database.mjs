import pg from "pg";

export function createNeonPool(env = process.env, max = 4) {
  if (!env.DATABASE_URL) throw new Error("Load database credentials for the intended Neon branch.");
  const url = new URL(env.DATABASE_URL);
  if (url.hostname.endsWith(".neon.tech")) url.searchParams.set("sslmode", "verify-full");
  return new pg.Pool({connectionString:url.href, max, idleTimeoutMillis:10_000});
}
