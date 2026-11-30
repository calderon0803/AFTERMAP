/**
 * Items, weapons and loot tables.
 *
 * Pure data and pure functions: no Three.js, no DOM. The looting roll takes its
 * randomness as an argument so a server could replay it and get the same bag.
 */

/** Everything that can end up in the backpack. */
import type { LOOT } from '../config/game.config.ts';

/** `use` is the key that uses it, for items that can be used on the spot. */
export type Item = { name: string; short: string; description: string; use?: string };

export const ITEMS: Record<string, Item> = {
  food: { name: 'Comida', short: 'COM', description: 'Quita el hambre. Sin comer no recuperas salud.', use: 'C' },
  water: { name: 'Agua', short: 'AGU', description: 'Quita la sed. Correr da más sed.', use: 'B' },
  bandage: { name: 'Vendas', short: 'VEN', description: 'Cura 32 puntos de salud.', use: 'H' },
  scrap: { name: 'Chatarra', short: 'CHA', description: 'Con 5 fortificas un edificio vacío como refugio (G).' },
  fuel: { name: 'Combustible', short: 'CMB', description: 'Todavía no tiene uso. Ocupa sitio.' },
  ammo: { name: 'Munición', short: 'MUN', description: 'Para recargar la pistola, la escopeta (2 por disparo) y el rifle (R).' },
  pouch: { name: 'Riñonera', short: 'RIÑ', description: 'Amplía la mochila 2 huecos. Se pone al cogerla.' },
  helmet: { name: 'Casco de moto', short: 'CAS', description: 'Protege la cabeza: quita un 20 % del daño.' },
  jacket: { name: 'Chaqueta de cuero', short: 'CHQ', description: 'Algo de protección para el torso: quita un 15 % del daño.' },
  vest: { name: 'Chaleco antibalas', short: 'CHL', description: 'Protege el torso: quita un 35 % del daño. Pesa: ocupa 2 huecos en la mochila.' },
  shield: {
    name: 'Escudo antidisturbios',
    short: 'ESC',
    description: 'Para el 60 % de los golpes que te llegan de frente. Con escopeta o rifle, que van a dos manos, no sirve.',
  },
};

/** Where a piece of armour is worn. */
export type ArmorSlot = 'head' | 'torso' | 'shield';

/**
 * Armour. Each piece is unique (like a weapon) and wears out: it soaks up
 * `protection` of every blow it covers, losing that much durability, and
 * breaks at zero. Worn, it takes no backpack slot; carried, it takes `size`.
 */
export type Armor = { slot: ArmorSlot; protection: number; durability: number; size: number };

export const ARMOR: Record<string, Armor> = {
  helmet: { slot: 'head', protection: 0.2, durability: 120, size: 1 },
  jacket: { slot: 'torso', protection: 0.15, durability: 100, size: 1 },
  vest: { slot: 'torso', protection: 0.35, durability: 200, size: 2 },
  shield: { slot: 'shield', protection: 0.6, durability: 250, size: 2 },
};

/** The equipment strip, in order, with the name of each place. */
export const ARMOR_SLOTS: { id: ArmorSlot; name: string; icon: string }[] = [
  { id: 'head', name: 'Cabeza', icon: 'helmet' },
  { id: 'torso', name: 'Torso', icon: 'vest' },
  { id: 'shield', name: 'Escudo', icon: 'shield' },
];

/**
 * Weapons. `ammo` names the item a shot consumes, or null for melee.
 * Range is in meters, cooldown in seconds, spread the half angle of the cone.
 */
export type Weapon = {
  name: string;
  /** Hotbar slot (WEAPON_SLOTS) it goes in. */
  slot: string;
  damage: number;
  range: number;
  cooldown: number;
  /** Item a shot consumes, or null for melee. */
  ammo: string | null;
  perShot?: number;
  /** Rounds the weapon holds; firing takes them from here, R refills it from the backpack. */
  magazine?: number;
  reloadSeconds?: number;
  /** Backpack slots it takes (fists take none: they are not an item). */
  size: number;
  spread: number;
  noise: number;
};

export const WEAPONS: Record<string, Weapon> = {
  fists: { name: 'Puños', slot: 'melee', size: 0, damage: 9, range: 1.7, cooldown: 0.5, ammo: null, spread: 30, noise: 8 },
  crowbar: { name: 'Palanca', slot: 'melee', size: 1, damage: 27, range: 2.3, cooldown: 0.6, ammo: null, spread: 34, noise: 10 },
  pistol: {
    name: 'Pistola', slot: 'handgun', size: 1, damage: 38, range: 26, cooldown: 0.42,
    ammo: 'ammo', perShot: 1, magazine: 12, reloadSeconds: 1.4, spread: 7, noise: 55,
  },
  shotgun: {
    name: 'Escopeta', slot: 'shotgun', size: 2, damage: 74, range: 13, cooldown: 0.95,
    ammo: 'ammo', perShot: 2, magazine: 8, reloadSeconds: 2.4, spread: 26, noise: 70,
  },
  rifle: {
    name: 'Rifle', slot: 'rifle', size: 2, damage: 56, range: 52, cooldown: 0.72,
    ammo: 'ammo', perShot: 1, magazine: 5, reloadSeconds: 2, spread: 3, noise: 80,
  },
};

/**
 * The hotbar: one slot per kind of weapon, with a fixed key (1-4). A slot
 * holds the best weapon of its kind the player carries, so a crowbar takes
 * the place of bare fists instead of adding a second melee slot.
 */
export const WEAPON_SLOTS: { id: string; name: string; icon: string }[] = [
  { id: 'melee', name: 'Cuerpo a cuerpo', icon: 'fists' },
  { id: 'handgun', name: 'Pistola', icon: 'pistol' },
  { id: 'shotgun', name: 'Escopeta', icon: 'shotgun' },
  { id: 'rifle', name: 'Rifle', icon: 'rifle' },
];

/**
 * The weapon a slot holds: the most damaging one of its kind that is carried.
 * @returns null when none of that kind is carried
 */
export const weaponForSlot = (slot: string, carried: (id: string) => boolean): string | null => {
  let best: string | null = null;
  for (const [id, weapon] of Object.entries(WEAPONS)) {
    if (weapon.slot !== slot || !carried(id)) continue;
    if (!best || weapon.damage > WEAPONS[best].damage) best = id;
  }
  return best;
};

/**
 * What each kind of building tends to hold. `weight` is relative within a table.
 */
const LOOT_TABLES: Record<string, { id: string, weight: number, min: number, max: number }[]> = {
  residential: [
    { id: 'food', weight: 34, min: 1, max: 3 },
    { id: 'water', weight: 26, min: 1, max: 3 },
    { id: 'bandage', weight: 16, min: 1, max: 2 },
    { id: 'scrap', weight: 14, min: 1, max: 2 },
    { id: 'ammo', weight: 8, min: 2, max: 6 },
    { id: 'crowbar', weight: 2, min: 1, max: 1 },
    { id: 'pouch', weight: 2, min: 1, max: 1 },
    { id: 'jacket', weight: 3, min: 1, max: 1 },
    { id: 'helmet', weight: 2, min: 1, max: 1 },
  ],
  commercial: [
    { id: 'food', weight: 30, min: 2, max: 5 },
    { id: 'water', weight: 24, min: 2, max: 4 },
    { id: 'ammo', weight: 18, min: 3, max: 9 },
    { id: 'bandage', weight: 12, min: 1, max: 3 },
    { id: 'scrap', weight: 10, min: 1, max: 3 },
    { id: 'pistol', weight: 4, min: 1, max: 1 },
    { id: 'shotgun', weight: 2, min: 1, max: 1 },
    { id: 'pouch', weight: 3, min: 1, max: 1 },
    { id: 'jacket', weight: 3, min: 1, max: 1 },
    { id: 'helmet', weight: 2, min: 1, max: 1 },
  ],
  industrial: [
    { id: 'scrap', weight: 34, min: 2, max: 6 },
    { id: 'fuel', weight: 24, min: 1, max: 4 },
    { id: 'ammo', weight: 18, min: 4, max: 10 },
    { id: 'crowbar', weight: 10, min: 1, max: 1 },
    { id: 'food', weight: 8, min: 1, max: 2 },
    { id: 'rifle', weight: 3, min: 1, max: 1 },
    { id: 'shotgun', weight: 3, min: 1, max: 1 },
    { id: 'helmet', weight: 4, min: 1, max: 1 },
  ],
  civic: [
    { id: 'bandage', weight: 32, min: 2, max: 5 },
    { id: 'water', weight: 20, min: 2, max: 4 },
    { id: 'ammo', weight: 20, min: 3, max: 8 },
    { id: 'food', weight: 16, min: 1, max: 3 },
    { id: 'rifle', weight: 6, min: 1, max: 1 },
    { id: 'pistol', weight: 6, min: 1, max: 1 },
    { id: 'pouch', weight: 4, min: 1, max: 1 },
    { id: 'vest', weight: 4, min: 1, max: 1 },
    { id: 'shield', weight: 3, min: 1, max: 1 },
    { id: 'helmet', weight: 3, min: 1, max: 1 },
  ],
  other: [
    { id: 'scrap', weight: 36, min: 1, max: 3 },
    { id: 'food', weight: 26, min: 1, max: 2 },
    { id: 'water', weight: 22, min: 1, max: 2 },
    { id: 'ammo', weight: 12, min: 1, max: 4 },
    { id: 'pistol', weight: 4, min: 1, max: 1 },
  ],
};

/**
 * Seconds a building takes to search. Floor space dominates, height adds on top:
 * a tower block is a long, loud job, a corner shop is quick.
 * @param loot LOOT config
 */
export const lootDurationOf = (building: { area: number; levels: number | null }, loot: typeof LOOT): number =>
  Math.min(
    loot.BASE_SECONDS +
      (building.area ?? 60) * loot.SECONDS_PER_SQUARE_METER +
      (building.levels ?? 2) * loot.SECONDS_PER_LEVEL,
    loot.MAX_SECONDS,
  );

/**
 * Rolls the contents of a building.
 */
export const rollLoot = (building: { kind: string, area: number, levels: number | null }, random: () => number): { id: string, count: number }[] => {
  const table = LOOT_TABLES[building.kind] ?? LOOT_TABLES.other;
  const total = table.reduce((sum, entry) => sum + entry.weight, 0);
  const rolls = Math.max(1, Math.min(Math.round(1 + (building.area ?? 60) / 130), 9));

  const bag: Map<string, number> = new Map();

  for (let i = 0; i < rolls; i += 1) {
    let ticket = random() * total;
    const entry = table.find((candidate) => (ticket -= candidate.weight) <= 0) ?? table[0];

    // Weapons and armour are one-offs: finding the same rifle twice is just noise.
    if ((WEAPONS[entry.id] || ARMOR[entry.id]) && bag.has(entry.id)) continue;

    const count = entry.min + Math.floor(random() * (entry.max - entry.min + 1));
    bag.set(entry.id, (bag.get(entry.id) ?? 0) + count);
  }

  return [...bag.entries()].map(([id, count]) => ({ id, count }));
};

export const displayNameOf = (id: string): string => ITEMS[id]?.name ?? WEAPONS[id]?.name ?? id;
