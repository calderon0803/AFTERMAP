/**
 * Game assembly.
 *
 * Wires the five layers together and owns the order of a frame:
 *   fixed tick -> input -> player intent -> physics step -> read back state
 *                        -> combat, looting, the horde
 *   frame      -> interpolate -> camera -> streaming -> UI -> draw
 *
 * Nothing here knows how cartography was produced, and nothing here parses it.
 */

import * as THREE from 'three';

import { LOOT, RENDER, STREAMING, WORLD_PATH, ZOMBIES } from '../config/game.config.js';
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
import { createInventory } from './inventory.js';
import { createLooting } from './looting.js';
import { createPlayer } from './player.js';
import { createZombieHorde } from './zombies.js';
import { displayNameOf, lootDurationOf } from './items.js';

const FALL_LIMIT = -30;
const BANDAGE_HEAL = 32;
/** Seconds between the camera-to-player occlusion tests. */
const OCCLUSION_INTERVAL = 0.12;

/**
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
  const horde = createZombieHorde({ scene, physics, chunkManager });
  const inventory = createInventory();
  const looting = createLooting({ chunkManager, inventory });
  const minimap = createMinimap(
    /** @type {HTMLCanvasElement} */ (document.getElementById('minimap')),
    manifest.chunkSize,
  );

  const transport = createLocalTransport();
  await transport.connect();

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  // Occlusion: which buildings stand between the camera and the player.
  const occlusionRay = new THREE.Raycaster();
  const toPlayer = new THREE.Vector3();
  /** @type {Set<THREE.Object3D>} */
  let occluders = new Set();
  let sinceOcclusionCheck = 0;

  let clock = 0;
  let lastWeaponId = inventory.equippedId();
  let weaponChanged = false;
  let nextEmptyWarning = 0;

  const say = (text, tone = 'info') => hud.pushEvent(text, tone, clock);

  const input = createInput(canvas, {
    onRotate: (steps) => camera.rotate(steps),
    onZoom: (direction) => camera.zoom(direction),
    onToggleDebug: () => {
      renderer.shadowMap.enabled = !renderer.shadowMap.enabled;
      renderer.shadowMap.needsUpdate = true;
    },
    onSelectWeapon: (slot) => inventory.selectSlot(slot),
    onCycleWeapon: (step) => inventory.cycleWeapon(step),
    onUseBandage: () => {
      if (player.health() >= 100) return say('No necesitas vendas todavía');
      if (!inventory.consume('bandage', 1)) return say('No te quedan vendas', 'bad');
      player.heal(BANDAGE_HEAL);
      say(`Te vendas las heridas (+${BANDAGE_HEAL})`, 'good');
    },
    onPick: (x, y) => {
      pointer.set(x, y);
      raycaster.setFromCamera(pointer, camera.camera);
      const [hit] = raycaster.intersectObjects(chunkManager.pickables(), false);
      const feature = hit ? chunkManager.featureAt(hit) : null;
      hud.showFeature(feature, feature ? looting.isEmptied(feature.id) : false);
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

  /**
   * Swings or shoots whatever is equipped.
   * @param {THREE.Vector3} position
   */
  const attack = (position) => {
    const weapon = inventory.equipped();

    if (weapon.ammo) {
      const needed = weapon.perShot ?? 1;
      if (!inventory.consume(weapon.ammo, needed)) {
        if (clock >= nextEmptyWarning) {
          nextEmptyWarning = clock + 1.5;
          say(`${weapon.name} sin ${displayNameOf(weapon.ammo).toLowerCase()}`, 'bad');
        }
        player.registerAttack(0.35);
        return;
      }
    }

    player.registerAttack(weapon.cooldown);
    const result = horde.resolveAttack(position, player.facing(), weapon);
    horde.makeNoise(position.x, position.z, weapon.noise);

    for (const drop of result.drops) {
      inventory.add(drop.id, drop.count);
      say(`Recoges ${displayNameOf(drop.id)} ×${drop.count}`, 'good');
    }
    if (result.killed > 0) {
      say(result.killed === 1 ? 'Infectado abatido' : `${result.killed} infectados abatidos`, 'good');
    }
  };

  /**
   * Starts, continues or cancels a search.
   * @param {boolean} wants
   * @param {THREE.Vector3} position
   * @param {number} step
   */
  const updateLooting = (wants, position, step) => {
    if (wants && !looting.isBusy() && !player.isDead()) {
      const started = looting.start(position.x, position.z);
      if (started.started) {
        say(`Registrando ${started.label} (${started.seconds.toFixed(0)} s)`);
        // Rummaging is not quiet.
        horde.makeNoise(position.x, position.z, ZOMBIES.NOISE_RANGE * 0.45);
      }
    } else if (!wants && looting.isBusy()) {
      looting.cancel();
    }

    const progress = looting.update(step, position, player.speed());
    if (progress.state === 'done') {
      say(`${progress.label}: ${looting.describe(progress.found)}`, 'good');
      horde.makeNoise(position.x, position.z, ZOMBIES.NOISE_RANGE * 0.6);
    } else if (progress.state === 'cancelled') {
      say('Registro interrumpido', 'bad');
    } else if (progress.state === 'searching' && Math.random() < step * 0.25) {
      // A long search keeps drawing them in.
      horde.makeNoise(position.x, position.z, ZOMBIES.NOISE_RANGE * 0.35);
    }
    return progress;
  };

  /** @type {any} */
  let lootState = { state: 'idle' };

  const fixedUpdate = (step) => {
    clock += step;
    const command = input.sampleCommand();
    transport.sendCommand(command);

    player.applyCommand(command, camera.getYaw(), step);
    physics.step();
    player.sync(step);

    const position = player.simulationPosition();
    if (position.y < FALL_LIMIT) player.teleport(manifest.spawn);

    if (player.isDead()) {
      if (player.respawnIn() === 0) {
        player.revive();
        player.teleport(manifest.spawn);
        horde.clear();
        say('Vuelves en ti lejos de la horda', 'good');
      }
    } else {
      if (command.attack && player.canAttack()) attack(position);
      lootState = updateLooting(command.search, position, step);
    }

    horde.fixedUpdate(step, position, (damage) => {
      const fatal = player.takeDamage(damage);
      if (fatal) {
        looting.cancel();
        say('Te han derribado', 'bad');
      }
    });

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
    horde.render();

    const visual = player.position();
    camera.setTarget(visual);
    camera.update(dt);
    if (RENDER.SHADOWS) followSun(visual);

    const simulation = player.simulationPosition();
    chunkManager.update(simulation.x, simulation.z);

    // Raycasting every frame would be wasteful; the camera barely moves between
    // frames and the fade is damped anyway.
    sinceOcclusionCheck += dt;
    if (sinceOcclusionCheck >= OCCLUSION_INTERVAL) {
      sinceOcclusionCheck = 0;
      toPlayer.copy(visual).sub(camera.camera.position);
      const distance = toPlayer.length();
      occlusionRay.set(camera.camera.position, toPlayer.normalize());
      occlusionRay.far = distance - 1.4;
      occluders = new Set(
        occlusionRay.intersectObjects(chunkManager.pickables(), false).map((hit) => hit.object),
      );
    }
    chunkManager.updateOcclusion(dt, occluders);

    const zombies = horde.positions();
    minimap.update(dt, simulation, player.facing(), chunkManager.readyChunks(), zombies);

    renderer.render(scene, camera.camera);

    // The prompt needs the nearest facade; once per frame is plenty.
    let prompt = null;
    if (!player.isDead() && lootState.state !== 'searching') {
      const candidate = looting.candidateAt(simulation.x, simulation.z);
      if (candidate) {
        const emptied = looting.isEmptied(candidate.meta.id);
        prompt = emptied
          ? { text: 'Este edificio ya está vacío', blocked: true }
          : {
              text: `F · registrar ${candidate.meta.kind} (${lootDurationOf(candidate.meta, LOOT).toFixed(0)} s)`,
              blocked: false,
            };
      }
    }

    const counts = horde.counts();
    const weaponId = inventory.equippedId();
    weaponChanged = weaponId !== lastWeaponId;
    lastWeaponId = weaponId;

    const [lat, lon] = projector.toGeo(simulation.x, simulation.z);
    hud.update({
      now: clock,
      fps: loop.metrics.fps,
      frameMs: loop.metrics.frameMs,
      chunksReady: chunkManager.stats.ready,
      chunksLoading: chunkManager.stats.loading,
      triangles: chunkManager.stats.triangles,
      drawCalls: renderer.info.render.calls,
      zombiesAlive: counts.alive,
      kills: counts.kills,
      looted: looting.searchedCount(),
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
      health: player.health(),
      dead: player.isDead(),
      respawnIn: player.respawnIn(),
      weaponId,
      weaponChanged,
      weapons: inventory.weapons(),
      ammo: inventory.countOf('ammo'),
      items: inventory.list(),
      inventoryVersion: inventory.version(),
      prompt,
      loot:
        lootState.state === 'searching'
          ? {
              label: lootState.label,
              progress: lootState.progress,
              remaining: lootState.remaining,
            }
          : null,
    });
  };

  const loop = createLoop({ fixedUpdate, render });

  const onResize = () => resize(camera);
  window.addEventListener('resize', onResize);

  return {
    /** Handles for the console while developing; nothing in the game uses them. */
    debug: { scene, renderer, camera, physics, player, chunkManager, horde, inventory, manifest },

    start: () => {
      hud.hideBoot();
      loop.start();
      say('Torrelavega. Registra edificios, evita a los infectados.');
    },
    dispose: () => {
      loop.stop();
      window.removeEventListener('resize', onResize);
      input.dispose();
      horde.dispose();
      chunkManager.dispose();
      player.dispose();
      transport.disconnect();
      physics.dispose();
      renderer.dispose();
    },
  };
};
