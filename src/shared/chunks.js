/**
 * Chunk addressing, shared by the Node pipeline and the browser client.
 * A chunk is a square of `chunkSize` meters on the local ENU plane.
 */

/**
 * @param {number} meters world coordinate (x or z)
 * @param {number} chunkSize
 * @returns {number} chunk index on that axis
 */
export const chunkIndexOf = (meters, chunkSize) => Math.floor(meters / chunkSize);

/**
 * @param {number} cx
 * @param {number} cz
 * @returns {string} stable key used for files, maps and logs
 */
export const chunkKey = (cx, cz) => `${cx}_${cz}`;

/**
 * @param {string} key
 * @returns {[number, number]}
 */
export const parseChunkKey = (key) => {
  const [cx, cz] = key.split('_');
  return [Number(cx), Number(cz)];
};

/**
 * Chunk origin (its min corner) in world meters.
 * @param {number} cx
 * @param {number} cz
 * @param {number} chunkSize
 * @returns {[number, number]}
 */
export const chunkOrigin = (cx, cz, chunkSize) => [cx * chunkSize, cz * chunkSize];

/**
 * Chebyshev distance in chunks: the natural metric for a square load radius.
 * @param {number} ax
 * @param {number} az
 * @param {number} bx
 * @param {number} bz
 * @returns {number}
 */
export const chunkDistance = (ax, az, bx, bz) =>
  Math.max(Math.abs(ax - bx), Math.abs(az - bz));
