import { defineConfig } from 'vite';

// Relative base so the production build works from any folder or static host.
export default defineConfig({
  base: './',
  server: { host: true },
  build: { chunkSizeWarningLimit: 1200 },
});
