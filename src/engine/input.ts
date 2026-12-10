/**
 * Input capture.
 *
 * Held keys (panning) are read once per frame through panAxes(). Everything
 * else is a one-shot callback: camera rotation and zoom, game speed, windows.
 *
 * The mouse: a left click picks what is under the pointer (or places the
 * works being placed), a right click cancels; dragging with any button pans
 * the map instead. A press only becomes a drag once the pointer has moved a
 * few pixels, so a slightly shaky click still picks. Where the pointer is,
 * pressed or not, is reported too: the ghost of a works follows it.
 */

const PAN_KEYS: Record<string, [number, number]> = {
  KeyW: [0, 1],
  ArrowUp: [0, 1],
  KeyS: [0, -1],
  ArrowDown: [0, -1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
};

/** CSS pixels a press may wander before it counts as a drag rather than a click. */
const DRAG_THRESHOLD = 5;

/**
 * Typing in a text field, or moving a slider with the arrows, must not pan
 * the map or change the speed. Esc still closes the window around it.
 */
const isTyping = (event: KeyboardEvent): boolean => {
  if (event.code === 'Escape') return false;
  const target = event.target as HTMLElement | null;
  return Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable));
};

/** Keys that open the town hall's windows. */
const WINDOW_KEYS: Record<string, 'summary' | 'taxes' | 'services' | 'debt'> = {
  KeyP: 'summary',
  KeyI: 'taxes',
  KeyO: 'services',
  KeyU: 'debt',
};

export const createInput = (canvas: HTMLCanvasElement, handlers: {
  onRotate: (steps: number) => void,
  onZoom: (direction: number) => void,
  /** A click on the map, in normalised device coordinates. */
  onPick: (ndcX: number, ndcY: number) => void,
  /** The map dragged by this many CSS pixels. */
  onDrag: (dx: number, dy: number) => void,
  onTogglePause: () => void,
  /** @param index 0-based, into TIME.SPEEDS */
  onSpeed: (index: number) => void,
  onToggleDebug: () => void,
  onToggleShadows: () => void,
  /** @param open forces a state; undefined toggles */
  onToggleHelp: (open?: boolean) => void,
  /** Esc: closes whatever is open. */
  onEscape: () => void,
  /** P, I, O, U: the finances window on one of its tabs. */
  onWindow: (tab: 'summary' | 'taxes' | 'services' | 'debt') => void,
  /** B: the Build window. */
  onBuild: () => void,
  /** L: the next map layer. */
  onLayer: () => void,
  /** K: the residents' complaints. */
  onLetters: () => void,
  /** R (Shift+R backwards): turns the works being placed. */
  onTurn: (direction: number) => void,
  /** The pointer over the map, in normalised device coordinates; null when it leaves. */
  onHover: (ndcX: number, ndcY: number) => void,
  onLeave: () => void,
  /** A right click that did not drag. */
  onSecondaryClick: () => void,
}) => {
  const pressed = new Set<string>();
  let press: { id: number; x: number; y: number; dragging: boolean; button: number } | null = null;

  const onKeyDown = (event: KeyboardEvent): void => {
    if (isTyping(event)) return;
    if (PAN_KEYS[event.code] || event.code === 'Space') event.preventDefault();
    pressed.add(event.code);
    if (event.repeat) return;

    if (event.code === 'KeyQ') handlers.onRotate(-1);
    if (event.code === 'KeyE') handlers.onRotate(1);
    if (event.code === 'Equal' || event.code === 'NumpadAdd') handlers.onZoom(1);
    if (event.code === 'Minus' || event.code === 'NumpadSubtract') handlers.onZoom(-1);
    if (event.code === 'Space') handlers.onTogglePause();
    if (event.code.startsWith('Digit')) {
      const digit = Number(event.code.slice(5));
      if (digit >= 1 && digit <= 3) handlers.onSpeed(digit - 1);
    }
    if (event.code === 'F3') {
      event.preventDefault();
      handlers.onToggleDebug();
    }
    if (event.code === 'F4') {
      event.preventDefault();
      handlers.onToggleShadows();
    }
    if (event.code === 'F1') {
      // F1 is the browser's help otherwise.
      event.preventDefault();
      handlers.onToggleHelp();
    }
    if (event.code === 'Escape') handlers.onEscape();
    const tab = WINDOW_KEYS[event.code];
    if (tab) handlers.onWindow(tab);
    if (event.code === 'KeyB') handlers.onBuild();
    if (event.code === 'KeyL') handlers.onLayer();
    if (event.code === 'KeyK') handlers.onLetters();
    if (event.code === 'KeyR') handlers.onTurn(event.shiftKey ? -1 : 1);
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    pressed.delete(event.code);
  };

  const onBlur = () => {
    pressed.clear();
    press = null;
  };

  const onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    handlers.onZoom(event.deltaY < 0 ? 1 : -1);
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (press) return;
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false, button: event.button };
    canvas.setPointerCapture(event.pointerId);
  };

  const toNdc = (event: PointerEvent): [number, number] => {
    const rect = canvas.getBoundingClientRect();
    return [((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1];
  };

  const onPointerMove = (event: PointerEvent): void => {
    handlers.onHover(...toNdc(event));
    if (!press || event.pointerId !== press.id) return;
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    if (!press.dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (!press.dragging) canvas.classList.add('is-dragging');
    press.dragging = true;
    press.x = event.clientX;
    press.y = event.clientY;
    handlers.onDrag(dx, dy);
  };

  const onPointerUp = (event: PointerEvent): void => {
    if (!press || event.pointerId !== press.id) return;
    const { dragging, button } = press;
    press = null;
    canvas.classList.remove('is-dragging');
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (dragging) return;
    if (button === 2) handlers.onSecondaryClick();
    if (button !== 0) return;
    handlers.onPick(...toNdc(event));
  };

  const onPointerLeave = (): void => {
    if (!press) handlers.onLeave();
  };

  const onContextMenu = (event: Event): void => event.preventDefault();

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('contextmenu', onContextMenu);
  canvas.addEventListener('pointerleave', onPointerLeave);

  return {
    /** Panning held this frame: strafe and forward in -1..1, and whether Shift speeds it up. */
    panAxes: (): { strafe: number; forward: number; fast: boolean } => {
      let strafe = 0;
      let forward = 0;
      for (const code in PAN_KEYS) {
        if (!pressed.has(code)) continue;
        strafe += PAN_KEYS[code][0];
        forward += PAN_KEYS[code][1];
      }
      return {
        strafe: Math.max(-1, Math.min(1, strafe)),
        forward: Math.max(-1, Math.min(1, forward)),
        fast: pressed.has('ShiftLeft') || pressed.has('ShiftRight'),
      };
    },

    dispose: () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('pointerleave', onPointerLeave);
    },
  };
};
