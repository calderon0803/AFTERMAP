/**
 * Minimap.
 *
 * Draws what the chunk manager already has in memory: the ground of the loaded
 * chunks, their areas (paved, parks, water), their streets and the building
 * footprints as boxes. No second data source, no extra download. North is up
 * and fixed, regardless of camera yaw, which is what a map is for.
 *
 * Shapes of one kind go into a single path and are filled or stroked once:
 * a few dozen canvas calls per redraw instead of one per street.
 */

import { MAP_AREA_KINDS, MAP_ROAD_KINDS } from '../shared/map-layer.ts';
import type { MinimapChunk } from '../shared/map-layer.ts';
import type { WorldBoundary } from '../shared/types.ts';

const RANGE = 300;
const REDRAW_INTERVAL = 0.2;

/** Beyond the world, and where chunks have not loaded yet. */
const VOID_COLOR = '#14171a';
const GROUND_COLOR = '#262a28';
const AREA_STYLES: Record<(typeof MAP_AREA_KINDS)[number], string> = {
  land: GROUND_COLOR,
  paved: '#2f3132',
  green: '#2d3a27',
  water: '#28465a',
};
/** Line width in screen pixels, and colour, per road kind. */
const ROAD_STYLES: Record<(typeof MAP_ROAD_KINDS)[number], { width: number; color: string }> = {
  footway: { width: 0.7, color: 'rgba(150, 144, 128, 0.45)' },
  service: { width: 1, color: '#55544f' },
  residential: { width: 1.6, color: '#77756d' },
  tertiary: { width: 1.9, color: '#8a867b' },
  secondary: { width: 2.3, color: '#a89570' },
  primary: { width: 2.7, color: '#c09a5f' },
  motorway: { width: 3.2, color: '#d08a4a' },
};
const BUILDING_COLOR = 'rgba(206, 198, 176, 0.5)';

const LAND = MAP_AREA_KINDS.indexOf('land');

/**
 * @param [boundary] the world's border
 */
export const createMinimap = (canvas: HTMLCanvasElement, chunkSize: number, boundary: WorldBoundary | null = null) => {
  const borderRings = boundary ? [...boundary.outers, ...boundary.inners] : [];
  const context = canvas.getContext('2d');
  if (!context) throw new Error('El navegador no ofrece canvas 2D para el minimapa');
  const size = canvas.width;
  // Sharp lines on high-density screens: the backing store gets the device
  // pixels, the layout keeps the size in the markup.
  const pixelRatio = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  canvas.width = Math.round(size * pixelRatio);
  canvas.height = Math.round(size * pixelRatio);
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.lineCap = 'round';
  context.lineJoin = 'round';

  const scale = size / (RANGE * 2);
  let sinceRedraw = REDRAW_INTERVAL;

  const update = (
    dt: number,
    player: { x: number; z: number },
    facing: number,
    chunks: MinimapChunk[],
    zombies: { x: number; z: number }[] = [],
    shelter: { x: number; z: number } | null = null,
  ): void => {
    sinceRedraw += dt;
    if (sinceRedraw < REDRAW_INTERVAL) return;
    sinceRedraw = 0;

    const toScreenX = (x: number): number => (x - player.x) * scale + size / 2;
    const toScreenY = (z: number): number => (z - player.z) * scale + size / 2;

    context.fillStyle = VOID_COLOR;
    context.fillRect(0, 0, size, size);

    // Only chunks that reach into the map; the rest of the loaded ring is off screen.
    const visible = chunks.filter((chunk) => {
      const x = chunk.cx * chunkSize;
      const z = chunk.cz * chunkSize;
      return x + chunkSize > player.x - RANGE && x < player.x + RANGE && z + chunkSize > player.z - RANGE && z < player.z + RANGE;
    });

    // Ground: the whole chunk, except where the border cuts it, which brings
    // its own land polygons (drawn as areas).
    context.fillStyle = GROUND_COLOR;
    for (const chunk of visible) {
      const areas = chunk.map?.areas;
      let cut = false;
      if (areas) for (let i = 2; i < areas.length; i += 3) if (areas[i] === LAND) cut = true;
      if (cut) continue;
      // Half a pixel of overlap: no seams between neighbouring chunks.
      const x = toScreenX(chunk.cx * chunkSize) - 0.5;
      const y = toScreenY(chunk.cz * chunkSize) - 0.5;
      context.fillRect(x, y, chunkSize * scale + 1, chunkSize * scale + 1);
    }

    MAP_AREA_KINDS.forEach((kind, kindIndex) => {
      context.beginPath();
      let any = false;
      for (const chunk of visible) {
        const map = chunk.map;
        if (!map) continue;
        const { areas, areaPoints } = map;
        for (let i = 0; i < areas.length; i += 3) {
          if (areas[i + 2] !== kindIndex) continue;
          const first = areas[i];
          const count = areas[i + 1];
          context.moveTo(toScreenX(areaPoints[first * 2]), toScreenY(areaPoints[first * 2 + 1]));
          for (let k = 1; k < count; k += 1) {
            const p = (first + k) * 2;
            context.lineTo(toScreenX(areaPoints[p]), toScreenY(areaPoints[p + 1]));
          }
          context.closePath();
          any = true;
        }
      }
      if (!any) return;
      context.fillStyle = AREA_STYLES[kind];
      context.fill();
    });

    MAP_ROAD_KINDS.forEach((kind, kindIndex) => {
      context.beginPath();
      let any = false;
      for (const chunk of visible) {
        const map = chunk.map;
        if (!map) continue;
        const { roads, roadPoints } = map;
        for (let i = 0; i < roads.length; i += 3) {
          if (roads[i + 2] !== kindIndex) continue;
          const first = roads[i];
          const count = roads[i + 1];
          context.moveTo(toScreenX(roadPoints[first * 2]), toScreenY(roadPoints[first * 2 + 1]));
          for (let k = 1; k < count; k += 1) {
            const p = (first + k) * 2;
            context.lineTo(toScreenX(roadPoints[p]), toScreenY(roadPoints[p + 1]));
          }
          any = true;
        }
      }
      if (!any) return;
      const style = ROAD_STYLES[kind];
      context.lineWidth = style.width;
      context.strokeStyle = style.color;
      context.stroke();
    });

    context.fillStyle = BUILDING_COLOR;
    for (const chunk of visible) {
      const boxes = chunk.footprints;
      if (!boxes) continue;
      for (let i = 0; i < boxes.length; i += 4) {
        const x = toScreenX(boxes[i]);
        const y = toScreenY(boxes[i + 1]);
        const width = (boxes[i + 2] - boxes[i]) * scale;
        const height = (boxes[i + 3] - boxes[i + 1]) * scale;
        if (x + width < 0 || y + height < 0 || x > size || y > size) continue;
        context.fillRect(x, y, Math.max(width, 1), Math.max(height, 1));
      }
    }

    // The world's border (the coast, mostly): where the map ends.
    if (borderRings.length > 0) {
      context.strokeStyle = 'rgba(127, 160, 190, 0.85)';
      context.lineWidth = 1.5;
      context.beginPath();
      const reach = RANGE * 1.5;
      for (const ring of borderRings) {
        const count = ring.length / 2;
        for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
          // Only the edges near the player; the whole outline has thousands.
          if (Math.abs(ring[i * 2] - player.x) > reach && Math.abs(ring[j * 2] - player.x) > reach) continue;
          if (Math.abs(ring[i * 2 + 1] - player.z) > reach && Math.abs(ring[j * 2 + 1] - player.z) > reach) continue;
          context.moveTo(toScreenX(ring[j * 2]), toScreenY(ring[j * 2 + 1]));
          context.lineTo(toScreenX(ring[i * 2]), toScreenY(ring[i * 2 + 1]));
        }
      }
      context.stroke();
    }

    // The horde: one dot each, so the player can read where the pressure is.
    context.fillStyle = '#c6483a';
    for (const zombie of zombies) {
      const x = toScreenX(zombie.x);
      const y = toScreenY(zombie.z);
      if (x < 0 || y < 0 || x > size || y > size) continue;
      context.fillRect(x - 1.5, y - 1.5, 3, 3);
    }

    // Shelter: a green square, pinned to the edge when it is off the map so it
    // still points the way home.
    if (shelter) {
      const margin = 6;
      const x = Math.min(size - margin, Math.max(margin, toScreenX(shelter.x)));
      const y = Math.min(size - margin, Math.max(margin, toScreenY(shelter.z)));
      context.fillStyle = '#7fa05a';
      context.fillRect(x - 4, y - 4, 8, 8);
      context.strokeStyle = '#14171a';
      context.strokeRect(x - 4, y - 4, 8, 8);
    }

    // Player: a triangle pointing where the character faces.
    context.save();
    context.translate(size / 2, size / 2);
    // Canvas +Y is world +Z (south); the marker points along the facing angle.
    context.rotate(Math.PI - facing);
    context.fillStyle = '#d2762f';
    context.beginPath();
    context.moveTo(0, -6);
    context.lineTo(4.5, 5);
    context.lineTo(-4.5, 5);
    context.closePath();
    context.fill();
    context.restore();

    context.fillStyle = 'rgba(221, 216, 200, 0.6)';
    context.font = '10px ui-monospace, monospace';
    context.fillText('N', size / 2 - 3, 12);
  };

  return { update };
};
