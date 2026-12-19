import { z } from "zod";

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgres://arcade:arcade@localhost:5432/arcade"),
  SNAPSHOT_INTERVAL_MS: z.coerce.number().int().min(1000).default(60_000),
  /** Built React app. The API serves it when the folder exists. */
  WEB_DIST: z.string().min(1).default("web/dist"),
  /** Apply pending Drizzle migrations at startup (safe with many instances). */
  RUN_MIGRATIONS: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
});

export type Config = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid environment: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
