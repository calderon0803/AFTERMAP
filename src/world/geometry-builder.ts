/**
 * Chunk data -> GPU-ready typed arrays. Runs inside a Web Worker.
 *
 * Everything a chunk needs is produced here and transferred to the main thread,
 * which only has to wrap the buffers in BufferGeometry. That keeps the frame
 * budget free while the world streams in.
 *
 * Layers, each one merged into a single draw call per chunk, except buildings:
 *   - buildings: extruded footprints, vertex coloured, in tiles of
 *                BUILDING_LOD.TILE_SIZE so culling works, each with a full mesh,
 *                a simplified LOD mesh and a face -> building map so a click
 *                can identify the real feature behind a wall
 *   - roads:     flat ribbons
 *   - areas:     chunk ground plus water / parks / paved surfaces
 *   - collision: a wall-only trimesh for Rapier (roofs are unreachable in v1)
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { BUILDING_LOD } from '../config/game.config.ts';
import type { BuildingMeta, BuildingTile, BuiltChunk, ChunkBuilding, ChunkCollision, ChunkData, ChunkRoad, FlatRing, MeshArrays } from '../shared/types.ts';
import {
  AREA_COLORS,
  BUILDING_COLORS,
  ROAD_COLORS,
  ROOF_TINT,
  shadeVariationOf,
} from './palette.ts';
import { buildMapLayer } from '../shared/map-layer.ts';
import { simplifyRing } from './ring-simplify.ts';
import { createTerrainGrid, heightRange, pushDrapedPolygon, pushTerrainGrid, terrainTrimesh } from './terrain.ts';
import type { TerrainGrid } from './terrain.ts';

/** Building outlines on the minimap lose detail under this, in meters: a pixel is ~1 m there. */
const MAP_SIMPLIFY = 0.5;

/** On a slope walls go this far into the ground, so no gap shows on the downhill side. */
const BURY_DEPTH = 0.5;

/**
 * Where a building's walls start and end: from (just under) the lowest ground
 * of its footprint to its height above the highest. On flat ground that is
 * minH to h, as before relief.
 */
const buildingSpan = (building: ChunkBuilding, grid: TerrainGrid | null): { base: number; top: number } => {
  const { min, max } = heightRange(grid, building.ring);
  const minH = building.minH ?? 0;
  const base = min + minH - (grid && minH === 0 ? BURY_DEPTH : 0);
  const top = max + Math.max(building.h, minH + 2);
  return { base, top };
};

// Layer heights. Physics puts the character's feet at y = 0, so these stay
// within a few centimetres of it: any more and the character looks sunk into
// the asphalt. The ortho depth buffer separates them comfortably at 1 cm.
const GROUND_Y = 0;
const WATER_Y = 0.01;
const AREA_Y = 0.02;
const ROAD_Y = 0.03;
/**
 * Roads of different kinds cross and overlap, each in its own colour: at one
 * height they fight over the same pixels and flicker. Each kind sits on its
 * own layer instead, the bigger road on top, ROAD_LAYER_STEP apart (the
 * orthographic depth buffer resolves far finer than that). Roads of one kind
 * share a colour, so where they overlap it does not show.
 */
const ROAD_LAYERS = ['footway', 'service', 'residential', 'tertiary', 'secondary', 'primary', 'motorway'];
const ROAD_LAYER_STEP = 0.005;
const roadYOf = (kind: string): number => {
  const layer = ROAD_LAYERS.indexOf(ROAD_COLORS[kind] ? kind : 'residential');
  return ROAD_Y + Math.max(0, layer) * ROAD_LAYER_STEP;
};

/**
 * Accumulator for flat, non-indexed geometry.
 */
const createSink = (): { position: number[], normal: number[], color: number[] } => ({ position: [], normal: [], color: [] });

/**
 * Turns a footprint into a Three.js shape.
 * Shape space is XY; we build it as (x, -z) so that a later rotateX(-90°)
 * lands the extrusion on the world XZ plane with the height along +Y.
 * @param ring flat [x, z, ...]
 */
const ringToShape = (ring: number[]): THREE.Shape => {
  const shape = new THREE.Shape();
  shape.moveTo(ring[0], -ring[1]);
  for (let i = 2; i < ring.length; i += 2) shape.lineTo(ring[i], -ring[i + 1]);
  shape.closePath();
  return shape;
};

const ringToPath = (ring: number[]): THREE.Path => {
  const path = new THREE.Path();
  path.moveTo(ring[0], -ring[1]);
  for (let i = 2; i < ring.length; i += 2) path.lineTo(ring[i], -ring[i + 1]);
  path.closePath();
  return path;
};

/**
 * Extrudes one footprint into a vertex-coloured prism.
 * @returns null when the footprint cannot be triangulated
 */
const extrudeBuilding = (
  ring: FlatRing,
  holes: FlatRing[],
  building: ChunkBuilding,
  span: { base: number; top: number },
): THREE.BufferGeometry | null => {
  const baseY = span.base;
  const height = span.top - span.base;

  let geometry;
  try {
    const shape = ringToShape(ring);
    for (const hole of holes) shape.holes.push(ringToPath(hole));
    geometry = new THREE.ExtrudeGeometry(shape, {
      depth: height,
      bevelEnabled: false,
      steps: 1,
      curveSegments: 1,
    });
  } catch {
    // Self-intersecting footprints exist in real cartography; skip them.
    return null;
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
    const shade = variation * (isRoof ? ROOF_TINT : 0.9 + 0.18 * ((y - baseY) / height));
    colors[i * 3] = base[0] * shade;
    colors[i * 3 + 1] = base[1] * shade;
    colors[i * 3 + 2] = base[2] * shade;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
};

/**
 * Footprint simplified for the zoomed-out LOD. Holes that collapse are dropped.
 */
const simplifiedFootprintOf = (building: ChunkBuilding): { ring: FlatRing; holes: FlatRing[]; changed: boolean } => {
  const tolerance = BUILDING_LOD.SIMPLIFY_TOLERANCE;
  const ring = simplifyRing(building.ring, tolerance);
  const original = building.holes ?? [];
  const holes = original.map((hole) => simplifyRing(hole, tolerance));
  const changed = ring.length !== building.ring.length || holes.some((hole, i) => hole.length !== original[i].length);
  return { ring, holes, changed };
};

/**
 * Merges a tile's building geometries and maps every triangle to its building.
 * @param owners building index per geometry
 */
const mergeTile = (geometries: THREE.BufferGeometry[], owners: number[]): { arrays: MeshArrays; faceToBuilding: Uint32Array } => {
  const merged = mergeGeometries(geometries, false);
  const faceToBuilding = new Uint32Array(merged.getAttribute('position').count / 3);
  let cursor = 0;
  geometries.forEach((geometry, i) => {
    const triangles = geometry.getAttribute('position').count / 3;
    faceToBuilding.fill(owners[i], cursor, cursor + triangles);
    cursor += triangles;
    geometry.dispose();
  });
  return { arrays: geometryToArrays(merged) as MeshArrays, faceToBuilding };
};

/**
 * Builds a chunk's buildings, split into square tiles.
 *
 * A whole chunk (256 m) is far bigger than what an isometric camera or the
 * shadow box sees, and frustum culling works per mesh: one mesh per chunk
 * drew every building of every chunk the view touched. Tiles let the camera
 * and the shadow pass skip what is off screen. A building belongs to the tile
 * holding the centre of its footprint.
 *
 * Each tile also gets a LOD mesh with simplified footprints, drawn instead of
 * the full one when the camera is zoomed out (see BUILDING_LOD).
 */
const buildBuildings = (
  buildings: ChunkBuilding[],
  chunk: ChunkData,
  chunkSize: number,
  grid: TerrainGrid | null,
): { tiles: BuildingTile[]; meta: BuildingMeta[]; boxes: Float32Array } => {
  const meta = [];
  const boxes = [];
  const tileSize = BUILDING_LOD.TILE_SIZE;
  const tilesPerSide = Math.max(1, Math.round(chunkSize / tileSize));
  const originX = chunk.cx * chunkSize;
  const originZ = chunk.cz * chunkSize;
  const tileOf = (value: number, origin: number): number =>
    Math.min(tilesPerSide - 1, Math.max(0, Math.floor((value - origin) / tileSize)));

  const tiles: Map<number, { full: THREE.BufferGeometry[], fullOwners: number[], lod: THREE.BufferGeometry[], lodOwners: number[] }> = new Map();

  for (const building of buildings) {
    // Both meshes share one span: the LOD must not jump when the zoom switches.
    const span = buildingSpan(building, grid);
    const full = extrudeBuilding(building.ring, building.holes ?? [], building, span);
    if (!full) continue;

    const simplified = simplifiedFootprintOf(building);
    // Unchanged footprints reuse the full prism; a simplified one that no
    // longer triangulates falls back to it too.
    const lod = (simplified.changed && extrudeBuilding(simplified.ring, simplified.holes, building, span)) || full.clone();

    const index = meta.length;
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

    const tileIndex =
      tileOf(footprint.centre[1], originZ) * tilesPerSide + tileOf(footprint.centre[0], originX);
    let tile = tiles.get(tileIndex);
    if (!tile) {
      tile = { full: [], fullOwners: [], lod: [], lodOwners: [] };
      tiles.set(tileIndex, tile);
    }
    tile.full.push(full);
    tile.fullOwners.push(index);
    tile.lod.push(lod);
    tile.lodOwners.push(index);
  }

  const built = [...tiles.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([index, tile]) => {
      const full = mergeTile(tile.full, tile.fullOwners);
      const lod = mergeTile(tile.lod, tile.lodOwners);
      return {
        index,
        full: full.arrays,
        faceToBuilding: full.faceToBuilding,
        lod: lod.arrays,
      };
    });

  return { tiles: built, meta, boxes: new Float32Array(boxes) };
};

/**
 * Footprint measurements of a building ring: bounding box, true polygon area
 * and centroid-ish centre. Used by looting and by the minimap.
 * @param ring flat [x, z, ...]
 */
const footprintOf = (ring: number[]): { minX: number, minZ: number, maxX: number, maxZ: number, area: number, centre: [number, number] } => {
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
 */
const buildRoads = (roads: ChunkRoad[], grid: TerrainGrid | null): ReturnType<typeof createSink> => {
  const sink = createSink();

  for (const road of roads) {
    const half = road.width / 2;
    const color = ROAD_COLORS[road.kind] ?? ROAD_COLORS.residential;
    const lift = roadYOf(road.kind);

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

      pushDrapedPolygon(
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
        grid,
        lift,
        color,
      );
    }
  }

  return sink;
};

/**
 * Chunk ground plane plus water, parks and paved surfaces.
 */
const buildAreas = (chunk: ChunkData, chunkSize: number, grid: TerrainGrid | null): ReturnType<typeof createSink> => {
  const sink = createSink();
  const x0 = chunk.cx * chunkSize;
  const z0 = chunk.cz * chunkSize;
  const x1 = x0 + chunkSize;
  const z1 = z0 + chunkSize;

  // On the border of the world the ground is the shape of the land (areas of
  // kind 'land', cut by the pipeline); elsewhere, the whole chunk square.
  const land = chunk.areas.filter((area) => area.kind === 'land');
  if (land.length > 0) {
    for (const area of land) pushDrapedPolygon(sink, area.ring, grid, GROUND_Y, AREA_COLORS.ground);
  } else if (grid) {
    pushTerrainGrid(sink, grid, AREA_COLORS.ground);
  } else {
    pushDrapedPolygon(sink, [x0, z0, x1, z0, x1, z1, x0, z1], null, GROUND_Y, AREA_COLORS.ground);
  }

  for (const area of chunk.areas) {
    if (area.kind === 'land') continue;
    const color = AREA_COLORS[area.kind] ?? AREA_COLORS.paved;
    pushDrapedPolygon(sink, area.ring, grid, area.kind === 'water' ? WATER_Y : AREA_Y, color);
  }

  return sink;
};

/**
 * Wall-only static trimesh for physics, relative to the chunk's corner: small
 * coordinates keep float32 precise however far the chunk is from the origin
 * (the physics body is placed at the corner, see physics-world.js).
 */
const buildCollision = (buildings: ChunkBuilding[], corner: { x: number; z: number }, grid: TerrainGrid | null): ChunkCollision => {
  const vertices = [];
  const indices = [];

  for (const building of buildings) {
    const { base: baseY, top: topY } = buildingSpan(building, grid);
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

        const lax = ax - corner.x;
        const laz = az - corner.z;
        const lbx = bx - corner.x;
        const lbz = bz - corner.z;
        vertices.push(lax, baseY, laz, lbx, baseY, lbz, lbx, topY, lbz, lax, topY, laz);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
  }

  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices), corner };
};

const sinkToArrays = (sink: ReturnType<typeof createSink>): { position: Float32Array, normal: Float32Array, color: Float32Array } | null =>
  sink.position.length === 0
    ? null
    : {
        position: new Float32Array(sink.position),
        normal: new Float32Array(sink.normal),
        color: new Float32Array(sink.color),
      };

const geometryToArrays = (geometry: THREE.BufferGeometry | null): MeshArrays | null => {
  if (!geometry) return null;
  // Extrusions and merges keep float32 attributes.
  const result: MeshArrays = {
    position: geometry.getAttribute('position').array as Float32Array,
    normal: geometry.getAttribute('normal').array as Float32Array,
    color: geometry.getAttribute('color').array as Float32Array,
  };
  geometry.dispose();
  return result;
};

/**
 * Builds every layer of a chunk.
 * @param chunk chunk JSON as written by the pipeline
 */
export const buildChunkGeometry = (chunk: ChunkData, chunkSize: number): BuiltChunk => {
  const grid = chunk.terrain ? createTerrainGrid(chunk.terrain, chunk.cx, chunk.cz, chunkSize) : null;
  const { tiles, meta, boxes } = buildBuildings(chunk.buildings ?? [], chunk, chunkSize, grid);

  return {
    key: chunk.key,
    buildingTiles: tiles,
    roads: sinkToArrays(buildRoads(chunk.roads ?? [], grid)),
    areas: sinkToArrays(buildAreas(chunk, chunkSize, grid)),
    collision: buildCollision(chunk.buildings ?? [], { x: chunk.cx * chunkSize, z: chunk.cz * chunkSize }, grid),
    minimap: boxes,
    map: buildMapLayer(chunk, (ring) => simplifyRing(ring, MAP_SIMPLIFY)),
    meta,
    ...(grid && chunk.terrain
      ? {
          terrain: { samples: grid.samples, heights: Float32Array.from(chunk.terrain.heights) },
          terrainCollision: terrainTrimesh(grid),
        }
      : {}),
  };
};


/**
 * Lists the transferable buffers of a built chunk, so the worker hands over
 * memory instead of copying it.
 */
export const transferablesOf = (built: BuiltChunk): ArrayBuffer[] => {
  // Every array here was allocated by this worker: plain ArrayBuffers, never shared.
  const buffers: ArrayBufferLike[] = [];
  const layers: (MeshArrays | null)[] = [built.roads, built.areas];
  for (const tile of built.buildingTiles) {
    layers.push(tile.full, tile.lod);
    buffers.push(tile.faceToBuilding.buffer);
  }
  for (const layer of layers) {
    if (!layer) continue;
    buffers.push(layer.position.buffer, layer.normal.buffer, layer.color.buffer);
  }
  buffers.push(built.collision.vertices.buffer, built.collision.indices.buffer);
  buffers.push(built.minimap.buffer);
  const { map } = built;
  buffers.push(map.areaPoints.buffer, map.areas.buffer, map.roadPoints.buffer, map.roads.buffer, map.buildingPoints.buffer, map.buildings.buffer);
  if (built.terrain) buffers.push(built.terrain.heights.buffer);
  if (built.terrainCollision) buffers.push(built.terrainCollision.vertices.buffer, built.terrainCollision.indices.buffer);
  return buffers as ArrayBuffer[];
};
