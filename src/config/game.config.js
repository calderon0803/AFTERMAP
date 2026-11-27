/**
 * Runtime tuning for AFTERMAP.
 * Anything a designer or a profiler would want to change lives here, not inline.
 */

/** World streaming, in chunks around the player. */
export const STREAMING = {
  /** Chunks drawn around the player (Chebyshev radius). */
  LOAD_RADIUS: 3,
  /** Chunks kept in memory before being disposed. */
  UNLOAD_RADIUS: 5,
  /** Chunks with physics colliders. Physics cost must not grow with the world. */
  PHYSICS_RADIUS: 1,
  /** Parallel chunk downloads. */
  MAX_CONCURRENT_FETCHES: 4,
  /** Chunk meshes uploaded to the GPU per frame, to avoid hitches. */
  MAX_UPLOADS_PER_FRAME: 1,
  /** Web workers that turn chunk data into geometry. */
  WORKER_COUNT: 2,
};

/** Isometric camera. */
export const CAMERA = {
  /** True isometric pitch: atan(1 / sqrt(2)). */
  PITCH: Math.atan(1 / Math.SQRT2),
  /** Starting yaw, rotated in 90° steps with Q / E. */
  YAW: Math.PI / 4,
  /** Vertical size of the ortho frustum, in meters. */
  VIEW_SIZE: 72,
  MIN_VIEW_SIZE: 24,
  MAX_VIEW_SIZE: 320,
  ZOOM_STEP: 1.12,
  /** Distance from the target along the view direction. Ortho: only clipping depends on it. */
  DISTANCE: 400,
  /** Smoothing factors, per second. */
  FOLLOW_LAMBDA: 9,
  ROTATE_LAMBDA: 7,
  ZOOM_LAMBDA: 10,
};

/** Character movement. */
export const PLAYER = {
  WALK_SPEED: 4.2,
  RUN_SPEED: 8.4,
  ACCELERATION: 36,
  JUMP_SPEED: 5.6,
  GRAVITY: -19.6,
  RADIUS: 0.35,
  HEIGHT: 1.75,
  TURN_LAMBDA: 14,
};

/** Simulation. Fixed step: the server will run this exact rate. */
export const SIMULATION = {
  FIXED_STEP: 1 / 60,
  MAX_FRAME_TIME: 0.25,
};

/** Render quality. */
export const RENDER = {
  MAX_PIXEL_RATIO: 2,
  SHADOWS: true,
  SHADOW_MAP_SIZE: 2048,
  /** Half-size of the shadow ortho box around the player, in meters. */
  SHADOW_EXTENT: 115,
  FOG_NEAR_FACTOR: 0.5,
  FOG_FAR_FACTOR: 1.0,
};

/** Where the pipeline output is served from. */
export const WORLD_PATH = 'world';
