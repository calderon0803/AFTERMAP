/**
 * What a save holds. Every part is optional and checked again by its module's
 * restore(): a save can come from an older version or be edited by hand.
 */
export type SaveData = {
  version?: number;
  savedAt?: number;
  position?: { x: number; z: number };
  /** Where this game began, a random street of the world: back here when there is no shelter. */
  start?: { x: number; z: number };
  health?: number;
  inventory?: {
    items?: [string, number][];
    weapons?: string[];
    loaded?: [string, number][];
    armor?: [string, number][];
    worn?: { id: string; durability: number }[];
    extraSlots?: number;
    equipped?: string | null;
  };
  /** The shelter's chest. */
  stash?: { id: string; count: number; loaded?: number; durability?: number }[];
  looting?: { emptied?: string[]; searched?: number; leftovers?: [string, { id: string; count: number }[]][] };
  needs?: { hunger?: number; thirst?: number };
  shelter?: { id: string; label: string; door: { x: number; z: number } } | null;
};

/**
 * Saved game, in localStorage.
 *
 * One slot per world: building ids only mean something for the world they came
 * from, so a save for the synthetic city must never be applied to the real one.
 * Storage can be missing or throw (private windows, blocked site data, a full
 * quota); the game then simply runs without saving.
 */

import { SAVE } from '../config/game.config.ts';

export const createSaveSlot = (manifest: { name: string, source?: string }) => {
  const key = `${SAVE.KEY_PREFIX}.v${SAVE.VERSION}.${manifest.name}.${manifest.source ?? 'world'}`;

  return {
    key,

    /** @returns the saved data, or null if there is none usable */
    load: (): SaveData | null => {
      try {
        const raw = window.localStorage.getItem(key);
        if (!raw) return null;
        const data = JSON.parse(raw);
        return data && data.version === SAVE.VERSION ? data : null;
      } catch {
        return null;
      }
    },

    /**
     * @returns whether it was written
     */
    write: (data: SaveData): boolean => {
      try {
        window.localStorage.setItem(key, JSON.stringify({ ...data, version: SAVE.VERSION, savedAt: Date.now() }));
        return true;
      } catch {
        return false;
      }
    },

    clear: () => {
      try {
        window.localStorage.removeItem(key);
      } catch {
        // Nothing to clear if storage is unavailable.
      }
    },
  };
};
