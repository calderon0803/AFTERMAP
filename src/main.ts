/**
 * Entry point. Boots the game and shows a readable error instead of a blank
 * canvas when something is missing (most often: the world has not been built).
 */

import './ui/styles.css';

import { createGame } from './game/game.ts';
import { createHud } from './ui/hud.ts';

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
    const game = await createGame({ canvas, hud });
    game.start();

    // Handy while developing; also the hook a future pause menu would use.
    window.aftermap = game;
  } catch (error) {
    console.error(error);
    hud.setBootError((error as Error).message);
  }
};

boot();
