/**
 * The horde.
 *
 * Design choices that keep this cheap enough to run beside the world streaming:
 *
 * - **No rigid bodies.** Shamblers walk on flat ground, so their collision is a
 *   slide against the building footprint boxes the chunk manager already holds.
 *   Rapier is still used for line of sight, where it pays for itself.
 * - **One draw call.** Every zombie is an instance of the same merged crewmate
 *   geometry; colour variation and hit flashes ride on the instance colour.
 * - **A fixed pool.** The population is capped and kept in a ring around the
 *   player: cost is bounded by MAX_ALIVE, never by the size of the map.
 */

import type { PhysicsWorld } from '../physics/physics-world.ts';
import type { ChunkManager } from '../world/chunk-manager.ts';
import type { Weapon } from './items.ts';

/**
 * The shelter's palisade, while it stands: a circle zombies cannot enter.
 * With the player inside, they beat on it instead of on the player.
 */
export type Barrier = { x: number; z: number; radius: number; onHit: () => void };

/** One slot of the horde's pool; dead ones wait to be reused. */
type Zombie = {
  alive: boolean;
  x: number;
  /** Ground height under the zombie, refreshed as it moves. */
  y: number;
  z: number;
  facing: number;
  health: number;
  aggroUntil: number;
  nextAttack: number;
  nextThink: number;
  nextWander: number;
  wanderX: number;
  wanderZ: number;
  flashUntil: number;
  bob: number;
  scale: number;
};
import * as THREE from 'three';

import { HEALTH_BARS, ZOMBIES } from '../config/game.config.ts';
import { buildCrewmateGeometry } from './avatar.ts';
import { createHealthBars } from './health-bars.ts';

const EYE_HEIGHT = 1.2;
const WANDER_INTERVAL = 4;
const FLASH_COLOR = new THREE.Color(2.2, 1.2, 1.1);
const BASE_COLOR = new THREE.Color(1, 1, 1);

export const createZombieHorde = ({ scene, physics, chunkManager, random = Math.random }: { scene: THREE.Scene; physics: PhysicsWorld; chunkManager: ChunkManager; random?: () => number }) => {
  const geometry = buildCrewmateGeometry(
    { body: ZOMBIES.BODY_COLOR, visor: ZOMBIES.VISOR_COLOR, legs: 0x4a6138 },
    { hunch: 0.22, detail: ZOMBIES.MESH_DETAIL },
  );
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const mesh = new THREE.InstancedMesh(geometry, material, ZOMBIES.MAX_ALIVE);
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  // Only the live zombies are drawn: render() packs them at the front.
  mesh.count = 0;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(mesh);

  const bars = createHealthBars(scene, ZOMBIES.MAX_ALIVE);

  const dummy = new THREE.Object3D();
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  const tint = new THREE.Color();

  const pool: Zombie[] = [];
  for (let i = 0; i < ZOMBIES.MAX_ALIVE; i += 1) {
    pool.push({
      alive: false,
      x: 0,
      y: 0,
      z: 0,
      facing: 0,
      health: 0,
      aggroUntil: 0,
      nextAttack: 0,
      nextThink: 0,
      nextWander: 0,
      wanderX: 0,
      wanderZ: 0,
      flashUntil: 0,
      bob: 0,
      scale: 1,
    });
    mesh.setMatrixAt(i, hidden);
    mesh.setColorAt(i, BASE_COLOR);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  const ray = new physics.RAPIER.Ray({ x: 0, y: EYE_HEIGHT, z: 0 }, { x: 0, y: 0, z: 1 });
  let spawnCredit = 0;
  /** No spawns inside */
  let safeZone: { x: number, z: number, radius: number } | null = null;
  let alive = 0;
  let kills = 0;
  let clock = 0;

  /**
   * Is the straight line from a zombie's eyes to the player free of walls?
   * Only colliders near the player exist, which is exactly the range that matters.
   */
  const canSee = (zombie: Zombie, target: THREE.Vector3): boolean => {
    // Eyes to the player's centre, in 3D: a hill between them hides the
    // player, a slope under them does not.
    const eyeY = groundOf(zombie) + EYE_HEIGHT;
    const dx = target.x - zombie.x;
    const dy = target.y - eyeY;
    const dz = target.z - zombie.z;
    const length = Math.hypot(dx, dy, dz);
    if (length < 0.5) return true;
    // Rays are cast in physics space, which follows the player (floating origin).
    const eye = physics.toLocal(zombie.x, zombie.z);
    ray.origin.x = eye.x;
    ray.origin.y = eyeY;
    ray.origin.z = eye.z;
    ray.dir.x = dx / length;
    ray.dir.y = dy / length;
    ray.dir.z = dz / length;
    return physics.world.castRay(ray, length - 0.4, true) === null;
  };

  /** Ground under a zombie; where it is not loaded, the last height known. */
  const groundOf = (zombie: Zombie): number => {
    const ground = chunkManager.heightAt(zombie.x, zombie.z);
    if (ground !== null) zombie.y = ground;
    return zombie.y;
  };

  /**
   * Moves a zombie, sliding along walls instead of walking into them.
   */
  /** The palisade this tick, if it stands. */
  let wall: Barrier | null = null;

  const moveWithSlide = (zombie: Zombie, dx: number, dz: number): void => {
    // Only a zombie outside the palisade is kept out; one already in (it was
    // broken when it got there) can still walk out.
    const fence = wall;
    const fenced = fence !== null && Math.hypot(zombie.x - fence.x, zombie.z - fence.z) >= fence.radius + ZOMBIES.RADIUS;
    const blocked = (x: number, z: number): boolean =>
      chunkManager.isInsideBuilding(x, z, ZOMBIES.RADIUS + 0.1)
      || !chunkManager.isInWorld(x, z)
      || (fenced && fence !== null && Math.hypot(x - fence.x, z - fence.z) < fence.radius + ZOMBIES.RADIUS);

    if (!blocked(zombie.x + dx, zombie.z + dz)) {
      zombie.x += dx;
      zombie.z += dz;
      return;
    }
    if (!blocked(zombie.x + dx, zombie.z)) {
      zombie.x += dx;
      return;
    }
    if (!blocked(zombie.x, zombie.z + dz)) zombie.z += dz;
  };

  const trySpawn = (playerPosition: THREE.Vector3) => {
    const slot = pool.find((zombie) => !zombie.alive);
    if (!slot) return false;

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const angle = random() * Math.PI * 2;
      const distance =
        ZOMBIES.SPAWN_MIN_DISTANCE +
        random() * (ZOMBIES.SPAWN_MAX_DISTANCE - ZOMBIES.SPAWN_MIN_DISTANCE);
      const x = playerPosition.x + Math.sin(angle) * distance;
      const z = playerPosition.z + Math.cos(angle) * distance;

      if (!chunkManager.isInWorld(x, z) || !chunkManager.isReadyAt(x, z)) continue;
      if (chunkManager.isInsideBuilding(x, z, 1.4)) continue;
      if (safeZone && Math.hypot(x - safeZone.x, z - safeZone.z) < safeZone.radius) continue;

      slot.alive = true;
      slot.x = x;
      slot.z = z;
      slot.y = chunkManager.heightAt(x, z) ?? 0;
      slot.facing = angle + Math.PI;
      slot.health = ZOMBIES.HEALTH;
      slot.aggroUntil = 0;
      slot.nextAttack = 0;
      slot.nextThink = clock + random() * ZOMBIES.THINK_INTERVAL;
      slot.nextWander = 0;
      slot.flashUntil = 0;
      slot.bob = random() * Math.PI * 2;
      slot.scale = 0.92 + random() * 0.16;
      alive += 1;
      return true;
    }
    return false;
  };

  return {
    /**
     * One simulation tick.
     * @param step seconds
     */
    fixedUpdate: (step: number, playerPosition: THREE.Vector3, onPlayerHit: (damage: number, from: { x: number; z: number }) => void, barrier: Barrier | null = null) => {
      clock += step;
      wall = barrier;

      if (alive < ZOMBIES.MAX_ALIVE) {
        spawnCredit += ZOMBIES.SPAWNS_PER_SECOND * step;
        while (spawnCredit >= 1) {
          spawnCredit -= 1;
          if (!trySpawn(playerPosition)) break;
        }
      }

      const playerSheltered = barrier !== null
        && Math.hypot(playerPosition.x - barrier.x, playerPosition.z - barrier.z) < barrier.radius;

      for (const zombie of pool) {
        if (!zombie.alive) continue;

        const dx = playerPosition.x - zombie.x;
        const dz = playerPosition.z - zombie.z;
        const distance = Math.hypot(dx, dz) || 1e-5;

        if (distance > ZOMBIES.DESPAWN_DISTANCE) {
          zombie.alive = false;
          alive -= 1;
          continue;
        }

        if (clock >= zombie.nextThink) {
          zombie.nextThink = clock + ZOMBIES.THINK_INTERVAL;
          if (distance < ZOMBIES.SIGHT_RANGE && canSee(zombie, playerPosition)) {
            zombie.aggroUntil = clock + ZOMBIES.AGGRO_MEMORY;
          }
        }

        const chasing = clock < zombie.aggroUntil;
        let speed;
        let dirX;
        let dirZ;

        if (chasing) {
          speed = ZOMBIES.CHASE_SPEED;
          dirX = dx / distance;
          dirZ = dz / distance;
        } else {
          if (clock >= zombie.nextWander) {
            zombie.nextWander = clock + WANDER_INTERVAL * (0.6 + random());
            const angle = random() * Math.PI * 2;
            zombie.wanderX = Math.sin(angle);
            zombie.wanderZ = Math.cos(angle);
          }
          speed = ZOMBIES.WALK_SPEED;
          dirX = zombie.wanderX;
          dirZ = zombie.wanderZ;
        }

        // The player is behind the palisade: whoever reaches it beats on it.
        if (playerSheltered && barrier && chasing) {
          const bx = barrier.x - zombie.x;
          const bz = barrier.z - zombie.z;
          const toCentre = Math.hypot(bx, bz) || 1e-5;
          if (toCentre <= barrier.radius + ZOMBIES.ATTACK_RANGE * 0.6) {
            zombie.facing = Math.atan2(bx / toCentre, bz / toCentre);
            if (clock >= zombie.nextAttack) {
              zombie.nextAttack = clock + ZOMBIES.ATTACK_INTERVAL;
              barrier.onHit();
            }
            continue;
          }
        }

        if (distance > ZOMBIES.ATTACK_RANGE && !(playerSheltered && distance <= ZOMBIES.ATTACK_RANGE * 2)) {
          moveWithSlide(zombie, dirX * speed * step, dirZ * speed * step);
          zombie.facing = Math.atan2(dirX, dirZ);
          zombie.bob += step * speed * 3.4;
        } else if (playerSheltered) {
          // Close, but on the other side of the palisade.
          zombie.facing = Math.atan2(dx / distance, dz / distance);
        } else {
          zombie.facing = Math.atan2(dx / distance, dz / distance);
          if (clock >= zombie.nextAttack) {
            zombie.nextAttack = clock + ZOMBIES.ATTACK_INTERVAL;
            onPlayerHit(ZOMBIES.ATTACK_DAMAGE, zombie);
          }
        }
      }

    },

    /**
     * Refreshes the instance matrices and health bars. Called once per rendered frame.
     * @param metersPerPixel world meters per screen pixel, so bars keep a readable size
     */
    render: (metersPerPixel: number) => {
      // Live zombies go to the first instance slots and mesh.count stops
      // there: dead pool entries used to be drawn as zero-scaled copies, which
      // still cost their triangles twice (camera and shadow pass).
      let liveCount = 0;
      bars.begin();

      for (const zombie of pool) {
        if (!zombie.alive) continue;
        const ground = groundOf(zombie);
        dummy.position.set(zombie.x, ground + Math.sin(zombie.bob) * 0.045, zombie.z);
        dummy.rotation.set(0, zombie.facing, Math.sin(zombie.bob * 0.5) * 0.05);
        dummy.scale.setScalar(zombie.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(liveCount, dummy.matrix);

        const flashing = clock < zombie.flashUntil;
        tint.copy(flashing ? FLASH_COLOR : BASE_COLOR);
        mesh.setColorAt(liveCount, tint);
        liveCount += 1;

        bars.add(zombie.x, ground + HEALTH_BARS.OFFSET_Y * zombie.scale, zombie.z, zombie.health / ZOMBIES.HEALTH);
      }
      mesh.count = liveCount;
      bars.end(metersPerPixel);

      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      return liveCount;
    },

    /**
     * Resolves an attack: everything inside the weapon's cone and range takes damage.
     * @param facing radians
     */
    resolveAttack: (origin: { x: number, z: number }, facing: number, weapon: Weapon): { hits: number, killed: number, drops: { id: string, count: number }[] } => {
      const halfAngle = ((weapon.spread ?? 20) * Math.PI) / 180;
      const forwardX = Math.sin(facing);
      const forwardZ = Math.cos(facing);
      const result: { hits: number; killed: number; drops: { id: string; count: number }[] } = { hits: 0, killed: 0, drops: [] };

      for (const zombie of pool) {
        if (!zombie.alive) continue;
        const dx = zombie.x - origin.x;
        const dz = zombie.z - origin.z;
        const distance = Math.hypot(dx, dz);
        if (distance > weapon.range) continue;
        if (distance > 0.2) {
          const alignment = (dx * forwardX + dz * forwardZ) / distance;
          if (alignment < Math.cos(halfAngle)) continue;
        }

        zombie.health -= weapon.damage;
        zombie.aggroUntil = clock + ZOMBIES.AGGRO_MEMORY;
        zombie.flashUntil = clock + 0.12;
        result.hits += 1;

        if (zombie.health <= 0) {
          zombie.alive = false;
          alive -= 1;
          kills += 1;
          result.killed += 1;
          // Sometimes they were carrying something worth taking.
          if (random() < 0.28) {
            result.drops.push({ id: 'ammo', count: 1 + Math.floor(random() * 3) });
          } else if (random() < 0.12) {
            result.drops.push({ id: 'bandage', count: 1 });
          }
        }
      }
      return result;
    },

    /**
     * Noise draws them in: looting, and above all gunfire.
     */
    makeNoise: (x: number, z: number, radius: number) => {
      for (const zombie of pool) {
        if (!zombie.alive) continue;
        if (Math.hypot(zombie.x - x, zombie.z - z) > radius) continue;
        zombie.aggroUntil = clock + ZOMBIES.AGGRO_MEMORY;
      }
    },

    /** Live positions, for the minimap. */
    positions: () => pool.filter((zombie) => zombie.alive),

    counts: () => ({ alive, kills }),

    /** @param zone where nothing may appear */
    setSafeZone: (zone: { x: number, z: number, radius: number } | null) => {
      safeZone = zone;
    },

    clear: () => {
      for (const zombie of pool) zombie.alive = false;
      alive = 0;
    },

    dispose: () => {
      bars.dispose();
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
};
