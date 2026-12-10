/**
 * HUD.
 *
 * Laid out for a mayor, not a developer: the municipality, the date with the
 * speed controls and the population across the top; the map of the whole
 * municipality top right; the finances (cash and last month) in the top
 * bar and the government's windows in the toolbar; a building's record on the
 * left when one is clicked. The technical readout (fps, chunks, position) stays hidden until F3.
 *
 * Plain DOM nodes written once per frame. Deliberately not a framework: the UI
 * must never compete with the render loop. Every write is skipped when the
 * value is the same as last frame: each DOM write makes the browser recompute
 * style and layout for the frame.
 */

import type { Mayor } from '../game/save.ts';
import type { CensusEntry } from '../game/municipality.ts';
import { FACILITY_LABELS, KIND_LABELS } from '../game/municipality.ts';
import { formatLatLon } from '../shared/projection.ts';
import type { BudgetTab } from './budget.ts';
import { escapeHtml, formatMoney } from './format.ts';
import { hydrateIcons, icon } from './icons.ts';

import type { BuildingMeta, WorldManifest } from '../shared/types.ts';

/** Everything the HUD shows, gathered by the game once per frame. */
export type HudData = {
  /** Real seconds since the game started. */
  now: number;
  date: string;
  paused: boolean;
  speedIndex: number;
  population: number;
  cash: number;
  /** Result of the last month settled, or null before the first. */
  monthBalance: number | null;
  fps: number;
  frameMs: number;
  chunksReady: number;
  chunksLoading: number;
  triangles: number;
  drawCalls: number;
  viewSize: number;
  x: number;
  z: number;
  lat: number;
  lon: number;
};

/**
 * What the clicked building is to the town hall: its census entry, or nothing
 * if it lies outside, and the services within reach of a home.
 */
export type FeatureInfo = {
  meta: BuildingMeta;
  census: CensusEntry | null;
  ibi: number | null;
  /** Categories of service near it (src/game/coverage.ts), of how many; null if nobody lives there. */
  coverage: { near: string[]; total: number } | null;
  /** Its age and state (src/game/upgrades.ts); null where the year is unknown. */
  age: {
    built: number;
    /** Years since it was built (its state counts from its last rehabilitation). */
    years: number;
    condition: string;
    poor: boolean;
    renovated: number | null;
  } | null;
  /** Works going on in it. */
  works: { label: string; monthsDone: number; months: number } | null;
  /** Why the town hall cannot touch it, for a public building that is not its own. */
  owner: string | null;
  /** Improvements the town hall can start on it. */
  actions: FeatureAction[];
};

/** What the record of an open-air leisure place shows (src/game/game.ts fills it). */
export type SpotRecord = {
  title: string;
  /** "Parque infantil", "Pista deportiva"... */
  use: string;
  icon: string;
  /** Sports of a pitch, in Spanish; null for the rest. */
  sports: string | null;
  /** m²; 0 when OSM maps it as a point. */
  area: number;
  /** Courts merged into it. */
  count: number;
  /** "300 m · ≈ 1.240 vecinos". */
  reach: string;
  /** "Cubre zonas verdes; mejorado." */
  serves: string;
  id: string;
} & Pick<FeatureInfo, 'works' | 'owner' | 'actions'>;

/** An improvement offered in a building's record. */
export type FeatureAction = {
  id: string;
  label: string;
  /** Cost, months and what it does. */
  detail: string;
  /** Why it cannot start now ("Falta dinero"), or null. */
  blocked: string | null;
};

/** Toolbar buttons that are not finance windows. */
export type ToolbarAction = 'build' | 'layers' | 'letters';

const LOG_LINES = 4;
const LOG_SECONDS = 6;
/** The performance readout changes every frame; refreshing it faster is unreadable anyway. */
const STATS_INTERVAL = 0.25;

/** Icon for a building's record: its public service first, else its use. */
const FEATURE_ICONS: Record<string, string> = {
  townhall: 'townhall',
  government: 'civic',
  school: 'school',
  kindergarten: 'school',
  college: 'college',
  hospital: 'health',
  health: 'health',
  library: 'library',
  worship: 'worship',
  sports: 'sports',
  residential: 'residential',
  commercial: 'commercial',
  industrial: 'industrial',
  agricultural: 'agricultural',
  civic: 'civic',
};

/** Last value written per node */
const written = new WeakMap<HTMLElement, Record<string, string | boolean>>();

/**
 * Writes `value` to `node[key]` (or `node.style[key]`) only if it changed.
 * @param key textContent, className, hidden, title, or a style property
 */
const write = (node: HTMLElement, key: string, value: string | boolean) => {
  let last = written.get(node);
  if (!last) {
    last = {};
    written.set(node, last);
  }
  if (last[key] === value) return;
  last[key] = value;
  if (key === 'textContent') node.textContent = String(value);
  else if (key === 'className') node.className = String(value);
  else if (key === 'hidden') node.hidden = Boolean(value);
  else if (key === 'title') node.title = String(value);
  else node.style.setProperty(key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), String(value));
};
const setText = (node: HTMLElement, text: string): void => write(node, 'textContent', text);

const byId = (id: string): HTMLElement => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Falta el nodo de interfaz #${id}`);
  return element;
};

const number = (value: number): string => Math.round(value).toLocaleString('es-ES');

export const createHud = () => {
  hydrateIcons();
  const nodes = {
    townName: byId('town-name'),
    mayorName: byId('mayor-name'),
    date: byId('game-date'),
    timeControls: byId('time-controls'),
    population: byId('town-population'),
    buildings: byId('town-buildings'),
    cash: byId('town-cash'),
    balance: byId('town-balance'),
    moneyItem: byId('money-item'),
    toolbar: document.querySelector<HTMLElement>('.toolbar') ?? byId('ui'),
    report: byId('report-overlay'),
    reportTitle: byId('report-title'),
    reportBody: byId('report-body'),
    reportClose: byId('report-close'),
    final: byId('final-overlay'),
    finalBody: byId('final-body'),
    finalRestart: byId('final-restart'),
    worldName: byId('world-name'),
    debugPanel: byId('debug-panel'),
    help: byId('help-overlay'),
    helpClose: byId('help-close'),
    attribution: byId('world-attribution'),
    fps: byId('stat-fps'),
    frame: byId('stat-frame'),
    chunks: byId('stat-chunks'),
    triangles: byId('stat-triangles'),
    draws: byId('stat-draws'),
    gpu: byId('stat-gpu'),
    view: byId('stat-view'),
    world: byId('pos-world'),
    geo: byId('pos-geo'),
    log: byId('event-log'),
    featurePanel: byId('feature-panel'),
    featureTitle: byId('feature-title'),
    featureUse: byId('feature-use'),
    featureKind: byId('feature-kind'),
    featureKindLabel: byId('feature-kind-label'),
    featureLevels: byId('feature-levels'),
    featureLevelsRow: byId('feature-levels-row'),
    featureArea: byId('feature-area'),
    featureAreaRow: byId('feature-area-row'),
    featureAreaLabel: byId('feature-area-label'),
    featureFloor: byId('feature-floor'),
    featureFloorRow: byId('feature-floor-row'),
    featureCoverageLabel: byId('feature-coverage-label'),
    featureResidentsRow: byId('feature-residents-row'),
    featureResidents: byId('feature-residents'),
    featureIbiRow: byId('feature-ibi-row'),
    featureIbi: byId('feature-ibi'),
    featureCoverageRow: byId('feature-coverage-row'),
    featureCoverage: byId('feature-coverage'),
    featureCovered: byId('feature-covered'),
    featureOutside: byId('feature-outside'),
    featureId: byId('feature-id'),
    featureUpgrades: byId('feature-upgrades'),
    featureClose: byId('feature-close'),
    boot: byId('boot'),
    bootMessage: byId('boot-message'),
    bootBar: byId('boot-bar'),
  };
  const speedButtons = [...nodes.timeControls.querySelectorAll<HTMLButtonElement>('button[data-speed]')];

  let onSpeed: (choice: 'pause' | number) => void = () => {};
  let onFeatureClosed: () => void = () => {};
  let onFeatureAction: (id: string) => void = () => {};
  let onWindow: (tab: BudgetTab) => void = () => {};
  let onAction: (action: ToolbarAction) => void = () => {};
  let onReportClosed: () => void = () => {};
  let onRestart: () => void = () => {};

  /** Age, state, works and what can be done: the part of the record about improving it. */
  const renderUpgrades = (feature: Pick<FeatureInfo, 'age' | 'works' | 'owner' | 'actions'>): void => {
    const { age, works, owner, actions } = feature;
    const rows: string[] = [];
    if (age) {
      rows.push(`<div><span>Construido</span><b>${age.built <= 1900 ? 'antes de 1900' : age.built} · ${age.years} años</b></div>`);
      const state = age.renovated ? `${age.condition} · rehabilitado en ${age.renovated}` : age.condition;
      rows.push(`<div><span>Estado</span><b class="${age.poor ? 'is-bad' : ''}">${escapeHtml(state)}</b></div>`);
    }
    if (works) {
      rows.push(`<p class="feature__works"><i data-icon="works"></i>${escapeHtml(works.label)}: ${works.monthsDone} de ${works.months} meses</p>`);
      rows.push(`<div class="meter"><i style="width:${Math.round((works.monthsDone / works.months) * 100)}%"></i></div>`);
    }
    if (owner) rows.push(`<p class="feature__owner">${escapeHtml(owner)}</p>`);
    for (const action of actions) {
      rows.push(`
        <button type="button" class="button feature__action" data-upgrade="${action.id}" ${action.blocked ? 'disabled' : ''}>
          <b>${escapeHtml(action.label)}</b>
          <small>${escapeHtml(action.blocked ? `${action.detail} · ${action.blocked}` : action.detail)}</small>
        </button>`);
    }
    nodes.featureUpgrades.innerHTML = rows.join('');
    nodes.featureUpgrades.hidden = rows.length === 0;
    hydrateIcons(nodes.featureUpgrades);
  };

  const hideFeature = (): void => {
    if (nodes.featurePanel.hidden) return;
    nodes.featurePanel.hidden = true;
    onFeatureClosed();
  };

  nodes.featureClose.addEventListener('click', hideFeature);
  nodes.featureUpgrades.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button[data-upgrade]');
    if (button && !button.disabled) onFeatureAction(button.dataset.upgrade as string);
  });
  nodes.helpClose.addEventListener('click', () => {
    nodes.help.hidden = true;
  });
  nodes.moneyItem.addEventListener('click', () => {
    onWindow('summary');
    nodes.moneyItem.blur();
  });
  nodes.toolbar.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button[data-window], button[data-action]');
    if (!button) return;
    if (button.dataset.window) onWindow(button.dataset.window as BudgetTab);
    else onAction(button.dataset.action as ToolbarAction);
    button.blur();
  });
  nodes.reportClose.addEventListener('click', () => {
    nodes.report.hidden = true;
    onReportClosed();
  });
  nodes.finalRestart.addEventListener('click', () => onRestart());
  nodes.timeControls.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button[data-speed]');
    if (!button) return;
    const value = button.dataset.speed;
    onSpeed(value === 'pause' ? 'pause' : Number(value));
    // Leave the keys to the game: Space would otherwise press the button again.
    button.blur();
  });

  let log: { text: string; tone: string; until: number }[] = [];
  let logDirty = false;
  let lastStatsAt = -Infinity;
  let clock = 0;

  const renderLog = (now: number): void => {
    const kept = log.filter((entry) => entry.until > now).slice(-LOG_LINES);
    if (kept.length === log.length && !logDirty) return;
    log = kept;
    logDirty = false;
    nodes.log.replaceChildren(
      ...log.map((entry) => {
        const line = document.createElement('div');
        line.className = `log__line log__line--${entry.tone}`;
        line.textContent = entry.text;
        return line;
      }),
    );
  };

  return {
    /** Who handles the speed buttons: 'pause' toggles, a number picks TIME.SPEEDS[n]. */
    onSpeed: (handler: (choice: 'pause' | number) => void): void => {
      onSpeed = handler;
    },

    /** Who opens the finances window from the top bar and the toolbar. */
    onWindow: (handler: (tab: BudgetTab) => void): void => {
      onWindow = handler;
    },

    /** Who handles the Build and Layers buttons. */
    onAction: (handler: (action: ToolbarAction) => void): void => {
      onAction = handler;
    },

    /** Called when the building record closes (its button or Esc). */
    /** A button of the record's improvements, by its action id. */
    onFeatureAction: (handler: (id: string) => void): void => {
      onFeatureAction = handler;
    },

    onFeatureClosed: (handler: () => void): void => {
      onFeatureClosed = handler;
    },

    setWorld: (manifest: WorldManifest): void => {
      nodes.worldName.textContent = `${manifest.name} · ${manifest.stats.buildings.toLocaleString('es-ES')} edificios`;
      nodes.attribution.textContent = manifest.attribution ?? '';
    },

    /** Who governs where: the top bar's title. */
    setGovernment: (town: { name: string; buildings: number; populationEstimated: boolean; coverage: number }, mayor: Mayor): void => {
      nodes.townName.textContent = town.name;
      nodes.mayorName.textContent = `${mayor.title === 'alcalde' ? 'Alcalde' : 'Alcaldesa'}: ${mayor.name}`;
      nodes.buildings.textContent = number(town.buildings);
      const source = town.populationEstimated
        ? 'Habitantes (estimados por la superficie de vivienda: OSM no da la cifra del INE)'
        : 'Habitantes (padrón del INE, vía OpenStreetMap)';
      byId('population-item').title = town.coverage < 1
        ? `${source}. El mapa solo tiene viviendas para el ${Math.round(town.coverage * 100)} %: el resto vive en edificios que no recoge.`
        : source;
      document.title = `${town.name} · AFTERMAP`;
    },

    /**
     * Which GPU draws the game. Without hardware acceleration the browser
     * renders on the CPU, and that has to be visible: it explains a low frame
     * rate no setting inside the game can fix.
     */
    setGpu: (gpu: { name: string; software: boolean }) => {
      nodes.gpu.textContent = gpu.software ? 'sin aceleración' : gpu.name;
      nodes.gpu.title = gpu.software
        ? `${gpu.name}: el navegador dibuja con el procesador. Activa la aceleración por hardware en su configuración.`
        : gpu.name;
      nodes.gpu.classList.toggle('stat-gpu--software', gpu.software);
    },

    pushEvent: (text: string, tone: 'info' | 'good' | 'bad' = 'info') => {
      log.push({ text, tone, until: clock + LOG_SECONDS });
      if (log.length > LOG_LINES) log = log.slice(-LOG_LINES);
      logDirty = true;
    },

    /** Shows or hides the technical readout (F3). */
    toggleDebug: (): void => {
      nodes.debugPanel.hidden = !nodes.debugPanel.hidden;
      lastStatsAt = -Infinity;
    },

    /**
     * Opens or closes the controls sheet (F1).
     * @param [open] forces a state instead of toggling
     */
    toggleHelp: (open?: boolean): void => {
      nodes.help.hidden = open === undefined ? !nodes.help.hidden : !open;
    },

    isHelpOpen: (): boolean => !nodes.help.hidden,

    update: (data: HudData): void => {
      clock = data.now;
      // The technical readout costs DOM writes: none while it is hidden.
      if (!nodes.debugPanel.hidden && data.now - lastStatsAt >= STATS_INTERVAL) {
        lastStatsAt = data.now;
        setText(nodes.fps, data.fps.toFixed(0));
        setText(nodes.frame, `${data.frameMs.toFixed(1)} ms`);
        setText(nodes.chunks, `${data.chunksReady} (+${data.chunksLoading})`);
        setText(nodes.triangles, data.triangles.toLocaleString('es-ES'));
        setText(nodes.draws, String(data.drawCalls));
        setText(nodes.view, `${data.viewSize.toFixed(0)} m`);
        setText(nodes.world, `${data.x.toFixed(1)}, ${data.z.toFixed(1)} m`);
        setText(nodes.geo, formatLatLon(data.lat, data.lon));
      }

      setText(nodes.date, data.date);
      write(nodes.date, 'className', `time__date${data.paused ? ' is-paused' : ''}`);
      for (const button of speedButtons) {
        const value = button.dataset.speed;
        const active = value === 'pause' ? data.paused : !data.paused && Number(value) === data.speedIndex;
        write(button, 'className', `time__button${active ? ' is-active' : ''}`);
      }
      setText(nodes.population, number(data.population));
      setText(nodes.cash, formatMoney(data.cash));
      write(nodes.cash, 'className', data.cash < 0 ? 'is-bad' : '');
      setText(nodes.balance, data.monthBalance === null ? 'primer mes en curso' : `${formatMoney(data.monthBalance, true)} el último mes`);
      write(nodes.balance, 'className', data.monthBalance === null ? '' : data.monthBalance < 0 ? 'is-bad' : 'is-good');

      renderLog(data.now);
    },

    /** The record of a clicked building; null closes it. */
    showFeature: (feature: FeatureInfo | null): void => {
      if (!feature) {
        hideFeature();
        return;
      }
      const { meta, census } = feature;
      const facility = census?.facility ?? null;
      // A leisure place's record (showSpot) relabels and hides some rows.
      nodes.featureKindLabel.textContent = 'Uso';
      nodes.featureAreaLabel.textContent = 'Planta (huella)';
      nodes.featureCoverageLabel.textContent = 'Servicios cerca';
      nodes.featureLevelsRow.hidden = false;
      nodes.featureAreaRow.hidden = false;
      nodes.featureFloorRow.hidden = false;
      // Untagged buildings the census counts as homes read as homes.
      const kind = meta.kind === 'other' && (census?.residents ?? 0) > 0 ? 'residential' : meta.kind;
      const use = facility ? FACILITY_LABELS[facility] ?? facility : KIND_LABELS[kind] ?? kind;
      nodes.featureTitle.textContent = meta.name ?? use;
      nodes.featureUse.replaceChildren(icon(FEATURE_ICONS[facility ?? ''] ?? FEATURE_ICONS[kind] ?? 'building'), document.createTextNode(use));
      nodes.featureKind.textContent = kind === meta.kind ? KIND_LABELS[kind] ?? kind : 'Vivienda (OSM no da su uso)';
      const levels = census?.levels ?? meta.levels;
      nodes.featureLevels.textContent = levels ? String(levels) : '—';
      nodes.featureArea.textContent = `${number(census?.area ?? meta.area)} m²`;
      nodes.featureFloor.textContent = census ? `${number(census.floorArea)} m²` : '—';
      const residents = census?.residents ?? 0;
      const homes = census?.dwellings ? ` · ${number(census.dwellings)} ${census.dwellings === 1 ? 'vivienda' : 'viviendas'}` : '';
      nodes.featureResidents.textContent = `${residents >= 1 ? `≈ ${number(residents)}` : 'menos de 1'}${homes}`;
      nodes.featureResidentsRow.hidden = !census || census.residents <= 0;
      nodes.featureIbiRow.hidden = feature.ibi === null;
      nodes.featureIbi.textContent = feature.ibi === null ? '—' : formatMoney(feature.ibi);
      const coverage = feature.coverage;
      nodes.featureCoverageRow.hidden = coverage === null;
      nodes.featureCovered.hidden = coverage === null || coverage.near.length === 0;
      if (coverage) {
        nodes.featureCoverage.textContent = `${coverage.near.length} de ${coverage.total}`;
        nodes.featureCovered.textContent = coverage.near.join(' · ');
      }
      nodes.featureOutside.hidden = census !== null;
      renderUpgrades(feature);
      // Catastro buildings carry their cadastral reference; OSM ones their way or relation.
      nodes.featureId.textContent = meta.id.startsWith('c') ? `Ref. catastral ${meta.id.slice(1)}` : `OSM ${meta.id}`;
      nodes.featurePanel.hidden = false;
    },

    /** The record of an open-air leisure place, in the same panel as a building's. */
    showSpot: (spot: SpotRecord): void => {
      nodes.featureTitle.textContent = spot.title;
      nodes.featureUse.replaceChildren(icon(spot.icon), document.createTextNode(spot.use));
      nodes.featureKindLabel.textContent = spot.sports ? 'Deportes' : 'Uso';
      nodes.featureKind.textContent = spot.sports ?? 'Público, al aire libre';
      nodes.featureLevelsRow.hidden = true;
      nodes.featureFloorRow.hidden = true;
      nodes.featureAreaLabel.textContent = spot.count > 1 ? `Superficie (${spot.count} pistas)` : 'Superficie';
      nodes.featureAreaRow.hidden = spot.area <= 0;
      nodes.featureArea.textContent = `${number(spot.area)} m²`;
      nodes.featureResidentsRow.hidden = true;
      nodes.featureIbiRow.hidden = true;
      nodes.featureOutside.hidden = true;
      nodes.featureCoverageRow.hidden = false;
      nodes.featureCoverageLabel.textContent = 'Llega a';
      nodes.featureCoverage.textContent = spot.reach;
      nodes.featureCovered.hidden = false;
      nodes.featureCovered.textContent = spot.serves;
      renderUpgrades({ age: null, works: spot.works, owner: spot.owner, actions: spot.actions });
      nodes.featureId.textContent = `OSM ${spot.id}`;
      nodes.featurePanel.hidden = false;
    },

    isFeatureOpen: (): boolean => !nodes.featurePanel.hidden,

    /**
     * The year's closing report; the game waits on it.
     * @param html built by reportHtml (src/ui/budget.ts)
     */
    showReport: (title: string, html: string, onClose: () => void): void => {
      nodes.reportTitle.lastChild!.textContent = title;
      nodes.reportBody.innerHTML = html;
      onReportClosed = onClose;
      nodes.report.hidden = false;
    },
    isReportOpen: (): boolean => !nodes.report.hidden,

    /** The end of the game: only a new one can follow. */
    showFinal: (html: string, restart: () => void): void => {
      nodes.finalBody.innerHTML = html;
      onRestart = restart;
      nodes.report.hidden = true;
      nodes.final.hidden = false;
    },

    /**
     * @param progress 0..1
     */
    setBoot: (message: string, progress: number) => {
      nodes.bootMessage.textContent = message;
      nodes.bootBar.style.width = `${Math.round(progress * 100)}%`;
    },

    setBootError: (message: string) => {
      nodes.boot.classList.add('is-error');
      nodes.boot.classList.remove('is-hidden');
      nodes.bootMessage.textContent = message;
    },

    hideBoot: () => {
      nodes.boot.classList.add('is-hidden');
    },
  };
};

export type Hud = ReturnType<typeof createHud>;
