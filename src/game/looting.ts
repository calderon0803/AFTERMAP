/**
 * Searching buildings.
 *
 * Time scales with the building: a corner shop is a few seconds, a tower block
 * is more than a minute of standing still in the open, which is exactly the
 * trade the player is meant to weigh. Moving cancels the search.
 *
 * Which buildings have been emptied is keyed by the cartographic id, so it
 * survives the chunk being streamed out and back in.
 *
 * What does not fit in the backpack stays in the building: coming back to it
 * with room to spare picks it up in a couple of seconds.
 */

import type { ChunkManager } from '../world/chunk-manager.ts';
import type { Inventory } from './inventory.ts';
import type { BuildingMeta } from '../shared/types.ts';
import { BACKPACK, LOOT } from '../config/game.config.ts';
import { ARMOR, displayNameOf, isKnownId, lootDurationOf, rollLoot, WEAPONS } from './items.ts';

/**
 * @param owned weapons the player already has somewhere (backpack or chest):
 *   finding a second one is just noise, so it is not offered
 */
export const createLooting = ({ chunkManager, inventory, owned = () => false, random = Math.random }: { chunkManager: ChunkManager; inventory: Inventory; owned?: (id: string) => boolean; random?: () => number }) => {
  const emptied: Set<string> = new Set();
  /** Building id -> what was found there and did not fit. */
  const leftovers: Map<string, { id: string; count: number }[]> = new Map();
  let active: { meta: BuildingMeta; elapsed: number; duration: number; pickup: boolean } | null = null;
  let searched = 0;

  const labelOf = (meta: BuildingMeta): string => meta.name ?? `${meta.kind} · ${Math.round(meta.area)} m²`;

  return {
    /**
     * The building the player could search right now.
     */
    candidateAt: (x: number, z: number): { meta: BuildingMeta; distance: number } | null => chunkManager.buildingNear(x, z, LOOT.REACH),

    isEmptied: (id: string) => emptied.has(id),

    /** What was left behind in a building for lack of room (empty if nothing). */
    leftoversOf: (id: string): { id: string; count: number }[] => leftovers.get(id) ?? [],

    start: (x: number, z: number): { started: boolean, reason?: string, label?: string, seconds?: number, pickup?: boolean } => {
      if (active) return { started: false, reason: 'ya estás registrando' };

      const candidate = chunkManager.buildingNear(x, z, LOOT.REACH);
      if (!candidate) return { started: false, reason: 'no hay ningún edificio a mano' };
      if (emptied.has(candidate.meta.id)) {
        const left = leftovers.get(candidate.meta.id);
        if (!left) return { started: false, reason: 'este edificio ya está vacío' };
        if (!left.some((entry) => inventory.roomFor(entry.id) > 0)) {
          return { started: false, reason: 'no te cabe nada más: haz sitio en la mochila' };
        }
        active = { meta: candidate.meta, elapsed: 0, duration: BACKPACK.PICKUP_SECONDS, pickup: true };
        return { started: true, label: labelOf(candidate.meta), seconds: BACKPACK.PICKUP_SECONDS, pickup: true };
      }

      const duration = lootDurationOf(candidate.meta, LOOT);
      active = { meta: candidate.meta, elapsed: 0, duration, pickup: false };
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
    update: (step: number, position: { x: number, z: number }, speed: number): { state: 'idle' | 'searching' | 'cancelled' | 'done', progress?: number, label?: string, remaining?: number, found?: { id: string, count: number }[], left?: { id: string, count: number }[], pickup?: boolean, building?: BuildingMeta } => {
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
      const pickup = active.pickup;
      const rolled = pickup ? (leftovers.get(building.id) ?? []) : rollLoot(building, random);
      // The guaranteed basic weapon goes first, so it gets the backpack room.
      if (!pickup && searched + 1 === LOOT.GUARANTEED_WEAPON_SEARCH && !rolled.some((entry) => entry.id === LOOT.GUARANTEED_WEAPON)) {
        rolled.unshift({ id: LOOT.GUARANTEED_WEAPON, count: 1 });
      }
      const offered = rolled.filter(
        (entry) => !(WEAPONS[entry.id] || ARMOR[entry.id]) || !owned(entry.id),
      );
      const found: { id: string; count: number }[] = [];
      const left: { id: string; count: number }[] = [];
      for (const entry of offered) {
        const taken = inventory.add(entry.id, entry.count);
        if (taken > 0) found.push({ id: entry.id, count: taken });
        if (taken < entry.count) left.push({ id: entry.id, count: entry.count - taken });
      }
      if (left.length > 0) leftovers.set(building.id, left);
      else leftovers.delete(building.id);
      if (!pickup) {
        emptied.add(building.id);
        searched += 1;
      }
      active = null;

      return { state: 'done', found, left, pickup, building, label: labelOf(building) };
    },

    /** @returns */
    isBusy: (): boolean => active !== null,

    /** @returns */
    searchedCount: (): number => searched,

    /** @returns */
    snapshot: (): { emptied: string[], searched: number, leftovers: [string, { id: string, count: number }[]][] } => ({
      emptied: [...emptied],
      searched,
      leftovers: [...leftovers.entries()],
    }),

    restore: (data: { emptied?: string[], searched?: number, leftovers?: [string, { id: string, count: number }[]][] } | undefined) => {
      if (!data) return;
      emptied.clear();
      for (const id of data.emptied ?? []) if (typeof id === 'string') emptied.add(id);
      leftovers.clear();
      for (const [building, entries] of data.leftovers ?? []) {
        if (typeof building !== 'string' || !Array.isArray(entries)) continue;
        const valid = entries.filter((entry) => typeof entry?.id === 'string' && isKnownId(entry.id) && Number.isFinite(entry.count) && entry.count > 0);
        if (valid.length > 0) leftovers.set(building, valid.map((entry) => ({ id: entry.id, count: Math.floor(entry.count) })));
      }
      searched = typeof data.searched === 'number' && Number.isFinite(data.searched) ? data.searched : emptied.size;
    },

    describe: (found: { id: string, count: number }[]): string =>
      found.length === 0
        ? 'No había nada aprovechable'
        : found.map((entry) => `${displayNameOf(entry.id)} ×${entry.count}`).join(', '),
  };
};

export type Looting = ReturnType<typeof createLooting>;
