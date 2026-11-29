/**
 * Progressive world streaming.
 *
 * The world is a grid of chunks packed by region on disk (src/shared/region-pack.js).
 * This manager decides what should exist right now around the player and moves
 * each chunk through its lifecycle:
 *
 *   queued -> fetching (worker: range request, inflate, build) -> uploading -> ready
 *
 * A region's table of contents is fetched the first time a chunk of it is
 * wanted; until then its chunks are "unknown", neither present nor absent.
 *
 * Downloads go nearest first, ahead of the walking direction before behind,
 * and neighbours in the same row share one request. Chunks the player has left
 * behind are dropped from the queue, and their requests cancelled.
 *
 * Three independent radii keep cost flat no matter how big the world grows:
 *   LOAD_RADIUS    what is drawn
 *   PHYSICS_RADIUS what has colliders (much smaller: physics is the expensive one)
 *   UNLOAD_RADIUS  hysteresis, so walking along a border does not thrash
 */

import * as THREE from 'three';

import { BUILDING_LOD, STREAMING, WORLD_PATH } from '../config/game.config.ts';
import { chunkDistance, chunkIndexOf, chunkKey, parseChunkKey } from '../shared/chunks.ts';
import { createPolygonIndex } from '../shared/polygon-index.ts';
import { parseRegionHeader, REGION_HEADER_BYTES, regionOf } from '../shared/region-pack.ts';
import { createFootprintGrid } from './footprint-grid.ts';
import { createWorldMaterials } from './materials.ts';
import { OUTSIDE_COLOR } from './palette.ts';
import type { PhysicsWorld } from '../physics/physics-world.ts';
import type { MapLayer, MinimapChunk } from '../shared/map-layer.ts';
import type { RegionTable } from '../shared/region-pack.ts';
import type { BuildingMeta, BuiltChunk, ChunkCollision, MeshArrays, WorldManifest } from '../shared/types.ts';
import type { WorkerReply, WorkerRequest } from './chunk-messages.ts';
import type { FootprintGrid } from './footprint-grid.ts';
import { createTerrainGrid, heightAt as terrainHeightAt } from './terrain.ts';
import type { TerrainGrid } from './terrain.ts';

/** Where a chunk's bytes are inside its region pack. */
type ChunkLocation = { regionKey: string; gzip: boolean; offset: number; length: number };

type ChunkState = 'queued' | 'fetching' | 'uploading' | 'ready' | 'failed' | 'disposed';

/** A building tile on the GPU: full and simplified meshes sharing one material. */
type TileMeshes = { full: THREE.Mesh; lod: THREE.Mesh; material: THREE.Material };

type ChunkRecord = {
  key: string;
  state: ChunkState;
  location: ChunkLocation;
  jobId?: number;
  group?: THREE.Group;
  geometries?: THREE.BufferGeometry[];
  tiles?: TileMeshes[];
  meta?: BuildingMeta[];
  collision?: ChunkCollision;
  minimap?: Float32Array;
  map?: MapLayer;
  footprints?: FootprintGrid | null;
  /** Relief of the chunk, for heightAt(); null in flat worlds. */
  terrain?: TerrainGrid | null;
  terrainCollision?: { vertices: Float32Array; indices: Uint32Array };
  triangles?: number;
  hasPhysics?: boolean;
};

type WorkerSlot = { worker: Worker; jobs: number };

/** A ready chunk with buildings: what footprint queries look at. */
type FootprintChunk = ChunkRecord & { footprints: FootprintGrid; meta: BuildingMeta[] };

/** Opacity a building drops to while it blocks the view of the player. */
const OCCLUSION_OPACITY = 0.22;
const OCCLUSION_LAMBDA = 11;

export const createChunkManager = ({ scene, physics, manifest }: { scene: THREE.Scene; physics: PhysicsWorld; manifest: WorldManifest }) => {
  const { chunkSize } = manifest;
  if (manifest.layout?.type !== 'regions') {
    throw new Error('Este mundo está en un formato antiguo: regenéralo con npm run world:cantabria (o world:demo)');
  }
  const basePath = `${import.meta.env.BASE_URL}${WORLD_PATH}`;
  const chunkFormat = manifest.format === 'json' ? 'json' : 'bin';
  const materials = createWorldMaterials();

  /** Regions the pipeline wrote; anything else is outside the world. */
  const knownRegions = new Set(manifest.regions);
  const regions = new Map<string, { state: 'loading' | 'ready' | 'failed'; table: RegionTable | null }>();
  /** Bumped when a region's table arrives: chunks that were unknown can now be queued. */
  let regionsVersion = 0;
  let wantedVersion = -1;

  /** The border the player and the horde cannot cross; worlds without one are open. */
  const border = manifest.boundary
    ? createPolygonIndex([...manifest.boundary.outers, ...manifest.boundary.inners])
    : null;

  // Beyond the border there is nothing to stream: a plane follows the player so
  // the edge of the world reads as sea instead of the sky showing through.
  const outside = new THREE.Mesh(
    new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: OUTSIDE_COLOR }),
  );
  outside.position.y = -0.05;
  outside.visible = border !== null;
  scene.add(outside);

  /** Key -> chunk record */
  const chunks = new Map<string, ChunkRecord>();
  /** Bumped whenever a chunk becomes ready or goes away; invalidates footprintCache. */
  let footprintVersion = 0;
  /** Ready records around the last queried chunk: queries come in bursts from the same area. */
  const footprintCache = { cx: NaN, cz: NaN, version: -1, records: [] as FootprintChunk[] };
  /** Keys queued for download, best first. */
  let fetchQueue: string[] = [];
  /** Chunks requested from the workers and not answered yet. */
  let chunksInFlight = 0;
  /** Built chunks waiting for their GPU upload slot. */
  const uploadQueue: BuiltChunk[] = [];
  const jobs = new Map<number, { slot: WorkerSlot; keys: Set<string> }>();
  let nextJobId = 1;

  const workerCount = Math.min(
    STREAMING.MAX_WORKERS,
    Math.max(STREAMING.MIN_WORKERS, (navigator.hardwareConcurrency ?? 4) - 2),
  );
  const workers: WorkerSlot[] = [];
  for (let i = 0; i < workerCount; i += 1) {
    const worker = new Worker(new URL('./chunk-worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<WorkerReply>) => onWorkerMessage(event.data);
    workers.push({ worker, jobs: 0 });
  }

  /** Smoothed walking velocity, to load ahead of the player. */
  const motion = { x: 0, z: 0, lastX: NaN, lastZ: NaN, lastTime: 0 };

  const stats = { ready: 0, loading: 0, withPhysics: 0, triangles: 0, buildings: 0 };
  /** Whether the simplified building meshes are the ones drawn (camera zoomed out). */
  let simplified = false;

  // ----------------------------------------------------------------- helpers

  const toGeometry = (arrays: { position: Float32Array, normal: Float32Array, color: Float32Array }): THREE.BufferGeometry => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(arrays.position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(arrays.normal, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(arrays.color, 3));
    geometry.computeBoundingSphere();
    return geometry;
  };

  const uploadChunk = (built: BuiltChunk): void => {
    const record = chunks.get(built.key);
    if (!record || record.state === 'disposed') return;

    const group = new THREE.Group();
    group.name = `chunk:${built.key}`;
    const geometries: THREE.BufferGeometry[] = [];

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
      const makeMesh = (arrays: MeshArrays): THREE.Mesh => {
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
    record.terrain = built.terrain ? createTerrainGrid(built.terrain, ...parseChunkKey(built.key), chunkSize) : null;
    record.terrainCollision = built.terrainCollision;
    record.collision = built.collision;
    record.minimap = built.minimap;
    record.map = built.map;
    {
      const [cx, cz] = parseChunkKey(built.key);
      record.footprints = built.minimap?.length
        ? createFootprintGrid(built.minimap, cx * chunkSize, cz * chunkSize, chunkSize)
        : null;
    }
    // What the chunk draws at full detail (LOD meshes excluded).
    const lodGeometries = new Set(record.tiles.map((tile: TileMeshes) => tile.lod.geometry));
    record.triangles = geometries.reduce(
      (sum, geometry) => sum + (lodGeometries.has(geometry) ? 0 : geometry.getAttribute('position').count / 3),
      0,
    );
    record.state = 'ready';
    footprintVersion += 1;
  };

  const regionUrl = (key: string): string => `${basePath}/regions/${key}.pack`;

  /**
   * Fetches a region's table of contents: one small range request.
   */
  const loadRegion = async (key: string): Promise<void> => {
    const region: { state: 'loading' | 'ready' | 'failed'; table: RegionTable | null } = { state: 'loading', table: null };
    regions.set(key, region);
    try {
      const response = await fetch(regionUrl(key), { headers: { Range: `bytes=0-${REGION_HEADER_BYTES - 1}` } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      // A server without Range support sends the whole pack; the head is the same.
      const buffer = await response.arrayBuffer();
      region.table = parseRegionHeader(buffer.slice(0, REGION_HEADER_BYTES));
      region.state = 'ready';
    } catch (error) {
      console.error(`[aftermap] no se pudo leer la región ${key}: ${(error as Error).message}`);
      region.state = 'failed';
    }
    regionsVersion += 1;
  };

  /**
   * Where a chunk's bytes are.
   *   null when there is no chunk there, undefined while its region is still unknown
   */
  const locate = (cx: number, cz: number): ChunkLocation | null | undefined => {
    const { key, slot } = regionOf(cx, cz);
    if (!knownRegions.has(key)) return null;
    const region = regions.get(key);
    if (!region) {
      loadRegion(key);
      return undefined;
    }
    if (region.state === 'loading') return undefined;
    if (region.state === 'failed' || !region.table) return null;
    const entry = region.table.entry(slot);
    return entry ? { regionKey: key, gzip: region.table.gzip, ...entry } : null;
  };

  const onWorkerMessage = (message: WorkerReply): void => {
    if ('done' in message) {
      const job = jobs.get(message.jobId);
      if (job) job.slot.jobs -= 1;
      jobs.delete(message.jobId);
      return;
    }

    chunksInFlight -= 1;
    const record = chunks.get(message.key);
    if (!record || record.jobId !== message.jobId || record.state !== 'fetching') return;

    if ('error' in message) {
      if (!message.cancelled) console.error(`[aftermap] chunk ${message.key}: ${message.error}`);
      // Not retried this session: a broken chunk would otherwise be requested
      // again every time the player crosses into a new cell.
      record.state = message.cancelled ? 'queued' : 'failed';
      return;
    }

    record.state = 'uploading';
    uploadQueue.push(message.built);
  };

  /**
   * Sends the next chunk of the queue to a worker, together with the queued
   * neighbours that follow it in the same row of its region pack.
   * @returns whether something was sent
   */
  const dispatchNext = (): boolean => {
    let first = null;
    while (fetchQueue.length > 0 && !first) {
      const record = chunks.get(fetchQueue.shift() as string);
      if (record?.state === 'queued') first = record;
    }
    if (!first) return false;

    const [cx, cz] = parseChunkKey(first.key);
    const batch = [first];
    const maxBatch = Math.min(STREAMING.MAX_CHUNKS_PER_REQUEST, STREAMING.MAX_CHUNKS_IN_FLIGHT - chunksInFlight);
    // Walk the row both ways while the next chunk is queued and contiguous in the file.
    for (const step of [1, -1]) {
      let edge = first;
      for (let x = cx + step; batch.length < maxBatch; x += step) {
        const next = chunks.get(chunkKey(x, cz));
        if (next?.state !== 'queued' || next.location.regionKey !== first.location.regionKey) break;
        const contiguous =
          step > 0
            ? next.location.offset === edge.location.offset + edge.location.length
            : next.location.offset + next.location.length === edge.location.offset;
        if (!contiguous) break;
        if (step > 0) batch.push(next);
        else batch.unshift(next);
        edge = next;
      }
    }

    const start = batch[0].location.offset;
    const last = batch[batch.length - 1].location;
    const jobId = nextJobId;
    nextJobId += 1;
    const slot = workers.reduce((best, candidate) => (candidate.jobs < best.jobs ? candidate : best));
    slot.jobs += 1;
    jobs.set(jobId, { slot, keys: new Set(batch.map((record) => record.key)) });
    for (const record of batch) {
      record.state = 'fetching';
      record.jobId = jobId;
    }
    chunksInFlight += batch.length;

    slot.worker.postMessage({
      type: 'load',
      jobId,
      url: regionUrl(first.location.regionKey),
      start,
      end: last.offset + last.length,
      gzip: first.location.gzip,
      format: chunkFormat,
      chunkSize,
      parts: batch.map((record) => ({
        key: record.key,
        offset: record.location.offset - start,
        length: record.location.length,
      })),
    });
    return true;
  };

  const disposeChunk = (key: string) => {
    const record = chunks.get(key);
    if (!record) return;

    if (record.group) {
      scene.remove(record.group);
      for (const geometry of record.geometries ?? []) geometry.dispose();
      for (const tile of record.tiles ?? []) tile.material.dispose();
    }
    if (record.hasPhysics) physics.removeChunk(key);

    // A request whose chunks are all gone is cancelled while still downloading.
    if (record.state === 'fetching' && record.jobId !== undefined) {
      const job = jobs.get(record.jobId);
      job?.keys.delete(key);
      const cancel: WorkerRequest = { type: 'cancel', jobId: record.jobId };
      if (job && job.keys.size === 0) job.slot.worker.postMessage(cancel);
    }

    record.state = 'disposed';
    chunks.delete(key);
    footprintVersion += 1;
  };

  /**
   * @param budget trimeshes still allowed this frame
   */
  const syncPhysics = (key: string, wanted: boolean, budget: { adds: number }) => {
    const record = chunks.get(key);
    if (!record || record.state !== 'ready') return;

    // With relief every chunk has ground to stand on, walls or not.
    if (wanted && !record.hasPhysics && record.collision && (record.collision.indices.length || record.terrainCollision)) {
      if (budget.adds <= 0) return;
      budget.adds -= 1;
      physics.addChunk(
        key,
        record.collision.vertices,
        record.collision.indices,
        record.collision.corner,
        record.terrainCollision,
      );
      record.hasPhysics = true;
    } else if (!wanted && record.hasPhysics) {
      physics.removeChunk(key);
      record.hasPhysics = false;
    }
  };

  // ------------------------------------------------------------------ public

  let lastCell: [number, number] | null = null;

  /**
   * Rebuilds the download queue around the player: what is wanted, in which
   * order, and what to forget.
   */
  const refreshWanted = (cx: number, cz: number, x: number, z: number) => {
    const speed = Math.hypot(motion.x, motion.z);
    const dirX = speed > 1 ? motion.x / speed : 0;
    const dirZ = speed > 1 ? motion.z / speed : 0;

    const wanted = [];
    const wantedKeys = new Set();
    for (let dx = -STREAMING.LOAD_RADIUS; dx <= STREAMING.LOAD_RADIUS; dx += 1) {
      for (let dz = -STREAMING.LOAD_RADIUS; dz <= STREAMING.LOAD_RADIUS; dz += 1) {
        const location = locate(cx + dx, cz + dz);
        if (!location) continue; // nothing there, or its region is still unknown
        const key = chunkKey(cx + dx, cz + dz);
        wantedKeys.add(key);
        const record = chunks.get(key);
        if (record && record.state !== 'queued') continue;

        // Nearest first; at the same distance, the ones ahead of the player.
        const toX = (cx + dx + 0.5) * chunkSize - x;
        const toZ = (cz + dz + 0.5) * chunkSize - z;
        const distance = Math.hypot(toX, toZ);
        const ahead = distance > 0 ? Math.max(0, (toX * dirX + toZ * dirZ) / distance) : 0;
        wanted.push({ key, location, score: distance * (1 - STREAMING.AHEAD_BIAS * ahead) });
      }
    }

    // Queued chunks the player has walked away from are simply forgotten.
    for (const [key, record] of chunks) {
      if (record.state === 'queued' && !wantedKeys.has(key)) chunks.delete(key);
    }

    wanted.sort((a, b) => a.score - b.score);
    fetchQueue = wanted.map((entry) => entry.key);
    for (const entry of wanted) {
      if (!chunks.has(entry.key)) chunks.set(entry.key, { key: entry.key, state: 'queued', location: entry.location });
    }

    for (const key of [...chunks.keys()]) {
      const [kx, kz] = parseChunkKey(key);
      if (chunkDistance(kx, kz, cx, cz) > STREAMING.UNLOAD_RADIUS) disposeChunk(key);
    }
  };

  /**
   * @param x player world x
   * @param z player world z
   * @param [options] boot: no frame budgets, upload as fast as chunks arrive
   */
  const update = (x: number, z: number, { boot = false }: { boot?: boolean } = {}) => {
    const cx = chunkIndexOf(x, chunkSize);
    const cz = chunkIndexOf(z, chunkSize);

    const now = performance.now();
    if (Number.isFinite(motion.lastX)) {
      const dt = Math.max(1e-3, (now - motion.lastTime) / 1000);
      const blend = Math.min(1, dt * 4);
      motion.x += ((x - motion.lastX) / dt - motion.x) * blend;
      motion.z += ((z - motion.lastZ) / dt - motion.z) * blend;
    }
    motion.lastX = x;
    motion.lastZ = z;
    motion.lastTime = now;

    if (!lastCell || lastCell[0] !== cx || lastCell[1] !== cz || wantedVersion !== regionsVersion) {
      lastCell = [cx, cz];
      wantedVersion = regionsVersion;
      refreshWanted(cx, cz, x, z);
    }

    while (chunksInFlight < STREAMING.MAX_CHUNKS_IN_FLIGHT && dispatchNext()) {
      // keep dispatching
    }

    const uploadStarted = performance.now();
    let uploads = 0;
    while (
      uploadQueue.length > 0 &&
      (boot || uploads === 0 || performance.now() - uploadStarted < STREAMING.UPLOAD_BUDGET_MS)
    ) {
      uploadChunk(uploadQueue.shift() as BuiltChunk);
      uploads += 1;
    }

    // The ground under the player gets its colliders before anything else.
    const budget = { adds: boot ? Infinity : STREAMING.MAX_PHYSICS_ADDS_PER_FRAME };
    syncPhysics(chunkKey(cx, cz), true, budget);

    stats.ready = 0;
    stats.loading = 0;
    stats.withPhysics = 0;
    stats.triangles = 0;
    stats.buildings = 0;

    for (const record of chunks.values()) {
      if (record.state === 'ready') {
        const [kx, kz] = parseChunkKey(record.key);
        syncPhysics(record.key, chunkDistance(kx, kz, cx, cz) <= STREAMING.PHYSICS_RADIUS, budget);
        stats.ready += 1;
        stats.triangles += record.triangles ?? 0;
        stats.buildings += record.meta?.length ?? 0;
        if (record.hasPhysics) stats.withPhysics += 1;
      } else if (record.state !== 'failed') {
        stats.loading += 1;
      }
    }

    // Snapped to a coarse grid: the plane is flat and uniform, moving it in
    // small steps would only cost matrix updates.
    if (border) outside.position.set(Math.round(x / 64) * 64, -0.05, Math.round(z / 64) * 64);
  };

  /**
   * True once the chunk under a point is ready: used to hold the player at spawn
   * until there is ground and walls to collide with.
   */
  const isReadyAt = (x: number, z: number): boolean => {
    const cx = chunkIndexOf(x, chunkSize);
    const cz = chunkIndexOf(z, chunkSize);
    const location = locate(cx, cz);
    if (location === undefined) return false;
    return location === null || chunks.get(chunkKey(cx, cz))?.state === 'ready';
  };

  /**
   * Ground height at a point, on the triangles that are drawn and collided
   * with. 0 in flat worlds; null while the chunk there is not loaded yet.
   */
  const heightAt = (x: number, z: number): number | null => {
    const record = chunks.get(chunkKey(chunkIndexOf(x, chunkSize), chunkIndexOf(z, chunkSize)));
    if (!record || record.state !== 'ready') return manifest.terrain ? null : 0;
    return record.terrain ? terrainHeightAt(record.terrain, x, z) : 0;
  };

  /**
   * Whether a point is inside the world's border (always, without one).
   */
  const isInWorld = (x: number, z: number): boolean => (border ? border.contains(x, z) : true);

  /**
   * How many of the chunks within `radius` of a point are ready, and how many
   * the pipeline actually produced there. Used by the boot sequence.
   * @returns known: false while
   *   a region table in the area is still loading (total is not final yet)
   */
  const areaProgress = (x: number, z: number, radius: number): { ready: number, total: number, known: boolean } => {
    const cx = chunkIndexOf(x, chunkSize);
    const cz = chunkIndexOf(z, chunkSize);
    let ready = 0;
    let total = 0;
    let known = true;

    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dz = -radius; dz <= radius; dz += 1) {
        const location = locate(cx + dx, cz + dz);
        if (location === undefined) known = false;
        if (!location) continue;
        total += 1;
        if (chunks.get(chunkKey(cx + dx, cz + dz))?.state === 'ready') ready += 1;
      }
    }
    return { ready, total, known };
  };

  /**
   * Meshes a raycaster can hit, for building picking.
   */
  const pickables = (): THREE.Mesh[] => {
    const meshes = [];
    for (const record of chunks.values()) {
      for (const tile of record.tiles ?? []) meshes.push(tile.full);
    }
    return meshes;
  };

  /**
   * Resolves a raycast hit into the real cartographic feature behind it.
   */
  const featureAt = (hit: THREE.Intersection): BuildingMeta | null => {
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
   */
  const forEachFootprintChunk = (x: number, z: number, visit: (record: FootprintChunk) => boolean | void): void => {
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
          if (record?.state === 'ready' && record.footprints && record.meta) cache.records.push(record as FootprintChunk);
        }
      }
    }
    for (const record of cache.records) if (visit(record)) return;
  };

  /**
   * Closest building to a point, for the looting prompt.
   * @param maxDistance meters from the facade
   */
  const buildingNear = (x: number, z: number, maxDistance: number): { meta: BuildingMeta; distance: number } | null => {
    // Asserted: assigned inside the visitor, where narrowing cannot follow.
    let best = null as { meta: BuildingMeta; distance: number } | null;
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
   */
  const isInsideBuilding = (x: number, z: number, margin: number = 0): boolean => {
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
   * @param dt frame seconds
   * @param occluders meshes the camera ray hit
   */
  const updateOcclusion = (dt: number, occluders: Set<THREE.Object3D>) => {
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
   * @param viewSize camera frustum height, meters
   */
  const setDetail = (viewSize: number) => {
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
    for (const { worker } of workers) worker.terminate();
    scene.remove(outside);
    outside.geometry.dispose();
    outside.material.dispose();
    materials.dispose();
  };

  /**
   * Loaded chunks with their footprints, streets and areas, for the minimap.
   */
  const readyChunks = (): MinimapChunk[] =>
    [...chunks.values()]
      .filter((record) => record.state === 'ready')
      .map((record) => {
        const [cx, cz] = parseChunkKey(record.key);
        return { key: record.key, cx, cz, footprints: record.minimap, map: record.map };
      });

  return {
    update,
    stats,
    isReadyAt,
    isInWorld,
    heightAt,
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

export type ChunkManager = ReturnType<typeof createChunkManager>;
