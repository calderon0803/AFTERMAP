/**
 * Entry point. Boots the game and shows a readable error instead of a blank
 * canvas when something is missing (most often: the world has not been built).
 */

import './ui/styles.css';

import { createGame } from './game/game.js';
import { createHud } from './ui/hud.js';

const hud = createHud();

const boot = async () => {
  const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('viewport'));

  try {
    const game = await createGame({ canvas, hud });
    game.start();

    // Handy while developing; also the hook a future pause menu would use.
    window.aftermap = game;
  } catch (error) {
    console.error(error);
    hud.setBootError(error.message);
  }
};

boot();
