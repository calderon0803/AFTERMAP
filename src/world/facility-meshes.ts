/**
 * The town hall's works in 3D, and the ghost that follows the pointer while
 * one is being placed.
 *
 * Each facility is a small group of boxes on a platform levelled at the
 * highest ground under it: a building grows storey by storey inside its
 * scaffolding while the works last; open ground (a park, a car park) is bare
 * earth until it opens. Groups are rebuilt only when their progress changes,
 * once a month at most.
 *
 * Plain Lambert materials, one per colour: these are a handful of objects,
 * not the world's merged chunks.
 */

import * as THREE from 'three';

import { cornersOf, isOpen, typeOf } from '../game/facilities.ts';
import type { Facility, FacilityType } from '../game/facilities.ts';

const STOREY = 3.5;
const PLATFORM_DEPTH = 0.6;
const EARTH_COLOR = 0x7a6a55;
const CONCRETE_COLOR = 0x9a968c;
const SCAFFOLD_COLOR = 0xe08a3c;
const PAVING_COLOR = 0x5f6266;
const TREE_COLOR = 0x4f6b3a;
const TRUNK_COLOR = 0x6b5440;
const SHED_COLOR = 0x8d877c;
const GOOD_COLOR = 0x6fcf73;
const BAD_COLOR = 0xe2574c;

/** A deterministic pseudo-random sequence: the same park always has the same trees. */
const randomOf = (seed: number): (() => number) => {
  let value = seed * 2654435761 >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export type GroundSampler = (x: number, z: number) => number | null;

export const createFacilityMeshes = (scene: THREE.Scene, heightAt: GroundSampler) => {
  const root = new THREE.Group();
  root.name = 'facilities';
  scene.add(root);

  const materials = new Map<number, THREE.MeshLambertMaterial>();
  const material = (color: number): THREE.MeshLambertMaterial => {
    let found = materials.get(color);
    if (!found) {
      found = new THREE.MeshLambertMaterial({ color });
      materials.set(color, found);
    }
    return found;
  };
  const scaffoldMaterial = new THREE.LineBasicMaterial({ color: SCAFFOLD_COLOR });

  /** Groups by facility id, and the progress each was built at. */
  const built = new Map<number, { group: THREE.Group; months: number; ground: { min: number; max: number } }>();

  /** Lowest and highest ground under a footprint; null while it is not loaded. */
  const groundOf = (type: FacilityType, x: number, z: number, angle: number): { min: number; max: number } | null => {
    let min = Infinity;
    let max = -Infinity;
    for (const [px, pz] of [[x, z], ...cornersOf(type, x, z, angle)]) {
      const height = heightAt(px, pz);
      if (height === null) return null;
      min = Math.min(min, height);
      max = Math.max(max, height);
    }
    return { min, max };
  };

  /** A box in the facility's local frame (x along its width, z along its depth), standing on `base`. */
  const box = (group: THREE.Group, width: number, height: number, depth: number, x: number, base: number, z: number, color: number): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material(color));
    mesh.position.set(x, base + height / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  const buildGroup = (facility: Facility, ground: { min: number; max: number }): THREE.Group => {
    const type = typeOf(facility);
    const [width, depth] = type.size;
    const open = isOpen(facility);
    const progress = Math.min(1, facility.monthsDone / type.months);
    const group = new THREE.Group();
    group.position.set(facility.x, 0, facility.z);
    // Three turns counter-clockwise seen from above (+Y); the footprint's angle turns +X towards +Z.
    group.rotation.y = -facility.angle;
    group.userData.facilityId = facility.id;

    // The platform: from below the lowest ground to just above the highest.
    const top = ground.max + 0.15;
    const platformBottom = ground.min - PLATFORM_DEPTH;
    const platformColor = !open ? EARTH_COLOR : type.shape === 'building' ? PAVING_COLOR : type.color;
    box(group, width, top - platformBottom, depth, 0, platformBottom, 0, platformColor);

    const random = randomOf(facility.id);
    if (type.shape === 'building') {
      const fullHeight = type.levels * STOREY;
      const inset = 2;
      const bodyWidth = width - inset * 2;
      const bodyDepth = depth - inset * 2;
      if (open) {
        box(group, bodyWidth, fullHeight, bodyDepth, 0, top, 0, type.color);
        // A darker roof slab reads as a roof from the isometric camera.
        box(group, bodyWidth + 0.6, 0.5, bodyDepth + 0.6, 0, top + fullHeight, 0, new THREE.Color(type.color).multiplyScalar(0.72).getHex());
      } else {
        const height = Math.max(0.4, fullHeight * progress);
        box(group, bodyWidth, height, bodyDepth, 0, top, 0, CONCRETE_COLOR);
        const scaffold = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(bodyWidth + 1, fullHeight + 1, bodyDepth + 1)), scaffoldMaterial);
        scaffold.position.set(0, top + (fullHeight + 1) / 2, 0);
        group.add(scaffold);
      }
    } else if (!open) {
      // Earthworks: a few mounds and the site's outline.
      for (let i = 0; i < 4; i += 1) {
        box(group, 3 + random() * 4, 1 + random() * 1.5, 3 + random() * 4, (random() - 0.5) * (width - 8), top, (random() - 0.5) * (depth - 8), EARTH_COLOR);
      }
      const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(width, 2, depth)), scaffoldMaterial);
      outline.position.set(0, top + 1, 0);
      group.add(outline);
    } else if (type.id === 'park') {
      const trees = Math.round((width * depth) / 180);
      for (let i = 0; i < trees; i += 1) {
        const x = (random() - 0.5) * (width - 6);
        const z = (random() - 0.5) * (depth - 6);
        const size = 2.5 + random() * 2;
        box(group, 0.5, size * 0.8, 0.5, x, top, z, TRUNK_COLOR);
        const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(size, 0), material(TREE_COLOR));
        crown.position.set(x, top + size * 1.4, z);
        crown.castShadow = true;
        group.add(crown);
      }
      // Paths across it.
      box(group, width, 0.05, 2.5, 0, top, 0, 0xb8a886);
      box(group, 2.5, 0.05, depth, 0, top, 0, 0xb8a886);
    } else if (type.id === 'parking') {
      for (let row = -1; row <= 1; row += 2) {
        for (let x = -width / 2 + 3; x < width / 2 - 2; x += 2.6) box(group, 0.15, 0.04, 5, x, top, row * (depth / 4), 0xd8d4c8);
      }
      for (let i = 0; i < Math.round(width / 5); i += 1) {
        if (random() < 0.4) continue;
        box(group, 1.8, 1.4, 4.2, -width / 2 + 4 + i * 5.2, top, (random() < 0.5 ? -1 : 1) * (depth / 4), [0x8c3b35, 0x3d5a80, 0xd8d4c8, 0x2e2e2e][Math.floor(random() * 4)]);
      }
    } else if (type.id === 'playground') {
      // A slide, swings and a sandpit on rubber flooring.
      box(group, 2, 2.2, 5, -width / 4, top, 0, 0xc0503a);
      box(group, 6, 0.25, 0.25, width / 6, top + 2.6, -depth / 4, 0x4a5a6a);
      for (const side of [-1, 1]) box(group, 0.25, 2.6, 0.25, width / 6 + side * 3, top, -depth / 4, 0x4a5a6a);
      box(group, 5, 0.3, 4, width / 5, top, depth / 4, 0xd9c48a);
    } else if (type.id === 'court') {
      // White lines and two baskets.
      box(group, width - 4, 0.04, 0.2, 0, top, -depth / 2 + 2, 0xe8e4da);
      box(group, width - 4, 0.04, 0.2, 0, top, depth / 2 - 2, 0xe8e4da);
      box(group, 0.2, 0.04, depth - 4, 0, top, 0, 0xe8e4da);
      for (const side of [-1, 1]) box(group, 0.3, 3, 1.2, side * (width / 2 - 2.5), top, 0, 0x4a5a6a);
    } else if (type.id === 'skatepark') {
      // Ramps and a bowl's rim.
      box(group, 8, 1.6, 6, -width / 3, top, 0, 0xb4b1a8);
      box(group, 6, 1, 4, width / 4, top, -depth / 4, 0xb4b1a8);
      box(group, 10, 0.6, 1, width / 6, top, depth / 4, 0x8e8b84);
    } else if (type.id === 'recycling') {
      box(group, width * 0.35, 5, depth * 0.4, -width * 0.25, top, -depth * 0.2, SHED_COLOR);
      for (let i = 0; i < 4; i += 1) box(group, 5, 2, 2.4, width * 0.15 + (i % 2) * 7, top, -depth * 0.2 + Math.floor(i / 2) * 5, [0x3d7a4f, 0x3d5a80, 0xc9a43a, 0x6b6b6b][i]);
    } else if (type.shape === 'estate') {
      // Plots with sheds, a street through the middle.
      box(group, width, 0.06, 10, 0, top, 0, PAVING_COLOR);
      for (const side of [-1, 1]) {
        for (let x = -width / 2 + 18; x < width / 2 - 10; x += 34) {
          if (random() < 0.2) continue;
          box(group, 26 + random() * 4, 7 + random() * 4, 30, x, top, side * (depth / 4 + 6), SHED_COLOR);
        }
      }
    }
    group.updateMatrixWorld(true);
    return group;
  };

  const disposeGroup = (group: THREE.Group): void => {
    root.remove(group);
    group.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) object.geometry.dispose();
    });
  };

  // ---------------------------------------------------------------- ghost
  const ghost = new THREE.Group();
  ghost.visible = false;
  // Drawn over everything: among tall blocks the ghost would otherwise vanish.
  const ghostMaterial = new THREE.MeshBasicMaterial({ color: GOOD_COLOR, transparent: true, opacity: 0.3, depthTest: false, depthWrite: false, fog: false });
  const ghostLines = new THREE.LineBasicMaterial({ color: GOOD_COLOR, depthTest: false, fog: false });
  const ringMaterial = new THREE.MeshBasicMaterial({ color: GOOD_COLOR, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false, side: THREE.DoubleSide, fog: false });
  let ghostBody: THREE.Mesh | null = null;
  let ghostEdges: THREE.LineSegments | null = null;
  let ghostRing: THREE.Mesh | null = null;
  let ghostKey = '';
  scene.add(ghost);

  const setGhostShape = (type: FacilityType, radius: number | null): void => {
    const key = `${type.id}:${radius}`;
    if (key === ghostKey) return;
    ghostKey = key;
    for (const object of [ghostBody, ghostEdges, ghostRing]) {
      if (!object) continue;
      ghost.remove(object);
      object.geometry.dispose();
    }
    const [width, depth] = type.size;
    const height = Math.max(1.5, type.levels * STOREY);
    const geometry = new THREE.BoxGeometry(width, height, depth).translate(0, height / 2, 0);
    ghostBody = new THREE.Mesh(geometry, ghostMaterial);
    ghostEdges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), ghostLines);
    ghostBody.renderOrder = 11;
    ghostEdges.renderOrder = 12;
    ghost.add(ghostBody, ghostEdges);
    ghostRing = null;
    if (radius) {
      ghostRing = new THREE.Mesh(new THREE.RingGeometry(radius - Math.max(2, radius * 0.01), radius, 96).rotateX(-Math.PI / 2), ringMaterial);
      ghostRing.renderOrder = 10;
      ghost.add(ghostRing);
    }
  };

  return {
    /**
     * Matches the scene to the list: adds the new works, rebuilds those that
     * progressed, drops the removed ones. Facilities whose ground is not
     * loaded yet wait for a later call.
     */
    sync: (list: readonly Facility[]): void => {
      const ids = new Set(list.map((facility) => facility.id));
      for (const [id, entry] of built) {
        if (ids.has(id)) continue;
        disposeGroup(entry.group);
        built.delete(id);
      }
      for (const facility of list) {
        const entry = built.get(facility.id);
        if (entry && entry.months === facility.monthsDone) continue;
        const type = typeOf(facility);
        const ground = entry?.ground ?? groundOf(type, facility.x, facility.z, facility.angle);
        if (!ground) continue;
        if (entry) disposeGroup(entry.group);
        const group = buildGroup(facility, ground);
        root.add(group);
        built.set(facility.id, { group, months: facility.monthsDone, ground });
      }
    },

    /** Meshes a raycaster can hit, for picking a facility. */
    pickables: (): THREE.Object3D[] => [...built.values()].map((entry) => entry.group),

    /** The facility behind a raycast hit, or null. */
    facilityAt: (hit: THREE.Intersection): number | null => {
      let object: THREE.Object3D | null = hit.object;
      while (object && object.userData.facilityId === undefined) object = object.parent;
      return object ? (object.userData.facilityId as number) : null;
    },

    /** Top of a facility, for the selection marker. */
    topOf: (id: number): number | null => {
      const entry = built.get(id);
      if (!entry) return null;
      return new THREE.Box3().setFromObject(entry.group).max.y;
    },

    /**
     * Shows the ghost of a facility being placed.
     * @param radius of the coverage it would give, meters; null for none
     * @param base ground height to stand it on
     */
    showGhost: (type: FacilityType, x: number, z: number, angle: number, base: number, valid: boolean, radius: number | null): void => {
      setGhostShape(type, radius);
      const color = valid ? GOOD_COLOR : BAD_COLOR;
      ghostMaterial.color.setHex(color);
      ghostLines.color.setHex(color);
      ringMaterial.color.setHex(color);
      ghost.position.set(x, base, z);
      ghost.rotation.y = -angle;
      ghost.visible = true;
    },
    hideGhost: (): void => {
      ghost.visible = false;
    },

    dispose: (): void => {
      for (const entry of built.values()) disposeGroup(entry.group);
      built.clear();
      scene.remove(root, ghost);
      for (const object of [ghostBody, ghostEdges, ghostRing]) object?.geometry.dispose();
      for (const entry of materials.values()) entry.dispose();
      scaffoldMaterial.dispose();
      ghostMaterial.dispose();
      ghostLines.dispose();
      ringMaterial.dispose();
    },
  };
};

export type FacilityMeshes = ReturnType<typeof createFacilityMeshes>;
