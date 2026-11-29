/**
 * Backpack and weapon selection.
 *
 * Plain state with no rendering: the HUD reads it, the game mutates it, and a
 * server could own it unchanged.
 *
 * The backpack has BACKPACK.SLOTS slots, and each holds up to a stack of one
 * item (4 cans, 24 rounds...), so carrying more of one thing means carrying
 * less of another. Weapons are slung apart and take no slot.
 */

import { BACKPACK } from '../config/game.config.ts';
import type { Weapon } from './items.ts';
import { weaponForSlot, WEAPON_SLOTS, WEAPONS } from './items.ts';

/** Most of an item one slot holds. */
export const stackOf = (id: string): number => BACKPACK.STACK[id] ?? BACKPACK.DEFAULT_STACK;

export const createInventory = () => {
  /** Consumables and materials */
  const items: Map<string, number> = new Map();
  /** Weapons held; fists are always available */
  const weapons: Set<string> = new Set(['fists']);
  let equipped = 'fists';
  let version = 0;

  /** One weapon per hotbar slot: the best of each kind carried, in slot order. */
  const ownedWeapons = (): string[] =>
    WEAPON_SLOTS.map((slot) => weaponForSlot(slot.id, (id) => weapons.has(id))).filter((id): id is string => id !== null);
  /** What a weapon id stands for on the hotbar: fists give way to a crowbar. */
  const inHand = (id: string): string => weaponForSlot(WEAPONS[id]?.slot ?? '', (owned) => weapons.has(owned)) ?? 'fists';

  const slotsUsed = (): number => {
    let used = 0;
    for (const [id, count] of items) used += Math.ceil(count / stackOf(id));
    return used;
  };

  /** How many more of an item fit: the rest of its last stack plus whole free slots. */
  const roomFor = (id: string): number => {
    if (WEAPONS[id]) return weapons.has(id) ? 0 : 1;
    const stack = stackOf(id);
    const held = items.get(id) ?? 0;
    const partial = held % stack === 0 ? 0 : stack - (held % stack);
    return partial + Math.max(0, BACKPACK.SLOTS - slotsUsed()) * stack;
  };

  return {
    /**
     * Puts as much as fits in the backpack.
     * @returns how many were taken; the rest did not fit
     */
    add: (id: string, count: number): number => {
      if (WEAPONS[id]) {
        if (weapons.has(id)) return 0;
        version += 1;
        weapons.add(id);
        // Picking up something better than a crowbar should be felt immediately.
        if (WEAPONS[id].damage > WEAPONS[equipped].damage) equipped = id;
        return 1;
      }
      const taken = Math.min(count, roomFor(id));
      if (taken <= 0) return 0;
      version += 1;
      items.set(id, (items.get(id) ?? 0) + taken);
      return taken;
    },

    roomFor,

    /** Slots in use and in total. */
    capacity: (): { used: number; slots: number } => ({ used: slotsUsed(), slots: BACKPACK.SLOTS }),

    /**
     * Throws away everything of one item.
     * @returns how many were dropped
     */
    drop: (id: string): number => {
      const held = items.get(id) ?? 0;
      if (held === 0) return 0;
      items.delete(id);
      version += 1;
      return held;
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

    /**
     * Each kind of weapon has its own slot and key (1 melee ... 4 rifle).
     * @param slot 1-based
     * @returns the slot's name, and the weapon in it (null if none carried)
     */
    selectSlot: (slot: number): { name: string | null; id: string | null } => {
      const kind = WEAPON_SLOTS[slot - 1];
      if (!kind) return { name: null, id: null };
      const id = weaponForSlot(kind.id, (owned) => weapons.has(owned));
      if (id) {
        equipped = id;
        version += 1;
      }
      return { name: kind.name, id };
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
      equipped = data.equipped && weapons.has(data.equipped) ? inHand(data.equipped) : 'fists';
      version += 1;
    },
  };
};

export type Inventory = ReturnType<typeof createInventory>;
