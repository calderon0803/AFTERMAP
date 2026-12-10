/**
 * Game assembly.
 *
 * Wires the layers together and owns the order of a frame:
 *   fixed tick -> the calendar (game days, months, years) -> the works and
 *                 the accounts (settled each month, closed each year)
 *   frame      -> camera (keys, drag, zoom) -> streaming -> works on the map
 *                 (and the one being placed) -> map -> UI -> draw
 *
 * The player governs one municipality: its census and outline come from the
 * pipeline (public/world/municipalities/<ine>.json), the camera stays over its
 * land, and everything beyond its boundary is drawn dimmed.
 *
 * Nothing here knows how cartography was produced, and nothing here parses it.
 */

import * as THREE from 'three';

import { CENSUS, COVERAGE, PLACEMENT, SAVE, TIME, WORLD_PATH } from '../config/game.config.ts';
import { createIsoCamera } from '../engine/iso-camera.ts';
import { createInput } from '../engine/input.ts';
import { createLoop } from '../engine/loop.ts';
import { createRenderer } from '../engine/renderer.ts';
import { createProjector } from '../shared/projection.ts';
import { createChunkManager } from '../world/chunk-manager.ts';
import { createTerritoryMask } from '../world/territory-mask.ts';
import { createCoverageLayer, rampCss } from '../world/coverage-layer.ts';
import { createFacilityMeshes } from '../world/facility-meshes.ts';
import { createBuildWindow, createLayerLegend, createPlacementBar, createWorksCard, radiusOf } from '../ui/works.ts';
import { CATEGORY_IDS, censusSites, computeCoverage, satisfactionOf } from './coverage.ts';
import type { CoverageCategoryId, CoverageResult, Site } from './coverage.ts';
import {
  advanceMonth,
  businessFloorOf,
  committedOf,
  facilityType,
  isOpen,
  plannedWorksOf,
  removeFacility,
  restoreFacilitiesState,
  startWorks,
  typeOf,
  upkeepOf,
} from './facilities.ts';
import type { FacilityType, FacilityTypeId } from './facilities.ts';
import { checkPlacement } from './placement.ts';
import { createMinimap } from '../ui/minimap.ts';
import { createBudgetWindow, reportHtml } from '../ui/budget.ts';
import { createLettersWindow } from '../ui/complaints.ts';
import { createPostbox, restoreLettersState, type Letter } from './complaints.ts';
import { escapeHtml, formatMoney, formatNumber } from '../ui/format.ts';
import { createCalendar } from './calendar.ts';
import { SERVICE_LABELS, createTreasury, debtOf, ibiOf, restoreEconomyState, sumOf, townProfile } from './economy.ts';
import { createMunicipality, loadMunicipality } from './municipality.ts';
import { createSaveSlot } from './save.ts';
import type { Hud } from '../ui/hud.ts';
import type { BuildingMeta, Municipality, WorldManifest } from '../shared/types.ts';
import type { Mayor, SaveData } from './save.ts';
import type { FacilityEffects, Ledger } from './economy.ts';
import type { BudgetTab } from '../ui/budget.ts';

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

const sumBalance = (ledger: Ledger | null): number => (ledger ? sumOf(ledger.income) - sumOf(ledger.expense) : 0);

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
    {
      name: municipality.name,
      buildings: municipality.buildingCount(),
      populationEstimated: municipality.data.populationEstimated,
      coverage: municipality.coverage(),
    },
    mayor,
  );

  // The finances: the census gives the town's shape, the save its accounts.
  const profile = townProfile(municipality.data);
  const treasury = createTreasury(profile, restoreEconomyState(saved?.economy, profile, municipality.population()));
  municipality.setPopulation(treasury.state().population);
  let ended = false;

  // The town hall's works, and the coverage of the services around the homes.
  const works = restoreFacilitiesState(saved?.facilities);
  const censusServiceSites = censusSites(municipality.data);
  const sitesNow = (): Site[] => {
    const sites = [...censusServiceSites];
    for (const facility of works.list) {
      const type = typeOf(facility);
      if (type.category && isOpen(facility)) sites.push({ x: facility.x, z: facility.z, category: type.category });
    }
    return sites;
  };
  let coverage: CoverageResult = computeCoverage(municipality.data, municipality.residentsAt, sitesNow());
  works.satisfactionStart ??= coverage.satisfaction;
  const effectsNow = (): FacilityEffects => ({
    upkeep: upkeepOf(works),
    businessFloor: businessFloorOf(works),
    satisfactionGain: coverage.satisfaction - (works.satisfactionStart ?? coverage.satisfaction),
    plannedWorks: plannedWorksOf(works),
  });
  treasury.setFacilityEffects(effectsNow());

  // The residents' letters about the services.
  const letters = restoreLettersState(saved?.letters);
  const postLetters = createPostbox(municipality);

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
  const facilityMeshes = createFacilityMeshes(scene, chunkManager.heightAt);
  const coverageLayer = createCoverageLayer(territory, municipality.boundary);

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
      economy: treasury.state(),
      facilities: works,
      letters,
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
  /** The town hall's facility whose record is open, if any. */
  let selectedFacility: number | null = null;

  /** Names of the categories a census building has near, from its coverage bits. */
  const nearOf = (bits: number): string[] =>
    COVERAGE.CATEGORIES.filter((_, index) => bits & (1 << index)).map((category) => category.name);

  const select = (meta: BuildingMeta | null): void => {
    if (meta) worksCard.hide();
    selected = meta;
    marker.visible = meta !== null || selectedFacility !== null;
    const census = meta ? municipality.building(meta.id) : null;
    // Public buildings are exempt from IBI.
    const ibi = census && !census.facility ? ibiOf(treasury.state(), census.kind, census.floorArea, census.residents) : null;
    const near = census && census.residents > 0 ? { near: nearOf(coverage.covered[census.index]), total: COVERAGE.CATEGORIES.length } : null;
    hud.showFeature(meta ? { meta, census, ibi: ibi && ibi >= 1 ? ibi : null, coverage: near } : null);
  };
  hud.onFeatureClosed(() => {
    selected = null;
    marker.visible = selectedFacility !== null;
  });

  /** Residents of the homes within a facility's reach. */
  const residentsNear = (x: number, z: number, radius: number): number => {
    const { buildings } = municipality.data;
    let total = 0;
    for (let i = 0; i < buildings.ids.length; i += 1) {
      if (Math.hypot(buildings.x[i] - x, buildings.z[i] - z) <= radius) total += municipality.residentsAt(i);
    }
    return total;
  };

  const showWorksCard = (id: number): void => {
    const facility = works.list.find((entry) => entry.id === id);
    if (!facility) return;
    const radius = radiusOf(typeOf(facility));
    worksCard.show({ facility, residents: radius !== null && isOpen(facility) ? residentsNear(facility.x, facility.z, radius) : null });
  };

  const selectFacility = (id: number): void => {
    select(null);
    selectedFacility = id;
    marker.visible = true;
    showWorksCard(id);
  };

  // ------------------------------------------------------------------ works
  /** What the works and the coverage change: the accounts, the map layer, the minimap. */
  const worksChanged = ({ coverageToo = false }: { coverageToo?: boolean } = {}): void => {
    if (coverageToo) coverage = computeCoverage(municipality.data, municipality.residentsAt, sitesNow());
    treasury.setFacilityEffects(effectsNow());
    minimap.setWorks(works.list.map((facility) => ({ corners: cornersOfFacility(facility), open: isOpen(facility) })));
    if (coverageToo) applyLayer();
    if (selectedFacility !== null) showWorksCard(selectedFacility);
  };

  const cornersOfFacility = (facility: (typeof works.list)[number]): [number, number][] => {
    const type = typeOf(facility);
    const [width, depth] = type.size;
    const cos = Math.cos(facility.angle);
    const sin = Math.sin(facility.angle);
    return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => {
      const u = (a * width) / 2;
      const v = (b * depth) / 2;
      return [facility.x + u * cos - v * sin, facility.z + u * sin + v * cos] as [number, number];
    });
  };

  const worksCard = createWorksCard({
    onRemove: (id) => {
      const facility = removeFacility(works, id);
      if (!facility) return;
      const open = isOpen(facility);
      say(`${open ? 'Derribo' : 'Obras paradas'}: ${typeOf(facility).name}`, 'bad');
      worksChanged({ coverageToo: open });
      saveNow();
    },
    onClose: () => {
      selectedFacility = null;
      marker.visible = selected !== null;
    },
  });

  // -------------------------------------------------------------- map layer
  /** 0 off, 1 all the services, then one category each. */
  let layerIndex = 0;
  const legend = createLayerLegend();
  const BINARY_COLORS = { covered: rampCss(1), missing: rampCss(0), nobody: '#4a4d48' };

  const applyLayer = (): void => {
    if (layerIndex === 0) {
      chunkManager.setLayer(null);
      legend.hide();
      minimap.setBuildingColors(null);
      return;
    }
    const category: CoverageCategoryId | null = layerIndex === 1 ? null : CATEGORY_IDS[layerIndex - 2];
    coverageLayer.draw(sitesNow(), category);
    chunkManager.setLayer(coverageLayer.texture);
    legend.show(category, category ? coverage.shares[category] : coverage.satisfaction);
    const bit = category ? 1 << CATEGORY_IDS.indexOf(category) : 0;
    minimap.setBuildingColors((index) => {
      if (municipality.residentsAt(index) <= 0) return BINARY_COLORS.nobody;
      const bits = coverage.covered[index];
      if (category) return bits & bit ? BINARY_COLORS.covered : BINARY_COLORS.missing;
      return rampCss(Math.round(satisfactionOf(bits) * 10) / 10);
    });
  };

  const nextLayer = (): void => {
    if (ended) return;
    layerIndex = (layerIndex + 1) % (CATEGORY_IDS.length + 2);
    applyLayer();
  };

  // -------------------------------------------------------------- placing
  const placementBar = createPlacementBar();
  let placing: { type: FacilityType; angle: number } | null = null;
  /** Where the pointer is over the map, in normalised device coordinates. */
  let hover: [number, number] | null = null;
  /** The last spot checked: placing only re-checks when it moves, turns, or time passes. */
  let placement: { key: string; x: number; z: number; problem: string | null; base: number } | null = null;
  let placementAge = 0;

  const fundsNow = () => ({ cash: treasury.state().cash, committed: committedOf(works) });

  const stopPlacing = (): void => {
    placing = null;
    placement = null;
    placementBar.hide();
    facilityMeshes.hideGhost();
  };

  const startPlacing = (id: FacilityTypeId): void => {
    const type = facilityType(id);
    if (!type || ended) return;
    select(null);
    worksCard.hide();
    placing = { type, angle: placing?.angle ?? 0 };
    placement = null;
    placementBar.show(type);
  };

  const groundRay = new THREE.Raycaster();
  const groundHit = new THREE.Vector3();
  const pointerPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  /** The ground under the pointer: the ray meets a plane at the ground's height, refined twice. */
  const groundUnderPointer = (ndc: [number, number]): { x: number; z: number } | null => {
    groundRay.setFromCamera(new THREE.Vector2(ndc[0], ndc[1]), camera.camera);
    let height = camera.focus().y;
    for (let i = 0; i < 3; i += 1) {
      pointerPlane.constant = -height;
      if (!groundRay.ray.intersectPlane(pointerPlane, groundHit)) return null;
      const ground = chunkManager.heightAt(groundHit.x, groundHit.z);
      if (ground === null) break;
      height = ground;
    }
    return { x: groundHit.x, z: groundHit.z };
  };

  const placementWorld = {
    contains: (x: number, z: number) => municipality.contains(x, z),
    occupancyAt: (x: number, z: number) => chunkManager.occupancyAt(x, z),
    heightAt: (x: number, z: number) => chunkManager.heightAt(x, z),
    facilities: works.list,
  };

  /** Moves the ghost to the pointer and says whether it can go there. */
  const updatePlacement = (dt: number): void => {
    placementAge += dt;
    if (!placing || !hover) {
      facilityMeshes.hideGhost();
      return;
    }
    const point = groundUnderPointer(hover);
    if (!point) return;
    const x = Math.round(point.x);
    const z = Math.round(point.z);
    const key = `${x},${z},${placing.angle}`;
    // Chunks load and money changes: look again now and then even if nothing moved.
    if (!placement || placement.key !== key || placementAge > 0.5) {
      placementAge = 0;
      const check = checkPlacement({ ...placementWorld, facilities: works.list }, placing.type, x, z, placing.angle);
      let problem = check.problem;
      const funds = fundsNow();
      if (!problem && funds.cash - funds.committed < placing.type.cost) {
        problem = `Falta dinero: hacen falta ${formatMoney(placing.type.cost)} libres y hay ${formatMoney(Math.max(0, funds.cash - funds.committed))}`;
      }
      placement = { key, x, z, problem, base: check.ground?.max ?? chunkManager.heightAt(x, z) ?? 0 };
      placementBar.setStatus(problem);
    }
    facilityMeshes.showGhost(placing.type, x, z, placing.angle, placement.base, placement.problem === null, radiusOf(placing.type));
  };

  const placeHere = (): void => {
    if (!placing || !placement || placement.problem !== null) return;
    const type = placing.type;
    startWorks(works, type, placement.x, placement.z, placing.angle);
    say(`Empiezan las obras: ${type.name} (${type.months} meses, ${formatMoney(type.cost)})`, 'good');
    stopPlacing();
    worksChanged();
    saveNow();
  };

  const turnPlacement = (direction: number): void => {
    if (!placing) return;
    const step = (PLACEMENT.ROTATE_STEP * Math.PI) / 180;
    placing.angle = Math.round((placing.angle + direction * step) / step) * step;
    placing.angle = ((placing.angle % Math.PI) + Math.PI) % Math.PI;
  };

  // ------------------------------------------------------------------- time
  const togglePause = (): void => {
    calendar.setPaused(!calendar.isPaused());
  };
  hud.onSpeed((value) => {
    if (value === 'pause') togglePause();
    else calendar.setSpeed(value);
  });

  // -------------------------------------------------------------- finances
  const budget = createBudgetWindow(treasury, { year: () => calendar.date().getUTCFullYear() });
  const buildWindow = createBuildWindow({ funds: fundsNow, onChoose: startPlacing });
  const openWindow = (tab: BudgetTab): void => {
    if (ended || hud.isReportOpen()) return;
    hud.toggleHelp(false);
    buildWindow.close();
    lettersWindow.close();
    budget.toggle(tab);
  };
  hud.onWindow(openWindow);

  /** The home a letter comes from: the camera goes there, and its record opens once its chunk is in. */
  let letterHome: { x: number; z: number; id: string; until: number } | null = null;
  const showLetterHome = (letter: Letter): void => {
    const { buildings } = municipality.data;
    const x = buildings.x[letter.building];
    const z = buildings.z[letter.building];
    if (x === undefined) return;
    select(null);
    worksCard.hide();
    camera.lookAt(x, z);
    letterHome = { x, z, id: buildings.ids[letter.building], until: clock + 8 };
  };
  const lettersWindow = createLettersWindow({
    letters: () => letters,
    economy: () => treasury.state(),
    onShowHome: showLetterHome,
    onService: (id) => {
      buildWindow.close();
      budget.showService(id);
    },
    onRead: () => updateLettersBadge(),
  });
  const lettersBadge = document.getElementById('letters-badge') as HTMLElement;
  function updateLettersBadge(): void {
    const unread = lettersWindow.unread();
    lettersBadge.hidden = unread === 0;
    lettersBadge.textContent = unread > 9 ? '9+' : String(unread);
  }
  updateLettersBadge();
  const openLetters = (): void => {
    if (ended || hud.isReportOpen()) return;
    hud.toggleHelp(false);
    budget.close();
    buildWindow.close();
    stopPlacing();
    lettersWindow.toggle();
  };

  const openBuild = (): void => {
    if (ended || hud.isReportOpen()) return;
    hud.toggleHelp(false);
    budget.close();
    lettersWindow.close();
    stopPlacing();
    buildWindow.toggle();
  };
  hud.onAction((action) => {
    if (action === 'build') openBuild();
    else if (action === 'letters') openLetters();
    else nextLayer();
  });

  /** Windows that stop the clock: nobody reads them while the months go by. */
  const isModalOpen = (): boolean => ended || hud.isHelpOpen() || budget.isOpen() || buildWindow.isOpen() || lettersWindow.isOpen() || hud.isReportOpen();

  const endGame = (): void => {
    ended = true;
    budget.close();
    buildWindow.close();
    lettersWindow.close();
    stopPlacing();
    const state = treasury.state();
    const first = state.reports[0];
    hud.showFinal(
      `<p class="report__verdict is-bad">El Gobierno de Cantabria interviene las cuentas de ${escapeHtml(municipality.name)}</p>
      <p class="window__note">${escapeHtml(mayor.name)} cerró ${state.redYears} años seguidos con la caja en negativo. Un interventor se hace cargo de la hacienda municipal: aquí termina tu mandato.</p>
      <div class="facts">
        <div><span>Caja</span><b class="is-bad">${formatMoney(state.cash)}</b></div>
        <div><span>Deuda viva</span><b>${formatMoney(debtOf(state))}</b></div>
        <div><span>Habitantes</span><b>${formatNumber(first?.populationStart ?? state.population)} → ${formatNumber(state.population)}</b></div>
      </div>`,
      () => {
        savingEnabled = false;
        saveSlot.clear();
        window.location.reload();
      },
    );
    saveSlot.clear();
    savingEnabled = false;
  };

  /** The month that just ended: its accounts, and what changed with them. */
  const settleMonth = (): void => {
    const progress = advanceMonth(works);
    const news = treasury.settleMonth({ investment: progress.investment, sales: progress.sales });
    for (const facility of progress.opened) {
      const type = typeOf(facility);
      say(`Inauguración: ${type.name}`, 'good');
      if ('dwellings' in type) {
        const newcomers = type.dwellings * PLACEMENT.RESIDENTS_PER_DWELLING;
        treasury.addResidents(newcomers);
        say(`Llegan ≈ ${formatNumber(newcomers)} vecinos a las ${type.dwellings} viviendas protegidas`, 'good');
      }
    }
    municipality.setPopulation(treasury.state().population);
    worksChanged({ coverageToo: progress.opened.length > 0 });
    for (const tier of news.tiersCrossed) {
      say(
        tier.up
          ? `${municipality.name} supera los ${formatNumber(tier.from)} habitantes: la ley le exige nuevos servicios`
          : `${municipality.name} baja de ${formatNumber(tier.from)} habitantes: algunos servicios dejan de ser obligatorios`,
        tier.up ? 'good' : 'bad',
      );
    }
    const arrived = postLetters(letters, treasury.state(), calendar.days());
    if (arrived.length > 0) updateLettersBadge();
    for (const id of news.failing) say(`Crecen las quejas: ${SERVICE_LABELS[id].toLowerCase()} funciona cada vez peor`, 'bad');
    for (const id of news.recovered) say(`${SERVICE_LABELS[id]} vuelve a funcionar`, 'good');
    if (treasury.state().cash < 0 && treasury.state().cash - news.balance >= 0) say('La caja entra en números rojos', 'bad');
  };

  /** 31 December: the year's report, the new by-laws, and the reckoning. */
  const closeYear = (year: number): void => {
    const hadPendingTaxes = treasury.state().pendingTaxes !== null;
    const { report, bankrupt } = treasury.closeYear(year);
    if (bankrupt) {
      endGame();
      return;
    }
    let html = reportHtml(report);
    if (hadPendingTaxes) html += '<p class="window__note">Desde hoy rigen las nuevas ordenanzas fiscales.</p>';
    if (treasury.state().redYears > 0) {
      html += '<p class="window__warning">El año cierra con la caja en negativo. Si el próximo también, el Gobierno de Cantabria intervendrá el ayuntamiento.</p>';
    }
    budget.close();
    hud.showReport(`Cierre del ejercicio ${year}`, html, () => saveNow());
    saveNow();
  };

  // ------------------------------------------------------------------ input
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  const input = createInput(canvas, {
    onRotate: (steps) => camera.rotate(steps),
    onZoom: (direction) => camera.zoom(direction),
    onDrag: (dx, dy) => camera.drag(dx, dy, canvas.clientHeight),
    onPick: (x, y) => {
      if (placing) {
        hover = [x, y];
        placeHere();
        return;
      }
      pointer.set(x, y);
      raycaster.setFromCamera(pointer, camera.camera);
      const [building] = raycaster.intersectObjects(chunkManager.pickables(), false);
      const [site] = raycaster.intersectObjects(facilityMeshes.pickables(), true);
      const facility = site ? facilityMeshes.facilityAt(site) : null;
      if (facility !== null && (!building || site.distance <= building.distance)) selectFacility(facility);
      else select(building ? chunkManager.featureAt(building) : null);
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
      else if (budget.isOpen()) budget.close();
      else if (buildWindow.isOpen()) buildWindow.close();
      else if (lettersWindow.isOpen()) lettersWindow.close();
      else if (placing) stopPlacing();
      else {
        select(null);
        worksCard.hide();
      }
    },
    onWindow: openWindow,
    onBuild: openBuild,
    onLayer: nextLayer,
    onLetters: openLetters,
    onTurn: turnPlacement,
    onHover: (x, y) => {
      hover = [x, y];
    },
    onLeave: () => {
      hover = null;
    },
    onSecondaryClick: () => {
      if (placing) stopPlacing();
    },
  });

  // The works saved with the game, on the minimap and in the accounts.
  worksChanged();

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

  const onTick = (tick: { newMonth: boolean; newYear: boolean }): void => {
    if (!tick.newMonth) return;
    settleMonth();
    if (tick.newYear) closeYear(calendar.date().getUTCFullYear() - 1);
    else say(`Empieza ${calendar.monthName()}`);
  };

  const fixedUpdate = (step: number): void => {
    if (isModalOpen()) return;
    onTick(calendar.advance(step));
  };

  /** Development only: runs the clock to the start of the next month at once. */
  const skipMonth = (): void => {
    const wasPaused = calendar.isPaused();
    calendar.setPaused(false);
    for (let i = 0; i < 100000; i += 1) {
      const tick = calendar.advance(1);
      if (tick.newMonth) {
        onTick(tick);
        break;
      }
    }
    calendar.setPaused(wasPaused);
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

    facilityMeshes.sync(works.list);
    updatePlacement(dt);

    if (letterHome) {
      // The chunk may still be loading: wait for the building, a few seconds at most.
      const hit = chunkManager.buildingNear(letterHome.x, letterHome.z, 3);
      if (hit && hit.meta.id === letterHome.id) {
        select(hit.meta);
        letterHome = null;
      } else if (clock > letterHome.until) letterHome = null;
    }

    // Bobbing, and big enough to spot from far out.
    const markerScale = Math.max(1, camera.getViewSize() / 60);
    const bob = markerScale * (1.6 + 0.4 * Math.sin(clock * 3));
    if (selected) {
      const [x, z] = selected.centre;
      const base = chunkManager.heightAt(x, z) ?? focus.y;
      marker.scale.setScalar(markerScale);
      marker.position.set(x, base + selected.height + bob, z);
    } else if (selectedFacility !== null) {
      const facility = works.list.find((entry) => entry.id === selectedFacility);
      const top = facilityMeshes.topOf(selectedFacility);
      if (facility && top !== null) {
        marker.scale.setScalar(markerScale);
        marker.position.set(facility.x, top + bob, facility.z);
      }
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
      cash: treasury.state().cash,
      monthBalance: treasury.state().lastMonth ? sumBalance(treasury.state().lastMonth) : null,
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
    debug: { gpu, scene, renderer, camera, chunkManager, calendar, municipality, treasury, works, letters, coverage: () => coverage, skipMonth, manifest, speeds: TIME.SPEEDS },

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
      const coverage = municipality.coverage();
      if (coverage < CENSUS.LOW_COVERAGE) {
        say(
          `El mapa solo tiene viviendas para el ${Math.round(coverage * 100)} % de los vecinos de ${municipality.name}: el resto vive en edificios que no recoge`,
          'bad',
        );
      }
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
      facilityMeshes.dispose();
      coverageLayer.dispose();
      chunkManager.dispose();
      renderer.dispose();
    },
  };
};
