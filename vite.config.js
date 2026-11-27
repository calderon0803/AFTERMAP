import { defineConfig } from 'vite';

/**
 * AFTERMAP build.
 * Plain ESM JavaScript, one entry point, workers bundled as modules.
 * `public/world` is served as-is: chunks are static files the game streams.
 */
export default defineConfig({
  base: './',
  server: {
    port: 5173,
    open: false,
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 1500,
  },
  optimizeDeps: {
    // The compat build ships the WASM inlined; let Vite pre-bundle it once.
    include: ['@dimforge/rapier3d-compat'],
  },
});
