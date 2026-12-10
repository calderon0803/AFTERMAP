/**
 * Binary chunk format.
 *
 * Shared by the pipeline (encodes, in Node) and the chunk worker (decodes, in
 * the browser). No dependencies: DataView and TextEncoder exist in both.
 *
 * Coordinates are integer centimetres relative to the chunk's corner. The
 * pipeline already rounds every coordinate to the centimetre, so this is
 * lossless: a decoded chunk is identical to the JSON one, while each vertex
 * costs 8 bytes instead of ~16 characters. Relative coordinates also keep the
 * values small and well inside int32 however far the chunk is from the origin.
 *
 * Layout (little-endian, every field 4-byte aligned):
 *
 *   header   u32 magic 'AFMC' · u16 version · u16 reserved
 *            i32 cx · i32 cz · f32 chunkSize
 *   strings  u32 count, then per string u16 byte length + UTF-8 bytes; padded to 4
 *   counts   u32 buildings · u32 roads · u32 areas
 *   building u32 id · u32 kind · u32 name (NONE = absent)
 *            i32 height cm · i32 minHeight cm · i32 levels (-1 = absent)
 *            u32 ring count (outer first, then holes) · rings
 *   road     u32 id · u32 kind · i32 width cm · ring
 *   area     u32 id · u32 kind · ring
 *   ring     u32 point count · byte length of the point data · point data,
 *            padded to 4. Point data is (dx cm, dz cm) per point as zigzag
 *            varints: the first point relative to the chunk corner, each next
 *            one to the point before it. Neighbouring vertices are close, so
 *            most deltas take 1-2 bytes instead of 4.
 *   terrain  u32 samples per side (0 = flat world, nothing follows) · i32 first
 *            height dm · u32 byte length · zigzag varint deltas in dm of the
 *            remaining samples (row-major, each to the one before), padded to 4.
 *            Ground is smooth, so most deltas fit in one or two bytes; the
 *            pipeline rounds heights to the decimetre, so this is lossless.
 *
 * Strings (ids, kinds, names) are stored once and referenced by index: kinds
 * repeat in every feature, and ids are kept as strings because the
 * municipal census finds a clicked building by them.
 */

import { chunkKey } from './chunks.ts';
import type { ChunkArea, ChunkBuilding, ChunkData, ChunkRoad, FlatRing } from './types.ts';

const MAGIC = 0x434d4641; // 'AFMC' read as little-endian u32
export const CHUNK_FORMAT_VERSION = 4;
const NONE = 0xffffffff;

/**
 * Zigzag varint deltas of a flat ring, in centimetres from the chunk corner.
 * @param flat [x, z, x, z, ...] meters
 */
/** Appends a zigzag LEB128 varint: small negatives become small positives, then 7 bits per byte. */
const pushVarint = (out: number[], value: number): void => {
  let raw = value < 0 ? -value * 2 - 1 : value * 2;
  while (raw >= 0x80) {
    out.push((raw % 0x80) | 0x80);
    raw = Math.floor(raw / 0x80);
  }
  out.push(raw);
};

const encodeRingPoints = (flat: number[], originX: number, originZ: number): Uint8Array => {
  const out: number[] = [];
  const push = (value: number): void => pushVarint(out, value);
  let previousX = 0;
  let previousZ = 0;
  for (let i = 0; i < flat.length; i += 2) {
    const x = Math.round((flat[i] - originX) * 100);
    const z = Math.round((flat[i + 1] - originZ) * 100);
    push(x - previousX);
    push(z - previousZ);
    previousX = x;
    previousZ = z;
  }
  return Uint8Array.from(out);
};

/**
 * @param chunk chunk as produced by the chunker ({ key, cx, cz, buildings, roads, areas })
 * @param chunkSize meters
 */
export const encodeChunk = (chunk: ChunkData, chunkSize: number): ArrayBuffer => {
  const originX = chunk.cx * chunkSize;
  const originZ = chunk.cz * chunkSize;

  // ---------------------------------------------------------------- strings
  const stringIndex: Map<string, number> = new Map();
  const stringBytes: Uint8Array[] = [];
  const encoder = new TextEncoder();
  const ref = (value: string | null | undefined): number => {
    if (value === null || value === undefined) return NONE;
    const text = String(value);
    let index = stringIndex.get(text);
    if (index === undefined) {
      index = stringBytes.length;
      const bytes = encoder.encode(text);
      if (bytes.length > 0xffff) throw new Error(`Cadena demasiado larga en el chunk ${chunk.key}`);
      stringIndex.set(text, index);
      stringBytes.push(bytes);
    }
    return index;
  };

  const buildings = chunk.buildings ?? [];
  const roads = chunk.roads ?? [];
  const areas = chunk.areas ?? [];

  // Resolve every string first so the table can be written before the features.
  const buildingRefs = buildings.map((b) => [ref(b.id), ref(b.kind), ref(b.name)]);
  const roadRefs = roads.map((r) => [ref(r.id), ref(r.kind)]);
  const areaRefs = areas.map((a) => [ref(a.id), ref(a.kind)]);

  // ------------------------------------------------------------------- size
  /** Encoded point data per ring, computed once for both sizing and writing. */
  const ringData = new Map<FlatRing, Uint8Array>();
  const ringBytes = (flat: FlatRing): number => {
    let data = ringData.get(flat);
    if (!data) {
      data = encodeRingPoints(flat, originX, originZ);
      ringData.set(flat, data);
    }
    return 8 + ((data.length + 3) & ~3);
  };
  let stringsSize = 4;
  for (const bytes of stringBytes) stringsSize += 2 + bytes.length;
  stringsSize = (stringsSize + 3) & ~3;

  let size = 20 + stringsSize + 12;
  for (const b of buildings) {
    size += 28;
    for (const ring of [b.ring, ...(b.holes ?? [])]) size += ringBytes(ring);
  }
  for (const r of roads) size += 12 + ringBytes(r.path);
  for (const a of areas) size += 8 + ringBytes(a.ring);

  // Terrain: first height absolute, then deltas.
  const terrain = chunk.terrain;
  const heightsDm = terrain ? Array.from(terrain.heights, (h) => Math.round(h * 10)) : [];
  const terrainData: number[] = [];
  for (let i = 1; i < heightsDm.length; i += 1) pushVarint(terrainData, heightsDm[i] - heightsDm[i - 1]);
  size += terrain ? 12 + ((terrainData.length + 3) & ~3) : 4;

  // ------------------------------------------------------------------ write
  const buffer = new ArrayBuffer(size);
  const view = new DataView(buffer);
  const bytesOut = new Uint8Array(buffer);
  let offset = 0;

  const u32 = (value: number): void => {
    view.setUint32(offset, value, true);
    offset += 4;
  };
  const i32 = (value: number): void => {
    view.setInt32(offset, value, true);
    offset += 4;
  };
  const f32 = (value: number): void => {
    view.setFloat32(offset, value, true);
    offset += 4;
  };
  const cm = (meters: number): number => Math.round(meters * 100);
  const ring = (flat: FlatRing): void => {
    // Every ring was encoded while sizing the buffer.
    const data = ringData.get(flat) as Uint8Array;
    u32(flat.length / 2);
    u32(data.length);
    bytesOut.set(data, offset);
    offset = (offset + data.length + 3) & ~3;
  };

  u32(MAGIC);
  view.setUint16(offset, CHUNK_FORMAT_VERSION, true);
  view.setUint16(offset + 2, 0, true);
  offset += 4;
  i32(chunk.cx);
  i32(chunk.cz);
  f32(chunkSize);

  u32(stringBytes.length);
  for (const bytes of stringBytes) {
    view.setUint16(offset, bytes.length, true);
    offset += 2;
    bytesOut.set(bytes, offset);
    offset += bytes.length;
  }
  offset = (offset + 3) & ~3;

  u32(buildings.length);
  u32(roads.length);
  u32(areas.length);

  buildings.forEach((b, index) => {
    const [id, kind, name] = buildingRefs[index];
    u32(id);
    u32(kind);
    u32(name);
    i32(cm(b.h));
    i32(cm(b.minH ?? 0));
    i32(b.levels !== null && Number.isFinite(b.levels) ? Math.round(b.levels) : -1);
    const rings = [b.ring, ...(b.holes ?? [])];
    u32(rings.length);
    for (const r of rings) ring(r);
  });

  roads.forEach((r, index) => {
    const [id, kind] = roadRefs[index];
    u32(id);
    u32(kind);
    i32(cm(r.width));
    ring(r.path);
  });

  areas.forEach((a, index) => {
    const [id, kind] = areaRefs[index];
    u32(id);
    u32(kind);
    ring(a.ring);
  });

  if (terrain) {
    u32(terrain.samples);
    i32(heightsDm[0]);
    u32(terrainData.length);
    bytesOut.set(terrainData, offset);
    offset = (offset + terrainData.length + 3) & ~3;
  } else {
    u32(0);
  }

  if (offset !== size) throw new Error(`Tamaño de chunk mal calculado (${offset} != ${size})`);
  return buffer;
};

export const decodeChunk = (buffer: ArrayBuffer): ChunkData => {
  const view = new DataView(buffer);
  const bytesIn = new Uint8Array(buffer);
  let offset = 0;

  const u32 = () => {
    const value = view.getUint32(offset, true);
    offset += 4;
    return value;
  };
  const i32 = () => {
    const value = view.getInt32(offset, true);
    offset += 4;
    return value;
  };
  const f32 = () => {
    const value = view.getFloat32(offset, true);
    offset += 4;
    return value;
  };

  if (u32() !== MAGIC) throw new Error('No es un chunk binario de AFTERMAP');
  const version = view.getUint16(offset, true);
  offset += 4;
  if (version !== CHUNK_FORMAT_VERSION) {
    throw new Error(`Versión de chunk ${version} no soportada (se esperaba ${CHUNK_FORMAT_VERSION}); regenera el mundo`);
  }
  const cx = i32();
  const cz = i32();
  const chunkSize = f32();
  const originX = cx * chunkSize;
  const originZ = cz * chunkSize;

  const decoder = new TextDecoder();
  const strings: string[] = new Array(u32());
  for (let i = 0; i < strings.length; i += 1) {
    const length = view.getUint16(offset, true);
    offset += 2;
    strings[i] = decoder.decode(bytesIn.subarray(offset, offset + length));
    offset += length;
  }
  offset = (offset + 3) & ~3;
  const str = (index: number): string | null => (index === NONE ? null : strings[index]);

  const baseX = Math.round(originX * 100);
  const baseZ = Math.round(originZ * 100);
  const ring = () => {
    const count = u32();
    const length = u32();
    const flat = new Array(count * 2);
    let cursor = offset;
    let x = 0;
    let z = 0;
    for (let i = 0; i < count; i += 1) {
      // Zigzag LEB128, inlined: this loop runs once per vertex of the city.
      let shift = 0;
      let raw = 0;
      let byte;
      do {
        byte = bytesIn[cursor++];
        raw += (byte & 0x7f) * 2 ** shift;
        shift += 7;
      } while (byte & 0x80);
      x += raw % 2 === 0 ? raw / 2 : -(raw + 1) / 2;

      shift = 0;
      raw = 0;
      do {
        byte = bytesIn[cursor++];
        raw += (byte & 0x7f) * 2 ** shift;
        shift += 7;
      } while (byte & 0x80);
      z += raw % 2 === 0 ? raw / 2 : -(raw + 1) / 2;

      // Back to meters on the pipeline's centimetre grid, so values match the
      // JSON format exactly (x / 100 rather than x * 0.01).
      flat[i * 2] = (baseX + x) / 100;
      flat[i * 2 + 1] = (baseZ + z) / 100;
    }
    if (cursor - offset !== length) throw new Error('Chunk binario corrupto (anillo)');
    offset = (offset + length + 3) & ~3;
    return flat;
  };

  const buildingCount = u32();
  const roadCount = u32();
  const areaCount = u32();

  const buildings: ChunkBuilding[] = new Array(buildingCount);
  for (let i = 0; i < buildingCount; i += 1) {
    const id = str(u32()) ?? '';
    const kind = str(u32()) ?? 'other';
    const name = str(u32());
    const h = i32() / 100;
    const minH = i32() / 100;
    const levels = i32();
    const ringCount = u32();
    const outer = ring();
    const holes: FlatRing[] = [];
    for (let r = 1; r < ringCount; r += 1) holes.push(ring());
    buildings[i] = {
      id,
      kind,
      name,
      h,
      minH,
      levels: levels < 0 ? null : levels,
      ring: outer,
      ...(holes.length ? { holes } : {}),
    };
  }

  const roads: ChunkRoad[] = new Array(roadCount);
  for (let i = 0; i < roadCount; i += 1) {
    const id = str(u32()) ?? '';
    const kind = str(u32()) ?? 'residential';
    const width = i32() / 100;
    roads[i] = { id, kind, width, path: ring() };
  }

  const areas: ChunkArea[] = new Array(areaCount);
  for (let i = 0; i < areaCount; i += 1) {
    const id = str(u32()) ?? '';
    const kind = str(u32()) ?? 'paved';
    areas[i] = { id, kind, ring: ring() };
  }

  // Terrain: absent (0 samples) in flat worlds.
  let terrain: ChunkData['terrain'];
  const samples = u32();
  if (samples > 0) {
    const heights = new Float32Array(samples * samples);
    let height = i32();
    const length = u32();
    let cursor = offset;
    heights[0] = height / 10;
    for (let i = 1; i < heights.length; i += 1) {
      let shift = 0;
      let raw = 0;
      let byte;
      do {
        byte = bytesIn[cursor++];
        raw += (byte & 0x7f) * 2 ** shift;
        shift += 7;
      } while (byte & 0x80);
      height += raw % 2 === 0 ? raw / 2 : -(raw + 1) / 2;
      heights[i] = height / 10;
    }
    if (cursor - offset !== length) throw new Error('Chunk binario corrupto (terreno)');
    offset = (offset + length + 3) & ~3;
    terrain = { samples, heights };
  }

  return { key: chunkKey(cx, cz), cx, cz, buildings, roads, areas, ...(terrain ? { terrain } : {}) };
};
