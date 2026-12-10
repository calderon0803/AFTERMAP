/**
 * The state of the buildings, and the works that improve them.
 *
 * Every building has its year of construction (the Catastro's): its age is
 * the years since then, or since its facade and roof were last redone. Past
 * CONDITION.AGE_POOR (50, the compulsory inspection) it needs rehabilitation.
 *
 * What the town hall can do, and only on what is its own or its residents':
 *   - rehabilitate a municipal building (town hall, primary school, library,
 *     sports hall...). A run-down facility reaches fewer people
 *     (CONDITION.POOR_REACH); a rehabilitated one is as good as new.
 *   - grant aid to rehabilitate private homes, one building or a whole area.
 *     Residents value the state of their homes: the average condition counts
 *     in the town's attractiveness, so an ageing stock slowly costs people.
 *   - enlarge a municipal facility (EXPANSIONS): it reaches further, and
 *     costs more upkeep.
 *   - improve an open-air leisure place (SPOTS): the census's playgrounds,
 *     pitches, skateparks and parks, or the small ones it builds. Each serves
 *     its category at its own, shorter radius.
 *
 * Pure functions over the census and the works' state.
 */

import { CONDITION, COVERAGE, EXPANSIONS, PARK_SIZES, SPOTS } from '../config/game.config.ts';
import type { CoverageCategoryId, Site } from './coverage.ts';
import { typeOf, type Facility, type FacilitiesState, type FacilityType, type Improvement } from './facilities.ts';
import type { CensusSpot, MunicipalityData, SpotKind } from '../shared/types.ts';

export type Condition = 'good' | 'fair' | 'poor';
export type Expansion = (typeof EXPANSIONS)[number];

export const CONDITION_LABELS: Record<Condition, string> = {
  good: 'Buen estado',
  fair: 'Envejecido',
  poor: 'Necesita rehabilitación',
};

const MUNICIPAL = new Set<string>(CONDITION.MUNICIPAL);
const CATEGORY_OF = new Map<string, CoverageCategoryId>();
for (const category of COVERAGE.CATEGORIES) for (const facility of category.census) CATEGORY_OF.set(facility, category.id);
const RADIUS = new Map<string, number>(COVERAGE.CATEGORIES.map((category) => [category.id, category.radius]));

export const expansionFor = (category: string | null): Expansion | null =>
  EXPANSIONS.find((expansion) => expansion.category === category) ?? null;

/** What enlarging a facility or improving a leisure place costs and gives. */
export type Upgrade = { name: string; hint: string; cost: number; months: number; upkeep: number; reach: number };

/** The kind of leisure place a buildable facility is (a court, a playground), if it is one. */
export const spotKindOfType = (type: FacilityType): SpotKind | null => ('spot' in type ? type.spot : null);

/** Radius a facility type serves its category at, before any enlargement; null if it serves none. */
export const typeRadius = (type: FacilityType): number | null => {
  const kind = spotKindOfType(type);
  if (kind) return SPOTS[kind].radius;
  return type.category ? RADIUS.get(type.category) ?? null : null;
};

/** The one improvement a built facility admits. */
export const upgradeForType = (type: FacilityType): Upgrade | null => {
  const kind = spotKindOfType(type);
  return kind ? SPOTS[kind].upgrade : expansionFor(type.category);
};

/** The category a census leisure place covers. */
export const spotCategory = (spot: CensusSpot): CoverageCategoryId => SPOTS[spot.kind].category;

/** How far a census leisure place serves, before any improvement: a garden square less than a park, a big park more. */
export const spotRadius = (spot: CensusSpot): number => {
  if (spot.kind === 'park' && spot.area > 0 && spot.area < PARK_SIZES.SMALL.AREA) return PARK_SIZES.SMALL.RADIUS;
  if (spot.kind === 'park' && spot.area >= PARK_SIZES.BIG.AREA) return PARK_SIZES.BIG.RADIUS;
  return SPOTS[spot.kind].radius;
};

const SPORT_NAMES: Record<string, string> = {
  soccer: 'fútbol', football: 'fútbol', futsal: 'fútbol sala', basketball: 'baloncesto', multi: 'varios deportes',
  tennis: 'tenis', padel: 'pádel', handball: 'balonmano', volleyball: 'voleibol', beachvolleyball: 'vóley playa',
  boules: 'petanca', bowls: 'petanca', table_tennis: 'ping-pong', pelota: 'pelota', badminton: 'bádminton',
  rugby: 'rugby', rugby_union: 'rugby', field_hockey: 'hockey', athletics: 'atletismo', skittles: 'bolos',
};

/** Sports of a pitch, in Spanish ("fútbol · baloncesto"); null if OSM does not say. */
export const sportsOf = (spot: CensusSpot): string | null => {
  const names = [...new Set((spot.sport ?? '').split(';').filter(Boolean).map((sport) => SPORT_NAMES[sport] ?? sport.replace(/_/g, ' ')))];
  return names.length > 0 ? names.join(' · ') : null;
};

/** What a leisure place is, in a few words: "Bolera", "Campo de fútbol", "Pistas deportivas". */
export const spotLabel = (spot: CensusSpot): string => {
  if (spot.kind !== 'pitch') return SPOTS[spot.kind].name;
  const sports = (spot.sport ?? '').split(';').filter(Boolean);
  const many = (spot.count ?? 1) > 1;
  if (sports.length === 1 && sports[0] === 'skittles') return many ? 'Boleras' : 'Bolera';
  if (sports.length === 1 && (sports[0] === 'soccer' || sports[0] === 'football') && spot.area >= 3_000) return many ? 'Campos de fútbol' : 'Campo de fútbol';
  if (sports.length === 1 && SPORT_NAMES[sports[0]] && sports[0] !== 'multi') return `${many ? 'Pistas' : 'Pista'} de ${SPORT_NAMES[sports[0]]}`;
  return many ? 'Pistas deportivas' : SPOTS.pitch.name;
};

/** Works in progress on a leisure place, if any. */
export const worksOnSpot = (works: FacilitiesState, id: string): Improvement | null =>
  works.improvements.find((improvement) => improvement.spot === id && improvement.monthsDone < improvement.months) ?? null;

/**
 * Schools OSM tags alike that are not the town hall's: secondary schools and
 * vocational centres (Cantabria's), and private or state-funded private ones
 * ("Colegio La Salle"), unlike the public primary ones ("CEIP", "Colegio Público").
 */
const NOT_MUNICIPAL_SCHOOL = /\b(IES|I\.E\.S\.?|instituto|CIFP|conservatorio|escuela oficial|universidad|UNED)\b/i;
const PUBLIC_SCHOOL = /\b(CEIP|C\.E\.I\.P\.?|CRA|p[uú]blic[oa]|escuela infantil|guarder[ií]a)\b/i;

/** Whether a public service of the census belongs to the town hall. */
export const isMunicipal = (facility: string | null, name: string | null): boolean => {
  if (facility === null || !MUNICIPAL.has(facility)) return false;
  if (facility !== 'school' || name === null) return true;
  if (NOT_MUNICIPAL_SCHOOL.test(name)) return false;
  return PUBLIC_SCHOOL.test(name) || !/\bcolegio\b/i.test(name);
};

/** The coverage a public service of the census gives, if any. */
export const categoryOf = (facility: string | null): CoverageCategoryId | null => (facility ? CATEGORY_OF.get(facility) ?? null : null);

/** Year a census building was built; null where the world does not know. */
export const builtIn = (data: MunicipalityData, index: number): number | null => {
  const year = data.buildings.years?.[index] ?? 0;
  return year > 0 ? year : null;
};

/** Years since it was built or last rehabilitated; null if unknown. */
export const ageOf = (data: MunicipalityData, works: FacilitiesState, index: number, year: number): number | null => {
  const built = builtIn(data, index);
  if (built === null) return null;
  return Math.max(0, year - Math.max(built, works.renovated[index] ?? 0));
};

export const conditionOf = (age: number): Condition =>
  age < CONDITION.AGE_GOOD ? 'good' : age < CONDITION.AGE_POOR ? 'fair' : 'poor';

/** A home's condition, 1 (new) to 0 (worn out). */
export const homeScore = (age: number): number =>
  Math.max(0, Math.min(1, 1 - (age - CONDITION.AGE_GOOD) / (CONDITION.AGE_WORN - CONDITION.AGE_GOOD)));

/** Residents' average home condition, 0..1, over the homes whose age is known; 1 if none is. */
export const housingOf = (
  data: MunicipalityData,
  works: FacilitiesState,
  residentsOf: (index: number) => number,
  year: number,
): number => {
  let total = 0;
  let residents = 0;
  for (let i = 0; i < data.buildings.ids.length; i += 1) {
    const people = residentsOf(i);
    if (people <= 0) continue;
    const age = ageOf(data, works, i, year);
    if (age === null) continue;
    total += people * homeScore(age);
    residents += people;
  }
  return residents > 0 ? total / residents : 1;
};

/**
 * The places that serve each category: the public services of the census,
 * shorter when a municipal one is run down and longer when enlarged, and the
 * town hall's open facilities.
 * @param withCondition false measures them as before the condition counted (old saves)
 * @param withSpots false leaves out the census's open-air leisure, as saves before it did
 */
export const sitesOf = (
  data: MunicipalityData,
  works: FacilitiesState,
  year: number,
  withCondition = true,
  withSpots = true,
): Site[] => {
  const sites: Site[] = [];
  const expanded = new Set(works.expanded);
  const names = new Map(data.buildings.names);
  for (const [index, facility] of data.buildings.facilities) {
    const category = CATEGORY_OF.get(facility);
    if (!category) continue;
    let radius = RADIUS.get(category) as number;
    if (withCondition && isMunicipal(facility, names.get(index) ?? null)) {
      const age = ageOf(data, works, index, year);
      if (age !== null && conditionOf(age) === 'poor') radius *= CONDITION.POOR_REACH;
      if (expanded.has(index)) radius *= expansionFor(category)?.reach ?? 1;
    }
    sites.push({ x: data.buildings.x[index], z: data.buildings.z[index], category, radius });
  }
  if (withSpots) {
    const improved = new Set(works.expandedSpots);
    for (const spot of data.spots ?? []) {
      const reach = improved.has(spot.id) ? SPOTS[spot.kind].upgrade.reach : 1;
      sites.push({ x: spot.x, z: spot.z, category: spotCategory(spot), radius: spotRadius(spot) * reach });
    }
  }
  for (const facility of works.list) {
    const type = typeOf(facility);
    const radius = typeRadius(type);
    if (!type.category || radius === null || facility.monthsDone < type.months) continue;
    const reach = facility.expanded ? (upgradeForType(type)?.reach ?? 1) : 1;
    sites.push({ x: facility.x, z: facility.z, category: type.category, radius: radius * reach });
  }
  return sites;
};

/** Works in progress on a census building, if any. */
export const worksOn = (works: FacilitiesState, index: number): Improvement | null =>
  works.improvements.find((improvement) => improvement.monthsDone < improvement.months && improvement.buildings.includes(index)) ?? null;

/** The enlargement of one of the town hall's facilities, done or in progress. */
export const expansionOf = (works: FacilitiesState, facility: Facility): Improvement | null =>
  works.improvements.find((improvement) => improvement.facility === facility.id) ?? null;

/** Facade and roof of a public building: cost and months. */
export const rehabOf = (floorArea: number): { cost: number; months: number } => ({
  cost: Math.max(CONDITION.REHAB_MIN, Math.round((floorArea * CONDITION.REHAB_PER_M2) / 1000) * 1000),
  months: Math.min(CONDITION.REHAB_MONTHS_MAX, CONDITION.REHAB_MONTHS + Math.floor(floorArea / 1000)),
});

/** Homes a grant pays for in a building. */
export const dwellingsOf = (data: MunicipalityData, index: number, residents: number): number => {
  const official = data.buildings.dwellings?.[index];
  if (official !== undefined && official > 0) return official;
  return Math.max(1, Math.round(residents / CONDITION.RESIDENTS_PER_DWELLING));
};

/**
 * Homes that qualify for rehabilitation grants within a radius: old enough,
 * not already rehabilitated, and not already in a programme.
 */
export const grantArea = (
  data: MunicipalityData,
  works: FacilitiesState,
  residentsOf: (index: number) => number,
  year: number,
  x: number,
  z: number,
  radius: number,
): { buildings: number[]; dwellings: number; residents: number } => {
  const buildings: number[] = [];
  let dwellings = 0;
  let residents = 0;
  const busy = new Set(works.improvements.filter((improvement) => improvement.monthsDone < improvement.months).flatMap((improvement) => improvement.buildings));
  const { x: xs, z: zs } = data.buildings;
  for (let i = 0; i < xs.length; i += 1) {
    if (Math.hypot(xs[i] - x, zs[i] - z) > radius) continue;
    const people = residentsOf(i);
    if (people <= 0 || busy.has(i)) continue;
    const age = ageOf(data, works, i, year);
    if (age === null || age < CONDITION.GRANT_AGE) continue;
    buildings.push(i);
    dwellings += dwellingsOf(data, i, people);
    residents += people;
  }
  return { buildings, dwellings, residents };
};
