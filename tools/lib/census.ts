/**
 * Municipal census: every building of the world assigned to the municipality
 * its footprint's centre falls in, with what the simulation needs to know about
 * it (use, footprint, storeys, public service).
 *
 * Population comes from OSM's `population` tag (the INE figure). Where it is
 * missing, it is estimated from residential floor area at the density of the
 * municipalities that do have it.
 */

import type { CensusBuildings, CensusSpot, ChunkData, Municipality, MunicipalityData, SpotKind, WorldBoundary, WorldBounds } from '../../src/shared/types.ts';
import type { PolygonIndex } from '../../src/shared/polygon-index.ts';

/** Residential floor area per inhabitant when no municipality gives a figure to calibrate with. */
const DEFAULT_FLOOR_PER_PERSON = 45;

/** What the census needs beyond a chunk's building: its public service, and the Catastro's figures. */
export type BuildingDetails = { facility: string | null; dwellings?: number; floorArea?: number; year?: number };

/** A municipality before its census: outline for the lookup, plus what goes in the files. */
export type MunicipalityShape = {
  ine: string;
  name: string;
  x: number;
  z: number;
  population: number | null;
  index: PolygonIndex;
  boundary: WorldBoundary;
};

/** Signed shoelace area and area-weighted centre of a flat ring. */
const ringStats = (ring: number[]): { area: number; x: number; z: number } => {
  let twice = 0;
  let cx = 0;
  let cz = 0;
  const count = ring.length / 2;
  for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
    const cross = ring[j * 2] * ring[i * 2 + 1] - ring[i * 2] * ring[j * 2 + 1];
    twice += cross;
    cx += (ring[j * 2] + ring[i * 2]) * cross;
    cz += (ring[j * 2 + 1] + ring[i * 2 + 1]) * cross;
  }
  if (Math.abs(twice) < 1e-6) return { area: 0, x: ring[0], z: ring[1] };
  return { area: twice / 2, x: cx / (3 * twice), z: cz / (3 * twice) };
};

/**
 * A leisure place in world meters, before the census decides whether it is
 * public: `ring` is its flat outline (x, z pairs) or null for a point.
 */
export type SpotInput = {
  id: string;
  kind: SpotKind;
  sport: string | null;
  name: string | null;
  access: string | null;
  x: number;
  z: number;
  area: number;
  ring: number[] | null;
};

/** Access values that close a place to the public. */
const CLOSED_ACCESS = new Set(['private', 'no', 'customers', 'members', 'permit', 'limited', 'delivery', 'agricultural', 'forestry']);
/** Access values that open it explicitly. */
const OPEN_ACCESS = new Set(['yes', 'public', 'permissive', 'designated']);
/** Sports no town hall keeps for its residents. */
const OTHER_SPORTS = /^(equestrian|shooting|bullfighting|rc_car|motocross|motor|karting|golf|horse_racing)$/;
/**
 * Sports of a pitch that, unless OSM says it is open, are a club's or a
 * housing estate's: tennis and padel courts mostly are.
 */
const CLUB_SPORTS = /^(tennis|padel)$/;
/**
 * How close two places of a kind can be and still be one: courts side by
 * side, the stations of one exercise circuit, a playground mapped twice
 * (as an outline and as a point). Meters.
 */
const MERGE: Record<SpotKind, number> = { playground: 25, pitch: 40, skatepark: 30, fitness: 80, track: 50, park: 0 };

/** Even-odd test of a flat ring. */
const insideFlat = (ring: number[], x: number, z: number): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const zi = ring[i + 1];
    const zj = ring[j + 1];
    if (zi > z !== zj > z && x < ((ring[j] - ring[i]) * (z - zi)) / (zj - zi) + ring[i]) inside = !inside;
  }
  return inside;
};

/** Signed area and centre of a flat ring, for the pipeline's leisure outlines. */
export const flatRingStats = (ring: number[]): { area: number; x: number; z: number } => {
  const stats = ringStats(ring);
  return { area: Math.abs(stats.area), x: stats.x, z: stats.z };
};

/**
 * The public places among the leisure OSM maps: private ones, those in a
 * school's grounds and sports no town hall runs are dropped, and those of a
 * kind close together are merged (outlines first, so a point inside one adds
 * nothing).
 * @param grounds flat outlines of school grounds
 */
export const publicSpots = (inputs: SpotInput[], grounds: number[][]): { spots: CensusSpot[]; dropped: Record<string, number> } => {
  const dropped: Record<string, number> = { privado: 0, colegio: 0, club: 0, otros: 0, repetido: 0 };
  const groundBoxes = grounds.map((ring) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < ring.length; i += 2) {
      minX = Math.min(minX, ring[i]); maxX = Math.max(maxX, ring[i]);
      minZ = Math.min(minZ, ring[i + 1]); maxZ = Math.max(maxZ, ring[i + 1]);
    }
    return { ring, minX, maxX, minZ, maxZ };
  });
  const inSchool = (x: number, z: number): boolean =>
    groundBoxes.some((box) => x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ && insideFlat(box.ring, x, z));

  const kept: (CensusSpot & { ring: number[] | null })[] = [];
  const ordered = [...inputs].sort((a, b) => b.area - a.area);
  for (const input of ordered) {
    const sports = (input.sport ?? '').split(';').map((sport) => sport.trim()).filter(Boolean);
    const open = input.access !== null && OPEN_ACCESS.has(input.access);
    if (input.access !== null && CLOSED_ACCESS.has(input.access)) { dropped.privado += 1; continue; }
    if (sports.length > 0 && sports.every((sport) => OTHER_SPORTS.test(sport))) { dropped.otros += 1; continue; }
    if (input.kind === 'pitch' && !open && sports.length > 0 && sports.every((sport) => CLUB_SPORTS.test(sport))) { dropped.club += 1; continue; }
    if (input.kind !== 'park' && inSchool(input.x, input.z)) { dropped.colegio += 1; continue; }
    const reach = MERGE[input.kind];
    const twin = reach > 0
      ? kept.find((spot) =>
          spot.kind === input.kind &&
          (Math.hypot(spot.x - input.x, spot.z - input.z) <= reach || (spot.ring !== null && insideFlat(spot.ring, input.x, input.z))))
      : undefined;
    if (twin) {
      twin.count = (twin.count ?? 1) + 1;
      twin.area += Math.round(input.area);
      const all = new Set([...(twin.sport ?? '').split(';'), ...sports].filter(Boolean));
      if (all.size > 0) twin.sport = [...all].join(';');
      twin.name ??= input.name ?? undefined;
      dropped.repetido += 1;
      continue;
    }
    const spot: CensusSpot & { ring: number[] | null } = {
      id: input.id,
      kind: input.kind,
      x: Math.round(input.x * 10) / 10,
      z: Math.round(input.z * 10) / 10,
      area: Math.round(input.area),
      ring: input.ring,
    };
    if (input.name) spot.name = input.name;
    if (sports.length > 0) spot.sport = sports.join(';');
    kept.push(spot);
  }
  return { spots: kept.map(({ ring: _ring, ...spot }) => spot), dropped };
};

const emptyBuildings = (): CensusBuildings => ({ ids: [], kind: [], area: [], levels: [], x: [], z: [], names: [], facilities: [] });

/**
 * @param details building id -> public service (from OSM) and homes and floor area (from the Catastro)
 * @returns one census per municipality, population always filled in
 */
export const buildCensus = (
  shapes: MunicipalityShape[],
  chunks: Iterable<ChunkData>,
  details: Map<string, BuildingDetails>,
  spots: CensusSpot[] = [],
): MunicipalityData[] => {
  // The Catastro's columns only exist when the world has its figures.
  const official = [...details.values()].some((detail) => detail.dwellings !== undefined);
  const kinds: string[] = [];
  const kindIndex = (kind: string): number => {
    let index = kinds.indexOf(kind);
    if (index < 0) index = kinds.push(kind) - 1;
    return index;
  };
  const censuses = shapes.map((shape) => ({ shape, buildings: emptyBuildings(), residentialFloor: 0, spots: [] as CensusSpot[] }));
  const censusAt = (x: number, z: number) =>
    censuses.find(({ shape }) => {
      const { bounds } = shape.index;
      return x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ && shape.index.contains(x, z);
    });
  for (const spot of spots) censusAt(spot.x, spot.z)?.spots.push(spot);

  for (const chunk of chunks) {
    for (const building of chunk.buildings) {
      const outer = ringStats(building.ring);
      let area = Math.abs(outer.area);
      for (const hole of building.holes ?? []) area -= Math.abs(ringStats(hole).area);
      if (area <= 0) continue;
      const census = censusAt(outer.x, outer.z);
      if (!census) continue;
      const { buildings } = census;
      const index = buildings.ids.length;
      const levels = Math.max(1, building.levels ?? 1);
      buildings.ids.push(building.id);
      buildings.kind.push(kindIndex(building.kind));
      buildings.area.push(Math.round(area));
      buildings.levels.push(levels);
      buildings.x.push(Math.round(outer.x * 10) / 10);
      buildings.z.push(Math.round(outer.z * 10) / 10);
      if (building.name) buildings.names.push([index, building.name]);
      const detail = details.get(building.id);
      if (detail?.facility) buildings.facilities.push([index, detail.facility]);
      (buildings.years ??= []).push(detail?.year ?? 0);
      if (official) {
        (buildings.dwellings ??= []).push(detail?.dwellings ?? 0);
        (buildings.floor ??= []).push(Math.round(detail?.floorArea ?? area * levels));
      }
      if (building.kind === 'residential') census.residentialFloor += area * levels;
    }
  }

  // Calibrate the estimate on the municipalities that have an official figure.
  let floor = 0;
  let people = 0;
  for (const { shape, residentialFloor } of censuses) {
    if (shape.population !== null && residentialFloor > 0) {
      floor += residentialFloor;
      people += shape.population;
    }
  }
  const floorPerPerson = people > 0 ? floor / people : DEFAULT_FLOOR_PER_PERSON;

  return censuses.map(({ shape, buildings, residentialFloor, spots: own }) => {
    const estimated = shape.population === null;
    const bounds: WorldBounds = { ...shape.index.bounds };
    return {
      ine: shape.ine,
      name: shape.name,
      x: shape.x,
      z: shape.z,
      population: estimated ? Math.max(1, Math.round(residentialFloor / floorPerPerson)) : (shape.population as number),
      populationEstimated: estimated,
      bounds,
      boundary: shape.boundary,
      kinds,
      buildings,
      spots: own,
    };
  });
};

/** What the manifest lists of a municipality: the census without its outline and buildings. */
export const summaryOf = (data: MunicipalityData): Municipality => ({
  ine: data.ine,
  name: data.name,
  x: data.x,
  z: data.z,
  population: data.population,
  populationEstimated: data.populationEstimated,
  bounds: data.bounds,
});
