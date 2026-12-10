/**
 * The complaints window (K): what the register counts per service, and the
 * residents' letters to read, each with the way to its home on the map and to
 * the service it is about.
 */

import { ECONOMY } from '../config/game.config.ts';
import { shortDateOf } from '../game/calendar.ts';
import { unreadOf, type Letter, type LettersState } from '../game/complaints.ts';
import { activeServices, complaintsOf, qualityOf, SERVICE_LABELS, type EconomyState, type ServiceId } from '../game/economy.ts';
import { escapeHtml, formatNumber } from './format.ts';
import { hydrateIcons } from './icons.ts';

const byId = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;

/** Services shown in the ranking at the top. */
const RANKED = 5;

export const createLettersWindow = (handlers: {
  letters: () => LettersState;
  economy: () => EconomyState;
  /** Takes the camera to the home a letter comes from. */
  onShowHome: (letter: Letter) => void;
  /** Opens the service's levers. */
  onService: (id: ServiceId) => void;
  /** Letters were marked read: the toolbar badge changes. */
  onRead: () => void;
}) => {
  const overlay = byId('letters-overlay');
  const body = byId('letters-body');
  let filter: ServiceId | 'all' = 'all';
  /** Letters unread when the window opened: they stay highlighted while it is open. */
  let fresh = new Set<number>();

  const ranking = (state: EconomyState): string => {
    const rows = activeServices(state.population)
      .map((service) => {
        const quality = qualityOf(state, service.id);
        return { id: service.id, quality, complaints: complaintsOf(state.population, quality) };
      })
      .sort((a, b) => b.complaints - a.complaints)
      .slice(0, RANKED);
    return rows
      .map(
        (row) => `
        <div class="ranking__row">
          <span class="ranking__name">${SERVICE_LABELS[row.id]}</span>
          <span class="service__quality"><span class="quality"><i style="width:${(row.quality * 100).toFixed(1)}%"></i></span>${formatNumber(row.quality * 100)} %</span>
          <span class="ranking__count">≈ ${formatNumber(row.complaints)}/mes</span>
          <button type="button" class="button button--small" data-service="${row.id}">Ajustar</button>
        </div>`,
      )
      .join('');
  };

  const letterHtml = (letter: Letter): string => {
    const bad = letter.quality < ECONOMY.SERVICE_QUALITY.WARN_BELOW;
    return `
      <article class="letter${fresh.has(letter.id) ? ' is-unread' : ''}">
        <header class="letter__head">
          <span class="letter__service${bad ? ' is-bad' : ''}">${SERVICE_LABELS[letter.service]}</span>
          <time>${shortDateOf(letter.day)}</time>
        </header>
        <p class="letter__text">${escapeHtml(letter.text)}</p>
        <footer class="letter__foot">
          <span><b>${escapeHtml(letter.author)}</b>, ${escapeHtml(letter.place)}</span>
          <span class="letter__actions">
            <button type="button" class="button button--small" data-home="${letter.id}">Ver en el mapa</button>
            <button type="button" class="button button--small" data-service="${letter.service}">Ajustar</button>
          </span>
        </footer>
      </article>`;
  };

  const render = (): void => {
    const state = handlers.economy();
    const { list } = handlers.letters();
    const total = activeServices(state.population).reduce((sum, service) => sum + complaintsOf(state.population, qualityOf(state, service.id)), 0);
    const about = [...new Set(list.map((letter) => letter.service))];
    if (filter !== 'all' && !about.includes(filter)) filter = 'all';
    const shown = list.filter((letter) => filter === 'all' || letter.service === filter).reverse();
    const options = about
      .map((id) => `<option value="${id}" ${filter === id ? 'selected' : ''}>${SERVICE_LABELS[id]} (${list.filter((letter) => letter.service === id).length})</option>`)
      .join('');
    body.innerHTML = `
      <p class="window__note">El registro recibe <b>≈ ${formatNumber(total)} quejas al mes</b>. Cada mes te llegan algunas cartas, sobre todo de lo que peor funciona: más cuanto peor van los servicios.</p>
      <h3 class="window__subtitle">Lo que más quejas da</h3>
      <div class="ranking">${ranking(state)}</div>
      <div class="letters__bar">
        <h3 class="window__subtitle">Cartas</h3>
        ${list.length > 0 ? `<select id="letters-filter" aria-label="Filtrar por servicio"><option value="all">Todos los servicios (${list.length})</option>${options}</select>` : ''}
      </div>
      <div class="letters">${shown.map(letterHtml).join('') || '<p class="window__note">Aún no ha llegado ninguna carta: llegan al empezar cada mes.</p>'}</div>`;
    hydrateIcons(body);
  };

  const close = (): void => {
    overlay.hidden = true;
  };

  /** Everything in the box is read once the window has shown it. */
  const markRead = (): void => {
    const { list } = handlers.letters();
    fresh = new Set(list.filter((letter) => !letter.read).map((letter) => letter.id));
    if (fresh.size === 0) return;
    for (const letter of list) letter.read = true;
    handlers.onRead();
  };

  const open = (): void => {
    markRead();
    filter = 'all';
    render();
    overlay.hidden = false;
    body.scrollTop = 0;
  };

  body.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button[data-home], button[data-service]');
    if (!button) return;
    if (button.dataset.home) {
      const letter = handlers.letters().list.find((entry) => entry.id === Number(button.dataset.home));
      if (!letter) return;
      close();
      handlers.onShowHome(letter);
    } else {
      close();
      handlers.onService(button.dataset.service as ServiceId);
    }
  });
  body.addEventListener('change', (event) => {
    const select = event.target as HTMLSelectElement;
    if (select.id !== 'letters-filter') return;
    filter = select.value as ServiceId | 'all';
    render();
  });
  byId('letters-close').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });

  return {
    open,
    close,
    toggle: (): void => {
      if (overlay.hidden) open();
      else close();
    },
    isOpen: (): boolean => !overlay.hidden,
    /** Unread letters, for the toolbar badge. */
    unread: (): number => unreadOf(handlers.letters()),
  };
};
