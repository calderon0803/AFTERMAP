/**
 * HUD (layer 5).
 *
 * Plain DOM nodes written once per frame. Deliberately not a framework: the UI
 * must never compete with the render loop. The panels that cost something to
 * rebuild (inventory, weapon slots) are only touched when their version changes.
 */

import { NEEDS, SURVIVAL } from '../config/game.config.js';
import { displayNameOf, WEAPONS } from '../game/items.js';
import { formatLatLon } from '../shared/projection.js';

const LOG_LINES = 4;
const LOG_SECONDS = 5;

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
    triangles: byId('stat-triangles'),
    draws: byId('stat-draws'),
    zombies: byId('stat-zombies'),
    kills: byId('stat-kills'),
    looted: byId('stat-looted'),
    world: byId('pos-world'),
    geo: byId('pos-geo'),
    speed: byId('pos-speed'),
    health: byId('vital-health'),
    healthBar: byId('vital-health-bar'),
    hunger: byId('vital-hunger'),
    hungerBar: byId('vital-hunger-bar'),
    thirst: byId('vital-thirst'),
    thirstBar: byId('vital-thirst-bar'),
    shelter: byId('vital-shelter'),
    weaponName: byId('weapon-name'),
    weaponAmmo: byId('weapon-ammo'),
    weaponSlots: byId('weapon-slots'),
    inventory: byId('inventory-list'),
    prompt: byId('prompt'),
    lootPanel: byId('loot-panel'),
    lootLabel: byId('loot-label'),
    lootRemaining: byId('loot-remaining'),
    lootBar: byId('loot-bar'),
    log: byId('event-log'),
    dead: byId('dead-overlay'),
    deadMessage: byId('dead-message'),
    featurePanel: byId('feature-panel'),
    featureTitle: byId('feature-title'),
    featureId: byId('feature-id'),
    featureKind: byId('feature-kind'),
    featureHeight: byId('feature-height'),
    featureLevels: byId('feature-levels'),
    featureArea: byId('feature-area'),
    featureLoot: byId('feature-loot'),
    featureClose: byId('feature-close'),
    boot: byId('boot'),
    bootMessage: byId('boot-message'),
    bootBar: byId('boot-bar'),
  };

  nodes.featureClose.addEventListener('click', () => {
    nodes.featurePanel.hidden = true;
  });

  /** @type {{ text: string, tone: string, until: number }[]} */
  let log = [];
  let logDirty = false;
  let inventoryVersion = -1;

  const renderLog = (now) => {
    const kept = log.filter((entry) => entry.until > now).slice(-LOG_LINES);
    if (kept.length === log.length && !logDirty) return;
    log = kept;
    logDirty = false;
    nodes.log.replaceChildren(
      ...log.map((entry) => {
        const line = document.createElement('div');
        line.className = `log__line log__line--${entry.tone}`;
        line.textContent = entry.text;
        return line;
      }),
    );
  };

  return {
    /**
     * @param {{ name: string, attribution: string, stats: any, chunks: any[] }} manifest
     */
    setWorld: (manifest) => {
      nodes.worldName.textContent = `${manifest.name} · ${manifest.stats.buildings.toLocaleString('es-ES')} edificios · ${manifest.chunks.length} chunks`;
      nodes.attribution.textContent = manifest.attribution ?? '';
    },

    /**
     * @param {string} text
     * @param {'info' | 'good' | 'bad'} [tone]
     * @param {number} [now] seconds
     */
    pushEvent: (text, tone = 'info', now = performance.now() / 1000) => {
      log.push({ text, tone, until: now + LOG_SECONDS });
      if (log.length > LOG_LINES) log = log.slice(-LOG_LINES);
      logDirty = true;
    },

    /**
     * @param {object} data
     */
    update: (data) => {
      nodes.fps.textContent = data.fps.toFixed(0);
      nodes.frame.textContent = `${data.frameMs.toFixed(1)} ms`;
      nodes.chunks.textContent = `${data.chunksReady} (+${data.chunksLoading})`;
      nodes.triangles.textContent = data.triangles.toLocaleString('es-ES');
      nodes.draws.textContent = String(data.drawCalls);
      nodes.zombies.textContent = String(data.zombiesAlive);
      nodes.kills.textContent = String(data.kills);
      nodes.looted.textContent = String(data.looted);
      nodes.world.textContent = `${data.x.toFixed(1)}, ${data.z.toFixed(1)} m`;
      nodes.geo.textContent = formatLatLon(data.lat, data.lon);
      nodes.speed.textContent = `${data.speed.toFixed(1)} m/s${data.grounded ? '' : ' · en el aire'}`;

      const healthRatio = data.health / SURVIVAL.MAX_HEALTH;
      nodes.health.textContent = String(Math.ceil(data.health));
      nodes.healthBar.style.width = `${Math.max(0, healthRatio) * 100}%`;
      nodes.healthBar.style.backgroundColor =
        healthRatio > 0.6
          ? 'var(--ui-good)'
          : healthRatio > 0.3
            ? 'var(--ui-accent)'
            : 'var(--ui-danger)';

      for (const [value, label, bar] of [
        [data.hunger, nodes.hunger, nodes.hungerBar],
        [data.thirst, nodes.thirst, nodes.thirstBar],
      ]) {
        const ratio = value / NEEDS.MAX;
        label.textContent = String(Math.ceil(value));
        bar.style.width = `${Math.max(0, ratio) * 100}%`;
        bar.style.backgroundColor =
          value > NEEDS.WARN_AT ? 'var(--ui-good)' : value > 0 ? 'var(--ui-accent)' : 'var(--ui-danger)';
      }

      nodes.shelter.textContent = data.shelter
        ? // Distance first: a long building name must not push it out of view.
          `${data.shelter.distance < 10 ? 'aquí' : `${Math.round(data.shelter.distance)} m`} · ${data.shelter.label}`
        : 'ninguno';

      const weapon = WEAPONS[data.weaponId];
      nodes.weaponName.textContent = weapon.name;
      nodes.weaponAmmo.textContent = weapon.ammo
        ? `${data.ammo} ${displayNameOf(weapon.ammo).toLowerCase()}`
        : 'cuerpo a cuerpo';

      if (data.inventoryVersion !== inventoryVersion) {
        inventoryVersion = data.inventoryVersion;

        nodes.weaponSlots.replaceChildren(
          ...data.weapons.map((id, index) => {
            const slot = document.createElement('span');
            slot.className = `slot${id === data.weaponId ? ' slot--active' : ''}`;
            slot.textContent = `${index + 1} ${WEAPONS[id].name}`;
            return slot;
          }),
        );

        if (data.items.length === 0) {
          const empty = document.createElement('span');
          empty.className = 'muted';
          empty.textContent = 'Vacía';
          nodes.inventory.replaceChildren(empty);
        } else {
          const children = [];
          for (const entry of data.items) {
            const name = document.createElement('span');
            name.textContent = displayNameOf(entry.id);
            const count = document.createElement('b');
            count.textContent = `×${entry.count}`;
            children.push(name, count);
          }
          nodes.inventory.replaceChildren(...children);
        }
      } else if (data.weaponChanged) {
        for (const [index, slot] of [...nodes.weaponSlots.children].entries()) {
          slot.className = `slot${data.weapons[index] === data.weaponId ? ' slot--active' : ''}`;
        }
      }

      if (data.prompt) {
        nodes.prompt.hidden = false;
        nodes.prompt.textContent = data.prompt.text;
        nodes.prompt.className = `prompt${data.prompt.blocked ? ' prompt--blocked' : ''}`;
      } else {
        nodes.prompt.hidden = true;
      }

      if (data.loot) {
        nodes.lootPanel.hidden = false;
        nodes.lootLabel.textContent = data.loot.label;
        nodes.lootRemaining.textContent = `${data.loot.remaining.toFixed(1)} s`;
        nodes.lootBar.style.width = `${data.loot.progress * 100}%`;
      } else {
        nodes.lootPanel.hidden = true;
      }

      if (data.dead) {
        nodes.dead.hidden = false;
        nodes.deadMessage.textContent = `Reapareces en ${data.respawnIn.toFixed(1)} s`;
      } else {
        nodes.dead.hidden = true;
      }

      renderLog(data.now);
    },

    /**
     * @param {object | null} feature
     * @param {boolean} [emptied]
     */
    showFeature: (feature, emptied = false) => {
      if (!feature) {
        nodes.featurePanel.hidden = true;
        return;
      }
      nodes.featureTitle.textContent = feature.name ?? 'Edificio';
      nodes.featureId.textContent = feature.id;
      nodes.featureKind.textContent = feature.kind;
      nodes.featureHeight.textContent = `${feature.height.toFixed(1)} m`;
      nodes.featureLevels.textContent = feature.levels ? String(feature.levels) : '—';
      nodes.featureArea.textContent = `${Math.round(feature.area ?? 0)} m²`;
      nodes.featureLoot.textContent = emptied ? 'vacío' : 'sin registrar';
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
