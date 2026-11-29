/**
 * Crewmate avatar: the little bean with a visor.
 *
 * One part list, two consumers:
 *   - createCrewmate()        an articulated Group for the player, with legs
 *                             that swing and a body that bobs while walking
 *   - buildCrewmateGeometry() the same silhouette merged into a single
 *                             vertex-coloured geometry, so hundreds of zombies
 *                             cost one draw call through an InstancedMesh
 *
 * The group's origin is at the feet, not at the centre: the caller offsets it
 * to wherever the physics capsule sits.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const BODY_RADIUS = 0.4;
const BODY_LENGTH = 0.54;
const LEG_HEIGHT = 0.38;
const BODY_CENTRE_Y = LEG_HEIGHT + BODY_LENGTH / 2 + BODY_RADIUS;
const LEG_SPREAD = 0.17;

/**
 * @typedef {object} CrewmateColors
 * @property {number} body
 * @property {number} visor
 * @property {number} [legs]
 */

/**
 * Part definitions shared by both builders.
 * @param {CrewmateColors} colors
 * @param {number} [detail] fraction of the full tessellation (1 = the player's)
 * @returns {{ name: string, geometry: THREE.BufferGeometry, position: [number, number, number], scale?: [number, number, number], color: number }[]}
 */
const crewmateParts = (colors, detail = 1) => {
  const legs = colors.legs ?? colors.body;
  /** Segment count scaled by detail, never below what keeps the shape readable. */
  const seg = (full, minimum) => Math.max(minimum, Math.round(full * detail));

  return [
    {
      name: 'body',
      geometry: new THREE.CapsuleGeometry(BODY_RADIUS, BODY_LENGTH, seg(6, 3), seg(16, 8)),
      position: [0, BODY_CENTRE_Y, 0],
      // Flattened front to back: a bean, not a sausage.
      scale: [1, 1, 0.82],
      color: colors.body,
    },
    {
      name: 'pack',
      geometry: new THREE.CapsuleGeometry(0.19, 0.34, seg(4, 2), seg(10, 6)),
      position: [0, BODY_CENTRE_Y - 0.04, -0.33],
      scale: [1.2, 1, 0.62],
      color: colors.body,
    },
    {
      name: 'visor',
      geometry: new THREE.SphereGeometry(0.25, seg(16, 8), seg(12, 6)),
      position: [0, BODY_CENTRE_Y + 0.21, 0.26],
      scale: [1.22, 0.78, 0.5],
      color: colors.visor,
    },
    {
      name: 'legLeft',
      geometry: new THREE.CapsuleGeometry(0.13, 0.12, seg(4, 2), seg(10, 6)),
      position: [-LEG_SPREAD, LEG_HEIGHT / 2, 0],
      color: legs,
    },
    {
      name: 'legRight',
      geometry: new THREE.CapsuleGeometry(0.13, 0.12, seg(4, 2), seg(10, 6)),
      position: [LEG_SPREAD, LEG_HEIGHT / 2, 0],
      color: legs,
    },
  ];
};

/**
 * Articulated crewmate, for the player.
 * @param {CrewmateColors} colors
 * @returns {{ group: THREE.Group, bodyGeometry: THREE.BufferGeometry, update: (dt: number, speed: number) => void, dispose: () => void }}
 */
export const createCrewmate = (colors) => {
  const group = new THREE.Group();
  const parts = crewmateParts(colors);
  const materials = new Map();
  const meshes = {};

  for (const part of parts) {
    let material = materials.get(part.color);
    if (!material) {
      material = new THREE.MeshLambertMaterial({ color: part.color });
      materials.set(part.color, material);
    }

    const mesh = new THREE.Mesh(part.geometry, material);
    mesh.position.set(...part.position);
    if (part.scale) mesh.scale.set(...part.scale);
    mesh.castShadow = true;
    group.add(mesh);
    meshes[part.name] = mesh;
  }

  // The visor catches the light instead of reading as a flat blue blob.
  meshes.visor.material = new THREE.MeshPhongMaterial({
    color: colors.visor,
    shininess: 110,
    specular: 0xffffff,
    // A touch of self-illumination so the glass still reads in a shaded street.
    emissive: colors.visor,
    emissiveIntensity: 0.22,
  });
  materials.set('visor', meshes.visor.material);

  let phase = 0;
  const restLegY = LEG_HEIGHT / 2;
  const restBodyY = BODY_CENTRE_Y;

  return {
    group,
    bodyGeometry: meshes.body.geometry,

    /**
     * @param {number} dt seconds
     * @param {number} speed horizontal speed, m/s
     */
    update: (dt, speed) => {
      const stride = Math.min(speed / 4.2, 1.6);
      phase += dt * (2.2 + stride * 6.5);

      const swing = Math.sin(phase) * 0.12 * stride;
      meshes.legLeft.position.z = swing;
      meshes.legRight.position.z = -swing;
      meshes.legLeft.position.y = restLegY + Math.max(0, Math.cos(phase)) * 0.05 * stride;
      meshes.legRight.position.y = restLegY + Math.max(0, -Math.cos(phase)) * 0.05 * stride;

      // Bob and lean: the bean tips forward as it picks up speed.
      meshes.body.position.y = restBodyY + Math.sin(phase * 2) * 0.025 * stride;
      meshes.body.rotation.x = -0.12 * stride;
      meshes.pack.rotation.x = meshes.body.rotation.x;
      meshes.visor.rotation.x = meshes.body.rotation.x;
    },

    dispose: () => {
      for (const part of parts) part.geometry.dispose();
      for (const material of materials.values()) material.dispose();
    },
  };
};

/**
 * The same crewmate merged into one vertex-coloured geometry.
 * @param {CrewmateColors} colors
 * @param {{ hunch?: number, detail?: number }} [options] forward lean (radians) and
 *   tessellation fraction, both for the zombies
 * @returns {THREE.BufferGeometry}
 */
export const buildCrewmateGeometry = (colors, { hunch = 0, detail = 1 } = {}) => {
  const pieces = [];

  for (const part of crewmateParts(colors, detail)) {
    const geometry = part.geometry;
    if (part.scale) geometry.scale(...part.scale);
    geometry.translate(...part.position);
    if (hunch !== 0 && part.name !== 'legLeft' && part.name !== 'legRight') {
      geometry.rotateX(hunch);
    }
    geometry.deleteAttribute('uv');

    const count = geometry.getAttribute('position').count;
    const colour = new THREE.Color(part.color);
    const colourArray = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      colourArray[i * 3] = colour.r;
      colourArray[i * 3 + 1] = colour.g;
      colourArray[i * 3 + 2] = colour.b;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colourArray, 3));
    pieces.push(geometry);
  }

  const merged = mergeGeometries(pieces, false);
  for (const piece of pieces) piece.dispose();
  return merged;
};

export { BODY_CENTRE_Y };
