/**
 * The coverage of the town's services as a map layer.
 *
 * A texture over the municipality's box (the same box as the territory mask,
 * src/world/territory-mask.ts), coloured by what a home at each spot would
 * have within reach: either one category (covered in green, not in red) or
 * all of them weighted like the residents weigh them, from red to green. The
 * world materials lay it on buildings, streets and ground alike
 * (src/world/materials.ts).
 *
 * Drawn on canvases: each category's circles are filled once, then read back
 * and blended per pixel. A thousand pixels a side takes a few tens of
 * milliseconds, and it only runs when the layer or the facilities change.
 */

import * as THREE from 'three';

import { COVERAGE } from '../config/game.config.ts';
import type { CoverageCategoryId, Site } from '../game/coverage.ts';
import type { WorldBoundary } from '../shared/types.ts';
import type { TerritoryMask } from './materials.ts';

/** Red (nothing near) to amber to green (everything near). */
const RAMP: [number, number, number][] = [
  [200, 73, 60],
  [217, 164, 65],
  [95, 174, 90],
];

const rampAt = (t: number): [number, number, number] => {
  const scaled = Math.max(0, Math.min(1, t)) * (RAMP.length - 1);
  const index = Math.min(RAMP.length - 2, Math.floor(scaled));
  const f = scaled - index;
  const [a, b] = [RAMP[index], RAMP[index + 1]];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
};

/** A point of the ramp as a CSS colour (0 red, 1 green). */
export const rampCss = (t: number): string => {
  const [r, g, b] = rampAt(t);
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
};

/** The ramp as a CSS gradient, for the layer's legend. */
export const RAMP_CSS = `linear-gradient(90deg, ${RAMP.map(([r, g, b]) => `rgb(${r}, ${g}, ${b})`).join(', ')})`;

export const createCoverageLayer = (territory: TerritoryMask, boundary: WorldBoundary) => {
  const longest = Math.max(territory.size.x, territory.size.z);
  const width = Math.max(2, Math.round((COVERAGE.LAYER_SIZE * territory.size.x) / longest));
  const height = Math.max(2, Math.round((COVERAGE.LAYER_SIZE * territory.size.z) / longest));
  const scale = width / territory.size.x;
  const toPixel = (x: number, z: number): [number, number] => [(x - territory.min.x) * scale, (z - territory.min.z) * scale];

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('El navegador no ofrece canvas 2D para la capa de cobertura');

  // The land, once: the layer only colours the municipality.
  context.fillStyle = '#000';
  context.fillRect(0, 0, width, height);
  context.beginPath();
  for (const ring of [...boundary.outers, ...boundary.inners]) {
    const [x0, y0] = toPixel(ring[0], ring[1]);
    context.moveTo(x0, y0);
    for (let i = 2; i < ring.length; i += 2) context.lineTo(...toPixel(ring[i], ring[i + 1]));
    context.closePath();
  }
  context.fillStyle = '#fff';
  context.fill('evenodd');
  const land = context.getImageData(0, 0, width, height).data;

  /** Pixels within reach of a category's sites: 255 covered, 0 not. */
  const reachOf = (sites: readonly Site[], radius: number): Uint8ClampedArray => {
    context.fillStyle = '#000';
    context.fillRect(0, 0, width, height);
    context.beginPath();
    for (const site of sites) {
      const r = (site.radius ?? radius) * scale;
      const [x, y] = toPixel(site.x, site.z);
      context.moveTo(x + r, y);
      context.arc(x, y, r, 0, Math.PI * 2);
    }
    context.fillStyle = '#fff';
    context.fill();
    return context.getImageData(0, 0, width, height).data;
  };

  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;

  return {
    texture,

    /**
     * Draws the layer.
     * @param category one category, or null for all of them weighted
     */
    draw: (sites: readonly Site[], category: CoverageCategoryId | null): void => {
      const categories = COVERAGE.CATEGORIES.filter((entry) => category === null || entry.id === category);
      const total = categories.reduce((sum, entry) => sum + entry.weight, 0);
      const score = new Float32Array(width * height);
      for (const entry of categories) {
        const own = sites.filter((site) => site.category === entry.id);
        if (own.length === 0) continue;
        const reach = reachOf(own, entry.radius);
        for (let i = 0; i < score.length; i += 1) if (reach[i * 4] > 127) score[i] += entry.weight / total;
      }
      const image = context.createImageData(width, height);
      const pixels = image.data;
      for (let i = 0; i < score.length; i += 1) {
        const [r, g, b] = rampAt(score[i]);
        pixels[i * 4] = r;
        pixels[i * 4 + 1] = g;
        pixels[i * 4 + 2] = b;
        // One category: what it misses is shown, but softer than what it covers.
        const alpha = category !== null && score[i] < 0.5 ? 0.6 : 1;
        pixels[i * 4 + 3] = land[i * 4] > 127 ? Math.round(255 * alpha) : 0;
      }
      context.putImageData(image, 0, 0);
      texture.needsUpdate = true;
    },

    /**
     * Draws buildings as dots coloured from red (0) to green (1), the ground
     * left clear: the state of the building stock.
     * @param score 0..1 per building, or null where unknown (drawn grey)
     */
    drawBuildings: (x: readonly number[], z: readonly number[], area: readonly number[], score: (index: number) => number | null): void => {
      context.clearRect(0, 0, width, height);
      for (let i = 0; i < x.length; i += 1) {
        const value = score(i);
        if (value === null) context.fillStyle = 'rgba(120, 122, 116, 0.8)';
        else {
          const [r, g, b] = rampAt(value);
          context.fillStyle = `rgb(${r}, ${g}, ${b})`;
        }
        // A square of the footprint's area, at least a pixel and a half so small houses show.
        const side = Math.max(1.5, Math.sqrt(area[i]) * scale);
        const [px, py] = toPixel(x[i], z[i]);
        context.fillRect(px - side / 2, py - side / 2, side, side);
      }
      texture.needsUpdate = true;
    },

    dispose: (): void => texture.dispose(),
  };
};

export type CoverageLayer = ReturnType<typeof createCoverageLayer>;
