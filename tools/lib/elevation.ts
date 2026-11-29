/**
 * Ground elevation for the pipeline, from Terrarium tiles.
 *
 * Terrarium is a global elevation dataset published as PNG map tiles on AWS
 * Open Data (no key): each pixel encodes meters as R * 256 + G + B / 256 - 32768.
 * In Spain it is built from 25-30 m sources, so zoom 12 (~28 m per pixel at
 * Cantabria's latitude) holds all the detail there is.
 *
 * Tiles are downloaded once to data/raw/terrarium/ and reused.
 */

import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { decodePng } from './png.ts';

export type ElevationSource = {
  /** Tile URL with {z}, {x}, {y}. */
  url: string;
  zoom: number;
  attribution: string;
};

/** Meters above sea level at a WGS84 point. */
export type ElevationSampler = (lat: number, lon: number) => number;

const TILE_SIZE = 256;
/** Parallel downloads: a public bucket, but no reason to hammer it. */
const CONCURRENCY = 4;

const tileX = (lon: number, n: number): number => ((lon + 180) / 360) * n;
const tileY = (lat: number, n: number): number => {
  const rad = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
};

/**
 * Downloads (or reads from the cache) every tile covering a box and returns a
 * bilinear sampler over them.
 */
export const loadElevation = async (
  source: ElevationSource,
  box: { south: number; west: number; north: number; east: number },
  cacheDir: string,
  log: (message: string) => void = () => {},
): Promise<ElevationSampler> => {
  const { zoom } = source;
  const n = 2 ** zoom;
  const x0 = Math.floor(tileX(box.west, n));
  const x1 = Math.floor(tileX(box.east, n));
  const y0 = Math.floor(tileY(box.north, n));
  const y1 = Math.floor(tileY(box.south, n));

  /** "x/y" -> elevation in meters per pixel, row-major. */
  const tiles = new Map<string, Float32Array>();
  const wanted: [number, number][] = [];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) wanted.push([x, y]);

  let downloaded = 0;
  const loadTile = async ([x, y]: [number, number]): Promise<void> => {
    const path = join(cacheDir, String(zoom), String(x), `${y}.png`);
    let bytes: Uint8Array;
    try {
      await access(path);
      bytes = new Uint8Array(await readFile(path));
    } catch {
      const url = source.url.replace('{z}', String(zoom)).replace('{x}', String(x)).replace('{y}', String(y));
      const response = await fetch(url, { headers: { 'User-Agent': 'aftermap-world-pipeline/0.1' } });
      if (!response.ok) throw new Error(`Elevación: HTTP ${response.status} en ${url}`);
      bytes = new Uint8Array(await response.arrayBuffer());
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
      downloaded += 1;
    }
    const png = decodePng(bytes);
    const meters = new Float32Array(TILE_SIZE * TILE_SIZE);
    for (let i = 0; i < meters.length; i += 1) {
      const p = i * png.channels;
      meters[i] = png.pixels[p] * 256 + png.pixels[p + 1] + png.pixels[p + 2] / 256 - 32768;
    }
    tiles.set(`${x}/${y}`, meters);
  };

  // A small pool of workers over the list.
  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < wanted.length) await loadTile(wanted[next++]);
    }),
  );
  log(`${tiles.size} teselas de elevación (zoom ${zoom}), ${downloaded} descargadas`);

  /** Elevation at a global pixel, clamped to the loaded tiles. */
  const pixel = (px: number, py: number): number => {
    const tx = Math.min(x1, Math.max(x0, Math.floor(px / TILE_SIZE)));
    const ty = Math.min(y1, Math.max(y0, Math.floor(py / TILE_SIZE)));
    const lx = Math.min(TILE_SIZE - 1, Math.max(0, Math.floor(px - tx * TILE_SIZE)));
    const ly = Math.min(TILE_SIZE - 1, Math.max(0, Math.floor(py - ty * TILE_SIZE)));
    return (tiles.get(`${tx}/${ty}`) as Float32Array)[ly * TILE_SIZE + lx];
  };

  return (lat, lon) => {
    // Pixel centres sit at +0.5: shift so bilinear weights are measured from them.
    const px = tileX(lon, n) * TILE_SIZE - 0.5;
    const py = tileY(lat, n) * TILE_SIZE - 0.5;
    const fx = Math.floor(px);
    const fy = Math.floor(py);
    const tx = px - fx;
    const ty = py - fy;
    const top = pixel(fx, fy) * (1 - tx) + pixel(fx + 1, fy) * tx;
    const bottom = pixel(fx, fy + 1) * (1 - tx) + pixel(fx + 1, fy + 1) * tx;
    return top * (1 - ty) + bottom * ty;
  };
};
