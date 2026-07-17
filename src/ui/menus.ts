/**
 * Pause menu (ESC) + death screen. Settings: FOV, sensitivity, head-bob,
 * volume, persisted to localStorage (client prefs, not save data).
 */
export interface MenuSettings {
  fov: number;
  sensitivity: number;
  headBob: boolean;
  volume: number;
}

const LS_KEY = 'islandfall-settings';

export function loadSettings(): MenuSettings {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return { fov: 75, sensitivity: 1, headBob: true, volume: 0.7, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return { fov: 75, sensitivity: 1, headBob: true, volume: 0.7 };
}

export function saveSettings(s: MenuSettings): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

export class PauseMenu {
  private root: HTMLDivElement;
  isOpen = false;
  onSave: (() => void) | null = null;
  onSettings: ((s: MenuSettings) => void) | null = null;

  constructor(private settings: MenuSettings) {
    this.root = document.createElement('div');
    this.root.id = 'pause-menu';
    this.root.innerHTML = `
      <style>
        #pause-menu { position: fixed; inset: 0; background: rgba(4, 14, 18, 0.9);
          z-index: 70; display: none; color: #d8ecd8;
          font-family: 'Segoe UI', system-ui, sans-serif; }
        #pause-menu.open { display: flex; }
        #pause-menu .panel { margin: auto; width: 420px; background: #0d2230;
          border: 1px solid #2a4a55; border-radius: 8px; padding: 28px; }
        #pause-menu h2 { margin: 0 0 18px; letter-spacing: 0.3em; }
        #pause-menu button { display: block; width: 100%; margin: 8px 0; padding: 10px;
          background: #123243; color: #d8ecd8; border: 1px solid #2a4a55; border-radius: 5px;
          cursor: pointer; font-size: 14px; text-align: left; }
        #pause-menu button:hover { background: #1a4a5a; }
        #pause-menu label { display: flex; justify-content: space-between; align-items: center;
          margin: 10px 0; font-size: 13px; gap: 10px; }
        #pause-menu input[type=range] { flex: 1; }
      </style>
      <div class="panel">
        <h2>PAUSED</h2>
        <button data-a="resume">RESUME</button>
        <button data-a="save">SAVE GAME</button>
        <label>FOV <input type="range" min="60" max="110" step="1" data-s="fov"> <span data-v="fov"></span></label>
        <label>Sensitivity <input type="range" min="0.2" max="3" step="0.1" data-s="sensitivity"> <span data-v="sensitivity"></span></label>
        <label>Volume <input type="range" min="0" max="1" step="0.05" data-s="volume"> <span data-v="volume"></span></label>
        <label>Head-bob <input type="checkbox" data-s="headBob"></label>
      </div>`;
    document.body.appendChild(this.root);

    this.root.querySelector('[data-a=resume]')!.addEventListener('click', () => this.close());
    this.root.querySelector('[data-a=save]')!.addEventListener('click', () => {
      if (this.onSave) this.onSave();
    });
    for (const input of this.root.querySelectorAll<HTMLInputElement>('[data-s]')) {
      const key = input.dataset.s as keyof MenuSettings;
      if (input.type === 'checkbox') input.checked = this.settings[key] as boolean;
      else input.value = String(this.settings[key]);
      input.addEventListener('input', () => {
        (this.settings as unknown as Record<string, unknown>)[key] =
          input.type === 'checkbox' ? input.checked : Number(input.value);
        this.syncLabels();
        saveSettings(this.settings);
        if (this.onSettings) this.onSettings(this.settings);
      });
    }
    this.syncLabels();
  }

  private syncLabels(): void {
    for (const [k, v] of Object.entries(this.settings)) {
      const el = this.root.querySelector(`[data-v=${k}]`);
      if (el) el.textContent = typeof v === 'number' ? v.toFixed(1).replace(/\.0$/, '') : String(v);
    }
  }

  open(): void {
    this.isOpen = true;
    this.root.classList.add('open');
    document.exitPointerLock();
  }

  close(): void {
    this.isOpen = false;
    this.root.classList.remove('open');
  }
}

export class DeathScreen {
  private root: HTMLDivElement;
  onRespawn: (() => void) | null = null;

  constructor() {
    this.root = document.createElement('div');
    this.root.id = 'death-screen';
    this.root.innerHTML = `
      <style>
        #death-screen { position: fixed; inset: 0; background: rgba(20, 4, 4, 0.85);
          z-index: 70; display: none; color: #ecd8d8;
          font-family: 'Segoe UI', system-ui, sans-serif; }
        #death-screen.open { display: flex; }
        #death-screen .panel { margin: auto; text-align: center; }
        #death-screen h1 { letter-spacing: 0.4em; font-size: 42px; margin-bottom: 8px; }
        #death-screen button { margin-top: 20px; padding: 12px 34px; background: #6e2a2a;
          color: #fff; border: 0; border-radius: 5px; font-size: 16px; cursor: pointer; }
      </style>
      <div class="panel">
        <h1>YOU DIED</h1>
        <div class="cause"></div>
        <button>RESPAWN</button>
      </div>`;
    document.body.appendChild(this.root);
    this.root.querySelector('button')!.addEventListener('click', () => {
      this.hide();
      if (this.onRespawn) this.onRespawn();
    });
  }

  show(cause: string): void {
    (this.root.querySelector('.cause') as HTMLElement).textContent = cause;
    this.root.classList.add('open');
    document.exitPointerLock();
  }

  hide(): void {
    this.root.classList.remove('open');
  }
}
