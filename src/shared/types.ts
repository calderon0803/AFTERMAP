/**
 * Data shapes shared by the pipeline (Node) and the game (browser).
 *
 * Coordinates are world meters on the local plane (src/shared/projection.ts):
 * +X east, +Z south. Rings and paths are flat [x, z, x, z, ...] arrays, the
 * last vertex of a ring not repeated.
 */

import type { MapLayer } from './map-layer.ts';

/** A flat [x, z, x, z, ...] array of world meters. */
export type FlatRing = number[];

export type BuildingKind = 'residential' | 'commercial' | 'industrial' | 'civic' | 'other';
export type RoadKind = 'motorway' | 'primary' | 'secondary' | 'tertiary' | 'residential' | 'service' | 'footway';
/** 'land' is the ground of a chunk the world's border crosses, cut to the land. */
export type AreaKind = 'water' | 'green' | 'paved' | 'land';

export type ChunkBuilding = {
  /** OSM id ("w123", "r456-1"): looting remembers emptied buildings by it. */
  id: string;
  kind: string;
  name: string | null;
  /** Roof height above the ground, meters. */
  h: number;
  /** Height the walls start at (building parts on pillars), meters. */
  minH: number;
  levels: number | null;
  ring: FlatRing;
  /** Courtyards. */
  holes?: FlatRing[];
};

export type ChunkRoad = {
  id: string;
  kind: string;
  width: number;
  path: FlatRing;
};

export type ChunkArea = {
  id: string;
  kind: string;
  ring: FlatRing;
};

/**
 * Ground heights of a chunk: samples x samples points, row-major (z, then x),
 * from the chunk's corner to the opposite one inclusive, so neighbouring
 * chunks share their edge samples. Meters above sea level.
 */
export type ChunkTerrain = {
  samples: number;
  heights: ArrayLike<number>;
};

/** One chunk as the pipeline writes it and the worker decodes it. */
export type ChunkData = {
  key: string;
  cx: number;
  cz: number;
  buildings: ChunkBuilding[];
  roads: ChunkRoad[];
  areas: ChunkArea[];
  /** Absent in worlds without relief: flat ground at y = 0. */
  terrain?: ChunkTerrain;
};

export type WorldBounds = { minX: number; maxX: number; minZ: number; maxZ: number };

/** The world's border as the game receives it (simplified). */
export type WorldBoundary = { outers: FlatRing[]; inners: FlatRing[] };

export type WorldStats = {
  buildings: number;
  roads: number;
  areas: number;
  chunks: number;
  outsideBorder?: { buildings: number; roadSegments: number };
};

/** public/world/manifest.json */
export type WorldManifest = {
  name: string;
  source: string;
  attribution: string;
  generatedAt: string;
  origin: { lat: number; lon: number };
  chunkSize: number;
  /** How each chunk payload is encoded. */
  format: 'bin' | 'json';
  formatVersion?: number;
  layout: { type: 'regions'; version: number; regionSize: number; compression: 'gzip' };
  /** Region keys "rx_rz" that exist on disk. */
  regions: string[];
  bounds: WorldBounds;
  boundary: WorldBoundary | null;
  /** Relief: height samples per chunk side; null for flat worlds. */
  terrain: { samples: number; source: string } | null;
  /** Default start, the eligible street point closest to the origin. */
  spawn: { x: number; z: number };
  /** Where a new game can start: one per municipality, picked on the start map. */
  municipalities?: Municipality[];
  stats: WorldStats;
};

/** A municipality on the start map. */
export type Municipality = {
  name: string;
  /** Where its dot goes: its capital. */
  x: number;
  z: number;
  /** Sizes the dot; null when OSM does not say. */
  population: number | null;
  /** Where a game started here begins: a street of its capital. */
  spawn: { x: number; z: number };
};

/** Typed arrays of one mesh, as the geometry builder produces them. */
export type MeshArrays = {
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
};

/** What gameplay knows about a building, by index within its chunk. */
export type BuildingMeta = {
  id: string;
  kind: string;
  name: string | null;
  height: number;
  levels: number | null;
  /** Footprint area, m². */
  area: number;
  centre: [number, number];
};

export type BuildingTile = {
  index: number;
  full: MeshArrays;
  /** Triangle -> building index (into BuiltChunk.meta) of the full mesh. */
  faceToBuilding: Uint32Array;
  /** Simplified footprints, drawn when the camera is zoomed out. */
  lod: MeshArrays;
};

export type ChunkCollision = {
  /** Relative to `corner` (floating origin, see src/physics/physics-world.ts). */
  vertices: Float32Array;
  indices: Uint32Array;
  corner: { x: number; z: number };
};

/** A chunk turned into GPU and physics buffers by the worker. */
export type BuiltChunk = {
  key: string;
  buildingTiles: BuildingTile[];
  roads: MeshArrays | null;
  areas: MeshArrays | null;
  collision: ChunkCollision;
  /** Footprint boxes [minX, minZ, maxX, maxZ] per building. */
  minimap: Float32Array;
  /** Streets and areas in 2D, for the minimap. */
  map: MapLayer;
  meta: BuildingMeta[];
  /** Relief, for heightAt() on the main thread; absent in flat worlds. */
  terrain?: { samples: number; heights: Float32Array };
  /** Ground trimesh relative to collision.corner; absent in flat worlds (the slab is the ground). */
  terrainCollision?: { vertices: Float32Array; indices: Uint32Array };
};
