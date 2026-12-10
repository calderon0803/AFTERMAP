/**
 * The governed municipality as a texture: white inside its land, black outside,
 * laid on the ground plane over its bounding box (plus a margin, so the edge of
 * the texture is always outside). The world materials sample it by world
 * position to dim everything beyond the municipal boundary
 * (src/world/materials.ts).
 *
 * The texture is filtered linearly, so the mask goes from 0 to 1 across one
 * texel: that soft step is where the boundary line is drawn.
 */

import * as THREE from 'three';

import { TERRITORY } from '../config/game.config.ts';
import type { WorldBoundary, WorldBounds } from '../shared/types.ts';
import type { TerritoryMask } from './materials.ts';

export const createTerritoryMask = (boundary: WorldBoundary, bounds: WorldBounds): TerritoryMask => {
  const margin = TERRITORY.MASK_MARGIN;
  const min = { x: bounds.minX - margin, z: bounds.minZ - margin };
  const size = { x: bounds.maxX - bounds.minX + 2 * margin, z: bounds.maxZ - bounds.minZ + 2 * margin };
  // Long side at the texture budget, but never coarser or finer than it needs.
  const metersPerPixel = Math.max(TERRITORY.MIN_METERS_PER_PIXEL, Math.max(size.x, size.z) / TERRITORY.MAX_MASK_SIZE);
  const width = Math.max(2, Math.ceil(size.x / metersPerPixel));
  const height = Math.max(2, Math.ceil(size.z / metersPerPixel));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('El navegador no ofrece canvas 2D para el término municipal');
  context.fillStyle = '#000';
  context.fillRect(0, 0, width, height);

  // Canvas row 0 is world minZ: with flipY off, v = 0 is that row too.
  const sx = width / size.x;
  const sz = height / size.z;
  context.beginPath();
  for (const ring of [...boundary.outers, ...boundary.inners]) {
    context.moveTo((ring[0] - min.x) * sx, (ring[1] - min.z) * sz);
    for (let i = 2; i < ring.length; i += 2) context.lineTo((ring[i] - min.x) * sx, (ring[i + 1] - min.z) * sz);
    context.closePath();
  }
  context.fillStyle = '#fff';
  // Courtyards of land: enclaves of a neighbour inside the municipality.
  context.fill('evenodd');

  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return { texture, min, size };
};
