import {readFile} from "node:fs/promises";
import {createNeonPool} from "./database.mjs";

const pool = createNeonPool(process.env, 1);
try {
  await pool.query(await readFile(new URL("./schema.sql", import.meta.url), "utf8"));
  console.log("Cookbook schema is ready.");
} finally {
  await pool.end();
}
