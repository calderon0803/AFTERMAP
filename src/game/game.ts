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

import type { Looting } from './looting.ts';
import type { Hud } from '../ui/hud.ts';
import * as THREE from 'three';

import {
  LOOT,
  NEEDS,
  SAVE,
  SHELTER,
  STREAMING,
  WORLD_PATH,
  ZOMBIES,
} from '../config/game.config.ts';
import { createIsoCamera } from '../engine/iso-camera.ts';
import { createInput } from '../engine/input.ts';
import { createLoop } from '../engine/loop.ts';
import { createRenderer } from '../engine/renderer.ts';
import { createLocalTransport } from '../net/local-transport.ts';
import { createPhysicsWorld, initPhysics } from '../physics/physics-world.ts';
import { chunkIndexOf, chunkKey } from '../shared/chunks.ts';
import { createProjector } from '../shared/projection.ts';
import { createChunkManager } from '../world/chunk-manager.ts';
import { createMinimap } from '../ui/minimap.ts';
import { createInventory } from './inventory.ts';
import { createLooting } from './looting.ts';
import { createNeeds } from './needs.ts';
import { createPlayer } from './player.ts';
import { createSaveSlot } from './save.ts';
import { createShelter } from './shelter.ts';
import { createShelterVisual } from './shelter-visual.ts';
import { createStash } from './stash.ts';
import { createZombieHorde } from './zombies.ts';
import { ARMOR, displayNameOf, lootDurationOf, WEAPONS } from './items.ts';

const FALL_LIMIT = -30;
/** Meters under the ground at which a player is considered fallen through it. */
const FALL_BELOW_GROUND = 3;
const BANDAGE_HEAL = 32;
/** Repairing armour at the shelter: durability per piece of scrap. */
const ARMOR_REPAIR_POINTS = 40;
/** Seconds between the camera-to-player occlusion tests. */
const OCCLUSION_INTERVAL = 0.12;

export const loadManifest = async (): Promise<any> => {
  const url = `${import.meta.env.BASE_URL}${WORLD_PATH}/manifest.json`;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    throw new Error(
      `No hay mundo en ${url}.\nGenera uno con:  npm run world:demo\n\n(${(error as Error).message})`,
      { cause: error },
    );
  }
};

const isPoint = (value: unknown): value is { x: number; z: number } =>
  typeof value === 'object' && value !== null && Number.isFinite((value as { x: number }).x) && Number.isFinite((value as { z: number }).z);

/**
 * @param manifest the world, already loaded (the start map needs it first)
 * @param newGame where a new game begins (a street of the municipality picked
 *   on the start map), or null to continue the saved game
 * @param startName the municipality, for the welcome message
 */
export const createGame = async ({
  canvas,
  hud,
  manifest,
  newGame = null,
  startName = null,
}: {
  canvas: HTMLCanvasElement;
  hud: Hud;
  manifest: any;
  newGame?: { x: number; z: number } | null;
  startName?: string | null;
}) => {
  hud.setWorld(manifest);

  const saveSlot = createSaveSlot(manifest);
  // A new game replaces whatever was saved.
  if (newGame) saveSlot.clear();
  const saved = saveSlot.load();
  /**
   * Where this game began, and where the player comes back to while there is
   * no shelter: the municipality picked for a new game. Saves from before the
   * start map began at the world's default spawn.
   */
  const start = newGame ?? (isPoint(saved?.start) ? saved.start : manifest.spawn);
  /** Where the player appears: where they left off, or where the game begins. */
  const startPoint = isPoint(saved?.position) ? { x: saved.position.x, z: saved.position.z } : start;

  hud.setBoot('Arrancando el motor de física…', 0.25);
  await initPhysics();
  const physics = createPhysicsWorld();

  hud.setBoot('Preparando el renderizador…', 0.4);
  const { renderer, scene, followSun, resize, gpu } = createRenderer(canvas, manifest.chunkSize);
  hud.setGpu(gpu);
  const camera = createIsoCamera(window.innerWidth / window.innerHeight);
  const projector = createProjector(manifest.origin.lat, manifest.origin.lon);

  const chunkManager = createChunkManager({ scene, physics, manifest });
  const player = createPlayer({ scene, physics, spawn: startPoint });
  const horde = createZombieHorde({ scene, physics, chunkManager });
  const inventory = createInventory();
  const stash = createStash();
  const looting = createLooting({
    chunkManager,
    inventory,
    owned: (id) => inventory.has(id) || inventory.ownsArmor(id) || stash.has(id),
  });
  const needs = createNeeds();
  const shelter = createShelter({ inventory, looting });

  /** Keeps the horde away from the shelter, whenever the shelter changes. */
  const syncSafeZone = () => {
    const home = shelter.current();
    const stats = shelter.stats();
    horde.setSafeZone(home && stats && stats.safeRadius > 0 ? { x: home.door.x, z: home.door.z, radius: stats.safeRadius } : null);
  };
  const shelterVisual = createShelterVisual({ scene, chunkManager });

  if (saved) {
    inventory.restore(saved.inventory);
    stash.restore(saved.stash);
    looting.restore(saved.looting);
    needs.restore(saved.needs);
    shelter.restore(saved.shelter);
    if (typeof saved.health === 'number' && Number.isFinite(saved.health) && saved.health > 0) player.setHealth(saved.health);
    syncSafeZone();
  }
  const minimap = createMinimap(
     (document.getElementById('minimap') as HTMLCanvasElement),
    manifest.chunkSize,
    manifest.boundary,
  );

  const transport = createLocalTransport();
  await transport.connect();

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  // Occlusion: which buildings stand between the camera and the player.
  const occlusionRay = new THREE.Raycaster();
  const toPlayer = new THREE.Vector3();
  let occluders: Set<THREE.Object3D> = new Set();
  let sinceOcclusionCheck = 0;

  let clock = 0;
  let lastWeaponId = inventory.equippedId();
  let weaponChanged = false;
  let nextEmptyWarning = 0;
  /** A magazine being refilled (R): the weapon, and when it is done. */
  let reloading: { id: string; until: number; total: number } | null = null;

  /** Starts refilling the equipped firearm's magazine from the backpack. */
  const startReload = (): void => {
    if (player.isDead() || reloading) return;
    const id = inventory.equippedId();
    if (!id) return say('No llevas ningún arma', 'bad');
    const weapon = WEAPONS[id];
    if (!weapon.ammo) return say(`${weapon.name}: no hay nada que recargar`);
    if (!inventory.canReload(id)) {
      return say(
        inventory.loadedOf(id) >= (weapon.magazine ?? 0) ? `${weapon.name}: el cargador ya está lleno` : 'No te queda munición en la mochila',
        'bad',
      );
    }
    const seconds = weapon.reloadSeconds ?? 1.5;
    reloading = { id, until: clock + seconds, total: seconds };
    say(`Recargando ${weapon.name.toLowerCase()}…`);
  };

  /** Finishes (or drops) the reload in progress. */
  const updateReload = (): void => {
    if (!reloading) return;
    // Switching weapons or dying abandons it.
    if (inventory.equippedId() !== reloading.id || player.isDead()) {
      reloading = null;
      return;
    }
    if (clock < reloading.until) return;
    const moved = inventory.reload(reloading.id);
    if (moved > 0) say(`${WEAPONS[reloading.id].name} recargada (${inventory.loadedOf(reloading.id)}/${WEAPONS[reloading.id].magazine})`, 'good');
    reloading = null;
  };

  const say = (text: string, tone: 'info' | 'good' | 'bad' = 'info'): void => hud.pushEvent(text, tone, clock);

  // ------------------------------------------------------------------ saving
  let sinceSave = 0;
  let savingEnabled = true;

  const saveNow = () => {
    if (!savingEnabled) return;
    sinceSave = 0;
    const position = player.simulationPosition();
    // Saving mid-death would bring the player back dead: save the respawn instead.
    const home = shelter.current();
    const dead = player.isDead();
    saveSlot.write({
      position: dead ? (home ? home.door : start) : { x: position.x, z: position.z },
      start,
      health: dead ? 0 : player.health(),
      inventory: inventory.snapshot(),
      stash: stash.snapshot(),
      looting: looting.snapshot(),
      needs: needs.snapshot(),
      shelter: shelter.snapshot(),
    });
  };

  const onHidden = () => {
    if (document.visibilityState === 'hidden') saveNow();
  };
  document.addEventListener('visibilitychange', onHidden);
  window.addEventListener('pagehide', saveNow);

  /** Bandages, food and water: from their keys or a click on the backpack. */
  const useItem = (id: string): void => {
    if (player.isDead()) return;
    if (id === 'bandage') {
      if (player.health() >= 100) return say('No necesitas vendas todavía');
      if (!inventory.consume('bandage', 1)) return say('No te quedan vendas', 'bad');
      player.heal(BANDAGE_HEAL);
      say(`Te vendas las heridas (+${BANDAGE_HEAL})`, 'good');
    } else if (id === 'food') {
      if (needs.hunger() >= NEEDS.MAX - 1) return say('No tienes hambre');
      if (!inventory.consume('food', 1)) return say('No te queda comida', 'bad');
      say(`Comes algo (+${Math.round(needs.eat())} saciedad)`, 'good');
    } else if (id === 'water') {
      if (needs.thirst() >= NEEDS.MAX - 1) return say('No tienes sed');
      if (!inventory.consume('water', 1)) return say('No te queda agua', 'bad');
      say(`Bebes (+${Math.round(needs.drink())} hidratación)`, 'good');
    } else if (id === 'fuel') {
      const position = player.simulationPosition();
      if (!shelter.isHome(position.x, position.z) || !shelter.stats()?.generator) {
        return say('El combustible es para el generador del refugio (nivel 3)');
      }
      const result = shelter.refuel();
      say(result.message, result.ok ? 'good' : 'bad');
    } else if (id === 'scrap') {
      say(`La chatarra sirve para fortificar un refugio (G, ${SHELTER.SCRAP_COST} piezas)`);
    } else if (id === 'ammo') {
      startReload();
    } else if (ARMOR[id]) {
      const why = inventory.wear(id);
      say(why ?? `Te pones: ${displayNameOf(id).toLowerCase()}`, why ? 'bad' : 'good');
    } else if (WEAPONS[id]) {
      if (inventory.equip(id)) say(`Empuñas ${WEAPONS[id].name.toLowerCase()}`);
    } else {
      say(`${displayNameOf(id)}: todavía no tiene uso`);
    }
  };

  /** Durability a piece of armour (worn or carried) is missing. */
  const armorMissing = (id: string): number => {
    const piece = ARMOR[id];
    if (!piece) return 0;
    const worn = Object.values(inventory.worn()).find((entry) => entry?.id === id);
    const carried = inventory.entries().find((entry) => entry.id === id)?.durability;
    const current = worn?.durability ?? carried;
    return current === undefined ? 0 : Math.max(0, piece.durability - current);
  };

  hud.onShelterAction((action) => {
    const position = player.simulationPosition();
    if (!shelter.isHome(position.x, position.z)) return say('Tienes que estar en tu refugio', 'bad');
    const result = action === 'upgrade' ? shelter.upgrade() : action === 'repair' ? shelter.repair() : shelter.refuel();
    say(result.message, result.ok ? 'good' : 'bad');
    if (result.ok) {
      syncSafeZone();
      saveNow();
    }
  });

  hud.onItemAction((action, id) => {
    const name = displayNameOf(id);
    if (action === 'use') return useItem(id);
    if (action === 'equip' || action === 'wear') return useItem(id);
    if (action === 'unwear') {
      const why = ARMOR[id] ? inventory.unwear(ARMOR[id].slot) : 'No es equipo';
      return say(why ?? `Te quitas: ${name.toLowerCase()}`, why ? 'bad' : 'info');
    }
    if (action === 'mend') {
      const here = player.simulationPosition();
      if (!shelter.isHome(here.x, here.z)) return say('El equipo se repara en tu refugio', 'bad');
      const missing = armorMissing(id);
      const cost = Math.ceil(missing / ARMOR_REPAIR_POINTS);
      if (cost === 0) return say('Está entero');
      if (!inventory.consume('scrap', cost)) return say(`Necesitas ${cost} de chatarra para repararlo`, 'bad');
      inventory.mend(id);
      return say(`Reparas: ${name.toLowerCase()} (${cost} de chatarra)`, 'good');
    }
    if (action === 'reload') {
      // From the backpack, as in Resident Evil, reloading takes no time: the game is paused.
      const moved = inventory.reload(id);
      if (moved > 0) say(`${name} recargada (${inventory.loadedOf(id)}/${WEAPONS[id].magazine})`, 'good');
      return;
    }
    const home = player.simulationPosition();
    const atHome = shelter.isHome(home.x, home.z);
    if (action === 'store') {
      if (!atHome) return say('El baúl está en tu refugio', 'bad');
      const stored = stash.store(inventory, id);
      if (stored) say(`Guardas ${name}${WEAPONS[id] || ARMOR[id] ? '' : ` ×${stored.count}`} en el baúl`);
      return;
    }
    if (action === 'take') {
      if (!atHome) return say('El baúl está en tu refugio', 'bad');
      const moved = stash.take(inventory, id);
      if (moved > 0) say(`Sacas ${name}${WEAPONS[id] || ARMOR[id] ? '' : ` ×${moved}`} del baúl`);
      else say(`No te cabe ${name.toLowerCase()} en la mochila`, 'bad');
      return;
    }
    const dropped = inventory.extract(id);
    if (!dropped) return;
    say(`Tiras ${name}${WEAPONS[id] || ARMOR[id] ? '' : ` ×${dropped.count}`}`, 'bad');
    // A dropped gun's rounds go back to the backpack if there is room.
    if (dropped.loaded) {
      const ammo = WEAPONS[id].ammo;
      if (ammo) inventory.add(ammo, dropped.loaded);
    }
  });

  const input = createInput(canvas, {
    onRotate: (steps) => camera.rotate(steps),
    onZoom: (direction) => camera.zoom(direction),
    onToggleDebug: () => hud.toggleDebug(),
    onToggleShadows: () => {
      renderer.shadowMap.enabled = !renderer.shadowMap.enabled;
      renderer.shadowMap.needsUpdate = true;
    },
    onToggleHelp: (open) => hud.toggleHelp(open),
    onToggleBackpack: () => hud.toggleBackpack(),
    onEscape: () => {
      hud.toggleShelter(false);
      hud.toggleHelp(false);
      hud.toggleBackpack(false);
    },
    onSelectWeapon: (slot) => {
      const result = inventory.selectSlot(slot);
      if (result.name && !result.id) say(`${result.name}: aún no tienes ninguna. Búscala registrando edificios`);
    },
    onReload: () => startReload(),
    onUseBandage: () => useItem('bandage'),
    onEat: () => useItem('food'),
    onDrink: () => useItem('water'),
    onClaimShelter: () => {
      if (player.isDead()) return;
      const position = player.simulationPosition();
      // At home, G opens the shelter window (level, barricade, generator),
      // unless the player faces another emptied building to move into.
      if (shelter.isHome(position.x, position.z)) {
        const facing = looting.candidateAt(position.x, position.z);
        if (!facing || shelter.isShelter(facing.meta.id) || !looting.isEmptied(facing.meta.id)) {
          hud.toggleShelter();
          return;
        }
      }
      const candidate = looting.candidateAt(position.x, position.z);
      const label = candidate ? (candidate.meta.name ?? `${candidate.meta.kind} · ${Math.round(candidate.meta.area)} m²`) : '';
      const result = shelter.claim(candidate, position, label);
      say(result.message, result.ok ? 'good' : 'bad');
      if (result.ok) {
        syncSafeZone();
        saveNow();
      }
    },
    onPick: (x, y) => {
      pointer.set(x, y);
      raycaster.setFromCamera(pointer, camera.camera);
      const [hit] = raycaster.intersectObjects(chunkManager.pickables(), false);
      const feature = hit ? chunkManager.featureAt(hit) : null;
      hud.showFeature(feature, feature ? looting.isEmptied(feature.id) : false);
    },
  });

  camera.snapTo(new THREE.Vector3(startPoint.x, 1, startPoint.z));

  // --------------------------------------------------------------- preload
  // The player must not spawn in the void: wait for the ground under the spawn
  // point and its immediate neighbours before the first tick runs.
  hud.setBoot('Cargando el terreno alrededor del punto de inicio…', 0.55);
  await new Promise<void>((resolve) => {
    const pump = () => {
      // Boot is not frame-budget bound: upload as fast as the chunks arrive.
      chunkManager.update(startPoint.x, startPoint.z, { boot: true });
      const { ready, total, known } = chunkManager.areaProgress(
        startPoint.x,
        startPoint.z,
        STREAMING.PHYSICS_RADIUS,
      );
      hud.setBoot(
        known ? `Construyendo geometría… ${ready}/${total} chunks` : 'Leyendo el índice de la región…',
        0.55 + 0.45 * (total === 0 ? (known ? 1 : 0) : ready / total),
      );
      if (known && ready >= total) {
        resolve();
        return;
      }
      requestAnimationFrame(pump);
    };
    pump();
  });

  /**
   * Puts the player on the ground at a point. Where that ground is not loaded
   * yet (a respawn far away), the player is held there until it is: dropping
   * them at sea level would put them inside a hill.
   */
  let pendingPlacement: { x: number; z: number } | null = null;
  let lastKnownGround = 0;
  const placeOnGround = (point: { x: number; z: number }): void => {
    const ground = chunkManager.heightAt(point.x, point.z);
    pendingPlacement = ground === null ? { x: point.x, z: point.z } : null;
    if (ground !== null) lastKnownGround = ground;
    player.teleport({ x: point.x, z: point.z, y: ground ?? lastKnownGround });
  };

  placeOnGround(startPoint);
  camera.snapTo(new THREE.Vector3(startPoint.x, player.position().y, startPoint.z));

  let tick = 0;


  /**
   * Swings or shoots whatever is equipped.
   */
  const attack = (position: THREE.Vector3) => {
    const id = inventory.equippedId();
    if (!id) {
      // Empty-handed there is nothing to hit with: the only way out is to run.
      player.registerAttack(0.5);
      if (clock >= nextEmptyWarning) {
        nextEmptyWarning = clock + 1.5;
        say('No llevas ningún arma: registra edificios para encontrar una', 'bad');
      }
      return;
    }
    const weapon = WEAPONS[id];

    if (weapon.ammo) {
      if (reloading) return;
      const needed = weapon.perShot ?? 1;
      if (!inventory.fire(id, needed)) {
        player.registerAttack(0.35);
        // An empty magazine reloads by itself if there is ammo to put in it.
        if (inventory.canReload(id)) return startReload();
        if (clock >= nextEmptyWarning) {
          nextEmptyWarning = clock + 1.5;
          say(`${weapon.name}: sin munición`, 'bad');
        }
        return;
      }
    }

    player.registerAttack(weapon.cooldown);
    const result = horde.resolveAttack(position, player.facing(), weapon);
    horde.makeNoise(position.x, position.z, weapon.noise);

    for (const drop of result.drops) {
      const taken = inventory.add(drop.id, drop.count);
      if (taken > 0) say(`Recoges ${displayNameOf(drop.id)} ×${taken}`, 'good');
      if (taken < drop.count) say(`Mochila llena: dejas ${displayNameOf(drop.id)} ×${drop.count - taken}`, 'bad');
    }
    if (result.killed > 0) {
      say(result.killed === 1 ? 'Infectado abatido' : `${result.killed} infectados abatidos`, 'good');
    }
  };

  /**
   * Starts, continues or cancels a search.
   */
  const updateLooting = (wants: boolean, position: THREE.Vector3, step: number) => {
    if (wants && !looting.isBusy() && !player.isDead()) {
      const started = looting.start(position.x, position.z);
      if (started.started && started.pickup) {
        say(`Recoges lo que dejaste en ${started.label}`);
      } else if (started.started) {
        say(`Registrando ${started.label} (${(started.seconds ?? 0).toFixed(0)} s)`);
        // Rummaging is not quiet.
        horde.makeNoise(position.x, position.z, ZOMBIES.NOISE_RANGE * 0.45);
      } else if (started.reason && looting.leftoversOf(looting.candidateAt(position.x, position.z)?.meta.id ?? '').length > 0) {
        // Holding F with a full backpack: say why nothing happens (once per press).
        if (!fullWarned) say(`No puedes recoger nada: ${started.reason}`, 'bad');
        fullWarned = true;
      }
    } else if (!wants) {
      fullWarned = false;
    }
    if (!wants && looting.isBusy()) {
      looting.cancel();
    }

    const progress = looting.update(step, position, player.speed());
    if (progress.state === 'done') {
      const found = progress.found ?? [];
      const left = progress.left ?? [];
      // "Nothing worth taking" only when there really was nothing.
      if (found.length > 0 || (left.length === 0 && !progress.pickup)) say(`${progress.label}: ${looting.describe(found)}`, 'good');
      if (left.length > 0) say(`No te cabe: ${looting.describe(left)}. Se queda ahí`, 'bad');
      if (!progress.pickup) horde.makeNoise(position.x, position.z, ZOMBIES.NOISE_RANGE * 0.6);
    } else if (progress.state === 'cancelled') {
      say('Registro interrumpido', 'bad');
    } else if (progress.state === 'searching' && Math.random() < step * 0.25) {
      // A long search keeps drawing them in.
      horde.makeNoise(position.x, position.z, ZOMBIES.NOISE_RANGE * 0.35);
    }
    return progress;
  };

  let lootState: ReturnType<Looting['update']> = { state: 'idle' };
  /** A full-backpack warning was already given for the current press of F. */
  let fullWarned = false;

  /** Last position inside the world's border. */
  const lastInside = { x: startPoint.x, z: startPoint.z };

  const fixedUpdate = (step: number): void => {
    // The controls sheet pauses the world: nobody reads it with a zombie on them.
    // Sampling still drains the keys pressed meanwhile.
    // So does the backpack, as in Resident Evil.
    if (hud.isHelpOpen() || hud.isBackpackOpen() || hud.isShelterOpen()) {
      input.sampleCommand();
      return;
    }
    clock += step;
    const command = input.sampleCommand();
    transport.sendCommand(command);

    // Held in place until the ground under a far placement has streamed in.
    if (pendingPlacement) placeOnGround(pendingPlacement);

    player.applyCommand(command, camera.getYaw(), step);
    physics.step();
    player.sync(step);

    const position = player.simulationPosition();
    // Fell through the ground (it streamed in while the player was under it,
    // or a teleport did not know its height): back on top.
    const ground = chunkManager.heightAt(position.x, position.z);
    if (ground !== null && position.y < ground - FALL_BELOW_GROUND) placeOnGround(position);
    else if (position.y < FALL_LIMIT) placeOnGround(start);

    // The border of the world (Cantabria) cannot be crossed: slide along it
    // by keeping whichever axis of the move stays inside.
    if (!chunkManager.isInWorld(position.x, position.z)) {
      const [x, z] = chunkManager.isInWorld(position.x, lastInside.z)
        ? [position.x, lastInside.z]
        : chunkManager.isInWorld(lastInside.x, position.z)
          ? [lastInside.x, position.z]
          : [lastInside.x, lastInside.z];
      player.constrainTo(x, z);
    }
    lastInside.x = position.x;
    lastInside.z = position.z;
    // Keep physics space centred near the player (float32 precision, see physics-world.js).
    physics.rebase(position.x, position.z);

    if (player.isDead()) {
      if (player.respawnIn() === 0) {
        const home = shelter.current();
        player.revive();
        placeOnGround(home ? home.door : start);
        needs.recover();
        horde.clear();
        say(home ? `Vuelves en ti en tu refugio: ${home.label}` : 'Vuelves en ti lejos de la horda', 'good');
      }
    } else {
      updateReload();
      if (command.attack && player.canAttack()) attack(position);
      lootState = updateLooting(command.search, position, step);

      const atHome = shelter.isHome(position.x, position.z);
      const bonus = atHome ? shelter.stats() : null;
      const state = needs.update(step, {
        running: command.run && player.speed() > 0.5,
        drainMultiplier: bonus ? bonus.needs : 1,
      });
      for (const warning of state.warnings) say(warning, 'bad');
      // Health never comes back on its own: only resting at the shelter, fed and watered.
      player.setRegenFactor(bonus && state.canRegenerate ? bonus.regen : 0);
      if (state.damage > 0) {
        const thirsty = needs.thirst() <= 0;
        const hungry = needs.hunger() <= 0;
        if (player.takeDamage(state.damage)) {
          looting.cancel();
          say(thirsty ? 'Caes deshidratado' : 'Caes de inanición', 'bad');
        } else {
          // Like poison in Pokémon: every bite is announced.
          say(thirsty && hungry ? 'El hambre y la sed te consumen' : thirsty ? 'La sed te consume' : 'El hambre te consume', 'bad');
        }
      }
    }

    sinceSave += step;
    if (sinceSave >= SAVE.INTERVAL) saveNow();

    // The shelter: generator fuel burns, the palisade keeps zombies out.
    if (shelter.update(step)) say('El generador del refugio se ha quedado sin combustible', 'bad');
    syncSafeZone();
    const home = shelter.current();
    const homeStats = shelter.stats();
    const barrier = home && homeStats?.intact
      ? {
          x: home.door.x,
          z: home.door.z,
          radius: SHELTER.BARRIER_RADIUS,
          onHit: () => {
            if (shelter.damage(SHELTER.BARRICADE_DAMAGE)) say('¡Han roto la barricada del refugio! Repárala con chatarra (G)', 'bad');
          },
        }
      : null;
    horde.fixedUpdate(step, position, (damage) => {
      const hit = inventory.absorb(damage);
      for (const id of hit.broken) say(`Se te ha roto: ${displayNameOf(id).toLowerCase()}`, 'bad');
      const fatal = player.takeDamage(hit.damage);
      if (fatal) {
        looting.cancel();
        say('Te han derribado', 'bad');
      }
    }, barrier);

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

  let gearKey = '';
  const render = (alpha: number, dt: number): void => {
    // The avatar wears what the inventory says.
    const wornNow = inventory.worn();
    const nextGear = `${wornNow.head?.id}|${wornNow.torso?.id}`;
    if (nextGear !== gearKey) {
      gearKey = nextGear;
      player.setGear({ head: wornNow.head?.id, torso: wornNow.torso?.id });
    }
    shelterVisual.update(dt, shelter.current(), shelter.stats());
    player.render(alpha, dt);

    const visual = player.position();
    camera.setTarget(visual);
    camera.update(dt);
    // After the camera: health bars size themselves to this frame's zoom.
    horde.render(camera.getViewSize() / Math.max(1, window.innerHeight));
    chunkManager.setDetail(camera.getViewSize());
    followSun(visual);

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
    const home = shelter.current();
    minimap.update(dt, simulation, player.facing(), chunkManager.readyChunks(), zombies, home?.door ?? null);

    renderer.render(scene, camera.camera);

    // The prompt needs the nearest facade; once per frame is plenty.
    let prompt = null;
    if (!player.isDead() && lootState.state !== 'searching') {
      const candidate = looting.candidateAt(simulation.x, simulation.z);
      if (candidate) {
        const emptied = looting.isEmptied(candidate.meta.id);
        const scrap = inventory.countOf('scrap');
        const left = emptied ? looting.leftoversOf(candidate.meta.id) : [];
        const fits = left.some((entry) => inventory.roomFor(entry.id) > 0);
        const leftCount = left.reduce((sum, entry) => sum + entry.count, 0);
        prompt = left.length > 0
          ? fits
            ? { key: 'F', icon: 'backpack', text: `Recoger lo que no te cupo (${leftCount})`, blocked: false }
            : { key: null, icon: 'backpack', text: `Aquí dejaste ${leftCount} cosas: haz sitio en la mochila`, blocked: true }
          : shelter.isShelter(candidate.meta.id)
          ? { key: 'G', icon: 'shelter', text: 'Tu refugio: mejorar y reparar la empalizada', blocked: false }
          : emptied
            ? scrap >= SHELTER.SCRAP_COST
              ? {
                  key: 'G',
                  icon: 'shelter',
                  text: `Fortificar como refugio (${SHELTER.SCRAP_COST} chatarra)${home ? ` · dejas el actual (nivel ${home.level})` : ''}`,
                  blocked: false,
                }
              : {
                  key: null,
                  icon: 'scrap',
                  text: `Vacío. Con ${SHELTER.SCRAP_COST} chatarra podrías fortificarlo (tienes ${scrap})`,
                  blocked: true,
                }
            : {
                key: 'F',
                icon: 'search',
                text: `Mantén para registrar este edificio (${lootDurationOf(candidate.meta, LOOT).toFixed(0)} s)`,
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
      hunger: needs.hunger(),
      thirst: needs.thirst(),
      shelter: home
        ? {
            label: home.label,
            distance: shelter.distanceFrom(simulation.x, simulation.z),
            atHome: shelter.isHome(simulation.x, simulation.z),
            stats: shelter.stats() as NonNullable<ReturnType<typeof shelter.stats>>,
            next: shelter.nextLevel(),
            repair: shelter.repairCost(),
            scrap: inventory.countOf('scrap'),
            fuel: inventory.countOf('fuel'),
            version: shelter.version(),
          }
        : null,
      dead: player.isDead(),
      respawnIn: player.respawnIn(),
      weaponId,
      weaponChanged,
      weapons: inventory.weapons(),
      ammo: inventory.countOf('ammo'),
      items: inventory.list(),
      backpack: inventory.capacity(),
      pack: inventory.entries(),
      worn: inventory.worn(),
      protection: inventory.protection(),
      armorRepairPoints: ARMOR_REPAIR_POINTS,
      magazines: inventory.magazines(),
      reload: reloading ? { id: reloading.id, progress: 1 - Math.max(0, reloading.until - clock) / reloading.total } : null,
      stash: shelter.isHome(simulation.x, simulation.z) ? stash.entries() : null,
      stashVersion: stash.version(),
      inventoryVersion: inventory.version(),
      prompt,
      loot:
        lootState.state === 'searching'
          ? {
              label: lootState.label ?? '',
              progress: lootState.progress ?? 0,
              remaining: lootState.remaining ?? 0,
            }
          : null,
    });
  };

  const loop = createLoop({ fixedUpdate, render });

  const onResize = () => resize(camera);
  window.addEventListener('resize', onResize);

  return {
    /** Handles for the console while developing; nothing in the game uses them. */
    debug: { gpu, scene, renderer, camera, physics, player, chunkManager, horde, inventory, needs, shelter, looting, manifest },

    /** Writes the current progress to the browser now. */
    save: saveNow,

    /** Forgets the saved progress for this world and starts over. */
    resetSave: () => {
      savingEnabled = false;
      saveSlot.clear();
      window.location.reload();
    },

    start: () => {
      hud.hideBoot();
      loop.start();
      say(
        saved
          ? `Partida recuperada: ${looting.searchedCount()} ${looting.searchedCount() === 1 ? 'edificio registrado' : 'edificios registrados'}`
          : `${startName ? `Empiezas en ${startName}` : manifest.name}. Registra edificios, evita a los infectados.`,
      );
      // First game: the controls sheet opens by itself.
      if (!saved) hud.toggleHelp(true);
      if (gpu.software) {
        say('Sin aceleración por hardware: calidad reducida. Actívala en el navegador para jugar fluido', 'bad');
      }
    },
    dispose: () => {
      saveNow();
      loop.stop();
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', saveNow);
      window.removeEventListener('resize', onResize);
      input.dispose();
      horde.dispose();
      shelterVisual.dispose();
      chunkManager.dispose();
      player.dispose();
      transport.disconnect();
      physics.dispose();
      renderer.dispose();
    },
  };
};
