/**
 * Input capture.
 *
 * Produces a numbered command per simulation tick instead of letting gameplay
 * read the keyboard directly. That indirection is what makes the same code
 * usable later for client prediction and server reconciliation (see src/net).
 *
 * Held actions (move, run, jump, attack, search) travel inside the command.
 * One-shot actions (camera, weapon selection) are plain callbacks: they are not
 * part of the simulation and never need replaying.
 *
 * Held actions are latched: a key that went down counts as held for at least
 * the next sampled tick, even if it was released before that tick ran. At a low
 * frame rate a short tap can fit entirely between two frames; without the latch
 * the simulation would never see it.
 */

const MOVE_KEYS: Record<string, [number, number]> = {
  KeyW: [0, 1],
  ArrowUp: [0, 1],
  KeyS: [0, -1],
  ArrowDown: [0, -1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
};

export const createInput = (canvas: HTMLCanvasElement, handlers: {
  onRotate: (steps: number) => void,
  onZoom: (direction: number) => void,
  onPick: (ndcX: number, ndcY: number) => void,
  onToggleDebug: () => void,
  onToggleShadows: () => void,
  /** @param open forces a state; undefined toggles */
  onToggleHelp: (open?: boolean) => void,
  onToggleBackpack: () => void,
  /** Esc: closes whatever window is open. */
  onEscape: () => void,
  onSelectWeapon: (slot: number) => void,
  onCycleWeapon: (step: number) => void,
  onUseBandage: () => void,
  onEat: () => void,
  onDrink: () => void,
  onClaimShelter: () => void,
}) => {
  const pressed = new Set<string>();
  /** Keys that went down since the last sampled tick; cleared on sampling. */
  const latched = new Set<string>();
  let pointerAttack = false;
  let pointerAttackLatched = false;
  let sequence = 0;

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat) return;
    pressed.add(event.code);
    latched.add(event.code);

    if (event.code === 'KeyQ') handlers.onRotate(-1);
    if (event.code === 'KeyE') handlers.onRotate(1);
    if (event.code === 'KeyR') handlers.onCycleWeapon(1);
    if (event.code === 'KeyH') handlers.onUseBandage();
    if (event.code === 'KeyC') handlers.onEat();
    if (event.code === 'KeyB') handlers.onDrink();
    if (event.code === 'KeyG') handlers.onClaimShelter();
    if (event.code === 'Equal' || event.code === 'NumpadAdd') handlers.onZoom(1);
    if (event.code === 'Minus' || event.code === 'NumpadSubtract') handlers.onZoom(-1);
    if (event.code.startsWith('Digit')) {
      const slot = Number(event.code.slice(5));
      if (slot >= 1 && slot <= 4) handlers.onSelectWeapon(slot);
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
    if (event.code === 'KeyI' || event.code === 'Tab') {
      // Tab would otherwise move the focus around the page.
      event.preventDefault();
      handlers.onToggleBackpack();
    }
    if (event.code === 'Escape') handlers.onEscape();
    if (MOVE_KEYS[event.code] || event.code === 'Space') event.preventDefault();
  };

  const onKeyUp = (event: KeyboardEvent): boolean => pressed.delete(event.code);
  const onBlur = () => {
    pressed.clear();
    latched.clear();
    pointerAttack = false;
    pointerAttackLatched = false;
  };

  const onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    handlers.onZoom(event.deltaY < 0 ? 1 : -1);
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button === 0) {
      pointerAttack = true;
      pointerAttackLatched = true;
      return;
    }
    if (event.button === 2) {
      // Right click inspects the cartography behind a wall; left click fights.
      const rect = canvas.getBoundingClientRect();
      handlers.onPick(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      );
    }
  };

  const onPointerUp = (event: PointerEvent): void => {
    if (event.button === 0) pointerAttack = false;
  };

  const onContextMenu = (event: Event): void => event.preventDefault();

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('contextmenu', onContextMenu);

  return {
    /**
     * Snapshot of intent for one simulation tick.
     */
    sampleCommand: (): { seq: number, forward: number, strafe: number, run: boolean, jump: boolean, attack: boolean, search: boolean } => {
      const held = (code: string): boolean => pressed.has(code) || latched.has(code);

      let forward = 0;
      let strafe = 0;
      for (const code in MOVE_KEYS) {
        if (!held(code)) continue;
        const axis = MOVE_KEYS[code];
        strafe += axis[0];
        forward += axis[1];
      }
      sequence += 1;

      const command = {
        seq: sequence,
        forward: Math.max(-1, Math.min(1, forward)),
        strafe: Math.max(-1, Math.min(1, strafe)),
        run: held('ShiftLeft') || held('ShiftRight'),
        jump: held('Space'),
        attack: pointerAttack || pointerAttackLatched || held('KeyV'),
        search: held('KeyF'),
      };

      // Each tap is guaranteed one tick; after that only physically held keys count.
      latched.clear();
      pointerAttackLatched = false;
      return command;
    },

    dispose: () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('contextmenu', onContextMenu);
    },
  };
};
