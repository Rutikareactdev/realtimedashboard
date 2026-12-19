import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Integration tests share one Redis database, so run files one at a time.
    fileParallelism: false,
    testTimeout: 15_000,
  },
});
