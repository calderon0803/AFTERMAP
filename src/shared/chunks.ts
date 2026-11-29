/**
 * Chunk addressing, shared by the Node pipeline and the browser client.
 * A chunk is a square of `chunkSize` meters on the local ENU plane.
 */

/**
 * @param meters world coordinate (x or z)
 * @returns chunk index on that axis
 */
export const chunkIndexOf = (meters: number, chunkSize: number): number => Math.floor(meters / chunkSize);

/**
 * @returns stable key used for files, maps and logs
 */
export const chunkKey = (cx: number, cz: number): string => `${cx}_${cz}`;

export const parseChunkKey = (key: string): [number, number] => {
  const [cx, cz] = key.split('_');
  return [Number(cx), Number(cz)];
};

/**
 * Chunk origin (its min corner) in world meters.
 */
export const chunkOrigin = (cx: number, cz: number, chunkSize: number): [number, number] => [cx * chunkSize, cz * chunkSize];

/**
 * Chebyshev distance in chunks: the natural metric for a square load radius.
 */
export const chunkDistance = (ax: number, az: number, bx: number, bz: number): number =>
  Math.max(Math.abs(ax - bx), Math.abs(az - bz));
