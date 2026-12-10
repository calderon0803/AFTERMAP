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
 *
 * Pure functions over the census and the works' state.
 */

import { CONDITION, COVERAGE, EXPANSIONS } from '../config/game.config.ts';
import type { CoverageCategoryId, Site } from './coverage.ts';
import { typeOf, type Facility, type FacilitiesState, type Improvement } from './facilities.ts';
import type { MunicipalityData } from '../shared/types.ts';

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
 */
export const sitesOf = (
  data: MunicipalityData,
  works: FacilitiesState,
  year: number,
  withCondition = true,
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
  for (const facility of works.list) {
    const type = typeOf(facility);
    if (!type.category || facility.monthsDone < type.months) continue;
    const reach = facility.expanded ? (expansionFor(type.category)?.reach ?? 1) : 1;
    sites.push({ x: facility.x, z: facility.z, category: type.category, radius: (RADIUS.get(type.category) as number) * reach });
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
