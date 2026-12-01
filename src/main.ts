/**
 * Entry point. Loads the world's manifest, lets the player pick where to
 * begin on the start map, then boots the game there. Shows a readable error
 * instead of a blank canvas when something is missing (most often: the world
 * has not been built).
 */

import './ui/styles.css';

import { createGame, loadManifest } from './game/game.ts';
import { createHud } from './ui/hud.ts';
import { chooseStart } from './ui/start-map.ts';

declare global {
  interface Window {
    /** The running game: debug hooks (window.aftermap.debug), save and reset. */
    aftermap?: Awaited<ReturnType<typeof createGame>>;
  }
}

const hud = createHud();

const boot = async () => {
  const canvas = document.getElementById('viewport') as HTMLCanvasElement;

  try {
    hud.setBoot('Cargando el mapa…', 0.05);
    const manifest = await loadManifest();
    // Worlds without municipalities (the synthetic test city) skip the map.
    const choice = manifest.municipalities?.length ? await chooseStart(manifest) : { start: null, name: null };
    hud.setBoot('Preparando la partida…', 0.1);
    const game = await createGame({ canvas, hud, manifest, newGame: choice.start, startName: choice.name });
    game.start();

    // Handy while developing; also the hook a future pause menu would use.
    window.aftermap = game;
  } catch (error) {
    console.error(error);
    hud.setBootError((error as Error).message);
  }
};

boot();
