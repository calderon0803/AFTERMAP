/**
 * OSM (Overpass JSON with `out geom`) -> AFTERMAP intermediate features.
 *
 * Intermediate features still live in WGS84 degrees. Projection and chunking
 * happen later, in chunker.js, so this file only deals with semantics:
 * which OSM tags become a building, a road or an area, and with what height
 * or width.
 *
 * Known simplification: multipolygon relations keep their outer rings only.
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
};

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
  const levels = taggedLevels ?? defaultLevelsByKind[kind] ?? defaultLevelsByKind.other;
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

/**
 * Converts an Overpass JSON payload into intermediate features.
 * @param {{ elements: any[] }} osmJson
 * @param {object} config world.config.json
 * @returns {{ buildings: any[], roads: any[], areas: any[] }}
 */
export const osmToFeatures = (osmJson, config) => {
  const buildings = [];
  const roads = [];
  const areas = [];

  for (const element of osmJson.elements ?? []) {
    const tags = element.tags ?? {};

    // Relations arrive as a list of member ways; keep outer rings only.
    const geometries =
      element.type === 'relation'
        ? (element.members ?? [])
            .filter((member) => member.role === 'outer' && member.geometry)
            .map((member) => member.geometry)
        : [element.geometry];

    for (const geometry of geometries) {
      const path = toLatLonPath(geometry);
      if (path.length < 2) continue;

      if (tags.building || tags['building:part']) {
        const ring = asRing(path);
        if (ring.length < 3) continue;
        buildings.push({
          id: `${element.type[0]}${element.id}`,
          kind: buildingKindOf(tags),
          name: tags.name ?? null,
          ...buildingHeightOf(tags, config.buildings),
          rings: [ring],
        });
        continue;
      }

      if (tags.highway) {
        const kind = ROAD_KIND_BY_TAG[tags.highway];
        if (!kind) continue;
        roads.push({
          id: `${element.type[0]}${element.id}`,
          kind,
          width: parseMeters(tags.width) ?? config.roadWidths[kind],
          path,
        });
        continue;
      }

      const areaKind =
        tags.natural === 'water' || tags.waterway || tags.landuse === 'reservoir'
          ? 'water'
          : tags.leisure === 'park' ||
              tags.leisure === 'garden' ||
              tags.landuse === 'grass' ||
              tags.landuse === 'forest' ||
              tags.natural === 'wood'
            ? 'green'
            : tags.amenity === 'parking' || tags.landuse === 'railway'
              ? 'paved'
              : null;

      if (areaKind) {
        const ring = asRing(path);
        if (ring.length >= 3) {
          areas.push({ id: `${element.type[0]}${element.id}`, kind: areaKind, ring });
        }
      }
    }
  }

  return { buildings, roads, areas };
};
