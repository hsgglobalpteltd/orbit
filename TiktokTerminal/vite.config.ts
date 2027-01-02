import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { sharedOrbitLogos } from "../shared/lib/vite-shared-logos";
import { orbitBuildVersionPlugin } from "../shared/lib/vite-version-plugin";

export default defineConfig({
  plugins: [react(), sharedOrbitLogos(), orbitBuildVersionPlugin()],
  server: {
    host: true,
    port: 5176,
    strictPort: true,
    proxy: {
      "/api": {
        target: "https://orbit.hsgglobalpteltd.workers.dev",
        changeOrigin: true,
        secure: true,
      },
    },
  },
});
