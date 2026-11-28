/**
 * Searching buildings.
 *
 * Time scales with the building: a corner shop is a few seconds, a tower block
 * is more than a minute of standing still in the open, which is exactly the
 * trade the player is meant to weigh. Moving cancels the search.
 *
 * Which buildings have been emptied is keyed by the cartographic id, so it
 * survives the chunk being streamed out and back in.
 */

import { LOOT } from '../config/game.config.js';
import { displayNameOf, lootDurationOf, rollLoot } from './items.js';

/**
 * @param {{ chunkManager: any, inventory: any, random?: () => number }} options
 */
export const createLooting = ({ chunkManager, inventory, random = Math.random }) => {
  /** @type {Set<string>} */
  const emptied = new Set();
  /** @type {{ meta: any, elapsed: number, duration: number } | null} */
  let active = null;
  let searched = 0;

  const labelOf = (meta) => meta.name ?? `${meta.kind} · ${Math.round(meta.area)} m²`;

  return {
    /**
     * The building the player could search right now.
     * @param {number} x
     * @param {number} z
     * @returns {{ meta: any, distance: number } | null}
     */
    candidateAt: (x, z) => chunkManager.buildingNear(x, z, LOOT.REACH),

    /** @param {string} id */
    isEmptied: (id) => emptied.has(id),

    /**
     * @param {number} x
     * @param {number} z
     * @returns {{ started: boolean, reason?: string, label?: string, seconds?: number }}
     */
    start: (x, z) => {
      if (active) return { started: false, reason: 'ya estás registrando' };

      const candidate = chunkManager.buildingNear(x, z, LOOT.REACH);
      if (!candidate) return { started: false, reason: 'no hay ningún edificio a mano' };
      if (emptied.has(candidate.meta.id)) {
        return { started: false, reason: 'este edificio ya está vacío' };
      }

      const duration = lootDurationOf(candidate.meta, LOOT);
      active = { meta: candidate.meta, elapsed: 0, duration };
      return { started: true, label: labelOf(candidate.meta), seconds: duration };
    },

    cancel: () => {
      const was = active;
      active = null;
      return was !== null;
    },

    /**
     * @param {number} step seconds
     * @param {{ x: number, z: number }} position
     * @param {number} speed m/s
     * @returns {{ state: 'idle' | 'searching' | 'cancelled' | 'done', progress?: number, label?: string, remaining?: number, found?: { id: string, count: number }[], building?: any }}
     */
    update: (step, position, speed) => {
      if (!active) return { state: 'idle' };

      if (speed > LOOT.CANCEL_SPEED) {
        active = null;
        return { state: 'cancelled' };
      }

      const stillThere = chunkManager.buildingNear(position.x, position.z, LOOT.REACH);
      if (!stillThere || stillThere.meta.id !== active.meta.id) {
        active = null;
        return { state: 'cancelled' };
      }

      active.elapsed += step;
      if (active.elapsed < active.duration) {
        return {
          state: 'searching',
          progress: active.elapsed / active.duration,
          label: labelOf(active.meta),
          remaining: active.duration - active.elapsed,
        };
      }

      const building = active.meta;
      const found = rollLoot(building, random);
      for (const entry of found) inventory.add(entry.id, entry.count);
      emptied.add(building.id);
      searched += 1;
      active = null;

      return { state: 'done', found, building, label: labelOf(building) };
    },

    /** @returns {boolean} */
    isBusy: () => active !== null,

    /** @returns {number} */
    searchedCount: () => searched,

    /** @returns {{ emptied: string[], searched: number }} */
    snapshot: () => ({ emptied: [...emptied], searched }),

    /** @param {{ emptied?: string[], searched?: number } | undefined} data */
    restore: (data) => {
      if (!data) return;
      emptied.clear();
      for (const id of data.emptied ?? []) if (typeof id === 'string') emptied.add(id);
      searched = Number.isFinite(data.searched) ? data.searched : emptied.size;
    },

    /**
     * @param {{ id: string, count: number }[]} found
     * @returns {string}
     */
    describe: (found) =>
      found.length === 0
        ? 'No había nada aprovechable'
        : found.map((entry) => `${displayNameOf(entry.id)} ×${entry.count}`).join(', '),
  };
};
