/**
 * The town hall's works in the interface: the catalogue to pick from (the
 * Build window), the record of a facility once placed, the bar shown while
 * placing one, and the legend of the coverage layer.
 *
 * Like the finances window, each is HTML written whole when it changes, with
 * events delegated to its root.
 */

import { COVERAGE, FACILITIES, PLACEMENT } from '../config/game.config.ts';
import { isOpen, typeOf } from '../game/facilities.ts';
import type { Facility, FacilityType, FacilityTypeId } from '../game/facilities.ts';
import type { CoverageCategoryId } from '../game/coverage.ts';
import { RAMP_CSS } from '../world/coverage-layer.ts';
import { escapeHtml, formatMoney, formatNumber } from './format.ts';
import { hydrateIcons } from './icons.ts';

const byId = (id: string): HTMLElement => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Falta el nodo de interfaz #${id}`);
  return element;
};

const CATEGORY_NAMES = new Map<string, string>(COVERAGE.CATEGORIES.map((category) => [category.id, category.name]));
const CATEGORY_RADII = new Map<string, number>(COVERAGE.CATEGORIES.map((category) => [category.id, category.radius]));

export const categoryName = (id: string): string => CATEGORY_NAMES.get(id) ?? id;
export const radiusOf = (type: FacilityType): number | null => (type.category ? CATEGORY_RADII.get(type.category) ?? null : null);

const distance = (meters: number): string => (meters >= 1000 ? `${formatNumber(meters / 1000, 1)} km` : `${formatNumber(meters)} m`);

/** What a facility does, in one line. */
const effectOf = (type: FacilityType): string => {
  if (type.category) return `${categoryName(type.category)} a ${distance(radiusOf(type) ?? 0)}`;
  if ('dwellings' in type) return `${type.dwellings} viviendas · ≈ ${formatNumber(type.dwellings * PLACEMENT.RESIDENTS_PER_DWELLING)} vecinos nuevos`;
  if ('businessFloor' in type) return `${formatNumber(type.businessFloor)} m² para empresas`;
  return '';
};

/** Money the town can start works with: its cash, less what the works in progress still owe. */
export type Funds = { cash: number; committed: number };

export const createBuildWindow = (handlers: { funds: () => Funds; onChoose: (type: FacilityTypeId) => void }) => {
  const overlay = byId('build-overlay');
  const body = byId('build-body');

  const render = (): void => {
    const { cash, committed } = handlers.funds();
    const free = cash - committed;
    const cards = FACILITIES.map((type) => {
      const affordable = free >= type.cost;
      const back = 'sale' in type ? `<div><span>Se recupera al vender</span><b class="is-good">${formatMoney(type.sale)}</b></div>` : '';
      return `
        <article class="catalog__item${affordable ? '' : ' is-unaffordable'}">
          <h3><i data-icon="${type.icon}"></i>${escapeHtml(type.name)}</h3>
          <p class="catalog__hint">${escapeHtml(type.hint)}</p>
          <p class="catalog__effect">${escapeHtml(effectOf(type))}</p>
          <div class="catalog__facts">
            <div><span>Coste</span><b>${formatMoney(type.cost)}</b></div>
            <div><span>Obras</span><b>${type.months} meses</b></div>
            <div><span>Mantenimiento</span><b>${formatMoney(type.upkeep)}/año</b></div>
            ${back}
            <div><span>Parcela</span><b>${type.size[0]} × ${type.size[1]} m</b></div>
          </div>
          <button type="button" class="button" data-choose="${type.id}" ${affordable ? '' : 'disabled'}>${affordable ? 'Elegir sitio' : 'Falta dinero'}</button>
        </article>`;
    }).join('');
    body.innerHTML = `
      <div class="facts">
        <div><span>Caja</span><b class="${cash < 0 ? 'is-bad' : ''}">${formatMoney(cash)}</b></div>
        <div><span>Obras por pagar</span><b>${formatMoney(committed)}</b></div>
        <div><span>Disponible para obras</span><b class="${free < 0 ? 'is-bad' : ''}">${formatMoney(free)}</b></div>
      </div>
      <p class="window__note">Las obras se pagan mes a mes mientras duran, pero hay que tener el dinero al empezarlas: si no llega, pide un préstamo (<kbd>U</kbd>). Abiertas, cuestan su mantenimiento cada año y acercan servicios a los vecinos: un pueblo mejor atendido gana habitantes.</p>
      <div class="catalog">${cards}</div>`;
    hydrateIcons(body);
  };

  const close = (): void => {
    overlay.hidden = true;
  };

  body.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button[data-choose]');
    if (!button || button.disabled) return;
    close();
    handlers.onChoose(button.dataset.choose as FacilityTypeId);
  });
  byId('build-close').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });

  return {
    open: (): void => {
      render();
      overlay.hidden = false;
    },
    close,
    toggle: (): void => {
      if (overlay.hidden) {
        render();
        overlay.hidden = false;
      } else close();
    },
    isOpen: (): boolean => !overlay.hidden,
  };
};

/** What the record of a facility shows beyond the facility itself. */
export type WorksInfo = {
  facility: Facility;
  /** Residents its coverage reaches, if it gives any and is open. */
  residents: number | null;
};

export const createWorksCard = (handlers: { onRemove: (id: number) => void; onClose: () => void }) => {
  const panel = byId('works-panel');
  const body = byId('works-body');
  let shown: number | null = null;
  /** The demolish button asks twice. */
  let armed = false;

  const hide = (): void => {
    if (panel.hidden) return;
    panel.hidden = true;
    shown = null;
    handlers.onClose();
  };

  const render = (info: WorksInfo): void => {
    const { facility } = info;
    const type = typeOf(facility);
    const open = isOpen(facility);
    const progress = Math.min(1, facility.monthsDone / type.months);
    const effect = effectOf(type);
    body.innerHTML = `
      <h2>${escapeHtml(type.name)}</h2>
      <p class="feature__use"><i data-icon="${open ? type.icon : 'works'}"></i>${open ? 'Abierto' : 'En obras'}</p>
      ${open ? '' : `<div class="meter"><i style="width: ${Math.round(progress * 100)}%"></i></div>`}
      ${open ? '' : `<div><span>Obras</span><b>${facility.monthsDone} de ${type.months} meses</b></div>`}
      <div><span>${open ? 'Costó' : 'Pagado'}</span><b>${formatMoney(facility.spent)}${open ? '' : ` de ${formatMoney(type.cost)}`}</b></div>
      <div><span>Mantenimiento</span><b>${formatMoney(type.upkeep)}/año${open ? '' : ' al abrir'}</b></div>
      ${effect ? `<div><span>Da</span><b>${escapeHtml(effect)}</b></div>` : ''}
      ${info.residents !== null ? `<div><span>Vecinos a su alcance</span><b>≈ ${formatNumber(info.residents)}</b></div>` : ''}
      <button type="button" class="button button--quiet${armed ? ' button--danger' : ''}" data-remove="${facility.id}">
        ${armed ? (open ? '¿Seguro? Pulsa otra vez para derribarlo' : '¿Seguro? Lo pagado se pierde') : open ? 'Derribar' : 'Parar las obras'}
      </button>`;
    hydrateIcons(body);
  };

  body.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button[data-remove]');
    if (!button) return;
    if (!armed) {
      armed = true;
      button.classList.add('button--danger');
      button.textContent = '¿Seguro? Pulsa otra vez';
      return;
    }
    armed = false;
    handlers.onRemove(Number(button.dataset.remove));
    hide();
  });
  byId('works-close').addEventListener('click', hide);

  return {
    show: (info: WorksInfo): void => {
      if (shown !== info.facility.id) armed = false;
      shown = info.facility.id;
      render(info);
      panel.hidden = false;
    },
    hide,
    /** The facility whose record is open, if any. */
    shown: (): number | null => shown,
  };
};

/** The bar at the bottom while a facility is being placed. */
export const createPlacementBar = () => {
  const panel = byId('placement-panel');
  const title = byId('placement-title');
  const status = byId('placement-status');
  const hint = document.querySelector<HTMLElement>('.dock .hint');
  let last = '';

  return {
    show: (type: FacilityType): void => {
      title.textContent = `${type.name} · ${formatMoney(type.cost)} · ${type.months} meses`;
      panel.hidden = false;
      if (hint) hint.hidden = true;
    },
    /** @param problem why it cannot go there, or null */
    setStatus: (problem: string | null): void => {
      const text = problem ?? 'Aquí se puede construir';
      if (text === last) return;
      last = text;
      status.textContent = text;
      status.className = `dock__status ${problem ? 'is-bad' : 'is-good'}`;
    },
    hide: (): void => {
      panel.hidden = true;
      last = '';
      if (hint) hint.hidden = false;
    },
  };
};

/** The legend of the coverage layer. */
export const createLayerLegend = () => {
  const panel = byId('layer-panel');
  const title = byId('layer-title');
  const status = byId('layer-status');
  const ramp = byId('layer-ramp');
  ramp.style.background = RAMP_CSS;

  return {
    /**
     * @param category the category shown, or null for all of them
     * @param share residents covered (one category) or their average satisfaction (all), 0..1
     */
    show: (category: CoverageCategoryId | null, share: number): void => {
      title.textContent = category ? `Cobertura: ${categoryName(category)}` : 'Cobertura de todos los servicios';
      status.textContent = category
        ? `Llega al ${formatNumber(share * 100)} % de los vecinos`
        : `Satisfacción media de los vecinos: ${formatNumber(share * 100)} %`;
      ramp.classList.toggle('layer__ramp--binary', category !== null);
      // One category is covered or not; all of them go from none to every service near.
      const [low, high] = ramp.children;
      low.textContent = category ? 'lejos' : 'nada cerca';
      high.textContent = category ? 'cerca' : 'todo cerca';
      panel.hidden = false;
    },
    hide: (): void => {
      panel.hidden = true;
    },
  };
};
