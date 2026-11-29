/**
 * The shelter as it looks in the world: a wooden palisade around the door,
 * a flag that can be seen from afar and, at level 3, the generator.
 *
 * The palisade follows the barricade: taller and denser with each level,
 * rails missing as it takes damage, only stumps left when it breaks, and the
 * flag turns red. Posts that would stand inside the building are left out.
 * The player steps over it; zombies cannot (zombies.ts, Barrier).
 *
 * Everything is two instanced meshes plus a few small parts, rebuilt only when
 * the shelter changes (or when the ground under it finishes streaming in).
 */

import * as THREE from 'three';

import { SHELTER } from '../config/game.config.ts';
import type { ChunkManager } from '../world/chunk-manager.ts';
import type { ShelterSnapshot, ShelterStats } from './shelter.ts';

const POST_SIZE = 0.16;
const RAIL_THICKNESS = 0.08;
/** Per level: post spacing (m), post height (m), rails. */
const STYLE = [
  { spacing: 1.15, height: 1.15, rails: 1 },
  { spacing: 0.8, height: 1.5, rails: 2 },
  { spacing: 0.7, height: 1.7, rails: 3 },
];
const STUMP_HEIGHT = 0.35;

/** Deterministic 0..1 per index: which rails go first is always the same. */
const hash = (i: number): number => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

export const createShelterVisual = ({ scene, chunkManager }: { scene: THREE.Scene; chunkManager: ChunkManager }) => {
  const group = new THREE.Group();
  group.name = 'shelter';
  scene.add(group);

  const wood = new THREE.MeshLambertMaterial({ color: 0x6e5134 });
  const darkWood = new THREE.MeshLambertMaterial({ color: 0x4a3622 });
  const metal = new THREE.MeshLambertMaterial({ color: 0x5a5f55 });
  const flagGood = new THREE.MeshLambertMaterial({ color: 0x7fa05a, side: THREE.DoubleSide });
  const flagBad = new THREE.MeshLambertMaterial({ color: 0xc6483a, side: THREE.DoubleSide });
  const lampOn = new THREE.MeshBasicMaterial({ color: 0xffd27a });
  const lampOff = new THREE.MeshLambertMaterial({ color: 0x3a3a34 });
  const box = new THREE.BoxGeometry(1, 1, 1);
  const flagGeometry = new THREE.PlaneGeometry(0.9, 0.55);
  const lampGeometry = new THREE.SphereGeometry(0.14, 10, 8);

  let builtKey = '';
  /** Some ground under the palisade had not streamed in: build again later. */
  let pending = false;
  let sinceCheck = 0;

  const clear = (): void => {
    for (const child of [...group.children]) {
      group.remove(child);
      if (child instanceof THREE.InstancedMesh) child.dispose();
    }
  };

  const groundAt = (x: number, z: number, fallback: number): number => {
    const height = chunkManager.heightAt(x, z);
    if (height === null) pending = true;
    return height ?? fallback;
  };

  const build = (home: Required<ShelterSnapshot>, stats: ShelterStats): void => {
    clear();
    pending = false;
    const style = STYLE[Math.min(STYLE.length, stats.level) - 1];
    const ratio = stats.barricadeMax > 0 ? stats.barricade / stats.barricadeMax : 0;
    const broken = !stats.intact;
    const { x: cx, z: cz } = home.door;
    const doorY = groundAt(cx, cz, 0);
    const radius = SHELTER.BARRIER_RADIUS;

    // Posts around the circle, minus whatever falls inside the building.
    const count = Math.round((Math.PI * 2 * radius) / style.spacing);
    const posts: { x: number; z: number; y: number; angle: number; index: number }[] = [];
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2;
      const x = cx + Math.sin(angle) * radius;
      const z = cz + Math.cos(angle) * radius;
      if (chunkManager.isInsideBuilding(x, z, 0.15)) continue;
      posts.push({ x, z, y: groundAt(x, z, doorY), angle, index: i });
    }

    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    const postMesh = new THREE.InstancedMesh(box, wood, Math.max(1, posts.length));
    postMesh.count = posts.length;
    posts.forEach((post, k) => {
      // Damage knocks posts down to stumps, the weakest first.
      const standing = !broken && hash(post.index) <= ratio + 0.35;
      const height = standing ? style.height * (0.92 + hash(post.index + 7) * 0.16) : STUMP_HEIGHT;
      position.set(post.x, post.y + height / 2, post.z);
      rotation.setFromAxisAngle(up, post.angle);
      scale.set(POST_SIZE, height, POST_SIZE);
      postMesh.setMatrixAt(k, matrix.compose(position, rotation, scale));
    });
    postMesh.castShadow = true;
    group.add(postMesh);

    // Rails between neighbouring posts, round the whole ring, never across a
    // missing post (one that would stand inside the building).
    const rails: THREE.Matrix4[] = [];
    if (!broken) {
      for (let k = 0; k < posts.length; k += 1) {
        const a = posts[k];
        const b = posts[(k + 1) % posts.length];
        if ((a.index + 1) % count !== b.index) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const length = Math.hypot(dx, dz);
        for (let r = 0; r < style.rails; r += 1) {
          if (hash(a.index * 5 + r) > ratio) continue;
          const t = (r + 1) / (style.rails + 1);
          position.set((a.x + b.x) / 2, (a.y + b.y) / 2 + style.height * t, (a.z + b.z) / 2);
          rotation.setFromAxisAngle(up, Math.atan2(dx, dz));
          scale.set(RAIL_THICKNESS, RAIL_THICKNESS * 1.6, length + POST_SIZE);
          rails.push(matrix.clone().compose(position, rotation, scale));
        }
      }
    }
    if (rails.length > 0) {
      const railMesh = new THREE.InstancedMesh(box, darkWood, rails.length);
      rails.forEach((m, k) => railMesh.setMatrixAt(k, m));
      railMesh.castShadow = true;
      group.add(railMesh);
    }

    // Flag pole beside the door, towards the building: seen from afar.
    const towards = Math.atan2(home.centre.x - cx, home.centre.z - cz);
    const px = cx + Math.sin(towards) * 1.2;
    const pz = cz + Math.cos(towards) * 1.2;
    const py = groundAt(px, pz, doorY);
    const pole = new THREE.Mesh(box, darkWood);
    pole.scale.set(0.08, 4.2, 0.08);
    pole.position.set(px, py + 2.1, pz);
    pole.castShadow = true;
    const flag = new THREE.Mesh(flagGeometry, broken ? flagBad : flagGood);
    flag.position.set(px + 0.45, py + 3.85, pz);
    flag.castShadow = true;
    group.add(pole, flag);

    // Level 3: the generator, its lamp lit while it has fuel.
    if (stats.generator) {
      const side = towards + Math.PI / 2;
      const gx = cx + Math.sin(side) * 2;
      const gz = cz + Math.cos(side) * 2;
      const gy = groundAt(gx, gz, doorY);
      const body = new THREE.Mesh(box, metal);
      body.scale.set(0.9, 0.65, 0.6);
      body.position.set(gx, gy + 0.33, gz);
      body.rotation.y = side;
      body.castShadow = true;
      const lampPole = new THREE.Mesh(box, metal);
      lampPole.scale.set(0.05, 1.6, 0.05);
      lampPole.position.set(gx, gy + 1.45, gz);
      const lamp = new THREE.Mesh(lampGeometry, stats.powered ? lampOn : lampOff);
      lamp.position.set(gx, gy + 2.3, gz);
      group.add(body, lampPole, lamp);
    }
  };

  return {
    /**
     * Keeps the 3D shelter in step with the shelter's state. Cheap when
     * nothing changed.
     * @param step seconds
     */
    update: (step: number, home: Required<ShelterSnapshot> | null, stats: ShelterStats | null): void => {
      if (!home || !stats) {
        if (builtKey) {
          clear();
          builtKey = '';
        }
        return;
      }
      const ratioStep = Math.ceil((stats.barricade / Math.max(1, stats.barricadeMax)) * 10);
      const key = `${home.id}|${home.door.x}|${home.door.z}|${stats.level}|${ratioStep}|${stats.intact}|${stats.powered}`;
      sinceCheck += step;
      if (key === builtKey && !(pending && sinceCheck > 1)) return;
      sinceCheck = 0;
      builtKey = key;
      build(home, stats);
    },

    dispose: (): void => {
      clear();
      scene.remove(group);
      for (const material of [wood, darkWood, metal, flagGood, flagBad, lampOn, lampOff]) material.dispose();
      box.dispose();
      flagGeometry.dispose();
      lampGeometry.dispose();
    },
  };
};
