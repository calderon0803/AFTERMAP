/**
 * Municipal census: every building of the world assigned to the municipality
 * its footprint's centre falls in, with what the simulation needs to know about
 * it (use, footprint, storeys, public service).
 *
 * Population comes from OSM's `population` tag (the INE figure). Where it is
 * missing, it is estimated from residential floor area at the density of the
 * municipalities that do have it.
 */

import type { ChunkData, CensusBuildings, Municipality, MunicipalityData, WorldBoundary, WorldBounds } from '../../src/shared/types.ts';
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

const emptyBuildings = (): CensusBuildings => ({ ids: [], kind: [], area: [], levels: [], x: [], z: [], names: [], facilities: [] });

/**
 * @param details building id -> public service (from OSM) and homes and floor area (from the Catastro)
 * @returns one census per municipality, population always filled in
 */
export const buildCensus = (
  shapes: MunicipalityShape[],
  chunks: Iterable<ChunkData>,
  details: Map<string, BuildingDetails>,
): MunicipalityData[] => {
  // The Catastro's columns only exist when the world has its figures.
  const official = [...details.values()].some((detail) => detail.dwellings !== undefined);
  const kinds: string[] = [];
  const kindIndex = (kind: string): number => {
    let index = kinds.indexOf(kind);
    if (index < 0) index = kinds.push(kind) - 1;
    return index;
  };
  const censuses = shapes.map((shape) => ({ shape, buildings: emptyBuildings(), residentialFloor: 0 }));

  for (const chunk of chunks) {
    for (const building of chunk.buildings) {
      const outer = ringStats(building.ring);
      let area = Math.abs(outer.area);
      for (const hole of building.holes ?? []) area -= Math.abs(ringStats(hole).area);
      if (area <= 0) continue;
      const census = censuses.find(({ shape }) => {
        const { bounds } = shape.index;
        return outer.x >= bounds.minX && outer.x <= bounds.maxX && outer.z >= bounds.minZ && outer.z <= bounds.maxZ && shape.index.contains(outer.x, outer.z);
      });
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

  return censuses.map(({ shape, buildings, residentialFloor }) => {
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
