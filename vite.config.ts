import { defineConfig } from 'vite';
import wasm from 'vite-plugin-wasm';

/**
 * AFTERMAP build.
 * Plain ESM JavaScript, one entry point, workers bundled as modules.
 * `public/world` is served as-is: chunks are static files the game streams.
 */
export default defineConfig({
  base: './',
  // Rapier's bundler build imports its .wasm as an ES module; the plugin turns
  // that into a streamed WebAssembly instantiation of a separate asset. The
  // top-level await it needs is fine with the es2022 target.
  plugins: [wasm()],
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
    // The main bundle is ~580 kB (mostly Three.js) and Rapier's JS ~290 kB, its
    // WASM being a separate asset: warn if anything big slips into the bundles.
    chunkSizeWarningLimit: 700,
  },
  optimizeDeps: {
    // Pre-bundling would copy the JS away from its .wasm; serve Rapier as-is.
    exclude: ['@dimforge/rapier3d'],
  },
});
