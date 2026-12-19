import { afterAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrations.js";
import { TEST_DATABASE_URL } from "./helpers.js";

const { pool } = createDb(TEST_DATABASE_URL);
afterAll(async () => pool.end());

describe("runMigrations", () => {
  it("lets several instances migrate a fresh database at once", async () => {
    await pool.query("drop table if exists leaderboard_snapshots");
    await pool.query("drop schema if exists drizzle cascade");

    await Promise.all([runMigrations(pool), runMigrations(pool), runMigrations(pool)]);

    const applied = await pool.query("select count(*)::int as n from drizzle.__drizzle_migrations");
    expect(applied.rows[0].n).toBe(1);
    const table = await pool.query("select to_regclass('public.leaderboard_snapshots') as t");
    expect(table.rows[0].t).toBe("leaderboard_snapshots");
  });
});
