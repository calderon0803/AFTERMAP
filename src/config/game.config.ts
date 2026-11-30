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
  /** Chunks requested and not yet built, all workers together. */
  MAX_CHUNKS_IN_FLIGHT: 12,
  /**
   * Neighbours in the same row of a region pack sit next to each other in the
   * file: up to this many travel in one HTTP request.
   */
  MAX_CHUNKS_PER_REQUEST: 6,
  /** Milliseconds per frame for GPU uploads; at least one chunk always goes. */
  UPLOAD_BUDGET_MS: 3,
  /** Physics trimeshes built per frame: each one costs a millisecond or two. */
  MAX_PHYSICS_ADDS_PER_FRAME: 1,
  /** Web workers that fetch, inflate and build chunks: cores minus two, within these bounds. */
  MIN_WORKERS: 2,
  MAX_WORKERS: 4,
  /**
   * How much the walking direction weighs when ordering downloads: chunks ahead
   * of the player come before the ones behind at the same distance.
   */
  AHEAD_BIAS: 0.4,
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

/** The crewmate the player drives. */
export const AVATAR = {
  BODY_COLOR: 0xd2762f,
  VISOR_COLOR: 0xa9dced,
  LEG_COLOR: 0xa85a22,
};

/** Survival state. */
export const SURVIVAL = {
  MAX_HEALTH: 100,
  /**
   * Health regained per second while resting at the shelter (times its level's
   * `regen`), once nothing has hurt the player for REGEN_DELAY seconds. Out in
   * the open health never comes back by itself: only bandages restore it.
   */
  REGEN_PER_SECOND: 1.2,
  REGEN_DELAY: 9,
  RESPAWN_DELAY: 3,
};

/** Hunger and thirst, both 0..MAX where MAX is sated. */
export const NEEDS = {
  MAX: 100,
  /** Full to empty in 20 minutes of walking around. */
  HUNGER_PER_SECOND: 100 / (20 * 60),
  /** Full to empty in 12 minutes: water is the tighter loop. */
  THIRST_PER_SECOND: 100 / (12 * 60),
  /** Running burns through both faster. */
  RUN_MULTIPLIER: 1.6,
  /**
   * An empty need hurts like poison in Pokémon: a fixed bite of 1/16 of full
   * health on a slow beat, not a steady bleed. Each empty need bites once per
   * POISON_INTERVAL seconds: one alone takes 4 minutes to kill, both 2.
   */
  POISON_DAMAGE: SURVIVAL.MAX_HEALTH / 16,
  POISON_INTERVAL: 15,
  /** Resting at the shelter only heals while both needs are above this. */
  REGEN_THRESHOLD: 25,
  /** First warning in the log. */
  WARN_AT: 25,
  FOOD_RESTORES: 35,
  WATER_RESTORES: 40,
  /** Needs never come back from a respawn below this. */
  RESPAWN_LEVEL: 60,
};

/**
 * A searched building the player has fortified, and its upgrades.
 *
 * Each level costs materials and improves everything: the radius no zombie
 * spawns in, how fast health comes back and needs drain at home, and how much
 * the barricade takes. The barricade is a palisade around the door: while it
 * stands, zombies cannot get in and hit it instead of the player; broken, the
 * shelter loses its protection until it is repaired. Level 3 adds a generator
 * that burns fuel; without fuel it works as level 2.
 */
export const SHELTER = {
  /** Scrap spent boarding it up (level 1). */
  SCRAP_COST: 5,
  /** Distance from the door that counts as being home (bonuses, chest). */
  HOME_RADIUS: 10,
  /** Radius of the palisade around the door: inside it, zombies cannot reach the player. */
  BARRIER_RADIUS: 6,
  LEVELS: [
    { name: 'Tapiado', scrap: 5, fuel: 0, safeRadius: 35, regen: 2, needs: 0.7, barricade: 100, generator: false },
    { name: 'Reforzado', scrap: 10, fuel: 0, safeRadius: 50, regen: 3, needs: 0.5, barricade: 220, generator: false },
    { name: 'Con generador', scrap: 15, fuel: 2, safeRadius: 70, regen: 4, needs: 0.35, barricade: 350, generator: true },
  ],
  /** A repair: this much scrap restores this much barricade. */
  REPAIR_SCRAP: 1,
  REPAIR_POINTS: 30,
  /** What a zombie's blow takes off the barricade. */
  BARRICADE_DAMAGE: 12,
  /** Generator: seconds of power per can of fuel, and cans it holds. */
  FUEL_SECONDS: 300,
  GENERATOR_CANS: 4,
};

/** Progress kept in the browser between sessions. */
export const SAVE = {
  KEY_PREFIX: 'aftermap.save',
  /** Bump when the saved shape changes incompatibly; older saves are ignored. */
  VERSION: 1,
  /** Seconds of play between autosaves (also saved when the tab is hidden or closed). */
  INTERVAL: 10,
};

/** The infected. */
export const ZOMBIES = {
  /** Active zombies around the player. Cost is bounded by this, not by the map. */
  MAX_ALIVE: 14,
  /** Ring the horde is kept in, meters from the player. */
  SPAWN_MIN_DISTANCE: 34,
  SPAWN_MAX_DISTANCE: 72,
  DESPAWN_DISTANCE: 115,
  /** Refill rate: after clearing a street, a new one shows up every couple of seconds. */
  SPAWNS_PER_SECOND: 0.5,
  HEALTH: 60,
  WALK_SPEED: 1.5,
  CHASE_SPEED: 3.6,
  /** Sight range when the player is in the open, and how far noise carries. */
  SIGHT_RANGE: 26,
  NOISE_RANGE: 42,
  /** Once aggravated they keep coming for this long without seeing anything. */
  AGGRO_MEMORY: 8,
  ATTACK_RANGE: 1.35,
  ATTACK_DAMAGE: 9,
  ATTACK_INTERVAL: 1.1,
  RADIUS: 0.38,
  /** Seconds between the expensive AI steps (line of sight, retargeting). */
  THINK_INTERVAL: 0.25,
  /**
   * Tessellation of the zombie mesh relative to the player's. A zombie is a
   * couple of dozen pixels tall and there can be dozens of them, each drawn
   * twice (camera and shadows).
   */
  MESH_DETAIL: 0.55,
  BODY_COLOR: 0x5d7a46,
  VISOR_COLOR: 0x2f3a2a,
};

/** The map in the corner. */
export const MINIMAP = {
  /** Meters from the player to the map's edge: it shows twice this across. */
  RANGE: 110,
  /** Seconds between redraws. */
  REDRAW_INTERVAL: 0.2,
};

/** Bars floating over each zombie. */
export const HEALTH_BARS = {
  /** Size in meters when zoomed in... */
  WIDTH: 0.9,
  HEIGHT: 0.13,
  /** ...and the least they shrink to on screen, in CSS pixels, when zoomed out. */
  MIN_WIDTH_PX: 28,
  MIN_HEIGHT_PX: 5,
  /** Frame thickness in meters (never under one pixel). */
  BORDER: 0.02,
  /** Centre of the bar above the ground, meters, for a zombie of scale 1 (its head is at ~1.7). */
  OFFSET_Y: 2.05,
  FRAME_COLOR: 0x111111,
  TRACK_COLOR: 0x3a1414,
  HIGH_COLOR: 0x5fd35a,
  MID_COLOR: 0xe8c547,
  LOW_COLOR: 0xd9412e,
};

/**
 * What the player can carry, Resident Evil 2/3 style: a stack of an item
 * takes one slot, weapons take one or two (WEAPONS[].size), and belt pouches
 * add slots. What does not fit goes in the shelter's chest.
 */
export const BACKPACK = {
  /** Slots at the start. */
  SLOTS: 8,
  /** Each belt pouch found adds this many, up to MAX_SLOTS. */
  POUCH_SLOTS: 2,
  MAX_SLOTS: 20,
  /** Most of an item one slot holds. */
  STACK: { food: 4, water: 4, bandage: 4, scrap: 10, fuel: 2, ammo: 30 } as Record<string, number>,
  /** For items missing above. */
  DEFAULT_STACK: 5,
  /** Seconds to pick up what did not fit when a building was searched. */
  PICKUP_SECONDS: 2,
};

/** Looting. */
export const LOOT = {
  /** How close to a facade the player has to be. */
  REACH: 4.5,
  /** Base seconds, plus floor area and height. Bigger building, longer search. */
  BASE_SECONDS: 5,
  SECONDS_PER_SQUARE_METER: 0.022,
  SECONDS_PER_LEVEL: 0.9,
  MAX_SECONDS: 75,
  /** Moving cancels the search. */
  CANCEL_SPEED: 0.6,
  /**
   * The player starts with no weapon, so the Nth building searched always
   * holds a basic one (unless the player already owns it).
   */
  GUARANTEED_WEAPON_SEARCH: 3,
  GUARANTEED_WEAPON: 'crowbar',
};

/** Weapons and melee. */
export const COMBAT = {
  /** Degrees of the cone a shot or a swing covers. */
  SPREAD_DEGREES: 22,
  HIT_FLASH_SECONDS: 0.12,
};

/** Simulation. Fixed step: the server will run this exact rate. */
export const SIMULATION = {
  FIXED_STEP: 1 / 60,
  MAX_FRAME_TIME: 0.25,
  /**
   * Simulation steps one frame may run to catch up. Past this the game slows
   * down for a moment instead: catching up on a long frame makes the next frame
   * long too, and a hitch turns into a spiral of slow frames.
   */
  MAX_STEPS_PER_FRAME: 4,
};

/** Building tiles and level of detail (src/world/geometry-builder.js). */
export const BUILDING_LOD = {
  /**
   * Side of a building tile, in meters (a divisor of the chunk size). Culling
   * works per tile: a chunk is much bigger than the view or the shadow box.
   */
  TILE_SIZE: 64,
  /** Douglas-Peucker tolerance of the simplified footprints, in meters. */
  SIMPLIFY_TOLERANCE: 1,
  /**
   * The isometric camera shows everything at the same scale, so detail follows
   * the zoom, not the distance: the simplified meshes are drawn from this
   * view size (meters of frustum height) up, and the full ones again below
   * SWITCH_BACK_VIEW_SIZE. The gap keeps a zoom that stops near the threshold
   * from flickering between both.
   */
  SWITCH_VIEW_SIZE: 150,
  SWITCH_BACK_VIEW_SIZE: 135,
};

/** Spatial index of building footprints (src/world/footprint-grid.js). */
export const FOOTPRINT_GRID = {
  /** Cell side in meters. Queries reach at most a few meters, so they touch 1-4 cells. */
  CELL_SIZE: 16,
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
  /**
   * Quality when the browser renders WebGL on the CPU (hardware acceleration
   * off: SwiftShader, WARP, llvmpipe). Every pixel then costs CPU time, so the
   * game drops what multiplies pixels: resolution, MSAA and the shadow pass.
   */
  SOFTWARE: {
    PIXEL_RATIO: 0.75,
    ANTIALIAS: false,
    SHADOWS: false,
  },
};

/** Where the pipeline output is served from. */
export const WORLD_PATH = 'world';
