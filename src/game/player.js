/**
 * The player: simulation state plus its placeholder avatar.
 *
 * Movement is camera relative (what the isometric view calls "up" is what W
 * does), accelerated instead of instant, and resolved by the Rapier character
 * controller. The mesh is only a representation: it is interpolated between
 * fixed steps and never drives the simulation.
 */

import * as THREE from 'three';

import { PLAYER } from '../config/game.config.js';
import { createCharacter } from '../physics/character.js';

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
  const bodyMaterial = new THREE.MeshLambertMaterial({ color: 0xd2762f });
  const packMaterial = new THREE.MeshLambertMaterial({ color: 0x3f4a3a });

  const capsule = new THREE.Mesh(
    new THREE.CapsuleGeometry(PLAYER.RADIUS, PLAYER.HEIGHT - 2 * PLAYER.RADIUS, 6, 12),
    bodyMaterial,
  );
  capsule.castShadow = true;
  group.add(capsule);

  // Small pack on the back, so facing is readable from an isometric view.
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.5, 0.22), packMaterial);
  pack.position.set(0, 0.1, -0.32);
  pack.castShadow = true;
  group.add(pack);

  // Isometric views hide the character behind whatever stands between them and
  // the camera. A depth-test-free silhouette drawn last keeps it readable, the
  // way most isometric games do.
  const silhouetteMaterial = new THREE.MeshBasicMaterial({
    color: 0xffb066,
    transparent: true,
    opacity: 0.4,
    depthTest: false,
    depthWrite: false,
  });
  const silhouette = new THREE.Mesh(capsule.geometry, silhouetteMaterial);
  silhouette.renderOrder = 999;
  group.add(silhouette);

  scene.add(group);

  const velocity = { x: 0, z: 0 };
  const previous = new THREE.Vector3(spawn.x, character.centerY, spawn.z);
  const current = new THREE.Vector3(spawn.x, character.centerY, spawn.z);
  const interpolated = new THREE.Vector3();
  let facing = 0;
  let speed = 0;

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
    },

    /** @returns {THREE.Vector3} interpolated position, for the camera */
    position: () => interpolated,
    /** @returns {THREE.Vector3} authoritative position, for streaming */
    simulationPosition: () => current,
    speed: () => speed,
    isGrounded: () => character.isGrounded(),

    dispose: () => {
      scene.remove(group);
      capsule.geometry.dispose();
      pack.geometry.dispose();
      bodyMaterial.dispose();
      packMaterial.dispose();
      silhouetteMaterial.dispose();
    },
  };
};
