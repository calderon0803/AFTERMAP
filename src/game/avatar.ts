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

export type CrewmateColors = {
  body: number;
  visor: number;
  legs?: number;
};

/**
 * Part definitions shared by both builders.
 * @param [detail] fraction of the full tessellation (1 = the player's)
 */
const crewmateParts = (colors: CrewmateColors, detail: number = 1): { name: string, geometry: THREE.BufferGeometry, position: [number, number, number], scale?: [number, number, number], color: number }[] => {
  const legs = colors.legs ?? colors.body;
  /** Segment count scaled by detail, never below what keeps the shape readable. */
  const seg = (full: number, minimum: number): number => Math.max(minimum, Math.round(full * detail));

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
 */
/** Armour shown on the player: what is worn in each place (item ids), and whether the shield is up. */
export type CrewmateGear = { head?: string; torso?: string; shield?: string; shieldUp?: boolean };

/** Colour of each piece of armour on the avatar. */
const GEAR_COLORS: Record<string, number> = {
  helmet: 0x2b2d31,
  jacket: 0x5a3b26,
  vest: 0x3f4a35,
  shield: 0x6f8794,
};

export const createCrewmate = (colors: CrewmateColors): { group: THREE.Group, bodyGeometry: THREE.BufferGeometry, update: (dt: number, speed: number) => void, setGear: (gear: CrewmateGear) => void, dispose: () => void } => {
  const group = new THREE.Group();
  const parts = crewmateParts(colors);
  // Keyed by colour, plus "visor" for its own glossy material.
  const materials = new Map<number | string, THREE.Material>();
  const meshes: Record<string, THREE.Mesh> = {};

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
  materials.set('visor', meshes.visor.material as THREE.Material);

  // Armour, hidden until worn. It rides on the body so it leans with it.
  const gearMaterials = new Map<string, THREE.MeshLambertMaterial>();
  const gearMaterial = (id: string): THREE.MeshLambertMaterial => {
    let material = gearMaterials.get(id);
    if (!material) {
      // Drawn in the transparent pass, after the player's see-through
      // silhouette (player.ts), so the silhouette does not tint the armour.
      material = new THREE.MeshLambertMaterial({ color: GEAR_COLORS[id] ?? 0x555555, transparent: true, opacity: 1 });
      gearMaterials.set(id, material);
    }
    return material;
  };
  const gearGeometries = {
    // A dome over the top of the bean, visor left clear.
    helmet: new THREE.SphereGeometry(BODY_RADIUS * 1.08, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.42),
    // A band round the middle: thin for a jacket, thick for a vest.
    jacket: new THREE.CylinderGeometry(BODY_RADIUS * 1.04, BODY_RADIUS * 1.04, BODY_LENGTH * 0.95, 16, 1, true),
    vest: new THREE.CylinderGeometry(BODY_RADIUS * 1.12, BODY_RADIUS * 1.12, BODY_LENGTH * 1.05, 16),
    shield: new THREE.BoxGeometry(0.62, 0.95, 0.06),
  };
  const helmet = new THREE.Mesh(gearGeometries.helmet, gearMaterial('helmet'));
  helmet.position.set(0, BODY_LENGTH / 2 + 0.02, 0);
  helmet.scale.set(1, 1, 0.86);
  const torso = new THREE.Mesh(gearGeometries.vest, gearMaterial('vest'));
  torso.position.set(0, -0.05, 0);
  torso.scale.set(1, 1, 0.86);
  const shield = new THREE.Mesh(gearGeometries.shield, gearMaterial('shield'));
  for (const piece of [helmet, torso, shield]) {
    piece.visible = false;
    piece.castShadow = true;
    piece.renderOrder = 1000;
  }
  meshes.body.add(helmet, torso);
  // The shield is carried, not worn: on the arm, in front when raised.
  group.add(shield);
  const placeShield = (up: boolean): void => {
    if (up) {
      shield.position.set(-0.28, BODY_CENTRE_Y - 0.05, 0.42);
      shield.rotation.set(0, 0.25, 0);
    } else {
      // Slung on the back with a two-handed gun.
      shield.position.set(0, BODY_CENTRE_Y + 0.02, -0.5);
      shield.rotation.set(0.1, 0, 0);
    }
  };
  placeShield(true);

  let phase = 0;
  const restLegY = LEG_HEIGHT / 2;
  const restBodyY = BODY_CENTRE_Y;

  return {
    group,
    bodyGeometry: meshes.body.geometry,

    /**
     * @param dt seconds
     * @param speed horizontal speed, m/s
     */
    update: (dt: number, speed: number) => {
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

    setGear: (gear: CrewmateGear) => {
      helmet.visible = Boolean(gear.head);
      torso.visible = Boolean(gear.torso);
      if (gear.torso) {
        torso.geometry = gear.torso === 'jacket' ? gearGeometries.jacket : gearGeometries.vest;
        torso.material = gearMaterial(gear.torso);
      }
      shield.visible = Boolean(gear.shield);
      placeShield(gear.shieldUp !== false);
    },

    dispose: () => {
      for (const part of parts) part.geometry.dispose();
      for (const material of materials.values()) material.dispose();
      for (const geometry of Object.values(gearGeometries)) geometry.dispose();
      for (const material of gearMaterials.values()) material.dispose();
    },
  };
};

/**
 * The same crewmate merged into one vertex-coloured geometry.
 * @param [options] forward lean (radians) and
 *   tessellation fraction, both for the zombies
 */
export const buildCrewmateGeometry = (colors: CrewmateColors, { hunch = 0, detail = 1 }: { hunch?: number, detail?: number } = {}): THREE.BufferGeometry => {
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
