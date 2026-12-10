/**
 * HUD.
 *
 * Laid out for a mayor, not a developer: the municipality, the date with the
 * speed controls and the population across the top; the map of the whole
 * municipality top right; a building's record on the left when one is
 * clicked. The technical readout (fps, chunks, position) stays hidden until F3.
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

/** What the clicked building is to the town hall: its census entry, or nothing if it lies outside. */
export type FeatureInfo = { meta: BuildingMeta; census: CensusEntry | null };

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
    featureLevels: byId('feature-levels'),
    featureArea: byId('feature-area'),
    featureFloor: byId('feature-floor'),
    featureResidentsRow: byId('feature-residents-row'),
    featureResidents: byId('feature-residents'),
    featureOutside: byId('feature-outside'),
    featureId: byId('feature-id'),
    featureClose: byId('feature-close'),
    boot: byId('boot'),
    bootMessage: byId('boot-message'),
    bootBar: byId('boot-bar'),
  };
  const speedButtons = [...nodes.timeControls.querySelectorAll<HTMLButtonElement>('button[data-speed]')];

  let onSpeed: (choice: 'pause' | number) => void = () => {};
  let onFeatureClosed: () => void = () => {};

  const hideFeature = (): void => {
    if (nodes.featurePanel.hidden) return;
    nodes.featurePanel.hidden = true;
    onFeatureClosed();
  };

  nodes.featureClose.addEventListener('click', hideFeature);
  nodes.helpClose.addEventListener('click', () => {
    nodes.help.hidden = true;
  });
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

    /** Called when the building record closes (its button or Esc). */
    onFeatureClosed: (handler: () => void): void => {
      onFeatureClosed = handler;
    },

    setWorld: (manifest: WorldManifest): void => {
      nodes.worldName.textContent = `${manifest.name} · ${manifest.stats.buildings.toLocaleString('es-ES')} edificios`;
      nodes.attribution.textContent = manifest.attribution ?? '';
    },

    /** Who governs where: the top bar's title. */
    setGovernment: (town: { name: string; buildings: number; populationEstimated: boolean }, mayor: Mayor): void => {
      nodes.townName.textContent = town.name;
      nodes.mayorName.textContent = `${mayor.title === 'alcalde' ? 'Alcalde' : 'Alcaldesa'}: ${mayor.name}`;
      nodes.buildings.textContent = number(town.buildings);
      byId('population-item').title = town.populationEstimated
        ? 'Habitantes (estimados por la superficie de vivienda: OSM no da la cifra del INE)'
        : 'Habitantes (padrón del INE, vía OpenStreetMap)';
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
      const use = facility ? FACILITY_LABELS[facility] ?? facility : KIND_LABELS[meta.kind] ?? meta.kind;
      nodes.featureTitle.textContent = meta.name ?? use;
      nodes.featureUse.replaceChildren(icon(FEATURE_ICONS[facility ?? ''] ?? FEATURE_ICONS[meta.kind] ?? 'building'), document.createTextNode(use));
      nodes.featureKind.textContent = KIND_LABELS[meta.kind] ?? meta.kind;
      const levels = census?.levels ?? meta.levels;
      nodes.featureLevels.textContent = levels ? String(levels) : '—';
      nodes.featureArea.textContent = `${number(census?.area ?? meta.area)} m²`;
      nodes.featureFloor.textContent = census ? `${number(census.floorArea)} m²` : '—';
      const residents = census?.residents ?? 0;
      nodes.featureResidentsRow.hidden = !census || meta.kind !== 'residential';
      nodes.featureResidents.textContent = residents >= 1 ? `≈ ${number(residents)}` : 'menos de 1';
      nodes.featureOutside.hidden = census !== null;
      nodes.featureId.textContent = `OSM ${meta.id}`;
      nodes.featurePanel.hidden = false;
    },

    isFeatureOpen: (): boolean => !nodes.featurePanel.hidden,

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
