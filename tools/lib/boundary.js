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

import { createPolygonIndex } from '../../src/shared/polygon-index.js';
import { simplifyRing } from '../../src/world/ring-simplify.js';
import { stitchRings } from './osm-to-features.js';

/**
 * @typedef {object} Boundary
 * @property {number[][]} outers flat [x, z, ...] rings, land
 * @property {number[][]} inners flat rings, holes (enclaves of other regions)
 * @property {import('../../src/shared/polygon-index.js').PolygonIndex} index
 */

/**
 * @param {any} relation Overpass-like relation element with member geometry
 * @param {import('../../src/shared/projection.js').Projector} projector
 * @returns {Boundary}
 */
export const buildBoundary = (relation, projector) => {
  const ringsWithRole = (role) =>
    stitchRings(
      relation.members
        .filter((member) => member.type === 'way' && member.geometry && (member.role === role || (role === 'outer' && member.role === '')))
        .map((member) => member.geometry.filter(Boolean).map((node) => [node.lat, node.lon])),
    ).map((ring) => {
      const flat = [];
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
 * @param {Boundary} boundary
 * @param {number} chunkSize
 * @returns {Map<string, 'inside' | 'border'>} keyed by "cx_cz"
 */
export const classifyCells = (boundary, chunkSize) => {
  const cells = new Map();
  const cellOf = (value) => Math.floor(value / chunkSize);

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
 * @param {Boundary} boundary
 * @param {Map<string, 'inside' | 'border'>} cells
 * @param {number} chunkSize
 * @param {(ring: number[], rect: { minX: number, minZ: number, maxX: number, maxZ: number }) => number[]} clipRingToRect
 * @returns {Map<string, number[][]>} cell key -> land rings
 */
export const landPieces = (boundary, cells, chunkSize, clipRingToRect) => {
  /** @type {Map<number, number[]>} row -> border cell columns */
  const rows = new Map();
  for (const [key, state] of cells) {
    if (state !== 'border') continue;
    const [cx, cz] = key.split('_').map(Number);
    if (!rows.has(cz)) rows.set(cz, []);
    rows.get(cz).push(cx);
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
 * @param {Boundary} boundary
 * @param {number} tolerance meters
 * @returns {{ outers: number[][], inners: number[][] }}
 */
export const simplifiedBoundary = (boundary, tolerance) => {
  const simplify = (ring) => simplifyRing(ring, tolerance).map((value) => Math.round(value * 10) / 10);
  return { outers: boundary.outers.map(simplify), inners: boundary.inners.map(simplify) };
};
