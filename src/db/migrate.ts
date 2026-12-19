import { loadConfig } from "../config.js";
import { createDb } from "./client.js";
import { runMigrations } from "./migrations.js";

const { DATABASE_URL } = loadConfig();
const { pool } = createDb(DATABASE_URL);

try {
  await runMigrations(pool);
  console.log("migrations applied");
} finally {
  await pool.end();
}
