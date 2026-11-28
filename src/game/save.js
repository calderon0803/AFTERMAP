/**
 * Saved game, in localStorage.
 *
 * One slot per world: building ids only mean something for the world they came
 * from, so a save for the synthetic city must never be applied to the real one.
 * Storage can be missing or throw (private windows, blocked site data, a full
 * quota); the game then simply runs without saving.
 */

import { SAVE } from '../config/game.config.js';

/**
 * @param {{ name: string, source?: string }} manifest
 */
export const createSaveSlot = (manifest) => {
  const key = `${SAVE.KEY_PREFIX}.v${SAVE.VERSION}.${manifest.name}.${manifest.source ?? 'world'}`;

  return {
    key,

    /** @returns {any | null} the saved data, or null if there is none usable */
    load: () => {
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
     * @param {object} data
     * @returns {boolean} whether it was written
     */
    write: (data) => {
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
