import { existsSync } from "node:fs";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono } from "hono";

/**
 * Serves the built React app from `distDir`. Register after the API routes.
 * Browser navigations to unknown paths get index.html; API clients still get
 * the JSON 404 from the app's notFound handler.
 */
export function registerStatic(app: Hono, distDir: string): boolean {
  if (!existsSync(join(distDir, "index.html"))) return false;
  app.use("/*", serveStatic({ root: distDir }));
  app.get("/*", async (c, next) => {
    if (!c.req.header("accept")?.includes("text/html")) return next();
    return serveStatic({ path: join(distDir, "index.html") })(c, next);
  });
  return true;
}
