/**
 * HUD (layer 5).
 *
 * Plain DOM nodes written once per frame. Deliberately not a framework: the UI
 * must never compete with the render loop, and these are a dozen text nodes.
 */

import { formatLatLon } from '../shared/projection.js';

/**
 * @param {string} id
 * @returns {HTMLElement}
 */
const byId = (id) => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Falta el nodo de interfaz #${id}`);
  return element;
};

export const createHud = () => {
  const nodes = {
    worldName: byId('world-name'),
    attribution: byId('world-attribution'),
    fps: byId('stat-fps'),
    frame: byId('stat-frame'),
    chunks: byId('stat-chunks'),
    physics: byId('stat-physics'),
    triangles: byId('stat-triangles'),
    draws: byId('stat-draws'),
    buildings: byId('stat-buildings'),
    world: byId('pos-world'),
    geo: byId('pos-geo'),
    chunk: byId('pos-chunk'),
    speed: byId('pos-speed'),
    featurePanel: byId('feature-panel'),
    featureTitle: byId('feature-title'),
    featureId: byId('feature-id'),
    featureKind: byId('feature-kind'),
    featureHeight: byId('feature-height'),
    featureLevels: byId('feature-levels'),
    featureClose: byId('feature-close'),
    boot: byId('boot'),
    bootMessage: byId('boot-message'),
    bootBar: byId('boot-bar'),
  };

  nodes.featureClose.addEventListener('click', () => {
    nodes.featurePanel.hidden = true;
  });

  return {
    /**
     * @param {{ name: string, attribution: string, stats: any }} manifest
     */
    setWorld: (manifest) => {
      nodes.worldName.textContent = `${manifest.name} · ${manifest.stats.buildings.toLocaleString('es-ES')} edificios · ${manifest.chunks.length} chunks`;
      nodes.attribution.textContent = manifest.attribution ?? '';
    },

    /**
     * @param {object} data
     */
    update: (data) => {
      nodes.fps.textContent = data.fps.toFixed(0);
      nodes.frame.textContent = `${data.frameMs.toFixed(1)} ms`;
      nodes.chunks.textContent = `${data.chunksReady} (+${data.chunksLoading})`;
      nodes.physics.textContent = `${data.chunksPhysics} · ${data.colliders}`;
      nodes.triangles.textContent = data.triangles.toLocaleString('es-ES');
      nodes.draws.textContent = String(data.drawCalls);
      nodes.buildings.textContent = data.buildings.toLocaleString('es-ES');
      nodes.world.textContent = `${data.x.toFixed(1)}, ${data.z.toFixed(1)} m`;
      nodes.geo.textContent = formatLatLon(data.lat, data.lon);
      nodes.chunk.textContent = data.chunkKey;
      nodes.speed.textContent = `${data.speed.toFixed(1)} m/s${data.grounded ? '' : ' · en el aire'}`;
    },

    /**
     * @param {{ id: string, kind: string, height: number, levels: number | null, name: string | null } | null} feature
     */
    showFeature: (feature) => {
      if (!feature) {
        nodes.featurePanel.hidden = true;
        return;
      }
      nodes.featureTitle.textContent = feature.name ?? 'Edificio';
      nodes.featureId.textContent = feature.id;
      nodes.featureKind.textContent = feature.kind;
      nodes.featureHeight.textContent = `${feature.height.toFixed(1)} m`;
      nodes.featureLevels.textContent = feature.levels ? String(feature.levels) : '—';
      nodes.featurePanel.hidden = false;
    },

    /**
     * @param {string} message
     * @param {number} progress 0..1
     */
    setBoot: (message, progress) => {
      nodes.bootMessage.textContent = message;
      nodes.bootBar.style.width = `${Math.round(progress * 100)}%`;
    },

    /** @param {string} message */
    setBootError: (message) => {
      nodes.boot.classList.add('is-error');
      nodes.boot.classList.remove('is-hidden');
      nodes.bootMessage.textContent = message;
    },

    hideBoot: () => {
      nodes.boot.classList.add('is-hidden');
    },
  };
};
