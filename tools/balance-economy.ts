/**
 * Balances the municipal economy: plays every municipality of the generated
 * world for a term and a half with one fixed policy, and prints how each one
 * ends. Runs the game's own src/game/economy.ts, so what it shows is what
 * players get.
 *
 *   npm run balance                        # defaults, every municipality
 *   npm run balance -- --policy cheap      # taxes at the legal minimum
 *   npm run balance -- --policy lux --min 5000
 *
 * Policies: default, cheap (lowest taxes), max (highest taxes), lux
 * (every service lever 30 % up), cut (every service lever 25 % down).
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { ECONOMY } from '../src/config/game.config.ts';
import {
  attractivenessOf,
  closeYear,
  createEconomyState,
  debtOf,
  dispersionOf,
  scaledLevers,
  settleMonth,
  sumOf,
  townProfile,
  yearlyBudget,
} from '../src/game/economy.ts';
import type { EconomyState, TaxId } from '../src/game/economy.ts';
import type { MunicipalityData } from '../src/shared/types.ts';

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
};

const policy = argument('policy', 'default');
const minPopulation = Number(argument('min', '0'));
const YEARS = 4;

const POLICIES: Record<string, (state: EconomyState) => void> = {
  default: () => {},
  cheap: (state) => {
    for (const id of Object.keys(ECONOMY.TAXES) as TaxId[]) state.taxes[id] = ECONOMY.TAXES[id].min;
  },
  max: (state) => {
    for (const id of Object.keys(ECONOMY.TAXES) as TaxId[]) state.taxes[id] = ECONOMY.TAXES[id].max;
  },
  // The levers move now; the quality follows month by month, as in the game.
  lux: (state) => {
    for (const service of ECONOMY.SERVICES) state.services[service.id] = { levers: scaledLevers(service, 1.3), quality: 0.5 };
  },
  cut: (state) => {
    for (const service of ECONOMY.SERVICES) state.services[service.id] = { levers: scaledLevers(service, 0.75), quality: 0.5 };
  },
};
const apply = POLICIES[policy];
if (!apply) throw new Error(`Política desconocida: ${policy} (${Object.keys(POLICIES).join(', ')})`);

const directory = join(import.meta.dirname, '..', 'public', 'world', 'municipalities');
const towns = readdirSync(directory)
  .map((file) => JSON.parse(readFileSync(join(directory, file), 'utf8')) as MunicipalityData)
  .filter((town) => town.population >= minPopulation)
  .sort((a, b) => b.population - a.population);

const money = (value: number): string => (value / 1e6).toFixed(1).padStart(7);
console.log(`política: ${policy} · ${YEARS} años y medio desde junio de 2027 · importes en M€`);
console.log('municipio                 habitantes  ing/hab gas/hab  margen  disp.  caja0  caja fin  deuda  habit. fin  atract.');
let bankrupt = 0;
for (const town of towns) {
  const profile = townProfile(town);
  const state = createEconomyState(profile, town.population);
  apply(state);
  const budget = yearlyBudget(state, profile);
  const income = sumOf(budget.income);
  const expense = sumOf(budget.expense);
  const startCash = state.cash;
  let ended = false;
  for (let year = 2027; year <= 2027 + YEARS && !ended; year += 1) {
    for (let month = year === 2027 ? 6 : 1; month <= 12; month += 1) settleMonth(state, profile);
    ended = closeYear(state, year).bankrupt;
  }
  if (ended) bankrupt += 1;
  console.log(
    [
      town.name.slice(0, 24).padEnd(24),
      String(town.population).padStart(11),
      (income / town.population).toFixed(0).padStart(8),
      (expense / town.population).toFixed(0).padStart(7),
      `${(((income - expense) / income) * 100).toFixed(1)}%`.padStart(7),
      dispersionOf(profile, town.population).toFixed(2).padStart(5),
      money(startCash),
      money(state.cash).padStart(9),
      money(debtOf(state)),
      String(Math.round(state.population)).padStart(11),
      attractivenessOf(state).toFixed(2).padStart(8),
      ended ? ' QUIEBRA' : '',
    ].join(' '),
  );
}
console.log(`${towns.length} municipios, ${bankrupt} en quiebra (margen: antes de la deuda)`);
