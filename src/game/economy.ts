/**
 * Municipal finances, inspired by Spanish local finance.
 *
 * Income: IBI on the cadastral value of homes and businesses, IVTM on
 * vehicles, IAE on business activity, waste and water fees, other local
 * income, and the per-inhabitant shares of the State and of Cantabria.
 * Spending: the services the law requires by population (Ley 7/1985, art.
 * 26), each at a quality level, plus the loans.
 *
 * Accounts settle once a month at a twelfth of the yearly figures, and the
 * year closes on 31 December: fiscal by-laws approved during the year take
 * effect then, and two years in a row closed in the red end the game.
 *
 * Pure data and functions, no DOM: tools can run it in Node to balance it.
 */

import { ECONOMY } from '../config/game.config.ts';
import type { MunicipalityData } from '../shared/types.ts';

export type TaxId = keyof typeof ECONOMY.TAXES;
export type Taxes = Record<TaxId, number>;
export const TAX_IDS = Object.keys(ECONOMY.TAXES) as TaxId[];

export type ServiceId = (typeof ECONOMY.SERVICES)[number]['id'];
export type Service = (typeof ECONOMY.SERVICES)[number];
/** 0 recortado, 1 normal, 2 excelente. */
export type Quality = 0 | 1 | 2;

export const INCOME_IDS = ['ibi', 'ivtm', 'iae', 'fees', 'other', 'state', 'region'] as const;
export type IncomeId = (typeof INCOME_IDS)[number];
/** Spending lines: each service, plus the cost of debt. */
export type ExpenseId = ServiceId | 'interest' | 'amortization';

export const INCOME_LABELS: Record<IncomeId, string> = {
  ibi: 'IBI (bienes inmuebles)',
  ivtm: 'IVTM (vehículos)',
  iae: 'IAE (actividades económicas)',
  fees: 'Tasas de basura y agua',
  other: 'Plusvalías, ICIO y otros',
  state: 'Participación en tributos del Estado',
  region: 'Fondo de Cooperación de Cantabria',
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
  interest: 'Intereses de la deuda',
  amortization: 'Devolución de préstamos',
};

export const QUALITY_LABELS = ['Recortado', 'Normal', 'Excelente'];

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

/** Everything a save keeps. */
export type EconomyState = {
  cash: number;
  loans: Loan[];
  taxes: Taxes;
  /** Fiscal by-laws approved this year: they apply from 1 January. */
  pendingTaxes: Taxes | null;
  quality: Partial<Record<ServiceId, Quality>>;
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

const qualityOf = (state: EconomyState, id: ServiceId): Quality => state.quality[id] ?? 1;

/** Yearly cost of one service at a quality level. */
export const serviceCost = (service: Service, quality: Quality, profile: TownProfile, population: number): number => {
  const base = service.cost * population + (service.id === 'administration' ? ECONOMY.ADMINISTRATION_FIXED.cost * Math.min(1, population / ECONOMY.ADMINISTRATION_FIXED.fullFrom) : 0);
  return base * ECONOMY.QUALITY_COST[quality] * (service.networked ? dispersionOf(profile, population) : 1);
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
export const yearlyBudget = (state: Pick<EconomyState, 'taxes' | 'quality' | 'population' | 'otherPerResident'>, profile: TownProfile): Ledger => {
  const { taxes, population } = state;
  const businessFloor = businessFloorOf(profile, population);
  const services = activeServices(population);
  const expense: Ledger['expense'] = {};
  let feeCovered = 0;
  for (const service of services) {
    const cost = serviceCost(service, state.quality[service.id] ?? 1, profile, population);
    expense[service.id] = cost;
    if (service.fee) feeCovered += cost;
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
export const currentIncome = (state: EconomyState, profile: TownProfile): number => sumOf(yearlyBudget(state, profile).income);

/** Most the town may still borrow. */
export const borrowingRoom = (state: EconomyState, profile: TownProfile): number =>
  Math.max(0, currentIncome(state, profile) * ECONOMY.DEBT_LIMIT - debtOf(state));

/** Yearly IBI a building pays: housing by its residents, businesses by floor. */
export const ibiOf = (state: EconomyState, kind: string, floorArea: number, residents: number): number => {
  if (kind === 'commercial' || kind === 'industrial') return (floorArea * ECONOMY.BUSINESS_VALUE_PER_M2 * state.taxes.ibi) / 100;
  return (residents * ECONOMY.HOUSING_VALUE_PER_RESIDENT * state.taxes.ibi) / 100;
};

/**
 * How much the town draws (+1) or drives away (−1) residents: services
 * against what they pay. Business tax (IAE) does not weigh on residents.
 */
export const attractivenessOf = (state: EconomyState): number => {
  const services = activeServices(state.population);
  const service = services.reduce((total, { id }) => total + (qualityOf(state, id) - 1), 0) / Math.max(1, services.length);
  const burden = (['ibi', 'ivtm', 'fees'] as const).reduce((total, id) => {
    const { min, max, initial } = ECONOMY.TAXES[id];
    const value = state.taxes[id];
    return total + (value >= initial ? (value - initial) / (max - initial) : (value - initial) / (initial - min));
  }, 0) / 3;
  return Math.max(-1, Math.min(1, 0.6 * service - 0.4 * burden));
};

const initialTaxes = (): Taxes => {
  const taxes = {} as Taxes;
  for (const id of TAX_IDS) taxes[id] = ECONOMY.TAXES[id].initial;
  return taxes;
};

/** A town as the new mayor finds it: default by-laws, normal services, some savings and some debt. */
export const createEconomyState = (profile: TownProfile, population: number): EconomyState => {
  const state: EconomyState = {
    cash: 0,
    loans: [],
    taxes: initialTaxes(),
    pendingTaxes: null,
    quality: {},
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
  const quality: EconomyState['quality'] = {};
  for (const service of ECONOMY.SERVICES) {
    const value = data.quality?.[service.id];
    if (value === 0 || value === 1 || value === 2) quality[service.id] = value;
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
    quality,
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
export type MonthNews = { ledger: Ledger; balance: number; tiersCrossed: { from: number; up: boolean }[] };

/**
 * Settles the month that just ended: a twelfth of the yearly accounts, the
 * loans' instalments and the overdraft's interest; then the population moves.
 */
export const settleMonth = (state: EconomyState, profile: TownProfile): MonthNews => {
  const budget = yearlyBudget(state, profile);
  const ledger = emptyLedger();
  for (const [id, value] of Object.entries(budget.income)) ledger.income[id as IncomeId] = (value ?? 0) / 12;
  for (const [id, value] of Object.entries(budget.expense)) ledger.expense[id as ExpenseId] = (value ?? 0) / 12;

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

  const before = state.population;
  state.population = Math.max(0, before * (1 + attractivenessOf(state) * ECONOMY.MAX_MONTHLY_GROWTH));
  const tiersCrossed: MonthNews['tiersCrossed'] = [];
  for (const from of new Set(ECONOMY.SERVICES.map((service) => service.from))) {
    if (from === 0) continue;
    if (before < from && state.population >= from) tiersCrossed.push({ from, up: true });
    if (before >= from && state.population < from) tiersCrossed.push({ from, up: false });
  }
  return { ledger, balance, tiersCrossed };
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
export const borrow = (state: EconomyState, profile: TownProfile, amount: number): number => {
  const lent = Math.max(0, Math.min(amount, borrowingRoom(state, profile)));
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

  return {
    profile,
    state: (): EconomyState => state,
    /** Called whenever the accounts or the settings change. */
    onChange: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /** The yearly accounts at today's settings, debt included. */
    forecast: (taxes: Taxes = state.taxes): Ledger => {
      const ledger = yearlyBudget({ ...state, taxes }, profile);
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

    quality: (id: ServiceId): Quality => state.quality[id] ?? 1,
    setQuality: (id: ServiceId, quality: Quality): void => {
      state.quality[id] = quality;
      changed();
    },

    borrowingRoom: (): number => borrowingRoom(state, profile),
    borrow: (amount: number): number => {
      const lent = borrow(state, profile, amount);
      changed();
      return lent;
    },
    repay: (amount: number): number => {
      const repaid = repay(state, amount);
      changed();
      return repaid;
    },

    settleMonth: (): MonthNews => {
      const news = settleMonth(state, profile);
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
