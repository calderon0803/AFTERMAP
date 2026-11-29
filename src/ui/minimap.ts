/**
 * Minimap.
 *
 * Draws the building footprints the chunk manager already has in memory, as
 * axis-aligned boxes: no second data source, no extra download. North is up
 * and fixed, regardless of camera yaw, which is what a map is for.
 */

import type { WorldBoundary } from '../shared/types.ts';

const RANGE = 300;
const REDRAW_INTERVAL = 0.2;

/**
 * @param [boundary] the world's border
 */
export const createMinimap = (canvas: HTMLCanvasElement, chunkSize: number, boundary: WorldBoundary | null = null) => {
  const borderRings = boundary ? [...boundary.outers, ...boundary.inners] : [];
  const context = canvas.getContext('2d');
  if (!context) throw new Error('El navegador no ofrece canvas 2D para el minimapa');
  const size = canvas.width;
  const scale = size / (RANGE * 2);
  let sinceRedraw = REDRAW_INTERVAL;

  const update = (
    dt: number,
    player: { x: number; z: number },
    facing: number,
    chunks: { cx: number; cz: number; footprints?: Float32Array }[],
    zombies: { x: number; z: number }[] = [],
    shelter: { x: number; z: number } | null = null,
  ): void => {
    sinceRedraw += dt;
    if (sinceRedraw < REDRAW_INTERVAL) return;
    sinceRedraw = 0;

    const toScreenX = (x: number): number => (x - player.x) * scale + size / 2;
    const toScreenY = (z: number): number => (z - player.z) * scale + size / 2;

    context.fillStyle = '#14171a';
    context.fillRect(0, 0, size, size);

    // Chunk grid: shows the streaming radius at a glance.
    context.strokeStyle = 'rgba(214, 206, 185, 0.10)';
    context.lineWidth = 1;
    for (const chunk of chunks) {
      const x = toScreenX(chunk.cx * chunkSize);
      const y = toScreenY(chunk.cz * chunkSize);
      context.strokeRect(x, y, chunkSize * scale, chunkSize * scale);
    }

    context.fillStyle = 'rgba(214, 206, 185, 0.55)';
    for (const chunk of chunks) {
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
