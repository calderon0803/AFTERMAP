/**
 * HUD (layer 5).
 *
 * Plain DOM nodes written once per frame. Deliberately not a framework: the UI
 * must never compete with the render loop. The panels that cost something to
 * rebuild (inventory, weapon slots) are only touched when their version changes,
 * and every other write is skipped when the value is the same as last frame:
 * each DOM write makes the browser recompute style and layout for the frame.
 */

import { NEEDS, SURVIVAL } from '../config/game.config.ts';
import { displayNameOf, WEAPONS } from '../game/items.ts';
import { formatLatLon } from '../shared/projection.ts';

import type { BuildingMeta, WorldManifest } from '../shared/types.ts';

/** Everything the HUD shows, gathered by the game once per frame. */
export type HudData = {
  now: number;
  fps: number;
  frameMs: number;
  chunksReady: number;
  chunksLoading: number;
  triangles: number;
  drawCalls: number;
  zombiesAlive: number;
  kills: number;
  looted: number;
  x: number;
  z: number;
  lat: number;
  lon: number;
  chunkKey: string;
  speed: number;
  grounded: boolean;
  health: number;
  hunger: number;
  thirst: number;
  shelter: { label: string; distance: number } | null;
  dead: boolean;
  respawnIn: number;
  weaponId: string;
  weaponChanged: boolean;
  weapons: string[];
  ammo: number;
  items: { id: string; count: number }[];
  inventoryVersion: number;
  prompt: { text: string; blocked: boolean } | null;
  loot: { label: string; progress: number; remaining: number } | null;
};

const LOG_LINES = 4;
const LOG_SECONDS = 5;
/** The performance readout changes every frame; refreshing it faster is unreadable anyway. */
const STATS_INTERVAL = 0.25;

/** Last value written per node */
const written = new WeakMap<HTMLElement, Record<string, string | boolean>>();

/**
 * Writes `value` to `node[key]` (or `node.style[key]`) only if it changed.
 * @param key textContent, className, hidden, or a style property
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
  else node.style.setProperty(key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), String(value));
};
const setText = (node: HTMLElement, text: string): void => write(node, 'textContent', text);

const byId = (id: string): HTMLElement => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Falta el nodo de interfaz #${id}`);
  return element;
};

export const createHud = () => {
  const nodes = {
    worldName: byId('world-name'),
    attribution: byId('world-attribution'),
    fps: byId('stat-fps'),
    frame: byId('stat-frame'),
    chunks: byId('stat-chunks'),
    triangles: byId('stat-triangles'),
    draws: byId('stat-draws'),
    gpu: byId('stat-gpu'),
    zombies: byId('stat-zombies'),
    kills: byId('stat-kills'),
    looted: byId('stat-looted'),
    world: byId('pos-world'),
    geo: byId('pos-geo'),
    speed: byId('pos-speed'),
    health: byId('vital-health'),
    healthBar: byId('vital-health-bar'),
    hunger: byId('vital-hunger'),
    hungerBar: byId('vital-hunger-bar'),
    thirst: byId('vital-thirst'),
    thirstBar: byId('vital-thirst-bar'),
    shelter: byId('vital-shelter'),
    weaponName: byId('weapon-name'),
    weaponAmmo: byId('weapon-ammo'),
    weaponSlots: byId('weapon-slots'),
    inventory: byId('inventory-list'),
    prompt: byId('prompt'),
    lootPanel: byId('loot-panel'),
    lootLabel: byId('loot-label'),
    lootRemaining: byId('loot-remaining'),
    lootBar: byId('loot-bar'),
    log: byId('event-log'),
    dead: byId('dead-overlay'),
    deadMessage: byId('dead-message'),
    featurePanel: byId('feature-panel'),
    featureTitle: byId('feature-title'),
    featureId: byId('feature-id'),
    featureKind: byId('feature-kind'),
    featureHeight: byId('feature-height'),
    featureLevels: byId('feature-levels'),
    featureArea: byId('feature-area'),
    featureLoot: byId('feature-loot'),
    featureClose: byId('feature-close'),
    boot: byId('boot'),
    bootMessage: byId('boot-message'),
    bootBar: byId('boot-bar'),
  };

  nodes.featureClose.addEventListener('click', () => {
    nodes.featurePanel.hidden = true;
  });

  let log: { text: string, tone: string, until: number }[] = [];
  let logDirty = false;
  let inventoryVersion = -1;
  let lastStatsAt = -Infinity;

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
    setWorld: (manifest: WorldManifest): void => {
      nodes.worldName.textContent = `${manifest.name} · ${manifest.stats.buildings.toLocaleString('es-ES')} edificios · ${manifest.stats.chunks.toLocaleString('es-ES')} chunks`;
      nodes.attribution.textContent = manifest.attribution ?? '';
    },

    /**
     * Which GPU draws the game. Without hardware acceleration the browser
     * renders on the CPU, and that has to be visible: it explains a low frame
     * rate no setting inside the game can fix.
     */
    setGpu: (gpu: { name: string, software: boolean }) => {
      nodes.gpu.textContent = gpu.software ? 'sin aceleración' : gpu.name;
      nodes.gpu.title = gpu.software
        ? `${gpu.name}: el navegador dibuja con el procesador. Activa la aceleración por hardware en su configuración.`
        : gpu.name;
      nodes.gpu.classList.toggle('stat-gpu--software', gpu.software);
    },

    /**
     * @param [now] seconds
     */
    pushEvent: (text: string, tone: 'info' | 'good' | 'bad' = 'info', now: number = performance.now() / 1000) => {
      log.push({ text, tone, until: now + LOG_SECONDS });
      if (log.length > LOG_LINES) log = log.slice(-LOG_LINES);
      logDirty = true;
    },

    update: (data: HudData): void => {
      if (data.now - lastStatsAt >= STATS_INTERVAL) {
        lastStatsAt = data.now;
        setText(nodes.fps, data.fps.toFixed(0));
        setText(nodes.frame, `${data.frameMs.toFixed(1)} ms`);
        setText(nodes.chunks, `${data.chunksReady} (+${data.chunksLoading})`);
        setText(nodes.triangles, data.triangles.toLocaleString('es-ES'));
        setText(nodes.draws, String(data.drawCalls));
      }
      setText(nodes.zombies, String(data.zombiesAlive));
      setText(nodes.kills, String(data.kills));
      setText(nodes.looted, String(data.looted));
      setText(nodes.world, `${data.x.toFixed(1)}, ${data.z.toFixed(1)} m`);
      setText(nodes.geo, formatLatLon(data.lat, data.lon));
      setText(nodes.speed, `${data.speed.toFixed(1)} m/s${data.grounded ? '' : ' · en el aire'}`);

      const healthRatio = data.health / SURVIVAL.MAX_HEALTH;
      setText(nodes.health, String(Math.ceil(data.health)));
      write(nodes.healthBar, 'width', `${Math.max(0, healthRatio) * 100}%`);
      write(
        nodes.healthBar,
        'backgroundColor',
        healthRatio > 0.6
          ? 'var(--ui-good)'
          : healthRatio > 0.3
            ? 'var(--ui-accent)'
            : 'var(--ui-danger)',
      );

      const meters: [number, HTMLElement, HTMLElement][] = [
        [data.hunger, nodes.hunger, nodes.hungerBar],
        [data.thirst, nodes.thirst, nodes.thirstBar],
      ];
      for (const [value, label, bar] of meters) {
        const ratio = value / NEEDS.MAX;
        setText(label, String(Math.ceil(value)));
        write(bar, 'width', `${Math.max(0, ratio) * 100}%`);
        write(
          bar,
          'backgroundColor',
          value > NEEDS.WARN_AT ? 'var(--ui-good)' : value > 0 ? 'var(--ui-accent)' : 'var(--ui-danger)',
        );
      }

      setText(
        nodes.shelter,
        data.shelter
          ? // Distance first: a long building name must not push it out of view.
            `${data.shelter.distance < 10 ? 'aquí' : `${Math.round(data.shelter.distance)} m`} · ${data.shelter.label}`
          : 'ninguno',
      );

      const weapon = WEAPONS[data.weaponId];
      setText(nodes.weaponName, weapon.name);
      setText(
        nodes.weaponAmmo,
        weapon.ammo ? `${data.ammo} ${displayNameOf(weapon.ammo).toLowerCase()}` : 'cuerpo a cuerpo',
      );

      if (data.inventoryVersion !== inventoryVersion) {
        inventoryVersion = data.inventoryVersion;

        nodes.weaponSlots.replaceChildren(
          ...data.weapons.map((id: string, index: number) => {
            const slot = document.createElement('span');
            slot.className = `slot${id === data.weaponId ? ' slot--active' : ''}`;
            slot.textContent = `${index + 1} ${WEAPONS[id].name}`;
            return slot;
          }),
        );

        if (data.items.length === 0) {
          const empty = document.createElement('span');
          empty.className = 'muted';
          empty.textContent = 'Vacía';
          nodes.inventory.replaceChildren(empty);
        } else {
          const children = [];
          for (const entry of data.items) {
            const name = document.createElement('span');
            name.textContent = displayNameOf(entry.id);
            const count = document.createElement('b');
            count.textContent = `×${entry.count}`;
            children.push(name, count);
          }
          nodes.inventory.replaceChildren(...children);
        }
      } else if (data.weaponChanged) {
        for (const [index, slot] of [...nodes.weaponSlots.children].entries()) {
          slot.className = `slot${data.weapons[index] === data.weaponId ? ' slot--active' : ''}`;
        }
      }

      if (data.prompt) {
        write(nodes.prompt, 'hidden', false);
        setText(nodes.prompt, data.prompt.text);
        write(nodes.prompt, 'className', `prompt${data.prompt.blocked ? ' prompt--blocked' : ''}`);
      } else {
        write(nodes.prompt, 'hidden', true);
      }

      if (data.loot) {
        write(nodes.lootPanel, 'hidden', false);
        setText(nodes.lootLabel, data.loot.label);
        setText(nodes.lootRemaining, `${data.loot.remaining.toFixed(1)} s`);
        write(nodes.lootBar, 'width', `${data.loot.progress * 100}%`);
      } else {
        write(nodes.lootPanel, 'hidden', true);
      }

      if (data.dead) {
        write(nodes.dead, 'hidden', false);
        setText(nodes.deadMessage, `Reapareces en ${data.respawnIn.toFixed(1)} s`);
      } else {
        write(nodes.dead, 'hidden', true);
      }

      renderLog(data.now);
    },

    showFeature: (feature: BuildingMeta | null, emptied = false): void => {
      if (!feature) {
        nodes.featurePanel.hidden = true;
        return;
      }
      nodes.featureTitle.textContent = feature.name ?? 'Edificio';
      nodes.featureId.textContent = feature.id;
      nodes.featureKind.textContent = feature.kind;
      nodes.featureHeight.textContent = `${feature.height.toFixed(1)} m`;
      nodes.featureLevels.textContent = feature.levels ? String(feature.levels) : '—';
      nodes.featureArea.textContent = `${Math.round(feature.area ?? 0)} m²`;
      nodes.featureLoot.textContent = emptied ? 'vacío' : 'sin registrar';
      nodes.featurePanel.hidden = false;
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
