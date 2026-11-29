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
import type { PackEntry, Stored, WornPiece } from '../game/inventory.ts';
import type { ArmorSlot } from '../game/items.ts';
import type { ShelterLevel, ShelterStats } from '../game/shelter.ts';
import { ARMOR, ARMOR_SLOTS, displayNameOf, ITEMS, WEAPON_SLOTS, WEAPONS } from '../game/items.ts';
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
  shelter: {
    label: string;
    distance: number;
    atHome: boolean;
    stats: ShelterStats;
    /** The next level, null at the top. */
    next: ShelterLevel | null;
    /** Scrap a repair would spend now, and what a full one takes. */
    repair: { scrap: number; full: number };
    scrap: number;
    fuel: number;
    version: number;
  } | null;
  dead: boolean;
  respawnIn: number;
  weaponId: string;
  weaponChanged: boolean;
  weapons: string[];
  ammo: number;
  items: { id: string; count: number }[];
  /** Backpack slots in use and in total. */
  backpack: { used: number; slots: number; max: number };
  /** What fills the backpack's slots. */
  pack: PackEntry[];
  /** Armour worn, by place. */
  worn: Partial<Record<ArmorSlot, WornPiece>>;
  /** What the worn armour stops: from behind or the side, and from the front. */
  protection: { body: number; front: number };
  /** Repairing armour: durability per piece of scrap. */
  armorRepairPoints: number;
  /** Rounds in each carried firearm. */
  magazines: Record<string, number>;
  /** The reload in progress, 0..1. */
  reload: { id: string; progress: number } | null;
  /** The shelter's chest, only when the player is at home. */
  stash: Stored[] | null;
  stashVersion: number;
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

/** What the shelter window can ask for. */
export type ShelterAction = 'upgrade' | 'repair' | 'refuel';

/** What the backpack window can ask the game to do with something. */
export type ItemAction = 'use' | 'equip' | 'reload' | 'drop' | 'store' | 'take' | 'wear' | 'unwear' | 'mend';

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
    shelterWindow: byId('shelter-overlay'),
    shelterName: byId('shelter-name'),
    shelterBody: byId('shelter-body'),
    shelterClose: byId('shelter-close'),
    gearList: byId('gear-list'),
    armorText: byId('armor-text'),
    armorRow: byId('vital-armor'),
    stashSection: byId('stash-section'),
    stashList: byId('stash-list'),
    stashAway: byId('stash-away'),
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

  // Backpack window, Resident Evil style: the backpack's slots (weapons
  // spanning their size), the shelter's chest when at home, and a detail pane
  // that acts on whatever is selected. The game pauses while it is open.
  let onItemAction: (action: ItemAction, id: string) => void = () => {};
  let selected: { from: 'pack' | 'stash' | 'worn'; id: string } | null = null;
  let dropArmed = false;
  /** The last data seen, so a click can redraw the window without waiting a frame. */
  let lastData: HudData | null = null;

  const actionButton = (action: ItemAction, label: string, options: { key?: string; danger?: boolean; disabled?: boolean } = {}): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `button${options.danger ? ' button--danger' : ''}${options.danger && dropArmed ? ' is-armed' : ''}`;
    button.dataset.action = action;
    button.disabled = Boolean(options.disabled);
    button.append(document.createTextNode(label));
    if (options.key) button.append(keycap(options.key));
    return button;
  };

  const renderDetail = (): void => {
    const data = lastData;
    const fromPack = selected?.from === 'pack';
    const fromWorn = selected?.from === 'worn';
    const wornEntry = data && fromWorn ? Object.values(data.worn).find((piece) => piece?.id === selected?.id) : undefined;
    const entry = data && selected
      ? fromWorn
        ? wornEntry && { id: wornEntry.id, count: 1, durability: wornEntry.durability }
        : fromPack
          ? data.pack.find((item) => item.id === selected?.id)
          : data.stash?.find((item) => item.id === selected?.id)
      : undefined;
    if (!data || !selected || !entry) {
      selected = null;
      const empty = document.createElement('p');
      empty.className = 'pack__empty';
      empty.textContent = data && data.pack.length > 0
        ? 'Elige algo para ver qué es y qué puedes hacer con ello.'
        : 'La mochila está vacía. Registra edificios (F) para llenarla.';
      nodes.packDetail.replaceChildren(empty);
      return;
    }

    const id = entry.id;
    const weapon = WEAPONS[id];
    const title = document.createElement('h3');
    title.append(icon(id, 'icon pack__detail-icon'), document.createTextNode(displayNameOf(id)));
    const amount = document.createElement('p');
    amount.className = 'pack__amount';
    const description = document.createElement('p');
    description.className = 'pack__description';
    const piece = ARMOR[id];
    if (piece) {
      const durability = Math.ceil(entry.durability ?? piece.durability);
      amount.textContent = `Para un ${Math.round(piece.protection * 100)} % · aguante ${durability}/${piece.durability}${fromWorn ? ' · puesto' : ` · ${piece.size} ${piece.size === 1 ? 'hueco' : 'huecos'}`}`;
      description.textContent = ITEMS[id]?.description ?? '';
    } else if (weapon) {
      const parts = [`Ocupa ${weapon.size} ${weapon.size === 1 ? 'hueco' : 'huecos'}`];
      if (weapon.magazine) parts.push(`cargador ${entry.loaded ?? 0}/${weapon.magazine}`);
      amount.textContent = parts.join(' · ');
      description.textContent = `Daño ${weapon.damage} · alcance ${weapon.range} m${weapon.ammo ? ` · gasta ${weapon.perShot ?? 1} por disparo` : ' · silenciosa'}`;
    } else {
      const stack = stackOf(id);
      const slots = Math.ceil(entry.count / stack);
      amount.textContent = `×${entry.count} · ${stack} por hueco · ${slots} ${slots === 1 ? 'hueco' : 'huecos'}`;
      description.textContent = ITEMS[id]?.description ?? '';
    }

    const actions = document.createElement('div');
    actions.className = 'pack__actions';
    if (fromWorn && piece) {
      actions.append(actionButton('unwear', 'Quitártelo'));
      const missing = piece.durability - (entry.durability ?? piece.durability);
      if (missing > 0.5) {
        const cost = Math.ceil(missing / data.armorRepairPoints);
        actions.append(actionButton('mend', data.stash ? `Reparar (${cost} chatarra)` : 'Reparar (en el refugio)', { disabled: !data.stash }));
      }
    } else if (!fromPack) {
      actions.append(actionButton('take', 'Sacar a la mochila'));
    } else {
      if (piece) {
        actions.append(actionButton('wear', 'Ponértelo'));
      } else if (weapon) {
        const inHand = data.weaponId === id;
        actions.append(actionButton('equip', inHand ? 'En la mano' : 'Empuñar', { disabled: inHand }));
        if (weapon.magazine && weapon.ammo) {
          const reserve = data.items.find((item) => item.id === weapon.ammo)?.count ?? 0;
          const full = (entry.loaded ?? 0) >= weapon.magazine;
          actions.append(actionButton('reload', 'Recargar', { key: 'R', disabled: full || reserve === 0 }));
        }
      } else if (ITEMS[id]?.use) {
        actions.append(actionButton('use', 'Usar', { key: ITEMS[id].use }));
      }
      if (data.stash) actions.append(actionButton('store', 'Guardar en el baúl'));
      actions.append(
        actionButton('drop', dropArmed ? `¿Seguro? Tirar${weapon ? '' : ` ×${entry.count}`}` : 'Tirar', { danger: true }),
      );
    }
    nodes.packDetail.replaceChildren(title, amount, description, actions);
  };

  /** A tile of the window: an icon, a count in the corner, spanning `size` slots. */
  const tile = (from: 'pack' | 'stash' | 'worn', id: string, label: string, size = 1, full = false): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    const isSelected = selected?.from === from && selected.id === id;
    button.className = `item${full ? ' item--full' : ''}${isSelected ? ' item--selected' : ''}${size > 1 ? ' item--wide' : ''}`;
    button.style.gridColumn = size > 1 ? `span ${size}` : '';
    button.dataset.id = id;
    button.dataset.from = from;
    button.title = displayNameOf(id);
    const count = document.createElement('b');
    count.textContent = label;
    button.append(icon(id, 'icon item__icon'), count);
    return button;
  };

  const renderWindow = (): void => {
    const data = lastData;
    if (!data) return;
    const { used, slots } = data.backpack;
    for (const count of [nodes.packCount, nodes.packCountWindow]) {
      setText(count, `${used}/${slots}`);
      write(count, 'className', `pack__count${used >= slots ? ' pack__count--full' : ''}`);
    }

    // Backpack: weapons first (two slots for long guns), then a tile per
    // stack, then the free slots, so the limit is in plain sight.
    const tiles: HTMLElement[] = [];
    for (const entry of data.pack) {
      if (entry.armor) {
        const piece = ARMOR[entry.id];
        tiles.push(tile('pack', entry.id, `${Math.round(((entry.durability ?? piece.durability) / piece.durability) * 100)}%`, entry.size));
        continue;
      }
      if (entry.weapon) {
        const weapon = WEAPONS[entry.id];
        tiles.push(tile('pack', entry.id, weapon.magazine ? `${entry.loaded ?? 0}/${weapon.magazine}` : '', entry.size));
        continue;
      }
      const stack = stackOf(entry.id);
      for (let left = entry.count; left > 0; left -= stack) {
        const amount = Math.min(stack, left);
        tiles.push(tile('pack', entry.id, String(amount), 1, amount === stack));
      }
    }
    for (let free = used; free < slots; free += 1) {
      const empty = document.createElement('div');
      empty.className = 'item item--free';
      tiles.push(empty);
    }
    nodes.inventory.replaceChildren(...tiles);

    // Equipment: a place per piece, empty ones as dim silhouettes.
    nodes.gearList.replaceChildren(
      ...ARMOR_SLOTS.map((place) => {
        const piece = data.worn[place.id];
        const cell = document.createElement('div');
        cell.className = 'gear__cell';
        if (piece) {
          const max = ARMOR[piece.id].durability;
          const button = tile('worn', piece.id, `${Math.round((piece.durability / max) * 100)}%`);
          const wear = document.createElement('i');
          wear.className = 'gear__wear';
          wear.style.width = `${Math.round((piece.durability / max) * 100)}%`;
          button.append(wear);
          cell.append(button);
        } else {
          const empty = document.createElement('div');
          empty.className = 'item item--free gear__empty';
          empty.title = `${place.name}: nada puesto`;
          empty.append(icon(place.icon, 'icon item__icon'));
          cell.append(empty);
        }
        const label = document.createElement('span');
        label.textContent = place.name;
        cell.append(label);
        return cell;
      }),
    );

    // The chest, only at home.
    write(nodes.stashSection, 'hidden', data.stash === null);
    write(nodes.stashAway, 'hidden', data.stash !== null);
    if (data.stash) {
      nodes.stashList.replaceChildren(
        ...(data.stash.length > 0
          ? data.stash.map((entry) =>
              tile('stash', entry.id, WEAPONS[entry.id] ? (WEAPONS[entry.id].magazine ? `${entry.loaded ?? 0}/${WEAPONS[entry.id].magazine}` : '') : String(entry.count)),
            )
          : [Object.assign(document.createElement('p'), { className: 'pack__empty', textContent: 'Vacío. Guarda aquí lo que no quieras llevar encima.' })]),
      );
    }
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
  const onTileClick = (event: Event): void => {
    const target = (event.target as Element | null)?.closest<HTMLElement>('.item[data-id]');
    if (!target?.dataset.id) return;
    const from = target.dataset.from;
    selected = { from: from === 'stash' ? 'stash' : from === 'worn' ? 'worn' : 'pack', id: target.dataset.id };
    dropArmed = false;
    renderWindow();
  };
  nodes.inventory.addEventListener('click', onTileClick);
  nodes.gearList.addEventListener('click', onTileClick);
  nodes.stashList.addEventListener('click', onTileClick);
  nodes.packDetail.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button[data-action]');
    if (!button || button.disabled || !selected) return;
    const action = button.dataset.action as ItemAction;
    if (action === 'drop' && !dropArmed) {
      // Dropping loses it for good: the button asks once more.
      dropArmed = true;
      renderDetail();
      return;
    }
    dropArmed = false;
    onItemAction(action, selected.id);
  });

  // Shelter window: level, palisade, generator, and what the next level brings.
  let onShelterAction: (action: ShelterAction) => void = () => {};
  let shelterKey = '';

  const meter = (value: number, max: number, tone: string): HTMLElement => {
    const bar = document.createElement('div');
    bar.className = `bar bar--meter bar--${tone}`;
    const fill = document.createElement('i');
    fill.style.width = `${Math.round((max > 0 ? value / max : 0) * 100)}%`;
    bar.append(fill);
    return bar;
  };

  const section = (title: string, iconName: string): HTMLElement => {
    const block = document.createElement('section');
    block.className = 'shelter-window__section';
    const heading = document.createElement('h3');
    heading.append(icon(iconName), document.createTextNode(title));
    block.append(heading);
    return block;
  };

  const shelterButton = (action: ShelterAction, label: string, disabled: boolean): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button';
    button.dataset.action = action;
    button.disabled = disabled;
    button.textContent = label;
    return button;
  };

  const line = (text: string, className = 'shelter-window__line'): HTMLElement => {
    const p = document.createElement('p');
    p.className = className;
    p.textContent = text;
    return p;
  };

  const perks = (level: { safeRadius: number; regen: number; needs: number }): string[] => [
    `Sin infectados nuevos a ${level.safeRadius} m`,
    `Te curas ×${level.regen} más rápido`,
    `Hambre y sed ×${level.needs.toString().replace('.', ',')}`,
  ];

  const renderShelter = (data: HudData): void => {
    const info = data.shelter;
    if (!info) {
      nodes.shelterWindow.hidden = true;
      return;
    }
    const { stats } = info;
    nodes.shelterName.textContent = info.label;
    const parts: HTMLElement[] = [];

    // Level, as pips.
    const level = document.createElement('div');
    level.className = 'shelter-window__level';
    const pips = document.createElement('span');
    pips.className = 'pips';
    for (let i = 1; i <= 3; i += 1) {
      const pip = document.createElement('i');
      pip.className = i <= stats.level ? 'pip pip--on' : 'pip';
      pips.append(pip);
    }
    const levelName = document.createElement('b');
    levelName.textContent = `Nivel ${stats.level} · ${stats.name}`;
    level.append(pips, levelName);
    parts.push(level);

    // The palisade.
    const wall = section('Empalizada', 'shelter');
    const wallState = document.createElement('div');
    wallState.className = 'shelter-window__row';
    wallState.append(meter(stats.barricade, stats.barricadeMax, stats.intact ? (stats.barricade / stats.barricadeMax > 0.35 ? 'good' : 'warn') : 'bad'));
    const wallNumber = document.createElement('b');
    wallNumber.textContent = `${Math.ceil(stats.barricade)}/${stats.barricadeMax}`;
    wallState.append(wallNumber);
    wall.append(wallState);
    wall.append(line(stats.intact
      ? 'Mientras aguante, los infectados no entran: golpean la empalizada.'
      : '¡Rota! El refugio no te protege hasta que la repares.', stats.intact ? 'shelter-window__line' : 'shelter-window__line shelter-window__line--bad'));
    const full = stats.barricade >= stats.barricadeMax;
    wall.append(shelterButton(
      'repair',
      full ? 'Entera' : info.repair.scrap > 0 ? `Reparar (${info.repair.scrap} chatarra${info.repair.scrap < info.repair.full ? ', parcial' : ''})` : 'Reparar (sin chatarra)',
      full || info.repair.scrap === 0,
    ));
    parts.push(wall);

    // The generator, from level 3.
    if (stats.generator) {
      const generator = section('Generador', 'fuel');
      const state = document.createElement('div');
      state.className = 'shelter-window__row';
      state.append(meter(stats.fuel, stats.fuelMax, stats.powered ? 'good' : 'bad'));
      const minutes = document.createElement('b');
      minutes.textContent = stats.powered ? `${Math.ceil(stats.fuel / 60)} min` : 'Parado';
      state.append(minutes);
      generator.append(state);
      generator.append(line(stats.powered
        ? 'En marcha: el refugio da todo lo del nivel 3.'
        : 'Sin combustible funciona como el nivel 2.'));
      generator.append(shelterButton('refuel', `Repostar (1 combustible · tienes ${info.fuel})`, info.fuel === 0 || stats.fuel > stats.fuelMax - 300));
      parts.push(generator);
    }

    // What it gives now.
    const now = section('Ahora te da', 'survive');
    const list = document.createElement('ul');
    list.className = 'shelter-window__perks';
    const current = stats.intact ? perks(stats) : ['Nada mientras la empalizada esté rota'];
    for (const text of [...current, 'Baúl sin límite', 'Reapareces aquí si caes']) {
      const item = document.createElement('li');
      item.textContent = text;
      list.append(item);
    }
    now.append(list);
    parts.push(now);

    // The next level.
    if (info.next) {
      const next = section(`Mejorar a nivel ${stats.level + 1} · ${info.next.name}`, 'scrap');
      const list2 = document.createElement('ul');
      list2.className = 'shelter-window__perks shelter-window__perks--next';
      for (const text of [...perks(info.next), `Empalizada de ${info.next.barricade}`, ...(info.next.generator ? ['Generador: gasta combustible'] : [])]) {
        const item = document.createElement('li');
        item.textContent = text;
        list2.append(item);
      }
      next.append(list2);
      const cost = [`${info.next.scrap} chatarra (tienes ${info.scrap})`];
      if (info.next.fuel) cost.push(`${info.next.fuel} combustible (tienes ${info.fuel})`);
      next.append(line(`Cuesta ${cost.join(' y ')}`));
      next.append(shelterButton('upgrade', 'Mejorar', info.scrap < info.next.scrap || info.fuel < info.next.fuel));
      parts.push(next);
    } else {
      parts.push(line('Tu refugio está al máximo.', 'shelter-window__line shelter-window__line--top'));
    }

    nodes.shelterBody.replaceChildren(...parts);
  };

  const setShelterOpen = (open: boolean): void => {
    nodes.shelterWindow.hidden = !open;
    shelterKey = '';
    if (open && lastData) renderShelter(lastData);
  };

  nodes.shelterClose.addEventListener('click', () => setShelterOpen(false));
  nodes.shelterWindow.addEventListener('click', (event) => {
    if (event.target === nodes.shelterWindow) setShelterOpen(false);
  });
  nodes.shelterBody.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button[data-action]');
    if (!button || button.disabled) return;
    onShelterAction(button.dataset.action as ShelterAction);
  });

  let log: { text: string, tone: string, until: number }[] = [];
  let logDirty = false;
  let packKey = '';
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
    /** Who handles what the shelter window asks for. */
    onShelterAction: (handler: (action: ShelterAction) => void): void => {
      onShelterAction = handler;
    },

    /**
     * Opens or closes the shelter window (G at home). Only at home.
     * @param [open] forces a state instead of toggling
     */
    toggleShelter: (open?: boolean): void => {
      const wanted = open === undefined ? nodes.shelterWindow.hidden !== false : open;
      setShelterOpen(wanted && Boolean(lastData?.shelter?.atHome));
    },

    isShelterOpen: (): boolean => nodes.shelterWindow.hidden === false,

    /** Who handles what the backpack window asks for. */
    onItemAction: (handler: (action: ItemAction, id: string) => void): void => {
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

    isBackpackOpen: (): boolean => nodes.pack.hidden === false,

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

      const { body, front } = data.protection;
      setText(
        nodes.armorText,
        body === 0 && front === 0
          ? 'Sin protección'
          : front > body + 0.005
            ? `Protección ${Math.round(body * 100)} % · ${Math.round(front * 100)} % de frente`
            : `Protección ${Math.round(body * 100)} %`,
      );
      write(nodes.armorRow, 'className', `vital__armor${body === 0 && front === 0 ? ' vital__armor--none' : ''}`);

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

      const homeInfo = data.shelter;
      const wallRatio = homeInfo ? homeInfo.stats.barricade / homeInfo.stats.barricadeMax : 1;
      const where = homeInfo ? (homeInfo.atHome ? 'En tu refugio' : `Refugio a ${Math.round(homeInfo.distance)} m`) : 'Sin refugio';
      setText(
        nodes.shelter,
        !homeInfo
          ? where
          : !homeInfo.stats.intact
            ? `${where} · ¡empalizada rota!`
            : wallRatio < 1
              ? `${where} · empalizada ${Math.round(wallRatio * 100)}%`
              : where,
      );
      write(nodes.shelterChip, 'className', `shelter-chip${homeInfo && !homeInfo.stats.intact ? ' shelter-chip--bad' : ''}`);
      if (nodes.shelterWindow.hidden === false) {
        if (!homeInfo?.atHome) setShelterOpen(false);
        else {
          const nextShelter = `${homeInfo.version}|${homeInfo.scrap}|${homeInfo.fuel}`;
          if (nextShelter !== shelterKey) {
            shelterKey = nextShelter;
            renderShelter(data);
          }
        }
      }
      write(
        nodes.shelterChip,
        'title',
        data.shelter
          ? `${data.shelter.label} · nivel ${data.shelter.stats.level}${data.shelter.atHome ? ' · G para abrirlo' : ''}`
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
      const reloadStep = data.reload ? Math.round(data.reload.progress * 10) : -1;
      const nextHotbar = `${data.weapons.join(',')}|${data.weaponId}|${data.ammo}|${JSON.stringify(data.magazines)}|${reloadStep}`;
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
            // and firearms show the magazine and, small, what is left to reload.
            const inMagazine = data.magazines[id] ?? 0;
            slot.title = weapon.magazine ? `${weapon.name} · ${inMagazine}/${weapon.magazine} · ${data.ammo} en la mochila` : weapon.name;
            slot.append(keycap(String(index + 1)), icon(id, 'icon slot__icon'));
            if (weapon.magazine) {
              const ammo = document.createElement('b');
              ammo.className = `slot__ammo${inMagazine < (weapon.perShot ?? 1) ? ' slot__ammo--empty' : ''}`;
              ammo.textContent = String(inMagazine);
              const reserve = document.createElement('small');
              reserve.textContent = `/${data.ammo}`;
              ammo.append(reserve);
              slot.append(ammo);
              if (data.reload?.id === id) {
                const bar = document.createElement('i');
                bar.className = 'slot__reload';
                bar.style.width = `${Math.round(data.reload.progress * 100)}%`;
                slot.append(bar);
              }
            }
            return slot;
          }),
        );
      }

      lastData = data;
      const nextPack = `${data.inventoryVersion}|${data.stashVersion}|${data.stash === null ? 0 : 1}|${data.weaponId}|${JSON.stringify(data.worn)}`;
      if (nextPack !== packKey) {
        packKey = nextPack;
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
