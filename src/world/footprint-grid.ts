/**
 * Spatial index of a chunk's building footprint boxes.
 *
 * Zombies ask "is this point inside a building?" for every step they take, and
 * the looting prompt asks for the nearest facade every frame. Scanning every
 * box of the surrounding chunks made that the most expensive thing in the
 * simulation; a uniform grid narrows each query to the one to four cells it
 * touches.
 *
 * Compact layout (CSR): `cellStart[c]..cellStart[c + 1]` indexes into
 * `entries`, which holds building indices. A box is listed in every cell it
 * overlaps, so a query may see a building twice; both queries tolerate that.
 */

import { FOOTPRINT_GRID } from '../config/game.config.ts';

/**
 *   whether some box lies within `margin` meters of the point (0 = inside it)
 *   closest box within `maxDistance`, by distance to its edge
 */
export type FootprintGrid = {
  anyWithin: (x: number, z: number, margin: number) => boolean;
  nearest: (x: number, z: number, maxDistance: number) => { index: number, distance: number } | null;
};

/**
 * @param boxes [minX, minZ, maxX, maxZ] per building, world meters
 * @param originX chunk corner
 * @param originZ chunk corner
 * @param chunkSize meters
 */
export const createFootprintGrid = (boxes: Float32Array, originX: number, originZ: number, chunkSize: number): FootprintGrid => {
  const cellSize = FOOTPRINT_GRID.CELL_SIZE;
  const cells = Math.max(1, Math.ceil(chunkSize / cellSize));
  const count = boxes.length / 4;

  // Buildings can stick out of their chunk; clamp them to the border cells.
  const cellOf = (value: number, origin: number): number => Math.min(cells - 1, Math.max(0, Math.floor((value - origin) / cellSize)));

  // Two passes: count per cell, then fill.
  const cellStart = new Uint32Array(cells * cells + 1);
  for (let i = 0; i < count; i += 1) {
    const x0 = cellOf(boxes[i * 4], originX);
    const z0 = cellOf(boxes[i * 4 + 1], originZ);
    const x1 = cellOf(boxes[i * 4 + 2], originX);
    const z1 = cellOf(boxes[i * 4 + 3], originZ);
    for (let cz = z0; cz <= z1; cz += 1) {
      for (let cx = x0; cx <= x1; cx += 1) cellStart[cz * cells + cx + 1] += 1;
    }
  }
  for (let c = 0; c < cells * cells; c += 1) cellStart[c + 1] += cellStart[c];

  const entries = new Uint32Array(cellStart[cells * cells]);
  const cursor = cellStart.slice(0, cells * cells);
  for (let i = 0; i < count; i += 1) {
    const x0 = cellOf(boxes[i * 4], originX);
    const z0 = cellOf(boxes[i * 4 + 1], originZ);
    const x1 = cellOf(boxes[i * 4 + 2], originX);
    const z1 = cellOf(boxes[i * 4 + 3], originZ);
    for (let cz = z0; cz <= z1; cz += 1) {
      for (let cx = x0; cx <= x1; cx += 1) entries[cursor[cz * cells + cx]++] = i;
    }
  }

  /** Squared distance from a point to box `i`; 0 inside. */
  const distanceSq = (i: number, x: number, z: number): number => {
    const dx = Math.max(boxes[i * 4] - x, 0, x - boxes[i * 4 + 2]);
    const dz = Math.max(boxes[i * 4 + 1] - z, 0, z - boxes[i * 4 + 3]);
    return dx * dx + dz * dz;
  };

  return {
    anyWithin: (x, z, margin) => {
      const limit = margin * margin;
      const x0 = cellOf(x - margin, originX);
      const x1 = cellOf(x + margin, originX);
      const z0 = cellOf(z - margin, originZ);
      const z1 = cellOf(z + margin, originZ);
      for (let cz = z0; cz <= z1; cz += 1) {
        for (let cx = x0; cx <= x1; cx += 1) {
          const cell = cz * cells + cx;
          for (let e = cellStart[cell]; e < cellStart[cell + 1]; e += 1) {
            if (distanceSq(entries[e], x, z) <= limit) return true;
          }
        }
      }
      return false;
    },

    nearest: (x, z, maxDistance) => {
      let bestIndex = -1;
      let bestSq = maxDistance * maxDistance;
      const x0 = cellOf(x - maxDistance, originX);
      const x1 = cellOf(x + maxDistance, originX);
      const z0 = cellOf(z - maxDistance, originZ);
      const z1 = cellOf(z + maxDistance, originZ);
      for (let cz = z0; cz <= z1; cz += 1) {
        for (let cx = x0; cx <= x1; cx += 1) {
          const cell = cz * cells + cx;
          for (let e = cellStart[cell]; e < cellStart[cell + 1]; e += 1) {
            const index = entries[e];
            const d = distanceSq(index, x, z);
            // Ties (overlapping boxes) go to the lowest index, as a plain scan would.
            if (d < bestSq || (d === bestSq && (bestIndex < 0 || index < bestIndex))) {
              bestSq = d;
              bestIndex = index;
            }
          }
        }
      }
      return bestIndex < 0 ? null : { index: bestIndex, distance: Math.sqrt(bestSq) };
    },
  };
};
