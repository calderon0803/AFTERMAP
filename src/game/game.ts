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

import { CENSUS, CONDITION, COVERAGE, PLACEMENT, SAVE, SPOTS, TIME, WORLD_PATH } from '../config/game.config.ts';
import { createIsoCamera } from '../engine/iso-camera.ts';
import { createInput } from '../engine/input.ts';
import { createLoop } from '../engine/loop.ts';
import { createRenderer } from '../engine/renderer.ts';
import { createProjector } from '../shared/projection.ts';
import { createChunkManager } from '../world/chunk-manager.ts';
import { createTerritoryMask } from '../world/territory-mask.ts';
import { createCoverageLayer, rampCss } from '../world/coverage-layer.ts';
import { createFacilityMeshes } from '../world/facility-meshes.ts';
import { createSpotMarkers } from '../world/spot-markers.ts';
import { createBuildWindow, createLayerLegend, createPlacementBar, createWorksCard, radiusOf } from '../ui/works.ts';
import { CATEGORY_IDS, computeCoverage, satisfactionOf } from './coverage.ts';
import type { CoverageCategoryId, CoverageResult, Site } from './coverage.ts';
import {
  advanceMonth,
  businessFloorOf,
  committedOf,
  energySavingOf,
  facilityType,
  isOpen,
  plannedWorksOf,
  removeFacility,
  restoreFacilitiesState,
  startImprovement,
  startWorks,
  typeOf,
  upkeepOf,
} from './facilities.ts';
import type { FacilityType, FacilityTypeId, Improvement } from './facilities.ts';
import { checkPlacement } from './placement.ts';
import {
  ageOf,
  builtIn,
  categoryOf,
  CONDITION_LABELS,
  conditionOf,
  dwellingsOf,
  expansionFor,
  expansionOf,
  grantArea,
  homeScore,
  housingOf,
  isMunicipal,
  rehabOf,
  sitesOf,
  sportsOf,
  spotCategory,
  spotLabel,
  spotRadius,
  upgradeForType,
  worksOn,
  worksOnSpot,
} from './upgrades.ts';
import { createMinimap } from '../ui/minimap.ts';
import { createBudgetWindow, reportHtml } from '../ui/budget.ts';
import { createLettersWindow } from '../ui/complaints.ts';
import { createPostbox, restoreLettersState, type Letter } from './complaints.ts';
import { escapeHtml, formatMoney, formatNumber } from '../ui/format.ts';
import { createCalendar } from './calendar.ts';
import { SERVICE_LABELS, createTreasury, debtOf, ibiOf, restoreEconomyState, sumOf, townProfile } from './economy.ts';
import { createMunicipality, FACILITY_LABELS, loadMunicipality, type CensusEntry } from './municipality.ts';
import { createSaveSlot } from './save.ts';
import type { FeatureInfo, Hud, SpotRecord } from '../ui/hud.ts';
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

  const calendar = createCalendar(isFiniteNumber(saved?.days) ? saved.days : 0);
  const yearNow = (): number => calendar.date().getUTCFullYear();

  // The town hall's works, the coverage of the services around the homes, and the state of the homes.
  const works = restoreFacilitiesState(saved?.facilities);
  const sitesNow = (): Site[] => sitesOf(municipality.data, works, yearNow());
  let coverage: CoverageResult = computeCoverage(municipality.data, municipality.residentsAt, sitesNow());
  if (!works.conditionAware && works.satisfactionStart !== null) {
    // Saved before run-down facilities reached less: the start moves with the new measure, so nothing is lost by loading.
    const before = computeCoverage(municipality.data, municipality.residentsAt, sitesOf(municipality.data, works, yearNow(), false));
    works.satisfactionStart += coverage.satisfaction - before.satisfaction;
  }
  works.conditionAware = true;
  if (!works.spotsAware && works.satisfactionStart !== null) {
    // Likewise for the playgrounds, pitches and parks the census gained.
    const before = computeCoverage(municipality.data, municipality.residentsAt, sitesOf(municipality.data, works, yearNow(), true, false));
    works.satisfactionStart += coverage.satisfaction - before.satisfaction;
  }
  works.spotsAware = true;
  works.satisfactionStart ??= coverage.satisfaction;
  const housingNow = (): number => housingOf(municipality.data, works, municipality.residentsAt, yearNow());
  let housing = housingNow();
  works.housingStart ??= housing;
  const effectsNow = (): FacilityEffects => ({
    upkeep: upkeepOf(works),
    businessFloor: businessFloorOf(works),
    satisfactionGain:
      coverage.satisfaction - (works.satisfactionStart ?? coverage.satisfaction) +
      CONDITION.HOUSING_WEIGHT * (housing - (works.housingStart ?? housing)),
    plannedWorks: plannedWorksOf(works),
    energySaving: energySavingOf(works),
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
  // The census's playgrounds, pitches and parks, each an icon on the map.
  const spots = municipality.data.spots ?? [];
  const spotMarkers = createSpotMarkers(scene, chunkManager.heightAt);
  spotMarkers.set(spots.map((spot) => ({
    x: spot.x,
    z: spot.z,
    icon: SPOTS[spot.kind].icon,
    color: spotCategory(spot) === 'green' ? '#9cc46f' : '#e3a15f',
  })));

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
  /** The leisure place (index in the census's spots) whose record is open, if any. */
  let selectedSpot: number | null = null;

  /** Names of the categories a census building has near, from its coverage bits. */
  const nearOf = (bits: number): string[] =>
    COVERAGE.CATEGORIES.filter((_, index) => bits & (1 << index)).map((category) => category.name);

  // ------------------------------------------------------------ improvements
  /** Money free for new works: cash less what the works under way still owe. */
  const freeFunds = (): number => treasury.state().cash - committedOf(works);
  const blockedBy = (cost: number): string | null => (freeFunds() >= cost ? null : 'Falta dinero');

  /**
   * Residents within a radius who have no service of the category near
   * today: what enlarging (or restoring) a facility there would add.
   */
  const uncoveredNear = (x: number, z: number, radius: number, category: CoverageCategoryId): number => {
    const { buildings } = municipality.data;
    const bit = 1 << CATEGORY_IDS.indexOf(category);
    let total = 0;
    for (let i = 0; i < buildings.ids.length; i += 1) {
      if (coverage.covered[i] & bit || Math.hypot(buildings.x[i] - x, buildings.z[i] - z) > radius) continue;
      total += municipality.residentsAt(i);
    }
    return total;
  };
  /** "llegaría a ≈ 1.200 vecinos más" or that nobody would gain. */
  const reachText = (gain: number, verb: string): string =>
    gain >= 1 ? `${verb} ≈ ${formatNumber(gain)} vecinos que hoy no tienen ninguno cerca` : 'todos sus vecinos ya tienen otro cerca: no ganarían nada';
  /** The radius a category's facility has, enlarged or not. */
  const radiusFor = (category: CoverageCategoryId, enlarged: boolean): number =>
    (COVERAGE.CATEGORIES.find((entry) => entry.id === category)?.radius ?? 0) * (enlarged ? (expansionFor(category)?.reach ?? 1) : 1);

  /** What can be done to a census building, and how it stands. */
  const upgradesOf = (census: CensusEntry): Pick<FeatureInfo, 'age' | 'works' | 'owner' | 'actions'> => {
    const { data } = municipality;
    const year = yearNow();
    const built = builtIn(data, census.index);
    const years = ageOf(data, works, census.index, year);
    const condition = years === null ? null : conditionOf(years);
    const age = built !== null && years !== null && condition !== null
      ? { built, years: year - built, condition: CONDITION_LABELS[condition], poor: condition === 'poor', renovated: works.renovated[census.index] ?? null }
      : null;
    const busy = worksOn(works, census.index);
    const result: Pick<FeatureInfo, 'age' | 'works' | 'owner' | 'actions'> = {
      age,
      works: busy ? { label: busy.kind === 'grant' ? 'Rehabilitación con ayudas' : busy.label, monthsDone: busy.monthsDone, months: busy.months } : null,
      owner: null,
      actions: [],
    };
    if (busy) return result;
    if (census.facility) {
      if (!isMunicipal(census.facility, census.name)) {
        result.owner = 'No es del ayuntamiento: lo gestiona el Gobierno de Cantabria, el Estado o una entidad privada.';
        return result;
      }
      if (years !== null && years >= CONDITION.AGE_GOOD) {
        const { cost, months } = rehabOf(census.floorArea);
        const saving = census.floorArea * CONDITION.REHAB_SAVING_PER_M2;
        const category = categoryOf(census.facility);
        const enlarged = works.expanded.includes(census.index);
        // A run-down facility reaches less: restored, it reaches its whole radius again.
        const regained = condition === 'poor' && category
          ? `; ${reachText(uncoveredNear(data.buildings.x[census.index], data.buildings.z[census.index], radiusFor(category, enlarged), category), 'vuelve a llegar a')}`
          : '';
        result.actions.push({
          id: 'rehab',
          label: 'Rehabilitar fachada y cubierta',
          detail: `${formatMoney(cost)} · ${months} meses · ahorra ${formatMoney(saving)}/año en energía${regained}`,
          blocked: blockedBy(cost),
        });
      }
      const category = categoryOf(census.facility);
      const expansion = expansionFor(category);
      if (expansion && category && !works.expanded.includes(census.index)) {
        const gain = uncoveredNear(data.buildings.x[census.index], data.buildings.z[census.index], radiusFor(category, true), category);
        result.actions.push({
          id: 'expand',
          label: expansion.name,
          detail: `${formatMoney(expansion.cost)} · ${expansion.months} meses · +${formatMoney(expansion.upkeep)}/año de mantenimiento · ${reachText(gain, 'llegaría a')}`,
          blocked: blockedBy(expansion.cost),
        });
      }
      return result;
    }
    if (census.residents > 0 && years !== null && years >= CONDITION.GRANT_AGE) {
      const dwellings = dwellingsOf(data, census.index, census.residents);
      const cost = dwellings * CONDITION.GRANT_PER_DWELLING;
      result.actions.push({
        id: 'grant',
        label: 'Ayudas para rehabilitar este edificio',
        detail: `${formatNumber(dwellings)} ${dwellings === 1 ? 'vivienda' : 'viviendas'} · ${formatMoney(cost)} · ${CONDITION.GRANT_MONTHS} meses`,
        blocked: blockedBy(cost),
      });
      const area = grantArea(data, works, municipality.residentsAt, year, data.buildings.x[census.index], data.buildings.z[census.index], CONDITION.GRANT_RADIUS);
      if (area.buildings.length > 1) {
        const areaCost = area.dwellings * CONDITION.GRANT_PER_DWELLING;
        result.actions.push({
          id: 'grant-area',
          label: `Ayudas para toda la zona (${CONDITION.GRANT_RADIUS} m)`,
          detail: `${formatNumber(area.buildings.length)} edificios, ${formatNumber(area.dwellings)} viviendas · ${formatMoney(areaCost)} · ${CONDITION.GRANT_MONTHS} meses`,
          blocked: blockedBy(areaCost),
        });
      }
    }
    return result;
  };

  /** Starts an improvement offered in the open record. */
  const startUpgrade = (action: string): void => {
    if (selectedSpot !== null) {
      if (action === 'spot-upgrade') startSpotUpgrade(selectedSpot);
      return;
    }
    const census = selected ? municipality.building(selected.id) : null;
    if (!census || worksOn(works, census.index)) return;
    const { data } = municipality;
    const x = data.buildings.x[census.index];
    const z = data.buildings.z[census.index];
    const title = census.name ?? (census.facility ? FACILITY_LABELS[census.facility] ?? 'edificio municipal' : 'edificio');
    let started: Improvement | null = null;
    if (action === 'rehab') {
      const { cost, months } = rehabOf(census.floorArea);
      if (blockedBy(cost)) return;
      started = startImprovement(works, {
        kind: 'rehab', label: `Rehabilitación: ${title}`, buildings: [census.index], facility: null, x, z, cost, months,
        upkeep: 0, saving: Math.round(census.floorArea * CONDITION.REHAB_SAVING_PER_M2),
      });
    } else if (action === 'expand') {
      const expansion = expansionFor(categoryOf(census.facility));
      if (!expansion || blockedBy(expansion.cost)) return;
      started = startImprovement(works, {
        kind: 'expand', label: `${expansion.name} (${title})`, buildings: [census.index], facility: null, x, z,
        cost: expansion.cost, months: expansion.months, upkeep: expansion.upkeep, saving: 0,
      });
    } else if (action === 'grant' || action === 'grant-area') {
      const area = action === 'grant'
        ? { buildings: [census.index], dwellings: dwellingsOf(data, census.index, census.residents) }
        : grantArea(data, works, municipality.residentsAt, yearNow(), x, z, CONDITION.GRANT_RADIUS);
      const cost = area.dwellings * CONDITION.GRANT_PER_DWELLING;
      if (area.buildings.length === 0 || blockedBy(cost)) return;
      started = startImprovement(works, {
        kind: 'grant', label: action === 'grant' ? `Ayudas a la rehabilitación: ${title}` : `Ayudas a la rehabilitación: ${area.buildings.length} edificios`,
        buildings: area.buildings, facility: null, x, z, cost, months: CONDITION.GRANT_MONTHS, upkeep: 0, saving: 0,
      });
    }
    if (!started) return;
    say(`Empiezan las obras: ${started.label}`, 'good');
    worksChanged();
    select(selected);
    saveNow();
  };
  hud.onFeatureAction(startUpgrade);

  /** For the year's report: the municipal buildings that need works, and the homes. */
  const stockNote = (): string => {
    const { data } = municipality;
    const year = yearNow();
    const names = new Map(data.buildings.names);
    let poorPublic = 0;
    for (const [index, facility] of data.buildings.facilities) {
      if (!isMunicipal(facility, names.get(index) ?? null) || worksOn(works, index)) continue;
      const age = ageOf(data, works, index, year);
      if (age !== null && conditionOf(age) === 'poor') poorPublic += 1;
    }
    let poorResidents = 0;
    let known = 0;
    for (let i = 0; i < data.buildings.ids.length; i += 1) {
      const people = municipality.residentsAt(i);
      const age = people > 0 ? ageOf(data, works, i, year) : null;
      if (age === null) continue;
      known += people;
      if (conditionOf(age) === 'poor') poorResidents += people;
    }
    const share = known > 0 ? poorResidents / known : 0;
    return `<p class="window__note">Edificios: <b>${formatNumber(poorPublic)} municipales</b> necesitan rehabilitación, y el <b>${formatNumber(share * 100)} %</b> de los vecinos vive en casas de más de ${CONDITION.AGE_POOR} años. Rehabilítalos desde su ficha.</p>`;
  };

  const select = (meta: BuildingMeta | null): void => {
    if (meta) worksCard.hide();
    selected = meta;
    if (meta) selectedSpot = null;
    marker.visible = meta !== null || selectedFacility !== null || selectedSpot !== null;
    const census = meta ? municipality.building(meta.id) : null;
    // Public buildings are exempt from IBI.
    const ibi = census && !census.facility ? ibiOf(treasury.state(), census.kind, census.floorArea, census.residents) : null;
    const near = census && census.residents > 0 ? { near: nearOf(coverage.covered[census.index]), total: COVERAGE.CATEGORIES.length } : null;
    const upgrades = census ? upgradesOf(census) : { age: null, works: null, owner: null, actions: [] };
    hud.showFeature(meta ? { meta, census, ibi: ibi && ibi >= 1 ? ibi : null, coverage: near, ...upgrades } : null);
  };
  hud.onFeatureClosed(() => {
    selected = null;
    selectedSpot = null;
    marker.visible = selectedFacility !== null;
  });

  // ------------------------------------------------------------ leisure places
  const distanceText = (meters: number): string => (meters >= 1000 ? `${formatNumber(meters / 1000, 1)} km` : `${formatNumber(meters)} m`);

  /** The record of a leisure place: what it is, how far it serves, and its improvement. */
  const spotRecord = (index: number): SpotRecord => {
    const spot = spots[index];
    const { upgrade } = SPOTS[spot.kind];
    const improved = works.expandedSpots.includes(spot.id);
    const radius = spotRadius(spot) * (improved ? upgrade.reach : 1);
    const category = spotCategory(spot);
    const categoryName = COVERAGE.CATEGORIES.find((entry) => entry.id === category)?.name.toLowerCase() ?? category;
    const busy = worksOnSpot(works, spot.id);
    const actions: SpotRecord['actions'] = [];
    if (!busy && !improved) {
      const gain = uncoveredNear(spot.x, spot.z, spotRadius(spot) * upgrade.reach, category);
      actions.push({
        id: 'spot-upgrade',
        label: upgrade.name,
        detail: `${formatMoney(upgrade.cost)} · ${upgrade.months} meses · +${formatMoney(upgrade.upkeep)}/año de mantenimiento · ${reachText(gain, 'llegaría a')}`,
        blocked: blockedBy(upgrade.cost),
      });
    }
    return {
      title: spot.name ?? spotLabel(spot),
      use: spotLabel(spot),
      icon: SPOTS[spot.kind].icon,
      sports: spot.kind === 'pitch' ? sportsOf(spot) : null,
      area: spot.area,
      count: spot.count ?? 1,
      reach: `${distanceText(radius)} · ≈ ${formatNumber(residentsNear(spot.x, spot.z, radius))} vecinos`,
      serves: `Público y municipal: da ${categoryName} a los vecinos de alrededor.${improved ? ` Mejorado: ${upgrade.name.toLowerCase()}.` : ''}`,
      id: spot.id,
      works: busy ? { label: busy.label, monthsDone: busy.monthsDone, months: busy.months } : null,
      owner: null,
      actions,
    };
  };

  const selectSpot = (index: number): void => {
    if (!spots[index]) return;
    worksCard.hide();
    select(null);
    selectedFacility = null;
    selectedSpot = index;
    marker.visible = true;
    hud.showSpot(spotRecord(index));
  };

  const startSpotUpgrade = (index: number): void => {
    const spot = spots[index];
    if (!spot || worksOnSpot(works, spot.id) || works.expandedSpots.includes(spot.id)) return;
    const { upgrade } = SPOTS[spot.kind];
    if (blockedBy(upgrade.cost)) return;
    const started = startImprovement(works, {
      kind: 'expand', label: `${upgrade.name} (${spot.name ?? spotLabel(spot)})`, buildings: [], facility: null, spot: spot.id,
      x: spot.x, z: spot.z, cost: upgrade.cost, months: upgrade.months, upkeep: upgrade.upkeep, saving: 0,
    });
    say(`Empiezan las obras: ${started.label}`, 'good');
    worksChanged();
    selectSpot(index);
    saveNow();
  };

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
    const type = typeOf(facility);
    const expansion = upgradeForType(type);
    const reach = facility.expanded ? (expansion?.reach ?? 1) : 1;
    const radius = radiusOf(type);
    const enlargement = expansionOf(works, facility);
    worksCard.show({
      facility,
      residents: radius !== null && isOpen(facility) ? residentsNear(facility.x, facility.z, radius * reach) : null,
      expansion: expansion && isOpen(facility)
        ? {
            name: expansion.name,
            detail: `${formatMoney(expansion.cost)} · ${expansion.months} meses · +${formatMoney(expansion.upkeep)}/año de mantenimiento · ${
              type.category ? reachText(uncoveredNear(facility.x, facility.z, (radius ?? 0) * expansion.reach, type.category), 'llegaría a') : expansion.hint
            }`,
            progress: enlargement && enlargement.monthsDone < enlargement.months ? { done: enlargement.monthsDone, months: enlargement.months } : null,
            finished: facility.expanded === true,
            blocked: blockedBy(expansion.cost),
          }
        : null,
    });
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
    if (coverageToo) {
      coverage = computeCoverage(municipality.data, municipality.residentsAt, sitesNow());
      housing = housingNow();
    }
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
    onExpand: (id) => {
      const facility = works.list.find((entry) => entry.id === id);
      const expansion = facility ? upgradeForType(typeOf(facility)) : null;
      if (!facility || !expansion || facility.expanded || expansionOf(works, facility) || blockedBy(expansion.cost)) return;
      const started = startImprovement(works, {
        kind: 'expand', label: `${expansion.name} (${typeOf(facility).name})`, buildings: [], facility: facility.id,
        x: facility.x, z: facility.z, cost: expansion.cost, months: expansion.months, upkeep: expansion.upkeep, saving: 0,
      });
      say(`Empiezan las obras: ${started.label}`, 'good');
      worksChanged();
      saveNow();
    },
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

  /** The last layer: the buildings by age. */
  const CONDITION_LAYER = CATEGORY_IDS.length + 2;
  /** A building's age as a score for the layer: 1 new, 0 worn out; null if unknown. */
  const ageScore = (index: number): number | null => {
    const age = ageOf(municipality.data, works, index, yearNow());
    return age === null ? null : homeScore(age);
  };

  const applyLayer = (): void => {
    if (layerIndex === 0) {
      chunkManager.setLayer(null);
      legend.hide();
      minimap.setBuildingColors(null);
      return;
    }
    if (layerIndex === CONDITION_LAYER) {
      const { buildings } = municipality.data;
      coverageLayer.drawBuildings(buildings.x, buildings.z, buildings.area, ageScore);
      chunkManager.setLayer(coverageLayer.texture);
      let poor = 0;
      let known = 0;
      for (let i = 0; i < buildings.ids.length; i += 1) {
        const people = municipality.residentsAt(i);
        const age = people > 0 ? ageOf(municipality.data, works, i, yearNow()) : null;
        if (age === null) continue;
        known += people;
        if (conditionOf(age) === 'poor') poor += people;
      }
      legend.showCondition(known > 0 ? poor / known : 0);
      minimap.setBuildingColors((index) => {
        const score = ageScore(index);
        return score === null ? BINARY_COLORS.nobody : rampCss(Math.round(score * 10) / 10);
      });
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
    layerIndex = (layerIndex + 1) % (CATEGORY_IDS.length + 3);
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
  const buildWindow = createBuildWindow({
    funds: fundsNow,
    onChoose: startPlacing,
    improvements: () =>
      works.improvements
        .filter((improvement) => improvement.monthsDone < improvement.months)
        .map((improvement) => ({ id: improvement.id, label: improvement.label, done: improvement.monthsDone, months: improvement.months, cost: improvement.cost })),
    onShowImprovement: (id) => {
      const improvement = works.improvements.find((entry) => entry.id === id);
      if (!improvement) return;
      const spot = improvement.spot ? spots.findIndex((entry) => entry.id === improvement.spot) : -1;
      if (spot >= 0) {
        camera.lookAt(improvement.x, improvement.z);
        selectSpot(spot);
      } else if (improvement.facility !== null) {
        camera.lookAt(improvement.x, improvement.z);
        selectFacility(improvement.facility);
      } else {
        goToBuilding(improvement.buildings[0]);
      }
    },
  });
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
  /** Takes the camera to a census building and opens its record. */
  function goToBuilding(index: number | undefined): void {
    const { buildings } = municipality.data;
    if (index === undefined || buildings.x[index] === undefined) return;
    const x = buildings.x[index];
    const z = buildings.z[index];
    select(null);
    worksCard.hide();
    camera.lookAt(x, z);
    letterHome = { x, z, id: buildings.ids[index], until: clock + 8 };
  }
  const showLetterHome = (letter: Letter): void => goToBuilding(letter.building);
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
    const progress = advanceMonth(works, yearNow());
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
    for (const improvement of progress.finished) {
      if (improvement.kind === 'grant') {
        const count = improvement.buildings.length;
        say(count === 1 ? 'Rehabilitado un edificio con ayudas municipales' : `Rehabilitados ${count} edificios con ayudas municipales`, 'good');
      }
      else say(`Terminan las obras: ${improvement.label}`, 'good');
    }
    municipality.setPopulation(treasury.state().population);
    worksChanged({ coverageToo: progress.opened.length > 0 || progress.finished.length > 0 });
    // The record shows the works' months and what the money allows.
    if (selected) select(selected);
    else if (selectedSpot !== null) hud.showSpot(spotRecord(selectedSpot));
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
    // A year older: buildings age, and run-down facilities reach less.
    worksChanged({ coverageToo: true });
    let html = reportHtml(report);
    html += stockNote();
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
      // Leisure icons stand over everything else.
      const [spotHit] = raycaster.intersectObjects(spotMarkers.pickables(), false);
      const spot = spotHit ? spotMarkers.spotAt(spotHit) : null;
      if (spot !== null) {
        selectSpot(spot);
        return;
      }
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
    } else if (selectedSpot !== null) {
      const spot = spots[selectedSpot];
      const base = chunkManager.heightAt(spot.x, spot.z) ?? focus.y;
      marker.scale.setScalar(markerScale);
      // Over its icon, which stands a meter up and is ICON_PIXELS tall.
      marker.position.set(spot.x, base + 1 + (26 * camera.getViewSize()) / Math.max(1, canvas.clientHeight) + bob, spot.z);
    } else if (selectedFacility !== null) {
      const facility = works.list.find((entry) => entry.id === selectedFacility);
      const top = facilityMeshes.topOf(selectedFacility);
      if (facility && top !== null) {
        marker.scale.setScalar(markerScale);
        marker.position.set(facility.x, top + bob, facility.z);
      }
    }

    spotMarkers.update(camera.getViewSize(), canvas.clientHeight);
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
    debug: { gpu, scene, renderer, camera, chunkManager, calendar, municipality, treasury, works, letters, goToBuilding, selectSpot, coverage: () => coverage, skipMonth, manifest, speeds: TIME.SPEEDS },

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
      spotMarkers.dispose();
      coverageLayer.dispose();
      chunkManager.dispose();
      renderer.dispose();
    },
  };
};
