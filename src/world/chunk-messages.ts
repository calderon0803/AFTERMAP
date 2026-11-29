/**
 * The contract between the chunk manager (main thread) and the chunk workers.
 */

import type { BuiltChunk } from '../shared/types.ts';

/** Fetch bytes [start, end) of a region pack and build the chunks inside. */
export type LoadJob = {
  type: 'load';
  jobId: number;
  url: string;
  start: number;
  end: number;
  gzip: boolean;
  format: 'bin' | 'json';
  chunkSize: number;
  /** Offsets relative to `start`. */
  parts: { key: string; offset: number; length: number }[];
};

export type CancelJob = { type: 'cancel'; jobId: number };

export type WorkerRequest = LoadJob | CancelJob;

export type WorkerReply =
  | { jobId: number; key: string; built: BuiltChunk }
  | { jobId: number; key: string; error: string; cancelled?: boolean }
  | { jobId: number; done: true };
