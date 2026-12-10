import { defineConfig } from 'vite';

/**
 * AFTERMAP build.
 * Plain ESM, one entry point, workers bundled as modules.
 * `public/world` is served as-is: chunks and censuses are static files the game streams.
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
    // The main bundle is ~580 kB, mostly Three.js: warn if anything big slips in.
    chunkSizeWarningLimit: 700,
  },
});
