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
 * How far a grounded character follows the floor down in one tick (stepping off
 * a kerb) instead of starting to fall. Above this it is a drop, and it falls.
 *
 * Rapier's own snap-to-ground is deliberately not used: it needs a downward
 * request every tick, and on flat ground any downward request sinks the capsule
 * into the floor until the controller blocks horizontal movement (see update).
 */
const GROUND_FOLLOW = AUTOSTEP_HEIGHT;

/** Hover above the resting height that still counts as standing on the floor. */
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
      // Vertical motion is ours, not the controller's, while grounded.
      //
      // Rapier's controller only slides cleanly over flat ground when it is not
      // asked to move down. Any downward request (gravity, a "stick to the
      // floor" speed, its own snap-to-ground) sinks the capsule a little into
      // the floor; the controller then sees a contact at time of impact zero
      // with a tilted normal and refuses most horizontal movement. On flat
      // ground the character covered a tenth of its speed, in bursts, and could
      // stall for good. So a grounded character hands the controller horizontal
      // movement only, and the floor ray below decides its height.
      if (grounded) {
        verticalSpeed = wantsJump ? PLAYER.JUMP_SPEED : 0;
      } else {
        verticalSpeed += PLAYER.GRAVITY * step;
      }

      controller.computeColliderMovement(collider, {
        x: velocity.x * step,
        y: verticalSpeed * step,
        z: velocity.z * step,
      });

      const movement = controller.computedMovement();
      const wasGrounded = grounded;

      const current = body.translation();
      const nextX = current.x + movement.x;
      let nextY = current.y + movement.y;
      const nextZ = current.z + movement.z;

      // Ground anchor.
      //
      // One ray straight down decides where the floor is. The character never
      // goes below it (this also recovers it if a chunk's colliders appear
      // while the capsule is inside them), and a grounded character follows it
      // down small steps instead of falling. It rests one controller offset
      // above the floor, not on it: that offset is the skin Rapier keeps
      // between the capsule and everything else, and a capsule pressed flush
      // against the floor reads as penetrating it.
      grounded = false;
      const floorY = floorHeightUnder(nextX, nextY, nextZ);
      if (floorY !== null && verticalSpeed <= 0) {
        const restingY = floorY + centerY + CONTROLLER_OFFSET;
        const above = nextY - restingY;
        if (above <= GROUND_SETTLE_BAND || (wasGrounded && above <= GROUND_FOLLOW)) {
          nextY = restingY;
          grounded = true;
          verticalSpeed = 0;
        }
      } else if (floorY !== null) {
        // Rising (a jump): only refuse to go below the floor.
        nextY = Math.max(nextY, floorY + centerY + CONTROLLER_OFFSET);
      }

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
