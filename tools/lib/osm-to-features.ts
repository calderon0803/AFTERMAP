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

import type { FeatureArea, FeatureBuilding, FeatureLeisure, FeatureRoad, Features, GeomNode, LatLon, LeisureKind, OsmElement, Tags, WorldConfig } from './osm-types.ts';
import { yearOf } from './catastro.ts';

const BUILDING_KIND_BY_TAG: Tags = {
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

const ROAD_KIND_BY_TAG: Tags = {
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
 */
const parseMeters = (raw: string | undefined): number | null => {
  if (!raw) return null;
  const value = Number.parseFloat(String(raw).replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? value : null;
};

/**
 * Public service a building houses, from its OSM tags: what the town hall
 * counts as an existing facility. Null for ordinary buildings.
 */
const FACILITY_BY_AMENITY: Tags = {
  townhall: 'townhall',
  school: 'school',
  kindergarten: 'kindergarten',
  college: 'college',
  university: 'college',
  hospital: 'hospital',
  clinic: 'health',
  doctors: 'health',
  library: 'library',
  police: 'police',
  fire_station: 'fire_station',
  community_centre: 'civic_centre',
  social_centre: 'civic_centre',
  social_facility: 'social',
  arts_centre: 'culture',
  theatre: 'culture',
  marketplace: 'market',
  place_of_worship: 'worship',
};

const FACILITY_BY_BUILDING: Tags = {
  school: 'school',
  kindergarten: 'kindergarten',
  college: 'college',
  university: 'college',
  hospital: 'hospital',
  church: 'worship',
  chapel: 'worship',
  cathedral: 'worship',
  sports_hall: 'sports',
  sports_centre: 'sports',
  train_station: 'station',
  fire_station: 'fire_station',
  government: 'government',
};

const facilityOf = (tags: Tags): string | null =>
  FACILITY_BY_AMENITY[tags.amenity] ??
  (tags.leisure === 'sports_centre' || tags.leisure === 'sports_hall' || tags.leisure === 'swimming_pool' ? 'sports' : null) ??
  FACILITY_BY_BUILDING[tags.building] ??
  null;

const buildingKindOf = (tags: Tags): string =>
  BUILDING_KIND_BY_TAG[tags.building] ||
  BUILDING_KIND_BY_TAG[tags['building:use']] ||
  (tags.shop || tags.office ? 'commercial' : 'other');

const buildingHeightOf = (tags: Tags, buildingsConfig: WorldConfig['buildings']): { height: number, minHeight: number, levels: number } => {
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

const toLatLonPath = (geometry: GeomNode[] | undefined): LatLon[] =>
  (geometry ?? [])
    .filter((node): node is { lat: number; lon: number } => node !== null && Number.isFinite(node.lat))
    .map((node): LatLon => [node.lat, node.lon]);

/**
 * Closed rings come from OSM with a duplicated last node; drop it.
 */
const asRing = (path: LatLon[]): LatLon[] => {
  if (path.length < 4) return [];
  const [firstLat, firstLon] = path[0];
  const [lastLat, lastLon] = path[path.length - 1];
  return firstLat === lastLat && firstLon === lastLon ? path.slice(0, -1) : path;
};

const samePoint = (a: LatLon, b: LatLon): boolean => a[0] === b[0] && a[1] === b[1];

/**
 * Joins open ways end to end into closed rings. Overpass gives member ways in
 * any order and direction; their shared end nodes have identical coordinates.
 * Pieces that never close are dropped: a half ring is not a footprint.
 * @returns closed rings, last node not repeated
 */
export const stitchRings = (paths: LatLon[][]): LatLon[][] => {
  const rings: LatLon[][] = [];
  const open: LatLon[][] = [];
  for (const path of paths) {
    if (path.length < 2) continue;
    if (path.length >= 4 && samePoint(path[0], path[path.length - 1])) rings.push(path.slice(0, -1));
    else open.push(path.slice());
  }

  while (open.length > 0) {
    let current = open.pop() as LatLon[];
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
 */
const insideRing = ([lat, lon]: LatLon, ring: LatLon[]): boolean => {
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
 * @returns list of [outer, ...holes]
 */
const polygonsOf = (element: OsmElement): LatLon[][][] => {
  if (element.type !== 'relation') {
    const ring = asRing(toLatLonPath(element.geometry));
    return ring.length >= 3 ? [[ring]] : [];
  }

  const members = element.members ?? [];
  const pathsWithRole = (role: string): LatLon[][] =>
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
 * Railways with track on the ground, drawn as a road of kind 'rail'. Lines
 * that are gone (abandoned, razed) or not built yet (construction, proposed)
 * have no rails; tunnels are dropped with everything below the street.
 */
/** Ballast bed of one track, meters, when the config has no width for 'rail'. */
const RAIL_WIDTH = 4;

const RAILWAYS = new Set(['rail', 'narrow_gauge', 'light_rail', 'tram', 'preserved', 'disused']);

const isBelowStreet = (tags: Tags): boolean =>
  Boolean(tags.tunnel && tags.tunnel !== 'no' && tags.tunnel !== 'building_passage') ||
  tags.location === 'underground' ||
  Number.parseFloat(tags.layer) < 0;

const areaKindOf = (tags: Tags): 'water' | 'green' | 'paved' | null => {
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
 * Open-air leisure the census keeps, from OSM's leisure tag. Pitches indoors
 * (inside a sports hall the census already counts) and private gardens are
 * left out; who may use the rest is settled with the census.
 */
export const leisureKindOf = (tags: Tags): LeisureKind | null => {
  const { leisure } = tags;
  if (!leisure || tags.indoor === 'yes' || tags.covered === 'yes') return null;
  if (leisure === 'playground') return 'playground';
  if (leisure === 'skatepark' || (leisure === 'pitch' && /skateboard/.test(tags.sport ?? ''))) return 'skatepark';
  if (leisure === 'pitch') return 'pitch';
  if (leisure === 'fitness_station' || leisure === 'outdoor_fitness') return 'fitness';
  if (leisure === 'track' && /athletics|running/.test(tags.sport ?? '')) return 'track';
  if (leisure === 'park') return 'park';
  return null;
};

/** Grounds of a school, college or kindergarten (the area around its buildings). */
const isSchoolGrounds = (tags: Tags): boolean =>
  !tags.building && (tags.amenity === 'school' || tags.amenity === 'kindergarten' || tags.amenity === 'college');

/** Ground drawn under a pitch or a playground, so the map shows them. */
const LEISURE_AREA: Partial<Record<LeisureKind, string>> = {
  pitch: 'pitch',
  skatepark: 'pitch',
  track: 'pitch',
  playground: 'playground',
};

/** Nodes that are places of their own: a playground or an exercise station mapped as a point. */
export const isWantedNode = (tags: Tags): boolean => leisureKindOf(tags) !== null;

/**
 * Whether a way can become a building, a road or an area. Mirrors the Overpass
 * query (overpass.js), so a PBF extract and Overpass yield the same features.
 * `building:part` alone is left out, as Overpass leaves it out: the cadastre
 * import maps every storey block of a building as a part on top of its
 * outline, and drawing both doubles the triangles and makes them flicker.
 */
export const isWantedWay = (tags: Tags): boolean =>
  Boolean(tags.building || tags.highway) || RAILWAYS.has(tags.railway) || areaKindOf(tags) !== null ||
  leisureKindOf(tags) !== null || isSchoolGrounds(tags);

/**
 * Multipolygon relations that can become buildings or areas.
 */
export const isWantedRelation = (tags: Tags): boolean =>
  tags.type === 'multipolygon' &&
  (Boolean(tags.building) || areaKindOf(tags) !== null || leisureKindOf(tags) !== null || isSchoolGrounds(tags));

/**
 * Converts an Overpass JSON payload into intermediate features.
 * `elements` may be any iterable, so a PBF extract can stream them through.
 * @param config world.config.json
 */
export const osmToFeatures = (osmJson: { elements: Iterable<OsmElement> }, config: WorldConfig): Features => {
  const buildings: FeatureBuilding[] = [];
  const roads: FeatureRoad[] = [];
  const areas: FeatureArea[] = [];
  const leisure: FeatureLeisure[] = [];
  const schoolGrounds: LatLon[][] = [];

  for (const element of osmJson.elements ?? []) {
    const tags: Tags = element.tags ?? {};
    const baseId = `${element.type[0]}${element.id}`;
    // A relation can hold several separate footprints; each needs its own id,
    // because looting remembers emptied buildings by id.
    const idOf = (index: number): string => (index === 0 ? baseId : `${baseId}-${index}`);

    if (isBelowStreet(tags)) continue;

    if (element.type === 'node') {
      const kind = leisureKindOf(tags);
      if (kind && Number.isFinite(element.lat) && Number.isFinite(element.lon)) {
        leisure.push({ id: baseId, kind, sport: tags.sport ?? null, name: tags.name ?? null, access: tags.access ?? null, ring: null, point: [element.lat as number, element.lon as number] });
      }
      continue;
    }

    if (!tags.building && isSchoolGrounds(tags)) {
      for (const [ring] of polygonsOf(element)) schoolGrounds.push(ring);
      continue;
    }

    const leisureKind = tags.building || tags['building:part'] ? null : leisureKindOf(tags);
    if (leisureKind) {
      polygonsOf(element).forEach(([ring], index) => {
        leisure.push({ id: idOf(index), kind: leisureKind, sport: tags.sport ?? null, name: tags.name ?? null, access: tags.access ?? null, ring, point: null });
        const drawn = LEISURE_AREA[leisureKind];
        if (drawn) areas.push({ id: idOf(index), kind: drawn, ring });
      });
      // A park is also green ground, drawn below.
      if (leisureKind !== 'park') continue;
    }

    if (tags.building || tags['building:part']) {
      if (SKIPPED_BUILDINGS.has(tags.building)) continue;
      polygonsOf(element).forEach((rings, index) => {
        buildings.push({
          id: idOf(index),
          kind: buildingKindOf(tags),
          name: tags.name ?? null,
          facility: facilityOf(tags),
          ...buildingHeightOf(tags, config.buildings),
          year: yearOf(tags.start_date ?? tags['building:start_date']),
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
      continue;
    }

    if (RAILWAYS.has(tags.railway) && element.type === 'way') {
      const path = toLatLonPath(element.geometry);
      if (path.length < 2) continue;
      // Each track is its own way: the width is its ballast bed, not the line's.
      roads.push({ id: baseId, kind: 'rail', width: config.roadWidths.rail ?? RAIL_WIDTH, path });
    }
  }

  return { buildings, roads, areas, leisure, schoolGrounds };
};
