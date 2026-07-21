/**
 * Input: Pointer Lock mouse + remappable key bindings.
 * Bindings map action -> default key code; remap layer comes with settings UI,
 * but actions are abstract from frame one per spec.
 */

export type Action =
  | 'forward' | 'back' | 'left' | 'right'
  | 'sprint' | 'crouch' | 'prone' | 'jump'
  | 'fire' | 'aim' | 'reload' | 'melee' | 'interact'
  | 'weapon1' | 'weapon2' | 'weapon3' | 'weaponWheel'
  | 'throwRock' | 'heal' | 'map' | 'craft' | 'skills' | 'inventory';

const DEFAULT_BINDINGS: Record<Action, string> = {
  forward: 'KeyW',
  back: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  sprint: 'ShiftLeft',
  crouch: 'KeyC',
  prone: 'KeyZ',
  jump: 'Space',
  fire: 'Mouse0',
  aim: 'Mouse2',
  reload: 'KeyR',
  melee: 'KeyF',
  interact: 'KeyE',
  weapon1: 'Digit1',
  weapon2: 'Digit2',
  weapon3: 'Digit3',
  weaponWheel: 'KeyQ',
  throwRock: 'KeyG',
  heal: 'KeyH',
  map: 'KeyM',
  craft: 'Tab',
  skills: 'KeyK',
  inventory: 'KeyI',
};

export class Input {
  private down = new Set<string>();
  private pressedThisFrame = new Set<string>();
  private bindings: Record<Action, string> = { ...DEFAULT_BINDINGS };
  mouseDX = 0;
  mouseDY = 0;
  wheelDelta = 0;
  pointerLocked = false;
  sensitivity = 1.0;
  invertY = false;

  constructor(private canvas: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Tab') e.preventDefault();
      if (e.repeat) return;
      this.down.add(e.code);
      this.pressedThisFrame.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());

    canvas.addEventListener('mousedown', (e) => {
      if (!this.pointerLocked) {
        canvas.requestPointerLock();
        return;
      }
      const code = `Mouse${e.button}`;
      this.down.add(code);
      this.pressedThisFrame.add(code);
    });
    window.addEventListener('mouseup', (e) => this.down.delete(`Mouse${e.button}`));
    window.addEventListener('mousemove', (e) => {
      if (!this.pointerLocked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    window.addEventListener('wheel', (e) => {
      this.wheelDelta += Math.sign(e.deltaY);
    });
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  rebind(action: Action, code: string): void {
    this.bindings[action] = code;
  }

  isDown(action: Action): boolean {
    return this.down.has(this.bindings[action]);
  }

  /** True only on the frame the key went down. */
  justPressed(action: Action): boolean {
    return this.pressedThisFrame.has(this.bindings[action]);
  }

  /** Consume accumulated mouse delta (call once per sim step). */
  consumeMouse(): { dx: number; dy: number } {
    const dx = this.mouseDX * 0.0022 * this.sensitivity;
    const dy = this.mouseDY * 0.0022 * this.sensitivity * (this.invertY ? -1 : 1);
    this.mouseDX = 0;
    this.mouseDY = 0;
    return { dx, dy };
  }

  consumeWheel(): number {
    const w = this.wheelDelta;
    this.wheelDelta = 0;
    return w;
  }

  /** Call at end of each sim step to clear edge-triggered state. */
  endStep(): void {
    this.pressedThisFrame.clear();
  }
}
