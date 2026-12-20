import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { sharedOrbitLogos } from "../shared/lib/vite-shared-logos";

export default defineConfig({
  plugins: [react(), sharedOrbitLogos()],
  server: {
    host: true,
    proxy: {
      "/api": {
        target: "https://orbit.hsgglobalpteltd.workers.dev",
        changeOrigin: true,
        secure: true,
      },
    },
  },
});
