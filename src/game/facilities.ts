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
};

/** Everything a save keeps. */
export type FacilitiesState = {
  list: Facility[];
  nextId: number;
  /** Satisfaction (0..1) when the mayor took office: growth answers to the change. */
  satisfactionStart: number | null;
};

const TYPES = new Map<string, FacilityType>(FACILITIES.map((type) => [type.id, type]));

export const facilityType = (id: string): FacilityType | null => TYPES.get(id) ?? null;

/** The type of a facility of the list, which restore() guarantees exists. */
export const typeOf = (facility: Facility): FacilityType => TYPES.get(facility.type) as FacilityType;

export const isOpen = (facility: Facility): boolean => facility.monthsDone >= typeOf(facility).months;

/** What a month of works costs. */
export const monthlyCostOf = (type: FacilityType): number => type.cost / type.months;

/** Money still owed to the works in progress. */
export const committedOf = (state: FacilitiesState): number =>
  state.list.reduce((total, facility) => total + (isOpen(facility) ? 0 : typeOf(facility).cost - facility.spent), 0);

/** Yearly upkeep of the open facilities. */
export const upkeepOf = (state: FacilitiesState): number =>
  state.list.reduce((total, facility) => total + (isOpen(facility) ? typeOf(facility).upkeep : 0), 0);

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
  }, 0);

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

export const createFacilitiesState = (): FacilitiesState => ({ list: [], nextId: 1, satisfactionStart: null });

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
      });
    }
  }
  const highest = state.list.reduce((most, facility) => Math.max(most, facility.id), 0);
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
  if (facility) state.list = state.list.filter((entry) => entry.id !== id);
  return facility;
};

/**
 * A month of works on every site.
 * @returns what was paid, what was sold, and the facilities that opened
 */
export const advanceMonth = (state: FacilitiesState): { investment: number; sales: number; opened: Facility[] } => {
  let investment = 0;
  let sales = 0;
  const opened: Facility[] = [];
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
  return { investment, sales, opened };
};
