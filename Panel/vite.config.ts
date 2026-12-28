import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { sharedOrbitLogos } from "../shared/lib/vite-shared-logos";
import { orbitBuildVersionPlugin } from "../shared/lib/vite-version-plugin";

export default defineConfig({
  plugins: [react(), sharedOrbitLogos(), orbitBuildVersionPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    host: true,
    port: 5173,
    proxy: {
      "/api": {
        target: "https://orbit.hsgglobalpteltd.workers.dev",
        changeOrigin: true,
      },
    },
  },
});
