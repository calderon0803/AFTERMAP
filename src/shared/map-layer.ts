/**
 * A chunk's streets, areas and building outlines in 2D, for the minimap.
 *
 * The worker already has them decoded, so it flattens them into a few typed
 * arrays (transferred, not copied) and the main thread never sees the chunk's
 * full data. Points are world meters [x, z, ...]; each road or area is a slice
 * of its points array described by an entry in its index array.
 */

import type { ChunkData } from './types.ts';

/** Drawing order of areas on the map: later kinds cover earlier ones. */
export const MAP_AREA_KINDS = ['land', 'paved', 'green', 'water'] as const;
/** Drawing order of roads: minor first, so main roads stay on top. */
export const MAP_ROAD_KINDS = ['footway', 'service', 'residential', 'tertiary', 'secondary', 'primary', 'motorway'] as const;

export type MapLayer = {
  areaPoints: Float32Array;
  /** Per area: [first point, point count, kind index], all as floats. */
  areas: Float32Array;
  roadPoints: Float32Array;
  /** Per road: [first point, point count, kind index]. */
  roads: Float32Array;
  buildingPoints: Float32Array;
  /**
   * Per ring: [first point, point count]. Outlines wind one way and
   * courtyards the other, so one nonzero fill of all of them leaves the
   * courtyards empty and overlapping buildings solid.
   */
  buildings: Float32Array;
};

/** A loaded chunk as the minimap reads it. */
export type MinimapChunk = {
  key: string;
  cx: number;
  cz: number;
  map?: MapLayer;
};

const kindIndex = (kinds: readonly string[], kind: string, fallback: number): number => {
  const index = kinds.indexOf(kind);
  return index === -1 ? fallback : index;
};

/** Twice the signed area of a flat ring. */
const twiceArea = (ring: number[]): number => {
  let sum = 0;
  const count = ring.length / 2;
  for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
    sum += ring[j * 2] * ring[i * 2 + 1] - ring[i * 2] * ring[j * 2 + 1];
  }
  return sum;
};

/**
 * @param simplify drops vertices the map is too small to show
 */
export const buildMapLayer = (chunk: ChunkData, simplify: (ring: number[]) => number[] = (ring) => ring): MapLayer => {
  const areaPoints: number[] = [];
  const areas: number[] = [];
  for (const area of chunk.areas ?? []) {
    if (area.ring.length < 6) continue;
    const kind = kindIndex(MAP_AREA_KINDS, area.kind, -1);
    if (kind === -1) continue;
    areas.push(areaPoints.length / 2, area.ring.length / 2, kind);
    for (const value of area.ring) areaPoints.push(value);
  }

  const roadPoints: number[] = [];
  const roads: number[] = [];
  const residential = MAP_ROAD_KINDS.indexOf('residential');
  for (const road of chunk.roads ?? []) {
    if (road.path.length < 4) continue;
    roads.push(roadPoints.length / 2, road.path.length / 2, kindIndex(MAP_ROAD_KINDS, road.kind, residential));
    for (const value of road.path) roadPoints.push(value);
  }

  const buildingPoints: number[] = [];
  const buildings: number[] = [];
  const pushRing = (ring: number[], hole: boolean): void => {
    if (ring.length < 6) return;
    const simple = simplify(ring);
    // Outlines positive, courtyards negative.
    const reversed = twiceArea(simple) < 0 !== hole;
    const count = simple.length / 2;
    buildings.push(buildingPoints.length / 2, count);
    for (let k = 0; k < count; k += 1) {
      const i = reversed ? count - 1 - k : k;
      buildingPoints.push(simple[i * 2], simple[i * 2 + 1]);
    }
  };
  for (const building of chunk.buildings ?? []) {
    pushRing(building.ring, false);
    for (const hole of building.holes ?? []) pushRing(hole, true);
  }

  return {
    buildingPoints: new Float32Array(buildingPoints),
    buildings: new Float32Array(buildings),
    areaPoints: new Float32Array(areaPoints),
    areas: new Float32Array(areas),
    roadPoints: new Float32Array(roadPoints),
    roads: new Float32Array(roads),
  };
};
