/**
 * Footprint simplification for the zoomed-out building LOD.
 *
 * Douglas-Peucker on a closed ring: a vertex survives only if it sticks out
 * more than `tolerance` meters from the simplified outline. OpenStreetMap
 * footprints carry many nearly collinear vertices (traced facades, curved
 * corners), so 1 m halves the triangles of a city while corners, which are
 * the extreme points, stay where they were.
 */

/**
 * Keeps the vertices of an open polyline that deviate more than `tolerance`.
 * @param flat [x, z, ...]
 * @param first vertex index
 * @param last vertex index (inclusive)
 * @param tolerance meters
 * @param keep marks kept vertex indices
 */
const markPolyline = (flat: number[], first: number, last: number, tolerance: number, keep: Uint8Array) => {
  const stack = [first, last];
  while (stack.length > 0) {
    // Pushed and popped in pairs, so both are there.
    const b = stack.pop() as number;
    const a = stack.pop() as number;
    const ax = flat[a * 2];
    const az = flat[a * 2 + 1];
    const dx = flat[b * 2] - ax;
    const dz = flat[b * 2 + 1] - az;
    const length = Math.hypot(dx, dz);

    let farthest = -1;
    let farthestDistance = tolerance;
    for (let i = a + 1; i < b; i += 1) {
      const px = flat[i * 2] - ax;
      const pz = flat[i * 2 + 1] - az;
      // Distance to the segment's line; to the point itself if the segment is degenerate.
      const distance = length > 1e-9 ? Math.abs(px * dz - pz * dx) / length : Math.hypot(px, pz);
      if (distance > farthestDistance) {
        farthestDistance = distance;
        farthest = i;
      }
    }
    if (farthest >= 0) {
      keep[farthest] = 1;
      stack.push(a, farthest, farthest, b);
    }
  }
};

/**
 * @param ring closed ring as flat [x, z, ...], without a repeated last vertex
 * @param tolerance meters
 * @returns the simplified ring, or the original when simplifying
 *   would leave fewer than 3 vertices
 */
export const simplifyRing = (ring: number[], tolerance: number): number[] => {
  const count = ring.length / 2;
  if (count <= 4) return ring;

  // A closed ring has no natural endpoints: anchor it at vertex 0 and at the
  // vertex farthest from it, then simplify both halves as polylines.
  let anchor = 0;
  let anchorDistance = -1;
  for (let i = 1; i < count; i += 1) {
    const distance = Math.hypot(ring[i * 2] - ring[0], ring[i * 2 + 1] - ring[1]);
    if (distance > anchorDistance) {
      anchorDistance = distance;
      anchor = i;
    }
  }

  // Second half runs anchor..count, where index `count` stands for vertex 0 again.
  const extended = [...ring, ring[0], ring[1]];
  const keep = new Uint8Array(count + 1);
  keep[0] = 1;
  keep[anchor] = 1;
  keep[count] = 1;
  markPolyline(extended, 0, anchor, tolerance, keep);
  markPolyline(extended, anchor, count, tolerance, keep);

  const result = [];
  for (let i = 0; i < count; i += 1) {
    if (keep[i]) result.push(ring[i * 2], ring[i * 2 + 1]);
  }
  return result.length >= 6 ? result : ring;
};
