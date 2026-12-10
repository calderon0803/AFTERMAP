/**
 * The town hall's own works: what it builds, where, and how far along.
 *
 * A work is a facility of the catalogue (FACILITIES in the configuration)
 * placed on a footprint: a rectangle around a centre, turned by an angle.
 * Its cost is paid month by month while the works last; once open it costs
 * its upkeep every year, gives coverage to the homes around it
 * (src/game/coverage.ts), and some bring something back: protected housing
 * is sold and fills with new residents, an industrial estate sells its plots
 * and adds business floor.
 *
 * Improvements to buildings that already stand (src/game/upgrades.ts) are
 * works too: they are paid the same way and kept in the same state.
 *
 * Pure data and functions, no DOM, like the accounts.
 */

import { FACILITIES } from '../config/game.config.ts';

export type FacilityType = (typeof FACILITIES)[number];
export type FacilityTypeId = FacilityType['id'];

export type Facility = {
  id: number;
  type: FacilityTypeId;
  /** Centre of the footprint, world meters. */
  x: number;
  z: number;
  /** Turn of the footprint, radians. */
  angle: number;
  /** Months of works done, and money paid for them. */
  monthsDone: number;
  spent: number;
  /** Enlarged (EXPANSIONS): it reaches further. */
  expanded?: boolean;
};

/**
 *   rehab   facade and roof of a municipal building
 *   grant   grants to rehabilitate private homes
 *   expand  enlargement of a municipal facility
 */
export type ImprovementKind = 'rehab' | 'grant' | 'expand';

/** Works on buildings that already stand. */
export type Improvement = {
  id: number;
  kind: ImprovementKind;
  /** "Rehabilitación: CEIP Pancho Cossío". */
  label: string;
  /** Census buildings it works on: one, or those of a grants area. */
  buildings: number[];
  /** The town hall's facility it enlarges, when it is one of those. */
  facility: number | null;
  /** The open-air leisure place (CensusSpot id) it improves, when it is one of those. */
  spot?: string | null;
  /** Where it is, for the camera. */
  x: number;
  z: number;
  cost: number;
  months: number;
  /** Added to the yearly upkeep once done. */
  upkeep: number;
  /** Saved a year in heating and power once done (a rehabilitated public building). */
  saving: number;
  monthsDone: number;
  spent: number;
};

/** Everything a save keeps. */
export type FacilitiesState = {
  list: Facility[];
  nextId: number;
  /** Satisfaction (0..1) when the mayor took office: growth answers to the change. */
  satisfactionStart: number | null;
  /** Works on standing buildings; enlargements stay once done, for their upkeep. */
  improvements: Improvement[];
  /** Census building index -> year its facade and roof were last redone. */
  renovated: Record<string, number>;
  /** Census buildings (municipal facilities) enlarged. */
  expanded: number[];
  /** Residents' average home condition (0..1) when the mayor took office. */
  housingStart: number | null;
  /** Whether satisfactionStart already counts run-down facilities (saves before it did not). */
  conditionAware: boolean;
  /** Open-air leisure places (CensusSpot ids) improved. */
  expandedSpots: string[];
  /** Whether satisfactionStart already counts the census's open-air leisure (saves before it did not). */
  spotsAware: boolean;
};

const TYPES = new Map<string, FacilityType>(FACILITIES.map((type) => [type.id, type]));

export const facilityType = (id: string): FacilityType | null => TYPES.get(id) ?? null;

/** The type of a facility of the list, which restore() guarantees exists. */
export const typeOf = (facility: Facility): FacilityType => TYPES.get(facility.type) as FacilityType;

export const isOpen = (facility: Facility): boolean => facility.monthsDone >= typeOf(facility).months;

export const isFinished = (improvement: Improvement): boolean => improvement.monthsDone >= improvement.months;

/** What a month of works costs. */
export const monthlyCostOf = (type: FacilityType): number => type.cost / type.months;

/** Money still owed to the works in progress. */
export const committedOf = (state: FacilitiesState): number =>
  state.list.reduce((total, facility) => total + (isOpen(facility) ? 0 : typeOf(facility).cost - facility.spent), 0) +
  state.improvements.reduce((total, improvement) => total + (isFinished(improvement) ? 0 : improvement.cost - improvement.spent), 0);

/** Yearly upkeep of the open facilities. */
export const upkeepOf = (state: FacilitiesState): number =>
  state.list.reduce((total, facility) => total + (isOpen(facility) ? typeOf(facility).upkeep : 0), 0) +
  state.improvements.reduce((total, improvement) => total + (isFinished(improvement) ? improvement.upkeep : 0), 0);

/** Heating and power the finished rehabilitations save a year. */
export const energySavingOf = (state: FacilitiesState): number =>
  state.improvements.reduce((total, improvement) => total + (isFinished(improvement) ? improvement.saving : 0), 0);

/** Business floor the open industrial estates add, m². */
export const businessFloorOf = (state: FacilitiesState): number =>
  state.list.reduce((total, facility) => {
    const type = typeOf(facility);
    return total + (isOpen(facility) && 'businessFloor' in type ? type.businessFloor : 0);
  }, 0);

/** What the works will cost in the next twelve months. */
export const plannedWorksOf = (state: FacilitiesState): number =>
  state.list.reduce((total, facility) => {
    if (isOpen(facility)) return total;
    const type = typeOf(facility);
    return total + Math.min(type.cost - facility.spent, monthlyCostOf(type) * 12);
  }, 0) +
  state.improvements.reduce(
    (total, improvement) => total + (isFinished(improvement) ? 0 : Math.min(improvement.cost - improvement.spent, (improvement.cost / improvement.months) * 12)),
    0,
  );

/** Corners of a footprint, world meters, counter-clockwise from the back left. */
export const cornersOf = (type: FacilityType, x: number, z: number, angle: number): [number, number][] => {
  const [width, depth] = type.size;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [
    [-width / 2, -depth / 2],
    [width / 2, -depth / 2],
    [width / 2, depth / 2],
    [-width / 2, depth / 2],
  ].map(([u, v]) => [x + u * cos - v * sin, z + u * sin + v * cos]);
};

/** Whether a point lies on a facility's footprint, with `margin` meters around it. */
export const isOnFootprint = (facility: Pick<Facility, 'type' | 'x' | 'z' | 'angle'>, x: number, z: number, margin = 0): boolean => {
  const type = TYPES.get(facility.type);
  if (!type) return false;
  const dx = x - facility.x;
  const dz = z - facility.z;
  const cos = Math.cos(facility.angle);
  const sin = Math.sin(facility.angle);
  const u = dx * cos + dz * sin;
  const v = -dx * sin + dz * cos;
  return Math.abs(u) <= type.size[0] / 2 + margin && Math.abs(v) <= type.size[1] / 2 + margin;
};

export const createFacilitiesState = (): FacilitiesState => ({
  list: [],
  nextId: 1,
  satisfactionStart: null,
  improvements: [],
  renovated: {},
  expanded: [],
  housingStart: null,
  conditionAware: true,
  expandedSpots: [],
  spotsAware: true,
});

const KINDS = new Set<ImprovementKind>(['rehab', 'grant', 'expand']);

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** A saved list, checked entry by entry: anything broken is dropped. */
export const restoreFacilitiesState = (saved: unknown): FacilitiesState => {
  const state = createFacilitiesState();
  if (!saved || typeof saved !== 'object') return state;
  const data = saved as Partial<FacilitiesState>;
  if (Array.isArray(data.list)) {
    for (const entry of data.list) {
      const type = entry && TYPES.get(entry.type);
      if (!type || !finite(entry.x) || !finite(entry.z) || !finite(entry.angle) || !finite(entry.id)) continue;
      state.list.push({
        id: entry.id,
        type: type.id,
        x: entry.x,
        z: entry.z,
        angle: entry.angle,
        monthsDone: finite(entry.monthsDone) ? Math.max(0, Math.min(type.months, Math.round(entry.monthsDone))) : 0,
        spent: finite(entry.spent) ? Math.max(0, Math.min(type.cost, entry.spent)) : 0,
        expanded: entry.expanded === true,
      });
    }
  }
  if (Array.isArray(data.improvements)) {
    for (const entry of data.improvements) {
      if (!entry || !KINDS.has(entry.kind) || !finite(entry.id) || !finite(entry.cost) || !finite(entry.months) || entry.months < 1) continue;
      if (!Array.isArray(entry.buildings) || !entry.buildings.every(finite)) continue;
      const facility = finite(entry.facility) ? entry.facility : null;
      if (facility !== null && !state.list.some((built) => built.id === facility)) continue;
      state.improvements.push({
        id: entry.id,
        kind: entry.kind,
        label: typeof entry.label === 'string' ? entry.label : '',
        buildings: entry.buildings,
        facility,
        spot: typeof entry.spot === 'string' ? entry.spot : null,
        x: finite(entry.x) ? entry.x : 0,
        z: finite(entry.z) ? entry.z : 0,
        cost: Math.max(0, entry.cost),
        months: Math.round(entry.months),
        upkeep: finite(entry.upkeep) ? Math.max(0, entry.upkeep) : 0,
        saving: finite(entry.saving) ? Math.max(0, entry.saving) : 0,
        monthsDone: finite(entry.monthsDone) ? Math.max(0, Math.min(entry.months, Math.round(entry.monthsDone))) : 0,
        spent: finite(entry.spent) ? Math.max(0, Math.min(entry.cost, entry.spent)) : 0,
      });
    }
  }
  if (data.renovated && typeof data.renovated === 'object') {
    for (const [index, year] of Object.entries(data.renovated)) if (finite(year)) state.renovated[index] = year;
  }
  if (Array.isArray(data.expanded)) state.expanded = data.expanded.filter(finite);
  state.housingStart = finite(data.housingStart) ? data.housingStart : null;
  // A save that already has a start satisfaction measured it without the facilities' condition.
  state.conditionAware = data.conditionAware === true || !finite(data.satisfactionStart);
  if (Array.isArray(data.expandedSpots)) state.expandedSpots = data.expandedSpots.filter((id): id is string => typeof id === 'string');
  // Likewise without the playgrounds, pitches and parks of the census.
  state.spotsAware = data.spotsAware === true || !finite(data.satisfactionStart);
  const highest = Math.max(
    state.list.reduce((most, facility) => Math.max(most, facility.id), 0),
    state.improvements.reduce((most, improvement) => Math.max(most, improvement.id), 0),
  );
  state.nextId = Math.max(highest + 1, finite(data.nextId) ? data.nextId : 1);
  state.satisfactionStart = finite(data.satisfactionStart) ? data.satisfactionStart : null;
  return state;
};

/** Starts the works of a facility. @returns the new facility */
export const startWorks = (state: FacilitiesState, type: FacilityType, x: number, z: number, angle: number): Facility => {
  const facility: Facility = { id: state.nextId, type: type.id, x, z, angle, monthsDone: 0, spent: 0 };
  state.nextId += 1;
  state.list.push(facility);
  return facility;
};

/** Pulls a facility down, or stops its works: what was paid is lost. */
export const removeFacility = (state: FacilitiesState, id: number): Facility | null => {
  const facility = state.list.find((entry) => entry.id === id) ?? null;
  if (facility) {
    state.list = state.list.filter((entry) => entry.id !== id);
    state.improvements = state.improvements.filter((improvement) => improvement.facility !== id);
  }
  return facility;
};

/** Starts works on standing buildings. @returns them */
export const startImprovement = (state: FacilitiesState, works: Omit<Improvement, 'id' | 'monthsDone' | 'spent'>): Improvement => {
  const improvement: Improvement = { ...works, id: state.nextId, monthsDone: 0, spent: 0 };
  state.nextId += 1;
  state.improvements.push(improvement);
  return improvement;
};

/**
 * A month of works on every site.
 * @param year the current year: rehabilitated buildings are as good as new from it
 * @returns what was paid, what was sold, the facilities that opened and the improvements finished
 */
export const advanceMonth = (
  state: FacilitiesState,
  year: number,
): { investment: number; sales: number; opened: Facility[]; finished: Improvement[] } => {
  let investment = 0;
  let sales = 0;
  const opened: Facility[] = [];
  const finished: Improvement[] = [];
  for (const improvement of state.improvements) {
    if (isFinished(improvement)) continue;
    const payment = Math.min(improvement.cost - improvement.spent, improvement.cost / improvement.months);
    improvement.spent += payment;
    improvement.monthsDone += 1;
    investment += payment;
    if (!isFinished(improvement)) continue;
    finished.push(improvement);
    if (improvement.kind === 'expand') {
      const facility = state.list.find((entry) => entry.id === improvement.facility);
      if (facility) facility.expanded = true;
      else if (improvement.spot) state.expandedSpots.push(improvement.spot);
      else state.expanded.push(...improvement.buildings);
    } else {
      for (const index of improvement.buildings) state.renovated[index] = year;
    }
  }
  // Grants leave their mark on the homes and are done with; enlargements cost upkeep and rehabilitations save energy, every year.
  state.improvements = state.improvements.filter((improvement) => !isFinished(improvement) || improvement.kind !== 'grant');
  for (const facility of state.list) {
    if (isOpen(facility)) continue;
    const type = typeOf(facility);
    const payment = Math.min(type.cost - facility.spent, monthlyCostOf(type));
    facility.spent += payment;
    facility.monthsDone += 1;
    investment += payment;
    if (isOpen(facility)) {
      opened.push(facility);
      if ('sale' in type) sales += type.sale;
    }
  }
  return { investment, sales, opened, finished };
};
