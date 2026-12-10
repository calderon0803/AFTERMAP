/**
 * What a chunk's ground is taken by, on a grid of PLACEMENT.CELL meters:
 * buildings, roads, railways and water. The worker draws it once per chunk; placing
 * works on the map then asks it for every cell of a footprint, so "is there
 * a building, a street or the river here?" costs an array lookup.
 *
 * Buildings are filled with a margin of one cell, so new works do not touch
 * the facades. A building that sticks out of its chunk is only drawn on its
 * own chunk: its outline travels along (`overhangs`) and the chunk manager
 * tests the neighbours against it.
 */

import { PLACEMENT } from '../config/game.config.ts';
import type { ChunkData, FlatRing } from '../shared/types.ts';

export const FREE = 0;
export const WATER = 1;
export const BUILDING = 2;
export const ROAD = 3;
export const RAIL = 4;
/** A pitch or a playground: public ground the works cannot take. */
export const LEISURE = 5;

export type Occupancy = { cells: Uint8Array; overhangs: Float32Array[] };

/** Cells per chunk side. */
export const occupancyCellsOf = (chunkSize: number): number => Math.max(1, Math.round(chunkSize / PLACEMENT.CELL));

/**
 * Marks the free cells whose centre lies inside a ring (even-odd rule), one
 * row at a time.
 */
const fillRing = (grid: Uint8Array, cells: number, size: number, x0: number, z0: number, ring: FlatRing, value: number): void => {
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 1; i < ring.length; i += 2) {
    minZ = Math.min(minZ, ring[i]);
    maxZ = Math.max(maxZ, ring[i]);
  }
  const rowFrom = Math.max(0, Math.floor((minZ - z0) / size - 0.5));
  const rowTo = Math.min(cells - 1, Math.ceil((maxZ - z0) / size - 0.5));
  const crossings: number[] = [];
  for (let row = rowFrom; row <= rowTo; row += 1) {
    const z = z0 + (row + 0.5) * size;
    crossings.length = 0;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const za = ring[j + 1];
      const zb = ring[i + 1];
      if (za > z === zb > z) continue;
      crossings.push(ring[j] + ((z - za) / (zb - za)) * (ring[i] - ring[j]));
    }
    crossings.sort((a, b) => a - b);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const from = Math.max(0, Math.ceil((crossings[k] - x0) / size - 0.5));
      const to = Math.min(cells - 1, Math.floor((crossings[k + 1] - x0) / size - 0.5));
      for (let column = from; column <= to; column += 1) {
        const index = row * cells + column;
        if (grid[index] === FREE) grid[index] = value;
      }
    }
  }
};

/** Marks the free cells whose centre lies within `half` meters of a path. */
const strokePath = (grid: Uint8Array, cells: number, size: number, x0: number, z0: number, path: FlatRing, half: number, value: number): void => {
  for (let i = 0; i + 3 < path.length; i += 2) {
    const ax = path[i];
    const az = path[i + 1];
    const bx = path[i + 2];
    const bz = path[i + 3];
    const dx = bx - ax;
    const dz = bz - az;
    const length2 = dx * dx + dz * dz;
    const columnFrom = Math.max(0, Math.floor((Math.min(ax, bx) - half - x0) / size));
    const columnTo = Math.min(cells - 1, Math.floor((Math.max(ax, bx) + half - x0) / size));
    const rowFrom = Math.max(0, Math.floor((Math.min(az, bz) - half - z0) / size));
    const rowTo = Math.min(cells - 1, Math.floor((Math.max(az, bz) + half - z0) / size));
    for (let row = rowFrom; row <= rowTo; row += 1) {
      const z = z0 + (row + 0.5) * size;
      for (let column = columnFrom; column <= columnTo; column += 1) {
        const index = row * cells + column;
        if (grid[index] !== FREE) continue;
        const x = x0 + (column + 0.5) * size;
        const t = length2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2)) : 0;
        if (Math.hypot(x - (ax + t * dx), z - (az + t * dz)) <= half) grid[index] = value;
      }
    }
  }
};

/** Grows the building cells by one cell into free ground: a margin around every facade. */
const dilateBuildings = (grid: Uint8Array, cells: number): void => {
  const source = grid.slice();
  for (let row = 0; row < cells; row += 1) {
    for (let column = 0; column < cells; column += 1) {
      const index = row * cells + column;
      if (source[index] !== FREE) continue;
      if (
        (column > 0 && source[index - 1] === BUILDING) ||
        (column < cells - 1 && source[index + 1] === BUILDING) ||
        (row > 0 && source[index - cells] === BUILDING) ||
        (row < cells - 1 && source[index + cells] === BUILDING)
      ) {
        grid[index] = BUILDING;
      }
    }
  }
};

export const buildOccupancy = (chunk: ChunkData, chunkSize: number): Occupancy => {
  const size = PLACEMENT.CELL;
  const cells = occupancyCellsOf(chunkSize);
  const x0 = chunk.cx * chunkSize;
  const z0 = chunk.cz * chunkSize;
  const grid = new Uint8Array(cells * cells);
  const overhangs: Float32Array[] = [];

  for (const area of chunk.areas ?? []) {
    if (area.kind === 'water') fillRing(grid, cells, size, x0, z0, area.ring, WATER);
    else if (area.kind === 'pitch' || area.kind === 'playground') fillRing(grid, cells, size, x0, z0, area.ring, LEISURE);
  }
  for (const building of chunk.buildings ?? []) {
    fillRing(grid, cells, size, x0, z0, building.ring, BUILDING);
    for (let i = 0; i < building.ring.length; i += 2) {
      const x = building.ring[i];
      const z = building.ring[i + 1];
      if (x < x0 || x > x0 + chunkSize || z < z0 || z > z0 + chunkSize) {
        overhangs.push(Float32Array.from(building.ring));
        break;
      }
    }
  }
  dilateBuildings(grid, cells);
  for (const road of chunk.roads ?? []) {
    strokePath(grid, cells, size, x0, z0, road.path, road.width / 2, road.kind === 'rail' ? RAIL : ROAD);
  }
  return { cells: grid, overhangs };
};

/** Whether a point lies inside a flat ring (even-odd rule). */
export const insideFlatRing = (ring: ArrayLike<number>, x: number, z: number): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const zi = ring[i + 1];
    const zj = ring[j + 1];
    if (zi > z !== zj > z && x < ((ring[j] - ring[i]) * (z - zi)) / (zj - zi) + ring[i]) inside = !inside;
  }
  return inside;
};
