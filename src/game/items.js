/**
 * Items, weapons and loot tables.
 *
 * Pure data and pure functions: no Three.js, no DOM. The looting roll takes its
 * randomness as an argument so a server could replay it and get the same bag.
 */

/** Everything that can end up in the backpack. */
export const ITEMS = {
  food: { name: 'Comida', short: 'COM' },
  water: { name: 'Agua', short: 'AGU' },
  bandage: { name: 'Vendas', short: 'VEN' },
  scrap: { name: 'Chatarra', short: 'CHA' },
  fuel: { name: 'Combustible', short: 'CMB' },
  ammo: { name: 'Munición', short: 'MUN' },
};

/**
 * Weapons. `ammo` names the item a shot consumes, or null for melee.
 * Range is in meters, cooldown in seconds, spread the half angle of the cone.
 */
export const WEAPONS = {
  fists: { name: 'Puños', damage: 9, range: 1.7, cooldown: 0.5, ammo: null, spread: 30, noise: 8 },
  crowbar: { name: 'Palanca', damage: 27, range: 2.3, cooldown: 0.6, ammo: null, spread: 34, noise: 10 },
  pistol: { name: 'Pistola', damage: 38, range: 26, cooldown: 0.42, ammo: 'ammo', perShot: 1, spread: 7, noise: 55 },
  shotgun: { name: 'Escopeta', damage: 74, range: 13, cooldown: 0.95, ammo: 'ammo', perShot: 2, spread: 26, noise: 70 },
  rifle: { name: 'Rifle', damage: 56, range: 52, cooldown: 0.72, ammo: 'ammo', perShot: 1, spread: 3, noise: 80 },
};

/** Order weapons are cycled in, weakest first. */
export const WEAPON_ORDER = ['fists', 'crowbar', 'pistol', 'shotgun', 'rifle'];

/**
 * What each kind of building tends to hold. `weight` is relative within a table.
 * @type {Record<string, { id: string, weight: number, min: number, max: number }[]>}
 */
const LOOT_TABLES = {
  residential: [
    { id: 'food', weight: 34, min: 1, max: 3 },
    { id: 'water', weight: 26, min: 1, max: 3 },
    { id: 'bandage', weight: 16, min: 1, max: 2 },
    { id: 'scrap', weight: 14, min: 1, max: 2 },
    { id: 'ammo', weight: 8, min: 2, max: 6 },
    { id: 'crowbar', weight: 2, min: 1, max: 1 },
  ],
  commercial: [
    { id: 'food', weight: 30, min: 2, max: 5 },
    { id: 'water', weight: 24, min: 2, max: 4 },
    { id: 'ammo', weight: 18, min: 3, max: 9 },
    { id: 'bandage', weight: 12, min: 1, max: 3 },
    { id: 'scrap', weight: 10, min: 1, max: 3 },
    { id: 'pistol', weight: 4, min: 1, max: 1 },
    { id: 'shotgun', weight: 2, min: 1, max: 1 },
  ],
  industrial: [
    { id: 'scrap', weight: 34, min: 2, max: 6 },
    { id: 'fuel', weight: 24, min: 1, max: 4 },
    { id: 'ammo', weight: 18, min: 4, max: 10 },
    { id: 'crowbar', weight: 10, min: 1, max: 1 },
    { id: 'food', weight: 8, min: 1, max: 2 },
    { id: 'rifle', weight: 3, min: 1, max: 1 },
    { id: 'shotgun', weight: 3, min: 1, max: 1 },
  ],
  civic: [
    { id: 'bandage', weight: 32, min: 2, max: 5 },
    { id: 'water', weight: 20, min: 2, max: 4 },
    { id: 'ammo', weight: 20, min: 3, max: 8 },
    { id: 'food', weight: 16, min: 1, max: 3 },
    { id: 'rifle', weight: 6, min: 1, max: 1 },
    { id: 'pistol', weight: 6, min: 1, max: 1 },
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
 * @param {{ area: number, levels: number | null }} building
 * @param {object} loot LOOT config
 * @returns {number}
 */
export const lootDurationOf = (building, loot) =>
  Math.min(
    loot.BASE_SECONDS +
      (building.area ?? 60) * loot.SECONDS_PER_SQUARE_METER +
      (building.levels ?? 2) * loot.SECONDS_PER_LEVEL,
    loot.MAX_SECONDS,
  );

/**
 * Rolls the contents of a building.
 * @param {{ kind: string, area: number, levels: number | null }} building
 * @param {() => number} random
 * @returns {{ id: string, count: number }[]}
 */
export const rollLoot = (building, random) => {
  const table = LOOT_TABLES[building.kind] ?? LOOT_TABLES.other;
  const total = table.reduce((sum, entry) => sum + entry.weight, 0);
  const rolls = Math.max(1, Math.min(Math.round(1 + (building.area ?? 60) / 130), 9));

  /** @type {Map<string, number>} */
  const bag = new Map();

  for (let i = 0; i < rolls; i += 1) {
    let ticket = random() * total;
    const entry = table.find((candidate) => (ticket -= candidate.weight) <= 0) ?? table[0];

    // A weapon is a one-off: finding the same rifle twice is just noise.
    if (WEAPONS[entry.id] && bag.has(entry.id)) continue;

    const count = entry.min + Math.floor(random() * (entry.max - entry.min + 1));
    bag.set(entry.id, (bag.get(entry.id) ?? 0) + count);
  }

  return [...bag.entries()].map(([id, count]) => ({ id, count }));
};

/**
 * @param {string} id
 * @returns {string}
 */
export const displayNameOf = (id) => ITEMS[id]?.name ?? WEAPONS[id]?.name ?? id;
