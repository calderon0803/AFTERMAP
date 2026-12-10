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
 * request is in flight, when the camera has already moved on.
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

import { decodeChunk } from '../shared/chunk-codec.ts';
import type { ChunkData } from '../shared/types.ts';
import type { LoadJob, WorkerReply, WorkerRequest } from './chunk-messages.ts';
import { buildChunkGeometry, transferablesOf } from './geometry-builder.ts';

const inFlight = new Map<number, AbortController>();

/**
 * Posts a reply to the chunk manager. The options form of postMessage is the
 * same for a worker scope and a window, which is what the DOM typings see.
 */
const reply = (message: WorkerReply, transfer: Transferable[] = []): void => self.postMessage(message, { transfer });

const gunzip = (bytes: Uint8Array): Promise<ArrayBuffer> =>
  new Response(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

/**
 * Bytes [start, end) of a file. A server that ignores Range answers 200 with
 * the whole file: still correct, just wasteful, so slice it.
 */
const fetchRange = async (url: string, start: number, end: number, signal: AbortSignal): Promise<Uint8Array> => {
  const response = await fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` }, signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = new Uint8Array(await response.arrayBuffer());
  return response.status === 206 ? body : body.subarray(start, end);
};

const load = async (job: LoadJob): Promise<void> => {
  const controller = new AbortController();
  inFlight.set(job.jobId, controller);
  try {
    const bytes = await fetchRange(job.url, job.start, job.end, controller.signal);
    inFlight.delete(job.jobId);

    for (const part of job.parts) {
      try {
        const payload = bytes.subarray(part.offset, part.offset + part.length);
        const raw = job.gzip ? await gunzip(payload) : (payload.slice().buffer as ArrayBuffer);
        const chunk: ChunkData = job.format === 'bin' ? decodeChunk(raw) : JSON.parse(new TextDecoder().decode(raw));
        const built = buildChunkGeometry(chunk, job.chunkSize);
        reply({ jobId: job.jobId, key: part.key, built }, transferablesOf(built));
      } catch (error) {
        reply({ jobId: job.jobId, key: part.key, error: (error as Error).message });
      }
    }
  } catch (error) {
    inFlight.delete(job.jobId);
    const cancelled = (error as Error).name === 'AbortError';
    const message = cancelled ? 'cancelado' : (error as Error).message;
    for (const part of job.parts) reply({ jobId: job.jobId, key: part.key, error: message, cancelled });
  }
  reply({ jobId: job.jobId, done: true });
};

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const message = event.data;
  if (message.type === 'cancel') inFlight.get(message.jobId)?.abort();
  else if (message.type === 'load') load(message);
};
