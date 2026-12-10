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
   * population the law requires them, yearly cost per inhabitant as the town
   * inherits them, whether they grow with how spread out the town is, and
   * whether the waste and water fees pay for them.
   *
   * The mayor runs each one with its levers, in real units. `ref` is what the
   * town inherits (and what the cost is for). Each lever drives `share` of the
   * cost in proportion (the rest is fixed: buildings, contracts) and `weight`
   * of the quality, with diminishing returns. `inverse` levers are better
   * lower (minutes between buses). An `investment` lever is bought once, at
   * € per inhabitant per unit raised, and cuts the running cost by `saving`
   * at 100 (LED street lamps cut the power bill).
   */
  SERVICES: [
    {
      id: 'administration', from: 0, cost: 180, networked: false, fee: false,
      levers: [
        { id: 'staff', name: 'Personal de oficinas', unit: 'por 1.000 hab.', ref: 3, min: 1.5, max: 5, step: 0.1, share: 0.7, weight: 0.7, hint: 'Funcionarios de registro, licencias, padrón e intervención.' },
        { id: 'hours', name: 'Atención al público', unit: 'h/semana', ref: 30, min: 15, max: 50, step: 1, share: 0.1, weight: 0.3, hint: 'Horas a la semana de las oficinas abiertas a los vecinos.' },
      ],
    },
    {
      id: 'lighting', from: 0, cost: 25, networked: true, fee: false,
      levers: [
        { id: 'hours', name: 'Farolas encendidas', unit: 'h/noche', ref: 11, min: 6, max: 12, step: 0.5, share: 0.6, weight: 0.9, hint: 'Apagar de madrugada ahorra luz, pero las calles quedan a oscuras.' },
        { id: 'led', name: 'Farolas LED', unit: '%', ref: 40, min: 0, max: 100, step: 5, share: 0, weight: 0.1, investment: 0.76, saving: 0.36, hint: 'Cambiar una farola cuesta unos 400 €; las LED gastan un 60 % menos de luz.' },
      ],
    },
    {
      id: 'cemetery', from: 0, cost: 4, networked: false, fee: false,
      levers: [{ id: 'hours', name: 'Horario de apertura', unit: 'h/semana', ref: 40, min: 15, max: 70, step: 5, share: 0.6, weight: 1, hint: 'Horas a la semana que el cementerio está abierto y atendido.' }],
    },
    {
      id: 'collection', from: 0, cost: 55, networked: true, fee: true,
      levers: [
        { id: 'days', name: 'Recogida de basura', unit: 'días/semana', ref: 6, min: 1, max: 7, step: 1, share: 0.7, weight: 0.65, hint: 'Con menos días los contenedores se llenan y la basura se queda en la calle.' },
        { id: 'bins', name: 'Contenedores', unit: 'por 100 hab.', ref: 2.5, min: 1, max: 5, step: 0.25, share: 0.2, weight: 0.35, hint: 'Más contenedores, más cerca de cada portal.' },
      ],
    },
    {
      id: 'cleaning', from: 0, cost: 35, networked: true, fee: false,
      levers: [
        { id: 'sweeping', name: 'Barrido de calles', unit: 'veces/semana', ref: 3, min: 1, max: 7, step: 0.5, share: 0.75, weight: 0.75, hint: 'Cada cuánto pasan las barredoras y los operarios por cada calle.' },
        { id: 'washing', name: 'Baldeo con agua', unit: 'veces/mes', ref: 2, min: 0, max: 8, step: 1, share: 0.15, weight: 0.25, hint: 'Limpieza a fondo con agua a presión.' },
      ],
    },
    {
      id: 'water', from: 0, cost: 50, networked: true, fee: true,
      levers: [
        { id: 'renewal', name: 'Renovación de tuberías', unit: '% de la red/año', ref: 1, min: 0, max: 3, step: 0.1, share: 0.3, weight: 0.5, hint: 'Una red vieja pierde agua y revienta. En España se renueva menos del 1 % al año.' },
        { id: 'response', name: 'Reparación de averías', unit: 'horas', ref: 24, min: 4, max: 72, step: 2, share: 0.2, weight: 0.5, inverse: true, hint: 'Tiempo hasta reparar una avería. Más rápido exige más brigadas de guardia.' },
      ],
    },
    {
      id: 'sewer', from: 0, cost: 25, networked: true, fee: true,
      levers: [{ id: 'cleaning', name: 'Limpieza de la red', unit: '% de km/año', ref: 30, min: 5, max: 100, step: 5, share: 0.5, weight: 1, hint: 'Una red sin limpiar se atasca y huele, y se inunda con las tormentas.' }],
    },
    {
      id: 'roads', from: 0, cost: 60, networked: true, fee: false,
      levers: [
        { id: 'paving', name: 'Asfaltado', unit: '% de calles/año', ref: 3, min: 0.5, max: 8, step: 0.5, share: 0.6, weight: 0.65, hint: 'Qué parte de las calles se reasfalta cada año.' },
        { id: 'potholes', name: 'Arreglo de baches', unit: 'días', ref: 30, min: 3, max: 90, step: 3, share: 0.15, weight: 0.35, inverse: true, hint: 'Lo que tarda en taparse un bache desde el aviso.' },
      ],
    },
    {
      id: 'culture', from: 0, cost: 40, networked: false, fee: false,
      levers: [{ id: 'events', name: 'Actividades y fiestas', unit: 'al año por 1.000 hab.', ref: 6, min: 1, max: 15, step: 0.5, share: 0.8, weight: 1, hint: 'Conciertos, teatro, fiestas patronales, ferias.' }],
    },
    {
      id: 'police', from: 5000, cost: 60, networked: false, fee: false,
      levers: [
        { id: 'officers', name: 'Agentes', unit: 'por 1.000 hab.', ref: 1.6, min: 0.5, max: 3.5, step: 0.1, share: 0.85, weight: 0.75, hint: 'Policías locales en plantilla.' },
        { id: 'night', name: 'Patrullas de noche', unit: 'noches/semana', ref: 5, min: 0, max: 7, step: 1, share: 0.1, weight: 0.25, hint: 'Noches a la semana con patrulla en la calle.' },
      ],
    },
    {
      id: 'parks', from: 5000, cost: 25, networked: false, fee: false,
      levers: [{ id: 'mowing', name: 'Mantenimiento de jardines', unit: 'pasadas/año', ref: 12, min: 3, max: 30, step: 1, share: 0.7, weight: 1, hint: 'Siegas, podas y riego de parques y jardines.' }],
    },
    {
      id: 'library', from: 5000, cost: 12, networked: false, fee: false,
      levers: [
        { id: 'hours', name: 'Horario de apertura', unit: 'h/semana', ref: 40, min: 15, max: 70, step: 5, share: 0.65, weight: 0.6, hint: 'Horas a la semana que abren las bibliotecas.' },
        { id: 'books', name: 'Libros nuevos', unit: 'al año por 1.000 hab.', ref: 100, min: 0, max: 400, step: 10, share: 0.2, weight: 0.4, hint: 'Compra de libros, revistas y películas.' },
      ],
    },
    {
      id: 'treatment', from: 5000, cost: 20, networked: false, fee: true,
      levers: [{ id: 'sorting', name: 'Recogida selectiva', unit: '% de la basura', ref: 20, min: 5, max: 70, step: 5, share: 0.4, weight: 1, hint: 'Lo que se separa para reciclar: papel, envases, vidrio, orgánico.' }],
    },
    {
      id: 'social', from: 20000, cost: 50, networked: false, fee: false,
      levers: [
        { id: 'workers', name: 'Trabajadores sociales', unit: 'por 10.000 hab.', ref: 3, min: 1, max: 6, step: 0.25, share: 0.55, weight: 0.55, hint: 'Atienden a familias, mayores y personas sin recursos.' },
        { id: 'homecare', name: 'Ayuda a domicilio', unit: 'h/mes por 1.000 hab.', ref: 300, min: 50, max: 800, step: 25, share: 0.4, weight: 0.45, hint: 'Horas de auxiliares en casa de mayores y dependientes.' },
      ],
    },
    {
      id: 'civil_protection', from: 20000, cost: 6, networked: false, fee: false,
      levers: [{ id: 'volunteers', name: 'Voluntarios', unit: 'por 10.000 hab.', ref: 10, min: 2, max: 30, step: 1, share: 0.6, weight: 1, hint: 'Equipo, formación y vehículos de la agrupación de voluntarios.' }],
    },
    {
      id: 'fire', from: 20000, cost: 20, networked: false, fee: false,
      levers: [{ id: 'arrival', name: 'Tiempo de llegada', unit: 'minutos', ref: 15, min: 8, max: 30, step: 1, share: 0.8, weight: 1, inverse: true, hint: 'Lo que tardan los bomberos en llegar. Menos exige más dotaciones y parques.' }],
    },
    {
      id: 'sports', from: 20000, cost: 25, networked: false, fee: false,
      levers: [
        { id: 'hours', name: 'Horario de instalaciones', unit: 'h/semana', ref: 70, min: 30, max: 100, step: 5, share: 0.5, weight: 0.6, hint: 'Horas a la semana que abren polideportivos y piscinas.' },
        { id: 'schools', name: 'Escuelas deportivas', unit: 'plazas por 1.000 hab.', ref: 40, min: 0, max: 100, step: 5, share: 0.3, weight: 0.4, hint: 'Plazas de deporte para niños y mayores.' },
      ],
    },
    {
      id: 'transport', from: 50000, cost: 30, networked: true, fee: false,
      levers: [
        { id: 'frequency', name: 'Frecuencia', unit: 'min entre autobuses', ref: 20, min: 8, max: 60, step: 1, share: 0.65, weight: 0.6, inverse: true, hint: 'Minutos de espera entre un autobús y el siguiente.' },
        { id: 'coverage', name: 'Paradas cerca', unit: '% de vecinos a 300 m', ref: 70, min: 30, max: 95, step: 5, share: 0.3, weight: 0.4, hint: 'Vecinos con una parada a menos de 300 metros de casa.' },
      ],
    },
    {
      id: 'environment', from: 50000, cost: 15, networked: false, fee: false,
      levers: [{ id: 'trees', name: 'Árboles plantados', unit: 'al año por 1.000 hab.', ref: 5, min: 0, max: 20, step: 1, share: 0.5, weight: 1, hint: 'Arbolado de calles y parques, y control de ruido y aire.' }],
    },
  ],
  /**
   * How a service's quality (0 abandoned, 0.5 as inherited, 1 the best)
   * follows its levers: the target is 0.5 + RESPONSE × ln(lever / ref),
   * weighted between levers; the quality moves towards it each month, FALL
   * of the gap when getting worse and RISE when getting better (a service
   * runs down in months and takes longer to recover).
   */
  SERVICE_QUALITY: {
    RESPONSE: 0.9,
    FALL: 0.12,
    RISE: 0.07,
    /** Complaints a month per 1,000 inhabitants at quality 0: COMPLAINTS × (1 − quality)². */
    COMPLAINTS: 2,
    /** Below this the town hall hears about it. */
    WARN_BELOW: 0.3,
  },
  /**
   * Letters in the complaints box (src/game/complaints.ts): a sample of the
   * complaints the register counts, so the player can read what goes wrong.
   */
  LETTERS: {
    /** Letters a month per complaint a month per 1,000 inhabitants (≈ 5 at quality 50 %). */
    PER_COMPLAINT_RATE: 0.5,
    MAX_PER_MONTH: 8,
    /**
     * Which service a letter is about: in proportion to (1 − quality)^FOCUS.
     * Above the complaints' own 2, so the service that fails fills the box.
     */
    FOCUS: 6,
    /** Letters kept in the box; the oldest go. */
    KEEP: 80,
    /** A named building this close (m) gives the letter its place ("cerca de..."). */
    NEAR_NAMED: 300,
  },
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

/**
 * What residents want near home (src/game/coverage.ts). A home is covered by a
 * category when one of its facilities lies within the radius: the census's own
 * (the schools and sports halls OSM tags) and the ones the town hall builds.
 * Weights say how much each one counts in a home's satisfaction.
 */
export const COVERAGE = {
  CATEGORIES: [
    { id: 'education', name: 'Educación', radius: 700, weight: 1, census: ['school', 'kindergarten', 'college'] },
    { id: 'health', name: 'Sanidad', radius: 1500, weight: 1, census: ['health', 'hospital'] },
    { id: 'sports', name: 'Deporte', radius: 1200, weight: 0.7, census: ['sports'] },
    { id: 'culture', name: 'Cultura', radius: 900, weight: 0.7, census: ['library', 'culture', 'civic_centre'] },
    { id: 'green', name: 'Zonas verdes', radius: 400, weight: 0.8, census: [] },
    { id: 'care', name: 'Mayores', radius: 2500, weight: 0.6, census: ['social'] },
    { id: 'safety', name: 'Seguridad', radius: 2500, weight: 0.6, census: ['police', 'fire_station'] },
    { id: 'recycling', name: 'Reciclaje', radius: 3000, weight: 0.4, census: [] },
    { id: 'parking', name: 'Aparcamiento', radius: 250, weight: 0.4, census: [] },
  ],
  /**
   * Attractiveness gained per point of satisfaction (0..1) above what the
   * mayor found when taking office: a town keeps its people as it is, and
   * grows as it gets better.
   */
  ATTRACTIVENESS_WEIGHT: 4,
  /** Pixels on the long side of the coverage layer laid on the map. */
  LAYER_SIZE: 1024,
};

/**
 * What the town hall can build (src/game/facilities.ts). Costs in euros, paid
 * month by month while the works last; upkeep in euros a year once open.
 *   size     footprint, meters (width × depth)
 *   levels   storeys; 0 for open ground (a park, a car park)
 *   shape    how it is drawn: a building, open ground, or an estate of sheds
 *   category the coverage it gives (COVERAGE.CATEGORIES), or null
 *   dwellings homes it adds, sold when the works end (`sale`)
 *   businessFloor floor for shops and industry it adds, plots sold when the works end
 */
export const FACILITIES = [
  { id: 'school', name: 'Colegio', icon: 'school', category: 'education', size: [60, 40], levels: 2, shape: 'building', cost: 4_500_000, months: 18, upkeep: 140_000, color: 0xd9a95b, hint: 'Educación infantil y primaria para los vecinos de alrededor.' },
  { id: 'sports', name: 'Polideportivo', icon: 'sports', category: 'sports', size: [48, 32], levels: 3, shape: 'building', cost: 3_000_000, months: 14, upkeep: 180_000, color: 0x8fb3c9, hint: 'Pabellón cubierto para clubes, colegios y vecinos.' },
  { id: 'library', name: 'Biblioteca', icon: 'library', category: 'culture', size: [28, 20], levels: 2, shape: 'building', cost: 1_400_000, months: 10, upkeep: 110_000, color: 0xc49a7a, hint: 'Préstamo, estudio y actividades culturales.' },
  { id: 'civic_centre', name: 'Centro cívico', icon: 'civic', category: 'culture', size: [30, 22], levels: 2, shape: 'building', cost: 1_100_000, months: 10, upkeep: 80_000, color: 0xd6b48a, hint: 'Salas para asociaciones, talleres y vecinos.' },
  { id: 'park', name: 'Parque', icon: 'park', category: 'green', size: [60, 50], levels: 0, shape: 'ground', cost: 450_000, months: 5, upkeep: 35_000, color: 0x6f8f4e, hint: 'Césped, árboles y juegos infantiles.' },
  { id: 'playground', name: 'Parque infantil', icon: 'playground', category: 'green', spot: 'playground', size: [24, 18], levels: 0, shape: 'ground', cost: 120_000, months: 3, upkeep: 8_000, color: 0xb59a6a, hint: 'Columpios, tobogán y suelo de caucho para los niños del barrio.' },
  { id: 'court', name: 'Pista polideportiva', icon: 'pitch', category: 'sports', spot: 'pitch', size: [44, 24], levels: 0, shape: 'ground', cost: 220_000, months: 4, upkeep: 10_000, color: 0x9a6a4e, hint: 'Fútbol sala, baloncesto y balonmano al aire libre.' },
  { id: 'skatepark', name: 'Skatepark', icon: 'skatepark', category: 'sports', spot: 'skatepark', size: [36, 28], levels: 0, shape: 'ground', cost: 300_000, months: 5, upkeep: 8_000, color: 0x9c9a94, hint: 'Rampas y bowl de hormigón: atrae a chavales de todo el pueblo.' },
  { id: 'care_home', name: 'Residencia de mayores', icon: 'care', category: 'care', size: [50, 24], levels: 3, shape: 'building', cost: 6_000_000, months: 20, upkeep: 200_000, color: 0xc9a3a0, hint: 'Plazas para mayores que ya no pueden vivir solos.' },
  { id: 'recycling', name: 'Punto limpio', icon: 'recycling', category: 'recycling', size: [50, 32], levels: 0, shape: 'ground', cost: 600_000, months: 6, upkeep: 70_000, color: 0x7d8a6a, hint: 'Muebles, escombros y residuos que no van al contenedor.' },
  { id: 'parking', name: 'Aparcamiento', icon: 'parking', category: 'parking', size: [50, 36], levels: 0, shape: 'ground', cost: 500_000, months: 5, upkeep: 15_000, color: 0x55585c, hint: 'Plazas en superficie para descongestionar las calles.' },
  { id: 'housing', name: 'Vivienda protegida', icon: 'residential', category: null, size: [40, 16], levels: 4, shape: 'building', cost: 5_000_000, months: 18, upkeep: 10_000, dwellings: 40, sale: 3_800_000, color: 0xb7a78a, hint: '40 pisos a precio tasado: se venden al acabar y traen vecinos nuevos.' },
  { id: 'industrial', name: 'Polígono industrial', icon: 'industrial', category: null, size: [160, 110], levels: 0, shape: 'estate', cost: 4_000_000, months: 16, upkeep: 25_000, businessFloor: 15_000, sale: 4_400_000, color: 0x8d7f6c, hint: 'Parcelas urbanizadas para empresas: al terminar se venden por algo más de lo que costaron, y luego pagan IAE e IBI.' },
] as const;

/**
 * The state of the buildings and what the town hall can do about it
 * (src/game/upgrades.ts). Ages come from the Catastro's year of construction:
 * years since it was built, or since it was last rehabilitated.
 */
export const CONDITION = {
  /** Up to this age a building is in good shape. */
  AGE_GOOD: 30,
  /** From this age it needs rehabilitation: the age of the compulsory building inspection (IEE). */
  AGE_POOR: 50,
  /** A home's condition goes from 1 at AGE_GOOD down to 0 at this age. */
  AGE_WORN: 80,
  /**
   * Attractiveness per point of the residents' average home condition gained
   * since taking office, as a share of COVERAGE.ATTRACTIVENESS_WEIGHT: an
   * ageing stock slowly drives people away, a rehabilitated one keeps them.
   */
  HOUSING_WEIGHT: 0.5,
  /** Reach of a municipal facility in poor condition: fewer people go to a run-down hall. */
  POOR_REACH: 0.8,
  /**
   * Public buildings the town hall owns and keeps, the only ones it can
   * improve (primary schools included: their upkeep is municipal). Health
   * centres, secondary schools or barracks belong to Cantabria or the State.
   */
  MUNICIPAL: ['townhall', 'school', 'kindergarten', 'library', 'sports', 'civic_centre', 'culture', 'social', 'market'],
  /** Facade and roof of a public building, € per m² built (scaffolding, insulation, new roof). */
  REHAB_PER_M2: 150,
  REHAB_MIN: 60_000,
  /** Months of works: a base plus one per 1,000 m² built, up to a ceiling. */
  REHAB_MONTHS: 4,
  REHAB_MONTHS_MAX: 12,
  /**
   * Heating and power a rehabilitated public building saves a year, € per m²
   * built (insulated walls and roof): a school of 3,000 m² saves ≈ 24 k€, so
   * the works pay for themselves in about twenty years.
   */
  REHAB_SAVING_PER_M2: 8,
  /**
   * Grants to rehabilitate private homes (an urban regeneration area): the
   * town hall's share per dwelling; the State and the owners pay the rest.
   */
  GRANT_PER_DWELLING: 4_000,
  GRANT_MONTHS: 12,
  /** Buildings at least this old qualify. */
  GRANT_AGE: 40,
  /** The area a neighbourhood programme covers around the chosen building, meters. */
  GRANT_RADIUS: 200,
  /** Dwellings of a home without the Catastro's figure: its residents over this. */
  RESIDENTS_PER_DWELLING: 2.5,
};

/**
 * Enlargements of a municipal facility, by the coverage it gives: once each.
 * `reach` multiplies its radius; `upkeep` is added every year once done.
 */
export const EXPANSIONS = [
  { category: 'education', name: 'Ampliación: aulas nuevas y comedor', hint: 'Más plazas: llegan alumnos de más lejos.', cost: 1_600_000, months: 12, upkeep: 45_000, reach: 1.4 },
  { category: 'sports', name: 'Ampliación: piscina cubierta y pistas', hint: 'Una piscina atrae a vecinos de todo el municipio.', cost: 2_400_000, months: 14, upkeep: 90_000, reach: 1.5 },
  { category: 'culture', name: 'Ampliación: sala de estudio y auditorio', hint: 'Estudio hasta tarde y actos para todo el barrio.', cost: 700_000, months: 8, upkeep: 30_000, reach: 1.4 },
  { category: 'care', name: 'Ampliación: centro de día', hint: 'Atención de día para mayores que siguen en su casa.', cost: 900_000, months: 8, upkeep: 60_000, reach: 1.4 },
  { category: 'green', name: 'Mejora: zona infantil, pista y fuentes', hint: 'Un parque con más usos atrae a familias de más lejos.', cost: 250_000, months: 4, upkeep: 15_000, reach: 1.4 },
] as const;

/**
 * Open-air leisure (src/game/upgrades.ts): the census's playgrounds, pitches,
 * skateparks, exercise stations, athletics tracks and parks, and the small
 * ones the town hall builds (FACILITIES with `spot`). Each gives coverage of
 * its category at its own radius, shorter than a hall's: a court serves its
 * neighbourhood, a sports centre the town. `upgrade` is what the town hall
 * can do to one, once: it reaches further and costs more upkeep.
 */
export const SPOTS = {
  playground: {
    name: 'Parque infantil', icon: 'playground', category: 'green', radius: 300,
    upgrade: { name: 'Renovar los juegos y poner suelo de caucho', hint: 'Juegos nuevos y seguros: vienen familias de más lejos.', cost: 90_000, months: 3, upkeep: 4_000, reach: 1.4 },
  },
  pitch: {
    name: 'Pista deportiva', icon: 'pitch', category: 'sports', radius: 500,
    upgrade: { name: 'Cubrir la pista', hint: 'Bajo techo se juega también cuando llueve, que en Cantabria es a menudo.', cost: 450_000, months: 6, upkeep: 10_000, reach: 1.5 },
  },
  skatepark: {
    name: 'Skatepark', icon: 'skatepark', category: 'sports', radius: 800,
    upgrade: { name: 'Ampliar el skatepark con un bowl', hint: 'Más rampas: vienen de todo el municipio.', cost: 180_000, months: 4, upkeep: 5_000, reach: 1.4 },
  },
  fitness: {
    name: 'Aparatos de gimnasia', icon: 'fitness', category: 'sports', radius: 300,
    upgrade: { name: 'Circuito completo de aparatos', hint: 'Más aparatos y un recorrido señalizado.', cost: 45_000, months: 2, upkeep: 3_000, reach: 1.5 },
  },
  track: {
    name: 'Pista de atletismo', icon: 'track', category: 'sports', radius: 1200,
    upgrade: { name: 'Iluminación y gradas', hint: 'Se puede entrenar al salir del trabajo.', cost: 400_000, months: 5, upkeep: 12_000, reach: 1.3 },
  },
  park: {
    name: 'Parque', icon: 'park', category: 'green', radius: 400,
    upgrade: { name: 'Mejora: zona infantil, pista y fuentes', hint: 'Un parque con más usos atrae a familias de más lejos.', cost: 250_000, months: 4, upkeep: 15_000, reach: 1.4 },
  },
} as const;

/**
 * Census parks by size: a garden square (under SMALL.AREA m²) serves its
 * street, a big park (over BIG.AREA, a city's main one) draws people from
 * further than SPOTS.park.radius.
 */
export const PARK_SIZES = { SMALL: { AREA: 3_000, RADIUS: 250 }, BIG: { AREA: 50_000, RADIUS: 700 } };

/** Placing works on the map (src/game/placement.ts). */
export const PLACEMENT = {
  /** Side of a cell of the chunks' occupancy map (buildings, roads, water), meters. */
  CELL: 2,
  /** Rise across a footprint, as a share of its longest side, above which it is too steep. */
  MAX_SLOPE: 0.12,
  /** Rise across any footprint above which the levelled platform would be a wall, meters. */
  MAX_RISE: 6,
  /** Rotation per press of R, degrees. */
  ROTATE_STEP: 15,
  /** Residents each new protected home brings. */
  RESIDENTS_PER_DWELLING: 2.3,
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
