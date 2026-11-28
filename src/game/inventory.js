/**
 * Backpack and weapon selection.
 *
 * Plain state with no rendering: the HUD reads it, the game mutates it, and a
 * server could own it unchanged.
 */

import { WEAPONS, WEAPON_ORDER } from './items.js';

export const createInventory = () => {
  /** @type {Map<string, number>} consumables and materials */
  const items = new Map();
  /** @type {Set<string>} weapons held; fists are always available */
  const weapons = new Set(['fists']);
  let equipped = 'fists';
  let version = 0;

  const ownedWeapons = () => WEAPON_ORDER.filter((id) => weapons.has(id));

  return {
    /**
     * @param {string} id
     * @param {number} count
     */
    add: (id, count) => {
      version += 1;
      if (WEAPONS[id]) {
        const isNew = !weapons.has(id);
        weapons.add(id);
        // Picking up something better than a crowbar should be felt immediately.
        if (isNew && WEAPONS[id].damage > WEAPONS[equipped].damage) equipped = id;
        return;
      }
      items.set(id, (items.get(id) ?? 0) + count);
    },

    /**
     * @param {string} id
     * @param {number} count
     * @returns {boolean} false when there was not enough
     */
    consume: (id, count) => {
      const held = items.get(id) ?? 0;
      if (held < count) return false;
      version += 1;
      if (held === count) items.delete(id);
      else items.set(id, held - count);
      return true;
    },

    /**
     * @param {string} id
     * @returns {number}
     */
    countOf: (id) => items.get(id) ?? 0,

    /** @returns {{ id: string, count: number }[]} */
    list: () => [...items.entries()].map(([id, count]) => ({ id, count })),

    /** @returns {string} */
    equippedId: () => equipped,
    /** @returns {object} */
    equipped: () => WEAPONS[equipped],
    /** @returns {string[]} */
    weapons: ownedWeapons,

    /** @param {number} step +1 or -1 */
    cycleWeapon: (step) => {
      const owned = ownedWeapons();
      const index = owned.indexOf(equipped);
      equipped = owned[(index + step + owned.length) % owned.length];
      version += 1;
    },

    /** @param {number} slot 1-based */
    selectSlot: (slot) => {
      const owned = ownedWeapons();
      if (slot >= 1 && slot <= owned.length) {
        equipped = owned[slot - 1];
        version += 1;
      }
    },

    /** Changes whenever anything moved, so the HUD only redraws when it must. */
    version: () => version,

    /** @returns {{ items: [string, number][], weapons: string[], equipped: string }} */
    snapshot: () => ({ items: [...items.entries()], weapons: [...weapons], equipped }),

    /** @param {{ items?: [string, number][], weapons?: string[], equipped?: string } | undefined} data */
    restore: (data) => {
      if (!data) return;
      items.clear();
      for (const [id, count] of data.items ?? []) {
        if (typeof id === 'string' && Number.isFinite(count) && count > 0) items.set(id, Math.floor(count));
      }
      weapons.clear();
      weapons.add('fists');
      for (const id of data.weapons ?? []) if (WEAPONS[id]) weapons.add(id);
      equipped = data.equipped && weapons.has(data.equipped) ? data.equipped : 'fists';
      version += 1;
    },
  };
};
