/**
 * OpenStreetMap PBF reader for the world pipeline. Node only, no dependencies.
 *
 * A regional extract (Geofabrik) is millions of nodes, most of which the game
 * never needs (contour points of fields, untagged vertices of paths nobody
 * kept). Holding them all as objects would take gigabytes, so the file is
 * read in three passes, in the order PBF guarantees inside a sorted extract
 * (nodes, then ways, then relations), each pass keeping only what the next
 * one needs:
 *
 *   1. relations: the wanted ones, and the ids of their member ways and nodes
 *   2. ways: the wanted ones plus those members, and the ids of their nodes
 *   3. nodes: coordinates of exactly those ids (way nodes and member nodes)
 *
 * The result is handed out as Overpass-like elements (`out geom`: ways and
 * relation members carry their coordinates), so osm-to-features.js works on
 * either source unchanged.
 *
 * Format: https://wiki.openstreetmap.org/wiki/PBF_Format
 */

import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

import type { OsmElement, Tags } from './osm-types.ts';

const textDecoder = new TextDecoder();

// ------------------------------------------------------------------ protobuf

/** Minimal protobuf cursor over a byte range. */
type Cursor = { bytes: Uint8Array; pos: number; end: number };

/** Field visitor: consume the value at the cursor, or return false to skip it. */
type Visitor = (field: number, wire: number, r: Cursor) => boolean | void;

type PbfMember = { type: string; ref: number; role: string };
type PbfRelation = { id: number; tags: Tags; members: PbfMember[] };

const reader = (bytes: Uint8Array, start = 0, end = bytes.length): Cursor => ({ bytes, pos: start, end });

/** Unsigned varint as a Number: exact up to 2^53, plenty for OSM ids. */
const varint = (r: Cursor): number => {
  let result = 0;
  let scale = 1;
  let byte;
  do {
    byte = r.bytes[r.pos++];
    result += (byte & 0x7f) * scale;
    scale *= 128;
  } while (byte & 0x80);
  return result;
};

/** int64 written as a plain varint: negatives take ten bytes and wrap around 2^64. */
const int64 = (r: Cursor): number => {
  const value = varint(r);
  return value >= 2 ** 63 ? value - 2 ** 64 : value;
};

const zigzag = (value: number): number => (value % 2 === 0 ? value / 2 : -(value + 1) / 2);
const sint = (r: Cursor): number => zigzag(varint(r));

/** Skips a field of the given wire type. */
const skip = (r: Cursor, wire: number): void => {
  if (wire === 0) varint(r);
  else if (wire === 1) r.pos += 8;
  else if (wire === 2) {
    // Two statements on purpose: `r.pos += varint(r)` reads r.pos before
    // varint() advances it past the length bytes.
    const length = varint(r);
    r.pos += length;
  }
  else if (wire === 5) r.pos += 4;
  else throw new Error(`Tipo de campo protobuf no soportado: ${wire}`);
};

/**
 * Iterates the fields of a message: calls `visit(field, wire, r)` with the
 * cursor at the value; `visit` must consume it (or return false to skip it).
 */
const fields = (r: Cursor, visit: Visitor): void => {
  while (r.pos < r.end) {
    const key = varint(r);
    const field = Math.floor(key / 8);
    const wire = key & 7;
    if (visit(field, wire, r) === false) skip(r, wire);
  }
};

/** Cursor over a length-delimited value; advances the parent past it. */
const sub = (r: Cursor): Cursor => {
  const length = varint(r);
  const child = reader(r.bytes, r.pos, r.pos + length);
  r.pos += length;
  return child;
};

/** Packed repeated varints. */
const packed = (r: Cursor, decode: (r: Cursor) => number = varint): number[] => {
  const child = sub(r);
  const values: number[] = [];
  while (child.pos < child.end) values.push(decode(child));
  return values;
};

// ----------------------------------------------------------------- file level

/**
 * Splits the file into its OSMData blobs (still compressed).
 * @returns Blob messages
 */
const dataBlobs = (file: Uint8Array): Uint8Array[] => {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const blobs = [];
  let pos = 0;
  while (pos < file.length) {
    const headerLength = view.getUint32(pos);
    pos += 4;
    let type = '';
    let dataSize = 0;
    fields(reader(file, pos, pos + headerLength), (field, _wire, r) => {
      if (field === 1) {
        const value = sub(r);
        type = textDecoder.decode(value.bytes.subarray(value.pos, value.end));
      } else if (field === 3) dataSize = varint(r);
      else return false;
      return true;
    });
    pos += headerLength;
    if (type === 'OSMData' || type === '') blobs.push(file.subarray(pos, pos + dataSize));
    pos += dataSize;
  }
  return blobs;
};

/**
 * Decompresses a Blob message.
 * @returns PrimitiveBlock bytes
 */
const openBlob = (blob: Uint8Array): Uint8Array => {
  // Asserted, not inferred: they are assigned inside the visitor, where
  // TypeScript cannot see it, and would otherwise stay narrowed to null.
  let raw = null as Cursor | null;
  let zlibData = null as Cursor | null;
  fields(reader(blob), (field, _wire, r) => {
    if (field === 1) raw = sub(r);
    else if (field === 3) zlibData = sub(r);
    else return false;
    return true;
  });
  if (raw) return raw.bytes.subarray(raw.pos, raw.end);
  if (zlibData) return inflateSync(zlibData.bytes.subarray(zlibData.pos, zlibData.end));
  throw new Error('Bloque PBF con compresión no soportada (solo zlib o sin comprimir)');
};

/**
 * Parses the frame of a PrimitiveBlock: string table, coordinate scaling and
 * where each primitive group is. Groups are decoded lazily by the passes.
 */
const openBlock = (bytes: Uint8Array) => {
  const strings: string[] = [];
  const groups: Cursor[] = [];
  let granularity = 100;
  let latOffset = 0;
  let lonOffset = 0;
  fields(reader(bytes), (field, _wire, r) => {
    if (field === 1) {
      fields(sub(r), (f, _w, s) => {
        if (f !== 1) return false;
        const value = sub(s);
        strings.push(textDecoder.decode(value.bytes.subarray(value.pos, value.end)));
        return true;
      });
    } else if (field === 2) groups.push(sub(r));
    else if (field === 17) granularity = varint(r);
    else if (field === 19) latOffset = int64(r);
    else if (field === 20) lonOffset = int64(r);
    else return false;
    return true;
  });
  return { strings, groups, granularity, latOffset, lonOffset };
};

type Block = ReturnType<typeof openBlock>;

/** Tags from parallel key / value string-table indices. */
const tagsOf = (strings: string[], keys: number[], values: number[]): Tags => {
  const tags: Tags = {};
  for (let i = 0; i < keys.length; i += 1) tags[strings[keys[i]]] = strings[values[i]];
  return tags;
};

/**
 * Calls `visit(group field, cursor)` for every primitive of every group.
 * Field numbers: 1 node, 2 dense nodes, 3 way, 4 relation.
 */
const forEachPrimitive = (block: Block, visit: (field: number, r: Cursor) => void): void => {
  for (const group of block.groups) {
    const r = reader(group.bytes, group.pos, group.end);
    fields(r, (field, wire, cursor) => {
      if (wire !== 2) return false;
      visit(field, sub(cursor));
      return true;
    });
  }
};

// ------------------------------------------------------------------- passes

/**
 *   kept relations matching a predicate, as elements with geometry
 */
export type OsmExtract = {
  elements: () => Generator<OsmElement>;
  relationsWhere: (predicate: (tags: Tags) => boolean) => OsmElement[];
  stats: { nodes: number, ways: number, relations: number, missingNodes: number };
};

/**
 * @param path .osm.pbf file
 */
export const readOsmPbf = async (
  path: string,
  { keepWay, keepRelation, keepNode, log = () => {} }: {
    keepWay: (tags: Record<string, string>) => boolean,
    keepRelation: (tags: Record<string, string>) => boolean,
    /** Tagged nodes to keep as elements of their own (a playground mapped as a point). */
    keepNode?: (tags: Record<string, string>) => boolean,
    log?: (message: string) => void,
  },
): Promise<OsmExtract> => {
  const file = new Uint8Array(await readFile(path));
  const blobs = dataBlobs(file);
  log(`${blobs.length} bloques de datos`);

  // Each pass inflates every block again: cheaper than keeping hundreds of MB
  // of decompressed data around between passes.
  const eachBlock = (visit: (block: Block) => void): void => {
    for (const blob of blobs) visit(openBlock(openBlob(blob)));
  };

  // 1. Relations.
  const relations = new Map<number, PbfRelation>();
  const memberWays = new Set<number>();
  /** Nodes that are members of a kept relation (admin_centre, label): resolved in pass 3. */
  const memberNodes: number[] = [];
  const memberTypes = ['node', 'way', 'relation'];
  eachBlock((block) => {
    forEachPrimitive(block, (field, r) => {
      if (field !== 4) return;
      let id = 0;
      let keys: number[] = [];
      let values: number[] = [];
      let roles: number[] = [];
      let memberIds: number[] = [];
      let types: number[] = [];
      fields(r, (f, _w, c) => {
        if (f === 1) id = varint(c);
        else if (f === 2) keys = packed(c);
        else if (f === 3) values = packed(c);
        else if (f === 8) roles = packed(c);
        else if (f === 9) memberIds = packed(c, sint);
        else if (f === 10) types = packed(c);
        else return false;
        return true;
      });
      const tags = tagsOf(block.strings, keys, values);
      if (!keepRelation(tags)) return;
      let ref = 0;
      const members = memberIds.map((delta, i) => {
        ref += delta;
        const type = memberTypes[types[i]] ?? 'node';
        if (type === 'way') memberWays.add(ref);
        else if (type === 'node') memberNodes.push(ref);
        return { type, ref, role: block.strings[roles[i]] ?? '' };
      });
      relations.set(id, { id, tags, members });
    });
  });
  log(`${relations.size} relaciones útiles, ${memberWays.size} vías miembro`);

  // 2. Ways.
  const ways = new Map<number, { tags: Tags; refs: number[]; wanted: boolean }>();
  // A plain array, not a Set: V8 caps a Set at ~16.7 million entries and a
  // regional extract can get close. Sorted and deduplicated below.
  const wantedNodes: number[] = [];
  eachBlock((block) => {
    forEachPrimitive(block, (field, r) => {
      if (field !== 3) return;
      let id = 0;
      let keys: number[] = [];
      let values: number[] = [];
      let deltas: number[] = [];
      fields(r, (f, _w, c) => {
        if (f === 1) id = varint(c);
        else if (f === 2) keys = packed(c);
        else if (f === 3) values = packed(c);
        else if (f === 8) deltas = packed(c, sint);
        else return false;
        return true;
      });
      const tags = tagsOf(block.strings, keys, values);
      const wanted = keepWay(tags);
      if (!wanted && !memberWays.has(id)) return;
      const refs = new Array(deltas?.length ?? 0);
      let ref = 0;
      for (let i = 0; i < refs.length; i += 1) {
        ref += deltas[i];
        refs[i] = ref;
        wantedNodes.push(ref);
      }
      ways.set(id, { tags, refs, wanted });
    });
  });
  // 3. Nodes: sorted unique ids and coordinates in typed arrays, looked up by
  // binary search.
  for (const ref of memberNodes) wantedNodes.push(ref);
  const sortedRefs = Float64Array.from(wantedNodes).sort();
  wantedNodes.length = 0;
  let unique = 0;
  for (let i = 0; i < sortedRefs.length; i += 1) {
    if (i === 0 || sortedRefs[i] !== sortedRefs[i - 1]) sortedRefs[unique++] = sortedRefs[i];
  }
  const nodeIds = sortedRefs.subarray(0, unique);
  log(`${ways.size} vías, ${nodeIds.length} nodos que resolver`);
  const nodeLat = new Float64Array(nodeIds.length).fill(Number.NaN);
  const nodeLon = new Float64Array(nodeIds.length).fill(Number.NaN);
  const indexOf = (id: number): number => {
    let low = 0;
    let high = nodeIds.length - 1;
    while (low <= high) {
      const mid = (low + high) >>> 1;
      const value = nodeIds[mid];
      if (value === id) return mid;
      if (value < id) low = mid + 1;
      else high = mid - 1;
    }
    return -1;
  };
  let totalNodes = 0;
  const taggedNodes: OsmElement[] = [];
  eachBlock((block) => {
    const scale = 1e-9;
    const toLat = (raw: number): number => (block.latOffset + block.granularity * raw) * scale;
    const toLon = (raw: number): number => (block.lonOffset + block.granularity * raw) * scale;
    const record = (id: number, lat: number, lon: number): void => {
      totalNodes += 1;
      const index = indexOf(id);
      if (index >= 0) {
        nodeLat[index] = lat;
        nodeLon[index] = lon;
      }
    };
    forEachPrimitive(block, (field, r) => {
      if (field === 2) {
        let ids: number[] = [];
        let lats: number[] = [];
        let lons: number[] = [];
        let keysVals: number[] = [];
        fields(r, (f, _w, c) => {
          if (f === 1) ids = packed(c, sint);
          else if (f === 8) lats = packed(c, sint);
          else if (f === 9) lons = packed(c, sint);
          else if (f === 10 && keepNode) keysVals = packed(c);
          else return false;
          return true;
        });
        let id = 0;
        let lat = 0;
        let lon = 0;
        // keys_vals: each node's key and value string indices, ended by a 0.
        let cursor = 0;
        for (let i = 0; i < ids.length; i += 1) {
          id += ids[i];
          lat += lats[i];
          lon += lons[i];
          record(id, toLat(lat), toLon(lon));
          if (keysVals.length === 0) continue;
          const keys: number[] = [];
          const values: number[] = [];
          while (cursor < keysVals.length && keysVals[cursor] !== 0) {
            keys.push(keysVals[cursor]);
            values.push(keysVals[cursor + 1]);
            cursor += 2;
          }
          cursor += 1;
          if (keys.length === 0) continue;
          const tags = tagsOf(block.strings, keys, values);
          if (keepNode?.(tags)) taggedNodes.push({ type: 'node', id, tags, lat: toLat(lat), lon: toLon(lon) });
        }
      } else if (field === 1) {
        let id = 0;
        let lat = 0;
        let lon = 0;
        let keys: number[] = [];
        let values: number[] = [];
        fields(r, (f, _w, c) => {
          if (f === 1) id = sint(c);
          else if (f === 2 && keepNode) keys = packed(c);
          else if (f === 3 && keepNode) values = packed(c);
          else if (f === 8) lat = sint(c);
          else if (f === 9) lon = sint(c);
          else return false;
          return true;
        });
        record(id, toLat(lat), toLon(lon));
        if (keys.length > 0) {
          const tags = tagsOf(block.strings, keys, values);
          if (keepNode?.(tags)) taggedNodes.push({ type: 'node', id, tags, lat: toLat(lat), lon: toLon(lon) });
        }
      }
    });
  });

  let missingNodes = 0;
  for (let i = 0; i < nodeLat.length; i += 1) if (Number.isNaN(nodeLat[i])) missingNodes += 1;
  log(`${totalNodes} nodos leídos, ${missingNodes} referenciados fuera del extracto${keepNode ? `, ${taggedNodes.length} nodos sueltos útiles` : ''}`);

  /** Overpass `out geom` geometry: missing nodes become null, as Overpass does. */
  const geometryOf = (refs: number[]): ({ lat: number; lon: number } | null)[] =>
    refs.map((ref: number) => {
      const index = indexOf(ref);
      return index >= 0 && !Number.isNaN(nodeLat[index]) ? { lat: nodeLat[index], lon: nodeLon[index] } : null;
    });

  const relationElement = (relation: PbfRelation): OsmElement => ({
    type: 'relation',
    id: relation.id,
    tags: relation.tags,
    members: relation.members.map((member: PbfMember) => {
      if (member.type === 'node') {
        const [point] = geometryOf([member.ref]);
        return point ? { ...member, lat: point.lat, lon: point.lon } : { ...member };
      }
      const way = member.type === 'way' ? ways.get(member.ref) : null;
      return way ? { ...member, geometry: geometryOf(way.refs) } : { ...member };
    }),
  });

  return {
    stats: { nodes: totalNodes, ways: ways.size, relations: relations.size, missingNodes },

    *elements() {
      for (const [id, way] of ways) {
        if (way.wanted) yield { type: 'way', id, tags: way.tags, geometry: geometryOf(way.refs) };
      }
      for (const relation of relations.values()) yield relationElement(relation);
      yield* taggedNodes;
    },

    relationsWhere: (predicate) =>
      [...relations.values()].filter((relation) => predicate(relation.tags)).map(relationElement),
  };
};
