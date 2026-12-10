/**
 * Buildings from the Spanish Catastro (INSPIRE Buildings download service).
 *
 * OpenStreetMap only has the buildings someone traced or imported: around
 * Santander and Torrelavega it has all of them, in Cartes 40 of a thousand.
 * The Catastro has every building in Spain, with its storeys, use, official
 * floor area and number of homes. The pipeline downloads one ZIP per
 * municipality from the province's Atom feed (cached in data/raw/catastro/),
 * reads its GML and turns each building into the same feature OSM gives.
 *
 * In each ZIP: building.gml (footprint, use, homes, floor area) and
 * buildingpart.gml (the pieces of each building with their storeys).
 * Coordinates are ETRS89 / UTM 30N (EPSG:25830).
 *
 * Licence: free use, citing the Dirección General del Catastro as author.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { FeatureBuilding, LatLon } from './osm-types.ts';
import { utmToLatLon } from './utm.ts';
import { readZipEntries, readZipEntry } from './zip-reader.ts';

export type CatastroConfig = {
  /** The province's Atom feed: one entry per municipality with its ZIP. */
  feed: string;
  cacheDir: string;
  /** UTM zone of the coordinates (30 for EPSG:25830). */
  zone: number;
  attribution: string;
};

/** Catastro use -> the building kinds the game knows. */
const KIND_BY_USE: Record<string, string> = {
  '1_residential': 'residential',
  '2_agriculture': 'agricultural',
  '3_industrial': 'industrial',
  '4_1_office': 'commercial',
  '4_2_retail': 'commercial',
  '4_3_publicServices': 'civic',
};

const DOWNLOAD_CONCURRENCY = 4;
const DOWNLOAD_ATTEMPTS = 4;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const download = async (url: string): Promise<Uint8Array> => {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { 'User-Agent': 'aftermap-world-pipeline' } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
      await sleep(1000 * 2 ** attempt);
    }
  }
  throw new Error(`No se pudo descargar ${url}`, { cause: lastError });
};

/** The ZIP of every municipality in the feed. */
const zipUrlsOf = (feed: string): string[] => {
  const urls = new Set<string>();
  for (const match of feed.matchAll(/<link[^>]*rel="enclosure"[^>]*href="([^"]+\.zip)"/g)) urls.add(match[1]);
  return [...urls];
};

/** Text between an opening tag (by prefix) and its closing tag, from `from`. */
const between = (text: string, open: string, close: string, from: number, until: number): string | null => {
  const start = text.indexOf(open, from);
  if (start < 0 || start > until) return null;
  const contentStart = text.indexOf('>', start) + 1;
  const end = text.indexOf(close, contentStart);
  if (end < 0 || end > until) return null;
  return text.slice(contentStart, end);
};

/** A year from an ISO date ("1962-01-01T00:00:00"); undefined if there is none that makes sense. */
export const yearOf = (date: string | null | undefined): number | undefined => {
  const year = Number(date?.trim().slice(0, 4));
  return Number.isInteger(year) && year >= 1000 && year <= new Date().getFullYear() ? year : undefined;
};

/** Rings of the largest polygon patch of a feature block, in UTM: exterior first. */
const ringsOf = (block: string): number[][] => {
  let best: number[][] = [];
  let bestSize = 0;
  let at = 0;
  while (true) {
    const patch = block.indexOf('<gml:PolygonPatch', at);
    if (patch < 0) break;
    const patchEnd = block.indexOf('</gml:PolygonPatch>', patch);
    const rings: number[][] = [];
    let ringAt = patch;
    while (true) {
      const posList = block.indexOf('<gml:posList', ringAt);
      if (posList < 0 || posList > patchEnd) break;
      const start = block.indexOf('>', posList) + 1;
      const end = block.indexOf('</gml:posList>', start);
      const values = block.slice(start, end).trim().split(/\s+/).map(Number);
      rings.push(values);
      ringAt = end;
    }
    const size = rings[0]?.length ?? 0;
    if (size > bestSize) {
      best = rings;
      bestSize = size;
    }
    at = patchEnd;
  }
  return best;
};

/** Signed area of a flat UTM ring, m². */
const ringArea = (ring: number[]): number => {
  let twice = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) twice += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
  return twice / 2;
};

/** Every feature block of one type in a GML document. */
function* blocksOf(gml: string, element: string): Generator<{ id: string; block: string }> {
  const open = `<${element} gml:id="`;
  const close = `</${element}>`;
  let at = 0;
  while (true) {
    const start = gml.indexOf(open, at);
    if (start < 0) return;
    const idStart = start + open.length;
    const id = gml.slice(idStart, gml.indexOf('"', idStart));
    const end = gml.indexOf(close, idStart);
    yield { id, block: gml.slice(start, end) };
    at = end + close.length;
  }
}

const numberIn = (block: string, tag: string): number | null => {
  const value = between(block, `<${tag}`, `</${tag}>`, 0, block.length);
  if (value === null || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export type CatastroBuilding = FeatureBuilding & { dwellings: number; floorArea: number };

/**
 * Reads one municipality's ZIP.
 * @param metersPerLevel storey height for the extrusion
 */
export const parseCatastroZip = (zip: Uint8Array, zone: number, metersPerLevel: number): CatastroBuilding[] => {
  const entries = readZipEntries(zip);
  const text = (suffix: string): string => {
    const entry = entries.find((candidate) => candidate.name.endsWith(suffix));
    // The Catastro writes its GML in ISO-8859-1.
    return entry ? new TextDecoder('latin1').decode(readZipEntry(zip, entry)) : '';
  };

  // Storeys of each building: its parts' above-ground floors, weighted by their area.
  const storeys = new Map<string, { weighted: number; area: number; highest: number }>();
  for (const { id, block } of blocksOf(text('.buildingpart.gml'), 'bu-ext2d:BuildingPart')) {
    const floors = numberIn(block, 'bu-ext2d:numberOfFloorsAboveGround') ?? 0;
    const [outer] = ringsOf(block);
    const area = outer ? Math.abs(ringArea(outer)) : 0;
    const buildingId = id.replace(/_part\d+$/, '');
    const entry = storeys.get(buildingId) ?? { weighted: 0, area: 0, highest: 0 };
    if (floors > 0) {
      entry.weighted += floors * area;
      entry.area += area;
    }
    entry.highest = Math.max(entry.highest, floors);
    storeys.set(buildingId, entry);
  }

  const buildings: CatastroBuilding[] = [];
  for (const { id, block } of blocksOf(text('.building.gml'), 'bu-ext2d:Building')) {
    const condition = between(block, '<bu-core2d:conditionOfConstruction', '</bu-core2d:conditionOfConstruction>', 0, block.length);
    if (condition === 'ruin') continue;
    const parts = storeys.get(id);
    // Nothing above ground (basements, pools, open yards): nothing to draw.
    if (!parts || parts.highest <= 0 || parts.area <= 0) continue;
    const rings = ringsOf(block);
    if (rings.length === 0 || rings[0].length < 6) continue;
    const levels = Math.max(1, Math.round(parts.weighted / parts.area));
    const use = between(block, '<bu-ext2d:currentUse', '</bu-ext2d:currentUse>', 0, block.length) ?? '';
    buildings.push({
      id: `c${id.replace('ES.SDGC.BU.', '')}`,
      kind: KIND_BY_USE[use] ?? 'other',
      name: null,
      facility: null,
      levels,
      height: levels * metersPerLevel,
      minHeight: 0,
      rings: rings.map((ring) => {
        const latLon: LatLon[] = [];
        for (let i = 0; i < ring.length; i += 2) latLon.push(utmToLatLon(ring[i], ring[i + 1], zone));
        return latLon;
      }),
      dwellings: numberIn(block, 'bu-ext2d:numberOfDwellings') ?? 0,
      floorArea: numberIn(block, 'bu-ext2d:value') ?? 0,
      year: yearOf(between(block, '<bu-core2d:beginning', '</bu-core2d:beginning>', 0, block.length)),
    });
  }
  return buildings;
};

/**
 * Every building of the province: downloads what is not cached yet.
 * @param root project root, for the cache directory
 */
export const loadCatastroBuildings = async (
  config: CatastroConfig,
  root: string,
  metersPerLevel: number,
  log: (message: string) => void,
): Promise<CatastroBuilding[]> => {
  const cacheDir = join(root, config.cacheDir);
  await mkdir(cacheDir, { recursive: true });
  const feedFile = join(cacheDir, 'feed.xml');
  let feed: string;
  try {
    feed = await readFile(feedFile, 'latin1');
  } catch {
    log(`catastro: descargando el índice ${config.feed}`);
    const bytes = await download(config.feed);
    await writeFile(feedFile, bytes);
    feed = new TextDecoder('latin1').decode(bytes);
  }
  const urls = zipUrlsOf(feed);
  if (urls.length === 0) throw new Error(`El índice del Catastro no trae municipios: ${config.feed}`);

  const files = urls.map((url) => join(cacheDir, decodeURIComponent(url.slice(url.lastIndexOf('/') + 1))));
  let downloaded = 0;
  let next = 0;
  const worker = async () => {
    while (next < urls.length) {
      const index = next;
      next += 1;
      try {
        await readFile(files[index]);
      } catch {
        // URLs carry the municipality's name with spaces and Latin-1 letters.
        const url = encodeURI(urls[index]);
        await writeFile(files[index], await download(url));
        downloaded += 1;
        if (downloaded % 10 === 0) log(`catastro: ${downloaded} municipios descargados…`);
      }
    }
  };
  await Promise.all(Array.from({ length: DOWNLOAD_CONCURRENCY }, worker));
  if (downloaded > 0) log(`catastro: ${downloaded} municipios descargados a ${config.cacheDir}`);

  const buildings: CatastroBuilding[] = [];
  for (const file of files) {
    const zip = new Uint8Array(await readFile(file));
    for (const building of parseCatastroZip(zip, config.zone, metersPerLevel)) buildings.push(building);
  }
  log(`catastro: ${buildings.length} edificios de ${files.length} municipios`);
  return buildings;
};

/** Grid cell for the lookup of buildings by position, degrees (~200 m). */
const CELL = 0.002;

const insideRing = (lat: number, lon: number, ring: LatLon[]): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [latI, lonI] = ring[i];
    const [latJ, lonJ] = ring[j];
    if (latI > lat !== latJ > lat && lon < ((lonJ - lonI) * (lat - latI)) / (latJ - latI) + lonI) inside = !inside;
  }
  return inside;
};

/** Share of the way from each vertex to the centre where the samples sit. */
const SAMPLE_INSET = 0.25;

/**
 * The Catastro building that holds most of an OSM outline: its centre and a
 * point near each corner, so a U-shaped school whose centre is the playground
 * still finds its building. Null when none holds any.
 */
const coveringBuilding = (ring: LatLon[], catastro: CatastroBuilding[], cells: Map<string, number[]>): CatastroBuilding | null => {
  const lat = ring.reduce((sum, [value]) => sum + value, 0) / ring.length;
  const lon = ring.reduce((sum, [, value]) => sum + value, 0) / ring.length;
  const samples: LatLon[] = [[lat, lon], ...ring.map(([a, b]): LatLon => [a + (lat - a) * SAMPLE_INSET, b + (lon - b) * SAMPLE_INSET])];
  const hits = new Map<number, number>();
  for (const [sampleLat, sampleLon] of samples) {
    for (const index of cells.get(`${Math.floor(sampleLat / CELL)},${Math.floor(sampleLon / CELL)}`) ?? []) {
      if (insideRing(sampleLat, sampleLon, catastro[index].rings[0])) hits.set(index, (hits.get(index) ?? 0) + 1);
    }
  }
  let best: number | null = null;
  for (const [index, count] of hits) if (best === null || count > (hits.get(best) ?? 0)) best = index;
  return best === null ? null : catastro[best];
};

/** Points per side of the grid that measures how much of an OSM outline the Catastro covers. */
const COVER_GRID = 6;
/**
 * Share of an OSM outline under Catastro buildings above which it is the same
 * building traced a few meters off, not one the Catastro lacks.
 */
const MAX_COVERED_SHARE = 0.15;

/** Share of an outline's grid points that fall inside some Catastro building. */
const coveredShare = (ring: LatLon[], catastro: CatastroBuilding[], cells: Map<string, number[]>): number => {
  let minLat = Infinity;
  let minLon = Infinity;
  let maxLat = -Infinity;
  let maxLon = -Infinity;
  for (const [lat, lon] of ring) {
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
  }
  let inside = 0;
  let covered = 0;
  for (let i = 0; i < COVER_GRID; i += 1) {
    for (let j = 0; j < COVER_GRID; j += 1) {
      const lat = minLat + ((i + 0.5) / COVER_GRID) * (maxLat - minLat);
      const lon = minLon + ((j + 0.5) / COVER_GRID) * (maxLon - minLon);
      if (!insideRing(lat, lon, ring)) continue;
      inside += 1;
      const candidates = cells.get(`${Math.floor(lat / CELL)},${Math.floor(lon / CELL)}`) ?? [];
      if (candidates.some((index) => insideRing(lat, lon, catastro[index].rings[0]))) covered += 1;
    }
  }
  return inside > 0 ? covered / inside : 0;
};

/**
 * What OSM knows that the Catastro does not: names, public services, and the
 * buildings the Catastro leaves out of its open data (big plants filed as
 * special properties, like Sniace or Solvay in Torrelavega; supermarkets, sheds
 * and new builds it does not have yet).
 * Each OSM building with a name or a service passes them to the Catastro
 * building that holds most of it; OSM's own shapes are then dropped, so
 * nothing is drawn twice. An OSM building with no Catastro building under it
 * keeps its OSM shape: a public service always (the census must not lose it),
 * anything else when the Catastro covers less than MAX_COVERED_SHARE of it.
 * Kept buildings have no official homes, so no residents.
 * @returns how many OSM buildings found their Catastro building, and the OSM shapes to keep
 */
export const mergeOsmDetails = (
  catastro: CatastroBuilding[],
  osm: FeatureBuilding[],
): { matched: number; lost: number; services: FeatureBuilding[]; extras: FeatureBuilding[] } => {
  const cells = new Map<string, number[]>();
  catastro.forEach((building, index) => {
    let minLat = Infinity;
    let minLon = Infinity;
    let maxLat = -Infinity;
    let maxLon = -Infinity;
    for (const [lat, lon] of building.rings[0]) {
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
      minLon = Math.min(minLon, lon);
      maxLon = Math.max(maxLon, lon);
    }
    for (let i = Math.floor(minLat / CELL); i <= Math.floor(maxLat / CELL); i += 1) {
      for (let j = Math.floor(minLon / CELL); j <= Math.floor(maxLon / CELL); j += 1) {
        const key = `${i},${j}`;
        const list = cells.get(key);
        if (list) list.push(index);
        else cells.set(key, [index]);
      }
    }
  });

  let matched = 0;
  let lost = 0;
  const services: FeatureBuilding[] = [];
  const extras: FeatureBuilding[] = [];
  for (const building of osm) {
    const target = coveringBuilding(building.rings[0], catastro, cells);
    if (!target) {
      if (building.facility) services.push(building);
      else if (coveredShare(building.rings[0], catastro, cells) < MAX_COVERED_SHARE) extras.push(building);
      else if (building.name) lost += 1;
      continue;
    }
    if (!building.name && !building.facility) continue;
    matched += 1;
    target.name ??= building.name;
    if (building.facility && !target.facility) {
      target.facility = building.facility;
      // A school or a town hall is a public building, whatever else the Catastro files it under.
      if (target.dwellings === 0) target.kind = 'civic';
    }
  }
  return { matched, lost, services, extras };
};
