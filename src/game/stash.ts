/**
 * The chest in the shelter, like Resident Evil's item box: no limit, and
 * reachable only at home. What the backpack cannot carry waits here.
 *
 * It holds whole stacks and weapons with the rounds in their magazine, the
 * same shape the backpack hands out (Stored), so moving things is lossless.
 */

import type { Inventory, Stored } from './inventory.ts';
import { ARMOR, isKnownId, WEAPONS } from './items.ts';

export const createStash = () => {
  /** id -> what is stored; an item's counts add up, a weapon is there once. */
  const contents: Map<string, Stored> = new Map();
  let version = 0;

  return {
    /** Everything in the chest, weapons first. */
    entries: (): Stored[] =>
      [...contents.values()].sort((a, b) => Number(Boolean(WEAPONS[b.id])) - Number(Boolean(WEAPONS[a.id]))),

    has: (id: string): boolean => contents.has(id),

    /** Moves all of something from the backpack into the chest. */
    store: (inventory: Inventory, id: string): Stored | null => {
      const taken = inventory.extract(id);
      if (!taken) return null;
      const already = contents.get(id);
      contents.set(id, already && !WEAPONS[id] && !ARMOR[id] ? { id, count: already.count + taken.count } : taken);
      version += 1;
      return taken;
    },

    /**
     * Moves as much of something as fits from the chest into the backpack.
     * @returns how many went in (0 if there was no room)
     */
    take: (inventory: Inventory, id: string): number => {
      const stored = contents.get(id);
      if (!stored) return 0;
      const moved = inventory.add(id, stored.count, stored.durability ?? stored.loaded);
      if (moved <= 0) return 0;
      if (moved >= stored.count) contents.delete(id);
      else contents.set(id, { ...stored, count: stored.count - moved });
      version += 1;
      return moved;
    },

    version: () => version,

    snapshot: (): Stored[] => [...contents.values()],

    restore: (data: Stored[] | undefined) => {
      contents.clear();
      for (const entry of data ?? []) {
        if (typeof entry?.id !== 'string' || !isKnownId(entry.id) || !Number.isFinite(entry.count) || entry.count <= 0) continue;
        const loaded = Number.isFinite(entry.loaded) ? Math.max(0, Math.floor(entry.loaded as number)) : undefined;
        const durability = Number.isFinite(entry.durability) ? Math.max(1, entry.durability as number) : undefined;
        contents.set(entry.id, {
          id: entry.id,
          count: Math.floor(entry.count),
          ...(loaded === undefined ? {} : { loaded }),
          ...(durability === undefined ? {} : { durability }),
        });
      }
      version += 1;
    },
  };
};

export type Stash = ReturnType<typeof createStash>;
