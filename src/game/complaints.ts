/**
 * The complaints box: letters from residents about the services.
 *
 * The register counts complaints by the hundred (complaintsOf); the box holds
 * a readable sample of them. Each month brings a few letters, more the worse
 * the services work (ECONOMY.LETTERS). Each is about one service, chosen by
 * how many complaints it draws, and about its worst lever: the bin that
 * overflows when collection is cut, the bus that never comes. It is signed by
 * a resident of a real home, picked by its residents, so the player can go
 * and look at the street it comes from.
 */

import { ECONOMY } from '../config/game.config.ts';
import { formatLever, formatNumber } from '../ui/format.ts';
import { FIRST_NAMES, LETTER_ENDINGS, LETTER_TEXTS, SURNAMES } from './complaint-texts.ts';
import {
  activeServices,
  complaintsOf,
  leverQuality,
  leversOf,
  leverValue,
  qualityOf,
  SERVICE_LABELS,
  type EconomyState,
  type ServiceId,
} from './economy.ts';
import type { MunicipalityState } from './municipality.ts';

export type Letter = {
  id: number;
  /** Game days since taking office when it arrived. */
  day: number;
  service: ServiceId;
  /** Census index of the home it comes from. */
  building: number;
  author: string;
  /** "cerca de la Iglesia de la Virgen Grande", "a 1,2 km al norte del ayuntamiento". */
  place: string;
  text: string;
  /** The service's quality when it was written, 0..1. */
  quality: number;
  read: boolean;
};

export type LettersState = { next: number; list: Letter[] };

export const createLettersState = (): LettersState => ({ next: 1, list: [] });

/** A saved box, checked: anything malformed is dropped. */
export const restoreLettersState = (saved: unknown): LettersState => {
  const state = createLettersState();
  if (!saved || typeof saved !== 'object') return state;
  const { next, list } = saved as Partial<LettersState>;
  if (!Array.isArray(list)) return state;
  const known = new Set<string>(ECONOMY.SERVICES.map((service) => service.id));
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const letter = entry as Letter;
    if (
      typeof letter.id === 'number' && typeof letter.day === 'number' && known.has(letter.service) &&
      typeof letter.building === 'number' && typeof letter.author === 'string' && typeof letter.place === 'string' &&
      typeof letter.text === 'string' && typeof letter.quality === 'number'
    ) {
      state.list.push({ ...letter, read: letter.read === true });
    }
  }
  state.list = state.list.slice(-ECONOMY.LETTERS.KEEP);
  state.next = Math.max(typeof next === 'number' ? next : 1, ...state.list.map((letter) => letter.id + 1));
  return state;
};

export const unreadOf = (state: LettersState): number => state.list.reduce((total, letter) => total + (letter.read ? 0 : 1), 0);

const pick = <T>(items: readonly T[], random: () => number): T => items[Math.floor(random() * items.length) % items.length];

/** An index into weights, in proportion to them; -1 if all are zero. */
const pickWeighted = (weights: readonly number[], random: () => number): number => {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total <= 0) return -1;
  let left = random() * total;
  for (let i = 0; i < weights.length; i += 1) {
    left -= weights[i];
    if (left < 0) return i;
  }
  return weights.length - 1;
};

const COMPASS = ['al este', 'al noreste', 'al norte', 'al noroeste', 'al oeste', 'al suroeste', 'al sur', 'al sureste'];

/**
 * Writes the letters of a month into the box.
 * @returns the letters that arrived
 */
export const createPostbox = (municipality: MunicipalityState, random: () => number = Math.random) => {
  const { buildings } = municipality.data;
  const named = buildings.names.map(([index, name]) => ({ index, name }));
  const townhall = municipality.townhall();

  // Homes by residents: who writes is picked by where people live.
  const homes: number[] = [];
  const cumulative: number[] = [];
  let housed = 0;
  for (let i = 0; i < buildings.ids.length; i += 1) {
    const residents = municipality.residentsAt(i);
    if (residents <= 0) continue;
    housed += residents;
    homes.push(i);
    cumulative.push(housed);
  }

  const pickHome = (): number => {
    if (homes.length === 0) return -1;
    const target = random() * housed;
    let low = 0;
    let high = cumulative.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (cumulative[middle] > target) high = middle;
      else low = middle + 1;
    }
    return homes[low];
  };

  const placeOf = (index: number): string => {
    const x = buildings.x[index];
    const z = buildings.z[index];
    let best: { name: string; distance: number } | null = null;
    for (const entry of named) {
      if (entry.index === index) continue;
      const distance = Math.hypot(buildings.x[entry.index] - x, buildings.z[entry.index] - z);
      if (distance <= ECONOMY.LETTERS.NEAR_NAMED && (!best || distance < best.distance)) best = { name: entry.name, distance };
    }
    if (best) return `cerca de ${best.name}`;
    const dx = x - townhall.x;
    const north = townhall.z - z;
    const distance = Math.hypot(dx, north);
    if (distance < 200) return 'junto al ayuntamiento';
    const sector = Math.round(Math.atan2(north, dx) / (Math.PI / 4));
    const away = distance >= 1000 ? `${formatNumber(distance / 1000, 1)} km` : `${formatNumber(Math.round(distance / 50) * 50)} m`;
    return `a ${away} ${COMPASS[(sector + 8) % 8]} del ayuntamiento`;
  };

  /** What the letter is about: the service's worst lever, more likely the worse it is. */
  const textOf = (id: ServiceId, state: EconomyState, quality: number): string => {
    const service = ECONOMY.SERVICES.find((entry) => entry.id === id)!;
    const levers = leversOf(service);
    const values = levers.map((lever) => leverValue(state.services[id]?.levers, lever));
    const chosen = pickWeighted(levers.map((lever, i) => lever.weight * (1.05 - leverQuality(lever, values[i]))), random);
    const lever = levers[Math.max(0, chosen)];
    const value = values[Math.max(0, chosen)];
    const worse = lever.inverse ? value > lever.ref : value < lever.ref;
    const texts = (LETTER_TEXTS[id][lever.id] ?? []).filter((text) => worse || !text.includes('{v}'));
    const body = texts.length > 0 ? pick(texts, random).replace('{v}', formatLever(lever, value)) : `${SERVICE_LABELS[id]} no funciona como debería.`;
    const ending = pick(quality < ECONOMY.SERVICE_QUALITY.WARN_BELOW ? LETTER_ENDINGS.angry : LETTER_ENDINGS.polite, random);
    return `${body} ${ending}`;
  };

  return (letters: LettersState, state: EconomyState, day: number): Letter[] => {
    const services = activeServices(state.population);
    const perThousand = services.map((service) => complaintsOf(1000, qualityOf(state, service.id)));
    const expected = Math.min(
      ECONOMY.LETTERS.MAX_PER_MONTH,
      perThousand.reduce((sum, value) => sum + value, 0) * ECONOMY.LETTERS.PER_COMPLAINT_RATE,
    );
    const focus = services.map((service) => (1 - qualityOf(state, service.id)) ** ECONOMY.LETTERS.FOCUS);
    // Rounded at random, so 2.4 letters a month are 2 most months and 3 some.
    const count = Math.floor(expected) + (random() < expected - Math.floor(expected) ? 1 : 0);
    const arrived: Letter[] = [];
    for (let n = 0; n < count; n += 1) {
      const chosen = pickWeighted(focus, random);
      const home = pickHome();
      if (chosen < 0 || home < 0) break;
      const id = services[chosen].id;
      const quality = qualityOf(state, id);
      arrived.push({
        id: letters.next,
        day,
        service: id,
        building: home,
        author: `${pick(FIRST_NAMES, random)} ${pick(SURNAMES, random)}`,
        place: placeOf(home),
        text: textOf(id, state, quality),
        quality,
        read: false,
      });
      letters.next += 1;
    }
    letters.list.push(...arrived);
    if (letters.list.length > ECONOMY.LETTERS.KEEP) letters.list.splice(0, letters.list.length - ECONOMY.LETTERS.KEEP);
    return arrived;
  };
};
