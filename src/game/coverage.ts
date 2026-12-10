/**
 * Coverage: which homes have each kind of service near enough.
 *
 * A home is covered by a category (COVERAGE.CATEGORIES) when one of its
 * facilities lies within the category's radius: the public services the
 * census found (schools, health centres, sports halls...) and the facilities
 * the town hall has opened. Its satisfaction is the weighted share of the
 * categories it has; the town's is the average over its residents.
 *
 * Brute force over homes × sites of each category: a few thousand homes and
 * a few dozen sites take milliseconds, and it only runs when a facility opens
 * or closes.
 */

import { COVERAGE } from '../config/game.config.ts';
import type { MunicipalityData } from '../shared/types.ts';

export type CoverageCategory = (typeof COVERAGE.CATEGORIES)[number];
export type CoverageCategoryId = CoverageCategory['id'];

export const CATEGORY_IDS = COVERAGE.CATEGORIES.map((category) => category.id) as CoverageCategoryId[];

/** A place that serves a category. */
export type Site = { x: number; z: number; category: CoverageCategoryId };

export type CoverageResult = {
  /** Per census building: a bit per category it is covered by (bit i = CATEGORY_IDS[i]). */
  covered: Uint16Array;
  /** Residents' average satisfaction, 0..1. */
  satisfaction: number;
  /** Share of the residents each category covers, 0..1. */
  shares: Record<CoverageCategoryId, number>;
};

const TOTAL_WEIGHT = COVERAGE.CATEGORIES.reduce((total, category) => total + category.weight, 0);

/** Satisfaction of a home from its coverage bits, 0..1. */
export const satisfactionOf = (bits: number): number => {
  let score = 0;
  COVERAGE.CATEGORIES.forEach((category, index) => {
    if (bits & (1 << index)) score += category.weight;
  });
  return score / TOTAL_WEIGHT;
};

/** The public services of the census, as sites. */
export const censusSites = (data: MunicipalityData): Site[] => {
  const byFacility = new Map<string, CoverageCategoryId>();
  for (const category of COVERAGE.CATEGORIES) for (const facility of category.census) byFacility.set(facility, category.id);
  const sites: Site[] = [];
  for (const [index, facility] of data.buildings.facilities) {
    const category = byFacility.get(facility);
    if (category) sites.push({ x: data.buildings.x[index], z: data.buildings.z[index], category });
  }
  return sites;
};

/**
 * @param residentsOf inhabitants of a census building (0 if nobody lives there)
 */
export const computeCoverage = (data: MunicipalityData, residentsOf: (index: number) => number, sites: Site[]): CoverageResult => {
  const { x, z } = data.buildings;
  const count = x.length;
  const covered = new Uint16Array(count);
  const shares = {} as Record<CoverageCategoryId, number>;
  let residentsTotal = 0;
  const residents = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    residents[i] = residentsOf(i);
    residentsTotal += residents[i];
  }

  COVERAGE.CATEGORIES.forEach((category, bit) => {
    const own = sites.filter((site) => site.category === category.id);
    const radius2 = category.radius * category.radius;
    let served = 0;
    if (own.length > 0) {
      for (let i = 0; i < count; i += 1) {
        for (const site of own) {
          const dx = site.x - x[i];
          const dz = site.z - z[i];
          if (dx * dx + dz * dz <= radius2) {
            covered[i] |= 1 << bit;
            served += residents[i];
            break;
          }
        }
      }
    }
    shares[category.id] = residentsTotal > 0 ? served / residentsTotal : 0;
  });

  let satisfaction = 0;
  for (let i = 0; i < count; i += 1) if (residents[i] > 0) satisfaction += residents[i] * satisfactionOf(covered[i]);
  return { covered, satisfaction: residentsTotal > 0 ? satisfaction / residentsTotal : 0, shares };
};
