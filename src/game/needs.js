/**
 * Hunger and thirst.
 *
 * Plain state with no rendering, like the inventory: the game ticks it, the HUD
 * reads it, and a server could own it unchanged. Both values run from 0 to
 * NEEDS.MAX, where MAX is sated; at zero they start costing health.
 */

import { NEEDS } from '../config/game.config.js';

/** @typedef {{ hunger: number, thirst: number }} NeedsSnapshot */

export const createNeeds = () => {
  let hunger = NEEDS.MAX;
  let thirst = NEEDS.MAX;
  // Each warning fires once per dip below its threshold, not every tick.
  const warned = { hunger: false, thirst: false, hungerEmpty: false, thirstEmpty: false };

  const clamp = (value) => Math.max(0, Math.min(NEEDS.MAX, value));

  /**
   * @param {'hunger' | 'thirst'} need
   * @param {number} value
   * @param {string[]} warnings
   */
  const checkWarnings = (need, value, warnings) => {
    const emptyKey = need === 'hunger' ? 'hungerEmpty' : 'thirstEmpty';
    if (value <= 0 && !warned[emptyKey]) {
      warned[emptyKey] = true;
      // "Starving" already says "hungry": do not follow it with the milder warning.
      warned[need] = true;
      warnings.push(need === 'hunger' ? 'Te mueres de hambre' : 'Te mueres de sed');
    } else if (value <= NEEDS.WARN_AT && !warned[need]) {
      warned[need] = true;
      warnings.push(need === 'hunger' ? 'Tienes hambre (C para comer)' : 'Tienes sed (B para beber)');
    }
    if (value > NEEDS.WARN_AT) warned[need] = false;
    if (value > 0) warned[emptyKey] = false;
  };

  return {
    /**
     * One simulation tick.
     * @param {number} step seconds
     * @param {{ running: boolean, drainMultiplier?: number }} activity
     * @returns {{ damage: number, canRegenerate: boolean, warnings: string[] }}
     */
    update: (step, { running, drainMultiplier = 1 }) => {
      const rate = (running ? NEEDS.RUN_MULTIPLIER : 1) * drainMultiplier * step;
      hunger = clamp(hunger - NEEDS.HUNGER_PER_SECOND * rate);
      thirst = clamp(thirst - NEEDS.THIRST_PER_SECOND * rate);

      const warnings = [];
      checkWarnings('hunger', hunger, warnings);
      checkWarnings('thirst', thirst, warnings);

      const emptyNeeds = (hunger <= 0 ? 1 : 0) + (thirst <= 0 ? 1 : 0);
      return {
        damage: emptyNeeds * NEEDS.EMPTY_DAMAGE_PER_SECOND * step,
        canRegenerate: hunger > NEEDS.REGEN_THRESHOLD && thirst > NEEDS.REGEN_THRESHOLD,
        warnings,
      };
    },

    /** @returns {number} how much hunger was restored */
    eat: () => {
      const before = hunger;
      hunger = clamp(hunger + NEEDS.FOOD_RESTORES);
      return hunger - before;
    },

    /** @returns {number} how much thirst was restored */
    drink: () => {
      const before = thirst;
      thirst = clamp(thirst + NEEDS.WATER_RESTORES);
      return thirst - before;
    },

    /** After a respawn: never worse than RESPAWN_LEVEL. */
    recover: () => {
      hunger = Math.max(hunger, NEEDS.RESPAWN_LEVEL);
      thirst = Math.max(thirst, NEEDS.RESPAWN_LEVEL);
    },

    /** @returns {number} */
    hunger: () => hunger,
    /** @returns {number} */
    thirst: () => thirst,

    /** @returns {NeedsSnapshot} */
    snapshot: () => ({ hunger, thirst }),

    /** @param {Partial<NeedsSnapshot> | undefined} data */
    restore: (data) => {
      if (Number.isFinite(data?.hunger)) hunger = clamp(data.hunger);
      if (Number.isFinite(data?.thirst)) thirst = clamp(data.thirst);
    },
  };
};
