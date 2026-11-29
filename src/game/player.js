/**
 * The player: simulation state, survival state, and the crewmate that shows it.
 *
 * Movement is camera relative (what the isometric view calls "up" is what W
 * does), accelerated instead of instant, and resolved by the Rapier character
 * controller. The avatar is only a representation: it is interpolated between
 * fixed steps and never drives the simulation.
 */

import * as THREE from 'three';

import { AVATAR, PLAYER, SURVIVAL } from '../config/game.config.js';
import { createCharacter } from '../physics/character.js';
import { createCrewmate } from './avatar.js';

const damp = (current, target, lambda, dt) =>
  current + (target - current) * (1 - Math.exp(-lambda * dt));

/**
 * Shortest signed angle difference.
 * @param {number} from
 * @param {number} to
 * @returns {number}
 */
const angleDelta = (from, to) => {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
};

/**
 * @param {{ scene: THREE.Scene, physics: any, spawn: { x: number, z: number } }} options
 */
export const createPlayer = ({ scene, physics, spawn }) => {
  const character = createCharacter(physics, spawn);

  const group = new THREE.Group();
  const crewmate = createCrewmate({
    body: AVATAR.BODY_COLOR,
    visor: AVATAR.VISOR_COLOR,
    legs: AVATAR.LEG_COLOR,
  });

  // The avatar is modelled standing on y = 0; the group sits at the capsule centre.
  crewmate.group.position.y = -character.centerY;
  group.add(crewmate.group);

  // Isometric views hide the character behind whatever stands between them and
  // the camera. A depth-test-free silhouette drawn last keeps it readable, the
  // way most isometric games do.
  const silhouetteMaterial = new THREE.MeshBasicMaterial({
    color: 0xffb066,
    transparent: true,
    opacity: 0.32,
    depthTest: false,
    depthWrite: false,
  });
  const silhouette = new THREE.Mesh(crewmate.bodyGeometry, silhouetteMaterial);
  silhouette.position.y = -character.centerY + 1.05;
  silhouette.scale.set(1, 1, 0.82);
  silhouette.renderOrder = 999;
  group.add(silhouette);

  scene.add(group);

  const velocity = { x: 0, z: 0 };
  const previous = new THREE.Vector3(spawn.x, character.centerY, spawn.z);
  const current = new THREE.Vector3(spawn.x, character.centerY, spawn.z);
  const interpolated = new THREE.Vector3();
  let facing = 0;
  let speed = 0;

  let health = SURVIVAL.MAX_HEALTH;
  let lastHurtAt = -Infinity;
  /** 0 blocks regeneration (starving), 1 is normal, more is resting at the shelter. */
  let regenFactor = 1;
  let deadSince = null;
  let attackReadyAt = 0;
  let clock = 0;

  return {
    group,
    character,

    /**
     * First half of a simulation tick: turn intent into a requested movement.
     * The physics world is stepped by the caller afterwards.
     * @param {{ forward: number, strafe: number, run: boolean, jump: boolean }} command
     * @param {number} yaw camera yaw, radians
     * @param {number} step seconds
     */
    applyCommand: (command, yaw, step) => {
      clock += step;

      if (deadSince !== null) {
        velocity.x = 0;
        velocity.z = 0;
        character.update(velocity, false, step);
        return;
      }

      // Camera-relative basis on the ground plane.
      const forwardX = -Math.sin(yaw);
      const forwardZ = -Math.cos(yaw);
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);

      let dirX = forwardX * command.forward + rightX * command.strafe;
      let dirZ = forwardZ * command.forward + rightZ * command.strafe;
      const length = Math.hypot(dirX, dirZ);
      if (length > 1e-4) {
        dirX /= length;
        dirZ /= length;
      }

      const maxSpeed = command.run ? PLAYER.RUN_SPEED : PLAYER.WALK_SPEED;
      const targetX = dirX * maxSpeed;
      const targetZ = dirZ * maxSpeed;
      const accel = PLAYER.ACCELERATION * step;

      velocity.x += THREE.MathUtils.clamp(targetX - velocity.x, -accel, accel);
      velocity.z += THREE.MathUtils.clamp(targetZ - velocity.z, -accel, accel);

      character.update(velocity, command.jump, step);

      if (length > 1e-4) facing += angleDelta(facing, Math.atan2(dirX, dirZ)) * 0.35;

      if (clock - lastHurtAt > SURVIVAL.REGEN_DELAY && health < SURVIVAL.MAX_HEALTH) {
        health = Math.min(SURVIVAL.MAX_HEALTH, health + SURVIVAL.REGEN_PER_SECOND * regenFactor * step);
      }
    },

    /**
     * Second half of a tick: read back the position the physics world resolved.
     * @param {number} step seconds
     */
    sync: (step) => {
      const position = character.position();
      previous.copy(current);
      current.set(position.x, position.y, position.z);
      speed = Math.hypot(current.x - previous.x, current.z - previous.z) / step;
    },

    /** @returns {number} facing angle, radians */
    facing: () => facing,

    /** @param {{ x: number, z: number }} point */
    /**
     * Puts the player back at a horizontal position (the world's border),
     * keeping height and the interpolation of the previous tick.
     * @param {number} x
     * @param {number} z
     */
    constrainTo: (x, z) => {
      character.setHorizontal(x, z);
      current.x = x;
      current.z = z;
    },

    teleport: (point) => {
      velocity.x = 0;
      velocity.z = 0;
      character.teleport(point);
      const position = character.position();
      current.set(position.x, position.y, position.z);
      previous.copy(current);
    },

    /**
     * @param {number} alpha interpolation factor between the two last ticks
     * @param {number} dt frame seconds
     */
    render: (alpha, dt) => {
      interpolated.lerpVectors(previous, current, alpha);
      group.position.copy(interpolated);
      group.rotation.y = damp(group.rotation.y, facing, PLAYER.TURN_LAMBDA, dt);
      crewmate.update(dt, deadSince === null ? speed : 0);

      if (deadSince !== null) {
        // Face down while out of action.
        group.rotation.z = damp(group.rotation.z, Math.PI / 2.2, 6, dt);
      } else if (group.rotation.z !== 0) {
        group.rotation.z = damp(group.rotation.z, 0, 10, dt);
      }
    },

    // --------------------------------------------------------------- survival

    /**
     * @param {number} amount
     * @returns {boolean} true when this blow was fatal
     */
    takeDamage: (amount) => {
      if (deadSince !== null) return false;
      health = Math.max(0, health - amount);
      lastHurtAt = clock;
      if (health === 0) {
        deadSince = clock;
        return true;
      }
      return false;
    },

    /** @param {number} amount */
    heal: (amount) => {
      health = Math.min(SURVIVAL.MAX_HEALTH, health + amount);
    },

    /** @returns {number} */
    health: () => health,

    /** @param {number} factor 0 blocks regeneration, 1 is normal */
    setRegenFactor: (factor) => {
      regenFactor = factor;
    },

    /** Restores a saved health value without counting as being hurt. */
    setHealth: (value) => {
      health = Math.max(1, Math.min(SURVIVAL.MAX_HEALTH, value));
    },
    /** @returns {boolean} */
    isDead: () => deadSince !== null,
    /** @returns {number} seconds left before respawn, or 0 */
    respawnIn: () =>
      deadSince === null ? 0 : Math.max(0, SURVIVAL.RESPAWN_DELAY - (clock - deadSince)),

    revive: () => {
      deadSince = null;
      health = SURVIVAL.MAX_HEALTH;
      lastHurtAt = clock;
    },

    // ----------------------------------------------------------------- combat

    /** @returns {boolean} */
    canAttack: () => deadSince === null && clock >= attackReadyAt,
    /** @param {number} cooldown */
    registerAttack: (cooldown) => {
      attackReadyAt = clock + cooldown;
    },

    /** @returns {THREE.Vector3} interpolated position, for the camera */
    position: () => interpolated,
    /** @returns {THREE.Vector3} authoritative position, for streaming */
    simulationPosition: () => current,
    speed: () => speed,
    isGrounded: () => character.isGrounded(),

    dispose: () => {
      scene.remove(group);
      crewmate.dispose();
      silhouetteMaterial.dispose();
    },
  };
};
