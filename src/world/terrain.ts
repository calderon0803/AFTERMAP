/**
 * Relief: a chunk's grid of ground heights, as a surface.
 *
 * The grid has `samples` x `samples` heights from one corner of the chunk to
 * the other, so each cell is `step` meters wide. Every cell is split into two
 * triangles along the same diagonal (from its min corner to its max corner),
 * and everything uses that one triangulation: the ground mesh, the physics
 * trimesh, heightAt() and draping. So the player stands exactly on the ground
 * that is drawn, and roads and areas lie exactly on it instead of floating or
 * sinking between samples.
 *
 * Outside the grid (a road that pokes past the chunk's edge) heights continue
 * from the edge samples.
 */

import * as THREE from 'three';

import type { ChunkTerrain, FlatRing } from '../shared/types.ts';

export type TerrainGrid = {
  samples: number;
  step: number;
  originX: number;
  originZ: number;
  heights: ArrayLike<number>;
};

/** Where draped geometry goes: flat arrays, three floats per vertex. */
export type GeometrySink = { position: number[]; normal: number[]; color: number[] };

export const createTerrainGrid = (terrain: ChunkTerrain, cx: number, cz: number, chunkSize: number): TerrainGrid => ({
  samples: terrain.samples,
  step: chunkSize / (terrain.samples - 1),
  originX: cx * chunkSize,
  originZ: cz * chunkSize,
  heights: terrain.heights,
});

/** Height of grid sample (i, j), clamped to the grid. */
const sampleAt = (grid: TerrainGrid, i: number, j: number): number => {
  const last = grid.samples - 1;
  const ci = i < 0 ? 0 : i > last ? last : i;
  const cj = j < 0 ? 0 : j > last ? last : j;
  return grid.heights[cj * grid.samples + ci];
};

/**
 * Ground height at a world point, on the same triangles as the mesh.
 * @returns meters above sea level
 */
export const heightAt = (grid: TerrainGrid, x: number, z: number): number => {
  const gx = (x - grid.originX) / grid.step;
  const gz = (z - grid.originZ) / grid.step;
  const last = grid.samples - 1;
  // Outside the grid the surface continues flat from its edge.
  const cx = gx < 0 ? 0 : gx > last ? last : gx;
  const cz = gz < 0 ? 0 : gz > last ? last : gz;
  const i = Math.min(last - 1, Math.floor(cx));
  const j = Math.min(last - 1, Math.floor(cz));
  const u = cx - i;
  const v = cz - j;
  const a = sampleAt(grid, i, j);
  const b = sampleAt(grid, i + 1, j);
  const c = sampleAt(grid, i, j + 1);
  const d = sampleAt(grid, i + 1, j + 1);
  // Triangle a-d-b where u >= v, a-c-d otherwise.
  return u >= v ? a + u * (b - a) + v * (d - b) : a + v * (c - a) + u * (d - c);
};

/** Lowest and highest ground under a set of points. */
export const heightRange = (grid: TerrainGrid | null, flat: FlatRing): { min: number; max: number } => {
  if (!grid) return { min: 0, max: 0 };
  let min = Infinity;
  let max = -Infinity;
  for (let k = 0; k < flat.length; k += 2) {
    const h = heightAt(grid, flat[k], flat[k + 1]);
    if (h < min) min = h;
    if (h > max) max = h;
  }
  return { min, max };
};

type Vec3 = [number, number, number];

/** The two triangles of cell (i, j), upward-facing, as [x, y, z] corners. */
const cellTriangles = (grid: TerrainGrid, i: number, j: number): [Vec3, Vec3, Vec3][] => {
  const x0 = grid.originX + i * grid.step;
  const z0 = grid.originZ + j * grid.step;
  const x1 = x0 + grid.step;
  const z1 = z0 + grid.step;
  const a: Vec3 = [x0, sampleAt(grid, i, j), z0];
  const b: Vec3 = [x1, sampleAt(grid, i + 1, j), z0];
  const c: Vec3 = [x0, sampleAt(grid, i, j + 1), z1];
  const d: Vec3 = [x1, sampleAt(grid, i + 1, j + 1), z1];
  return [
    [a, d, b],
    [a, c, d],
  ];
};

const normalOf = (p: Vec3, q: Vec3, r: Vec3): Vec3 => {
  const ux = q[0] - p[0];
  const uy = q[1] - p[1];
  const uz = q[2] - p[2];
  const vx = r[0] - p[0];
  const vy = r[1] - p[1];
  const vz = r[2] - p[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz) || 1;
  return [nx / length, ny / length, nz / length];
};

/**
 * The ground of a whole chunk: two triangles per cell, flat-shaded.
 */
export const pushTerrainGrid = (sink: GeometrySink, grid: TerrainGrid, color: number[]): void => {
  for (let j = 0; j < grid.samples - 1; j += 1) {
    for (let i = 0; i < grid.samples - 1; i += 1) {
      for (const [p, q, r] of cellTriangles(grid, i, j)) {
        const n = normalOf(p, q, r);
        for (const v of [p, q, r]) {
          sink.position.push(v[0], v[1], v[2]);
          sink.normal.push(n[0], n[1], n[2]);
          sink.color.push(color[0], color[1], color[2]);
        }
      }
    }
  }
};

/** Collision trimesh of the ground, vertices relative to the chunk corner. */
export const terrainTrimesh = (grid: TerrainGrid): { vertices: Float32Array; indices: Uint32Array } => {
  const n = grid.samples;
  const vertices = new Float32Array(n * n * 3);
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const k = (j * n + i) * 3;
      vertices[k] = i * grid.step;
      vertices[k + 1] = grid.heights[j * n + i];
      vertices[k + 2] = j * grid.step;
    }
  }
  const indices = new Uint32Array((n - 1) * (n - 1) * 6);
  let k = 0;
  for (let j = 0; j < n - 1; j += 1) {
    for (let i = 0; i < n - 1; i += 1) {
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      indices.set([a, d, b, a, c, d], k);
      k += 6;
    }
  }
  return { vertices, indices };
};

/**
 * Clips a convex polygon (flat [x, z, ...]) to one side of the line p->q:
 * keeps what is on the left (cross >= 0).
 */
const clipToHalfPlane = (poly: number[], px: number, pz: number, qx: number, qz: number): number[] => {
  const out: number[] = [];
  const count = poly.length / 2;
  const side = (x: number, z: number): number => (qx - px) * (z - pz) - (qz - pz) * (x - px);
  for (let k = 0; k < count; k += 1) {
    const ax = poly[k * 2];
    const az = poly[k * 2 + 1];
    const bx = poly[((k + 1) % count) * 2];
    const bz = poly[((k + 1) % count) * 2 + 1];
    const sa = side(ax, az);
    const sb = side(bx, bz);
    if (sa >= 0) out.push(ax, az);
    if ((sa >= 0) !== (sb >= 0)) {
      const t = sa / (sa - sb);
      out.push(ax + (bx - ax) * t, az + (bz - az) * t);
    }
  }
  return out;
};

/** Signed area x2 of a flat XZ polygon. */
const twiceArea = (poly: number[]): number => {
  let sum = 0;
  const count = poly.length / 2;
  for (let k = 0; k < count; k += 1) {
    const j = (k + 1) % count;
    sum += poly[k * 2] * poly[j * 2 + 1] - poly[j * 2] * poly[k * 2 + 1];
  }
  return sum;
};

/**
 * Lays a triangle (flat XZ) on the ground: cut by the terrain's triangles, each
 * piece lifted onto the plane of the ground triangle under it, plus `lift`.
 * Without a grid it lies flat at `lift`.
 */
const pushDrapedTriangle = (
  sink: GeometrySink,
  tri: number[],
  grid: TerrainGrid | null,
  lift: number,
  color: number[],
): void => {
  const emit = (poly: number[], plane: [Vec3, Vec3, Vec3] | null): void => {
    if (poly.length < 6) return;
    // Upward-facing: XZ shoelace negative (see geometry-builder).
    const ordered = twiceArea(poly) > 0 ? reverse(poly) : poly;
    const n: Vec3 = plane ? normalOf(...plane) : [0, 1, 0];
    const yAt = (x: number, z: number): number => {
      if (!plane) return lift;
      const [p] = plane;
      // Plane through p with normal n: y = p.y - (n.x (x - p.x) + n.z (z - p.z)) / n.y
      return p[1] - (n[0] * (x - p[0]) + n[2] * (z - p[2])) / n[1] + lift;
    };
    // Convex piece: a fan from its first vertex.
    const count = ordered.length / 2;
    for (let k = 1; k + 1 < count; k += 1) {
      for (const v of [0, k, k + 1]) {
        const x = ordered[v * 2];
        const z = ordered[v * 2 + 1];
        sink.position.push(x, yAt(x, z), z);
        sink.normal.push(n[0], n[1], n[2]);
        sink.color.push(color[0], color[1], color[2]);
      }
    }
  };

  if (!grid) {
    emit(tri, null);
    return;
  }

  // Cells the triangle's bounding box touches (may lie past the grid's edge).
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (let k = 0; k < tri.length; k += 2) {
    minX = Math.min(minX, tri[k]);
    maxX = Math.max(maxX, tri[k]);
    minZ = Math.min(minZ, tri[k + 1]);
    maxZ = Math.max(maxZ, tri[k + 1]);
  }
  const i0 = Math.floor((minX - grid.originX) / grid.step);
  const i1 = Math.floor((maxX - grid.originX) / grid.step);
  const j0 = Math.floor((minZ - grid.originZ) / grid.step);
  const j1 = Math.floor((maxZ - grid.originZ) / grid.step);

  // Clipping keeps the left side of each edge, so walk the triangle counter-
  // clockwise in (x, z) as a math plane: positive shoelace.
  const base = twiceArea(tri) < 0 ? reverse(tri) : tri;
  for (let j = j0; j <= j1; j += 1) {
    for (let i = i0; i <= i1; i += 1) {
      for (const plane of cellTriangles(grid, i, j)) {
        // Edges of the ground triangle, as left-keeping half planes (CCW in x, z).
        const corners = twiceArea([plane[0][0], plane[0][2], plane[1][0], plane[1][2], plane[2][0], plane[2][2]]) < 0
          ? [plane[0], plane[2], plane[1]]
          : plane;
        let piece = base;
        for (let e = 0; e < 3 && piece.length >= 6; e += 1) {
          const p = corners[e];
          const q = corners[(e + 1) % 3];
          piece = clipToHalfPlane(piece, p[0], p[2], q[0], q[2]);
        }
        if (piece.length >= 6 && Math.abs(twiceArea(piece)) > 1e-6) emit(piece, plane);
      }
    }
  }
};

/** Reverses the vertex order of a flat [x, z, ...] polygon. */
const reverse = (poly: number[]): number[] => {
  const out: number[] = [];
  for (let k = poly.length - 2; k >= 0; k -= 2) out.push(poly[k], poly[k + 1]);
  return out;
};

/**
 * Lays a polygon on the ground: triangulated, then each triangle draped.
 * Without a grid it lies flat at `lift`, as it always did.
 */
export const pushDrapedPolygon = (
  sink: GeometrySink,
  ring: FlatRing,
  grid: TerrainGrid | null,
  lift: number,
  color: number[],
): void => {
  const contour: THREE.Vector2[] = [];
  for (let k = 0; k < ring.length; k += 2) contour.push(new THREE.Vector2(ring[k], ring[k + 1]));
  let faces: number[][];
  try {
    faces = THREE.ShapeUtils.triangulateShape(contour, []);
  } catch {
    return;
  }
  for (const face of faces) {
    const [a, b, c] = face.map((index) => contour[index]);
    pushDrapedTriangle(sink, [a.x, a.y, b.x, b.y, c.x, c.y], grid, lift, color);
  }
};
