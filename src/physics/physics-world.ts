/**
 * Physics world (layer 3), built on Rapier.
 *
 * Only chunks near the player get colliders: physics cost follows the player,
 * not the size of the map. Buildings become wall-only static trimeshes, which
 * is all a ground-level character can touch.
 *
 * This module never imports Three.js on purpose: the same code must be able to
 * run in Node the day the server becomes authoritative.
 *
 * Floating origin. Rapier works in float32, whose resolution at 70 km from the
 * origin (the far end of Cantabria) is about 8 mm: a 7 cm step per tick gets
 * rounded to that grid and walking speed changed by up to 5% with direction.
 * So physics space is centred on a movable origin near the player, and
 * everything outside this module speaks world coordinates:
 *   - chunk trimeshes keep their vertices relative to the chunk's corner and
 *     sit at (corner - origin);
 *   - the ground slab is always centred on the origin;
 *   - rebase() moves the origin when the player gets far from it, shifting
 *     every body by the same amount;
 *   - toLocal() / toWorld() convert for whoever casts rays or places bodies.
 */

/**
 * Loaded on demand by initPhysics, so Rapier is its own bundle chunk
 * and its WASM a separate file the browser compiles while it downloads.
 */
/** Rapier's module: the bundler build and the -compat build expose the same API. */
type Rapier = typeof import('@dimforge/rapier3d');
export type RigidBody = import('@dimforge/rapier3d').RigidBody;
export type Collider = import('@dimforge/rapier3d').Collider;

let RAPIER: Rapier | null = null;

const GRAVITY = { x: 0, y: -19.6, z: 0 };
/** The slab follows the origin, so it only has to reach past REBASE_DISTANCE. */
const GROUND_HALF_SIZE = 20000;
const GROUND_THICKNESS = 2;
/** Meters from the origin before physics space is recentred on the player. */
const REBASE_DISTANCE = 1024;
/** Origin moves in whole steps of this, so rebased coordinates stay round. */
const REBASE_STEP = 256;

/**
 * Loads the Rapier WASM module. Must be awaited once before anything else.
 *
 * The browser uses Rapier's bundler build: it imports its .wasm as an ES module
 * (vite-plugin-wasm turns that into a streamed instantiation of a separate
 * file), so it is ready once imported. Node cannot load that build
 * (extensionless imports, a .wasm module), so Node code passes the -compat
 * build, same version, which inlines the WASM and needs init():
 *
 *   await initPhysics(() => import('@dimforge/rapier3d-compat'));
 *
 * @param [load] how to obtain the Rapier module
 */
export const initPhysics = async (load: () => Promise<any> = () => import('@dimforge/rapier3d')): Promise<void> => {
  const module = await load();
  const loaded = module.default ?? module;
  // Only the -compat build has init(): it decodes its inlined WASM.
  if (typeof loaded.init === 'function') await loaded.init();
  RAPIER = loaded as Rapier;
};

export const createPhysicsWorld = () => {
  if (!RAPIER) throw new Error('initPhysics() no se ha completado todavía');
  const R = RAPIER;
  const world = new R.World(GRAVITY);

  /** World position of physics space's (0, 0, 0). */
  const origin = { x: 0, z: 0 };

  // Flat terrain for now: one slab around the origin. A DEM would replace this
  // with one heightfield collider per chunk (see docs 01, §7.2).
  const groundBody = world.createRigidBody(
    R.RigidBodyDesc.fixed().setTranslation(0, -GROUND_THICKNESS, 0),
  );
  const groundCollider = world.createCollider(
    R.ColliderDesc.cuboid(GROUND_HALF_SIZE, GROUND_THICKNESS, GROUND_HALF_SIZE),
    groundBody,
  );

  /** Chunk key -> static body */
  const chunkBodies = new Map<string, { body: RigidBody; corner: { x: number; z: number }; groundHandle: number | null }>();
  /** Colliders of the relief: walked on, never collided with. */
  const terrainHandles = new Set<number>();

  return {
    RAPIER: R,
    world,

    /**
     * World -> physics space.
     */
    toLocal: (x: number, z: number): { x: number, z: number } => ({ x: x - origin.x, z: z - origin.z }),

    /**
     * Physics space -> world.
     */
    toWorld: (x: number, z: number): { x: number, z: number } => ({ x: x + origin.x, z: z + origin.z }),

    /**
     * Recentres physics space when a point (the player) is far from its
     * origin. Every body moves by the same amount, so nothing changes in the
     * world, only the numbers Rapier works with.
     * @param x world
     * @param z world
     * @returns whether the origin moved
     */
    rebase: (x: number, z: number): boolean => {
      const localX = x - origin.x;
      const localZ = z - origin.z;
      if (Math.abs(localX) < REBASE_DISTANCE && Math.abs(localZ) < REBASE_DISTANCE) return false;
      const dx = Math.round(localX / REBASE_STEP) * REBASE_STEP;
      const dz = Math.round(localZ / REBASE_STEP) * REBASE_STEP;
      origin.x += dx;
      origin.z += dz;
      world.forEachRigidBody((body: RigidBody) => {
        if (body.handle === groundBody.handle) return; // the slab stays centred on the origin
        const t = body.translation();
        const moved = { x: t.x - dx, y: t.y, z: t.z - dz };
        body.setTranslation(moved, false);
        // Kinematic bodies would otherwise travel back to their old target next step.
        if (body.isKinematic()) body.setNextKinematicTranslation(moved);
      });
      return true;
    },

    /**
     * @param vertices relative to `corner`
     * @param corner world position the vertices are relative to
     */
    addChunk: (
      key: string,
      vertices: Float32Array,
      indices: Uint32Array,
      corner: { x: number; z: number },
      ground?: { vertices: Float32Array; indices: Uint32Array },
    ) => {
      if (chunkBodies.has(key) || (indices.length === 0 && !ground)) return;
      const body = world.createRigidBody(
        R.RigidBodyDesc.fixed().setTranslation(corner.x - origin.x, 0, corner.z - origin.z),
      );
      if (indices.length > 0) world.createCollider(R.ColliderDesc.trimesh(vertices, indices), body);
      // The relief: terrain, so the character controller ignores it and the
      // floor ray stands on it (see character.ts).
      const groundHandle = ground
        ? world.createCollider(R.ColliderDesc.trimesh(ground.vertices, ground.indices), body).handle
        : null;
      if (groundHandle !== null) terrainHandles.add(groundHandle);
      chunkBodies.set(key, { body, corner, groundHandle });
    },

    removeChunk: (key: string) => {
      const entry = chunkBodies.get(key);
      if (!entry) return;
      if (entry.groundHandle !== null) terrainHandles.delete(entry.groundHandle);
      world.removeRigidBody(entry.body);
      chunkBodies.delete(key);
    },

    step: () => world.step(),

    /**
     * Whether a collider is terrain (walked on, found by ray) rather than an
     * obstacle (collided with). The character controller ignores terrain.
     */
    isTerrain: (collider: { handle: number }): boolean =>
      collider.handle === groundCollider.handle || terrainHandles.has(collider.handle),

    colliderCount: () => world.colliders.len(),

    dispose: () => {
      chunkBodies.clear();
      world.free();
    },
  };
};

export type PhysicsWorld = ReturnType<typeof createPhysicsWorld>;
