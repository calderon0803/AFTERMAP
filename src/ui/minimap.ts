/**
 * Minimap: the whole municipality at a glance.
 *
 * Its land, every building of its census as a dot sized by its footprint and
 * coloured by its use, and the patch of ground the camera shows. North is up,
 * whatever the camera's yaw. Clicking or dragging on it moves the camera there.
 *
 * The map itself never changes, so it is drawn once to an offscreen canvas;
 * a redraw only copies it and outlines the view.
 */

import { MINIMAP } from '../config/game.config.ts';
import type { MunicipalityData } from '../shared/types.ts';

const VOID_COLOR = '#14171a';
const LAND_COLOR = '#2a2f2b';
const EDGE_COLOR = '#f2c14e';
const VIEW_COLOR = 'rgba(240, 236, 224, 0.9)';
const KIND_COLORS: Record<string, string> = {
  residential: '#b9ad92',
  commercial: '#7fa3c4',
  industrial: '#8d7f6c',
  agricultural: '#7c8457',
  civic: '#e0b45c',
  other: '#8f8a7f',
};
/** Margin around the land, CSS pixels. */
const PADDING = 6;

export const createMinimap = (canvas: HTMLCanvasElement, municipality: MunicipalityData, onJump: (x: number, z: number) => void) => {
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

  const { bounds } = municipality;
  const spanX = Math.max(1, bounds.maxX - bounds.minX);
  const spanZ = Math.max(1, bounds.maxZ - bounds.minZ);
  const scale = (size - PADDING * 2) / Math.max(spanX, spanZ);
  // Centred: a long, thin municipality leaves bands on two sides.
  const offsetX = (size - spanX * scale) / 2;
  const offsetY = (size - spanZ * scale) / 2;
  const toScreenX = (x: number): number => offsetX + (x - bounds.minX) * scale;
  const toScreenY = (z: number): number => offsetY + (z - bounds.minZ) * scale;
  const toWorld = (sx: number, sy: number): [number, number] => [bounds.minX + (sx - offsetX) / scale, bounds.minZ + (sy - offsetY) / scale];

  // ----------------------------------------------------------- the map, once
  const base = document.createElement('canvas');
  base.width = canvas.width;
  base.height = canvas.height;
  const baseContext = base.getContext('2d') as CanvasRenderingContext2D;
  baseContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  baseContext.fillStyle = VOID_COLOR;
  baseContext.fillRect(0, 0, size, size);

  const tracePath = (): void => {
    baseContext.beginPath();
    for (const ring of [...municipality.boundary.outers, ...municipality.boundary.inners]) {
      baseContext.moveTo(toScreenX(ring[0]), toScreenY(ring[1]));
      for (let i = 2; i < ring.length; i += 2) baseContext.lineTo(toScreenX(ring[i]), toScreenY(ring[i + 1]));
      baseContext.closePath();
    }
  };
  tracePath();
  baseContext.fillStyle = LAND_COLOR;
  baseContext.fill('evenodd');

  // Buildings grouped by use: one fill per colour.
  const { buildings, kinds } = municipality;
  kinds.forEach((kind, kindIndex) => {
    baseContext.beginPath();
    for (let i = 0; i < buildings.ids.length; i += 1) {
      if (buildings.kind[i] !== kindIndex) continue;
      const side = Math.max(1 / pixelRatio, Math.sqrt(buildings.area[i]) * scale);
      baseContext.rect(toScreenX(buildings.x[i]) - side / 2, toScreenY(buildings.z[i]) - side / 2, side, side);
    }
    baseContext.fillStyle = KIND_COLORS[kind] ?? KIND_COLORS.other;
    baseContext.fill();
  });

  tracePath();
  baseContext.strokeStyle = EDGE_COLOR;
  baseContext.lineWidth = 1.2;
  baseContext.lineJoin = 'round';
  baseContext.stroke();

  // ------------------------------------------------------------ every redraw
  let sinceRedraw = MINIMAP.REDRAW_INTERVAL;

  /**
   * @param view the ground the camera shows, as four corners in world meters
   */
  const update = (dt: number, view: { x: number; z: number }[]): void => {
    sinceRedraw += dt;
    if (sinceRedraw < MINIMAP.REDRAW_INTERVAL) return;
    sinceRedraw = 0;

    context.setTransform(1, 0, 0, 1, 0, 0);
    context.drawImage(base, 0, 0);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    if (view.length < 3) return;
    context.beginPath();
    context.moveTo(toScreenX(view[0].x), toScreenY(view[0].z));
    for (const corner of view.slice(1)) context.lineTo(toScreenX(corner.x), toScreenY(corner.z));
    context.closePath();
    context.fillStyle = 'rgba(240, 236, 224, 0.08)';
    context.fill();
    context.strokeStyle = VIEW_COLOR;
    context.lineWidth = 1.2;
    context.stroke();

    context.fillStyle = 'rgba(221, 216, 200, 0.6)';
    context.font = '10px ui-monospace, monospace';
    context.fillText('N', size / 2 - 3, 12);
  };

  // Click or drag on the map: the camera goes there.
  let dragging = false;
  const jump = (event: PointerEvent): void => {
    const rect = canvas.getBoundingClientRect();
    const [x, z] = toWorld(((event.clientX - rect.left) / rect.width) * size, ((event.clientY - rect.top) / rect.height) * size);
    onJump(x, z);
    sinceRedraw = MINIMAP.REDRAW_INTERVAL;
  };
  const onDown = (event: PointerEvent): void => {
    dragging = true;
    canvas.setPointerCapture(event.pointerId);
    jump(event);
  };
  const onMove = (event: PointerEvent): void => {
    if (dragging) jump(event);
  };
  const onUp = (event: PointerEvent): void => {
    dragging = false;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);

  return {
    update,
    dispose: () => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
    },
  };
};
