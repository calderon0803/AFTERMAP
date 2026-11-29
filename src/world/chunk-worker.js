/**
 * Chunk loader worker.
 *
 * Owns the whole path of a chunk from the network to the GPU-ready arrays:
 * an HTTP Range request into its region pack, gzip inflation, decoding and
 * geometry building. The main thread only says which bytes to fetch and
 * receives finished buffers, so streaming never costs it more than the upload.
 *
 * A job may carry several chunks that sit next to each other in the pack (a
 * row of neighbours): they arrive in one request and are built one by one,
 * each posted as soon as it is ready. Jobs can be cancelled while their
 * request is in flight, when the player has already moved on.
 *
 * Messages in:
 *   { type: 'load', jobId, url, start, end, gzip, format, chunkSize,
 *     parts: [{ key, offset, length }] }      offsets relative to `start`
 *   { type: 'cancel', jobId }
 * Messages out:
 *   { jobId, key, built }                      one per part
 *   { jobId, key, error }
 *   { jobId, done: true }                      after the last part
 */

import { decodeChunk } from '../shared/chunk-codec.js';
import { buildChunkGeometry, transferablesOf } from './geometry-builder.js';

/** @type {Map<number, AbortController>} */
const inFlight = new Map();

/**
 * @param {Uint8Array} bytes
 * @returns {Promise<ArrayBuffer>}
 */
const gunzip = (bytes) =>
  new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

/**
 * Bytes [start, end) of a file. A server that ignores Range answers 200 with
 * the whole file: still correct, just wasteful, so slice it.
 * @param {string} url
 * @param {number} start
 * @param {number} end
 * @param {AbortSignal} signal
 * @returns {Promise<Uint8Array>}
 */
const fetchRange = async (url, start, end, signal) => {
  const response = await fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` }, signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = new Uint8Array(await response.arrayBuffer());
  return response.status === 206 ? body : body.subarray(start, end);
};

const load = async (job) => {
  const controller = new AbortController();
  inFlight.set(job.jobId, controller);
  try {
    const bytes = await fetchRange(job.url, job.start, job.end, controller.signal);
    inFlight.delete(job.jobId);

    for (const part of job.parts) {
      try {
        const payload = bytes.subarray(part.offset, part.offset + part.length);
        const raw = job.gzip ? await gunzip(payload) : payload.slice().buffer;
        const chunk = job.format === 'bin' ? decodeChunk(raw) : JSON.parse(new TextDecoder().decode(raw));
        const built = buildChunkGeometry(chunk, job.chunkSize);
        self.postMessage({ jobId: job.jobId, key: part.key, built }, transferablesOf(built));
      } catch (error) {
        self.postMessage({ jobId: job.jobId, key: part.key, error: error.message });
      }
    }
  } catch (error) {
    inFlight.delete(job.jobId);
    const message = error.name === 'AbortError' ? 'cancelado' : error.message;
    for (const part of job.parts) self.postMessage({ jobId: job.jobId, key: part.key, error: message, cancelled: error.name === 'AbortError' });
  }
  self.postMessage({ jobId: job.jobId, done: true });
};

self.onmessage = (event) => {
  const message = event.data;
  if (message.type === 'cancel') inFlight.get(message.jobId)?.abort();
  else if (message.type === 'load') load(message);
};
