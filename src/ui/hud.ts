/**
 * HUD (layer 5).
 *
 * Laid out for a player, not a developer: vitals bottom left, each with the
 * key that fixes it and how many of that item are left; weapons as a hotbar
 * with their number keys; backpack and shelter bottom right; map top right.
 * Context prompts and the controls sheet (F1) show keys as keycaps. The
 * technical readout (fps, chunks, position) stays hidden until F3.
 *
 * Plain DOM nodes written once per frame. Deliberately not a framework: the UI
 * must never compete with the render loop. The panels that cost something to
 * rebuild (inventory, weapon slots) are only touched when their version changes,
 * and every other write is skipped when the value is the same as last frame:
 * each DOM write makes the browser recompute style and layout for the frame.
 */

import { NEEDS, SHELTER, SURVIVAL } from '../config/game.config.ts';
import { stackOf } from '../game/inventory.ts';
import { displayNameOf, WEAPONS } from '../game/items.ts';
import { formatLatLon } from '../shared/projection.ts';
import { hydrateIcons, icon } from './icons.ts';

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
  /** Backpack slots in use and in total. */
  backpack: { used: number; slots: number };
  inventoryVersion: number;
  /** What the player can do right here; `key` is drawn as a keycap, `icon` beside it. */
  prompt: { key: string | null; icon: string; text: string; blocked: boolean } | null;
  loot: { label: string; progress: number; remaining: number } | null;
};

const LOG_LINES = 4;
const LOG_SECONDS = 5;
/** The performance readout changes every frame; refreshing it faster is unreadable anyway. */
const STATS_INTERVAL = 0.25;

/** Seconds a first right click on a backpack slot waits for the second that drops it. */
const DROP_CONFIRM_SECONDS = 2;
/** Below this a need (or health) is low enough to point at the key that fixes it. */
const URGENT_RATIO = 0.35;

/** A keycap element. */
const keycap = (label: string): HTMLElement => {
  const kbd = document.createElement('kbd');
  kbd.textContent = label;
  return kbd;
};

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
  hydrateIcons();
  const nodes = {
    worldName: byId('world-name'),
    debugPanel: byId('debug-panel'),
    help: byId('help-overlay'),
    helpClose: byId('help-close'),
    countBandage: byId('count-bandage'),
    countFood: byId('count-food'),
    countWater: byId('count-water'),
    actionBandage: byId('action-bandage'),
    actionFood: byId('action-food'),
    actionWater: byId('action-water'),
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
    weaponSlots: byId('weapon-slots'),
    inventory: byId('inventory-list'),
    packCount: byId('pack-count'),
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
  nodes.helpClose.addEventListener('click', () => {
    nodes.help.hidden = true;
  });

  // Backpack slots: click uses, right click twice (within a couple of
  // seconds) drops the whole item, so one slip of the finger loses nothing.
  let onItemAction: (action: 'use' | 'drop', id: string) => void = () => {};
  let dropArmed: { id: string; until: number } | null = null;
  const slotOf = (event: Event): HTMLElement | null =>
    (event.target as Element | null)?.closest<HTMLElement>('.item[data-id]') ?? null;
  nodes.inventory.addEventListener('click', (event) => {
    const slot = slotOf(event);
    if (slot?.dataset.id) onItemAction('use', slot.dataset.id);
  });
  nodes.inventory.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const slot = slotOf(event);
    const id = slot?.dataset.id;
    if (!slot || !id) return;
    const now = performance.now() / 1000;
    if (dropArmed && dropArmed.id === id && now < dropArmed.until) {
      dropArmed = null;
      onItemAction('drop', id);
      return;
    }
    dropArmed = { id, until: now + DROP_CONFIRM_SECONDS };
    for (const other of nodes.inventory.querySelectorAll('.item--armed')) other.classList.remove('item--armed');
    for (const same of nodes.inventory.querySelectorAll<HTMLElement>(`.item[data-id="${id}"]`)) same.classList.add('item--armed');
    window.setTimeout(() => {
      if (dropArmed?.id === id && performance.now() / 1000 >= dropArmed.until) dropArmed = null;
      for (const same of nodes.inventory.querySelectorAll(`.item[data-id="${id}"]`)) same.classList.remove('item--armed');
    }, DROP_CONFIRM_SECONDS * 1000);
  });

  let log: { text: string, tone: string, until: number }[] = [];
  let logDirty = false;
  let inventoryVersion = -1;
  let lastStatsAt = -Infinity;
  let hotbarKey = '';
  let promptKey = '';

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
    /** Who handles clicks on the backpack: use an item, or drop all of it. */
    onItemAction: (handler: (action: 'use' | 'drop', id: string) => void): void => {
      onItemAction = handler;
    },

    setWorld: (manifest: WorldManifest): void => {
      nodes.worldName.textContent = `${manifest.name} · ${manifest.stats.buildings.toLocaleString('es-ES')} edificios`;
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
      // The technical readout costs DOM writes: none while it is hidden.
      if (!nodes.debugPanel.hidden && data.now - lastStatsAt >= STATS_INTERVAL) {
        lastStatsAt = data.now;
        setText(nodes.fps, data.fps.toFixed(0));
        setText(nodes.frame, `${data.frameMs.toFixed(1)} ms`);
        setText(nodes.chunks, `${data.chunksReady} (+${data.chunksLoading})`);
        setText(nodes.triangles, data.triangles.toLocaleString('es-ES'));
        setText(nodes.draws, String(data.drawCalls));
        setText(nodes.zombies, String(data.zombiesAlive));
        setText(nodes.world, `${data.x.toFixed(1)}, ${data.z.toFixed(1)} m`);
        setText(nodes.geo, formatLatLon(data.lat, data.lon));
        setText(nodes.speed, `${data.speed.toFixed(1)} m/s${data.grounded ? '' : ' · en el aire'}`);
      }
      setText(nodes.kills, String(data.kills));
      setText(nodes.looted, String(data.looted));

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
            `${data.shelter.distance < 10 ? 'Estás en él' : `A ${Math.round(data.shelter.distance)} m`} · ${data.shelter.label}`
          : `Ninguno. Vacía un edificio y pulsa G junto a él (${SHELTER.SCRAP_COST} chatarra).`,
      );

      // Each need next to the key that fixes it, with what is left of the item.
      const countOf = (id: string): number => data.items.find((entry) => entry.id === id)?.count ?? 0;
      const quick: [HTMLElement, HTMLElement, number, number][] = [
        [nodes.actionBandage, nodes.countBandage, countOf('bandage'), healthRatio],
        [nodes.actionFood, nodes.countFood, countOf('food'), data.hunger / NEEDS.MAX],
        [nodes.actionWater, nodes.countWater, countOf('water'), data.thirst / NEEDS.MAX],
      ];
      for (const [row, count, have, ratio] of quick) {
        setText(count, `×${have}`);
        write(
          row,
          'className',
          `vital__action${have === 0 ? ' is-empty' : ratio < URGENT_RATIO ? ' is-urgent' : ''}`,
        );
      }

      // Hotbar: rebuilt only when what it shows changes.
      const nextHotbar = `${data.weapons.join(',')}|${data.weaponId}|${data.ammo}`;
      if (nextHotbar !== hotbarKey) {
        hotbarKey = nextHotbar;
        nodes.weaponSlots.replaceChildren(
          ...data.weapons.map((id: string, index: number) => {
            const weapon = WEAPONS[id];
            const slot = document.createElement('div');
            slot.className = `slot${id === data.weaponId ? ' slot--active' : ''}`;
            slot.title = weapon.name;
            const name = document.createElement('span');
            name.className = 'slot__name';
            name.textContent = weapon.name;
            const detail = document.createElement('span');
            detail.className = `slot__detail${weapon.ammo && data.ammo < (weapon.perShot ?? 1) ? ' slot__detail--empty' : ''}`;
            if (weapon.ammo) {
              const count = document.createElement('span');
              count.textContent = String(data.ammo);
              detail.append(icon('ammo'), count);
            } else {
              detail.textContent = 'cuerpo a cuerpo';
            }
            slot.append(keycap(String(index + 1)), icon(id, 'icon slot__icon'), name, detail);
            return slot;
          }),
        );
      }

      if (data.inventoryVersion !== inventoryVersion) {
        inventoryVersion = data.inventoryVersion;
        const { used, slots } = data.backpack;
        setText(nodes.packCount, `${used}/${slots}`);
        write(nodes.packCount, 'className', `pack__count${used >= slots ? ' pack__count--full' : ''}`);

        // One tile per slot: an item fills as many slots as it has stacks,
        // and the free ones stay visible so the limit can be seen.
        const tiles: HTMLElement[] = [];
        for (const entry of data.items) {
          const stack = stackOf(entry.id);
          for (let left = entry.count; left > 0; left -= stack) {
            const amount = Math.min(stack, left);
            const tile = document.createElement('div');
            tile.className = `item${amount === stack ? ' item--full' : ''}`;
            tile.dataset.id = entry.id;
            tile.title = `${displayNameOf(entry.id)} · ${amount} de ${stack} por hueco`;
            const count = document.createElement('b');
            count.textContent = String(amount);
            tile.append(icon(entry.id, 'icon item__icon'), count);
            tiles.push(tile);
          }
        }
        for (let free = tiles.length; free < slots; free += 1) {
          const tile = document.createElement('div');
          tile.className = 'item item--free';
          tiles.push(tile);
        }
        nodes.inventory.replaceChildren(...tiles);
      }

      if (data.prompt) {
        write(nodes.prompt, 'hidden', false);
        const nextPrompt = `${data.prompt.key ?? ''}|${data.prompt.icon}|${data.prompt.text}`;
        if (nextPrompt !== promptKey) {
          promptKey = nextPrompt;
          const text = document.createElement('span');
          text.textContent = data.prompt.text;
          nodes.prompt.replaceChildren(
            ...(data.prompt.key ? [keycap(data.prompt.key)] : []),
            icon(data.prompt.icon),
            text,
          );
        }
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
