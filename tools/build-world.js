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
 *
 * Chunks are written in the binary format (src/shared/chunk-codec.js). Pass
 * `--format json` for human-readable chunks while debugging the pipeline; the
 * game reads either, as the manifest says.
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CHUNK_FORMAT_VERSION, encodeChunk } from '../src/shared/chunk-codec.js';
import { createProjector } from '../src/shared/projection.js';
import { chunkFeatures } from './lib/chunker.js';
import { osmToFeatures } from './lib/osm-to-features.js';
import { generateSyntheticCity } from './lib/synthetic-city.js';
import { fetchOverpass } from './lib/overpass.js';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * @param {string[]} argv
 * @returns {Record<string, string | boolean>}
 */
const parseArgs = (argv) => {
  const args = {};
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

/**
 * Picks a sensible spawn: the start of a road close to the world origin.
 * @param {Map<string, any>} chunks
 * @returns {{ x: number, z: number }}
 */
const findSpawn = (chunks) => {
  const water = [];
  for (const chunk of chunks.values()) {
    for (const area of chunk.areas) if (area.kind === 'water') water.push(area.ring);
  }

  /**
   * Ray casting point-in-polygon on a flat [x, z, ...] ring.
   * @param {number[]} ring
   * @param {number} x
   * @param {number} z
   * @returns {boolean}
   */
  const inside = (ring, x, z) => {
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

  let best = null;
  let bestDistance = Infinity;

  for (const chunk of chunks.values()) {
    for (const road of chunk.roads) {
      for (let i = 0; i + 1 < road.path.length; i += 2) {
        const x = road.path[i];
        const z = road.path[i + 1];
        const distance = Math.hypot(x, z);
        if (distance >= bestDistance) continue;
        // Never start on a bridge: the player would be standing over water.
        if (water.some((ring) => inside(ring, x, z))) continue;
        bestDistance = distance;
        best = { x, z };
      }
    }
  }
  return best ?? { x: 0, z: 0 };
};

/**
 * @param {string} source
 * @param {object} config
 * @param {import('../src/shared/projection.js').Projector} projector
 * @param {string | undefined} inputPath
 */
const loadFeatures = async (source, config, projector, inputPath) => {
  if (source === 'demo') {
    return generateSyntheticCity(config, projector);
  }

  if (source === 'overpass') {
    const osmJson = await fetchOverpass(config);
    return osmToFeatures(osmJson, config);
  }

  if (source === 'file') {
    if (!inputPath) throw new Error('--source file necesita --input <ruta al JSON de Overpass>');
    try {
      const raw = await readFile(resolve(PROJECT_ROOT, inputPath), 'utf8');
      return osmToFeatures(JSON.parse(raw), config);
    } catch (error) {
      throw new Error(`No se pudo leer ${inputPath}: ${error.message}`, { cause: error });
    }
  }

  throw new Error(`Fuente desconocida: ${source}. Usa demo | overpass | file.`);
};

const main = async () => {
  const args = parseArgs(process.argv.slice(2));
  const source = String(args.source ?? 'demo');
  const format = String(args.format ?? 'bin');
  if (format !== 'bin' && format !== 'json') throw new Error(`Formato desconocido: ${format}. Usa bin | json.`);
  const configPath = resolve(PROJECT_ROOT, String(args.config ?? 'config/world.config.json'));

  const config = JSON.parse(await readFile(configPath, 'utf8'));
  const outputDir = resolve(PROJECT_ROOT, String(args.out ?? config.outputDir));
  const chunksDir = join(outputDir, 'chunks');

  const projector = createProjector(config.origin.lat, config.origin.lon);

  console.log(`[aftermap] fuente: ${source}`);
  console.log(`[aftermap] origen: ${config.origin.lat}, ${config.origin.lon}`);

  const startedAt = Date.now();
  const features = await loadFeatures(source, config, projector, args.input && String(args.input));
  const { chunks, bounds, stats } = chunkFeatures(features, projector, config);

  if (chunks.size === 0) throw new Error('El pipeline no ha producido ningún chunk.');

  await rm(outputDir, { recursive: true, force: true });
  await mkdir(chunksDir, { recursive: true });

  let bytes = 0;
  const index = [];

  for (const chunk of chunks.values()) {
    if (format === 'bin') {
      const payload = new Uint8Array(encodeChunk(chunk, config.chunkSize));
      bytes += payload.byteLength;
      await writeFile(join(chunksDir, `${chunk.key}.bin`), payload);
    } else {
      const payload = JSON.stringify(chunk);
      bytes += Buffer.byteLength(payload);
      await writeFile(join(chunksDir, `${chunk.key}.json`), payload, 'utf8');
    }
    index.push({
      key: chunk.key,
      cx: chunk.cx,
      cz: chunk.cz,
      counts: {
        buildings: chunk.buildings.length,
        roads: chunk.roads.length,
        areas: chunk.areas.length,
      },
    });
  }

  index.sort((a, b) => a.cz - b.cz || a.cx - b.cx);

  const manifest = {
    name: config.name,
    source,
    attribution: source === 'demo' ? 'Ciudad sintética generada por el pipeline' : config.attribution,
    generatedAt: new Date().toISOString(),
    origin: config.origin,
    chunkSize: config.chunkSize,
    // How chunks/<key>.<format> are encoded; worlds without it are JSON.
    format,
    formatVersion: format === 'bin' ? CHUNK_FORMAT_VERSION : undefined,
    bounds,
    spawn: findSpawn(chunks),
    stats,
    chunks: index,
  };

  await writeFile(join(outputDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(
    `[aftermap] ${stats.buildings} edificios, ${stats.roads} viales, ${stats.areas} áreas ` +
      `-> ${chunks.size} chunks de ${config.chunkSize} m en ${format} (${(bytes / 1024 / 1024).toFixed(2)} MB) en ${seconds} s`,
  );
  console.log(`[aftermap] spawn: ${manifest.spawn.x.toFixed(1)}, ${manifest.spawn.z.toFixed(1)}`);
  console.log(`[aftermap] salida: ${outputDir}`);
};

main().catch((error) => {
  console.error(`[aftermap] ERROR: ${error.message}`);
  if (error.cause) console.error(`           causa: ${error.cause}`);
  process.exitCode = 1;
});
