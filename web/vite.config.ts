import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const api = "http://localhost:3000";

export default defineConfig({
  root: __dirname,
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist", emptyOutDir: true },
  server: {
    port: 5173,
    proxy: {
      "/scores": api,
      "/leaderboard": api,
      "/rank": api,
      "/games": api,
      "/health": api,
      "/ws": { target: api, ws: true },
    },
  },
});
