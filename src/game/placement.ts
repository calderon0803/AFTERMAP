/**
 * Where works can go: on the municipality's own land, on free ground (no
 * building, street or water: the chunks' occupancy map, src/world/occupancy.ts),
 * clear of the other works, and not too steep.
 *
 * The footprint is sampled every PLACEMENT.CELL meters, the size of the
 * occupancy cells, so nothing narrower than a cell slips between samples.
 */

import { PLACEMENT } from '../config/game.config.ts';
import { BUILDING, LEISURE, RAIL, ROAD, WATER } from '../world/occupancy.ts';
import { cornersOf, isOnFootprint } from './facilities.ts';
import type { Facility, FacilityType } from './facilities.ts';

/** What placing needs to know about the world. */
export type PlacementWorld = {
  /** Whether a point is on the municipality's land. */
  contains: (x: number, z: number) => boolean;
  /** FREE, WATER, BUILDING, ROAD, RAIL or LEISURE; null while the ground there is loading. */
  occupancyAt: (x: number, z: number) => number | null;
  heightAt: (x: number, z: number) => number | null;
  facilities: readonly Facility[];
};

export type PlacementCheck = {
  /** Why it cannot go there, or null if it can. */
  problem: string | null;
  /** Lowest and highest ground under the footprint, meters. */
  ground: { min: number; max: number } | null;
};

/** Meters kept clear between two works. */
const WORKS_MARGIN = 2;

const OCCUPIED: Record<number, string> = {
  [WATER]: 'Ahí hay agua',
  [BUILDING]: 'Ahí hay edificios',
  [ROAD]: 'Cruza una calle',
  [RAIL]: 'Cruza la vía del tren',
  [LEISURE]: 'Ahí hay una pista o un parque infantil',
};

/** Lowest and highest ground at the corners, the middle of the sides and the centre. */
const groundUnder = (world: PlacementWorld, type: FacilityType, x: number, z: number, angle: number): { min: number; max: number } | null => {
  const corners = cornersOf(type, x, z, angle);
  const points: [number, number][] = [[x, z], ...corners];
  for (let i = 0; i < 4; i += 1) {
    const [ax, az] = corners[i];
    const [bx, bz] = corners[(i + 1) % 4];
    points.push([(ax + bx) / 2, (az + bz) / 2]);
  }
  let min = Infinity;
  let max = -Infinity;
  for (const [px, pz] of points) {
    const height = world.heightAt(px, pz);
    if (height === null) return null;
    min = Math.min(min, height);
    max = Math.max(max, height);
  }
  return { min, max };
};

export const checkPlacement = (world: PlacementWorld, type: FacilityType, x: number, z: number, angle: number): PlacementCheck => {
  const ground = groundUnder(world, type, x, z, angle);
  if (!ground) return { problem: 'Cargando el terreno…', ground: null };

  const [width, depth] = type.size;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const step = PLACEMENT.CELL;
  const columns = Math.max(1, Math.ceil(width / step));
  const rows = Math.max(1, Math.ceil(depth / step));
  // Worst problem found: the land first, then what is on it.
  let outside = false;
  let occupied = 0;
  let overlaps = false;
  let loading = false;
  for (let row = 0; row <= rows; row += 1) {
    const v = -depth / 2 + (row * depth) / rows;
    for (let column = 0; column <= columns; column += 1) {
      const u = -width / 2 + (column * width) / columns;
      const px = x + u * cos - v * sin;
      const pz = z + u * sin + v * cos;
      if (!world.contains(px, pz)) {
        outside = true;
        continue;
      }
      const value = world.occupancyAt(px, pz);
      if (value === null) loading = true;
      else if (value !== 0 && (occupied === 0 || value < occupied)) occupied = value;
      if (!overlaps && world.facilities.some((facility) => isOnFootprint(facility, px, pz, WORKS_MARGIN))) overlaps = true;
    }
  }
  if (outside) return { problem: 'Fuera de tu término municipal', ground };
  if (occupied) return { problem: OCCUPIED[occupied] ?? 'El suelo no está libre', ground };
  if (overlaps) return { problem: 'Se solapa con otra obra', ground };
  if (loading) return { problem: 'Cargando el terreno…', ground };
  const slope = (ground.max - ground.min) / Math.max(width, depth);
  if (slope > PLACEMENT.MAX_SLOPE) return { problem: `Demasiada pendiente (${Math.round(slope * 100)} %)`, ground };
  const rise = ground.max - ground.min;
  if (rise > PLACEMENT.MAX_RISE) return { problem: `Demasiado desnivel (${Math.round(rise)} m)`, ground };
  return { problem: null, ground };
};
