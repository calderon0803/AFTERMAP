/**
 * Hunger and thirst.
 *
 * Plain state with no rendering, like the inventory: the game ticks it, the HUD
 * reads it, and a server could own it unchanged. Both values run from 0 to
 * NEEDS.MAX, where MAX is sated; at zero they bite into health like poison in
 * Pokémon: a small fixed chunk on a slow beat (NEEDS.POISON_DAMAGE every
 * NEEDS.POISON_INTERVAL seconds), not a steady bleed.
 */

import { NEEDS } from '../config/game.config.ts';

export type NeedsSnapshot = { hunger: number, thirst: number };

export const createNeeds = () => {
  let hunger = NEEDS.MAX;
  let thirst = NEEDS.MAX;
  /** Seconds since the last poison bite, while a need is at zero. */
  let poisonClock = 0;
  // Each warning fires once per dip below its threshold, not every tick.
  const warned = { hunger: false, thirst: false, hungerEmpty: false, thirstEmpty: false };

  const clamp = (value: number): number => Math.max(0, Math.min(NEEDS.MAX, value));

  const checkWarnings = (need: 'hunger' | 'thirst', value: number, warnings: string[]) => {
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
     * @param step seconds
     */
    update: (step: number, { running, drainMultiplier = 1 }: { running: boolean, drainMultiplier?: number }): { damage: number, canRegenerate: boolean, warnings: string[] } => {
      const rate = (running ? NEEDS.RUN_MULTIPLIER : 1) * drainMultiplier * step;
      hunger = clamp(hunger - NEEDS.HUNGER_PER_SECOND * rate);
      thirst = clamp(thirst - NEEDS.THIRST_PER_SECOND * rate);

      const warnings: string[] = [];
      checkWarnings('hunger', hunger, warnings);
      checkWarnings('thirst', thirst, warnings);

      // One fixed bite per empty need, once per POISON_INTERVAL.
      const emptyNeeds = (hunger <= 0 ? 1 : 0) + (thirst <= 0 ? 1 : 0);
      let damage = 0;
      if (emptyNeeds === 0) {
        poisonClock = 0;
      } else {
        poisonClock += step;
        if (poisonClock >= NEEDS.POISON_INTERVAL) {
          poisonClock -= NEEDS.POISON_INTERVAL;
          damage = emptyNeeds * NEEDS.POISON_DAMAGE;
        }
      }
      return {
        damage,
        canRegenerate: hunger > NEEDS.REGEN_THRESHOLD && thirst > NEEDS.REGEN_THRESHOLD,
        warnings,
      };
    },

    /** @returns how much hunger was restored */
    eat: (): number => {
      const before = hunger;
      hunger = clamp(hunger + NEEDS.FOOD_RESTORES);
      return hunger - before;
    },

    /** @returns how much thirst was restored */
    drink: (): number => {
      const before = thirst;
      thirst = clamp(thirst + NEEDS.WATER_RESTORES);
      return thirst - before;
    },

    /** After a respawn: never worse than RESPAWN_LEVEL. */
    recover: () => {
      hunger = Math.max(hunger, NEEDS.RESPAWN_LEVEL);
      thirst = Math.max(thirst, NEEDS.RESPAWN_LEVEL);
      poisonClock = 0;
    },

    /** @returns */
    hunger: (): number => hunger,
    /** @returns */
    thirst: (): number => thirst,

    /** @returns */
    snapshot: (): NeedsSnapshot => ({ hunger, thirst }),

    restore: (data: Partial<NeedsSnapshot> | undefined) => {
      const saved = data ?? {};
      if (typeof saved.hunger === 'number' && Number.isFinite(saved.hunger)) hunger = clamp(saved.hunger);
      if (typeof saved.thirst === 'number' && Number.isFinite(saved.thirst)) thirst = clamp(saved.thirst);
    },
  };
};
