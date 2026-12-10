/**
 * Overpass API client for the world pipeline.
 * Runs in Node only, offline with respect to the game: the browser never talks to Overpass.
 */

import type { OsmElement, WorldConfig } from './osm-types.ts';

/**
 * Builds the Overpass QL query for one bbox.
 * `out geom` gives us node coordinates inline, which avoids a second resolution pass.
 */
export const buildQuery = (bbox: { south: number, west: number, north: number, east: number }, timeoutSeconds: number): string => {
  const box = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
  return `[out:json][timeout:${timeoutSeconds}];
(
  way["building"](${box});
  relation["building"]["type"="multipolygon"](${box});
  way["highway"](${box});
  way["railway"~"^(rail|narrow_gauge|light_rail|tram|preserved|disused)$"](${box});
  way["natural"="water"](${box});
  relation["natural"="water"]["type"="multipolygon"](${box});
  way["waterway"="riverbank"](${box});
  way["leisure"~"^(park|garden)$"](${box});
  relation["leisure"~"^(park|garden)$"]["type"="multipolygon"](${box});
  nwr["leisure"~"^(playground|pitch|skatepark|fitness_station|outdoor_fitness|track)$"](${box});
  way["amenity"~"^(school|kindergarten|college)$"](${box});
  way["landuse"~"^(grass|forest|reservoir)$"](${box});
  relation["landuse"~"^(grass|forest|reservoir)$"]["type"="multipolygon"](${box});
  way["amenity"="parking"](${box});
);
out geom;`;
};

const TRANSIENT_STATUS = new Set([429, 502, 503, 504]);
const MAX_ATTEMPTS = 4;
const RETRY_BASE_SECONDS = 15;

/**
 * @param config world.config.json
 */
export const fetchOverpass = async (config: WorldConfig): Promise<{ elements: OsmElement[] }> => {
  const { bbox, overpass } = config;
  if (!bbox || !overpass) throw new Error('La configuración necesita "bbox" y "overpass" para usar Overpass');
  const query = buildQuery(bbox, overpass.timeoutSeconds);

  try {
    for (let attempt = 1; ; attempt += 1) {
      const response = await fetch(overpass.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': 'aftermap-world-pipeline/0.1',
        },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(overpass.timeoutSeconds * 1000 + 15000),
      });

      if (response.ok) return await response.json();

      // A busy public instance answers 429/502/503/504 and recovers in seconds.
      if (TRANSIENT_STATUS.has(response.status) && attempt < MAX_ATTEMPTS) {
        const waitSeconds = RETRY_BASE_SECONDS * attempt;
        console.warn(
          `[aftermap] Overpass respondió ${response.status}; reintento ${attempt + 1}/${MAX_ATTEMPTS} en ${waitSeconds} s`,
        );
        await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000));
        continue;
      }
      throw new Error(`Overpass respondió ${response.status} ${response.statusText}`);
    }
  } catch (error) {
    throw new Error(
      `No se pudo descargar de Overpass (${overpass.endpoint}): ${(error as Error).message}. ` +
        'Si estás detrás de un proxy corporativo, descarga el JSON a mano y usa ' +
        '`npm run world:file -- --input data/raw/<fichero>.json`.',
      { cause: error },
    );
  }
};
