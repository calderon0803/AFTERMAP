/**
 * The player's shelter: one searched building, boarded up with scrap.
 *
 * It is where the player comes back after dying, no zombie appears near it,
 * and resting next to it heals faster and slows hunger and thirst. It is
 * stored by cartographic id plus the spot it was claimed from, which is
 * outside the building and therefore a safe place to put the player back.
 */

import { SHELTER } from '../config/game.config.js';

/**
 * @typedef {{ id: string, label: string, door: { x: number, z: number } }} ShelterSnapshot
 */

/**
 * @param {{ inventory: any, looting: any }} options
 */
export const createShelter = ({ inventory, looting }) => {
  /** @type {ShelterSnapshot | null} */
  let home = null;

  return {
    /**
     * Fortifies the building next to the player.
     * @param {{ meta: any } | null} candidate building within reach
     * @param {{ x: number, z: number }} position where the player stands
     * @param {string} label
     * @returns {{ ok: boolean, message: string }}
     */
    claim: (candidate, position, label) => {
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

    /** @returns {ShelterSnapshot | null} */
    current: () => home,

    /** @param {string} id */
    isShelter: (id) => home?.id === id,

    /**
     * @param {number} x
     * @param {number} z
     * @returns {number} meters to the shelter door, Infinity without one
     */
    distanceFrom: (x, z) => (home ? Math.hypot(x - home.door.x, z - home.door.z) : Infinity),

    /**
     * @param {number} x
     * @param {number} z
     */
    isHome: (x, z) => home !== null && Math.hypot(x - home.door.x, z - home.door.z) <= SHELTER.HOME_RADIUS,

    /** @returns {ShelterSnapshot | null} */
    snapshot: () => home,

    /** @param {ShelterSnapshot | null | undefined} data */
    restore: (data) => {
      home =
        data && typeof data.id === 'string' && Number.isFinite(data.door?.x) && Number.isFinite(data.door?.z)
          ? { id: data.id, label: String(data.label ?? 'Refugio'), door: { x: data.door.x, z: data.door.z } }
          : null;
    },
  };
};
