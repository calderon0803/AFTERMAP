/**
 * Region packs: how the world is laid out on disk.
 *
 * A region (Cantabria) is tens of thousands of chunks. One file per chunk
 * means tens of thousands of files to write, copy and serve, so chunks are
 * packed by region of REGION_SIZE x REGION_SIZE chunks. Each pack starts with
 * a fixed-size table of where every chunk sits; the game reads that table with
 * one small HTTP Range request and then asks for exactly the bytes of the
 * chunks it needs (several neighbours in a row come in a single request, since
 * a row of chunks is contiguous in the file).
 *
 * Layout (little-endian):
 *
 *   u32 magic 'AFRP' · u16 version · u16 region size (chunks per side)
 *   i32 rx · i32 rz · u32 flags (bit 0: chunk payloads are gzip)
 *   table: REGION_SIZE² x (u32 offset, u32 length), row-major (z, then x);
 *          length 0 = no chunk there (outside the world)
 *   chunk payloads, in table order
 *
 * Payloads are chunks in the world's format (binary codec or JSON text),
 * gzip-compressed: static hosts rarely compress application/octet-stream, and
 * the browser inflates gzip natively (DecompressionStream) in the worker.
 */

import { chunkKey } from './chunks.ts';

const MAGIC = 0x50524641; // 'AFRP' read as little-endian u32
export const REGION_PACK_VERSION = 1;
export const REGION_SIZE = 16;
const HEADER_FIELDS_BYTES = 20;
export const REGION_HEADER_BYTES = HEADER_FIELDS_BYTES + REGION_SIZE * REGION_SIZE * 8;
const FLAG_GZIP = 1;

export const regionOf = (cx: number, cz: number): { rx: number, rz: number, key: string, slot: number } => {
  const rx = Math.floor(cx / REGION_SIZE);
  const rz = Math.floor(cz / REGION_SIZE);
  const slot = (cz - rz * REGION_SIZE) * REGION_SIZE + (cx - rx * REGION_SIZE);
  return { rx, rz, key: chunkKey(rx, rz), slot };
};

/**
 * @param entries payloads, already compressed if `gzip`
 */
export const encodeRegionPack = (rx: number, rz: number, entries: { slot: number, bytes: Uint8Array }[], gzip: boolean): Uint8Array => {
  const sorted = [...entries].sort((a, b) => a.slot - b.slot);
  const total = REGION_HEADER_BYTES + sorted.reduce((sum, entry) => sum + entry.bytes.length, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint16(4, REGION_PACK_VERSION, true);
  view.setUint16(6, REGION_SIZE, true);
  view.setInt32(8, rx, true);
  view.setInt32(12, rz, true);
  view.setUint32(16, gzip ? FLAG_GZIP : 0, true);

  let offset = REGION_HEADER_BYTES;
  for (const entry of sorted) {
    view.setUint32(HEADER_FIELDS_BYTES + entry.slot * 8, offset, true);
    view.setUint32(HEADER_FIELDS_BYTES + entry.slot * 8 + 4, entry.bytes.length, true);
    out.set(entry.bytes, offset);
    offset += entry.bytes.length;
  }
  return out;
};

export type RegionTable = {
  rx: number;
  rz: number;
  gzip: boolean;
  entry: (slot: number) => { offset: number, length: number } | null;
};

/**
 * @param buffer at least the first REGION_HEADER_BYTES of a pack
 */
export const parseRegionHeader = (buffer: ArrayBuffer): RegionTable => {
  if (buffer.byteLength < REGION_HEADER_BYTES) throw new Error('Cabecera de región incompleta');
  const view = new DataView(buffer, 0, REGION_HEADER_BYTES);
  if (view.getUint32(0, true) !== MAGIC) throw new Error('No es un paquete de región de AFTERMAP');
  const version = view.getUint16(4, true);
  if (version !== REGION_PACK_VERSION || view.getUint16(6, true) !== REGION_SIZE) {
    throw new Error(`Paquete de región v${version} no soportado; regenera el mundo`);
  }
  const table = new Uint32Array(buffer.slice(HEADER_FIELDS_BYTES, REGION_HEADER_BYTES));
  return {
    rx: view.getInt32(8, true),
    rz: view.getInt32(12, true),
    gzip: (view.getUint32(16, true) & FLAG_GZIP) !== 0,
    entry: (slot) => (table[slot * 2 + 1] > 0 ? { offset: table[slot * 2], length: table[slot * 2 + 1] } : null),
  };
};
