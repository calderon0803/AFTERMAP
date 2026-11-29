/**
 * Progressive world streaming.
 *
 * The world is a grid of chunks on disk. This manager decides what should exist
 * right now around the player and moves each chunk through its lifecycle:
 *
 *   missing -> fetching -> building (worker) -> uploading (1 per frame) -> ready
 *
 * Three independent radii keep cost flat no matter how big the world grows:
 *   LOAD_RADIUS    what is drawn
 *   PHYSICS_RADIUS what has colliders (much smaller: physics is the expensive one)
 *   UNLOAD_RADIUS  hysteresis, so walking along a border does not thrash
 */

import * as THREE from 'three';

import { BUILDING_LOD, STREAMING, WORLD_PATH } from '../config/game.config.js';
import { chunkDistance, chunkIndexOf, chunkKey, parseChunkKey } from '../shared/chunks.js';
import { createFootprintGrid } from './footprint-grid.js';
import { createWorldMaterials } from './materials.js';

/** Opacity a building drops to while it blocks the view of the player. */
const OCCLUSION_OPACITY = 0.22;
const OCCLUSION_LAMBDA = 11;

/**
 * @param {{ scene: THREE.Scene, physics: any, manifest: any }} options
 */
export const createChunkManager = ({ scene, physics, manifest }) => {
  const { chunkSize } = manifest;
  const basePath = `${import.meta.env.BASE_URL}${WORLD_PATH}`;
  /** Worlds built before the binary format have no `format` and are JSON. */
  const chunkFormat = manifest.format === 'bin' ? 'bin' : 'json';
  const materials = createWorldMaterials();

  /** Chunks the pipeline actually produced. */
  const available = new Set(manifest.chunks.map((entry) => entry.key));

  /** @type {Map<string, any>} key -> chunk record */
  const chunks = new Map();
  /** Bumped whenever a chunk becomes ready or goes away; invalidates footprintCache. */
  let footprintVersion = 0;
  /** Ready records around the last queried chunk: queries come in bursts from the same area. */
  const footprintCache = { cx: NaN, cz: NaN, version: -1, records: /** @type {any[]} */ ([]) };
  /** Keys queued for download, nearest first. */
  let fetchQueue = [];
  let activeFetches = 0;
  /** Built chunks waiting for their GPU upload slot. */
  const uploadQueue = [];
  /** @type {Map<number, string>} */
  const pendingBuilds = new Map();
  let nextRequestId = 1;

  const workers = [];
  for (let i = 0; i < STREAMING.WORKER_COUNT; i += 1) {
    const worker = new Worker(new URL('./chunk-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (event) => onWorkerMessage(event.data);
    workers.push(worker);
  }
  let nextWorker = 0;

  const stats = { ready: 0, loading: 0, withPhysics: 0, triangles: 0, buildings: 0 };
  /** Whether the simplified building meshes are the ones drawn (camera zoomed out). */
  let simplified = false;

  // ----------------------------------------------------------------- helpers

  /**
   * @param {{ position: Float32Array, normal: Float32Array, color: Float32Array }} arrays
   * @returns {THREE.BufferGeometry}
   */
  const toGeometry = (arrays) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(arrays.position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(arrays.normal, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(arrays.color, 3));
    geometry.computeBoundingSphere();
    return geometry;
  };

  /**
   * @param {any} built
   */
  const uploadChunk = (built) => {
    const record = chunks.get(built.key);
    if (!record || record.state === 'disposed') return;

    const group = new THREE.Group();
    group.name = `chunk:${built.key}`;
    const geometries = [];

    if (built.areas) {
      const mesh = new THREE.Mesh(toGeometry(built.areas), materials.areas);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      geometries.push(mesh.geometry);
    }
    if (built.roads) {
      const mesh = new THREE.Mesh(toGeometry(built.roads), materials.roads);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      geometries.push(mesh.geometry);
    }
    record.tiles = built.buildingTiles.map((tile) => {
      // Each tile gets its own material clone so the ones standing between the
      // camera and the player can fade on their own. Clones share the compiled
      // program, so this costs memory, not shader compiles.
      const material = materials.buildings.clone();
      const makeMesh = (arrays) => {
        const mesh = new THREE.Mesh(toGeometry(arrays), material);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        group.add(mesh);
        geometries.push(mesh.geometry);
        return mesh;
      };
      const full = makeMesh(tile.full);
      // Picking and occlusion always ray-test the full mesh, even while the
      // LOD one is drawn: raycasts ignore visibility, and the full mesh is the
      // exact shape with the face -> building map.
      full.userData.chunkKey = built.key;
      full.userData.faceToBuilding = tile.faceToBuilding;
      const lod = makeMesh(tile.lod);
      full.visible = !simplified;
      lod.visible = simplified;
      return { full, lod, material };
    });

    scene.add(group);

    record.group = group;
    record.geometries = geometries;
    record.meta = built.meta;
    record.collision = built.collision;
    record.minimap = built.minimap;
    {
      const [cx, cz] = parseChunkKey(built.key);
      record.footprints = built.minimap?.length
        ? createFootprintGrid(built.minimap, cx * chunkSize, cz * chunkSize, chunkSize)
        : null;
    }
    // What the chunk draws at full detail (LOD meshes excluded).
    const lodGeometries = new Set(record.tiles.map((tile) => tile.lod.geometry));
    record.triangles = geometries.reduce(
      (sum, geometry) => sum + (lodGeometries.has(geometry) ? 0 : geometry.getAttribute('position').count / 3),
      0,
    );
    record.state = 'ready';
    footprintVersion += 1;
  };

  /**
   * @param {{ requestId: number, built?: any, error?: string }} message
   */
  const onWorkerMessage = (message) => {
    const key = pendingBuilds.get(message.requestId);
    pendingBuilds.delete(message.requestId);
    if (!key) return;

    const record = chunks.get(key);
    if (!record || record.state === 'disposed') return;

    if (message.error) {
      console.error(`[aftermap] chunk ${key}: ${message.error}`);
      chunks.delete(key);
      return;
    }

    record.state = 'uploading';
    uploadQueue.push(message.built);
  };

  /**
   * @param {string} key
   */
  const requestBuild = (key, chunkData) => {
    const requestId = nextRequestId;
    nextRequestId += 1;
    pendingBuilds.set(requestId, key);

    const worker = workers[nextWorker];
    nextWorker = (nextWorker + 1) % workers.length;
    // A binary chunk is handed over, not copied; the worker decodes it.
    const transfer = chunkData instanceof ArrayBuffer ? [chunkData] : [];
    worker.postMessage({ requestId, chunk: chunkData, chunkSize }, transfer);
  };

  /**
   * @param {string} key
   */
  const fetchChunk = async (key) => {
    activeFetches += 1;
    try {
      const response = await fetch(`${basePath}/chunks/${key}.${chunkFormat}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      // Binary chunks are parsed in the worker; JSON (debug worlds) still here.
      const data = chunkFormat === 'bin' ? await response.arrayBuffer() : await response.json();

      const record = chunks.get(key);
      if (!record || record.state === 'disposed') return;

      record.state = 'building';
      requestBuild(key, data);
    } catch (error) {
      console.error(`[aftermap] no se pudo cargar el chunk ${key}: ${error.message}`);
      chunks.delete(key);
    } finally {
      activeFetches -= 1;
    }
  };

  /**
   * @param {string} key
   */
  const disposeChunk = (key) => {
    const record = chunks.get(key);
    if (!record) return;

    if (record.group) {
      scene.remove(record.group);
      for (const geometry of record.geometries ?? []) geometry.dispose();
      for (const tile of record.tiles ?? []) tile.material.dispose();
    }
    if (record.hasPhysics) physics.removeChunk(key);

    record.state = 'disposed';
    chunks.delete(key);
    footprintVersion += 1;
  };

  /**
   * @param {string} key
   * @param {boolean} wanted
   */
  const syncPhysics = (key, wanted) => {
    const record = chunks.get(key);
    if (!record || record.state !== 'ready') return;

    if (wanted && !record.hasPhysics && record.collision?.indices.length) {
      physics.addChunk(key, record.collision.vertices, record.collision.indices);
      record.hasPhysics = true;
    } else if (!wanted && record.hasPhysics) {
      physics.removeChunk(key);
      record.hasPhysics = false;
    }
  };

  // ------------------------------------------------------------------ public

  let lastCell = null;

  /**
   * @param {number} x player world x
   * @param {number} z player world z
   * @param {number} [maxUploads] GPU uploads allowed this call (boot raises it)
   */
  const update = (x, z, maxUploads = STREAMING.MAX_UPLOADS_PER_FRAME) => {
    const cx = chunkIndexOf(x, chunkSize);
    const cz = chunkIndexOf(z, chunkSize);

    if (!lastCell || lastCell[0] !== cx || lastCell[1] !== cz) {
      lastCell = [cx, cz];

      // Wanted set, nearest first: the ground under the player matters most.
      const wanted = [];
      for (let dx = -STREAMING.LOAD_RADIUS; dx <= STREAMING.LOAD_RADIUS; dx += 1) {
        for (let dz = -STREAMING.LOAD_RADIUS; dz <= STREAMING.LOAD_RADIUS; dz += 1) {
          const key = chunkKey(cx + dx, cz + dz);
          if (!available.has(key) || chunks.has(key)) continue;
          wanted.push({ key, distance: Math.max(Math.abs(dx), Math.abs(dz)) });
        }
      }
      wanted.sort((a, b) => a.distance - b.distance);

      fetchQueue = wanted.map((entry) => entry.key);
      for (const key of fetchQueue) chunks.set(key, { key, state: 'queued' });

      for (const key of [...chunks.keys()]) {
        const [kx, kz] = parseChunkKey(key);
        if (chunkDistance(kx, kz, cx, cz) > STREAMING.UNLOAD_RADIUS) disposeChunk(key);
      }
    }

    while (activeFetches < STREAMING.MAX_CONCURRENT_FETCHES && fetchQueue.length > 0) {
      const key = fetchQueue.shift();
      const record = chunks.get(key);
      if (!record || record.state !== 'queued') continue;
      record.state = 'fetching';
      fetchChunk(key);
    }

    for (let i = 0; i < maxUploads && uploadQueue.length > 0; i += 1) {
      uploadChunk(uploadQueue.shift());
    }

    stats.ready = 0;
    stats.loading = 0;
    stats.withPhysics = 0;
    stats.triangles = 0;
    stats.buildings = 0;

    for (const record of chunks.values()) {
      if (record.state === 'ready') {
        const [kx, kz] = parseChunkKey(record.key);
        syncPhysics(record.key, chunkDistance(kx, kz, cx, cz) <= STREAMING.PHYSICS_RADIUS);
        stats.ready += 1;
        stats.triangles += record.triangles ?? 0;
        stats.buildings += record.meta?.length ?? 0;
        if (record.hasPhysics) stats.withPhysics += 1;
      } else {
        stats.loading += 1;
      }
    }
  };

  /**
   * True once the chunk under a point is ready: used to hold the player at spawn
   * until there is ground and walls to collide with.
   * @param {number} x
   * @param {number} z
   * @returns {boolean}
   */
  const isReadyAt = (x, z) => {
    const key = chunkKey(chunkIndexOf(x, chunkSize), chunkIndexOf(z, chunkSize));
    return !available.has(key) || chunks.get(key)?.state === 'ready';
  };

  /**
   * How many of the chunks within `radius` of a point are ready, and how many
   * the pipeline actually produced there. Used by the boot sequence.
   * @param {number} x
   * @param {number} z
   * @param {number} radius
   * @returns {{ ready: number, total: number }}
   */
  const areaProgress = (x, z, radius) => {
    const cx = chunkIndexOf(x, chunkSize);
    const cz = chunkIndexOf(z, chunkSize);
    let ready = 0;
    let total = 0;

    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        const key = chunkKey(cx + dx, cz + dz);
        if (!available.has(key)) continue;
        total += 1;
        if (chunks.get(key)?.state === 'ready') ready += 1;
      }
    }
    return { ready, total };
  };

  /**
   * Meshes a raycaster can hit, for building picking.
   * @returns {THREE.Mesh[]}
   */
  const pickables = () => {
    const meshes = [];
    for (const record of chunks.values()) {
      for (const tile of record.tiles ?? []) meshes.push(tile.full);
    }
    return meshes;
  };

  /**
   * Resolves a raycast hit into the real cartographic feature behind it.
   * @param {THREE.Intersection} hit
   * @returns {any | null}
   */
  const featureAt = (hit) => {
    const record = chunks.get(hit.object.userData.chunkKey);
    const faceToBuilding = hit.object.userData.faceToBuilding;
    if (!record?.meta || !faceToBuilding || hit.faceIndex == null) return null;
    return record.meta[faceToBuilding[hit.faceIndex]] ?? null;
  };

  /**
   * Ready chunks whose footprint index could hold a box within `reach` of a
   * point. Buildings can stick out of their chunk, so the neighbours are
   * always included: a footprint is indexed in the chunk that owns it.
   * Calls `visit` until it returns true.
   * @param {number} x
   * @param {number} z
   * @param {(record: any) => boolean | void} visit
   */
  const forEachFootprintChunk = (x, z, visit) => {
    const cx = chunkIndexOf(x, chunkSize);
    const cz = chunkIndexOf(z, chunkSize);
    const cache = footprintCache;
    if (cache.cx !== cx || cache.cz !== cz || cache.version !== footprintVersion) {
      cache.cx = cx;
      cache.cz = cz;
      cache.version = footprintVersion;
      cache.records = [];
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const record = chunks.get(chunkKey(cx + dx, cz + dz));
          if (record?.state === 'ready' && record.footprints) cache.records.push(record);
        }
      }
    }
    for (const record of cache.records) if (visit(record)) return;
  };

  /**
   * Closest building to a point, for the looting prompt.
   * @param {number} x
   * @param {number} z
   * @param {number} maxDistance meters from the facade
   * @returns {{ meta: any, distance: number } | null}
   */
  const buildingNear = (x, z, maxDistance) => {
    let best = null;
    forEachFootprintChunk(x, z, (record) => {
      const hit = record.footprints.nearest(x, z, maxDistance);
      if (hit && (!best || hit.distance < best.distance)) {
        best = { meta: record.meta[hit.index], distance: hit.distance };
      }
    });
    return best;
  };

  /**
   * Whether a point falls inside a building footprint. Used to keep spawns out
   * of walls; the box is an over-approximation, which is what we want here.
   * @param {number} x
   * @param {number} z
   * @param {number} [margin]
   * @returns {boolean}
   */
  const isInsideBuilding = (x, z, margin = 0) => {
    let inside = false;
    forEachFootprintChunk(x, z, (record) => {
      inside = record.footprints.anyWithin(x, z, margin);
      return inside;
    });
    return inside;
  };

  /**
   * Fades the buildings that stand between the camera and the player.
   *
   * An isometric camera spends half its time behind a roof. The player gets a
   * silhouette drawn through walls, but zombies and the street do not, so the
   * blocking tile of buildings is faded out instead of leaving the player blind.
   *
   * @param {number} dt frame seconds
   * @param {Set<THREE.Object3D>} occluders meshes the camera ray hit
   */
  const updateOcclusion = (dt, occluders) => {
    const lerp = 1 - Math.exp(-OCCLUSION_LAMBDA * dt);

    for (const record of chunks.values()) {
      for (const tile of record.tiles ?? []) {
        const { material } = tile;
        const target = occluders.has(tile.full) ? OCCLUSION_OPACITY : 1;
        if (material.opacity === target) continue;
        const opacity = material.opacity + (target - material.opacity) * lerp;
        material.opacity = Math.abs(opacity - target) < 0.004 ? target : opacity;

        const transparent = material.opacity < 0.99;
        if (material.transparent !== transparent) {
          material.transparent = transparent;
          // A faded wall must stop hiding what is behind it, or there is no point.
          material.depthWrite = !transparent;
          material.needsUpdate = true;
        }
      }
    }
  };

  /**
   * Picks the building detail for the current zoom (see BUILDING_LOD).
   * @param {number} viewSize camera frustum height, meters
   */
  const setDetail = (viewSize) => {
    const wanted = simplified
      ? viewSize >= BUILDING_LOD.SWITCH_BACK_VIEW_SIZE
      : viewSize >= BUILDING_LOD.SWITCH_VIEW_SIZE;
    if (wanted === simplified) return;
    simplified = wanted;
    for (const record of chunks.values()) {
      for (const tile of record.tiles ?? []) {
        tile.full.visible = !simplified;
        tile.lod.visible = simplified;
      }
    }
  };

  const dispose = () => {
    for (const key of [...chunks.keys()]) disposeChunk(key);
    for (const worker of workers) worker.terminate();
    materials.dispose();
  };

  /**
   * Loaded chunk footprints, for the minimap.
   * @returns {{ key: string, cx: number, cz: number }[]}
   */
  const readyChunks = () =>
    [...chunks.values()]
      .filter((record) => record.state === 'ready')
      .map((record) => {
        const [cx, cz] = parseChunkKey(record.key);
        return { key: record.key, cx, cz, footprints: record.minimap };
      });

  return {
    update,
    stats,
    isReadyAt,
    areaProgress,
    pickables,
    featureAt,
    readyChunks,
    buildingNear,
    isInsideBuilding,
    updateOcclusion,
    setDetail,
    dispose,
  };
};
