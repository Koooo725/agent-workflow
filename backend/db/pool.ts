import "dotenv/config";
import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is required.");
}

export const pool = new Pool({
  connectionString,
});

export async function query<T = unknown>(text: string, params?: unknown[]) {
  return pool.query(text, params);
}

export async function checkDatabaseConnection() {
  const result = await pool.query("select now() as now");
  return result.rows[0];
}
