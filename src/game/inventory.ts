/**
 * Backpack, weapons and magazines, Resident Evil 2/3 style.
 *
 * Plain state with no rendering: the HUD reads it, the game mutates it, and a
 * server could own it unchanged.
 *
 * The backpack has slots (BACKPACK.SLOTS, more with belt pouches). A stack of
 * an item takes one slot (4 cans, 30 rounds...), and weapons are carried in
 * it too: one slot for a pistol or a crowbar, two for a shotgun or a rifle.
 * Bare fists are always at hand and take none. Firearms hold their own rounds
 * in the magazine; the ammo in the backpack is what R reloads from.
 */

import { BACKPACK } from '../config/game.config.ts';
import type { Weapon } from './items.ts';
import { weaponForSlot, WEAPON_SLOTS, WEAPONS } from './items.ts';

/** Most of an item one slot holds. */
export const stackOf = (id: string): number => BACKPACK.STACK[id] ?? BACKPACK.DEFAULT_STACK;

/** One thing in the backpack or the chest: a whole item, or a weapon with the rounds in it. */
export type Stored = { id: string; count: number; loaded?: number };

/** What a slot of the backpack shows: an item stack or a weapon, and the slots it spans. */
export type PackEntry = { id: string; count: number; size: number; weapon: boolean; loaded?: number };

export const createInventory = () => {
  /** Consumables and materials */
  const items: Map<string, number> = new Map();
  /** Weapons carried (fists are implicit and always available) */
  const weapons: Set<string> = new Set();
  /** Rounds in each firearm's magazine */
  const loaded: Map<string, number> = new Map();
  let extraSlots = 0;
  let equipped = 'fists';
  let version = 0;

  const has = (id: string): boolean => id === 'fists' || weapons.has(id);
  const totalSlots = (): number => Math.min(BACKPACK.MAX_SLOTS, BACKPACK.SLOTS + extraSlots);

  const slotsUsed = (): number => {
    let used = 0;
    for (const [id, count] of items) used += Math.ceil(count / stackOf(id));
    for (const id of weapons) used += WEAPONS[id]?.size ?? 1;
    return used;
  };

  /** One weapon per hotbar slot: the best of each kind carried, in slot order. */
  const ownedWeapons = (): string[] =>
    WEAPON_SLOTS.map((slot) => weaponForSlot(slot.id, has)).filter((id): id is string => id !== null);

  /** How many more of something fit: the rest of its last stack plus whole free slots. */
  const roomFor = (id: string): number => {
    const free = Math.max(0, totalSlots() - slotsUsed());
    if (id === 'pouch') return totalSlots() < BACKPACK.MAX_SLOTS ? Infinity : 0;
    if (WEAPONS[id]) return has(id) ? 0 : free >= WEAPONS[id].size ? 1 : 0;
    const stack = stackOf(id);
    const held = items.get(id) ?? 0;
    const partial = held % stack === 0 ? 0 : stack - (held % stack);
    return partial + free * stack;
  };

  /**
   * Puts as much as fits in the backpack.
   * @param rounds for a weapon: what its magazine holds (a weapon found comes loaded)
   * @returns how many were taken; the rest did not fit
   */
  const add = (id: string, count: number, rounds?: number): number => {
    const taken = Math.min(count, roomFor(id));
    if (taken <= 0) return 0;
    version += 1;
    if (id === 'pouch') {
      extraSlots += taken * BACKPACK.POUCH_SLOTS;
      return taken;
    }
    const weapon = WEAPONS[id];
    if (weapon) {
      weapons.add(id);
      if (weapon.magazine) loaded.set(id, Math.min(weapon.magazine, rounds ?? weapon.magazine));
      // Picking up something better than what is in hand should be felt immediately.
      if (weapon.damage > WEAPONS[equipped].damage) equipped = id;
      return 1;
    }
    items.set(id, (items.get(id) ?? 0) + taken);
    return taken;
  };

  return {
    add,
    roomFor,
    has,

    /** Slots in use and in total. */
    capacity: (): { used: number; slots: number; max: number } => ({ used: slotsUsed(), slots: totalSlots(), max: BACKPACK.MAX_SLOTS }),

    /** Everything in the backpack, weapons first, as the slots show it. */
    entries: (): PackEntry[] => [
      ...[...weapons].map((id) => ({ id, count: 1, size: WEAPONS[id].size, weapon: true, loaded: loaded.get(id) })),
      ...[...items.entries()].map(([id, count]) => ({ id, count, size: Math.ceil(count / stackOf(id)), weapon: false })),
    ],

    /**
     * Takes something out whole (to drop it or put it in the chest). A weapon
     * comes out with the rounds in its magazine.
     */
    extract: (id: string): Stored | null => {
      if (WEAPONS[id]) {
        if (!weapons.has(id)) return null;
        weapons.delete(id);
        const rounds = loaded.get(id);
        loaded.delete(id);
        // Put away what was in hand: another of its kind, else the best melee at hand.
        if (equipped === id) equipped = weaponForSlot(WEAPONS[id].slot, has) ?? weaponForSlot('melee', has) ?? 'fists';
        version += 1;
        return rounds === undefined ? { id, count: 1 } : { id, count: 1, loaded: rounds };
      }
      const held = items.get(id) ?? 0;
      if (held === 0) return null;
      items.delete(id);
      version += 1;
      return { id, count: held };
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

    list: (): { id: string, count: number }[] => [...items.entries()].map(([id, count]) => ({ id, count })),

    // -------------------------------------------------------------- firing

    /** Rounds in a firearm's magazine (0 for melee or weapons not carried). */
    loadedOf: (id: string): number => loaded.get(id) ?? 0,

    /** All magazines, for the HUD. */
    magazines: (): Record<string, number> => Object.fromEntries(loaded),

    /** @returns false when the magazine did not hold enough */
    fire: (id: string, rounds: number): boolean => {
      const held = loaded.get(id) ?? 0;
      if (held < rounds) return false;
      loaded.set(id, held - rounds);
      version += 1;
      return true;
    },

    /** Could R do anything for this weapon right now? */
    canReload: (id: string): boolean => {
      const weapon = WEAPONS[id];
      if (!weapon?.ammo || !weapon.magazine || !weapons.has(id)) return false;
      return (loaded.get(id) ?? 0) < weapon.magazine && (items.get(weapon.ammo) ?? 0) > 0;
    },

    /**
     * Fills a magazine from the backpack.
     * @returns rounds moved
     */
    reload: (id: string): number => {
      const weapon = WEAPONS[id];
      if (!weapon?.ammo || !weapon.magazine || !weapons.has(id)) return 0;
      const held = loaded.get(id) ?? 0;
      const moved = Math.min(weapon.magazine - held, items.get(weapon.ammo) ?? 0);
      if (moved <= 0) return 0;
      loaded.set(id, held + moved);
      const left = (items.get(weapon.ammo) ?? 0) - moved;
      if (left > 0) items.set(weapon.ammo, left);
      else items.delete(weapon.ammo);
      version += 1;
      return moved;
    },

    // ------------------------------------------------------------ weapons

    equippedId: (): string => equipped,
    equipped: (): Weapon => WEAPONS[equipped],
    weapons: ownedWeapons,

    /** Takes a carried weapon in hand. */
    equip: (id: string): boolean => {
      if (!has(id)) return false;
      equipped = id;
      version += 1;
      return true;
    },

    /**
     * Each kind of weapon has its own slot and key (1 melee ... 4 rifle).
     * @param slot 1-based
     * @returns the slot's name, and the weapon in it (null if none carried)
     */
    selectSlot: (slot: number): { name: string | null; id: string | null } => {
      const kind = WEAPON_SLOTS[slot - 1];
      if (!kind) return { name: null, id: null };
      const id = weaponForSlot(kind.id, has);
      if (id) {
        equipped = id;
        version += 1;
      }
      return { name: kind.name, id };
    },

    /** Changes whenever anything moved, so the HUD only redraws when it must. */
    version: () => version,

    snapshot: () => ({
      items: [...items.entries()],
      weapons: [...weapons],
      loaded: [...loaded.entries()],
      extraSlots,
      equipped,
    }),

    restore: (
      data:
        | { items?: [string, number][]; weapons?: string[]; loaded?: [string, number][]; extraSlots?: number; equipped?: string }
        | undefined,
    ) => {
      if (!data) return;
      items.clear();
      for (const [id, count] of data.items ?? []) {
        if (typeof id === 'string' && Number.isFinite(count) && count > 0) items.set(id, Math.floor(count));
      }
      weapons.clear();
      loaded.clear();
      for (const id of data.weapons ?? []) if (WEAPONS[id] && id !== 'fists') weapons.add(id);
      const saved = new Map(data.loaded ?? []);
      for (const id of weapons) {
        const magazine = WEAPONS[id].magazine;
        if (!magazine) continue;
        const rounds = saved.get(id);
        // Saves from before magazines: the weapon starts empty, the ammo is in the backpack.
        loaded.set(id, Number.isFinite(rounds) ? Math.max(0, Math.min(magazine, Math.floor(rounds as number))) : 0);
      }
      extraSlots = Number.isFinite(data.extraSlots) ? Math.max(0, Math.floor(data.extraSlots as number)) : 0;
      equipped = data.equipped && has(data.equipped) ? data.equipped : 'fists';
      version += 1;
    },
  };
};

export type Inventory = ReturnType<typeof createInventory>;
