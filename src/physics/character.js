/**
 * Kinematic character controller.
 *
 * A kinematic capsule driven by Rapier's character controller: it slides along
 * walls, climbs kerbs and sticks to the ground, without the jitter a dynamic
 * body gives you when you push it around with forces.
 *
 * Pure simulation: no Three.js, no DOM. Input arrives as a desired velocity in
 * world space, output is a position. That is exactly the shape a server tick
 * would need.
 */

import { PLAYER } from '../config/game.config.js';

const DEG2RAD = Math.PI / 180;
const MAX_SLOPE_CLIMB = 52 * DEG2RAD;
const MIN_SLOPE_SLIDE = 32 * DEG2RAD;
const AUTOSTEP_HEIGHT = 0.45;
const AUTOSTEP_MIN_WIDTH = 0.2;
const CONTROLLER_OFFSET = 0.02;

/**
 * How far below the character snap-to-ground may look for a floor.
 * Kept short on purpose: when the capsule is already touching the floor, the
 * cast that looks for ground starts inside it, finds nothing and snaps by the
 * full distance. With 0.4 m that threw the character half a metre underground
 * in a single tick, deep enough that the controller never recovered.
 */
const SNAP_TO_GROUND = 0.1;

/**
 * Downward speed applied while grounded, only to keep contact with the floor.
 * It must stay well under CONTROLLER_OFFSET per tick (0.02 m at 60 Hz), or the
 * character pushes itself into the ground instead of resting on it.
 */
const GROUND_STICK_SPEED = 0.1;

/** Hover the controller leaves after landing, removed when the character is grounded. */
const GROUND_SETTLE_BAND = CONTROLLER_OFFSET * 2;

/** How far below the feet the ground probe still looks for a floor. */
const GROUND_PROBE_EXTRA = 0.6;

/**
 * @param {ReturnType<import('./physics-world.js').createPhysicsWorld>} physics
 * @param {{ x: number, z: number }} spawn
 */
export const createCharacter = (physics, spawn) => {
  const { RAPIER, world } = physics;

  const radius = PLAYER.RADIUS;
  const halfHeight = Math.max((PLAYER.HEIGHT - 2 * radius) / 2, 0.1);
  const centerY = halfHeight + radius;

  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, centerY + 0.2, spawn.z),
  );
  const collider = world.createCollider(RAPIER.ColliderDesc.capsule(halfHeight, radius), body);

  const controller = world.createCharacterController(CONTROLLER_OFFSET);

  // Rapier nudges the character along every contact normal each tick (1e-4 by
  // default) so it cannot get wedged. On a floor that normal points up, so the
  // nudge accumulates: the character climbs ~6 mm/s, loses ground contact,
  // falls, lands slightly inside the ground and starts over. From the outside
  // it reads as the character sinking into the street. Our collision is flat
  // ground plus vertical walls, where there is nothing to get wedged in.
  controller.setNormalNudgeFactor(0);

  controller.enableAutostep(AUTOSTEP_HEIGHT, AUTOSTEP_MIN_WIDTH, true);
  controller.enableSnapToGround(SNAP_TO_GROUND);
  controller.setMaxSlopeClimbAngle(MAX_SLOPE_CLIMB);
  controller.setMinSlopeSlideAngle(MIN_SLOPE_SLIDE);
  controller.setApplyImpulsesToDynamicBodies(true);
  controller.setCharacterMass(80);

  let verticalSpeed = 0;
  let grounded = false;

  // Reused across ticks: Rapier objects are WASM-backed and allocating one per
  // frame would hand the garbage collector work for nothing.
  const probe = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  const probeReach = centerY + GROUND_PROBE_EXTRA;

  /**
   * Floor height straight below a point, ignoring the character itself.
   * @param {number} x
   * @param {number} y
   * @param {number} z
   * @returns {number | null} world y of the floor, or null if there is none in reach
   */
  const floorHeightUnder = (x, y, z) => {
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
     * @param {{ x: number, z: number }} velocity desired horizontal velocity, m/s
     * @param {boolean} wantsJump
     * @param {number} step seconds
     */
    update: (velocity, wantsJump, step) => {
      if (grounded) {
        verticalSpeed = wantsJump ? PLAYER.JUMP_SPEED : -GROUND_STICK_SPEED;
      } else {
        verticalSpeed += PLAYER.GRAVITY * step;
      }

      controller.computeColliderMovement(collider, {
        x: velocity.x * step,
        y: verticalSpeed * step,
        z: velocity.z * step,
      });

      const movement = controller.computedMovement();
      grounded = controller.computedGrounded();

      const current = body.translation();
      const nextX = current.x + movement.x;
      let nextY = current.y + movement.y;
      const nextZ = current.z + movement.z;

      // Ground clamp.
      //
      // Rapier's controller reports "grounded" while still letting the whole
      // requested downward movement through, so the capsule drifts into the
      // floor tick after tick and only stops once it is half a metre deep.
      // Asking the world where the floor is and refusing to go below it costs
      // one ray cast and makes resting height exact, independent of frame rate.
      const floorY = floorHeightUnder(nextX, nextY, nextZ);
      if (floorY !== null) {
        const restingY = floorY + centerY;
        if (nextY < restingY) {
          // Never below the floor. Also recovers if a chunk's colliders appear
          // while the capsule is inside them.
          nextY = restingY;
          grounded = true;
        } else if (grounded && nextY - restingY <= GROUND_SETTLE_BAND) {
          // The controller stops short of contact by its offset, which would
          // leave the character hovering a couple of centimetres. A jump is far
          // above this band, so it is not affected.
          nextY = restingY;
        }
      }
      if (grounded && verticalSpeed < 0) verticalSpeed = 0;

      body.setNextKinematicTranslation({ x: nextX, y: nextY, z: nextZ });
    },

    /** @returns {{ x: number, y: number, z: number }} capsule centre */
    position: () => body.translation(),

    /** @param {{ x: number, z: number }} point */
    teleport: (point) => {
      verticalSpeed = 0;
      body.setTranslation({ x: point.x, y: centerY + 0.2, z: point.z }, true);
      body.setNextKinematicTranslation({ x: point.x, y: centerY + 0.2, z: point.z });
    },

    isGrounded: () => grounded,
    verticalSpeed: () => verticalSpeed,
  };
};
