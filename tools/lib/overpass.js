/**
 * Overpass API client for the world pipeline.
 * Runs in Node only, offline with respect to the game: the browser never talks to Overpass.
 */

/**
 * Builds the Overpass QL query for one bbox.
 * `out geom` gives us node coordinates inline, which avoids a second resolution pass.
 * @param {{ south: number, west: number, north: number, east: number }} bbox
 * @param {number} timeoutSeconds
 * @returns {string}
 */
export const buildQuery = (bbox, timeoutSeconds) => {
  const box = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
  return `[out:json][timeout:${timeoutSeconds}];
(
  way["building"](${box});
  relation["building"]["type"="multipolygon"](${box});
  way["highway"](${box});
  way["natural"="water"](${box});
  way["leisure"~"^(park|garden)$"](${box});
  way["landuse"~"^(grass|forest|reservoir)$"](${box});
  way["amenity"="parking"](${box});
);
out geom;`;
};

/**
 * @param {object} config world.config.json
 * @returns {Promise<{ elements: any[] }>}
 */
export const fetchOverpass = async (config) => {
  const query = buildQuery(config.bbox, config.overpass.timeoutSeconds);

  try {
    const response = await fetch(config.overpass.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': 'aftermap-world-pipeline/0.1',
      },
      body: new URLSearchParams({ data: query }),
      signal: AbortSignal.timeout(config.overpass.timeoutSeconds * 1000 + 15000),
    });

    if (!response.ok) {
      throw new Error(`Overpass respondió ${response.status} ${response.statusText}`);
    }
    return await response.json();
  } catch (error) {
    throw new Error(
      `No se pudo descargar de Overpass (${config.overpass.endpoint}): ${error.message}. ` +
        'Si estás detrás de un proxy corporativo, descarga el JSON a mano y usa ' +
        '`npm run world:file -- --input data/raw/<fichero>.json`.',
      { cause: error },
    );
  }
};
