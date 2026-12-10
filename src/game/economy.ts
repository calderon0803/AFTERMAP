/**
 * Municipal finances, inspired by Spanish local finance.
 *
 * Income: IBI on the cadastral value of homes and businesses, IVTM on
 * vehicles, IAE on business activity, waste and water fees, other local
 * income, and the per-inhabitant shares of the State and of Cantabria.
 * Spending: the services the law requires by population (Ley 7/1985, art.
 * 26), each run with its levers in real units (days of waste collection,
 * officers per 1,000 inhabitants...), the upkeep of the town hall's
 * facilities and its works, plus the loans.
 *
 * A service's quality follows its levers slowly: cut it and it runs down over
 * months, fund it and it takes longer still to recover. Complaints rise as it
 * falls, and residents move by the quality they get, not the one budgeted.
 *
 * Accounts settle once a month at a twelfth of the yearly figures, and the
 * year closes on 31 December: fiscal by-laws approved during the year take
 * effect then, and two years in a row closed in the red end the game.
 *
 * Pure data and functions, no DOM: tools can run it in Node to balance it.
 */

import { COVERAGE, ECONOMY } from '../config/game.config.ts';
import type { MunicipalityData } from '../shared/types.ts';

export type TaxId = keyof typeof ECONOMY.TAXES;
export type Taxes = Record<TaxId, number>;
export const TAX_IDS = Object.keys(ECONOMY.TAXES) as TaxId[];

export type ServiceId = (typeof ECONOMY.SERVICES)[number]['id'];
export type Service = (typeof ECONOMY.SERVICES)[number];

/** One decision on a service, in real units (see ECONOMY.SERVICES). */
export type LeverSpec = {
  id: string;
  name: string;
  unit: string;
  ref: number;
  min: number;
  max: number;
  step: number;
  share: number;
  weight: number;
  hint: string;
  inverse?: boolean;
  investment?: number;
  saving?: number;
};

/** How the mayor runs a service, and how well it works today (0..1, 0.5 as inherited). */
export type ServiceState = { levers: Record<string, number>; quality: number };

/** A service's levers, typed loosely: only some have `inverse`, `investment` or `saving`. */
export const leversOf = (service: Service): readonly LeverSpec[] => service.levers as readonly LeverSpec[];

export const INCOME_IDS = ['ibi', 'ivtm', 'iae', 'fees', 'other', 'state', 'region', 'sales'] as const;
export type IncomeId = (typeof INCOME_IDS)[number];
/** Spending lines: each service, the facilities and works, plus the cost of debt. */
export type ExpenseId = ServiceId | 'facilities' | 'works' | 'interest' | 'amortization';

export const INCOME_LABELS: Record<IncomeId, string> = {
  ibi: 'IBI (bienes inmuebles)',
  ivtm: 'IVTM (vehículos)',
  iae: 'IAE (actividades económicas)',
  fees: 'Tasas de basura y agua',
  other: 'Plusvalías, ICIO y otros',
  state: 'Participación en tributos del Estado',
  region: 'Fondo de Cooperación de Cantabria',
  sales: 'Venta de viviendas y parcelas',
};

export const TAX_LABELS: Record<TaxId, { name: string; hint: string; unit: string }> = {
  ibi: { name: 'IBI urbano', hint: 'Tipo sobre el valor catastral de viviendas, comercios e industria.', unit: '%' },
  ivtm: { name: 'Impuesto de vehículos', hint: 'Coeficiente sobre la tarifa mínima del Estado.', unit: '×' },
  iae: { name: 'Impuesto de actividades económicas', hint: 'Coeficiente sobre las empresas: no lo pagan los vecinos.', unit: '×' },
  fees: { name: 'Tasas de basura y agua', hint: 'Qué parte del coste de recogida, tratamiento, agua y alcantarillado pagan los recibos.', unit: '%' },
};

export const SERVICE_LABELS: Record<ServiceId, string> = {
  administration: 'Administración general',
  lighting: 'Alumbrado público',
  cemetery: 'Cementerio',
  collection: 'Recogida de residuos',
  cleaning: 'Limpieza viaria',
  water: 'Abastecimiento de agua',
  sewer: 'Alcantarillado',
  roads: 'Pavimentación y vías públicas',
  culture: 'Cultura y fiestas',
  police: 'Policía local',
  parks: 'Parques públicos',
  library: 'Biblioteca',
  treatment: 'Tratamiento de residuos',
  social: 'Servicios sociales',
  civil_protection: 'Protección civil',
  fire: 'Extinción de incendios',
  sports: 'Instalaciones deportivas',
  transport: 'Transporte urbano',
  environment: 'Medio ambiente urbano',
};

export const EXPENSE_LABELS: Record<ExpenseId, string> = {
  ...SERVICE_LABELS,
  facilities: 'Mantenimiento de equipamientos',
  works: 'Obras e inversiones',
  interest: 'Intereses de la deuda',
  amortization: 'Devolución de préstamos',
};

export type Ledger = { income: Partial<Record<IncomeId, number>>; expense: Partial<Record<ExpenseId, number>> };
export type Loan = { principal: number; rate: number; months: number };

export type YearReport = {
  year: number;
  ledger: Ledger;
  cashStart: number;
  cashEnd: number;
  /** New loans taken during the year: cash that is not income. */
  borrowed: number;
  debtEnd: number;
  populationStart: number;
  populationEnd: number;
};

/** What the census says about the town that the accounts need (fixed during the game). */
export type TownProfile = {
  /** Floor of shops, offices and industry, m². */
  businessFloor: number;
  /** Area of the municipality, km². */
  area: number;
};

/**
 * What the town hall's facilities do to the accounts (src/game/facilities.ts),
 * worked out by the game whenever they change.
 */
export type FacilityEffects = {
  /** Yearly upkeep of the open ones. */
  upkeep: number;
  /** Floor for business the industrial estates add, m². */
  businessFloor: number;
  /** Residents' satisfaction now minus when the mayor took office. */
  satisfactionGain: number;
  /** What the works in progress will cost in the next twelve months. */
  plannedWorks: number;
  /** Heating and power the rehabilitated municipal buildings save a year: off the town hall's running costs. */
  energySaving: number;
};

export const NO_FACILITY_EFFECTS: FacilityEffects = { upkeep: 0, businessFloor: 0, satisfactionGain: 0, plannedWorks: 0, energySaving: 0 };

/** Everything a save keeps. */
export type EconomyState = {
  cash: number;
  loans: Loan[];
  taxes: Taxes;
  /** Fiscal by-laws approved this year: they apply from 1 January. */
  pendingTaxes: Taxes | null;
  /** Services run differently from how they were inherited (levers at `ref`, quality 0.5). */
  services: Partial<Record<ServiceId, ServiceState>>;
  population: number;
  /** "Other income" per inhabitant, fixed when taking office. */
  otherPerResident: number;
  /** The year so far, and the last month settled. */
  year: Ledger;
  lastMonth: Ledger | null;
  yearStartCash: number;
  yearStartPopulation: number;
  /** New loans taken this year. */
  yearBorrowed: number;
  /** Years closed in the red, one after another. */
  redYears: number;
  reports: YearReport[];
};

/** Year reports a save keeps. */
const ECONOMY_REPORTS_KEPT = 8;

const emptyLedger = (): Ledger => ({ income: {}, expense: {} });

export const sumOf = (lines: Partial<Record<string, number>>): number => Object.values(lines).reduce<number>((total, value) => total + (value ?? 0), 0);

export const townProfile = (data: MunicipalityData): TownProfile => {
  const business = new Set(['commercial', 'industrial'].map((kind) => data.kinds.indexOf(kind)));
  const { buildings } = data;
  let businessFloor = 0;
  for (let i = 0; i < buildings.ids.length; i += 1) {
    if (business.has(buildings.kind[i])) businessFloor += buildings.floor?.[i] ?? buildings.area[i] * buildings.levels[i];
  }
  return { businessFloor, area: Math.max(0.01, areaOf(data.boundary.outers) - areaOf(data.boundary.inners)) };
};

/** Total area of flat rings, km². */
const areaOf = (rings: number[][]): number => {
  let total = 0;
  for (const ring of rings) {
    let twice = 0;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) twice += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
    total += Math.abs(twice) / 2;
  }
  return total / 1e6;
};

/** Services the law requires at this population. */
export const activeServices = (population: number): Service[] => ECONOMY.SERVICES.filter((service) => population >= service.from);

/** How much more networked services cost because the town is spread out. */
export const dispersionOf = (profile: TownProfile, population: number): number => {
  const density = Math.max(1, population) / profile.area;
  const [low, high] = ECONOMY.DISPERSION_RANGE;
  return Math.min(high, Math.max(low, (ECONOMY.DISPERSION_REFERENCE / density) ** ECONOMY.DISPERSION_EXPONENT));
};

const businessFloorOf = (profile: TownProfile, population: number): number => {
  const [least, most] = ECONOMY.BUSINESS_FLOOR_PER_RESIDENT;
  return Math.min(population * most, Math.max(population * least, profile.businessFloor));
};

const stateShare = (population: number): number => {
  let perResident = 0;
  for (const tier of ECONOMY.STATE_SHARE) if (population >= tier.from) perResident = tier.perResident;
  return perResident * population;
};

/** Where a lever stands: the mayor's value, or the inherited one. */
export const leverValue = (levers: Record<string, number> | undefined, lever: LeverSpec): number => levers?.[lever.id] ?? lever.ref;

/** A lever against what the town inherited: above 1 is more service (fewer minutes, for inverse ones). */
const ratioOf = (lever: LeverSpec, value: number): number => {
  if (lever.inverse) return value > 0 ? lever.ref / value : 10;
  return value / lever.ref;
};

/** The quality one lever alone gives, 0..1: diminishing returns on the ratio. */
export const leverQuality = (lever: LeverSpec, value: number): number => {
  const ratio = ratioOf(lever, value);
  if (ratio <= 0) return 0;
  return Math.min(1, Math.max(0, 0.5 + ECONOMY.SERVICE_QUALITY.RESPONSE * Math.log(ratio)));
};

/** The quality a service heads towards with these levers, 0..1. */
export const targetQualityOf = (service: Service, levers: Record<string, number> | undefined): number => {
  let total = 0;
  let weights = 0;
  for (const lever of leversOf(service)) {
    total += lever.weight * leverQuality(lever, leverValue(levers, lever));
    weights += lever.weight;
  }
  return weights > 0 ? total / weights : 0.5;
};

/** How well a service works today, 0..1. */
export const qualityOf = (state: Pick<EconomyState, 'services'>, id: ServiceId): number => state.services[id]?.quality ?? 0.5;

/** Complaints a month about a service at this quality. */
export const complaintsOf = (population: number, quality: number): number =>
  (population / 1000) * ECONOMY.SERVICE_QUALITY.COMPLAINTS * (1 - quality) ** 2;

/** Cost against the inherited one: the levers' shares in proportion, the rest fixed, less what investments save. */
const costFactorOf = (service: Service, levers: Record<string, number> | undefined): number => {
  let factor = 1;
  let saving = 1;
  for (const lever of leversOf(service)) {
    const value = leverValue(levers, lever);
    factor += lever.share * (ratioOf(lever, value) - 1);
    if (lever.saving) saving *= (1 - (lever.saving * value) / 100) / (1 - (lever.saving * lever.ref) / 100);
  }
  return Math.max(0, factor) * saving;
};

/** Yearly cost of one service run with these levers. */
export const serviceCost = (service: Service, levers: Record<string, number> | undefined, profile: TownProfile, population: number): number => {
  const base = service.cost * population + (service.id === 'administration' ? ECONOMY.ADMINISTRATION_FIXED.cost * Math.min(1, population / ECONOMY.ADMINISTRATION_FIXED.fullFrom) : 0);
  return base * costFactorOf(service, levers) * (service.networked ? dispersionOf(profile, population) : 1);
};

/** One-off cost of raising an investment lever (LED lamps), €. */
export const investmentCost = (service: Service, lever: LeverSpec, from: number, to: number, profile: TownProfile, population: number): number =>
  Math.max(0, to - from) * (lever.investment ?? 0) * population * (service.networked ? dispersionOf(profile, population) : 1);

/** A lever's value kept inside its range and on its step. */
export const snapLever = (lever: LeverSpec, value: number): number => {
  const snapped = lever.min + Math.round((value - lever.min) / lever.step) * lever.step;
  return Math.min(lever.max, Math.max(lever.min, Number(snapped.toFixed(4))));
};

/**
 * Every running lever of a service scaled from the inherited values: more
 * service above 1, less below (investments untouched). For tools and old saves.
 */
export const scaledLevers = (service: Service, factor: number): Record<string, number> => {
  const levers: Record<string, number> = {};
  for (const lever of leversOf(service)) {
    if (lever.investment) continue;
    levers[lever.id] = snapLever(lever, lever.inverse ? lever.ref / factor : lever.ref * factor);
  }
  return levers;
};

/** Monthly instalment of a loan (French system: fixed instalments). */
export const instalmentOf = (loan: Loan): number => {
  if (loan.months <= 0) return 0;
  const monthly = loan.rate / 12;
  if (monthly === 0) return loan.principal / loan.months;
  return (loan.principal * monthly) / (1 - (1 + monthly) ** -loan.months);
};

export const debtOf = (state: EconomyState): number => state.loans.reduce((total, loan) => total + loan.principal, 0);

/**
 * The year's accounts at today's population and settings, before debt: what
 * a month settles twelve times over, and what the budget window shows.
 */
export const yearlyBudget = (
  state: Pick<EconomyState, 'taxes' | 'services' | 'population' | 'otherPerResident'>,
  profile: TownProfile,
  effects: FacilityEffects = NO_FACILITY_EFFECTS,
): Ledger => {
  const { taxes, population } = state;
  const businessFloor = businessFloorOf(profile, population) + effects.businessFloor;
  const services = activeServices(population);
  const expense: Ledger['expense'] = {};
  let feeCovered = 0;
  for (const service of services) {
    const cost = serviceCost(service, state.services[service.id]?.levers, profile, population);
    expense[service.id] = cost;
    if (service.fee) feeCovered += cost;
  }
  if (effects.upkeep > 0) expense.facilities = effects.upkeep;
  if (effects.energySaving > 0 && expense.administration !== undefined) {
    expense.administration = Math.max(0, expense.administration - effects.energySaving);
  }
  const cadastral = population * ECONOMY.HOUSING_VALUE_PER_RESIDENT + businessFloor * ECONOMY.BUSINESS_VALUE_PER_M2;
  return {
    income: {
      ibi: (cadastral * taxes.ibi) / 100,
      ivtm: population * ECONOMY.VEHICLES_PER_RESIDENT * ECONOMY.IVTM_BASE * taxes.ivtm,
      iae: businessFloor * ECONOMY.IAE_PER_M2 * taxes.iae,
      fees: (feeCovered * taxes.fees) / 100,
      other: population * state.otherPerResident,
      state: stateShare(population),
      region: population * ECONOMY.REGIONAL_SHARE,
    },
    expense,
  };
};

/** Yearly current income: the base of the legal debt limit. */
export const currentIncome = (state: EconomyState, profile: TownProfile, effects: FacilityEffects = NO_FACILITY_EFFECTS): number =>
  sumOf(yearlyBudget(state, profile, effects).income);

/** Most the town may still borrow. */
export const borrowingRoom = (state: EconomyState, profile: TownProfile, effects: FacilityEffects = NO_FACILITY_EFFECTS): number =>
  Math.max(0, currentIncome(state, profile, effects) * ECONOMY.DEBT_LIMIT - debtOf(state));

/** Yearly IBI a building pays: housing by its residents, businesses by floor. */
export const ibiOf = (state: EconomyState, kind: string, floorArea: number, residents: number): number => {
  if (kind === 'commercial' || kind === 'industrial') return (floorArea * ECONOMY.BUSINESS_VALUE_PER_M2 * state.taxes.ibi) / 100;
  return (residents * ECONOMY.HOUSING_VALUE_PER_RESIDENT * state.taxes.ibi) / 100;
};

/**
 * How much the town draws (+1) or drives away (−1) residents: how well the
 * services work today and the facilities near home, against what they pay. Business tax (IAE) does not
 * weigh on residents.
 * @param satisfactionGain residents' satisfaction now minus when the mayor took office
 */
export const attractivenessOf = (state: EconomyState, satisfactionGain = 0): number => {
  const services = activeServices(state.population);
  const service = services.reduce((total, { id }) => total + (qualityOf(state, id) - 0.5) * 2, 0) / Math.max(1, services.length);
  const burden = (['ibi', 'ivtm', 'fees'] as const).reduce((total, id) => {
    const { min, max, initial } = ECONOMY.TAXES[id];
    const value = state.taxes[id];
    return total + (value >= initial ? (value - initial) / (max - initial) : (value - initial) / (initial - min));
  }, 0) / 3;
  return Math.max(-1, Math.min(1, 0.6 * service - 0.4 * burden + COVERAGE.ATTRACTIVENESS_WEIGHT * satisfactionGain));
};

const initialTaxes = (): Taxes => {
  const taxes = {} as Taxes;
  for (const id of TAX_IDS) taxes[id] = ECONOMY.TAXES[id].initial;
  return taxes;
};

/** A town as the new mayor finds it: default by-laws, services as they were run, some savings and some debt. */
export const createEconomyState = (profile: TownProfile, population: number): EconomyState => {
  const state: EconomyState = {
    cash: 0,
    loans: [],
    taxes: initialTaxes(),
    pendingTaxes: null,
    services: {},
    population,
    otherPerResident: 0,
    year: emptyLedger(),
    lastMonth: null,
    yearStartCash: 0,
    yearStartPopulation: population,
    yearBorrowed: 0,
    redYears: 0,
    reports: [],
  };
  const budget = yearlyBudget(state, profile);
  const income = sumOf(budget.income);
  state.cash = Math.round(income * ECONOMY.START_CASH);
  state.yearStartCash = state.cash;
  // A loan already part repaid by the previous council.
  const loan: Loan = { principal: Math.round(income * ECONOMY.START_DEBT), rate: ECONOMY.LOAN_RATE, months: Math.round(ECONOMY.LOAN_YEARS * 12 * 0.7) };
  state.loans.push(loan);
  // Other income closes the inherited budget with a small surplus.
  const spending = sumOf(budget.expense) + instalmentOf(loan) * 12;
  const surplus = ECONOMY.START_SURPLUS;
  const other = (spending - income * (1 - surplus)) / (1 - surplus);
  const [least, most] = ECONOMY.OTHER_INCOME;
  state.otherPerResident = Math.min(most, Math.max(least, other / Math.max(1, population)));
  state.cash = Math.round(currentIncome(state, profile) * ECONOMY.START_CASH);
  state.yearStartCash = state.cash;
  return state;
};

const finite = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

/** A saved economy, checked field by field; anything broken falls back to a fresh start. */
export const restoreEconomyState = (saved: unknown, profile: TownProfile, population: number): EconomyState => {
  const fresh = createEconomyState(profile, population);
  if (!saved || typeof saved !== 'object') return fresh;
  const data = saved as Partial<EconomyState>;
  const clampTaxes = (taxes: unknown): Taxes => {
    const result = initialTaxes();
    if (taxes && typeof taxes === 'object') {
      for (const id of TAX_IDS) {
        const { min, max } = ECONOMY.TAXES[id];
        result[id] = Math.min(max, Math.max(min, finite((taxes as Taxes)[id], result[id])));
      }
    }
    return result;
  };
  const services: EconomyState['services'] = {};
  // Saves from before the levers kept a level per service: 0 cut, 1 normal, 2 excellent.
  const oldLevels = (saved as { quality?: Partial<Record<ServiceId, unknown>> }).quality;
  for (const service of ECONOMY.SERVICES) {
    const entry = data.services?.[service.id];
    if (entry && typeof entry === 'object') {
      const levers: Record<string, number> = {};
      for (const lever of leversOf(service)) {
        const value = (entry.levers as Record<string, unknown> | undefined)?.[lever.id];
        if (typeof value === 'number' && Number.isFinite(value)) levers[lever.id] = snapLever(lever, value);
      }
      services[service.id] = { levers, quality: Math.min(1, Math.max(0, finite(entry.quality, targetQualityOf(service, levers)))) };
      continue;
    }
    const level = oldLevels?.[service.id];
    if (level === 0 || level === 2) {
      const levers = scaledLevers(service, level === 0 ? 0.75 : 1.3);
      services[service.id] = { levers, quality: targetQualityOf(service, levers) };
    }
  }
  const loans = Array.isArray(data.loans)
    ? data.loans
        .filter((loan) => loan && finite(loan.principal, 0) > 0 && finite(loan.months, 0) > 0)
        .map((loan) => ({ principal: loan.principal, rate: finite(loan.rate, ECONOMY.LOAN_RATE), months: Math.round(loan.months) }))
    : fresh.loans;
  const ledger = (value: unknown): Ledger =>
    value && typeof value === 'object' && 'income' in value && 'expense' in value ? (value as Ledger) : emptyLedger();
  return {
    cash: finite(data.cash, fresh.cash),
    loans,
    taxes: clampTaxes(data.taxes),
    pendingTaxes: data.pendingTaxes ? clampTaxes(data.pendingTaxes) : null,
    services,
    population: Math.max(0, finite(data.population, population)),
    otherPerResident: finite(data.otherPerResident, fresh.otherPerResident),
    year: ledger(data.year),
    lastMonth: data.lastMonth ? ledger(data.lastMonth) : null,
    yearStartCash: finite(data.yearStartCash, fresh.cash),
    yearStartPopulation: finite(data.yearStartPopulation, population),
    yearBorrowed: Math.max(0, finite(data.yearBorrowed, 0)),
    redYears: Math.max(0, Math.round(finite(data.redYears, 0))),
    reports: Array.isArray(data.reports) ? data.reports.slice(-ECONOMY_REPORTS_KEPT) : [],
  };
};

const add = <K extends string>(target: Partial<Record<K, number>>, key: K, value: number): void => {
  target[key] = (target[key] ?? 0) + value;
};

/** What a month brought that the town hall should hear about. */
export type MonthNews = {
  ledger: Ledger;
  balance: number;
  tiersCrossed: { from: number; up: boolean }[];
  /** Services that fell below ECONOMY.SERVICE_QUALITY.WARN_BELOW this month, and those back above it. */
  failing: ServiceId[];
  recovered: ServiceId[];
};

/** Each service's quality one month closer to what its levers give. */
const driftQuality = (state: EconomyState): Pick<MonthNews, 'failing' | 'recovered'> => {
  const failing: ServiceId[] = [];
  const recovered: ServiceId[] = [];
  for (const service of activeServices(state.population)) {
    const entry = state.services[service.id];
    const before = entry?.quality ?? 0.5;
    const target = targetQualityOf(service, entry?.levers);
    if (Math.abs(target - before) < 1e-6) continue;
    const rate = target < before ? ECONOMY.SERVICE_QUALITY.FALL : ECONOMY.SERVICE_QUALITY.RISE;
    const after = before + (target - before) * rate;
    state.services[service.id] = { levers: entry?.levers ?? {}, quality: after };
    if (before >= ECONOMY.SERVICE_QUALITY.WARN_BELOW && after < ECONOMY.SERVICE_QUALITY.WARN_BELOW) failing.push(service.id);
    if (before < ECONOMY.SERVICE_QUALITY.WARN_BELOW && after >= ECONOMY.SERVICE_QUALITY.WARN_BELOW) recovered.push(service.id);
  }
  return { failing, recovered };
};

/**
 * Settles the month that just ended: a twelfth of the yearly accounts, the
 * works paid and the homes and plots sold this month, the loans' instalments
 * and the overdraft's interest; then the population moves.
 */
export const settleMonth = (
  state: EconomyState,
  profile: TownProfile,
  effects: FacilityEffects = NO_FACILITY_EFFECTS,
  works: { investment: number; sales: number } = { investment: 0, sales: 0 },
): MonthNews => {
  const budget = yearlyBudget(state, profile, effects);
  const ledger = emptyLedger();
  for (const [id, value] of Object.entries(budget.income)) ledger.income[id as IncomeId] = (value ?? 0) / 12;
  for (const [id, value] of Object.entries(budget.expense)) ledger.expense[id as ExpenseId] = (value ?? 0) / 12;
  if (works.investment > 0) ledger.expense.works = works.investment;
  if (works.sales > 0) ledger.income.sales = works.sales;

  let interest = 0;
  let amortization = 0;
  for (const loan of state.loans) {
    const instalment = instalmentOf(loan);
    const loanInterest = (loan.principal * loan.rate) / 12;
    const repaid = Math.min(loan.principal, instalment - loanInterest);
    interest += loanInterest;
    amortization += repaid;
    loan.principal -= repaid;
    loan.months -= 1;
  }
  state.loans = state.loans.filter((loan) => loan.months > 0 && loan.principal > 0.5);
  if (state.cash < 0) interest += (-state.cash * ECONOMY.OVERDRAFT_RATE) / 12;
  if (interest > 0) ledger.expense.interest = interest;
  if (amortization > 0) ledger.expense.amortization = amortization;

  const balance = sumOf(ledger.income) - sumOf(ledger.expense);
  state.cash += balance;
  for (const [id, value] of Object.entries(ledger.income)) add(state.year.income, id as IncomeId, value ?? 0);
  for (const [id, value] of Object.entries(ledger.expense)) add(state.year.expense, id as ExpenseId, value ?? 0);
  state.lastMonth = ledger;

  const { failing, recovered } = driftQuality(state);
  const before = state.population;
  state.population = Math.max(0, before * (1 + attractivenessOf(state, effects.satisfactionGain) * ECONOMY.MAX_MONTHLY_GROWTH));
  const tiersCrossed: MonthNews['tiersCrossed'] = [];
  for (const from of new Set(ECONOMY.SERVICES.map((service) => service.from))) {
    if (from === 0) continue;
    if (before < from && state.population >= from) tiersCrossed.push({ from, up: true });
    if (before >= from && state.population < from) tiersCrossed.push({ from, up: false });
  }
  return { ledger, balance, tiersCrossed, failing, recovered };
};

/**
 * Closes the year on 31 December, after December is settled: writes its
 * report, puts the new by-laws in force and counts years in the red.
 * @param year the year being closed
 */
export const closeYear = (state: EconomyState, year: number): { report: YearReport; bankrupt: boolean } => {
  const report: YearReport = {
    year,
    ledger: state.year,
    cashStart: state.yearStartCash,
    cashEnd: state.cash,
    borrowed: state.yearBorrowed,
    debtEnd: debtOf(state),
    populationStart: state.yearStartPopulation,
    populationEnd: state.population,
  };
  state.reports = [...state.reports, report].slice(-ECONOMY_REPORTS_KEPT);
  state.year = emptyLedger();
  state.yearStartCash = state.cash;
  state.yearStartPopulation = state.population;
  state.yearBorrowed = 0;
  if (state.pendingTaxes) {
    state.taxes = state.pendingTaxes;
    state.pendingTaxes = null;
  }
  state.redYears = state.cash < 0 ? state.redYears + 1 : 0;
  return { report, bankrupt: state.redYears >= ECONOMY.BANKRUPT_YEARS };
};

/** Takes a new loan, within the legal limit. @returns the amount actually lent */
export const borrow = (state: EconomyState, profile: TownProfile, amount: number, effects: FacilityEffects = NO_FACILITY_EFFECTS): number => {
  const lent = Math.max(0, Math.min(amount, borrowingRoom(state, profile, effects)));
  if (lent <= 0) return 0;
  state.loans.push({ principal: lent, rate: ECONOMY.LOAN_RATE, months: ECONOMY.LOAN_YEARS * 12 });
  state.cash += lent;
  state.yearBorrowed += lent;
  return lent;
};

/** Repays debt early from the bank balance, oldest loans first. @returns the amount repaid */
export const repay = (state: EconomyState, amount: number): number => {
  let left = Math.max(0, Math.min(amount, state.cash, debtOf(state)));
  const repaid = left;
  for (const loan of state.loans) {
    const part = Math.min(loan.principal, left);
    loan.principal -= part;
    left -= part;
  }
  state.loans = state.loans.filter((loan) => loan.principal > 0.5);
  state.cash -= repaid;
  add(state.year.expense, 'amortization', repaid);
  return repaid;
};

/** The budget for the next twelve months of debt: interest and repayments at today's loans. */
export const yearlyDebtService = (state: EconomyState): { interest: number; amortization: number } => {
  let interest = 0;
  let amortization = 0;
  for (const loan of state.loans) {
    const months = Math.min(12, loan.months);
    const paid = instalmentOf(loan) * months;
    const loanInterest = Math.min(paid, loan.principal * loan.rate * (months / 12));
    interest += loanInterest;
    amortization += Math.min(loan.principal, paid - loanInterest);
  }
  if (state.cash < 0) interest += -state.cash * ECONOMY.OVERDRAFT_RATE;
  return { interest, amortization };
};

/** The finances of the governed town: its state and the decisions the mayor takes on it. */
export const createTreasury = (profile: TownProfile, state: EconomyState) => {
  const listeners = new Set<() => void>();
  const changed = (): void => {
    for (const listener of listeners) listener();
  };
  let effects = NO_FACILITY_EFFECTS;

  return {
    profile,
    state: (): EconomyState => state,
    /** Called whenever the accounts or the settings change. */
    onChange: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /** What the facilities do to the accounts, from now on. */
    setFacilityEffects: (next: FacilityEffects): void => {
      effects = next;
      changed();
    },
    facilityEffects: (): FacilityEffects => effects,
    /** How much the town draws or drives away residents now (−1..1). */
    attractiveness: (): number => attractivenessOf(state, effects.satisfactionGain),
    /** New residents moving in (protected housing). */
    addResidents: (count: number): void => {
      state.population += Math.max(0, count);
      changed();
    },

    /** The yearly accounts at today's settings, debt and planned works included. */
    forecast: (taxes: Taxes = state.taxes): Ledger => {
      const ledger = yearlyBudget({ ...state, taxes }, profile, effects);
      if (effects.plannedWorks > 0) ledger.expense.works = effects.plannedWorks;
      const debt = yearlyDebtService(state);
      if (debt.interest > 0) ledger.expense.interest = debt.interest;
      if (debt.amortization > 0) ledger.expense.amortization = debt.amortization;
      return ledger;
    },

    /** The by-laws for next year: taxes as they will be from 1 January. */
    nextTaxes: (): Taxes => state.pendingTaxes ?? state.taxes,
    setTax: (id: TaxId, value: number): void => {
      const { min, max } = ECONOMY.TAXES[id];
      const next = { ...(state.pendingTaxes ?? state.taxes), [id]: Math.min(max, Math.max(min, value)) };
      state.pendingTaxes = TAX_IDS.every((tax) => Math.abs(next[tax] - state.taxes[tax]) < 1e-9) ? null : next;
      changed();
    },
    discardTaxes: (): void => {
      state.pendingTaxes = null;
      changed();
    },

    /** How a service is run and how well it works: its levers, today's quality, where it heads, complaints a month. */
    service: (id: ServiceId): { levers: Record<string, number>; quality: number; target: number; complaints: number } => {
      const service = ECONOMY.SERVICES.find((entry) => entry.id === id) as Service;
      const entry = state.services[id];
      const levers: Record<string, number> = {};
      for (const lever of leversOf(service)) levers[lever.id] = leverValue(entry?.levers, lever);
      const quality = entry?.quality ?? 0.5;
      return { levers, quality, target: targetQualityOf(service, entry?.levers), complaints: complaintsOf(state.population, quality) };
    },
    /** Moves a running lever; its cost changes this month, its quality over the next ones. */
    setLever: (id: ServiceId, leverId: string, value: number): void => {
      const service = ECONOMY.SERVICES.find((entry) => entry.id === id) as Service;
      const lever = leversOf(service).find((entry) => entry.id === leverId);
      if (!lever || lever.investment) return;
      const entry = state.services[id] ?? { levers: {}, quality: 0.5 };
      entry.levers = { ...entry.levers, [lever.id]: snapLever(lever, value) };
      state.services[id] = entry;
      changed();
    },
    /** What raising an investment lever to `value` costs now, €. */
    investmentCost: (id: ServiceId, leverId: string, value: number): number => {
      const service = ECONOMY.SERVICES.find((entry) => entry.id === id) as Service;
      const lever = leversOf(service).find((entry) => entry.id === leverId);
      if (!lever) return 0;
      return investmentCost(service, lever, leverValue(state.services[id]?.levers, lever), snapLever(lever, value), profile, state.population);
    },
    /**
     * Raises an investment lever, paid at once from the bank as works.
     * @returns false when the money is not there (or nothing to raise)
     */
    invest: (id: ServiceId, leverId: string, value: number): boolean => {
      const service = ECONOMY.SERVICES.find((entry) => entry.id === id) as Service;
      const lever = leversOf(service).find((entry) => entry.id === leverId);
      if (!lever?.investment) return false;
      const entry = state.services[id] ?? { levers: {}, quality: 0.5 };
      const from = leverValue(entry.levers, lever);
      const to = snapLever(lever, value);
      const cost = investmentCost(service, lever, from, to, profile, state.population);
      if (to <= from || cost > state.cash) return false;
      state.cash -= cost;
      add(state.year.expense, 'works', cost);
      entry.levers = { ...entry.levers, [lever.id]: to };
      state.services[id] = entry;
      changed();
      return true;
    },

    borrowingRoom: (): number => borrowingRoom(state, profile, effects),
    borrow: (amount: number): number => {
      const lent = borrow(state, profile, amount, effects);
      changed();
      return lent;
    },
    repay: (amount: number): number => {
      const repaid = repay(state, amount);
      changed();
      return repaid;
    },

    /** @param works what the works cost and brought this month (src/game/facilities.ts) */
    settleMonth: (works: { investment: number; sales: number } = { investment: 0, sales: 0 }): MonthNews => {
      const news = settleMonth(state, profile, effects, works);
      changed();
      return news;
    },
    closeYear: (year: number): { report: YearReport; bankrupt: boolean } => {
      const result = closeYear(state, year);
      changed();
      return result;
    },
  };
};

export type Treasury = ReturnType<typeof createTreasury>;
