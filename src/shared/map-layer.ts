/**
 * A chunk's streets and areas in 2D, for the minimap.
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
};

/** A loaded chunk as the minimap reads it. */
export type MinimapChunk = {
  key: string;
  cx: number;
  cz: number;
  /** Footprint boxes [minX, minZ, maxX, maxZ] per building. */
  footprints?: Float32Array;
  map?: MapLayer;
};

const kindIndex = (kinds: readonly string[], kind: string, fallback: number): number => {
  const index = kinds.indexOf(kind);
  return index === -1 ? fallback : index;
};

export const buildMapLayer = (chunk: ChunkData): MapLayer => {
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

  return {
    areaPoints: new Float32Array(areaPoints),
    areas: new Float32Array(areas),
    roadPoints: new Float32Array(roadPoints),
    roads: new Float32Array(roads),
  };
};
