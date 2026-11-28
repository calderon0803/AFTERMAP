/**
 * Chunk data -> GPU-ready typed arrays. Runs inside a Web Worker.
 *
 * Everything a chunk needs is produced here and transferred to the main thread,
 * which only has to wrap the buffers in BufferGeometry. That keeps the frame
 * budget free while the world streams in.
 *
 * Layers, each one merged into a single draw call per chunk:
 *   - buildings: extruded footprints, vertex coloured, with a face -> building map
 *                so a click can identify the real feature behind a wall
 *   - roads:     flat ribbons
 *   - areas:     chunk ground plus water / parks / paved surfaces
 *   - collision: a wall-only trimesh for Rapier (roofs are unreachable in v1)
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import {
  AREA_COLORS,
  BUILDING_COLORS,
  ROAD_COLORS,
  ROOF_TINT,
  shadeVariationOf,
} from './palette.js';

// Layer heights. Physics puts the character's feet at y = 0, so these stay
// within a few centimetres of it: any more and the character looks sunk into
// the asphalt. The ortho depth buffer separates them comfortably at 1 cm.
const GROUND_Y = 0;
const WATER_Y = 0.01;
const AREA_Y = 0.02;
const ROAD_Y = 0.03;

/**
 * Accumulator for flat, non-indexed geometry.
 * @returns {{ position: number[], normal: number[], color: number[] }}
 */
const createSink = () => ({ position: [], normal: [], color: [] });

/**
 * Triangulates a flat ring and appends it as an upward-facing surface.
 * @param {ReturnType<typeof createSink>} sink
 * @param {number[]} ring flat [x, z, ...]
 * @param {number} y
 * @param {number[]} color
 */
const pushHorizontalPolygon = (sink, ring, y, color) => {
  const contour = [];
  for (let i = 0; i < ring.length; i += 2) {
    contour.push(new THREE.Vector2(ring[i], ring[i + 1]));
  }

  let faces;
  try {
    faces = THREE.ShapeUtils.triangulateShape(contour, []);
  } catch {
    return;
  }

  for (const face of faces) {
    const a = contour[face[0]];
    const b = contour[face[1]];
    const c = contour[face[2]];

    // Triangulation does not promise a winding, and a down-facing triangle is
    // invisible under back-face culling. Decide per triangle: with Y up, the
    // surface faces upwards when its XZ shoelace is negative.
    const twiceArea = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    const ordered = twiceArea > 0 ? [a, c, b] : [a, b, c];

    for (const point of ordered) {
      sink.position.push(point.x, y, point.y);
      sink.normal.push(0, 1, 0);
      sink.color.push(color[0], color[1], color[2]);
    }
  }
};

/**
 * Turns a footprint into a Three.js shape.
 * Shape space is XY; we build it as (x, -z) so that a later rotateX(-90°)
 * lands the extrusion on the world XZ plane with the height along +Y.
 * @param {number[]} ring flat [x, z, ...]
 * @returns {THREE.Shape}
 */
const ringToShape = (ring) => {
  const shape = new THREE.Shape();
  shape.moveTo(ring[0], -ring[1]);
  for (let i = 2; i < ring.length; i += 2) shape.lineTo(ring[i], -ring[i + 1]);
  shape.closePath();
  return shape;
};

/**
 * @param {number[]} ring
 * @returns {THREE.Path}
 */
const ringToPath = (ring) => {
  const path = new THREE.Path();
  path.moveTo(ring[0], -ring[1]);
  for (let i = 2; i < ring.length; i += 2) path.lineTo(ring[i], -ring[i + 1]);
  path.closePath();
  return path;
};

/**
 * Builds every building of a chunk as one merged geometry.
 * @param {any[]} buildings
 * @returns {{ geometry: THREE.BufferGeometry | null, faceToBuilding: Uint32Array, meta: any[] }}
 */
const buildBuildings = (buildings) => {
  const geometries = [];
  const triangleCounts = [];
  const meta = [];
  const boxes = [];

  for (const building of buildings) {
    const baseY = building.minH ?? 0;
    const height = Math.max(building.h - baseY, 2);

    let geometry;
    try {
      const shape = ringToShape(building.ring);
      for (const hole of building.holes ?? []) shape.holes.push(ringToPath(hole));
      geometry = new THREE.ExtrudeGeometry(shape, {
        depth: height,
        bevelEnabled: false,
        steps: 1,
        curveSegments: 1,
      });
    } catch {
      // Self-intersecting footprints exist in real cartography; skip them.
      continue;
    }

    geometry.rotateX(-Math.PI / 2);
    if (baseY !== 0) geometry.translate(0, baseY, 0);
    geometry.deleteAttribute('uv');

    const position = geometry.getAttribute('position');
    const colors = new Float32Array(position.count * 3);
    const base = BUILDING_COLORS[building.kind] ?? BUILDING_COLORS.other;
    const variation = shadeVariationOf(building.id);
    const topY = baseY + height;

    for (let i = 0; i < position.count; i += 1) {
      const y = position.getY(i);
      const isRoof = y >= topY - 0.01;
      // Subtle vertical gradient: upper floors catch more light.
      const shade = variation * (isRoof ? ROOF_TINT : 0.9 + 0.18 * (y / topY));
      colors[i * 3] = base[0] * shade;
      colors[i * 3 + 1] = base[1] * shade;
      colors[i * 3 + 2] = base[2] * shade;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    geometries.push(geometry);
    triangleCounts.push(position.count / 3);

    const footprint = footprintOf(building.ring);
    boxes.push(footprint.minX, footprint.minZ, footprint.maxX, footprint.maxZ);
    meta.push({
      id: building.id,
      kind: building.kind,
      name: building.name ?? null,
      height: building.h,
      levels: building.levels ?? null,
      // Gameplay needs the footprint: looting time scales with floor space.
      area: footprint.area,
      centre: footprint.centre,
    });
  }

  if (geometries.length === 0) {
    return { geometry: null, faceToBuilding: new Uint32Array(0), meta, boxes: new Float32Array(0) };
  }

  const merged = mergeGeometries(geometries, false);
  for (const geometry of geometries) geometry.dispose();

  const totalTriangles = triangleCounts.reduce((sum, count) => sum + count, 0);
  const faceToBuilding = new Uint32Array(totalTriangles);
  let cursor = 0;
  for (let i = 0; i < triangleCounts.length; i += 1) {
    faceToBuilding.fill(i, cursor, cursor + triangleCounts[i]);
    cursor += triangleCounts[i];
  }

  return { geometry: merged, faceToBuilding, meta, boxes: new Float32Array(boxes) };
};

/**
 * Footprint measurements of a building ring: bounding box, true polygon area
 * and centroid-ish centre. Used by looting and by the minimap.
 * @param {number[]} ring flat [x, z, ...]
 * @returns {{ minX: number, minZ: number, maxX: number, maxZ: number, area: number, centre: [number, number] }}
 */
const footprintOf = (ring) => {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  let twiceArea = 0;

  const count = ring.length / 2;
  for (let i = 0; i < count; i += 1) {
    const x = ring[i * 2];
    const z = ring[i * 2 + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;

    const j = (i + 1) % count;
    twiceArea += x * ring[j * 2 + 1] - ring[j * 2] * z;
  }

  return {
    minX,
    minZ,
    maxX,
    maxZ,
    area: Math.abs(twiceArea) / 2,
    centre: [(minX + maxX) / 2, (minZ + maxZ) / 2],
  };
};

/**
 * Road ribbons. Segments are extended by half a width at both ends so corners
 * overlap instead of leaving a notch.
 * @param {any[]} roads
 * @returns {ReturnType<typeof createSink>}
 */
const buildRoads = (roads) => {
  const sink = createSink();

  for (const road of roads) {
    const half = road.width / 2;
    const color = ROAD_COLORS[road.kind] ?? ROAD_COLORS.residential;

    for (let i = 0; i + 3 < road.path.length; i += 2) {
      const x0 = road.path[i];
      const z0 = road.path[i + 1];
      const x1 = road.path[i + 2];
      const z1 = road.path[i + 3];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const length = Math.hypot(dx, dz);
      if (length < 1e-3) continue;

      const ux = dx / length;
      const uz = dz / length;
      const ex = ux * half;
      const ez = uz * half;
      const px = -uz * half;
      const pz = ux * half;

      pushHorizontalPolygon(
        sink,
        [
          x0 - ex + px,
          z0 - ez + pz,
          x1 + ex + px,
          z1 + ez + pz,
          x1 + ex - px,
          z1 + ez - pz,
          x0 - ex - px,
          z0 - ez - pz,
        ],
        ROAD_Y,
        color,
      );
    }
  }

  return sink;
};

/**
 * Chunk ground plane plus water, parks and paved surfaces.
 * @param {any} chunk
 * @param {number} chunkSize
 * @returns {ReturnType<typeof createSink>}
 */
const buildAreas = (chunk, chunkSize) => {
  const sink = createSink();
  const x0 = chunk.cx * chunkSize;
  const z0 = chunk.cz * chunkSize;
  const x1 = x0 + chunkSize;
  const z1 = z0 + chunkSize;

  pushHorizontalPolygon(sink, [x0, z0, x1, z0, x1, z1, x0, z1], GROUND_Y, AREA_COLORS.ground);

  for (const area of chunk.areas) {
    const color = AREA_COLORS[area.kind] ?? AREA_COLORS.paved;
    pushHorizontalPolygon(sink, area.ring, area.kind === 'water' ? WATER_Y : AREA_Y, color);
  }

  return sink;
};

/**
 * Wall-only static trimesh for physics.
 * @param {any[]} buildings
 * @returns {{ vertices: Float32Array, indices: Uint32Array }}
 */
const buildCollision = (buildings) => {
  const vertices = [];
  const indices = [];

  for (const building of buildings) {
    const baseY = building.minH ?? 0;
    const topY = Math.max(building.h, baseY + 2);
    // Courtyard walls too: the outline alone would leave them walk-through.
    for (const ring of [building.ring, ...(building.holes ?? [])]) {
      const count = ring.length / 2;

      for (let i = 0; i < count; i += 1) {
        const j = (i + 1) % count;
        const ax = ring[i * 2];
        const az = ring[i * 2 + 1];
        const bx = ring[j * 2];
        const bz = ring[j * 2 + 1];
        const base = vertices.length / 3;

        vertices.push(ax, baseY, az, bx, baseY, bz, bx, topY, bz, ax, topY, az);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
  }

  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
};

/**
 * @param {ReturnType<typeof createSink>} sink
 * @returns {{ position: Float32Array, normal: Float32Array, color: Float32Array } | null}
 */
const sinkToArrays = (sink) =>
  sink.position.length === 0
    ? null
    : {
        position: new Float32Array(sink.position),
        normal: new Float32Array(sink.normal),
        color: new Float32Array(sink.color),
      };

/**
 * @param {THREE.BufferGeometry | null} geometry
 * @returns {{ position: Float32Array, normal: Float32Array, color: Float32Array } | null}
 */
const geometryToArrays = (geometry) => {
  if (!geometry) return null;
  const result = {
    position: geometry.getAttribute('position').array,
    normal: geometry.getAttribute('normal').array,
    color: geometry.getAttribute('color').array,
  };
  geometry.dispose();
  return result;
};

/**
 * Builds every layer of a chunk.
 * @param {any} chunk chunk JSON as written by the pipeline
 * @param {number} chunkSize
 * @returns {{ key: string, buildings: any, roads: any, areas: any, collision: any, meta: any[], faceToBuilding: Uint32Array }}
 */
export const buildChunkGeometry = (chunk, chunkSize) => {
  const { geometry, faceToBuilding, meta, boxes } = buildBuildings(chunk.buildings ?? []);

  return {
    key: chunk.key,
    buildings: geometryToArrays(geometry),
    roads: sinkToArrays(buildRoads(chunk.roads ?? [])),
    areas: sinkToArrays(buildAreas(chunk, chunkSize)),
    collision: buildCollision(chunk.buildings ?? []),
    minimap: boxes,
    faceToBuilding,
    meta,
  };
};


/**
 * Lists the transferable buffers of a built chunk, so the worker hands over
 * memory instead of copying it.
 * @param {ReturnType<typeof buildChunkGeometry>} built
 * @returns {ArrayBuffer[]}
 */
export const transferablesOf = (built) => {
  const buffers = [];
  for (const layer of [built.buildings, built.roads, built.areas]) {
    if (!layer) continue;
    buffers.push(layer.position.buffer, layer.normal.buffer, layer.color.buffer);
  }
  buffers.push(built.collision.vertices.buffer, built.collision.indices.buffer);
  buffers.push(built.faceToBuilding.buffer, built.minimap.buffer);
  return buffers;
};
