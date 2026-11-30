/**
 * The player: simulation state, survival state, and the crewmate that shows it.
 *
 * Movement is camera relative (what the isometric view calls "up" is what W
 * does), accelerated instead of instant, and resolved by the Rapier character
 * controller. The avatar is only a representation: it is interpolated between
 * fixed steps and never drives the simulation.
 */

import type { PhysicsWorld } from '../physics/physics-world.ts';
import * as THREE from 'three';

import { AVATAR, PLAYER, SURVIVAL } from '../config/game.config.ts';
import { createCharacter } from '../physics/character.ts';
import { createCrewmate } from './avatar.ts';

const damp = (current: number, target: number, lambda: number, dt: number): number =>
  current + (target - current) * (1 - Math.exp(-lambda * dt));

/**
 * Shortest signed angle difference.
 */
const angleDelta = (from: number, to: number): number => {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
};

export const createPlayer = ({ scene, physics, spawn }: { scene: THREE.Scene; physics: PhysicsWorld; spawn: { x: number; z: number } }) => {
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
  /** Regeneration rate: 0, the default, means none; only resting at the shelter raises it. */
  let regenFactor = 0;
  let deadSince: number | null = null;
  let attackReadyAt = 0;
  let clock = 0;

  return {
    /** Shows the armour worn (see CrewmateGear). */
    setGear: crewmate.setGear,

    group,
    character,

    /**
     * First half of a simulation tick: turn intent into a requested movement.
     * The physics world is stepped by the caller afterwards.
     * @param yaw camera yaw, radians
     * @param step seconds
     */
    applyCommand: (command: { forward: number, strafe: number, run: boolean, jump: boolean }, yaw: number, step: number) => {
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

      if (regenFactor > 0 && clock - lastHurtAt > SURVIVAL.REGEN_DELAY && health < SURVIVAL.MAX_HEALTH) {
        health = Math.min(SURVIVAL.MAX_HEALTH, health + SURVIVAL.REGEN_PER_SECOND * regenFactor * step);
      }
    },

    /**
     * Second half of a tick: read back the position the physics world resolved.
     * @param step seconds
     */
    sync: (step: number) => {
      const position = character.position();
      previous.copy(current);
      current.set(position.x, position.y, position.z);
      speed = Math.hypot(current.x - previous.x, current.z - previous.z) / step;
    },

    /** @returns facing angle, radians */
    facing: (): number => facing,

    /** @param {{ x: number, z: number }} point */
    /**
     * Puts the player back at a horizontal position (the world's border),
     * keeping height and the interpolation of the previous tick.
     */
    constrainTo: (x: number, z: number) => {
      character.setHorizontal(x, z);
      current.x = x;
      current.z = z;
    },

    /** @param point world coordinates; y is the ground height there */
    teleport: (point: { x: number; z: number; y?: number }) => {
      velocity.x = 0;
      velocity.z = 0;
      character.teleport(point);
      const position = character.position();
      current.set(position.x, position.y, position.z);
      previous.copy(current);
    },

    /**
     * @param alpha interpolation factor between the two last ticks
     * @param dt frame seconds
     */
    render: (alpha: number, dt: number) => {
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
     * @returns true when this blow was fatal
     */
    takeDamage: (amount: number): boolean => {
      if (deadSince !== null) return false;
      health = Math.max(0, health - amount);
      lastHurtAt = clock;
      if (health === 0) {
        deadSince = clock;
        return true;
      }
      return false;
    },

    heal: (amount: number) => {
      health = Math.min(SURVIVAL.MAX_HEALTH, health + amount);
    },

    /** @returns */
    health: (): number => health,

    /** @param factor 0 means no regeneration; the shelter's level sets it while resting there */
    setRegenFactor: (factor: number) => {
      regenFactor = factor;
    },

    /** Restores a saved health value without counting as being hurt. */
    setHealth: (value: number) => {
      health = Math.max(1, Math.min(SURVIVAL.MAX_HEALTH, value));
    },
    /** @returns */
    isDead: (): boolean => deadSince !== null,
    /** @returns seconds left before respawn, or 0 */
    respawnIn: (): number =>
      deadSince === null ? 0 : Math.max(0, SURVIVAL.RESPAWN_DELAY - (clock - deadSince)),

    revive: () => {
      deadSince = null;
      health = SURVIVAL.MAX_HEALTH;
      lastHurtAt = clock;
    },

    // ----------------------------------------------------------------- combat

    /** @returns */
    canAttack: (): boolean => deadSince === null && clock >= attackReadyAt,
    registerAttack: (cooldown: number) => {
      attackReadyAt = clock + cooldown;
    },

    /** @returns interpolated position, for the camera */
    position: (): THREE.Vector3 => interpolated,
    /** @returns authoritative position, for streaming */
    simulationPosition: (): THREE.Vector3 => current,
    speed: () => speed,
    isGrounded: () => character.isGrounded(),

    dispose: () => {
      scene.remove(group);
      crewmate.dispose();
      silhouetteMaterial.dispose();
    },
  };
};
