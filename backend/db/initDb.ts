import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "./pool.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function initDb() {
  const schemaPath = path.resolve(__dirname, "schema.sql");
  const schema = fs.readFileSync(schemaPath, "utf-8");

  await pool.query(schema);

  console.log("[db] Database schema initialized successfully.");

  await pool.end();
}

initDb().catch(async (error) => {
  console.error("[db] Failed to initialize database schema:", error);

  await pool.end();

  process.exit(1);
});
