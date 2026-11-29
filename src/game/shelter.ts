/**
 * The player's shelter: one searched building, boarded up with scrap.
 *
 * It is where the player comes back after dying, no zombie appears near it,
 * and resting next to it heals faster and slows hunger and thirst. It is
 * stored by cartographic id plus the spot it was claimed from, which is
 * outside the building and therefore a safe place to put the player back.
 */

import type { BuildingMeta } from '../shared/types.ts';
import type { Inventory } from './inventory.ts';
import type { Looting } from './looting.ts';
import { SHELTER } from '../config/game.config.ts';

export type ShelterSnapshot = { id: string, label: string, door: { x: number, z: number } };

export const createShelter = ({ inventory, looting }: { inventory: Inventory; looting: Looting }) => {
  let home: ShelterSnapshot | null = null;

  return {
    /**
     * Fortifies the building next to the player.
     * @param candidate building within reach
     * @param position where the player stands
     */
    claim: (candidate: { meta: BuildingMeta } | null, position: { x: number, z: number }, label: string): { ok: boolean, message: string } => {
      if (!candidate) return { ok: false, message: 'No hay ningún edificio a mano' };
      const { id } = candidate.meta;
      if (home?.id === id) return { ok: false, message: 'Ya es tu refugio' };
      if (!looting.isEmptied(id)) {
        return { ok: false, message: 'Regístralo antes de convertirlo en refugio' };
      }
      if (!inventory.consume('scrap', SHELTER.SCRAP_COST)) {
        return {
          ok: false,
          message: `Necesitas ${SHELTER.SCRAP_COST} de chatarra para fortificarlo`,
        };
      }
      const moved = home !== null;
      home = { id, label, door: { x: position.x, z: position.z } };
      return {
        ok: true,
        message: moved ? `Te trasladas: ${label} es tu nuevo refugio` : `${label} es ahora tu refugio`,
      };
    },

    /** @returns */
    current: (): ShelterSnapshot | null => home,

    isShelter: (id: string) => home?.id === id,

    /**
     * @returns meters to the shelter door, Infinity without one
     */
    distanceFrom: (x: number, z: number): number => (home ? Math.hypot(x - home.door.x, z - home.door.z) : Infinity),

    isHome: (x: number, z: number) => home !== null && Math.hypot(x - home.door.x, z - home.door.z) <= SHELTER.HOME_RADIUS,

    /** @returns */
    snapshot: (): ShelterSnapshot | null => home,

    restore: (data: ShelterSnapshot | null | undefined) => {
      home =
        data && typeof data.id === 'string' && Number.isFinite(data.door?.x) && Number.isFinite(data.door?.z)
          ? { id: data.id, label: String(data.label ?? 'Refugio'), door: { x: data.door.x, z: data.door.z } }
          : null;
    },
  };
};
