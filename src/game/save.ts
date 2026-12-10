/** Who governs: their name, and how the town hall addresses them. */
export type Mayor = { name: string; title: 'alcalde' | 'alcaldesa' };

/**
 * What a save holds. Every part is checked again when it is read back: a save
 * can come from an older version or be edited by hand.
 */
export type SaveData = {
  version?: number;
  savedAt?: number;
  /** INE code of the governed municipality, and its name for the start screen. */
  ine?: string;
  municipalityName?: string;
  mayor?: Mayor;
  /** Game days since taking office (TIME.START_DATE). */
  days?: number;
  /** Index into TIME.SPEEDS, and whether the clock was stopped. */
  speed?: number;
  paused?: boolean;
  camera?: { x: number; z: number; zoom: number };
  /** The town's finances (src/game/economy.ts), checked again on load. */
  economy?: unknown;
  /** The town hall's works (src/game/facilities.ts), checked again on load. */
  facilities?: unknown;
  /** The complaints box (src/game/complaints.ts), checked again on load. */
  letters?: unknown;
};

/**
 * Saved game, in localStorage.
 *
 * One slot per world: municipality codes and building ids only mean something
 * for the world they came from, so a save for the synthetic city must never be
 * applied to the real one.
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
