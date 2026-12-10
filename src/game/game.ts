/**
 * Game assembly.
 *
 * Wires the layers together and owns the order of a frame:
 *   fixed tick -> the calendar (game days, months, years)
 *   frame      -> camera (keys, drag, zoom) -> streaming -> map -> UI -> draw
 *
 * The player governs one municipality: its census and outline come from the
 * pipeline (public/world/municipalities/<ine>.json), the camera stays over its
 * land, and everything beyond its boundary is drawn dimmed.
 *
 * Nothing here knows how cartography was produced, and nothing here parses it.
 */

import * as THREE from 'three';

import { SAVE, TIME, WORLD_PATH } from '../config/game.config.ts';
import { createIsoCamera } from '../engine/iso-camera.ts';
import { createInput } from '../engine/input.ts';
import { createLoop } from '../engine/loop.ts';
import { createRenderer } from '../engine/renderer.ts';
import { createProjector } from '../shared/projection.ts';
import { createChunkManager } from '../world/chunk-manager.ts';
import { createTerritoryMask } from '../world/territory-mask.ts';
import { createMinimap } from '../ui/minimap.ts';
import { createCalendar } from './calendar.ts';
import { createMunicipality, loadMunicipality } from './municipality.ts';
import { createSaveSlot } from './save.ts';
import type { Hud } from '../ui/hud.ts';
import type { BuildingMeta, Municipality, WorldManifest } from '../shared/types.ts';
import type { Mayor, SaveData } from './save.ts';

/** Chunks around the town hall loaded before the game shows. */
const BOOT_RADIUS = 1;

export const loadManifest = async (): Promise<WorldManifest> => {
  const url = `${import.meta.env.BASE_URL}${WORLD_PATH}/manifest.json`;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    throw new Error(
      `No hay mundo en ${url}.\nGenera uno con:  npm run world:cantabria  (o world:demo)\n\n(${(error as Error).message})`,
      { cause: error },
    );
  }
};

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * The saved game, if it can be resumed in this world: its municipality must
 * still exist and its mayor must have a name.
 */
const resumable = (saved: SaveData | null, manifest: WorldManifest): { save: SaveData; town: Municipality; mayor: Mayor } | null => {
  const town = manifest.municipalities?.find((municipality) => municipality.ine === saved?.ine);
  const mayor = saved?.mayor;
  if (!saved || !town || !mayor || typeof mayor.name !== 'string' || !mayor.name) return null;
  return { save: saved, town, mayor: { name: mayor.name, title: mayor.title === 'alcalde' ? 'alcalde' : 'alcaldesa' } };
};

/**
 * @param manifest the world, already loaded (the start map needs it first)
 * @param choice a new game (the municipality and mayor picked on the start
 *   map), or null to continue the saved game
 */
export const createGame = async ({
  canvas,
  hud,
  manifest,
  choice,
}: {
  canvas: HTMLCanvasElement;
  hud: Hud;
  manifest: WorldManifest;
  choice: { municipality: Municipality; mayor: Mayor } | null;
}) => {
  hud.setWorld(manifest);

  const saveSlot = createSaveSlot(manifest);
  // A new game replaces whatever was saved.
  if (choice) saveSlot.clear();
  const resumed = choice ? null : resumable(saveSlot.load(), manifest);
  const fallback = manifest.municipalities?.[0];
  const town = choice?.municipality ?? resumed?.town ?? fallback;
  if (!town) throw new Error('Este mundo no trae municipios: regenéralo con npm run world:cantabria (o world:demo)');
  const mayor: Mayor = choice?.mayor ?? resumed?.mayor ?? { name: 'Sin nombre', title: 'alcaldesa' };
  const saved = resumed?.save ?? null;

  hud.setBoot(`Abriendo el padrón de ${town.name}…`, 0.2);
  const municipality = createMunicipality(await loadMunicipality(town.ine));
  hud.setGovernment(
    { name: municipality.name, buildings: municipality.buildingCount(), populationEstimated: municipality.data.populationEstimated },
    mayor,
  );

  hud.setBoot('Preparando el renderizador…', 0.35);
  const { renderer, scene, followSun, fitView, resize, gpu } = createRenderer(canvas);
  hud.setGpu(gpu);
  const camera = createIsoCamera(window.innerWidth / window.innerHeight);
  const projector = createProjector(manifest.origin.lat, manifest.origin.lon);

  const chunkManager = createChunkManager({ scene, manifest });
  const territory = createTerritoryMask(municipality.boundary, municipality.bounds);
  chunkManager.setTerritory(territory);
  camera.setBounds(municipality.bounds);

  const calendar = createCalendar(isFiniteNumber(saved?.days) ? saved.days : 0);
  if (isFiniteNumber(saved?.speed)) calendar.setSpeed(saved.speed);
  if (saved?.paused) calendar.setPaused(true);

  const start = isFiniteNumber(saved?.camera?.x) && isFiniteNumber(saved?.camera?.z)
    ? { x: saved.camera.x, z: saved.camera.z }
    : municipality.townhall();
  camera.snapTo({ x: start.x, y: 0, z: start.z });
  if (isFiniteNumber(saved?.camera?.zoom)) camera.setZoom(saved.camera.zoom);

  const minimap = createMinimap(document.getElementById('minimap') as HTMLCanvasElement, municipality.data, (x, z) => camera.lookAt(x, z));

  const say = (text: string, tone: 'info' | 'good' | 'bad' = 'info'): void => hud.pushEvent(text, tone);

  // ------------------------------------------------------------------ saving
  let sinceSave = 0;
  let savingEnabled = true;

  const saveNow = () => {
    if (!savingEnabled) return;
    sinceSave = 0;
    const focus = camera.destination();
    saveSlot.write({
      ine: municipality.ine,
      municipalityName: municipality.name,
      mayor,
      days: calendar.days(),
      speed: calendar.speedIndex(),
      paused: calendar.isPaused(),
      camera: { x: Math.round(focus.x), z: Math.round(focus.z), zoom: Math.round(camera.getViewSize()) },
    });
  };

  const onHidden = () => {
    if (document.visibilityState === 'hidden') saveNow();
  };
  document.addEventListener('visibilitychange', onHidden);
  window.addEventListener('pagehide', saveNow);

  // --------------------------------------------------------------- selection
  // A marker floats over the building whose record is open.
  const marker = new THREE.Mesh(
    new THREE.ConeGeometry(0.6, 1.6, 4).rotateX(Math.PI),
    new THREE.MeshBasicMaterial({ color: 0xf2c14e, fog: false }),
  );
  marker.visible = false;
  scene.add(marker);
  let selected: BuildingMeta | null = null;

  const select = (meta: BuildingMeta | null): void => {
    selected = meta;
    marker.visible = meta !== null;
    hud.showFeature(meta ? { meta, census: municipality.building(meta.id) } : null);
  };
  hud.onFeatureClosed(() => {
    selected = null;
    marker.visible = false;
  });

  // ------------------------------------------------------------------- time
  const togglePause = (): void => {
    calendar.setPaused(!calendar.isPaused());
  };
  hud.onSpeed((value) => {
    if (value === 'pause') togglePause();
    else calendar.setSpeed(value);
  });

  // ------------------------------------------------------------------ input
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  const input = createInput(canvas, {
    onRotate: (steps) => camera.rotate(steps),
    onZoom: (direction) => camera.zoom(direction),
    onDrag: (dx, dy) => camera.drag(dx, dy, canvas.clientHeight),
    onPick: (x, y) => {
      pointer.set(x, y);
      raycaster.setFromCamera(pointer, camera.camera);
      const [hit] = raycaster.intersectObjects(chunkManager.pickables(), false);
      select(hit ? chunkManager.featureAt(hit) : null);
    },
    onTogglePause: togglePause,
    onSpeed: (index) => calendar.setSpeed(index),
    onToggleDebug: () => hud.toggleDebug(),
    onToggleShadows: () => {
      renderer.shadowMap.enabled = !renderer.shadowMap.enabled;
      renderer.shadowMap.needsUpdate = true;
    },
    onToggleHelp: (open) => hud.toggleHelp(open),
    onEscape: () => {
      if (hud.isHelpOpen()) hud.toggleHelp(false);
      else select(null);
    },
  });

  // --------------------------------------------------------------- preload
  // Show the town hall with its streets around it, not an empty plain.
  hud.setBoot('Cargando el terreno alrededor del ayuntamiento…', 0.5);
  await new Promise<void>((resolve) => {
    const pump = () => {
      // Boot is not frame-budget bound: upload as fast as the chunks arrive.
      chunkManager.update(start.x, start.z, { boot: true });
      const { ready, total, known } = chunkManager.areaProgress(start.x, start.z, BOOT_RADIUS);
      hud.setBoot(
        known ? `Construyendo geometría… ${ready}/${total} chunks` : 'Leyendo el índice de la región…',
        0.5 + 0.5 * (total === 0 ? (known ? 1 : 0) : ready / total),
      );
      if (known && ready >= total) {
        resolve();
        return;
      }
      requestAnimationFrame(pump);
    };
    pump();
  });
  camera.snapTo({ x: start.x, y: chunkManager.heightAt(start.x, start.z) ?? 0, z: start.z });

  // ------------------------------------------------------------------ frame
  let clock = 0;

  const fixedUpdate = (step: number): void => {
    // The controls sheet stops the calendar: nobody reads it while the months go by.
    if (hud.isHelpOpen()) return;
    const tick = calendar.advance(step);
    if (tick.newYear) say(`Feliz año ${calendar.date().getUTCFullYear()}`, 'good');
    else if (tick.newMonth) say(`Empieza ${calendar.monthName()}`);
  };

  /** The ground the camera shows, for the minimap: where the screen's corners meet the focus plane. */
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const cornerRay = new THREE.Raycaster();
  const cornerHit = new THREE.Vector3();
  const CORNERS: [number, number][] = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
  const viewCorners = (): { x: number; z: number }[] => {
    groundPlane.constant = -camera.focus().y;
    const corners: { x: number; z: number }[] = [];
    for (const [x, y] of CORNERS) {
      pointer.set(x, y);
      cornerRay.setFromCamera(pointer, camera.camera);
      if (cornerRay.ray.intersectPlane(groundPlane, cornerHit)) corners.push({ x: cornerHit.x, z: cornerHit.z });
    }
    return corners;
  };

  const render = (_alpha: number, dt: number): void => {
    clock += dt;
    sinceSave += dt;
    if (sinceSave >= SAVE.INTERVAL) saveNow();

    const pan = input.panAxes();
    if (pan.strafe !== 0 || pan.forward !== 0) camera.pan(pan.strafe, pan.forward, dt, pan.fast);
    const destination = camera.destination();
    const ground = chunkManager.heightAt(destination.x, destination.z);
    if (ground !== null) camera.setGroundHeight(ground);
    camera.update(dt);

    const focus = camera.focus();
    chunkManager.setDetail(camera.getViewSize());
    chunkManager.update(focus.x, focus.z);
    fitView(camera.getViewSize(), camera.getAspect());
    followSun(focus);

    if (selected) {
      const [x, z] = selected.centre;
      const base = chunkManager.heightAt(x, z) ?? focus.y;
      // Bobbing, and big enough to spot from far out.
      const scale = Math.max(1, camera.getViewSize() / 60);
      marker.scale.setScalar(scale);
      marker.position.set(x, base + selected.height + scale * (1.6 + 0.4 * Math.sin(clock * 3)), z);
    }

    minimap.update(dt, viewCorners());
    renderer.render(scene, camera.camera);

    const [lat, lon] = projector.toGeo(focus.x, focus.z);
    hud.update({
      now: clock,
      date: calendar.shortDate(),
      paused: calendar.isPaused(),
      speedIndex: calendar.speedIndex(),
      population: municipality.population(),
      fps: loop.metrics.fps,
      frameMs: loop.metrics.frameMs,
      chunksReady: chunkManager.stats.ready,
      chunksLoading: chunkManager.stats.loading,
      triangles: chunkManager.stats.triangles,
      drawCalls: renderer.info.render.calls,
      viewSize: camera.getViewSize(),
      x: focus.x,
      z: focus.z,
      lat,
      lon,
    });
  };

  const loop = createLoop({ fixedUpdate, render });

  const onResize = () => resize(camera);
  window.addEventListener('resize', onResize);

  return {
    /** Handles for the console while developing; nothing in the game uses them. */
    debug: { gpu, scene, renderer, camera, chunkManager, calendar, municipality, manifest, speeds: TIME.SPEEDS },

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
      const title = mayor.title === 'alcalde' ? 'alcalde' : 'alcaldesa';
      say(
        saved
          ? `${mayor.title === 'alcalde' ? 'Bienvenido' : 'Bienvenida'} de nuevo al ayuntamiento de ${municipality.name}`
          : `${mayor.name} toma posesión como ${title} de ${municipality.name}`,
        'good',
      );
      if (municipality.data.populationEstimated) say('OSM no da la población oficial de este municipio: es una estimación');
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
      minimap.dispose();
      scene.remove(marker);
      marker.geometry.dispose();
      (marker.material as THREE.Material).dispose();
      territory.texture.dispose();
      chunkManager.dispose();
      renderer.dispose();
    },
  };
};
