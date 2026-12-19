import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type pg from "pg";

/** Any constant works; it just has to be the same for every instance. */
const MIGRATION_LOCK_ID = 727_001;

/**
 * Applies pending migrations from `folder`. A Postgres advisory lock makes
 * concurrent instances (e.g. two replicas starting together) wait their turn
 * instead of racing; the second one finds nothing left to apply.
 */
export async function runMigrations(pool: pg.Pool, folder = "drizzle"): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("select pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    await migrate(drizzle(client), { migrationsFolder: folder });
  } finally {
    await client.query("select pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]).catch(() => {});
    client.release();
  }
}
