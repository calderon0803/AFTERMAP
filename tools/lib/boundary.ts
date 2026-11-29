/**
 * The world's border: an administrative boundary (Cantabria) taken from the
 * OSM relation itself, projected to world meters.
 *
 * It decides three things in the pipeline:
 *   - which features exist: only those inside the border;
 *   - which chunks exist: every chunk cell the land touches, including empty
 *     countryside, and none beyond it;
 *   - the ground of border chunks, cut to the shape of the land, so the coast
 *     is the coast and not a staircase of 256 m squares.
 *
 * A simplified copy goes into the manifest, for the game to keep the player
 * and the horde inside.
 */

import { createPolygonIndex } from '../../src/shared/polygon-index.ts';
import { simplifyRing } from '../../src/world/ring-simplify.ts';
import type { Projector } from '../../src/shared/projection.ts';
import type { FlatRing } from '../../src/shared/types.ts';
import { stitchRings } from './osm-to-features.ts';
import type { LatLon, OsmElement } from './osm-types.ts';

export type Boundary = {
  outers: number[][];
  inners: number[][];
  index: import('../../src/shared/polygon-index.ts').PolygonIndex;
};

/**
 * @param relation Overpass-like relation element with member geometry
 */
export const buildBoundary = (relation: OsmElement, projector: Projector): Boundary => {
  const ringsWithRole = (role: string): FlatRing[] =>
    stitchRings(
      (relation.members ?? [])
        .filter((member) => member.type === 'way' && member.geometry && (member.role === role || (role === 'outer' && member.role === '')))
        .map((member) =>
          (member.geometry ?? [])
            .filter((node): node is { lat: number; lon: number } => node !== null)
            .map((node): LatLon => [node.lat, node.lon]),
        ),
    ).map((ring) => {
      const flat: number[] = [];
      for (const [lat, lon] of ring) {
        const [x, z] = projector.toWorld(lat, lon);
        flat.push(Math.round(x * 100) / 100, Math.round(z * 100) / 100);
      }
      return flat;
    });

  const outers = ringsWithRole('outer').filter((ring) => ring.length >= 6);
  const inners = ringsWithRole('inner').filter((ring) => ring.length >= 6);
  if (outers.length === 0) throw new Error(`La relación ${relation.id} no forma ningún anillo cerrado`);
  return { outers, inners, index: createPolygonIndex([...outers, ...inners]) };
};

/**
 * Classifies every chunk cell the border's bounding box covers.
 * A cell is 'border' when the outline passes through it, 'inside' when it is
 * entirely land; cells outside are left out of the map.
 * @returns keyed by "cx_cz"
 */
export const classifyCells = (boundary: Boundary, chunkSize: number): Map<string, 'inside' | 'border'> => {
  const cells = new Map<string, 'inside' | 'border'>();
  const cellOf = (value: number): number => Math.floor(value / chunkSize);

  // Border cells: walk every edge in steps shorter than a cell.
  for (const ring of [...boundary.outers, ...boundary.inners]) {
    const count = ring.length / 2;
    for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
      const x0 = ring[j * 2];
      const z0 = ring[j * 2 + 1];
      const x1 = ring[i * 2];
      const z1 = ring[i * 2 + 1];
      const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / (chunkSize / 4)));
      for (let s = 0; s <= steps; s += 1) {
        const t = s / steps;
        cells.set(`${cellOf(x0 + (x1 - x0) * t)}_${cellOf(z0 + (z1 - z0) * t)}`, 'border');
      }
    }
  }

  // Inside cells: the rest, by testing their centre.
  const { bounds } = boundary.index;
  for (let cz = cellOf(bounds.minZ); cz <= cellOf(bounds.maxZ); cz += 1) {
    for (let cx = cellOf(bounds.minX); cx <= cellOf(bounds.maxX); cx += 1) {
      const key = `${cx}_${cz}`;
      if (cells.has(key)) continue;
      if (boundary.index.contains((cx + 0.5) * chunkSize, (cz + 0.5) * chunkSize)) cells.set(key, 'inside');
    }
  }
  return cells;
};

/**
 * Land pieces of every border cell: the outer rings clipped to each cell.
 * Clipping a ring of tens of thousands of vertices once per cell would be
 * slow, so it is clipped to each row of cells first and then to the cells of
 * that row, which only see a short stretch of coast.
 * @returns cell key -> land rings
 */
export const landPieces = (boundary: Boundary, cells: Map<string, 'inside' | 'border'>, chunkSize: number, clipRingToRect: (ring: number[], rect: { minX: number, minZ: number, maxX: number, maxZ: number }) => number[]): Map<string, number[][]> => {
  /** Row -> border cell columns. */
  const rows = new Map<number, number[]>();
  for (const [key, state] of cells) {
    if (state !== 'border') continue;
    const [cx, cz] = key.split('_').map(Number);
    const columns = rows.get(cz) ?? [];
    columns.push(cx);
    rows.set(cz, columns);
  }

  const { bounds } = boundary.index;
  const pieces = new Map();
  for (const [cz, columns] of rows) {
    const rowRect = { minX: bounds.minX - 1, maxX: bounds.maxX + 1, minZ: cz * chunkSize, maxZ: (cz + 1) * chunkSize };
    const rowRings = boundary.outers.map((ring) => clipRingToRect(ring, rowRect)).filter((ring) => ring.length >= 6);
    for (const cx of columns) {
      const rect = { minX: cx * chunkSize, maxX: (cx + 1) * chunkSize, minZ: rowRect.minZ, maxZ: rowRect.maxZ };
      const rings = rowRings.map((ring) => clipRingToRect(ring, rect)).filter((ring) => ring.length >= 6);
      if (rings.length) pieces.set(`${cx}_${cz}`, rings);
    }
  }
  return pieces;
};

/**
 * The outline the game keeps players inside, simplified so the manifest stays small.
 * @param tolerance meters
 */
export const simplifiedBoundary = (boundary: Boundary, tolerance: number): { outers: number[][], inners: number[][] } => {
  const simplify = (ring: FlatRing): FlatRing => simplifyRing(ring, tolerance).map((value) => Math.round(value * 10) / 10);
  return { outers: boundary.outers.map(simplify), inners: boundary.inners.map(simplify) };
};
