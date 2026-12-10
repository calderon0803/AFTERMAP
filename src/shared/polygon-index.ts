/**
 * Fast point-in-polygon for big outlines (a region's border: tens of thousands
 * of vertices). Shared by the pipeline, which tests every feature against the
 * border and each municipality, and the game, which asks whether a point is
 * on the governed municipality's land.
 *
 * Even-odd ray casting along +X, but only against the edges that cross the
 * point's horizontal band: edges are bucketed into bands of `bandSize` meters
 * of Z, so a query looks at a few hundred edges instead of all of them.
 * Rings may be outers or holes alike: even-odd handles both.
 */

export type PolygonIndex = {
  contains: (x: number, z: number) => boolean;
  bounds: { minX: number, minZ: number, maxX: number, maxZ: number };
};

/**
 * @param rings flat [x, z, ...] rings, last vertex not repeated
 * @param [bandSize] meters
 */
export const createPolygonIndex = (rings: number[][], bandSize: number = 64): PolygonIndex => {
  const bounds = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 2) {
      bounds.minX = Math.min(bounds.minX, ring[i]);
      bounds.maxX = Math.max(bounds.maxX, ring[i]);
      bounds.minZ = Math.min(bounds.minZ, ring[i + 1]);
      bounds.maxZ = Math.max(bounds.maxZ, ring[i + 1]);
    }
  }
  if (!Number.isFinite(bounds.minX)) return { contains: () => false, bounds };

  const bandCount = Math.max(1, Math.ceil((bounds.maxZ - bounds.minZ) / bandSize) + 1);
  const bandOf = (z: number): number => Math.min(bandCount - 1, Math.max(0, Math.floor((z - bounds.minZ) / bandSize)));

  // Edges as flat [x0, z0, x1, z1] per band.
  const bands: number[][] = Array.from({ length: bandCount }, () => []);
  for (const ring of rings) {
    const count = ring.length / 2;
    for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
      const x0 = ring[j * 2];
      const z0 = ring[j * 2 + 1];
      const x1 = ring[i * 2];
      const z1 = ring[i * 2 + 1];
      if (z0 === z1) continue; // horizontal edges never cross a horizontal ray
      const first = bandOf(Math.min(z0, z1));
      const last = bandOf(Math.max(z0, z1));
      for (let band = first; band <= last; band += 1) bands[band].push(x0, z0, x1, z1);
    }
  }
  const packed = bands.map((edges) => Float64Array.from(edges));

  return {
    bounds,
    contains: (x, z) => {
      if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) return false;
      const edges = packed[bandOf(z)];
      let inside = false;
      for (let e = 0; e < edges.length; e += 4) {
        const x0 = edges[e];
        const z0 = edges[e + 1];
        const x1 = edges[e + 2];
        const z1 = edges[e + 3];
        if (z0 > z !== z1 > z && x < ((x1 - x0) * (z - z0)) / (z1 - z0) + x0) inside = !inside;
      }
      return inside;
    },
  };
};
