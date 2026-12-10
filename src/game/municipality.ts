/**
 * The municipality the player governs: its land and its census, as the
 * pipeline wrote them (public/world/municipalities/<ine>.json).
 *
 * The population is spread over the residential buildings by floor area
 * (footprint × storeys), so every real home has its neighbours and dense
 * blocks weigh more than detached houses.
 */

import { WORLD_PATH } from '../config/game.config.ts';
import { createPolygonIndex } from '../shared/polygon-index.ts';
import type { MunicipalityData } from '../shared/types.ts';

/** How the town hall names each use of a building. */
export const KIND_LABELS: Record<string, string> = {
  residential: 'Vivienda',
  commercial: 'Comercio y oficinas',
  industrial: 'Industria y almacenes',
  civic: 'Equipamiento',
  other: 'Otros usos',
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
  /** Footprint × storeys, m². */
  floorArea: number;
  /** Inhabitants it houses (0 unless residential). */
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

  let residentialFloor = 0;
  for (let i = 0; i < buildings.ids.length; i += 1) {
    if (buildings.kind[i] === residential) residentialFloor += buildings.area[i] * buildings.levels[i];
  }

  const counts: Record<string, number> = {};
  for (const kind of buildings.kind) counts[data.kinds[kind]] = (counts[data.kinds[kind]] ?? 0) + 1;
  const facilityCounts: Record<string, number> = {};
  for (const facility of facilities.values()) facilityCounts[facility] = (facilityCounts[facility] ?? 0) + 1;

  let population = data.population;

  const entryAt = (index: number): CensusEntry => {
    const kind = data.kinds[buildings.kind[index]];
    const floorArea = buildings.area[index] * buildings.levels[index];
    return {
      index,
      id: buildings.ids[index],
      kind,
      name: names.get(index) ?? null,
      facility: facilities.get(index) ?? null,
      area: buildings.area[index],
      levels: buildings.levels[index],
      floorArea,
      residents: kind === 'residential' && residentialFloor > 0 ? (population * floorArea) / residentialFloor : 0,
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

    population: (): number => population,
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
