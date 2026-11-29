/**
 * OSM (Overpass JSON with `out geom`) -> AFTERMAP intermediate features.
 *
 * Intermediate features still live in WGS84 degrees. Projection and chunking
 * happen later, in chunker.js, so this file only deals with semantics:
 * which OSM tags become a building, a road or an area, and with what height
 * or width.
 *
 * Multipolygon relations: member ways are stitched into closed rings (an
 * outer ring is often split across several ways), and each inner ring is
 * attached to the outer ring that contains it, so courtyards stay open.
 * Areas keep outer rings only: an island in a pond is not worth a hole.
 *
 * The game is a ground-level world, so anything that is not at street level
 * is dropped: tunnels, underground buildings, and roofs on pillars (petrol
 * station canopies, carports), which would otherwise become solid blocks.
 */

const BUILDING_KIND_BY_TAG = {
  house: 'residential',
  apartments: 'residential',
  residential: 'residential',
  detached: 'residential',
  terrace: 'residential',
  dormitory: 'residential',
  commercial: 'commercial',
  retail: 'commercial',
  office: 'commercial',
  hotel: 'commercial',
  supermarket: 'commercial',
  industrial: 'industrial',
  warehouse: 'industrial',
  factory: 'industrial',
  hangar: 'industrial',
  church: 'civic',
  cathedral: 'civic',
  chapel: 'civic',
  school: 'civic',
  university: 'civic',
  hospital: 'civic',
  civic: 'civic',
  government: 'civic',
  train_station: 'civic',
  public: 'civic',
  kindergarten: 'civic',
  college: 'civic',
  sports_hall: 'civic',
  semidetached_house: 'residential',
  farm: 'residential',
  // Small outbuildings: tools and junk, so they loot like industrial sites.
  garage: 'industrial',
  garages: 'industrial',
  shed: 'industrial',
  barn: 'industrial',
  farm_auxiliary: 'industrial',
  service: 'industrial',
  transformer_tower: 'industrial',
};

/** Single-storey unless tagged otherwise: OSM rarely gives their levels. */
const LOW_BUILDINGS = new Set([
  'garage',
  'garages',
  'shed',
  'barn',
  'farm_auxiliary',
  'service',
  'hut',
  'kiosk',
  'ruins',
  'greenhouse',
  'toilets',
]);

/** Not walls at street level: drawn as nothing rather than as solid blocks. */
const SKIPPED_BUILDINGS = new Set(['roof', 'carport', 'no', 'proposed', 'demolished']);

const ROAD_KIND_BY_TAG = {
  motorway: 'motorway',
  motorway_link: 'motorway',
  trunk: 'primary',
  trunk_link: 'primary',
  primary: 'primary',
  primary_link: 'primary',
  secondary: 'secondary',
  secondary_link: 'secondary',
  tertiary: 'tertiary',
  tertiary_link: 'tertiary',
  residential: 'residential',
  unclassified: 'residential',
  living_street: 'residential',
  service: 'service',
  pedestrian: 'footway',
  footway: 'footway',
  path: 'footway',
  steps: 'footway',
  cycleway: 'footway',
  bridleway: 'footway',
  track: 'service',
  busway: 'service',
};

/**
 * Parses OSM height-ish tags, which are famously messy ("12", "12 m", "12.5").
 * @param {string | undefined} raw
 * @returns {number | null}
 */
const parseMeters = (raw) => {
  if (!raw) return null;
  const value = Number.parseFloat(String(raw).replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? value : null;
};

/**
 * @param {Record<string, string>} tags
 * @returns {string}
 */
const buildingKindOf = (tags) =>
  BUILDING_KIND_BY_TAG[tags.building] ||
  BUILDING_KIND_BY_TAG[tags['building:use']] ||
  (tags.shop || tags.office ? 'commercial' : 'other');

/**
 * @param {Record<string, string>} tags
 * @param {object} buildingsConfig
 * @returns {{ height: number, minHeight: number, levels: number }}
 */
const buildingHeightOf = (tags, buildingsConfig) => {
  const kind = buildingKindOf(tags);
  const { metersPerLevel, defaultLevelsByKind } = buildingsConfig;

  const taggedLevels = parseMeters(tags['building:levels']);
  const defaultLevels = LOW_BUILDINGS.has(tags.building)
    ? 1
    : (defaultLevelsByKind[kind] ?? defaultLevelsByKind.other);
  const levels = taggedLevels ?? defaultLevels;
  const height = parseMeters(tags.height) ?? levels * metersPerLevel;
  const minHeight = parseMeters(tags.min_height) ?? 0;

  return { height: Math.max(height, 2.5), minHeight, levels: Math.round(levels) };
};

/**
 * @param {{ lat: number, lon: number }[] | undefined} geometry
 * @returns {[number, number][]}
 */
const toLatLonPath = (geometry) =>
  (geometry ?? []).filter((node) => node && Number.isFinite(node.lat)).map((node) => [node.lat, node.lon]);

/**
 * Closed rings come from OSM with a duplicated last node; drop it.
 * @param {[number, number][]} path
 * @returns {[number, number][]}
 */
const asRing = (path) => {
  if (path.length < 4) return [];
  const [firstLat, firstLon] = path[0];
  const [lastLat, lastLon] = path[path.length - 1];
  return firstLat === lastLat && firstLon === lastLon ? path.slice(0, -1) : path;
};

const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];

/**
 * Joins open ways end to end into closed rings. Overpass gives member ways in
 * any order and direction; their shared end nodes have identical coordinates.
 * Pieces that never close are dropped: a half ring is not a footprint.
 * @param {[number, number][][]} paths
 * @returns {[number, number][][]} closed rings, last node not repeated
 */
export const stitchRings = (paths) => {
  const rings = [];
  const open = [];
  for (const path of paths) {
    if (path.length < 2) continue;
    if (path.length >= 4 && samePoint(path[0], path[path.length - 1])) rings.push(path.slice(0, -1));
    else open.push(path.slice());
  }

  while (open.length > 0) {
    let current = open.pop();
    let grew = true;
    while (grew && !samePoint(current[0], current[current.length - 1])) {
      grew = false;
      const end = current[current.length - 1];
      for (let i = 0; i < open.length; i += 1) {
        const piece = open[i];
        if (samePoint(piece[0], end)) current = current.concat(piece.slice(1));
        else if (samePoint(piece[piece.length - 1], end)) current = current.concat(piece.slice(0, -1).reverse());
        else continue;
        open.splice(i, 1);
        grew = true;
        break;
      }
    }
    if (current.length >= 4 && samePoint(current[0], current[current.length - 1])) {
      rings.push(current.slice(0, -1));
    }
  }
  return rings;
};

/**
 * Even-odd point in polygon, in raw lat/lon (fine at city scale).
 * @param {[number, number]} point
 * @param {[number, number][]} ring
 * @returns {boolean}
 */
const insideRing = ([lat, lon], ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [latI, lonI] = ring[i];
    const [latJ, lonJ] = ring[j];
    if (lonI > lon !== lonJ > lon && lat < ((latJ - latI) * (lon - lonI)) / (lonJ - lonI) + latI) {
      inside = !inside;
    }
  }
  return inside;
};

/**
 * Footprints of one OSM element: each outer ring with the inner rings it holds.
 * @param {any} element
 * @returns {[number, number][][][]} list of [outer, ...holes]
 */
const polygonsOf = (element) => {
  if (element.type !== 'relation') {
    const ring = asRing(toLatLonPath(element.geometry));
    return ring.length >= 3 ? [[ring]] : [];
  }

  const members = element.members ?? [];
  const pathsWithRole = (role) =>
    members
      .filter((member) => member.geometry && (member.role === role || (role === 'outer' && member.role === '')))
      .map((member) => toLatLonPath(member.geometry));

  const outers = stitchRings(pathsWithRole('outer')).filter((ring) => ring.length >= 3);
  const inners = stitchRings(pathsWithRole('inner')).filter((ring) => ring.length >= 3);
  const polygons = outers.map((outer) => [outer]);
  for (const inner of inners) {
    const owner = polygons.find((polygon) => insideRing(inner[0], polygon[0]));
    if (owner) owner.push(inner);
  }
  return polygons;
};

/**
 * @param {Record<string, string>} tags
 * @returns {boolean}
 */
const isBelowStreet = (tags) =>
  Boolean(tags.tunnel && tags.tunnel !== 'no' && tags.tunnel !== 'building_passage') ||
  tags.location === 'underground' ||
  Number.parseFloat(tags.layer) < 0;

/**
 * @param {Record<string, string>} tags
 * @returns {'water' | 'green' | 'paved' | null}
 */
const areaKindOf = (tags) => {
  if (tags.natural === 'water' || tags.waterway === 'riverbank' || tags.landuse === 'reservoir') {
    return 'water';
  }
  if (
    tags.leisure === 'park' ||
    tags.leisure === 'garden' ||
    tags.landuse === 'grass' ||
    tags.landuse === 'forest' ||
    tags.natural === 'wood'
  ) {
    return 'green';
  }
  // Squares and pedestrian areas are drawn as polygons with highway=* area=yes.
  if (tags.amenity === 'parking' || tags.landuse === 'railway' || (tags.highway && tags.area === 'yes')) {
    return 'paved';
  }
  return null;
};

/**
 * Whether a way can become a building, a road or an area. Mirrors the Overpass
 * query (overpass.js), so a PBF extract and Overpass yield the same features.
 * `building:part` alone is left out, as Overpass leaves it out: the cadastre
 * import maps every storey block of a building as a part on top of its
 * outline, and drawing both doubles the triangles and makes them flicker.
 * @param {Record<string, string>} tags
 * @returns {boolean}
 */
export const isWantedWay = (tags) => Boolean(tags.building || tags.highway) || areaKindOf(tags) !== null;

/**
 * Multipolygon relations that can become buildings or areas.
 * @param {Record<string, string>} tags
 * @returns {boolean}
 */
export const isWantedRelation = (tags) =>
  tags.type === 'multipolygon' && (Boolean(tags.building) || areaKindOf(tags) !== null);

/**
 * Converts an Overpass JSON payload into intermediate features.
 * `elements` may be any iterable, so a PBF extract can stream them through.
 * @param {{ elements: Iterable<any> }} osmJson
 * @param {object} config world.config.json
 * @returns {{ buildings: any[], roads: any[], areas: any[] }}
 */
export const osmToFeatures = (osmJson, config) => {
  const buildings = [];
  const roads = [];
  const areas = [];

  for (const element of osmJson.elements ?? []) {
    const tags = element.tags ?? {};
    const baseId = `${element.type[0]}${element.id}`;
    // A relation can hold several separate footprints; each needs its own id,
    // because looting remembers emptied buildings by id.
    const idOf = (index) => (index === 0 ? baseId : `${baseId}-${index}`);

    if (isBelowStreet(tags)) continue;

    if (tags.building || tags['building:part']) {
      if (SKIPPED_BUILDINGS.has(tags.building)) continue;
      polygonsOf(element).forEach((rings, index) => {
        buildings.push({
          id: idOf(index),
          kind: buildingKindOf(tags),
          name: tags.name ?? null,
          ...buildingHeightOf(tags, config.buildings),
          rings,
        });
      });
      continue;
    }

    const areaKind = areaKindOf(tags);
    if (areaKind) {
      polygonsOf(element).forEach(([ring], index) => {
        areas.push({ id: idOf(index), kind: areaKind, ring });
      });
      continue;
    }

    if (tags.highway && element.type === 'way') {
      const kind = ROAD_KIND_BY_TAG[tags.highway];
      const path = toLatLonPath(element.geometry);
      if (!kind || path.length < 2) continue;
      roads.push({
        id: baseId,
        kind,
        width: parseMeters(tags.width) ?? config.roadWidths[kind],
        path,
      });
    }
  }

  return { buildings, roads, areas };
};
