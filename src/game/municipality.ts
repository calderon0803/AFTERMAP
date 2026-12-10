/**
 * The municipality the player governs: its land and its census, as the
 * pipeline wrote them (public/world/municipalities/<ine>.json).
 *
 * The population is spread over the homes by floor area (footprint ×
 * storeys), so every real home has its neighbours and dense blocks weigh more
 * than detached houses. Homes are the residential buildings and those OSM
 * gives no use for (`building=yes`), which in Cantabria are mostly houses:
 * where most buildings are untagged, counting only the tagged ones crammed a
 * whole village into a handful of them.
 *
 * With the Catastro's figures (the real world), the population is spread
 * over the official homes instead: a block of 40 flats houses 40 times a
 * detached house, whatever their floor area.
 *
 * Where the buildings come from OSM alone, OSM may miss many of them (Cartes:
 * 40 for 5,866 inhabitants). No home is then packed tighter than
 * CENSUS.MIN_FLOOR_PER_RESIDENT (or MAX_RESIDENTS_PER_DWELLING): the residents
 * that do not fit live in buildings the map does not have, and the game says
 * how many.
 */

import { CENSUS, WORLD_PATH } from '../config/game.config.ts';
import { createPolygonIndex } from '../shared/polygon-index.ts';
import type { MunicipalityData } from '../shared/types.ts';

/** How the town hall names each use of a building. */
export const KIND_LABELS: Record<string, string> = {
  residential: 'Vivienda',
  commercial: 'Comercio y oficinas',
  industrial: 'Industria y almacenes',
  agricultural: 'Agrícola y ganadero',
  civic: 'Equipamiento',
  other: 'Uso sin especificar',
};

/** Public services found in the census, by the name the pipeline gives them. */
export const FACILITY_LABELS: Record<string, string> = {
  townhall: 'Ayuntamiento',
  government: 'Administración pública',
  school: 'Colegio',
  kindergarten: 'Escuela infantil',
  college: 'Enseñanza superior',
  hospital: 'Hospital',
  health: 'Centro de salud',
  library: 'Biblioteca',
  police: 'Policía',
  fire_station: 'Bomberos',
  civic_centre: 'Centro cívico',
  social: 'Servicios sociales',
  culture: 'Cultura',
  market: 'Mercado',
  worship: 'Iglesia o templo',
  sports: 'Instalación deportiva',
  station: 'Estación',
};

/** A building as the town hall sees it. */
export type CensusEntry = {
  index: number;
  id: string;
  kind: string;
  name: string | null;
  facility: string | null;
  area: number;
  levels: number;
  /** Built floor, m²: official from the Catastro, else footprint × storeys. */
  floorArea: number;
  /** Homes it holds, from the Catastro; null when the world does not know. */
  dwellings: number | null;
  /** Inhabitants it houses (0 unless it is a home). */
  residents: number;
};

export const loadMunicipality = async (ine: string): Promise<MunicipalityData> => {
  const url = `${import.meta.env.BASE_URL}${WORLD_PATH}/municipalities/${encodeURIComponent(ine)}.json`;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()) as MunicipalityData;
  } catch (error) {
    throw new Error(`No se pudo cargar el municipio ${ine} (${url}). Regenera el mundo.\n\n(${(error as Error).message})`, { cause: error });
  }
};

export const createMunicipality = (data: MunicipalityData) => {
  const { buildings } = data;
  const land = createPolygonIndex([...data.boundary.outers, ...data.boundary.inners]);
  const byId = new Map<string, number>();
  buildings.ids.forEach((id, index) => byId.set(id, index));
  const names = new Map(buildings.names);
  const facilities = new Map(buildings.facilities);
  const residential = data.kinds.indexOf('residential');
  const unknown = data.kinds.indexOf('other');
  const { dwellings, floor } = buildings;
  const floorOf = (index: number): number => floor?.[index] ?? buildings.area[index] * buildings.levels[index];
  // A public service (a school, a town hall) is nobody's home, whatever its use tag says.
  const isHome = (index: number): boolean =>
    dwellings
      ? dwellings[index] > 0
      : !facilities.has(index) &&
        (buildings.kind[index] === residential || (buildings.kind[index] === unknown && buildings.area[index] >= CENSUS.MIN_UNTAGGED_HOME));

  /** What homes are counted in: dwellings with the Catastro, m² of floor without. */
  const homeWeight = (index: number): number => (isHome(index) ? (dwellings ? dwellings[index] : floorOf(index)) : 0);
  const mostPerUnit = dwellings ? CENSUS.MAX_RESIDENTS_PER_DWELLING : 1 / CENSUS.MIN_FLOOR_PER_RESIDENT;
  let homeTotal = 0;
  for (let i = 0; i < buildings.ids.length; i += 1) homeTotal += homeWeight(i);

  const counts: Record<string, number> = {};
  for (const kind of buildings.kind) counts[data.kinds[kind]] = (counts[data.kinds[kind]] ?? 0) + 1;
  const facilityCounts: Record<string, number> = {};
  for (const facility of facilities.values()) facilityCounts[facility] = (facilityCounts[facility] ?? 0) + 1;

  let population = data.population;
  /** Residents per home (or per m² of home floor): the population spread out, up to the tightest allowed. */
  const density = (): number => (homeTotal > 0 ? Math.min(population / homeTotal, mostPerUnit) : 0);

  const entryAt = (index: number): CensusEntry => {
    const kind = data.kinds[buildings.kind[index]];
    const floorArea = floorOf(index);
    return {
      index,
      id: buildings.ids[index],
      kind,
      name: names.get(index) ?? null,
      facility: facilities.get(index) ?? null,
      area: buildings.area[index],
      levels: buildings.levels[index],
      floorArea,
      dwellings: dwellings ? dwellings[index] : null,
      residents: homeWeight(index) * density(),
    };
  };

  /** The town hall's own building, where the camera starts: by tag, else the capital's centre. */
  const townhall = (): { x: number; z: number } => {
    for (const [index, facility] of facilities) {
      if (facility === 'townhall') return { x: buildings.x[index], z: buildings.z[index] };
    }
    return { x: data.x, z: data.z };
  };

  return {
    data,
    ine: data.ine,
    name: data.name,
    bounds: data.bounds,
    boundary: data.boundary,

    /** Whether a point is on the municipality's land. */
    contains: (x: number, z: number): boolean => land.contains(x, z),

    /** A building of the census by its OSM id, or null if it is not ours. */
    building: (id: string): CensusEntry | null => {
      const index = byId.get(id);
      return index === undefined ? null : entryAt(index);
    },

    /** Inhabitants of a census building by its index, without building its whole entry. */
    residentsAt: (index: number): number => homeWeight(index) * density(),

    population: (): number => population,
    /** Share of the population housed in buildings the map has (0..1). */
    coverage: (): number => (population > 0 ? Math.min(1, (homeTotal * density()) / population) : 1),
    /** The simulation moves the population; buildings share it out again. */
    setPopulation: (value: number): void => {
      population = Math.max(0, value);
    },

    buildingCount: (): number => buildings.ids.length,
    /** Buildings per use. */
    counts: (): Readonly<Record<string, number>> => counts,
    /** Public services the census found, per kind. */
    facilityCounts: (): Readonly<Record<string, number>> => facilityCounts,
    townhall,
  };
};

export type MunicipalityState = ReturnType<typeof createMunicipality>;
