/**
 * AFTERMAP geographic projection.
 *
 * Layer 2 (geography). This is the ONLY module where degrees and meters coexist.
 * Both the Node pipeline and the browser client import it, so they can never drift apart.
 *
 * Model: local tangent plane (ENU, East-North-Up) anchored to an origin.
 * Equirectangular approximation: exact at the origin, error grows with distance
 * (sub-meter up to a few tens of km).
 *
 * Game axis convention (Three.js, Y up, right-handed):
 *   +X = East, +Z = South, +Y = height. North is -Z.
 */

/** WGS84 mean earth radius, meters. */
export const EARTH_RADIUS = 6378137;

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

/**
 * @typedef {object} Projector
 * @property {number} originLat
 * @property {number} originLon
 * @property {number} metersPerDegLat
 * @property {number} metersPerDegLon
 * @property {(lat: number, lon: number) => [number, number]} toWorld degrees -> [x, z] meters
 * @property {(x: number, z: number) => [number, number]} toGeo [x, z] meters -> [lat, lon]
 */

/**
 * Builds a projector anchored to a geographic origin.
 * @param {number} originLat origin latitude, degrees
 * @param {number} originLon origin longitude, degrees
 * @returns {Projector}
 */
export const createProjector = (originLat, originLon) => {
  const metersPerDegLat = EARTH_RADIUS * DEG2RAD;
  const metersPerDegLon = EARTH_RADIUS * DEG2RAD * Math.cos(originLat * DEG2RAD);

  return {
    originLat,
    originLon,
    metersPerDegLat,
    metersPerDegLon,
    toWorld: (lat, lon) => [
      (lon - originLon) * metersPerDegLon,
      -(lat - originLat) * metersPerDegLat,
    ],
    toGeo: (x, z) => [originLat - z / metersPerDegLat, originLon + x / metersPerDegLon],
  };
};

/**
 * Human readable lat/lon for the HUD.
 * @param {number} lat
 * @param {number} lon
 * @returns {string}
 */
export const formatLatLon = (lat, lon) =>
  `${Math.abs(lat).toFixed(5)}° ${lat >= 0 ? 'N' : 'S'}  ${Math.abs(lon).toFixed(5)}° ${lon >= 0 ? 'E' : 'W'}`;
