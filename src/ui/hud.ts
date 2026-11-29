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
import { displayNameOf, ITEMS, WEAPON_SLOTS, WEAPONS } from '../game/items.ts';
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
  else if (key === 'title') node.title = String(value);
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
    packCountWindow: byId('pack-count-window'),
    pack: byId('pack-overlay'),
    packButton: byId('pack-button'),
    packClose: byId('pack-close'),
    packWeapons: byId('pack-weapons'),
    packDetail: byId('pack-detail'),
    shelterChip: byId('shelter-chip'),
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

  // Backpack window: a click selects a slot, the detail pane acts on it.
  let onItemAction: (action: 'use' | 'drop', id: string) => void = () => {};
  let selectedId: string | null = null;
  let dropArmed = false;
  /** The last data seen, so a click can redraw the window without waiting a frame. */
  let lastData: HudData | null = null;

  const renderDetail = (): void => {
    const data = lastData;
    const entry = data && selectedId ? data.items.find((item) => item.id === selectedId) : null;
    if (!data || !entry) {
      selectedId = null;
      const empty = document.createElement('p');
      empty.className = 'pack__empty';
      empty.textContent = data && data.items.length > 0
        ? 'Elige un objeto para ver qué hace.'
        : 'La mochila está vacía. Registra edificios (F) para llenarla.';
      nodes.packDetail.replaceChildren(empty);
      return;
    }
    const item = ITEMS[entry.id];
    const stack = stackOf(entry.id);
    const title = document.createElement('h3');
    title.append(icon(entry.id, 'icon pack__detail-icon'), document.createTextNode(displayNameOf(entry.id)));
    const amount = document.createElement('p');
    amount.className = 'pack__amount';
    const slots = Math.ceil(entry.count / stack);
    amount.textContent = `×${entry.count} · ${stack} por hueco · ocupa ${slots} ${slots === 1 ? 'hueco' : 'huecos'}`;
    const description = document.createElement('p');
    description.className = 'pack__description';
    description.textContent = item?.description ?? '';
    const actions = document.createElement('div');
    actions.className = 'pack__actions';
    if (item?.use) {
      const use = document.createElement('button');
      use.type = 'button';
      use.className = 'button';
      use.dataset.action = 'use';
      use.append(document.createTextNode('Usar'), keycap(item.use));
      actions.append(use);
    }
    const drop = document.createElement('button');
    drop.type = 'button';
    drop.className = `button button--danger${dropArmed ? ' is-armed' : ''}`;
    drop.dataset.action = 'drop';
    drop.textContent = dropArmed ? `¿Seguro? Tirar ×${entry.count}` : 'Tirar';
    actions.append(drop);
    nodes.packDetail.replaceChildren(title, amount, description, actions);
  };

  const renderWindow = (): void => {
    const data = lastData;
    if (!data) return;
    const { used, slots } = data.backpack;
    for (const count of [nodes.packCount, nodes.packCountWindow]) {
      setText(count, `${used}/${slots}`);
      write(count, 'className', `pack__count${used >= slots ? ' pack__count--full' : ''}`);
    }

    // One tile per slot: an item fills as many slots as it has stacks, and
    // the free ones stay visible so the limit can be seen.
    const tiles: HTMLElement[] = [];
    for (const entry of data.items) {
      const stack = stackOf(entry.id);
      for (let left = entry.count; left > 0; left -= stack) {
        const amount = Math.min(stack, left);
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.className = `item${amount === stack ? ' item--full' : ''}${entry.id === selectedId ? ' item--selected' : ''}`;
        tile.dataset.id = entry.id;
        tile.title = displayNameOf(entry.id);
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

    nodes.packWeapons.replaceChildren(
      ...WEAPON_SLOTS.map((kind, index: number) => {
        const row = document.createElement('div');
        const id = data.weapons.find((carried) => WEAPONS[carried].slot === kind.id) ?? null;
        row.className = `pack__weapon${id && id === data.weaponId ? ' pack__weapon--active' : ''}${id ? '' : ' pack__weapon--missing'}`;
        const name = document.createElement('span');
        name.textContent = id ? WEAPONS[id].name : `${kind.name} (ninguna)`;
        row.append(keycap(String(index + 1)), icon(id ?? kind.icon, 'icon pack__weapon-icon'), name);
        return row;
      }),
    );
    renderDetail();
  };

  const setBackpackOpen = (open: boolean): void => {
    nodes.pack.hidden = !open;
    dropArmed = false;
    if (open) renderWindow();
  };

  nodes.packButton.addEventListener('click', () => setBackpackOpen(nodes.pack.hidden !== false));
  nodes.packClose.addEventListener('click', () => setBackpackOpen(false));
  nodes.pack.addEventListener('click', (event) => {
    // A click on the dimmed backdrop closes, like any game window.
    if (event.target === nodes.pack) setBackpackOpen(false);
  });
  nodes.inventory.addEventListener('click', (event) => {
    const tile = (event.target as Element | null)?.closest<HTMLElement>('.item[data-id]');
    if (!tile?.dataset.id) return;
    selectedId = tile.dataset.id;
    dropArmed = false;
    renderWindow();
  });
  nodes.packDetail.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLElement>('button[data-action]');
    if (!button || !selectedId) return;
    if (button.dataset.action === 'use') {
      onItemAction('use', selectedId);
    } else if (!dropArmed) {
      // Dropping loses the whole item: the button asks once more.
      dropArmed = true;
      renderDetail();
    } else {
      dropArmed = false;
      onItemAction('drop', selectedId);
    }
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

    /**
     * Opens or closes the backpack window (I, Tab, or its button).
     * @param [open] forces a state instead of toggling
     */
    toggleBackpack: (open?: boolean): void => setBackpackOpen(open === undefined ? nodes.pack.hidden !== false : open),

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
          ? data.shelter.distance < 10
            ? 'En tu refugio'
            : `Refugio a ${Math.round(data.shelter.distance)} m`
          : 'Sin refugio',
      );
      write(
        nodes.shelterChip,
        'title',
        data.shelter
          ? data.shelter.label
          : `Vacía un edificio registrándolo y pulsa G junto a él (${SHELTER.SCRAP_COST} chatarra)`,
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
          // A slot per weapon, always: the ones not found yet show as dim
          // silhouettes, so the player knows what there is to find and the
          // keys never move.
          ...WEAPON_SLOTS.map((kind, index: number) => {
            const id = data.weapons.find((carried) => WEAPONS[carried].slot === kind.id) ?? null;
            const slot = document.createElement('div');
            slot.className = `slot${id && id === data.weaponId ? ' slot--active' : ''}${id ? '' : ' slot--missing'}`;
            if (!id) {
              slot.title = `${kind.name} · aún no tienes ninguna`;
              slot.append(keycap(String(index + 1)), icon(kind.icon, 'icon slot__icon'));
              return slot;
            }
            const weapon = WEAPONS[id];
            // Icon only: the name is in the tooltip, the key in the corner,
            // and firearms show the rounds left.
            slot.title = weapon.ammo ? `${weapon.name} · ${data.ammo} balas` : weapon.name;
            slot.append(keycap(String(index + 1)), icon(id, 'icon slot__icon'));
            if (weapon.ammo) {
              const ammo = document.createElement('b');
              ammo.className = `slot__ammo${data.ammo < (weapon.perShot ?? 1) ? ' slot__ammo--empty' : ''}`;
              ammo.textContent = String(data.ammo);
              slot.append(ammo);
            }
            return slot;
          }),
        );
      }

      lastData = data;
      if (data.inventoryVersion !== inventoryVersion || data.weaponChanged) {
        inventoryVersion = data.inventoryVersion;
        const { used, slots } = data.backpack;
        setText(nodes.packCount, `${used}/${slots}`);
        write(nodes.packCount, 'className', `pack__count${used >= slots ? ' pack__count--full' : ''}`);
        // The window is only built while it is open.
        if (!nodes.pack.hidden) renderWindow();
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
