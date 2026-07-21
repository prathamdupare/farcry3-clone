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
        
        #pause-menu .tabs { display: flex; gap: 8px; margin-bottom: 16px; }
        #pause-menu .tabs button { margin: 0; text-align: center; background: #0b1c28; }
        #pause-menu .tabs button.active { background: #123243; border-color: #4a7a85; }
        #pause-menu .tab-content { display: none; }
        #pause-menu .tab-content.active { display: block; }
        #pause-menu .control-row { display: flex; justify-content: space-between; padding: 4px 0; border-bottom: 1px solid #1a3a45; font-size: 13px; }
        #pause-menu .control-row:last-child { border-bottom: none; }
      </style>
      <div class="panel">
        <h2>PAUSED</h2>
        <div class="tabs">
          <button class="tab-btn active" data-tab="settings">SETTINGS</button>
          <button class="tab-btn" data-tab="controls">CONTROLS</button>
        </div>
        
        <div class="tab-content active" id="tab-settings">
          <button data-a="resume">RESUME</button>
          <button data-a="save">SAVE GAME</button>
          <label>FOV <input type="range" min="60" max="110" step="1" data-s="fov"> <span data-v="fov"></span></label>
          <label>Sensitivity <input type="range" min="0.2" max="3" step="0.1" data-s="sensitivity"> <span data-v="sensitivity"></span></label>
          <label>Volume <input type="range" min="0" max="1" step="0.05" data-s="volume"> <span data-v="volume"></span></label>
          <label>Head-bob <input type="checkbox" data-s="headBob"></label>
        </div>
        
        <div class="tab-content" id="tab-controls">
          <div class="control-row"><span>Move</span><span>W A S D</span></div>
          <div class="control-row"><span>Jump</span><span>Space</span></div>
          <div class="control-row"><span>Sprint</span><span>Shift</span></div>
          <div class="control-row"><span>Crouch / Prone</span><span>C / Z</span></div>
          <div class="control-row"><span>Fire / Aim</span><span>LClick / RClick</span></div>
          <div class="control-row"><span>Reload</span><span>R</span></div>
          <div class="control-row"><span>Melee / Takedown</span><span>F</span></div>
          <div class="control-row"><span>Interact / Loot</span><span>E</span></div>
          <div class="control-row"><span>Weapons</span><span>1, 2, 3</span></div>
          <div class="control-row"><span>Throw Rock</span><span>G</span></div>
          <div class="control-row"><span>Heal (Syringe)</span><span>H</span></div>
          <div class="control-row"><span>Map</span><span>M</span></div>
          <div class="control-row"><span>Crafting</span><span>Tab</span></div>
          <div class="control-row"><span>Inventory</span><span>I</span></div>
          <div class="control-row"><span>Skills</span><span>K</span></div>
        </div>
      </div>`;
    document.body.appendChild(this.root);

    const tabs = this.root.querySelectorAll('.tab-btn');
    const contents = this.root.querySelectorAll('.tab-content');
    tabs.forEach(t => t.addEventListener('click', (e) => {
      tabs.forEach(btn => btn.classList.remove('active'));
      contents.forEach(c => c.classList.remove('active'));
      const target = (e.target as HTMLElement);
      target.classList.add('active');
      this.root.querySelector(`#tab-${target.dataset.tab}`)!.classList.add('active');
    }));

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
