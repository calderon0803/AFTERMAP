/**
 * The player's shelter: one searched building, boarded up with scrap, and
 * upgraded from there (SHELTER.LEVELS).
 *
 * It is where the player comes back after dying, no zombie appears near it,
 * and resting next to it heals faster and slows hunger and thirst. How much of
 * each depends on its level. A palisade around the door (the barricade) keeps
 * zombies out while it stands; they wear it down, the player repairs it with
 * scrap, and while it is broken the shelter protects nothing. Level 3 adds a
 * generator that burns fuel; unfuelled, the shelter works as level 2.
 *
 * It is stored by cartographic id plus the spot it was claimed from, which is
 * outside the building and therefore a safe place to put the player back.
 */

import type { BuildingMeta } from '../shared/types.ts';
import type { Inventory } from './inventory.ts';
import type { Looting } from './looting.ts';
import { SHELTER } from '../config/game.config.ts';

export type ShelterSnapshot = {
  id: string;
  label: string;
  door: { x: number; z: number };
  /** Where the building is, to face the barricade towards it. */
  centre?: { x: number; z: number };
  /** 1-based. */
  level?: number;
  barricade?: number;
  /** Seconds of generator power left. */
  fuel?: number;
};

export type ShelterLevel = (typeof SHELTER.LEVELS)[number];

/** What the shelter gives right now. */
export type ShelterStats = {
  level: number;
  name: string;
  safeRadius: number;
  regen: number;
  needs: number;
  barricade: number;
  barricadeMax: number;
  /** The barricade still stands. */
  intact: boolean;
  generator: boolean;
  /** The generator has fuel and runs. */
  powered: boolean;
  fuel: number;
  fuelMax: number;
};

type Result = { ok: boolean; message: string };

export const createShelter = ({ inventory, looting }: { inventory: Inventory; looting: Looting }) => {
  let home: Required<ShelterSnapshot> | null = null;
  let version = 0;

  const levelOf = (level: number): ShelterLevel => SHELTER.LEVELS[Math.max(0, Math.min(SHELTER.LEVELS.length, level) - 1)];

  const stats = (): ShelterStats | null => {
    if (!home) return null;
    const level = levelOf(home.level);
    const powered = level.generator && home.fuel > 0;
    // A generator without fuel is a level 2 shelter.
    const effective = level.generator && !powered ? levelOf(home.level - 1) : level;
    const intact = home.barricade > 0;
    return {
      level: home.level,
      name: level.name,
      // A broken barricade protects nothing.
      safeRadius: intact ? effective.safeRadius : 0,
      regen: intact ? effective.regen : 1,
      needs: intact ? effective.needs : 1,
      barricade: home.barricade,
      barricadeMax: level.barricade,
      intact,
      generator: level.generator,
      powered,
      fuel: home.fuel,
      fuelMax: SHELTER.GENERATOR_CANS * SHELTER.FUEL_SECONDS,
    };
  };

  /** Spends a level's materials, or says what is missing. */
  const pay = (cost: { scrap: number; fuel: number }): string | null => {
    const scrap = inventory.countOf('scrap');
    const fuel = inventory.countOf('fuel');
    if (scrap < cost.scrap || fuel < cost.fuel) {
      const missing = [];
      if (scrap < cost.scrap) missing.push(`${cost.scrap - scrap} de chatarra`);
      if (fuel < cost.fuel) missing.push(`${cost.fuel - fuel} de combustible`);
      return `Te falta ${missing.join(' y ')}`;
    }
    if (cost.scrap) inventory.consume('scrap', cost.scrap);
    if (cost.fuel) inventory.consume('fuel', cost.fuel);
    return null;
  };

  return {
    /**
     * Fortifies the building next to the player (level 1).
     * @param candidate building within reach
     * @param position where the player stands
     */
    claim: (candidate: { meta: BuildingMeta } | null, position: { x: number, z: number }, label: string): Result => {
      if (!candidate) return { ok: false, message: 'No hay ningún edificio a mano' };
      const { id } = candidate.meta;
      if (home?.id === id) return { ok: false, message: 'Ya es tu refugio' };
      if (!looting.isEmptied(id)) {
        return { ok: false, message: 'Regístralo antes de convertirlo en refugio' };
      }
      const missing = pay(SHELTER.LEVELS[0]);
      if (missing) return { ok: false, message: `${missing} para fortificarlo` };
      const moved = home !== null;
      const [cx, cz] = candidate.meta.centre;
      home = {
        id,
        label,
        door: { x: position.x, z: position.z },
        centre: { x: cx, z: cz },
        level: 1,
        barricade: SHELTER.LEVELS[0].barricade,
        fuel: 0,
      };
      version += 1;
      return {
        ok: true,
        message: moved ? `Te trasladas: ${label} es tu nuevo refugio` : `${label} es ahora tu refugio`,
      };
    },

    /** The next level and what it costs, or null at the top. */
    nextLevel: (): ShelterLevel | null => (home && home.level < SHELTER.LEVELS.length ? levelOf(home.level + 1) : null),

    upgrade: (): Result => {
      if (!home) return { ok: false, message: 'No tienes refugio' };
      if (home.level >= SHELTER.LEVELS.length) return { ok: false, message: 'Tu refugio ya está al máximo' };
      const next = levelOf(home.level + 1);
      const missing = pay(next);
      if (missing) return { ok: false, message: missing };
      const before = levelOf(home.level).barricade;
      home.level += 1;
      // The new level's palisade comes on top of what was standing.
      home.barricade = Math.min(next.barricade, home.barricade + (next.barricade - before));
      version += 1;
      return { ok: true, message: `Refugio mejorado: ${next.name}` };
    },

    /** Scrap a full repair would take (capped by what the player has). */
    repairCost: (): { scrap: number; full: number } => {
      const current = stats();
      if (!current) return { scrap: 0, full: 0 };
      const full = Math.ceil((current.barricadeMax - current.barricade) / SHELTER.REPAIR_POINTS) * SHELTER.REPAIR_SCRAP;
      return { scrap: Math.min(full, inventory.countOf('scrap')), full };
    },

    /** Repairs as much as the scrap in the backpack allows. */
    repair: (): Result => {
      const current = stats();
      if (!home || !current) return { ok: false, message: 'No tienes refugio' };
      if (current.barricade >= current.barricadeMax) return { ok: false, message: 'La barricada está entera' };
      let spent = 0;
      while (home.barricade < current.barricadeMax && inventory.consume('scrap', SHELTER.REPAIR_SCRAP)) {
        home.barricade = Math.min(current.barricadeMax, home.barricade + SHELTER.REPAIR_POINTS);
        spent += SHELTER.REPAIR_SCRAP;
      }
      if (spent === 0) return { ok: false, message: 'Necesitas chatarra para reparar la barricada' };
      version += 1;
      return { ok: true, message: `Reparas la barricada (${spent} de chatarra)` };
    },

    /** Pours one can of fuel into the generator. */
    refuel: (): Result => {
      const current = stats();
      if (!home || !current?.generator) return { ok: false, message: 'Tu refugio no tiene generador' };
      if (home.fuel > current.fuelMax - SHELTER.FUEL_SECONDS) return { ok: false, message: 'El generador está lleno' };
      if (!inventory.consume('fuel', 1)) return { ok: false, message: 'No llevas combustible' };
      home.fuel = Math.min(current.fuelMax, home.fuel + SHELTER.FUEL_SECONDS);
      version += 1;
      return { ok: true, message: 'Repostas el generador' };
    },

    /**
     * A zombie's blow on the barricade.
     * @returns true when this blow broke it
     */
    damage: (points: number): boolean => {
      if (!home || home.barricade <= 0) return false;
      home.barricade = Math.max(0, home.barricade - points);
      version += 1;
      return home.barricade === 0;
    },

    /**
     * Burns generator fuel. Runs with the world, wherever the player is.
     * @param step seconds
     * @returns true when the generator just ran dry
     */
    update: (step: number): boolean => {
      if (!home || home.fuel <= 0 || !levelOf(home.level).generator) return false;
      const before = Math.ceil(home.fuel);
      home.fuel = Math.max(0, home.fuel - step);
      // Bump the version once a second, not every tick: the HUD redraws on it.
      if (Math.ceil(home.fuel) !== before) version += 1;
      return home.fuel === 0;
    },

    stats,

    current: (): Required<ShelterSnapshot> | null => home,

    isShelter: (id: string) => home?.id === id,

    /**
     * @returns meters to the shelter door, Infinity without one
     */
    distanceFrom: (x: number, z: number): number => (home ? Math.hypot(x - home.door.x, z - home.door.z) : Infinity),

    isHome: (x: number, z: number) => home !== null && Math.hypot(x - home.door.x, z - home.door.z) <= SHELTER.HOME_RADIUS,

    /** Changes with anything the HUD or the 3D barricade show. */
    version: () => version,

    snapshot: (): ShelterSnapshot | null => home,

    restore: (data: ShelterSnapshot | null | undefined) => {
      if (!data || typeof data.id !== 'string' || !Number.isFinite(data.door?.x) || !Number.isFinite(data.door?.z)) {
        home = null;
        return;
      }
      const level = Number.isFinite(data.level) ? Math.max(1, Math.min(SHELTER.LEVELS.length, Math.floor(data.level as number))) : 1;
      const max = levelOf(level).barricade;
      home = {
        id: data.id,
        label: String(data.label ?? 'Refugio'),
        door: { x: data.door.x, z: data.door.z },
        // Older saves have no centre: the barricade then faces north.
        centre: Number.isFinite(data.centre?.x) && Number.isFinite(data.centre?.z)
          ? { x: data.centre?.x as number, z: data.centre?.z as number }
          : { x: data.door.x, z: data.door.z - 5 },
        level,
        barricade: Number.isFinite(data.barricade) ? Math.max(0, Math.min(max, data.barricade as number)) : max,
        fuel: Number.isFinite(data.fuel) ? Math.max(0, Math.min(SHELTER.GENERATOR_CANS * SHELTER.FUEL_SECONDS, data.fuel as number)) : 0,
      };
      version += 1;
    },
  };
};

export type Shelter = ReturnType<typeof createShelter>;
