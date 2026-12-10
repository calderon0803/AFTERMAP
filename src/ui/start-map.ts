/**
 * Start screen: a map of the world with a dot per municipality. The player
 * picks the one to govern, says their name and whether they are its alcalde
 * or alcaldesa, and the game begins at its town hall. With a saved game, the
 * same screen offers to continue it instead.
 *
 * Drawn on a 2D canvas from what the manifest already carries (the border
 * outline and the municipalities): nothing else is downloaded until the
 * player has chosen.
 */

import { shortDateOf } from '../game/calendar.ts';
import { createSaveSlot } from '../game/save.ts';
import type { Mayor } from '../game/save.ts';
import type { Municipality, WorldManifest } from '../shared/types.ts';

/** What the player chose: a new game in a municipality, or the saved game (null). */
export type StartChoice = { municipality: Municipality; mayor: Mayor } | null;

/**
 * Only municipalities this big can be governed: a handful of real towns
 * instead of every village, so the map reads as a choice and not as a cloud
 * of dots. A world whose municipalities are all smaller keeps them all,
 * rather than leaving the player with nowhere to begin.
 */
const MIN_START_POPULATION = 5000;
/** Towns at least this big always show their name, so the map can be read at a glance. */
const LABEL_POPULATION = 15000;
/** Margin around the outline, in CSS pixels. */
const PADDING = 14;
/** How far from a dot the pointer still picks it, in CSS pixels. */
const PICK_SLACK = 6;

const dotRadius = (municipality: Municipality): number =>
  Math.min(10, 2.5 + Math.sqrt(municipality.population) / 55);

/** "hace 5 min", "hace 3 h", "ayer"... */
const ago = (timestamp: number): string => {
  const minutes = Math.round((Date.now() - timestamp) / 60000);
  if (minutes < 1) return 'hace un momento';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  return days <= 1 ? 'ayer' : `hace ${days} días`;
};

const byId = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Falta el nodo de interfaz #${id}`);
  return element as T;
};

/**
 * Shows the start map until the player picks what to govern (or to continue).
 */
export const chooseStart = (manifest: WorldManifest): Promise<StartChoice> => {
  const overlay = byId('start-map');
  const canvas = byId<HTMLCanvasElement>('start-canvas');
  const tooltip = byId('start-tooltip');
  const select = byId<HTMLSelectElement>('start-select');
  const go = byId<HTMLButtonElement>('start-go');
  const resume = byId('start-resume');
  const resumeInfo = byId('start-resume-info');
  const resumeButton = byId<HTMLButtonElement>('start-resume-button');
  const mayorName = byId<HTMLInputElement>('start-mayor-name');

  const context = canvas.getContext('2d') as CanvasRenderingContext2D;
  const all = manifest.municipalities ?? [];
  const startable = all.filter((municipality) => municipality.population >= MIN_START_POPULATION);
  const municipalities = startable.length > 0 ? startable : all;
  const rings = manifest.boundary ? [...manifest.boundary.outers, ...manifest.boundary.inners] : [];
  const saved = createSaveSlot(manifest).load();

  // Colours come from the interface tokens, so the map matches the HUD.
  const tokens = getComputedStyle(document.documentElement);
  const color = (name: string, fallback: string): string => tokens.getPropertyValue(name).trim() || fallback;
  const accent = color('--ui-accent', '#d2762f');
  const text = color('--ui-text', '#ddd8c8');
  const muted = color('--ui-muted', '#8d8b80');

  // Extent of the world: the border if there is one, else the municipalities.
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  const extend = (x: number, z: number): void => {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  };
  for (const ring of manifest.boundary?.outers ?? []) for (let i = 0; i < ring.length; i += 2) extend(ring[i], ring[i + 1]);
  if (!Number.isFinite(minX)) {
    for (const { bounds } of municipalities) {
      extend(bounds.minX, bounds.minZ);
      extend(bounds.maxX, bounds.maxZ);
    }
  }

  let scale = 1;
  let cssWidth = 0;
  let hovered: Municipality | null = null;
  let selected: Municipality | null = null;

  const toScreen = (x: number, z: number): [number, number] => [PADDING + (x - minX) * scale, PADDING + (z - minZ) * scale];

  const draw = (): void => {
    const ratio = window.devicePixelRatio || 1;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);

    // The land, holes and enclaves included (even-odd).
    context.beginPath();
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i += 2) {
        const [sx, sy] = toScreen(ring[i], ring[i + 1]);
        if (i === 0) context.moveTo(sx, sy);
        else context.lineTo(sx, sy);
      }
      context.closePath();
    }
    context.fillStyle = 'rgba(214, 206, 185, 0.07)';
    context.fill('evenodd');
    context.strokeStyle = 'rgba(214, 206, 185, 0.35)';
    context.lineWidth = 1;
    context.stroke();

    for (const municipality of municipalities) {
      const [sx, sy] = toScreen(municipality.x, municipality.z);
      const active = municipality === selected || municipality === hovered;
      context.beginPath();
      context.arc(sx, sy, dotRadius(municipality), 0, Math.PI * 2);
      context.fillStyle = active ? accent : 'rgba(221, 216, 200, 0.55)';
      context.fill();
      if (municipality === selected) {
        context.beginPath();
        context.arc(sx, sy, dotRadius(municipality) + 4, 0, Math.PI * 2);
        context.strokeStyle = accent;
        context.lineWidth = 2;
        context.stroke();
      }
    }

    // Names: the one under the pointer or chosen, then the big towns, biggest
    // first, skipping any that would overlap one already written. A name that
    // would run off the right edge goes on the left of its dot.
    context.font = '11px ui-sans-serif, system-ui, sans-serif';
    context.textBaseline = 'middle';
    const active = [selected, hovered].filter((municipality): municipality is Municipality => municipality !== null);
    const towns = municipalities
      .filter((municipality) => municipality.population >= LABEL_POPULATION && !active.includes(municipality))
      .sort((a, b) => b.population - a.population);
    const placed: { left: number; top: number; right: number; bottom: number }[] = [];
    for (const municipality of [...active, ...towns]) {
      const [sx, sy] = toScreen(municipality.x, municipality.z);
      const width = context.measureText(municipality.name).width;
      const gap = dotRadius(municipality) + 4;
      const left = sx + gap + width <= cssWidth - 2 ? sx + gap : sx - gap - width;
      const box = { left: left - 2, top: sy - 8, right: left + width + 2, bottom: sy + 8 };
      const isActive = active.includes(municipality);
      const overlaps = placed.some((other) => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top);
      if (overlaps && !isActive) continue;
      placed.push(box);
      context.fillStyle = isActive ? text : muted;
      context.fillText(municipality.name, left, sy);
    }
  };

  /** Fits the map to the width it has, sharp on high-density screens. */
  const layout = (): void => {
    cssWidth = canvas.parentElement?.clientWidth ?? 800;
    const worldWidth = Math.max(1, maxX - minX);
    const worldHeight = Math.max(1, maxZ - minZ);
    // Never taller than most of the window: the controls below must stay in view.
    const maxHeight = Math.max(200, window.innerHeight * 0.58);
    scale = Math.min((cssWidth - PADDING * 2) / worldWidth, (maxHeight - PADDING * 2) / worldHeight);
    const width = worldWidth * scale + PADDING * 2;
    const height = worldHeight * scale + PADDING * 2;
    const ratio = window.devicePixelRatio || 1;
    cssWidth = width;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    draw();
  };

  /** The municipality whose dot is under a point of the canvas, if any. */
  const pick = (event: MouseEvent): Municipality | null => {
    const rect = canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    let best: Municipality | null = null;
    let bestDistance = Infinity;
    for (const municipality of municipalities) {
      const [sx, sy] = toScreen(municipality.x, municipality.z);
      const distance = Math.hypot(sx - px, sy - py);
      if (distance <= dotRadius(municipality) + PICK_SLACK && distance < bestDistance) {
        best = municipality;
        bestDistance = distance;
      }
    }
    return best;
  };

  const populationText = (municipality: Municipality): string =>
    ` · ${municipality.population.toLocaleString('es-ES')} hab.${municipality.populationEstimated ? ' (estimado)' : ''}`;

  const choose = (municipality: Municipality | null): void => {
    selected = municipality;
    select.value = municipality ? municipality.name : '';
    go.disabled = municipality === null;
    go.classList.remove('is-armed');
    go.textContent = municipality ? `Gobernar ${municipality.name}` : 'Elige un municipio';
    draw();
  };

  // The list: the same municipalities, for keyboards and screen readers.
  const placeholder = new Option('Elige un municipio…', '');
  select.replaceChildren(
    placeholder,
    ...municipalities.map((municipality) => new Option(`${municipality.name}${populationText(municipality)}`, municipality.name)),
  );

  const savedTown = saved?.ine ? all.find((municipality) => municipality.ine === saved.ine) : undefined;
  if (saved && savedTown) {
    const who = saved.mayor ? `${saved.mayor.title === 'alcalde' ? 'Alcalde' : 'Alcaldesa'} ${saved.mayor.name}` : 'Tu partida';
    resumeInfo.textContent = `${who} de ${savedTown.name} · ${shortDateOf(saved.days ?? 0)} · guardada ${ago(saved.savedAt ?? 0)}`;
    resume.hidden = false;
  }

  return new Promise((resolve) => {
    const finish = (choice: StartChoice): void => {
      window.removeEventListener('resize', layout);
      overlay.hidden = true;
      resolve(choice);
    };

    canvas.addEventListener('mousemove', (event) => {
      const next = pick(event);
      canvas.style.cursor = next ? 'pointer' : 'default';
      if (next !== hovered) {
        hovered = next;
        draw();
      }
      if (next) {
        const rect = canvas.getBoundingClientRect();
        tooltip.textContent = `${next.name}${populationText(next)}`;
        tooltip.style.left = `${event.clientX - rect.left + 14}px`;
        tooltip.style.top = `${event.clientY - rect.top - 10}px`;
      }
      tooltip.hidden = next === null;
    });
    canvas.addEventListener('mouseleave', () => {
      hovered = null;
      tooltip.hidden = true;
      draw();
    });
    canvas.addEventListener('click', (event) => {
      const next = pick(event);
      if (next) choose(next);
    });
    select.addEventListener('change', () => {
      choose(municipalities.find((municipality) => municipality.name === select.value) ?? null);
    });

    mayorName.addEventListener('input', () => mayorName.classList.remove('is-missing'));

    go.addEventListener('click', () => {
      if (!selected) return;
      const name = mayorName.value.trim().replace(/\s+/g, ' ');
      if (!name) {
        mayorName.classList.add('is-missing');
        mayorName.focus();
        return;
      }
      // A new game replaces the saved one: the first click only arms it.
      if (savedTown && !go.classList.contains('is-armed')) {
        go.classList.add('is-armed');
        go.textContent = `¿Borrar la partida y gobernar ${selected.name}?`;
        return;
      }
      const title = document.querySelector<HTMLInputElement>('input[name="start-title"]:checked')?.value === 'alcalde' ? 'alcalde' : 'alcaldesa';
      finish({ municipality: selected, mayor: { name, title } });
    });
    resumeButton.addEventListener('click', () => finish(null));

    overlay.hidden = false;
    layout();
    window.addEventListener('resize', layout);
    (savedTown ? resumeButton : mayorName).focus();
  });
};
