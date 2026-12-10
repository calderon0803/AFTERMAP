/**
 * Runtime tuning for AFTERMAP, the municipal tycoon.
 * Anything a designer or a profiler would want to change lives here, not inline.
 */

/** World streaming, in chunks around the point the camera looks at. */
export const STREAMING = {
  /** Chunks drawn around the camera's focus (Chebyshev radius). */
  LOAD_RADIUS: 3,
  /** Chunks kept in memory before being disposed. */
  UNLOAD_RADIUS: 5,
  /** Chunks requested and not yet built, all workers together. */
  MAX_CHUNKS_IN_FLIGHT: 12,
  /**
   * Neighbours in the same row of a region pack sit next to each other in the
   * file: up to this many travel in one HTTP request.
   */
  MAX_CHUNKS_PER_REQUEST: 6,
  /** Milliseconds per frame for GPU uploads; at least one chunk always goes. */
  UPLOAD_BUDGET_MS: 3,
  /** Web workers that fetch, inflate and build chunks: cores minus two, within these bounds. */
  MIN_WORKERS: 2,
  MAX_WORKERS: 4,
  /**
   * How much the panning direction weighs when ordering downloads: chunks ahead
   * of the camera come before the ones behind at the same distance.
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
  VIEW_SIZE: 220,
  MIN_VIEW_SIZE: 30,
  /** Zoomed all the way out: a small town fits on screen, and the streaming radius still covers it. */
  MAX_VIEW_SIZE: 560,
  ZOOM_STEP: 1.12,
  /**
   * Distance from the target along the view direction. Ortho: only clipping
   * depends on it, and it must clear the mountains around a valley floor.
   */
  DISTANCE: 1500,
  /** Panning with the keys: screen heights per second, so it feels the same at any zoom. */
  PAN_SPEED: 0.9,
  /** Shift pans this much faster. */
  PAN_FAST: 2.5,
  /** The camera's focus stays within this many meters of the municipality's bounding box. */
  BOUNDS_MARGIN: 150,
  /** Smoothing factors, per second. */
  FOLLOW_LAMBDA: 9,
  ROTATE_LAMBDA: 7,
  ZOOM_LAMBDA: 10,
};

/** Progress kept in the browser between sessions. */
export const SAVE = {
  KEY_PREFIX: 'aftermap.save',
  /** Bump when the saved shape changes incompatibly; older saves are ignored. */
  VERSION: 3,
  /** Real seconds between autosaves (also saved when the tab is hidden or closed). */
  INTERVAL: 10,
};

/** The game calendar. */
export const TIME = {
  /** Taking office after the municipal elections of May 2027. */
  START_DATE: '2027-06-12',
  /** Game days per real second at ×1: a month in half a minute, a term in 24 minutes. */
  DAYS_PER_SECOND: 1,
  /** Speeds the player picks with 1, 2 and 3 (Space pauses). */
  SPEEDS: [1, 2, 4],
};

/**
 * Municipal finances (src/game/economy.ts), inspired by Spanish local
 * finance. Figures are yearly euros per inhabitant unless noted, in the range
 * of real Spanish town halls (~1,000 €/inhabitant of budget).
 */
export const ECONOMY = {
  /** Taxes the player sets in the fiscal by-laws; they take effect on 1 January. */
  TAXES: {
    /** IBI urbano, % of the cadastral value (legal range 0.4–1.1). */
    ibi: { min: 0.4, max: 1.1, step: 0.05, initial: 0.65 },
    /** IVTM coefficient over the state's minimum tariff (legal maximum 2). */
    ivtm: { min: 1, max: 2, step: 0.1, initial: 1.4 },
    /** IAE coefficient on business activity (legal range 0.4–3.8). */
    iae: { min: 0.4, max: 3.8, step: 0.1, initial: 1.5 },
    /** Waste and water fees, % of what those services cost. */
    fees: { min: 40, max: 120, step: 5, initial: 90 },
  },
  /** Cadastral value of housing per inhabitant, €. */
  HOUSING_VALUE_PER_RESIDENT: 35000,
  /** Cadastral value of shops, offices and industry per m² of floor, €. */
  BUSINESS_VALUE_PER_M2: 250,
  /**
   * Business floor per inhabitant counted, m²: at least this much (OSM misses
   * many shops), at most that much (OSM files garages and barns as industry).
   */
  BUSINESS_FLOOR_PER_RESIDENT: [8, 30],
  /** Vehicles per inhabitant and the state's minimum IVTM per vehicle, €. */
  VEHICLES_PER_RESIDENT: 0.5,
  IVTM_BASE: 60,
  /** IAE per m² of business floor at coefficient 1, €. */
  IAE_PER_M2: 0.5,
  /**
   * Capital gains tax, ICIO, fines, concessions and the like, per inhabitant:
   * set for each town so the budget it inherits closes with START_SURPLUS
   * (the law requires balanced budgets), within this range.
   */
  OTHER_INCOME: [20, 200],
  START_SURPLUS: 0.04,
  /** Participación en los tributos del Estado, by population. */
  STATE_SHARE: [
    { from: 0, perResident: 150 },
    { from: 5000, perResident: 165 },
    { from: 20000, perResident: 200 },
    { from: 50000, perResident: 225 },
    { from: 75000, perResident: 255 },
  ],
  /** Fondo de Cooperación Municipal del Gobierno de Cantabria. */
  REGIONAL_SHARE: 40,
  /**
   * Municipal services (Ley 7/1985, art. 26, plus the usual ones): from what
   * population the law requires them, yearly cost per inhabitant at normal
   * quality, whether they grow with how spread out the town is, and whether
   * the waste and water fees pay for them.
   */
  SERVICES: [
    { id: 'administration', from: 0, cost: 180, networked: false, fee: false },
    { id: 'lighting', from: 0, cost: 25, networked: true, fee: false },
    { id: 'cemetery', from: 0, cost: 4, networked: false, fee: false },
    { id: 'collection', from: 0, cost: 55, networked: true, fee: true },
    { id: 'cleaning', from: 0, cost: 35, networked: true, fee: false },
    { id: 'water', from: 0, cost: 50, networked: true, fee: true },
    { id: 'sewer', from: 0, cost: 25, networked: true, fee: true },
    { id: 'roads', from: 0, cost: 60, networked: true, fee: false },
    { id: 'culture', from: 0, cost: 40, networked: false, fee: false },
    { id: 'police', from: 5000, cost: 60, networked: false, fee: false },
    { id: 'parks', from: 5000, cost: 25, networked: false, fee: false },
    { id: 'library', from: 5000, cost: 12, networked: false, fee: false },
    { id: 'treatment', from: 5000, cost: 20, networked: false, fee: true },
    { id: 'social', from: 20000, cost: 50, networked: false, fee: false },
    { id: 'civil_protection', from: 20000, cost: 6, networked: false, fee: false },
    { id: 'fire', from: 20000, cost: 20, networked: false, fee: false },
    { id: 'sports', from: 20000, cost: 25, networked: false, fee: false },
    { id: 'transport', from: 50000, cost: 30, networked: true, fee: false },
    { id: 'environment', from: 50000, cost: 15, networked: false, fee: false },
  ],
  /** Cost multiplier per quality level: recortado, normal, excelente. */
  QUALITY_COST: [0.75, 1, 1.3],
  /**
   * Networked services (streets, lights, pipes) cost more per inhabitant in a
   * spread-out town: (reference density / density) ^ exponent, within a range.
   * Density in inhabitants per km² of the municipality.
   */
  DISPERSION_REFERENCE: 1000,
  DISPERSION_EXPONENT: 0.2,
  DISPERSION_RANGE: [0.9, 1.25],
  /**
   * Fixed yearly cost of running a town hall, on top of the per-inhabitant
   * one, €; villages below FULL_FROM inhabitants pay their share of it
   * (they pool secretaries and staff).
   */
  ADMINISTRATION_FIXED: { cost: 350000, fullFrom: 5000 },
  /** Share of the year's current income the town starts with in the bank, and owes. */
  START_CASH: 0.08,
  START_DEBT: 0.3,
  /** Loans: yearly interest, years to repay, legal limit as a share of current income. */
  LOAN_RATE: 0.035,
  LOAN_YEARS: 10,
  DEBT_LIMIT: 1.1,
  /** Yearly interest on a negative balance (a credit line at the bank). */
  OVERDRAFT_RATE: 0.06,
  /** Years closed in the red, one after another, before the region steps in. */
  BANKRUPT_YEARS: 2,
  /** Monthly population change at full attractiveness (+1) or repulsion (−1). */
  MAX_MONTHLY_GROWTH: 0.003,
};

/** The governed municipality as drawn in the world (src/world/territory-mask.ts). */
export const TERRITORY = {
  /** Longest side of the mask texture, pixels. */
  MAX_MASK_SIZE: 2048,
  /** Finest mask resolution: small municipalities do not need more. */
  MIN_METERS_PER_PIXEL: 2,
  /** Meters of "outside" around the municipality's bounding box. */
  MASK_MARGIN: 400,
  /** Brightness left outside the municipality. */
  OUTSIDE_DIM: 0.5,
  EDGE_COLOR: 0xf2c14e,
};

/** How the population is housed in the census buildings (src/game/municipality.ts). */
export const CENSUS = {
  /**
   * Least built floor per resident, m²: no home is packed tighter. Where OSM
   * maps too few homes for the official population, the rest live in
   * buildings the map does not have (Spain averages ~45 m² per resident).
   */
  MIN_FLOOR_PER_RESIDENT: 30,
  /** Most residents per home when the Catastro gives the homes of each building. */
  MAX_RESIDENTS_PER_DWELLING: 4,
  /** Below this share of residents housed in mapped buildings, the game warns. */
  LOW_COVERAGE: 0.9,
  /** Footprint below which an untagged building counts as a shed, not a home, m². */
  MIN_UNTAGGED_HOME: 40,
};

/** The map of the whole municipality in the corner. */
export const MINIMAP = {
  /** Seconds between redraws of the camera's footprint on it. */
  REDRAW_INTERVAL: 0.1,
};

/** Simulation: a fixed step, independent of the frame rate. */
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
  /**
   * Half-size of the shadow ortho box around the camera's focus, in meters,
   * up close. Zoomed out it grows with the view (SHADOW_EXTENT_PER_VIEW) in
   * steps, so the shadow map is not resampled on every frame of a zoom.
   */
  SHADOW_EXTENT: 115,
  SHADOW_EXTENT_PER_VIEW: 0.85,
  /** Largest half-size of the shadow box: past it, shadows would be too coarse. */
  MAX_SHADOW_EXTENT: 420,
  /** Fog, in multiples of how far the top edge of the view lies beyond the focus. */
  FOG_NEAR_FACTOR: 1.3,
  FOG_FAR_FACTOR: 2.6,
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
