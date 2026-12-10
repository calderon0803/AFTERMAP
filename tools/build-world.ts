#!/usr/bin/env node
/**
 * AFTERMAP world pipeline (layer 2).
 *
 * Reads cartography, projects it to a local metric plane, cuts it into chunks and
 * writes static files the game can stream. Runs offline: the browser never parses
 * OSM, it only fetches chunks that are already game geometry.
 *
 *   node tools/build-world.js --source demo
 *   node tools/build-world.js --source overpass
 *   node tools/build-world.js --source file --input data/raw/santander.json
 *   node tools/build-world.js --source geofabrik --config config/cantabria.config.json
 *   node tools/build-world.js --source pbf --input data/raw/x.osm.pbf --config ...
 *
 * `geofabrik` downloads the regional extract named in the config (once, to
 * data/raw/) and reads it like `pbf`. With a `boundary` in the config, the
 * world is cut to that administrative border.
 *
 * Chunks are written in the binary format (src/shared/chunk-codec.js), packed
 * by region and gzip-compressed (src/shared/region-pack.js). Pass
 * `--format json` for human-readable chunks while debugging the pipeline; the
 * game reads either, as the manifest says.
 */

import { createWriteStream } from 'node:fs';
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { CHUNK_FORMAT_VERSION, encodeChunk } from '../src/shared/chunk-codec.ts';
import { createProjector } from '../src/shared/projection.ts';
import { encodeRegionPack, REGION_PACK_VERSION, REGION_SIZE, regionOf } from '../src/shared/region-pack.ts';
import { buildBoundary, simplifiedBoundary } from './lib/boundary.ts';
import { buildCensus, flatRingStats, publicSpots, summaryOf } from './lib/census.ts';
import type { BuildingDetails, MunicipalityShape, SpotInput } from './lib/census.ts';
import { createPolygonIndex } from '../src/shared/polygon-index.ts';
import { loadElevation } from './lib/elevation.ts';
import { chunkFeatures } from './lib/chunker.ts';
import { isWantedNode, isWantedRelation, isWantedWay, osmToFeatures } from './lib/osm-to-features.ts';
import { readOsmPbf } from './lib/pbf-reader.ts';
import { loadCatastroBuildings, mergeOsmDetails } from './lib/catastro.ts';
import { generateSyntheticCity } from './lib/synthetic-city.ts';
import { fetchOverpass } from './lib/overpass.ts';
import type { Projector } from '../src/shared/projection.ts';
import type { ChunkData, WorldBounds, WorldManifest } from '../src/shared/types.ts';
import type { Boundary } from './lib/boundary.ts';
import type { Features, OsmElement, Tags, WorldConfig } from './lib/osm-types.ts';

/** Tolerance of the border outline the game receives, in meters. */
const BOUNDARY_TOLERANCE = 8;
/** Tolerance of each municipality's outline, in meters: drawn up close, so finer. */
const MUNICIPALITY_TOLERANCE = 4;

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const parseArgs = (argv: string[]): Record<string, string | boolean> => {
  const args: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--')) continue;
    const name = argv[i].slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args[name] = next;
      i += 1;
    } else {
      args[name] = true;
    }
  }
  return args;
};

/** A start needs a town around it: at least this many buildings in its chunk. */
const SPAWN_MIN_BUILDINGS = 4;
/** Nearest chunks searched for a municipality's start, before widening the search. */
const SPAWN_SEARCH_CHUNKS = 16;

/** Ray casting point-in-polygon on a flat [x, z, ...] ring. */
const insideRing = (ring: number[], x: number, z: number): boolean => {
  let hit = false;
  const count = ring.length / 2;
  for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
    const xi = ring[i * 2];
    const zi = ring[i * 2 + 1];
    const xj = ring[j * 2];
    const zj = ring[j * 2 + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
};

/** A chunk with a few buildings and its street points (inside the chunk), as [x, z, ...]. */
type StreetChunk = { chunk: ChunkData; points: number[] };

/** Chunks a game can start in: some town around, and at least one street. */
const streetChunks = (chunks: Map<string, ChunkData>, chunkSize: number): StreetChunk[] => {
  const result: StreetChunk[] = [];
  for (const chunk of chunks.values()) {
    if (chunk.buildings.length < SPAWN_MIN_BUILDINGS) continue;
    const x0 = chunk.cx * chunkSize;
    const z0 = chunk.cz * chunkSize;
    const points: number[] = [];
    for (const road of chunk.roads) {
      for (let i = 0; i + 1 < road.path.length; i += 2) {
        const x = road.path[i];
        const z = road.path[i + 1];
        if (x >= x0 && x < x0 + chunkSize && z >= z0 && z < z0 + chunkSize) points.push(x, z);
      }
    }
    if (points.length > 0) result.push({ chunk, points });
  }
  return result;
};

/**
 * The street point nearest to a target where a game can start: on dry land,
 * inside the border and outside every footprint, so
 * never on a bridge and never inside a block.
 * @returns null when none of the nearby chunks has such a point
 */
const nearestStart = (
  candidates: StreetChunk[],
  chunkSize: number,
  target: { x: number; z: number },
  boundary: Boundary | null,
): { x: number; z: number } | null => {
  const distanceTo = (x: number, z: number): number => Math.hypot(x - target.x, z - target.z);
  const nearby = candidates
    .map((candidate) => ({ candidate, distance: distanceTo((candidate.chunk.cx + 0.5) * chunkSize, (candidate.chunk.cz + 0.5) * chunkSize) }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, SPAWN_SEARCH_CHUNKS);

  const points: { x: number; z: number; distance: number; chunk: ChunkData }[] = [];
  for (const { candidate } of nearby) {
    for (let i = 0; i < candidate.points.length; i += 2) {
      const x = candidate.points[i];
      const z = candidate.points[i + 1];
      points.push({ x, z, distance: distanceTo(x, z), chunk: candidate.chunk });
    }
  }
  points.sort((a, b) => a.distance - b.distance);

  for (const { x, z, chunk } of points) {
    if (boundary && !boundary.index.contains(x, z)) continue;
    if (chunk.areas.some((area) => area.kind === 'water' && insideRing(area.ring, x, z))) continue;
    if (chunk.buildings.some((building) => insideRing(building.ring, x, z))) continue;
    return { x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10 };
  }
  return null;
};

/** Area-weighted centre of the largest ring: where a municipality's label would go. */
const centreOfLargest = (rings: number[][]): { x: number; z: number } | null => {
  let best: { x: number; z: number } | null = null;
  let bestArea = 0;
  for (const ring of rings) {
    let area = 0;
    let cx = 0;
    let cz = 0;
    const count = ring.length / 2;
    for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
      const cross = ring[j * 2] * ring[i * 2 + 1] - ring[i * 2] * ring[j * 2 + 1];
      area += cross;
      cx += (ring[j * 2] + ring[i * 2]) * cross;
      cz += (ring[j * 2 + 1] + ring[i * 2 + 1]) * cross;
    }
    if (Math.abs(area) > bestArea) {
      bestArea = Math.abs(area);
      best = { x: cx / (3 * area), z: cz / (3 * area) };
    }
  }
  return best;
};

/**
 * The municipalities a game can be played in.
 *
 * Each one is an OSM administrative relation of level 8 with an INE code. Its
 * dot goes on its capital (the `admin_centre` member, else its `label`, else
 * the middle of its land), and only municipalities whose dot falls inside the
 * world's border are kept: an extract also holds the neighbours across it.
 * Their outlines become the land the player governs.
 */
const findMunicipalities = (relations: OsmElement[], projector: Projector, boundary: Boundary | null): MunicipalityShape[] => {
  const result: MunicipalityShape[] = [];
  for (const relation of relations) {
    const name = relation.tags?.name;
    const ine = relation.tags?.['ine:municipio'];
    // Only real municipalities: shared land such as the Mancomunidad de
    // Campoo-Cabuérniga is level 8 too, but has no INE municipality code.
    if (!name || !ine) continue;
    let shape: Boundary | null = null;
    try {
      shape = buildBoundary(relation, projector);
    } catch {
      // A neighbour cut by the extract: its outline does not close.
      continue;
    }
    const members = relation.members ?? [];
    const anchor = members.find((member) => member.role === 'admin_centre' && member.lat !== undefined)
      ?? members.find((member) => member.role === 'label' && member.lat !== undefined);
    let centre: { x: number; z: number } | null = null;
    if (anchor) {
      const [x, z] = projector.toWorld(anchor.lat as number, anchor.lon as number);
      centre = { x, z };
    } else {
      centre = centreOfLargest(shape.outers);
    }
    if (!centre || (boundary && !boundary.index.contains(centre.x, centre.z))) continue;

    const population = Number(relation.tags?.population);
    result.push({
      ine,
      name,
      x: Math.round(centre.x),
      z: Math.round(centre.z),
      population: Number.isFinite(population) && population > 0 ? population : null,
      index: shape.index,
      boundary: simplifiedBoundary(shape, MUNICIPALITY_TOLERANCE),
    });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name, 'es'));
};

/**
 * A world without municipalities (the synthetic city) is governed as one:
 * the world's border, or its bounding box.
 */
const wholeWorld = (name: string, bounds: WorldBounds, boundary: Boundary | null, spawn: { x: number; z: number }): MunicipalityShape => {
  const box = [bounds.minX, bounds.minZ, bounds.maxX, bounds.minZ, bounds.maxX, bounds.maxZ, bounds.minX, bounds.maxZ];
  const rings = boundary ? simplifiedBoundary(boundary, MUNICIPALITY_TOLERANCE) : { outers: [box], inners: [] };
  return {
    ine: 'mundo',
    name,
    x: Math.round(spawn.x),
    z: Math.round(spawn.z),
    population: null,
    index: boundary ? boundary.index : createPolygonIndex([box]),
    boundary: rings,
  };
};

/**
 * Downloads the configured Geofabrik extract unless it is already on disk.
 * @returns path of the .osm.pbf, relative to the project
 */
const ensureExtract = async (config: WorldConfig): Promise<string> => {
  const { url, file } = config.geofabrik ?? {};
  if (!url || !file) throw new Error('La configuración no tiene "geofabrik": { "url", "file" }');
  const target = resolve(PROJECT_ROOT, file);
  try {
    await access(target);
    console.log(`[aftermap] extracto ya descargado: ${file} (bórralo para actualizarlo)`);
    return file;
  } catch {
    // not there yet
  }
  console.log(`[aftermap] descargando ${url}`);
  await mkdir(dirname(target), { recursive: true });
  const response = await fetch(url, { headers: { 'User-Agent': 'aftermap-world-pipeline/0.1' } });
  if (!response.ok || !response.body) throw new Error(`Geofabrik respondió HTTP ${response.status}`);
  // Written under a temporary name: an interrupted download must not look complete.
  // The DOM and Node typings disagree on ReadableStream; at runtime it is Node's own.
  await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), createWriteStream(`${target}.part`));
  await rename(`${target}.part`, target);
  return file;
};

/**
 * Whether a relation is the configured border.
 */
/** Municipalities: the places a game can start in. */
const isMunicipality = (tags: Tags): boolean => tags.boundary === 'administrative' && tags.admin_level === '8';

const borderMatcher = (config: WorldConfig): ((tags: Tags) => boolean) => {
  const wanted = config.boundary;
  if (!wanted) return () => false;
  return (tags) =>
    tags.boundary === 'administrative' &&
    (wanted.adminLevel === undefined || tags.admin_level === String(wanted.adminLevel)) &&
    tags.name === wanted.name;
};

const loadFeatures = async (
  source: string,
  config: WorldConfig,
  projector: Projector,
  inputPath: string | undefined,
): Promise<{ features: Features; boundary: Boundary | null; municipalities: OsmElement[] }> => {
  if (source === 'demo') {
    return { features: generateSyntheticCity(config, projector), boundary: null, municipalities: [] };
  }

  if (source === 'overpass') {
    const osmJson = await fetchOverpass(config);
    return { features: osmToFeatures(osmJson, config), boundary: null, municipalities: [] };
  }

  if (source === 'pbf' || source === 'geofabrik') {
    const file = source === 'geofabrik' ? await ensureExtract(config) : inputPath;
    if (!file) throw new Error('--source pbf necesita --input <ruta al .osm.pbf>');
    const isBorder = borderMatcher(config);
    const startedAt = Date.now();
    const osm = await readOsmPbf(resolve(PROJECT_ROOT, file), {
      keepWay: isWantedWay,
      keepNode: isWantedNode,
      keepRelation: (tags) => isWantedRelation(tags) || isBorder(tags) || isMunicipality(tags),
      log: (message) => console.log(`[aftermap] pbf (${((Date.now() - startedAt) / 1000).toFixed(1)} s): ${message}`),
    });

    let boundary: Boundary | null = null;
    if (config.boundary) {
      const [relation] = osm.relationsWhere(isBorder);
      if (!relation) throw new Error(`No está la frontera "${config.boundary.name}" en ${file}`);
      boundary = buildBoundary(relation, projector);
      const vertices = boundary.outers.reduce((sum, ring) => sum + ring.length / 2, 0);
      console.log(`[aftermap] frontera: relación ${relation.id}, ${boundary.outers.length} anillos, ${vertices} vértices`);
    }
    // Municipality outlines become the land each game governs, not features to draw.
    const municipalities = osm.relationsWhere(isMunicipality);
    const elements = function* () {
      for (const element of osm.elements()) if (!(element.type === 'relation' && isMunicipality(element.tags ?? {}))) yield element;
    };
    const features = osmToFeatures({ elements: elements() }, config);
    if (config.catastro) {
      // The Catastro has every building; OSM keeps the names and public services.
      const log = (message: string) => console.log(`[aftermap] ${message}`);
      const catastro = await loadCatastroBuildings(config.catastro, PROJECT_ROOT, config.buildings.metersPerLevel, log);
      const { matched, lost, services, extras } = mergeOsmDetails(catastro, features.buildings);
      log(
        `catastro: ${matched} nombres y servicios de OSM pasados a sus edificios; ` +
          `${services.length} servicios públicos y ${extras.length} edificios más que el Catastro no tiene se quedan con su forma de OSM; ` +
          `${lost} nombres sin edificio`,
      );
      features.buildings = [...catastro, ...services, ...extras];
    }
    return { features, boundary, municipalities };
  }

  if (source === 'file') {
    if (!inputPath) throw new Error('--source file necesita --input <ruta al JSON de Overpass>');
    try {
      const raw = await readFile(resolve(PROJECT_ROOT, inputPath), 'utf8');
      return { features: osmToFeatures(JSON.parse(raw), config), boundary: null, municipalities: [] };
    } catch (error) {
      throw new Error(`No se pudo leer ${inputPath}: ${(error as Error).message}`, { cause: error });
    }
  }

  throw new Error(`Fuente desconocida: ${source}. Usa demo | overpass | file | pbf | geofabrik.`);
};

const main = async () => {
  const args = parseArgs(process.argv.slice(2));
  const source = String(args.source ?? 'demo');
  const format = String(args.format ?? 'bin');
  if (format !== 'bin' && format !== 'json') throw new Error(`Formato desconocido: ${format}. Usa bin | json.`);
  const configPath = resolve(PROJECT_ROOT, String(args.config ?? 'config/world.config.json'));

  const config: WorldConfig = JSON.parse(await readFile(configPath, 'utf8'));
  const outputDir = resolve(PROJECT_ROOT, String(args.out ?? config.outputDir));
  const regionsDir = join(outputDir, 'regions');

  const projector = createProjector(config.origin.lat, config.origin.lon);

  console.log(`[aftermap] fuente: ${source}`);
  console.log(`[aftermap] origen: ${config.origin.lat}, ${config.origin.lon}`);

  const startedAt = Date.now();
  const { features, boundary, municipalities: municipalityRelations } = await loadFeatures(source, config, projector, args.input ? String(args.input) : undefined);
  const { chunks, bounds, stats } = chunkFeatures(features, projector, config, boundary);

  if (chunks.size === 0) throw new Error('El pipeline no ha producido ningún chunk.');

  // Relief: a grid of height samples per chunk, edges shared with the neighbours.
  const elevation = source === 'demo' ? undefined : config.elevation;
  if (elevation) {
    const margin = config.chunkSize;
    const [north, west] = projector.toGeo(bounds.minX - margin, bounds.minZ - margin);
    const [south, east] = projector.toGeo(bounds.maxX + margin, bounds.maxZ + margin);
    const sample = await loadElevation(elevation, { south, west, north, east }, resolve(PROJECT_ROOT, elevation.cacheDir), (message) =>
      console.log(`[aftermap] ${message}`),
    );
    const n = elevation.samples;
    const step = config.chunkSize / (n - 1);
    let highest = -Infinity;
    for (const chunk of chunks.values()) {
      const heights: number[] = new Array(n * n);
      for (let j = 0; j < n; j += 1) {
        for (let i = 0; i < n; i += 1) {
          const [lat, lon] = projector.toGeo(chunk.cx * config.chunkSize + i * step, chunk.cz * config.chunkSize + j * step);
          // Near the coast the dataset dips into the sea floor; land never goes below the sea.
          const meters = Math.max(0, sample(lat, lon));
          heights[j * n + i] = Math.round(meters * 10) / 10;
          highest = Math.max(highest, meters);
        }
      }
      chunk.terrain = { samples: n, heights };
    }
    console.log(`[aftermap] relieve: ${n}×${n} alturas por chunk, máximo ${highest.toFixed(0)} m`);
  }

  await rm(outputDir, { recursive: true, force: true });
  await mkdir(regionsDir, { recursive: true });

  // Encode every chunk, then pack them by region.
  let rawBytes = 0;
  let packedBytes = 0;
  const regions = new Map<string, { rx: number; rz: number; entries: { slot: number; bytes: Uint8Array }[] }>();
  for (const chunk of chunks.values()) {
    const raw =
      format === 'bin'
        ? new Uint8Array(encodeChunk(chunk, config.chunkSize))
        : new TextEncoder().encode(JSON.stringify(chunk));
    rawBytes += raw.byteLength;
    const bytes = gzipSync(raw, { level: 9 });
    const { rx, rz, key, slot } = regionOf(chunk.cx, chunk.cz);
    const region = regions.get(key) ?? { rx, rz, entries: [] };
    region.entries.push({ slot, bytes });
    regions.set(key, region);
  }
  for (const [key, region] of regions) {
    const pack = encodeRegionPack(region.rx, region.rz, region.entries, true);
    packedBytes += pack.byteLength;
    await writeFile(join(regionsDir, `${key}.pack`), pack);
  }

  // The default spawn (centre of the synthetic city), and the municipalities with their census.
  const starts = streetChunks(chunks, config.chunkSize);
  const spawn = nearestStart(starts, config.chunkSize, { x: 0, z: 0 }, boundary) ?? { x: 0, z: 0 };
  const shapes = findMunicipalities(municipalityRelations, projector, boundary);
  if (shapes.length === 0) shapes.push(wholeWorld(config.name, bounds, boundary, spawn));
  const details = new Map<string, BuildingDetails>();
  for (const building of features.buildings) {
    if (building.facility || building.dwellings !== undefined || building.year !== undefined) {
      details.set(building.id, { facility: building.facility ?? null, dwellings: building.dwellings, floorArea: building.floorArea, year: building.year });
    }
  }
  // Open-air leisure: in meters, the public places only, to their municipality.
  const flat = (ring: [number, number][]): number[] => ring.flatMap(([lat, lon]) => projector.toWorld(lat, lon));
  const leisure: SpotInput[] = (features.leisure ?? []).map((place) => {
    const ring = place.ring ? flat(place.ring) : null;
    const stats = ring ? flatRingStats(ring) : null;
    const [x, z] = stats ? [stats.x, stats.z] : projector.toWorld(...(place.point as [number, number]));
    return { id: place.id, kind: place.kind, sport: place.sport, name: place.name, access: place.access, x, z, area: stats?.area ?? 0, ring };
  });
  const { spots, dropped } = publicSpots(leisure, (features.schoolGrounds ?? []).map(flat));
  console.log(
    `[aftermap] ocio al aire libre: ${spots.length} sitios públicos de ${leisure.length} ` +
      `(fuera: ${Object.entries(dropped).map(([why, count]) => `${count} ${why}`).join(', ')})`,
  );
  const censuses = buildCensus(shapes, chunks.values(), details, spots);
  const municipalitiesDir = join(outputDir, 'municipalities');
  await mkdir(municipalitiesDir, { recursive: true });
  let censusBytes = 0;
  for (const census of censuses) {
    const json = JSON.stringify(census);
    censusBytes += json.length;
    await writeFile(join(municipalitiesDir, `${census.ine}.json`), json, 'utf8');
  }
  const municipalities = censuses.map(summaryOf);

  const manifest: WorldManifest = {
    name: config.name,
    source,
    attribution: source === 'demo' ? 'Ciudad sintética generada por el pipeline' : config.attribution,
    generatedAt: new Date().toISOString(),
    origin: config.origin,
    chunkSize: config.chunkSize,
    // How each chunk payload is encoded.
    format,
    formatVersion: format === 'bin' ? CHUNK_FORMAT_VERSION : undefined,
    // Where the chunks are: regions/<rx>_<rz>.pack (src/shared/region-pack.js).
    layout: { type: 'regions', version: REGION_PACK_VERSION, regionSize: REGION_SIZE, compression: 'gzip' },
    regions: [...regions.keys()].sort(),
    bounds,
    // The border the player cannot cross; absent for worlds without one.
    boundary: boundary ? simplifiedBoundary(boundary, BOUNDARY_TOLERANCE) : null,
    terrain: elevation ? { samples: elevation.samples, source: elevation.attribution } : null,
    spawn,
    municipalities,
    stats,
  };

  await writeFile(join(outputDir, 'manifest.json'), JSON.stringify(manifest), 'utf8');

  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  const mb = (value: number): string => (value / 1024 / 1024).toFixed(2);
  console.log(
    `[aftermap] ${stats.buildings} edificios, ${stats.roads} viales, ${stats.areas} áreas ` +
      `-> ${chunks.size} chunks de ${config.chunkSize} m en ${regions.size} regiones, ${format} ` +
      `(${mb(rawBytes)} MB, ${mb(packedBytes)} MB comprimido) en ${seconds} s`,
  );
  console.log(`[aftermap] inicio por defecto: ${manifest.spawn.x.toFixed(1)}, ${manifest.spawn.z.toFixed(1)} · ${municipalities.length} municipios con su censo (${mb(censusBytes)} MB)`);
  console.log(`[aftermap] salida: ${outputDir}`);
};

main().catch((error) => {
  console.error(`[aftermap] ERROR: ${error.message}`);
  if (error.cause) console.error(`           causa: ${error.cause}`);
  process.exitCode = 1;
});
