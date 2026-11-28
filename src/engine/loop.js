/**
 * Fixed-timestep game loop.
 *
 * Simulation runs at a constant rate (SIMULATION.FIXED_STEP) with an
 * accumulator; rendering runs as fast as the display allows and interpolates
 * with the leftover alpha. This is not polish: an authoritative server will run
 * the very same tick rate, and prediction only works if both sides agree on it.
 */

import { SIMULATION } from '../config/game.config.js';

/**
 * @param {{ fixedUpdate: (step: number) => void, render: (alpha: number, dt: number) => void }} callbacks
 */
export const createLoop = ({ fixedUpdate, render }) => {
  let running = false;
  let previous = 0;
  let accumulator = 0;
  let frameHandle = 0;

  const metrics = { fps: 0, frameMs: 0, ticks: 0 };
  let fpsAccumulator = 0;
  let framesInWindow = 0;

  const frame = (now) => {
    if (!running) return;
    frameHandle = requestAnimationFrame(frame);

    const seconds = now / 1000;
    let dt = seconds - previous;
    previous = seconds;

    // A tab that was in the background must not try to catch up for minutes.
    if (dt > SIMULATION.MAX_FRAME_TIME) dt = SIMULATION.MAX_FRAME_TIME;

    const startedAt = performance.now();
    accumulator += dt;
    metrics.ticks = 0;

    while (accumulator >= SIMULATION.FIXED_STEP && metrics.ticks < SIMULATION.MAX_STEPS_PER_FRAME) {
      fixedUpdate(SIMULATION.FIXED_STEP);
      accumulator -= SIMULATION.FIXED_STEP;
      metrics.ticks += 1;
    }
    // Still behind after the step budget: drop the backlog (see MAX_STEPS_PER_FRAME).
    if (accumulator >= SIMULATION.FIXED_STEP) accumulator %= SIMULATION.FIXED_STEP;

    render(accumulator / SIMULATION.FIXED_STEP, dt);
    metrics.frameMs = performance.now() - startedAt;

    fpsAccumulator += dt;
    framesInWindow += 1;
    if (fpsAccumulator >= 0.5) {
      metrics.fps = framesInWindow / fpsAccumulator;
      fpsAccumulator = 0;
      framesInWindow = 0;
    }
  };

  return {
    metrics,
    start: () => {
      if (running) return;
      running = true;
      previous = performance.now() / 1000;
      accumulator = 0;
      frameHandle = requestAnimationFrame(frame);
    },
    stop: () => {
      running = false;
      cancelAnimationFrame(frameHandle);
    },
  };
};
