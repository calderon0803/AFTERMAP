/**
 * Projection + chunking: intermediate features (degrees) -> world chunks (meters).
 *
 * This is where cartography stops being cartography and becomes game data.
 * Output coordinates are absolute world meters, rounded to the centimetre; the
 * binary chunk codec (src/shared/chunk-codec.js) relies on that grid to store them
 * losslessly as chunk-relative integers.
 */

import { chunkIndexOf, chunkKey } from '../../src/shared/chunks.ts';
import type { Projector } from '../../src/shared/projection.ts';
import type { ChunkData, FlatRing, WorldBounds, WorldStats } from '../../src/shared/types.ts';
import { classifyCells, landPieces } from './boundary.ts';
import type { Boundary } from './boundary.ts';
import type { Features, LatLon, WorldConfig } from './osm-types.ts';

const COORD_DECIMALS = 2;

const round = (value: number): number => Number(value.toFixed(COORD_DECIMALS));

/**
 * Projects a ring of [lat, lon] into a flat [x, z, x, z, ...] array of meters.
 */
const projectRing = (ring: LatLon[], projector: Projector): FlatRing => {
  const flat = new Array(ring.length * 2);
  for (let i = 0; i < ring.length; i += 1) {
    const [x, z] = projector.toWorld(ring[i][0], ring[i][1]);
    flat[i * 2] = round(x);
    flat[i * 2 + 1] = round(z);
  }
  return flat;
};

/**
 * Shoelace centroid of a flat ring. Falls back to the average point on degenerate rings.
 */
const ringCentroid = (flatRing: number[]): [number, number] => {
  const count = flatRing.length / 2;
  let twiceArea = 0;
  let cx = 0;
  let cz = 0;

  for (let i = 0; i < count; i += 1) {
    const j = (i + 1) % count;
    const x0 = flatRing[i * 2];
    const z0 = flatRing[i * 2 + 1];
    const x1 = flatRing[j * 2];
    const z1 = flatRing[j * 2 + 1];
    const cross = x0 * z1 - x1 * z0;
    twiceArea += cross;
    cx += (x0 + x1) * cross;
    cz += (z0 + z1) * cross;
  }

  if (Math.abs(twiceArea) < 1e-6) {
    let sx = 0;
    let sz = 0;
    for (let i = 0; i < count; i += 1) {
      sx += flatRing[i * 2];
      sz += flatRing[i * 2 + 1];
    }
    return [sx / count, sz / count];
  }
  return [cx / (3 * twiceArea), cz / (3 * twiceArea)];
};

/**
 * Inserts intermediate points so no segment is longer than `maxSegment`.
 * Long two-point ways (a straight avenue, a motorway) would otherwise land whole
 * in the chunk holding their midpoint.
 */
const densify = (flat: number[], maxSegment: number): number[] => {
  const out = [flat[0], flat[1]];

  for (let i = 0; i + 3 < flat.length; i += 2) {
    const x0 = flat[i];
    const z0 = flat[i + 1];
    const x1 = flat[i + 2];
    const z1 = flat[i + 3];
    const steps = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / maxSegment);

    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      out.push(round(x0 + (x1 - x0) * t), round(z0 + (z1 - z0) * t));
    }
  }
  return out;
};

/**
 * Sutherland-Hodgman clipping of a flat polygon against an axis-aligned rect.
 * Areas (sea, parks, car parks) can be much bigger than a chunk, so they are cut
 * instead of assigned to the chunk holding their centroid, which would make the
 * whole sea blink out when that one chunk unloads.
 * @returns clipped ring, possibly empty
 */
const clipRingToRect = (flatRing: number[], rect: {minX:number,minZ:number,maxX:number,maxZ:number}): number[] => {
  // [inside test, intersection axis] for each of the four half planes
  const edges = [
    { axis: 0, limit: rect.minX, keepGreater: true },
    { axis: 0, limit: rect.maxX, keepGreater: false },
    { axis: 1, limit: rect.minZ, keepGreater: true },
    { axis: 1, limit: rect.maxZ, keepGreater: false },
  ];

  let ring = flatRing;

  for (const edge of edges) {
    if (ring.length < 6) return [];
    const output: number[] = [];
    const count = ring.length / 2;
    const isInside = (x: number, z: number): boolean => {
      const value = edge.axis === 0 ? x : z;
      return edge.keepGreater ? value >= edge.limit : value <= edge.limit;
    };

    for (let i = 0; i < count; i += 1) {
      const j = (i + 1) % count;
      const ax = ring[i * 2];
      const az = ring[i * 2 + 1];
      const bx = ring[j * 2];
      const bz = ring[j * 2 + 1];
      const aIn = isInside(ax, az);
      const bIn = isInside(bx, bz);

      if (aIn) output.push(ax, az);
      if (aIn !== bIn) {
        const a = edge.axis === 0 ? ax : az;
        const b = edge.axis === 0 ? bx : bz;
        const t = (edge.limit - a) / (b - a);
        output.push(round(ax + (bx - ax) * t), round(az + (bz - az) * t));
      }
    }
    ring = output;
  }

  return ring.length >= 6 ? ring : [];
};

const chunkAt = (chunks: Map<string, ChunkData>, cx: number, cz: number): ChunkData => {
  const key = chunkKey(cx, cz);
  let chunk = chunks.get(key);
  if (!chunk) {
    chunk = { key, cx, cz, buildings: [], roads: [], areas: [] };
    chunks.set(key, chunk);
  }
  return chunk;
};

/**
 * Turns features into chunks and a manifest.
 *
 * With a border (a region such as Cantabria), only what lies inside it is
 * kept: buildings by centroid, roads segment by segment, areas only in chunks
 * the land touches. Every land cell becomes a chunk, even with nothing on it,
 * and the ground of the cells the border crosses is cut to the shape of the
 * land (areas of kind 'land').
 *
 * @param config world.config.json
 */
export const chunkFeatures = (
  features: Features,
  projector: Projector,
  config: WorldConfig,
  boundary: Boundary | null = null,
): { chunks: Map<string, ChunkData>; bounds: WorldBounds; stats: WorldStats } => {
  const { chunkSize } = config;
  const chunks = new Map<string, ChunkData>();
  const inWorld = boundary ? (x: number, z: number) => boundary.index.contains(x, z) : () => true;
  const cells = boundary ? classifyCells(boundary, chunkSize) : null;
  const dropped = { buildings: 0, roadSegments: 0 };
  const bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };

  const growBounds = (flat: FlatRing): void => {
    for (let i = 0; i < flat.length; i += 2) {
      if (flat[i] < bounds.minX) bounds.minX = flat[i];
      if (flat[i] > bounds.maxX) bounds.maxX = flat[i];
      if (flat[i + 1] < bounds.minZ) bounds.minZ = flat[i + 1];
      if (flat[i + 1] > bounds.maxZ) bounds.maxZ = flat[i + 1];
    }
  };

  // -------------------------------------------------------------- buildings
  for (const building of features.buildings) {
    const [outer, ...holes] = building.rings.map((ring) => projectRing(ring, projector));
    if (!outer || outer.length < 6) continue;
    growBounds(outer);

    const [cx, cz] = ringCentroid(outer);
    if (!inWorld(cx, cz)) {
      dropped.buildings += 1;
      continue;
    }
    chunkAt(chunks, chunkIndexOf(cx, chunkSize), chunkIndexOf(cz, chunkSize)).buildings.push({
      id: building.id,
      kind: building.kind,
      name: building.name ?? null,
      h: round(building.height),
      minH: round(building.minHeight ?? 0),
      levels: building.levels,
      ring: outer,
      ...(holes.length ? { holes } : {}),
    });
  }

  // ------------------------------------------------------------------ roads
  // A road is cut into runs of segments that stay inside the same chunk, so a
  // chunk is self-contained and no road is loaded twice.
  for (const road of features.roads) {
    const projected = projectRing(road.path, projector);
    if (projected.length < 4) continue;
    const flat = densify(projected, chunkSize / 4);
    growBounds(flat);

    let runChunk: [number, number] | null = null;
    let run: number[] | null = null;

    const flushRun = () => {
      if (run && runChunk && run.length >= 4) {
        chunkAt(chunks, runChunk[0], runChunk[1]).roads.push({
          id: road.id,
          kind: road.kind,
          width: road.width,
          path: run,
        });
      }
    };

    for (let i = 0; i + 3 < flat.length; i += 2) {
      const midX = (flat[i] + flat[i + 2]) / 2;
      const midZ = (flat[i + 1] + flat[i + 3]) / 2;
      if (!inWorld(midX, midZ)) {
        // A road leaving the region: cut it at the border.
        dropped.roadSegments += 1;
        flushRun();
        runChunk = null;
        run = null;
        continue;
      }
      const target: [number, number] = [chunkIndexOf(midX, chunkSize), chunkIndexOf(midZ, chunkSize)];

      if (!runChunk || target[0] !== runChunk[0] || target[1] !== runChunk[1]) {
        flushRun();
        runChunk = target;
        run = [flat[i], flat[i + 1]];
      }
      run?.push(flat[i + 2], flat[i + 3]);
    }
    flushRun();
  }

  // ------------------------------------------------------------------ areas
  for (const area of features.areas) {
    const flat = projectRing(area.ring, projector);
    if (flat.length < 6) continue;
    growBounds(flat);

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < flat.length; i += 2) {
      minX = Math.min(minX, flat[i]);
      maxX = Math.max(maxX, flat[i]);
      minZ = Math.min(minZ, flat[i + 1]);
      maxZ = Math.max(maxZ, flat[i + 1]);
    }

    for (let cx = chunkIndexOf(minX, chunkSize); cx <= chunkIndexOf(maxX, chunkSize); cx += 1) {
      for (let cz = chunkIndexOf(minZ, chunkSize); cz <= chunkIndexOf(maxZ, chunkSize); cz += 1) {
        const piece = clipRingToRect(flat, {
          minX: cx * chunkSize,
          minZ: cz * chunkSize,
          maxX: (cx + 1) * chunkSize,
          maxZ: (cz + 1) * chunkSize,
        });
        if (piece.length >= 6 && (!cells || cells.has(`${cx}_${cz}`))) {
          chunkAt(chunks, cx, cz).areas.push({ id: area.id, kind: area.kind, ring: piece });
        }
      }
    }
  }

  // ------------------------------------------------------------- the land
  if (boundary && cells) {
    const land = landPieces(boundary, cells, chunkSize, clipRingToRect);
    for (const [key, state] of cells) {
      const [cx, cz] = key.split('_').map(Number);
      const pieces = land.get(key);
      // A border cell the outline only grazes has no land worth a chunk.
      if (state === 'border' && !pieces && !chunks.has(key)) continue;
      const chunk = chunkAt(chunks, cx, cz);
      // Drawn first, as the ground; the geometry builder replaces the square
      // ground of the chunk with these.
      if (state === 'border' && pieces) {
        chunk.areas.unshift(...pieces.map((ring, index) => ({ id: `land-${key}-${index}`, kind: 'land', ring })));
      }
    }
    // Features never create chunks outside the land, but cells are computed
    // from the outline, so make sure nothing slipped through.
    for (const key of [...chunks.keys()]) if (!cells.has(key)) chunks.delete(key);
  }

  let buildingCount = 0;
  let roadCount = 0;
  for (const chunk of chunks.values()) {
    buildingCount += chunk.buildings.length;
    roadCount += chunk.roads.length;
  }

  const stats = {
    buildings: boundary ? buildingCount : features.buildings.length,
    roads: boundary ? roadCount : features.roads.length,
    areas: features.areas.length,
    chunks: chunks.size,
    ...(boundary ? { outsideBorder: dropped } : {}),
  };

  return { chunks, bounds, stats };
};

export { clipRingToRect, ringCentroid };
