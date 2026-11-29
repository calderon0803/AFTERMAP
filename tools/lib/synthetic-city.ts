/**
 * Deterministic synthetic city generator.
 *
 * Why it exists: the real source of truth for AFTERMAP is OpenStreetMap, but a
 * corporate proxy, a rate limit or an offline laptop should never stop anyone
 * from running the game. This generator emits the SAME intermediate features as
 * osm-to-features.js (WGS84 degrees), so it goes through the exact same
 * projection, chunking and rendering path as real cartography.
 *
 * It is a fallback, not a feature: nothing downstream knows which source it got.
 *
 * Two water layouts, chosen in config/world.config.json:
 *   coast  a sea along the northern edge, with a wavy shore
 *   river  a meandering river crossing the map, the inland case (Torrelavega)
 */

import type { Projector } from '../../src/shared/projection.ts';
import type { FeatureArea, FeatureBuilding, FeatureRoad, Features, LatLon, WorldConfig } from './osm-types.ts';

/** A point of the synthetic city, world meters [x, z]. */
type Point = [number, number];
type CityBounds = { xWest: number; xEast: number; zNorth: number; zSouth: number };
type Lot = { x0: number; z0: number; x1: number; z1: number };
type Water = {
  isWater: (x: number, z: number) => boolean;
  ring: (bounds: CityBounds) => Point[];
  centreAt?: (z: number) => number;
  half?: number;
  shoreZ?: (x: number) => number;
};

const AVENUE_SPACING_X = 158;
const AVENUE_SPACING_Z = 134;
const LINE_JITTER = 16;
const SIDEWALK = 5;
const MIN_LOT_AREA = 700;
const MAX_SPLIT_DEPTH = 4;
const COURTYARD_CHANCE = 0.1;
const PARK_BLOCK_CHANCE = 0.07;
const CHAMFER_CHANCE = 0.3;
const DOWNTOWN_RADIUS = 320;
const MIDTOWN_RADIUS = 900;
const RIVER_BANK_CLEARANCE = 10;
/** A street running along the river for more than this fraction of its length is dropped. */
const MAX_STREET_IN_RIVER = 0.12;

/**
 * mulberry32: tiny seeded PRNG. Same seed, same city, on every machine.
 */
const createRandom = (seed: number): () => number => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * Builds the water test for the configured layout.
 */
const createWater = (config: WorldConfig, zNorth: number): Water => {
  const water = config.water ?? { kind: 'coast', widthMeters: 0 };

  if (water.kind === 'river') {
    const half = water.widthMeters / 2;
    const amplitude = water.meanderAmplitude ?? 0;
    const wavelength = water.meanderWavelength ?? 1;
    const offsetX = water.offsetX ?? 0;

    const centreAt = (z: number): number =>
      offsetX +
      amplitude * Math.sin(z / wavelength) +
      amplitude * 0.38 * Math.sin(z / (wavelength * 0.41) + 1.2);

    return {
      centreAt,
      half,
      isWater: (x, z) => Math.abs(x - centreAt(z)) < half + RIVER_BANK_CLEARANCE,
      ring: ({ zNorth: zN, zSouth }) => {
        const left: Point[] = [];
        const right: Point[] = [];
        for (let z = zN - 60; z <= zSouth + 60; z += 30) {
          const centre = centreAt(z);
          left.push([centre - half, z]);
          right.push([centre + half, z]);
        }
        return [...left, ...right.reverse()];
      },
    };
  }

  // Coast: the north edge is sea, with a wavy shore.
  const shoreZ = (x: number): number => zNorth + 150 + 70 * Math.sin(x / 420) + 28 * Math.sin(x / 131 + 1.7);

  return {
    shoreZ,
    isWater: (x, z) => z < shoreZ(x),
    ring: ({ xWest, xEast, zNorth: zN }) => {
      const shore: Point[] = [];
      for (let x = xWest - 60; x <= xEast + 60; x += 40) shore.push([x, shoreZ(x)]);
      return [[xWest - 60, zN - 200], [xEast + 60, zN - 200], ...shore.reverse()];
    },
  };
};

/**
 * Splits a block rectangle into building lots.
 */
const splitIntoLots = (rect: Lot, depth: number, random: () => number): Lot[] => {
  const width = rect.x1 - rect.x0;
  const depthZ = rect.z1 - rect.z0;

  const tooSmall = width * depthZ < MIN_LOT_AREA || (width < 15 && depthZ < 15);
  if (depth >= MAX_SPLIT_DEPTH || tooSmall) return [rect];

  const ratio = 0.38 + random() * 0.24;
  if (width >= depthZ) {
    const xm = rect.x0 + width * ratio;
    return [
      ...splitIntoLots({ ...rect, x1: xm }, depth + 1, random),
      ...splitIntoLots({ ...rect, x0: xm }, depth + 1, random),
    ];
  }
  const zm = rect.z0 + depthZ * ratio;
  return [
    ...splitIntoLots({ ...rect, z1: zm }, depth + 1, random),
    ...splitIntoLots({ ...rect, z0: zm }, depth + 1, random),
  ];
};

/**
 * Rectangle to ring, optionally cutting one corner so the skyline is not all boxes.
 * @returns ring in world meters [x, z]
 */
const lotToRing = (rect: Lot, random: () => number): Point[] => {
  const corners: Point[] = [
    [rect.x0, rect.z0],
    [rect.x1, rect.z0],
    [rect.x1, rect.z1],
    [rect.x0, rect.z1],
  ];
  if (random() > CHAMFER_CHANCE) return corners;

  const index = Math.floor(random() * 4) % 4;
  const previous = corners[(index + 3) % 4];
  const corner = corners[index];
  const next = corners[(index + 1) % 4];
  const cut = 0.3;
  const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

  const ring: Point[] = [];
  for (let i = 0; i < 4; i += 1) {
    if (i === index) {
      ring.push(lerp(corner, previous, cut), lerp(corner, next, cut));
    } else {
      ring.push(corners[i]);
    }
  }
  return ring;
};

/**
 * Picks floors and use from the distance to the city centre.
 * @param distance meters from world origin
 */
const zoningAt = (distance: number, random: () => number): { kind: string, levels: number } => {
  if (distance < DOWNTOWN_RADIUS) {
    return {
      kind: random() < 0.55 ? 'commercial' : 'residential',
      levels: 5 + Math.floor(random() * 8),
    };
  }
  if (distance < MIDTOWN_RADIUS) {
    return {
      kind: random() < 0.2 ? 'commercial' : 'residential',
      levels: 4 + Math.floor(random() * 4),
    };
  }
  return {
    kind: random() < 0.25 ? 'industrial' : 'residential',
    levels: 2 + Math.floor(random() * 3),
  };
};

/**
 * Generates a city inside the configured bbox.
 * @param config world.config.json
 */
export const generateSyntheticCity = (config: WorldConfig, projector: Projector): Features => {
  const { bbox } = config;
  if (!bbox) throw new Error('La ciudad sintética necesita "bbox" en la configuración');
  const random = createRandom(config.seed ?? 1);
  const { metersPerLevel } = config.buildings;

  const [xWest, zNorth] = projector.toWorld(bbox.north, bbox.west);
  const [xEast, zSouth] = projector.toWorld(bbox.south, bbox.east);
  const bounds = { xWest, xEast, zNorth, zSouth };

  const water = createWater(config, zNorth);

  const buildings: FeatureBuilding[] = [];
  const roads: FeatureRoad[] = [];
  const areas: FeatureArea[] = [];
  let nextId = 1;

  const toGeoRing = (ring: Point[]): LatLon[] => ring.map(([x, z]) => projector.toGeo(x, z));

  // ---------------------------------------------------------------- water
  areas.push({ id: `syn${nextId++}`, kind: 'water', ring: toGeoRing(water.ring(bounds)) });

  // ------------------------------------------------------------- street grid
  const verticals = [];
  for (let x = xWest + 40, i = 0; x < xEast - 40; x += AVENUE_SPACING_X, i += 1) {
    verticals.push({ position: x + (random() - 0.5) * LINE_JITTER, rank: i });
  }
  const horizontals = [];
  for (let z = zNorth + 40, i = 0; z < zSouth - 40; z += AVENUE_SPACING_Z, i += 1) {
    horizontals.push({ position: z + (random() - 0.5) * LINE_JITTER, rank: i });
  }

  const roadKindOf = (rank: number): string =>
    rank % 8 === 0 ? 'primary' : rank % 4 === 0 ? 'secondary' : 'residential';

  /** A street that would run along the water for most of its length is not built. */
  const fractionInWater = (sample: (t: number) => boolean): number => {
    let inside = 0;
    let total = 0;
    for (let t = 0; t <= 1.0001; t += 0.02) {
      total += 1;
      if (sample(t)) inside += 1;
    }
    return inside / total;
  };

  for (const line of verticals) {
    if (
      fractionInWater((t) => water.isWater(line.position, zNorth + (zSouth - zNorth) * t)) >
      MAX_STREET_IN_RIVER
    ) {
      continue;
    }
    const kind = roadKindOf(line.rank);
    let zStart = zNorth;
    while (zStart < zSouth && water.isWater(line.position, zStart)) zStart += 8;
    roads.push({
      id: `syn${nextId++}`,
      kind,
      width: config.roadWidths[kind],
      path: [projector.toGeo(line.position, zStart + 4), projector.toGeo(line.position, zSouth)],
    });
  }

  // Horizontal streets keep their full length: where they meet the water they
  // read as bridges, which is what a town on a river looks like from above.
  for (const line of horizontals) {
    if (
      fractionInWater((t) => water.isWater(xWest + (xEast - xWest) * t, line.position)) >
      0.4
    ) {
      continue;
    }
    const kind = roadKindOf(line.rank);
    roads.push({
      id: `syn${nextId++}`,
      kind,
      width: config.roadWidths[kind],
      path: [projector.toGeo(xWest + 10, line.position), projector.toGeo(xEast - 10, line.position)],
    });
  }

  // ----------------------------------------------------------------- blocks
  for (let i = 0; i < verticals.length - 1; i += 1) {
    for (let j = 0; j < horizontals.length - 1; j += 1) {
      const left = verticals[i];
      const right = verticals[i + 1];
      const top = horizontals[j];
      const bottom = horizontals[j + 1];

      const block = {
        x0: left.position + config.roadWidths[roadKindOf(left.rank)] / 2 + SIDEWALK,
        x1: right.position - config.roadWidths[roadKindOf(right.rank)] / 2 - SIDEWALK,
        z0: top.position + config.roadWidths[roadKindOf(top.rank)] / 2 + SIDEWALK,
        z1: bottom.position - config.roadWidths[roadKindOf(bottom.rank)] / 2 - SIDEWALK,
      };
      if (block.x1 - block.x0 < 18 || block.z1 - block.z0 < 18) continue;

      if (random() < PARK_BLOCK_CHANCE) {
        areas.push({
          id: `syn${nextId++}`,
          kind: 'green',
          ring: toGeoRing(lotToRing(block, () => 1)),
        });
        continue;
      }

      for (const lot of splitIntoLots(block, 0, random)) {
        if (random() < COURTYARD_CHANCE) continue;
        const inset = {
          x0: lot.x0 + 1.1,
          z0: lot.z0 + 1.1,
          x1: lot.x1 - 1.1,
          z1: lot.z1 - 1.1,
        };
        if (inset.x1 - inset.x0 < 6 || inset.z1 - inset.z0 < 6) continue;

        const centreX = (inset.x0 + inset.x1) / 2;
        const centreZ = (inset.z0 + inset.z1) / 2;

        // Nothing is built on water, and nothing straddles its bank.
        const wet =
          water.isWater(centreX, centreZ) ||
          water.isWater(inset.x0, inset.z0) ||
          water.isWater(inset.x1, inset.z0) ||
          water.isWater(inset.x0, inset.z1) ||
          water.isWater(inset.x1, inset.z1);
        if (wet) continue;

        const { kind, levels } = zoningAt(Math.hypot(centreX, centreZ), random);

        buildings.push({
          id: `syn${nextId++}`,
          kind,
          name: null,
          levels,
          height: levels * metersPerLevel + random() * 1.5,
          minHeight: 0,
          rings: [toGeoRing(lotToRing(inset, random))],
        });
      }
    }
  }

  return { buildings, roads, areas };
};
