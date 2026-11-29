/**
 * Backpack and weapon selection.
 *
 * Plain state with no rendering: the HUD reads it, the game mutates it, and a
 * server could own it unchanged.
 */

import type { Weapon } from './items.ts';
import { WEAPONS, WEAPON_ORDER } from './items.ts';

export const createInventory = () => {
  /** Consumables and materials */
  const items: Map<string, number> = new Map();
  /** Weapons held; fists are always available */
  const weapons: Set<string> = new Set(['fists']);
  let equipped = 'fists';
  let version = 0;

  const ownedWeapons = () => WEAPON_ORDER.filter((id) => weapons.has(id));

  return {
    add: (id: string, count: number) => {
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
     * @returns false when there was not enough
     */
    consume: (id: string, count: number): boolean => {
      const held = items.get(id) ?? 0;
      if (held < count) return false;
      version += 1;
      if (held === count) items.delete(id);
      else items.set(id, held - count);
      return true;
    },

    countOf: (id: string): number => items.get(id) ?? 0,

    /** @returns */
    list: (): { id: string, count: number }[] => [...items.entries()].map(([id, count]) => ({ id, count })),

    /** @returns */
    equippedId: (): string => equipped,
    /** @returns */
    equipped: (): Weapon => WEAPONS[equipped],
    /** @returns {string[]} */
    weapons: ownedWeapons,

    /** @param step +1 or -1 */
    cycleWeapon: (step: number) => {
      const owned = ownedWeapons();
      const index = owned.indexOf(equipped);
      equipped = owned[(index + step + owned.length) % owned.length];
      version += 1;
    },

    /** @param slot 1-based */
    selectSlot: (slot: number) => {
      const owned = ownedWeapons();
      if (slot >= 1 && slot <= owned.length) {
        equipped = owned[slot - 1];
        version += 1;
      }
    },

    /** Changes whenever anything moved, so the HUD only redraws when it must. */
    version: () => version,

    /** @returns */
    snapshot: (): { items: [string, number][], weapons: string[], equipped: string } => ({ items: [...items.entries()], weapons: [...weapons], equipped }),

    restore: (data: { items?: [string, number][], weapons?: string[], equipped?: string } | undefined) => {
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

export type Inventory = ReturnType<typeof createInventory>;
