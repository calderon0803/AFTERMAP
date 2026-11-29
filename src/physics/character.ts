/**
 * Kinematic character controller.
 *
 * A kinematic capsule split in two jobs:
 * - Rapier's character controller handles walls, and only walls: it slides the
 *   capsule along them without the jitter a dynamic body gives you when you
 *   push it around with forces.
 * - One ray straight down handles the floor: where it is, standing on it,
 *   following it down steps, landing.
 *
 * The controller never sees the terrain. Every way we found of letting it touch
 * the floor (gravity, a downward "stick" speed, its own snap-to-ground, resting
 * the capsule at its offset) ended with it reporting a floor contact at time of
 * impact zero and refusing horizontal movement: the character crawled, stuttered
 * or stopped dead, depending on the direction it walked in.
 *
 * Pure simulation: no Three.js, no DOM. Input arrives as a desired velocity in
 * world space, output is a position. That is exactly the shape a server tick
 * would need.
 */

import type { Collider, PhysicsWorld } from './physics-world.ts';
import { PLAYER } from '../config/game.config.ts';

const CONTROLLER_OFFSET = 0.02;

/**
 * How far a grounded character follows the floor down in one tick (stepping off
 * a kerb) instead of starting to fall. Above this it is a drop, and it falls.
 * Going up needs no limit here: the floor probe starts at the capsule centre,
 * so anything higher than that is not floor, it is a wall.
 */
const GROUND_FOLLOW = 0.45;

/** Height above the floor that still counts as standing on it. */
const GROUND_SETTLE_BAND = 0.04;

/** How far below the feet the ground probe still looks for a floor. */
const GROUND_PROBE_EXTRA = 0.6;

export const createCharacter = (physics: PhysicsWorld, spawn: { x: number; z: number }) => {
  const { RAPIER, world } = physics;

  const radius = PLAYER.RADIUS;
  const halfHeight = Math.max((PLAYER.HEIGHT - 2 * radius) / 2, 0.1);
  const centerY = halfHeight + radius;

  const start = physics.toLocal(spawn.x, spawn.z);
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(start.x, centerY + 0.2, start.z),
  );
  const collider = world.createCollider(RAPIER.ColliderDesc.capsule(halfHeight, radius), body);

  const controller = world.createCharacterController(CONTROLLER_OFFSET);

  // Rapier nudges the character along every contact normal each tick so it does
  // not rest exactly at the controller offset. Keep it: at exactly that distance
  // the controller reports a contact at time of impact zero and stops sliding,
  // so with the nudge off a character brushing a façade crawled at half speed.
  // (It used to be off because on the floor the nudge accumulated upwards and
  // lifted the character; the controller no longer sees the floor.)
  controller.setNormalNudgeFactor(1e-4);
  controller.setApplyImpulsesToDynamicBodies(true);
  controller.setCharacterMass(80);

  /** Obstacles the controller may collide with: everything but the terrain. */
  const notTerrain = (other: Collider): boolean => !physics.isTerrain(other);

  let verticalSpeed = 0;
  let grounded = false;

  // Reused across ticks: Rapier objects are WASM-backed and allocating one per
  // frame would hand the garbage collector work for nothing.
  const probe = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  const probeReach = centerY + GROUND_PROBE_EXTRA;

  /**
   * Floor height straight below a point, ignoring the character itself.
   * @returns world y of the floor, or null if there is none in reach
   */
  const floorHeightUnder = (x: number, y: number, z: number): number | null => {
    probe.origin.x = x;
    probe.origin.y = y;
    probe.origin.z = z;
    const hit = world.castRay(probe, probeReach, true, undefined, undefined, collider);
    return hit ? y - hit.timeOfImpact : null;
  };

  return {
    /** Capsule centre height above the feet. */
    centerY,

    /**
     * Advances one fixed step.
     * @param velocity desired horizontal velocity, m/s
     * @param step seconds
     */
    update: (velocity: { x: number, z: number }, wantsJump: boolean, step: number) => {
      if (grounded) {
        verticalSpeed = wantsJump ? PLAYER.JUMP_SPEED : 0;
      } else {
        verticalSpeed += PLAYER.GRAVITY * step;
      }

      // Walls only: the terrain is filtered out, the floor ray handles it.
      controller.computeColliderMovement(
        collider,
        { x: velocity.x * step, y: verticalSpeed * step, z: velocity.z * step },
        undefined,
        undefined,
        notTerrain,
      );

      const movement = controller.computedMovement();
      const wasGrounded = grounded;

      const current = body.translation();
      const nextX = current.x + movement.x;
      let nextY = current.y + movement.y;
      const nextZ = current.z + movement.z;

      // Floor.
      //
      // The character never goes below the floor (this also recovers it if a
      // chunk's colliders appear while the capsule is inside them). Standing or
      // landing puts it exactly on the floor, and a grounded character follows
      // small steps down instead of falling. A rising character (a jump) is
      // only kept above the floor.
      grounded = false;
      const floorY = floorHeightUnder(nextX, nextY, nextZ);
      if (floorY !== null) {
        const restingY = floorY + centerY;
        const above = nextY - restingY;
        if (verticalSpeed > 0) {
          nextY = Math.max(nextY, restingY);
        } else if (above <= GROUND_SETTLE_BAND || (wasGrounded && above <= GROUND_FOLLOW)) {
          nextY = restingY;
          grounded = true;
          verticalSpeed = 0;
        }
      }

      body.setNextKinematicTranslation({ x: nextX, y: nextY, z: nextZ });
    },

    /** @returns capsule centre, world coordinates */
    position: (): { x: number, y: number, z: number } => {
      const local = body.translation();
      const { x, z } = physics.toWorld(local.x, local.z);
      return { x, y: local.y, z };
    },

    /** @param point world coordinates */
    /** @param point world coordinates; y is the ground height there (0 when omitted) */
    teleport: (point: { x: number; z: number; y?: number }) => {
      verticalSpeed = 0;
      // Far teleports first move physics space there, so the body lands near its origin.
      physics.rebase(point.x, point.z);
      const { x, z } = physics.toLocal(point.x, point.z);
      const y = (point.y ?? 0) + centerY + 0.2;
      body.setTranslation({ x, y, z }, true);
      body.setNextKinematicTranslation({ x, y, z });
    },

    /**
     * Moves the capsule sideways without touching its height or vertical
     * speed: how the world's border holds the player back.
     */
    setHorizontal: (worldX: number, worldZ: number) => {
      const { y } = body.translation();
      const { x, z } = physics.toLocal(worldX, worldZ);
      body.setTranslation({ x, y, z }, true);
      body.setNextKinematicTranslation({ x, y, z });
    },

    isGrounded: () => grounded,
    verticalSpeed: () => verticalSpeed,
  };
};
