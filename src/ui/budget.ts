/**
 * The town hall's finances window: summary, taxes, services and debt, in
 * tabs. It pauses the game while open, like the controls sheet.
 *
 * Rebuilt from the treasury whenever it changes, never per frame: the content
 * is a few dozen rows. All text written as markup is ours (labels and
 * numbers), never text from the map data.
 */

import { ECONOMY } from '../config/game.config.ts';
import {
  EXPENSE_LABELS,
  INCOME_IDS,
  INCOME_LABELS,
  SERVICE_LABELS,
  TAX_IDS,
  TAX_LABELS,
  activeServices,
  debtOf,
  instalmentOf,
  leversOf,
  serviceCost,
  sumOf,
} from '../game/economy.ts';
import type { ExpenseId, Ledger, ServiceId, TaxId, Treasury, YearReport } from '../game/economy.ts';
import { formatLever, formatMoney, formatNumber } from './format.ts';
import { hydrateIcons } from './icons.ts';

export type BudgetTab = 'summary' | 'taxes' | 'services' | 'debt';

const byId = (id: string): HTMLElement => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Falta el nodo de interfaz #${id}`);
  return element;
};

/** A tax value as the by-laws write it: "0,65 %", "×1,4". */
const taxValue = (id: TaxId, value: number): string => {
  const { step } = ECONOMY.TAXES[id];
  const digits = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return TAX_LABELS[id].unit === '%' ? `${formatNumber(value, digits)} %` : `×${formatNumber(value, digits)}`;
};

const tone = (value: number): string => (value < 0 ? 'is-bad' : value > 0 ? 'is-good' : '');

/** How residents feel about the town, in words, with the yearly change it brings. */
export const attractivenessText = (value: number, population: number): string => {
  const yearly = population * ((1 + value * ECONOMY.MAX_MONTHLY_GROWTH) ** 12 - 1);
  const people = formatNumber(Math.abs(yearly));
  if (Math.abs(yearly) < 1) return 'La población se mantiene estable.';
  return yearly > 0 ? `Atrae vecinos: unos ${people} más al año.` : `Pierde vecinos: unos ${people} menos al año.`;
};

const ledgerRows = (forecast: Ledger, actual: Ledger | null): string => {
  const rows: string[] = [];
  const cell = (value: number | undefined): string => `<td>${value === undefined ? '—' : formatMoney(value)}</td>`;
  rows.push(`<tr class="ledger__group"><th>Ingresos</th><td></td>${actual ? '<td></td>' : ''}</tr>`);
  for (const id of INCOME_IDS) {
    rows.push(`<tr><th>${INCOME_LABELS[id]}</th>${cell(forecast.income[id])}${actual ? cell(actual.income[id] ?? 0) : ''}</tr>`);
  }
  rows.push(`<tr class="ledger__total"><th>Total ingresos</th>${cell(sumOf(forecast.income))}${actual ? cell(sumOf(actual.income)) : ''}</tr>`);
  rows.push(`<tr class="ledger__group"><th>Gastos</th><td></td>${actual ? '<td></td>' : ''}</tr>`);
  const expenseIds = Object.keys(forecast.expense) as ExpenseId[];
  for (const id of Object.keys(actual?.expense ?? {}) as ExpenseId[]) if (!expenseIds.includes(id)) expenseIds.push(id);
  const debtLines = new Set<ExpenseId>(['interest', 'amortization']);
  expenseIds.sort((a, b) => Number(debtLines.has(a)) - Number(debtLines.has(b)) || (forecast.expense[b] ?? 0) - (forecast.expense[a] ?? 0));
  for (const id of expenseIds) {
    rows.push(`<tr><th>${EXPENSE_LABELS[id]}</th>${cell(forecast.expense[id] ?? 0)}${actual ? cell(actual.expense[id] ?? 0) : ''}</tr>`);
  }
  rows.push(`<tr class="ledger__total"><th>Total gastos</th>${cell(sumOf(forecast.expense))}${actual ? cell(sumOf(actual.expense)) : ''}</tr>`);
  const result = sumOf(forecast.income) - sumOf(forecast.expense);
  const actualResult = actual ? sumOf(actual.income) - sumOf(actual.expense) : 0;
  rows.push(
    `<tr class="ledger__result"><th>Resultado</th><td class="${tone(result)}">${formatMoney(result, true)}</td>${
      actual ? `<td class="${tone(actualResult)}">${formatMoney(actualResult, true)}</td>` : ''
    }</tr>`,
  );
  return rows.join('');
};

/** The year's closing, for the report window and the final summary. */
export const reportHtml = (report: YearReport): string => {
  const income = sumOf(report.ledger.income);
  const expense = sumOf(report.ledger.expense);
  const result = income - expense;
  const people = report.populationEnd - report.populationStart;
  return `
    <p class="report__verdict ${tone(result)}">${result >= 0 ? 'Superávit' : 'Déficit'} de ${formatMoney(Math.abs(result))}</p>
    <div class="facts">
      <div><span>Ingresos</span><b>${formatMoney(income)}</b></div>
      <div><span>Gastos</span><b>${formatMoney(expense)}</b></div>
      <div><span>Caja</span><b>${formatMoney(report.cashStart)} → <em class="${tone(report.cashEnd)}">${formatMoney(report.cashEnd)}</em></b></div>
      ${report.borrowed > 0 ? `<div><span>Préstamos recibidos</span><b>${formatMoney(report.borrowed)}</b></div>` : ''}
      <div><span>Deuda viva</span><b>${formatMoney(report.debtEnd)}</b></div>
      <div><span>Habitantes</span><b>${formatNumber(report.populationStart)} → ${formatNumber(report.populationEnd)} <em class="${tone(people)}">(${people >= 0 ? '+' : '−'}${formatNumber(Math.abs(people))})</em></b></div>
    </div>
    <table class="ledger"><thead><tr><th></th><td>${report.year}</td></tr></thead><tbody>${ledgerRows(report.ledger, null)}</tbody></table>`;
};

export const createBudgetWindow = (treasury: Treasury, context: { year: () => number }) => {
  const overlay = byId('budget-overlay');
  const body = byId('budget-body');
  const tabs = [...overlay.querySelectorAll<HTMLButtonElement>('.tabs__tab')];
  let current: BudgetTab = 'summary';
  /** Amounts chosen on the debt tab, kept across rebuilds. */
  let loanAmount = 0;
  let repayAmount = 0;
  /** Services unfolded on the services tab, and how far each investment slider is pulled. */
  const openServices = new Set<string>();
  const investTargets: Record<string, number> = {};

  const summary = (): string => {
    const state = treasury.state();
    const forecast = treasury.forecast();
    const result = sumOf(forecast.income) - sumOf(forecast.expense);
    const attractiveness = treasury.attractiveness();
    return `
      <div class="facts facts--wide">
        <div><span>Caja</span><b class="${tone(state.cash)}">${formatMoney(state.cash)}</b></div>
        <div><span>Deuda viva</span><b>${formatMoney(debtOf(state))}</b></div>
        <div><span>Resultado previsto al año</span><b class="${tone(result)}">${formatMoney(result, true)}</b></div>
        <div><span>Habitantes</span><b>${formatNumber(state.population)}</b></div>
      </div>
      <p class="window__note">${attractivenessText(attractiveness, state.population)} Los vecinos comparan la calidad de los servicios y los equipamientos cerca de casa con lo que pagan de IBI, vehículos y tasas.</p>
      ${state.redYears > 0 ? `<p class="window__warning">El año pasado cerró con la caja en negativo. Si este también, el Gobierno de Cantabria intervendrá el ayuntamiento.</p>` : ''}
      ${state.cash < 0 ? `<p class="window__warning">La caja está en negativo: el banco cobra un ${formatNumber(ECONOMY.OVERDRAFT_RATE * 100, 0)} % anual por el descubierto.</p>` : ''}
      <table class="ledger">
        <thead><tr><th></th><td>Previsión anual</td><td>${context.year()} hasta hoy</td></tr></thead>
        <tbody>${ledgerRows(forecast, state.year)}</tbody>
      </table>`;
  };

  const taxes = (): string => {
    const state = treasury.state();
    const next = treasury.nextTaxes();
    const now = treasury.forecast(state.taxes);
    const then = treasury.forecast(next);
    const rows = TAX_IDS.map((id) => {
      const { min, max, step } = ECONOMY.TAXES[id];
      const incomeId = id === 'fees' ? 'fees' : id;
      const yieldNow = now.income[incomeId] ?? 0;
      const yieldThen = then.income[incomeId] ?? 0;
      const pending = Math.abs(next[id] - state.taxes[id]) > 1e-9;
      return `
        <div class="setting">
          <div class="setting__head">
            <b>${TAX_LABELS[id].name}</b>
            <output class="setting__value" id="tax-value-${id}">${taxValue(id, next[id])}</output>
          </div>
          <input type="range" data-tax="${id}" min="${min}" max="${max}" step="${step}" value="${next[id]}" aria-label="${TAX_LABELS[id].name}" />
          <p class="setting__hint">${TAX_LABELS[id].hint}</p>
          <p class="setting__hint">En vigor: <b>${taxValue(id, state.taxes[id])}</b> · recauda ${formatMoney(yieldNow)} al año${
            pending ? ` · <em class="${tone(yieldThen - yieldNow)}">desde enero ${formatMoney(yieldThen)} (${formatMoney(yieldThen - yieldNow, true)})</em>` : ''
          }</p>
        </div>`;
    }).join('');
    return `
      <p class="window__note">Las ordenanzas fiscales que apruebes entran en vigor el <b>1 de enero de ${context.year() + 1}</b>. Unos impuestos altos espantan vecinos; unos bajos dejan sin dinero los servicios.</p>
      ${rows}
      ${state.pendingTaxes ? '<button type="button" class="button button--quiet" data-action="discard-taxes">Mantener los impuestos actuales</button>' : ''}`;
  };

  /** A lever's value as the town hall writes it: "6 días/semana", "1,6 por 1.000 hab.". */
  const leverText = formatLever;
  const percent = (quality: number): string => `${formatNumber(quality * 100)} %`;
  /** Ends a phrase with one full stop, even after an abbreviation ("hab."). */
  const sentence = (text: string): string => (text.endsWith('.') ? text : `${text}.`);

  const services = (): string => {
    const state = treasury.state();
    const active = activeServices(state.population);
    let total = 0;
    let complaints = 0;
    const rows = active
      .map((service) => {
        const id = service.id as ServiceId;
        const now = treasury.service(id);
        const cost = serviceCost(service, now.levers, treasury.profile, state.population);
        total += cost;
        complaints += now.complaints;
        const heading = now.target - now.quality;
        const trend =
          Math.abs(heading) < 0.01
            ? ''
            : `<em class="${tone(heading)}">${heading > 0 ? '↑' : '↓'} va hacia ${percent(now.target)}</em>`;
        const levers = leversOf(service)
          .map((lever) => {
            const value = now.levers[lever.id];
            const key = `${id}-${lever.id}`;
            if (lever.investment && value >= lever.max) {
              return `
                <div class="setting">
                  <div class="setting__head"><b>${lever.name}</b><output class="setting__value">${leverText(lever, value)}</output></div>
                  <p class="setting__hint">${lever.hint} Ya no queda nada por cambiar.</p>
                </div>`;
            }
            if (lever.investment) {
              const target = Math.max(value, investTargets[key] ?? value);
              const price = treasury.investmentCost(id, lever.id, target);
              return `
                <div class="setting">
                  <div class="setting__head"><b>${lever.name}</b><output class="setting__value" id="lever-value-${key}">${leverText(lever, target)}</output></div>
                  <input type="range" data-invest="${id}" data-lever="${lever.id}" min="${value}" max="${lever.max}" step="${lever.step}" value="${target}" aria-label="${lever.name}" />
                  <p class="setting__hint">${lever.hint} Hoy: <b>${sentence(leverText(lever, value))}</b></p>
                  <p class="setting__hint" id="lever-price-${key}">${price > 0 ? `Cuesta ${formatMoney(price)} de una vez (obras); luego el servicio sale más barato.` : 'Elige hasta dónde llegar.'}</p>
                  <button type="button" class="button" data-action="invest" data-service="${id}" data-lever="${lever.id}" ${price <= 0 || price > state.cash ? 'disabled' : ''}>${price > state.cash ? 'No hay dinero en caja' : 'Invertir'}</button>
                </div>`;
            }
            return `
              <div class="setting">
                <div class="setting__head"><b>${lever.name}</b><output class="setting__value" id="lever-value-${key}">${leverText(lever, value)}</output></div>
                <input type="range" data-service="${id}" data-lever="${lever.id}" min="${lever.min}" max="${lever.max}" step="${lever.step}" value="${value}" aria-label="${lever.name}" />
                <p class="setting__hint">${lever.hint} Al llegar: ${sentence(leverText(lever, lever.ref))}</p>
              </div>`;
          })
          .join('');
        return `
          <details class="service" data-service-id="${id}" ${openServices.has(id) ? 'open' : ''}>
            <summary>
              <span class="service__name">${SERVICE_LABELS[id]}</span>
              <span class="service__quality" title="Calidad hoy · hacia dónde va con lo que gastas">
                <span class="quality"><i style="width:${(now.quality * 100).toFixed(1)}%"></i><b style="left:${(now.target * 100).toFixed(1)}%"></b></span>
                ${percent(now.quality)}
              </span>
              <b class="service__cost">${formatMoney(cost)}</b>
            </summary>
            <p class="service__state">Calidad ${percent(now.quality)} ${trend} · ≈ ${formatNumber(now.complaints)} quejas al mes</p>
            ${levers}
          </details>`;
      })
      .join('');
    const upcoming = ECONOMY.SERVICES.filter((service) => service.from > state.population);
    const tiers = [...new Set(upcoming.map((service) => service.from))];
    const later = tiers
      .map((from) => `<p class="setting__hint">Desde ${formatNumber(from)} habitantes la ley exige además: ${upcoming.filter((service) => service.from === from).map((service) => SERVICE_LABELS[service.id as ServiceId].toLowerCase()).join(', ')}.</p>`)
      .join('');
    return `
      <p class="window__note">Los servicios que la ley obliga a prestar a un municipio de tu tamaño. Abre cada uno para decidir cómo se presta. <b>El gasto cambia este mes; la calidad, poco a poco</b>: un servicio recortado se deteriora en unos meses y recuperarlo lleva más. Las quejas avisan antes de que los vecinos se vayan.</p>
      <div class="services">${rows}</div>
      <p class="services__total">Total al año: <b>${formatMoney(total)}</b> · ${formatMoney(total / Math.max(1, state.population))} por habitante · ≈ ${formatNumber(complaints)} quejas al mes</p>
      ${later}`;
  };

  const debt = (): string => {
    const state = treasury.state();
    const owed = debtOf(state);
    const room = treasury.borrowingRoom();
    const limit = owed + room;
    const step = Math.max(10000, 10 ** Math.floor(Math.log10(Math.max(1, limit / 20))));
    const maxLoan = Math.floor(room / step) * step;
    const maxRepay = Math.floor(Math.max(0, Math.min(state.cash, owed)) / step) * step;
    loanAmount = Math.min(loanAmount || Math.min(maxLoan, step * 10), maxLoan);
    repayAmount = Math.min(repayAmount || Math.min(maxRepay, step * 10), maxRepay);
    const loanInstalment = instalmentOf({ principal: loanAmount, rate: ECONOMY.LOAN_RATE, months: ECONOMY.LOAN_YEARS * 12 });
    const loans = state.loans
      .map((loan) => `<tr><th>${formatNumber(loan.rate * 100, 1)} % · quedan ${formatNumber(Math.ceil(loan.months / 12))} años</th><td>${formatMoney(loan.principal)}</td><td>${formatMoney(instalmentOf(loan))}/mes</td></tr>`)
      .join('');
    return `
      <div class="facts facts--wide">
        <div><span>Deuda viva</span><b>${formatMoney(owed)}</b></div>
        <div><span>Límite legal</span><b>${formatMoney(limit)}</b></div>
        <div><span>Aún puedes pedir</span><b>${formatMoney(room)}</b></div>
        <div><span>Caja</span><b class="${tone(state.cash)}">${formatMoney(state.cash)}</b></div>
      </div>
      <div class="meter" title="Deuda sobre el límite legal"><i style="width:${Math.min(100, (owed / Math.max(1, limit)) * 100).toFixed(1)}%"></i></div>
      <p class="window__note">La ley limita la deuda al ${formatNumber(ECONOMY.DEBT_LIMIT * 100)} % de los ingresos corrientes de un año. Los préstamos se devuelven en cuotas mensuales fijas.</p>
      ${loans ? `<table class="ledger"><thead><tr><th>Préstamos</th><td>Pendiente</td><td>Cuota</td></tr></thead><tbody>${loans}</tbody></table>` : '<p class="setting__hint">El ayuntamiento no debe nada.</p>'}
      <div class="setting">
        <div class="setting__head"><b>Pedir un préstamo</b><output class="setting__value" id="loan-value">${formatMoney(loanAmount)}</output></div>
        <input type="range" data-amount="loan" min="0" max="${maxLoan}" step="${step}" value="${loanAmount}" ${maxLoan <= 0 ? 'disabled' : ''} aria-label="Importe del préstamo" />
        <p class="setting__hint" id="loan-hint">A ${ECONOMY.LOAN_YEARS} años al ${formatNumber(ECONOMY.LOAN_RATE * 100, 1)} %: ${formatMoney(loanInstalment)} al mes.</p>
        <button type="button" class="button" data-action="borrow" ${maxLoan <= 0 ? 'disabled' : ''}>Pedir el préstamo</button>
      </div>
      <div class="setting">
        <div class="setting__head"><b>Amortizar deuda</b><output class="setting__value" id="repay-value">${formatMoney(repayAmount)}</output></div>
        <input type="range" data-amount="repay" min="0" max="${maxRepay}" step="${step}" value="${repayAmount}" ${maxRepay <= 0 ? 'disabled' : ''} aria-label="Importe a amortizar" />
        <p class="setting__hint">Devuelve deuda con dinero de la caja: ahorra intereses y baja las cuotas.</p>
        <button type="button" class="button button--quiet" data-action="repay" ${maxRepay <= 0 ? 'disabled' : ''}>Amortizar</button>
      </div>`;
  };

  const RENDER: Record<BudgetTab, () => string> = { summary, taxes, services, debt };

  const render = (): void => {
    if (overlay.hidden) return;
    const scroll = body.scrollTop;
    body.innerHTML = RENDER[current]();
    hydrateIcons(body);
    body.scrollTop = scroll;
    for (const tab of tabs) {
      const active = tab.dataset.tab === current;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
    }
  };

  treasury.onChange(render);

  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      current = tab.dataset.tab as BudgetTab;
      body.scrollTop = 0;
      render();
    });
  }
  byId('budget-close').addEventListener('click', () => {
    overlay.hidden = true;
  });

  body.addEventListener('input', (event) => {
    const input = event.target as HTMLInputElement;
    const tax = input.dataset.tax as TaxId | undefined;
    if (tax) byId(`tax-value-${tax}`).textContent = taxValue(tax, Number(input.value));
    const leverOf = (id: string | undefined) =>
      leversOf(ECONOMY.SERVICES.find((service) => service.id === id) ?? ECONOMY.SERVICES[0]).find((lever) => lever.id === input.dataset.lever);
    if (input.dataset.service && input.dataset.lever) {
      const lever = leverOf(input.dataset.service);
      if (lever) byId(`lever-value-${input.dataset.service}-${lever.id}`).textContent = leverText(lever, Number(input.value));
    }
    if (input.dataset.invest && input.dataset.lever) {
      const lever = leverOf(input.dataset.invest);
      const key = `${input.dataset.invest}-${input.dataset.lever}`;
      investTargets[key] = Number(input.value);
      if (lever) byId(`lever-value-${key}`).textContent = leverText(lever, Number(input.value));
      const price = treasury.investmentCost(input.dataset.invest as ServiceId, input.dataset.lever, Number(input.value));
      byId(`lever-price-${key}`).textContent = price > 0 ? `Cuesta ${formatMoney(price)} de una vez (obras); luego el servicio sale más barato.` : 'Elige hasta dónde llegar.';
      const button = body.querySelector<HTMLButtonElement>(`[data-action="invest"][data-service="${input.dataset.invest}"][data-lever="${input.dataset.lever}"]`);
      if (button) {
        button.disabled = price <= 0 || price > treasury.state().cash;
        button.textContent = price > treasury.state().cash ? 'No hay dinero en caja' : 'Invertir';
      }
    }
    if (input.dataset.amount === 'loan') {
      loanAmount = Number(input.value);
      byId('loan-value').textContent = formatMoney(loanAmount);
      const instalment = instalmentOf({ principal: loanAmount, rate: ECONOMY.LOAN_RATE, months: ECONOMY.LOAN_YEARS * 12 });
      byId('loan-hint').textContent = `A ${ECONOMY.LOAN_YEARS} años al ${formatNumber(ECONOMY.LOAN_RATE * 100, 1)} %: ${formatMoney(instalment)} al mes.`;
    }
    if (input.dataset.amount === 'repay') {
      repayAmount = Number(input.value);
      byId('repay-value').textContent = formatMoney(repayAmount);
    }
  });
  body.addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement;
    const tax = input.dataset.tax as TaxId | undefined;
    if (tax) treasury.setTax(tax, Number(input.value));
    if (input.dataset.service && input.dataset.lever) treasury.setLever(input.dataset.service as ServiceId, input.dataset.lever, Number(input.value));
  });
  // Unfolded services stay unfolded when the tab is rebuilt.
  body.addEventListener(
    'toggle',
    (event) => {
      const details = event.target as HTMLElement;
      const id = details.dataset?.serviceId;
      if (!id) return;
      if ((details as HTMLDetailsElement).open) openServices.add(id);
      else openServices.delete(id);
    },
    true,
  );
  body.addEventListener('click', (event) => {
    const target = (event.target as Element | null)?.closest<HTMLElement>('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    if (action === 'invest' && target.dataset.service && target.dataset.lever) {
      const key = `${target.dataset.service}-${target.dataset.lever}`;
      if (treasury.invest(target.dataset.service as ServiceId, target.dataset.lever, investTargets[key] ?? 0)) delete investTargets[key];
      return;
    }
    if (action === 'discard-taxes') treasury.discardTaxes();
    if (action === 'borrow' && loanAmount > 0) {
      treasury.borrow(loanAmount);
      loanAmount = 0;
      render();
    }
    if (action === 'repay' && repayAmount > 0) {
      treasury.repay(repayAmount);
      repayAmount = 0;
      render();
    }
  });

  return {
    /**
     * Opens on a tab, or closes if that tab is already showing.
     * @param tab omitted: toggles on the last tab used
     */
    toggle: (tab?: BudgetTab): void => {
      if (!overlay.hidden && (tab === undefined || tab === current)) {
        overlay.hidden = true;
        return;
      }
      if (tab) current = tab;
      overlay.hidden = false;
      body.scrollTop = 0;
      render();
    },
    close: (): void => {
      overlay.hidden = true;
    },
    /** Opens the Services tab with one service unfolded and in view. */
    showService: (id: ServiceId): void => {
      current = 'services';
      openServices.add(id);
      overlay.hidden = false;
      render();
      body.querySelector(`[data-service-id="${id}"]`)?.scrollIntoView({ block: 'start' });
    },
    isOpen: (): boolean => !overlay.hidden,
  };
};

export type BudgetWindow = ReturnType<typeof createBudgetWindow>;
