import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { sharedOrbitLogos } from '../shared/lib/vite-shared-logos.js'
import { orbitBuildVersionPlugin } from '../shared/lib/vite-version-plugin.js'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), sharedOrbitLogos(), orbitBuildVersionPlugin()],
  resolve: {
    alias: [
      {
        // Exact match only: redirect barrel import to our 21-icon direct export shim
        find: /^@tabler\/icons-react$/,
        replacement: path.resolve(import.meta.dirname, 'src/core/ui/tabler-icons.ts'),
      },
    ],
  },
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      '@mantine/core',
      '@mantine/hooks',
      '@mantine/notifications',
      'lucide-react',
      'leaflet',
    ],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/@mantine/')) {
            return 'vendor-mantine';
          }
        },
      },
    },
  },
  server: {
    host: true,
    proxy: {
      '/api': {
        target: 'https://orbit.hsgglobalpteltd.workers.dev',
        changeOrigin: true,
        secure: true,
      },
    },
  },
})
