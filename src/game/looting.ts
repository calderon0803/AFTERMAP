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

import type { ChunkManager } from '../world/chunk-manager.ts';
import type { Inventory } from './inventory.ts';
import type { BuildingMeta } from '../shared/types.ts';
import { LOOT } from '../config/game.config.ts';
import { displayNameOf, lootDurationOf, rollLoot } from './items.ts';

export const createLooting = ({ chunkManager, inventory, random = Math.random }: { chunkManager: ChunkManager; inventory: Inventory; random?: () => number }) => {
  const emptied: Set<string> = new Set();
  let active: { meta: BuildingMeta; elapsed: number; duration: number } | null = null;
  let searched = 0;

  const labelOf = (meta: BuildingMeta): string => meta.name ?? `${meta.kind} · ${Math.round(meta.area)} m²`;

  return {
    /**
     * The building the player could search right now.
     */
    candidateAt: (x: number, z: number): { meta: BuildingMeta; distance: number } | null => chunkManager.buildingNear(x, z, LOOT.REACH),

    isEmptied: (id: string) => emptied.has(id),

    start: (x: number, z: number): { started: boolean, reason?: string, label?: string, seconds?: number } => {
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
     * @param step seconds
     * @param speed m/s
     */
    update: (step: number, position: { x: number, z: number }, speed: number): { state: 'idle' | 'searching' | 'cancelled' | 'done', progress?: number, label?: string, remaining?: number, found?: { id: string, count: number }[], building?: BuildingMeta } => {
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

    /** @returns */
    isBusy: (): boolean => active !== null,

    /** @returns */
    searchedCount: (): number => searched,

    /** @returns */
    snapshot: (): { emptied: string[], searched: number } => ({ emptied: [...emptied], searched }),

    restore: (data: { emptied?: string[], searched?: number } | undefined) => {
      if (!data) return;
      emptied.clear();
      for (const id of data.emptied ?? []) if (typeof id === 'string') emptied.add(id);
      searched = typeof data.searched === 'number' && Number.isFinite(data.searched) ? data.searched : emptied.size;
    },

    describe: (found: { id: string, count: number }[]): string =>
      found.length === 0
        ? 'No había nada aprovechable'
        : found.map((entry) => `${displayNameOf(entry.id)} ×${entry.count}`).join(', '),
  };
};

export type Looting = ReturnType<typeof createLooting>;
