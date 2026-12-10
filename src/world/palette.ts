/**
 * World palette. Colours are baked into vertex colours at chunk build time so a
 * whole chunk is one draw call per layer (buildings / roads / areas).
 *
 * Post-apocalyptic reading of a real city: washed out concrete, dead vegetation,
 * cold water. Kept in one place so art direction is a single edit.
 */

export const SKY_COLOR = 0x9aa6ad;
export const FOG_COLOR = 0x9aa6ad;
export const GROUND_COLOR = 0x6b6f66;
/** Beyond the region's border: mostly the Cantabrian sea, so a dark cold water. */
export const OUTSIDE_COLOR = 0x2c3a40;

/** Base colour per building use, as [r, g, b] in 0..1. */
/** An [r, g, b] colour in 0..1. */
export type Rgb = [number, number, number];

export const BUILDING_COLORS: Record<string, Rgb> = {
  residential: [0.62, 0.59, 0.53],
  commercial: [0.58, 0.6, 0.62],
  industrial: [0.5, 0.47, 0.43],
  agricultural: [0.52, 0.5, 0.42],
  civic: [0.68, 0.64, 0.56],
  other: [0.57, 0.55, 0.51],
};

/** Roof colour multiplier: roofs read darker from an isometric camera. */
export const ROOF_TINT = 0.78;

export const ROAD_COLORS: Record<string, Rgb> = {
  motorway: [0.26, 0.26, 0.27],
  primary: [0.28, 0.28, 0.29],
  secondary: [0.3, 0.3, 0.31],
  tertiary: [0.31, 0.31, 0.32],
  residential: [0.33, 0.33, 0.34],
  service: [0.35, 0.35, 0.35],
  footway: [0.42, 0.4, 0.37],
  // The ballast bed; the rails on it are RAIL_COLOR.
  rail: [0.36, 0.32, 0.29],
};

/** The steel rails laid on a railway's ballast. */
export const RAIL_COLOR: Rgb = [0.2, 0.2, 0.21];

export const AREA_COLORS: Record<string, Rgb> = {
  water: [0.19, 0.27, 0.32],
  green: [0.36, 0.42, 0.28],
  paved: [0.44, 0.43, 0.41],
  ground: [0.46, 0.46, 0.42],
  // Courts and pitches: a muted clay, so they read apart from parks.
  pitch: [0.5, 0.38, 0.3],
  playground: [0.52, 0.46, 0.34],
};

/**
 * Deterministic per-building colour jitter: same building, same shade, always.
 * @returns factor around 1.0
 */
export const shadeVariationOf = (id: string): number => {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return 0.88 + ((hash >>> 0) % 1000) / 1000 / 4;
};
