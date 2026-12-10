/**
 * OpenStreetMap elements as the pipeline handles them: the shape of Overpass
 * JSON with `out geom` (ways and relation members carry their coordinates).
 * The PBF reader produces the same shape, so the conversion has one input type.
 */

export type Tags = Record<string, string>;

/** A node's position; null when the node is missing (outside the extract or the query). */
export type GeomNode = { lat: number; lon: number } | null;

export type OsmMember = {
  type: string;
  ref: number;
  role: string;
  geometry?: GeomNode[];
  /** Node members (a municipality's admin_centre, a label): their position. */
  lat?: number;
  lon?: number;
};

export type OsmElement = {
  type: string;
  id: number;
  tags?: Tags;
  geometry?: GeomNode[];
  members?: OsmMember[];
};

import type { CatastroConfig } from './catastro.ts';

/** A [lat, lon] pair, degrees. */
export type LatLon = [number, number];

/** Intermediate features: semantics decided, still in degrees (chunker.ts projects them). */
export type FeatureBuilding = {
  id: string;
  kind: string;
  name: string | null;
  /** Public service it houses (school, townhall...), for the municipal census. */
  facility?: string | null;
  height: number;
  minHeight: number;
  levels: number;
  /** Outer ring first, then courtyards. */
  rings: LatLon[][];
  /** From the Catastro: homes it holds and its official built floor area, m². */
  dwellings?: number;
  floorArea?: number;
  /** Year it was built: the Catastro's, or OSM's start_date. */
  year?: number;
};

export type FeatureRoad = { id: string; kind: string; width: number; path: LatLon[] };

export type FeatureArea = { id: string; kind: string; ring: LatLon[] };

export type Features = { buildings: FeatureBuilding[]; roads: FeatureRoad[]; areas: FeatureArea[] };

/** config/*.config.json */
export type WorldConfig = {
  name: string;
  attribution: string;
  origin: { lat: number; lon: number };
  chunkSize: number;
  outputDir: string;
  bbox?: { south: number; west: number; north: number; east: number };
  seed?: number;
  water?: {
    kind: 'river' | 'coast';
    widthMeters: number;
    meanderAmplitude?: number;
    meanderWavelength?: number;
    offsetX?: number;
    coastSide?: 'north' | 'south' | 'east' | 'west';
    shoreOffset?: number;
  };
  overpass?: { endpoint: string; timeoutSeconds: number };
  geofabrik?: { url: string; file: string };
  boundary?: { name: string; adminLevel?: number };
  /** Relief: elevation tiles, and how many height samples per chunk side. */
  elevation?: { url: string; zoom: number; samples: number; cacheDir: string; attribution: string };
  buildings: { metersPerLevel: number; defaultLevelsByKind: Record<string, number> };
  /** Buildings from the Spanish Catastro instead of OSM's (tools/lib/catastro.ts). */
  catastro?: CatastroConfig;
  roadWidths: Record<string, number>;
};
