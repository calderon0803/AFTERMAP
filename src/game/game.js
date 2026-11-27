/**
 * Game assembly.
 *
 * Wires the five layers together and owns the order of a frame:
 *   fixed tick -> input -> player intent -> physics step -> read back state
 *   frame      -> interpolate -> camera -> streaming -> UI -> draw
 *
 * Nothing here knows how cartography was produced, and nothing here parses it.
 */

import * as THREE from 'three';

import { RENDER, STREAMING, WORLD_PATH } from '../config/game.config.js';
import { createIsoCamera } from '../engine/iso-camera.js';
import { createInput } from '../engine/input.js';
import { createLoop } from '../engine/loop.js';
import { createRenderer } from '../engine/renderer.js';
import { createLocalTransport } from '../net/local-transport.js';
import { createPhysicsWorld, initPhysics } from '../physics/physics-world.js';
import { chunkIndexOf, chunkKey } from '../shared/chunks.js';
import { createProjector } from '../shared/projection.js';
import { createChunkManager } from '../world/chunk-manager.js';
import { createMinimap } from '../ui/minimap.js';
import { createPlayer } from './player.js';

const FALL_LIMIT = -30;

/**
 * @param {string} message
 * @returns {Promise<any>}
 */
const loadManifest = async () => {
  const url = `${import.meta.env.BASE_URL}${WORLD_PATH}/manifest.json`;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    throw new Error(
      `No hay mundo en ${url}.\nGenera uno con:  npm run world:demo\n\n(${error.message})`,
      { cause: error },
    );
  }
};

/**
 * @param {{ canvas: HTMLCanvasElement, hud: ReturnType<import('../ui/hud.js').createHud> }} options
 */
export const createGame = async ({ canvas, hud }) => {
  hud.setBoot('Cargando el manifiesto del mundo…', 0.1);
  const manifest = await loadManifest();
  hud.setWorld(manifest);

  hud.setBoot('Arrancando el motor de física…', 0.25);
  await initPhysics();
  const physics = createPhysicsWorld();

  hud.setBoot('Preparando el renderizador…', 0.4);
  const { renderer, scene, followSun, resize } = createRenderer(canvas, manifest.chunkSize);
  const camera = createIsoCamera(window.innerWidth / window.innerHeight);
  const projector = createProjector(manifest.origin.lat, manifest.origin.lon);

  const chunkManager = createChunkManager({ scene, physics, manifest });
  const player = createPlayer({ scene, physics, spawn: manifest.spawn });
  const minimap = createMinimap(
    /** @type {HTMLCanvasElement} */ (document.getElementById('minimap')),
    manifest.chunkSize,
  );

  const transport = createLocalTransport();
  await transport.connect();

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  const input = createInput(canvas, {
    onRotate: (steps) => camera.rotate(steps),
    onZoom: (direction) => camera.zoom(direction),
    onToggleDebug: () => {
      renderer.shadowMap.enabled = !renderer.shadowMap.enabled;
      renderer.shadowMap.needsUpdate = true;
    },
    onPick: (x, y) => {
      pointer.set(x, y);
      raycaster.setFromCamera(pointer, camera.camera);
      const [hit] = raycaster.intersectObjects(chunkManager.pickables(), false);
      hud.showFeature(hit ? chunkManager.featureAt(hit) : null);
    },
  });

  camera.snapTo(new THREE.Vector3(manifest.spawn.x, 1, manifest.spawn.z));

  // --------------------------------------------------------------- preload
  // The player must not spawn in the void: wait for the ground under the spawn
  // point and its immediate neighbours before the first tick runs.
  hud.setBoot('Cargando el terreno alrededor del punto de inicio…', 0.55);
  await new Promise((resolve) => {
    const pump = () => {
      // Boot is not frame-budget bound: upload as fast as the chunks arrive.
      chunkManager.update(manifest.spawn.x, manifest.spawn.z, 16);
      const { ready, total } = chunkManager.areaProgress(
        manifest.spawn.x,
        manifest.spawn.z,
        STREAMING.PHYSICS_RADIUS,
      );
      hud.setBoot(
        `Construyendo geometría… ${ready}/${total} chunks`,
        0.55 + 0.45 * (total === 0 ? 1 : ready / total),
      );
      if (ready >= total) {
        resolve();
        return;
      }
      requestAnimationFrame(pump);
    };
    pump();
  });

  let tick = 0;

  const fixedUpdate = (step) => {
    const command = input.sampleCommand();
    transport.sendCommand(command);

    player.applyCommand(command, camera.getYaw(), step);
    physics.step();
    player.sync(step);

    const position = player.simulationPosition();
    if (position.y < FALL_LIMIT) player.teleport(manifest.spawn);

    tick += 1;
    transport.publish(tick, [
      {
        id: 'local-player',
        x: position.x,
        y: position.y,
        z: position.z,
        facing: player.facing(),
      },
    ]);
  };

  const render = (alpha, dt) => {
    player.render(alpha, dt);

    const visual = player.position();
    camera.setTarget(visual);
    camera.update(dt);
    if (RENDER.SHADOWS) followSun(visual);

    const simulation = player.simulationPosition();
    chunkManager.update(simulation.x, simulation.z);
    minimap.update(dt, simulation, player.facing(), chunkManager.readyChunks());

    renderer.render(scene, camera.camera);

    const [lat, lon] = projector.toGeo(simulation.x, simulation.z);
    hud.update({
      fps: loop.metrics.fps,
      frameMs: loop.metrics.frameMs,
      chunksReady: chunkManager.stats.ready,
      chunksLoading: chunkManager.stats.loading,
      chunksPhysics: chunkManager.stats.withPhysics,
      colliders: physics.colliderCount(),
      triangles: chunkManager.stats.triangles,
      drawCalls: renderer.info.render.calls,
      buildings: chunkManager.stats.buildings,
      x: simulation.x,
      z: simulation.z,
      lat,
      lon,
      chunkKey: chunkKey(
        chunkIndexOf(simulation.x, manifest.chunkSize),
        chunkIndexOf(simulation.z, manifest.chunkSize),
      ),
      speed: player.speed(),
      grounded: player.isGrounded(),
    });
  };

  const loop = createLoop({ fixedUpdate, render });

  const onResize = () => resize(camera);
  window.addEventListener('resize', onResize);

  return {
    /** Handles for the console while developing; nothing in the game uses them. */
    debug: { scene, renderer, camera, physics, player, chunkManager, manifest },

    start: () => {
      hud.hideBoot();
      loop.start();
    },
    dispose: () => {
      loop.stop();
      window.removeEventListener('resize', onResize);
      input.dispose();
      chunkManager.dispose();
      player.dispose();
      transport.disconnect();
      physics.dispose();
      renderer.dispose();
    },
  };
};
