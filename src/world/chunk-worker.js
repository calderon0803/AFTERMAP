/**
 * Chunk builder worker.
 *
 * Receives a chunk (binary ArrayBuffer, or an already parsed JSON object for
 * debug worlds), returns typed arrays ready for the GPU and for Rapier.
 * Decoding cartography and extruding thousands of footprints must never happen
 * on the thread that draws frames.
 */

import { decodeChunk } from '../shared/chunk-codec.js';
import { buildChunkGeometry, transferablesOf } from './geometry-builder.js';

self.onmessage = (event) => {
  const { chunk, chunkSize, requestId } = event.data;

  try {
    const data = chunk instanceof ArrayBuffer ? decodeChunk(chunk) : chunk;
    const built = buildChunkGeometry(data, chunkSize);
    self.postMessage({ requestId, built }, transferablesOf(built));
  } catch (error) {
    self.postMessage({ requestId, error: error.message });
  }
};
