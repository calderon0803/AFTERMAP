/**
 * Chunk builder worker.
 *
 * Receives raw chunk JSON, returns typed arrays ready for the GPU and for Rapier.
 * Parsing cartography and extruding thousands of footprints must never happen on
 * the thread that draws frames.
 */

import { buildChunkGeometry, transferablesOf } from './geometry-builder.js';

self.onmessage = (event) => {
  const { chunk, chunkSize, requestId } = event.data;

  try {
    const built = buildChunkGeometry(chunk, chunkSize);
    self.postMessage({ requestId, built }, transferablesOf(built));
  } catch (error) {
    self.postMessage({ requestId, error: error.message });
  }
};
