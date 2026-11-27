/**
 * Input capture.
 *
 * Produces a numbered command per simulation tick instead of letting gameplay
 * read the keyboard directly. That indirection is what makes the same code
 * usable later for client prediction and server reconciliation (see src/net).
 */

const MOVE_KEYS = {
  KeyW: [0, 1],
  ArrowUp: [0, 1],
  KeyS: [0, -1],
  ArrowDown: [0, -1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
};

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{ onRotate: (steps: number) => void, onZoom: (direction: number) => void, onPick: (ndcX: number, ndcY: number) => void, onToggleDebug: () => void }} handlers
 */
export const createInput = (canvas, handlers) => {
  const pressed = new Set();
  let sequence = 0;

  const onKeyDown = (event) => {
    if (event.repeat) return;
    pressed.add(event.code);

    if (event.code === 'KeyQ') handlers.onRotate(-1);
    if (event.code === 'KeyE') handlers.onRotate(1);
    if (event.code === 'Equal' || event.code === 'NumpadAdd') handlers.onZoom(1);
    if (event.code === 'Minus' || event.code === 'NumpadSubtract') handlers.onZoom(-1);
    if (event.code === 'F3') {
      event.preventDefault();
      handlers.onToggleDebug();
    }
    if (MOVE_KEYS[event.code] || event.code === 'Space') event.preventDefault();
  };

  const onKeyUp = (event) => pressed.delete(event.code);
  const onBlur = () => pressed.clear();

  const onWheel = (event) => {
    event.preventDefault();
    handlers.onZoom(event.deltaY < 0 ? 1 : -1);
  };

  const onPointerDown = (event) => {
    if (event.button !== 0) return;
    const rect = canvas.getBoundingClientRect();
    handlers.onPick(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('pointerdown', onPointerDown);

  return {
    /**
     * Snapshot of intent for one simulation tick.
     * @returns {{ seq: number, forward: number, strafe: number, run: boolean, jump: boolean }}
     */
    sampleCommand: () => {
      let forward = 0;
      let strafe = 0;
      for (const code of pressed) {
        const axis = MOVE_KEYS[code];
        if (!axis) continue;
        strafe += axis[0];
        forward += axis[1];
      }
      sequence += 1;

      return {
        seq: sequence,
        forward: Math.max(-1, Math.min(1, forward)),
        strafe: Math.max(-1, Math.min(1, strafe)),
        run: pressed.has('ShiftLeft') || pressed.has('ShiftRight'),
        jump: pressed.has('Space'),
      };
    },

    dispose: () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerdown', onPointerDown);
    },
  };
};
