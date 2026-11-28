/**
 * Physics world (layer 3), built on Rapier.
 *
 * Only chunks near the player get colliders: physics cost follows the player,
 * not the size of the map. Buildings become wall-only static trimeshes, which
 * is all a ground-level character can touch.
 *
 * This module never imports Three.js on purpose: the same code must be able to
 * run in Node the day the server becomes authoritative.
 */

/** @type {any} Loaded on demand by initPhysics so the WASM is its own bundle chunk. */
let RAPIER = null;

const GRAVITY = { x: 0, y: -19.6, z: 0 };
const GROUND_HALF_SIZE = 20000;
const GROUND_THICKNESS = 2;

/**
 * Loads the Rapier WASM module. Must be awaited once before anything else.
 * @returns {Promise<void>}
 */
export const initPhysics = async () => {
  const module = await import('@dimforge/rapier3d-compat');
  RAPIER = module.default ?? module;
  await RAPIER.init();
};

export const createPhysicsWorld = () => {
  if (!RAPIER) throw new Error('initPhysics() no se ha completado todavía');
  const world = new RAPIER.World(GRAVITY);

  // Flat terrain for now: a single huge slab. A DEM would replace this with one
  // heightfield collider per chunk (see docs 01, §7.2).
  const groundBody = world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(0, -GROUND_THICKNESS, 0),
  );
  const groundCollider = world.createCollider(
    RAPIER.ColliderDesc.cuboid(GROUND_HALF_SIZE, GROUND_THICKNESS, GROUND_HALF_SIZE),
    groundBody,
  );

  /** @type {Map<string, any>} chunk key -> static body */
  const chunkBodies = new Map();

  return {
    RAPIER,
    world,

    /**
     * @param {string} key
     * @param {Float32Array} vertices
     * @param {Uint32Array} indices
     */
    addChunk: (key, vertices, indices) => {
      if (chunkBodies.has(key) || indices.length === 0) return;
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      world.createCollider(RAPIER.ColliderDesc.trimesh(vertices, indices), body);
      chunkBodies.set(key, body);
    },

    /** @param {string} key */
    removeChunk: (key) => {
      const body = chunkBodies.get(key);
      if (!body) return;
      world.removeRigidBody(body);
      chunkBodies.delete(key);
    },

    step: () => world.step(),

    /**
     * Whether a collider is terrain (walked on, found by ray) rather than an
     * obstacle (collided with). The character controller ignores terrain.
     * @param {{ handle: number }} collider
     * @returns {boolean}
     */
    isTerrain: (collider) => collider.handle === groundCollider.handle,

    colliderCount: () => world.colliders.len(),

    dispose: () => {
      chunkBodies.clear();
      world.free();
    },
  };
};
