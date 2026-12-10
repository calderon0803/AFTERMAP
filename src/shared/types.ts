/**
 * Data shapes shared by the pipeline (Node) and the game (browser).
 *
 * Coordinates are world meters on the local plane (src/shared/projection.ts):
 * +X east, +Z south. Rings and paths are flat [x, z, x, z, ...] arrays, the
 * last vertex of a ring not repeated.
 */

/** A flat [x, z, x, z, ...] array of world meters. */
export type FlatRing = number[];

export type BuildingKind = 'residential' | 'commercial' | 'industrial' | 'agricultural' | 'civic' | 'other';
export type RoadKind = 'motorway' | 'primary' | 'secondary' | 'tertiary' | 'residential' | 'service' | 'footway' | 'rail';
/** 'land' is the ground of a chunk the world's border crosses, cut to the land. */
export type AreaKind = 'water' | 'green' | 'paved' | 'land' | 'pitch' | 'playground';

export type ChunkBuilding = {
  /** OSM id ("w123", "r456-1"): the municipal census finds the building by it. */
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

/** A municipality on the start map: what the player can govern. */
export type Municipality = {
  /** INE municipality code: names its census file (municipalities/<ine>.json). */
  ine: string;
  name: string;
  /** Where its dot goes: its capital. */
  x: number;
  z: number;
  /** Inhabitants: OSM's figure (from the INE), or estimated from its housing. */
  population: number;
  populationEstimated: boolean;
  /** Bounding box of its land. */
  bounds: WorldBounds;
};

/**
 * Buildings of a municipality, column by column (one entry per building):
 * the town hall's census. The simulation works on this, not on the chunks
 * the camera happens to have loaded.
 */
export type CensusBuildings = {
  /** OSM ids, as in the chunks: a clicked building is found by it. */
  ids: string[];
  /** Index into MunicipalityData.kinds. */
  kind: number[];
  /** Footprint, m². */
  area: number[];
  levels: number[];
  /** Centre of the footprint, world meters (0.1 m). */
  x: number[];
  z: number[];
  /** [building index, name] for the few that have one. */
  names: [number, string][];
  /** [building index, public service] (school, townhall...), from OSM tags. */
  facilities: [number, string][];
  /** From the Catastro, when the world has it: homes and official built floor area (m²) per building. */
  dwellings?: number[];
  floor?: number[];
  /** Year each was built (Catastro, else OSM start_date); 0 where unknown. */
  years?: number[];
};

/** public/world/municipalities/<ine>.json */
export type MunicipalityData = Municipality & {
  /** Its land, simplified: the camera and the player's actions stay inside. */
  boundary: WorldBoundary;
  kinds: string[];
  buildings: CensusBuildings;
  /** Public open-air leisure: playgrounds, pitches, skateparks, parks (tools/lib/census.ts). */
  spots?: CensusSpot[];
};

/** Kinds of open-air leisure place. */
export type SpotKind = 'playground' | 'pitch' | 'skatepark' | 'fitness' | 'track' | 'park';

/**
 * A public open-air leisure place of the census: what OSM maps, without the
 * private ones and those in a school's grounds, and neighbouring pitches or
 * exercise stations of one place merged into one.
 */
export type CensusSpot = {
  /** OSM id of its first element ("w123", "n456"). */
  id: string;
  kind: SpotKind;
  /** Centre, world meters. */
  x: number;
  z: number;
  /** m²; 0 for a place mapped as a point. */
  area: number;
  name?: string;
  /** OSM sports of a pitch, ";"-separated. */
  sport?: string;
  /** Places merged into it (several courts side by side). */
  count?: number;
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

/** A chunk turned into GPU buffers by the worker. */
export type BuiltChunk = {
  key: string;
  buildingTiles: BuildingTile[];
  roads: MeshArrays | null;
  areas: MeshArrays | null;
  /** Footprint boxes [minX, minZ, maxX, maxZ] per building. */
  footprints: Float32Array;
  meta: BuildingMeta[];
  /** Relief, for heightAt() on the main thread; absent in flat worlds. */
  terrain?: { samples: number; heights: Float32Array };
  /**
   * What the ground is taken by, PLACEMENT.CELL meters a cell, row-major
   * (src/world/occupancy.ts), and the outlines of buildings that stick out of the chunk.
   */
  occupancy: Uint8Array;
  overhangs: Float32Array[];
};
