/**
 * HUD: DOM overlay — crosshair, hitmarker, ammo, health, interact prompt.
 * Plain HTML/CSS per spec; Zustand store added when menus arrive (Phase 7+).
 */
export class HUD {
  private root: HTMLDivElement;
  private crosshair: HTMLDivElement;
  private hitmarker: HTMLDivElement;
  private ammoEl: HTMLDivElement;
  private healthEl: HTMLDivElement;
  private promptEl: HTMLDivElement;
  private compassStrip: HTMLDivElement;
  private compassMarkers: HTMLDivElement;
  private objectiveEl: HTMLDivElement;
  private hitTtl = 0;

  constructor() {
    this.root = document.createElement('div');
    this.root.id = 'hud';
    this.root.innerHTML = `
      <style>
        #hud { position: fixed; inset: 0; pointer-events: none; z-index: 40;
               font-family: 'Segoe UI', system-ui, sans-serif; }
        #hud .crosshair { position: absolute; left: 50%; top: 50%; width: 4px; height: 4px;
          margin: -2px; background: rgba(255,255,255,0.9); border-radius: 50%;
          box-shadow: 0 0 4px rgba(0,0,0,0.8); transition: transform 0.1s; }
        #hud .hitmarker { position: absolute; left: 50%; top: 50%; width: 18px; height: 18px;
          margin: -9px; opacity: 0; }
        #hud .hitmarker::before, #hud .hitmarker::after { content: ''; position: absolute;
          inset: 0; border: 2px solid #ff5c4a; border-radius: 2px;
          transform: rotate(45deg); border-bottom: none; border-left: none; }
        #hud .hitmarker::after { transform: rotate(225deg); }
        #hud .ammo { position: absolute; right: 28px; bottom: 24px; color: #fff;
          font-size: 26px; font-weight: 600; text-shadow: 0 1px 3px #000; letter-spacing: 1px; }
        #hud .ammo .wname { font-size: 13px; opacity: 0.75; display: block; text-align: right; }
        #hud .health { position: absolute; left: 28px; bottom: 24px; width: 220px; height: 10px;
          background: rgba(0,0,0,0.5); border-radius: 5px; overflow: hidden; }
        #hud .health .bar { height: 100%; background: linear-gradient(90deg,#3ddc78,#a8e05f);
          width: 100%; transition: width 0.2s; }
        #hud .prompt { position: absolute; left: 50%; top: 58%; transform: translateX(-50%);
          color: #fff; background: rgba(0,0,0,0.55); padding: 6px 14px; border-radius: 4px;
          font-size: 14px; display: none; }
        #hud .compass { position: absolute; left: 50%; top: 14px; width: 420px; height: 26px;
          transform: translateX(-50%); overflow: hidden; border-radius: 4px;
          background: rgba(0,0,0,0.35); }
        #hud .compass .strip { position: absolute; top: 0; height: 100%; white-space: nowrap;
          color: #cfe8d8; font-size: 13px; font-weight: 600; line-height: 26px;
          letter-spacing: 0; will-change: transform; }
        #hud .compass .strip span { display: inline-block; width: 105px; text-align: center; }
        #hud .compass .markers { position: absolute; top: 0; width: 100%; height: 100%; }
        #hud .compass .markers i { position: absolute; top: 3px; width: 8px; height: 8px;
          border-radius: 50%; margin-left: -4px; display: block; }
        #hud .compass::after { content: ''; position: absolute; left: 50%; top: 0; width: 2px;
          height: 100%; background: #ffd94a; margin-left: -1px; }
        #hud .objective { position: absolute; right: 28px; top: 60px; max-width: 260px;
          color: #ffe9a8; text-align: right; text-shadow: 0 1px 3px #000; }
        #hud .objective b { display: block; font-size: 14px; letter-spacing: 0.08em; }
        #hud .objective small { font-size: 11px; opacity: 0.75; }
        #hud .xp { position: absolute; right: 28px; top: 26px; color: #ffd94a; font-size: 13px;
          font-weight: 700; text-shadow: 0 1px 3px #000; }
      </style>
      <div class="crosshair"></div>
      <div class="hitmarker"></div>
      <div class="ammo"><span class="wname"></span><span class="count"></span></div>
      <div class="health"><div class="bar"></div></div>
      <div class="prompt"></div>
      <div class="compass"><div class="strip"></div><div class="markers"></div></div>
      <div class="xp"></div>
      <div class="objective"></div>`;
    document.body.appendChild(this.root);
    this.crosshair = this.root.querySelector('.crosshair')!;
    this.hitmarker = this.root.querySelector('.hitmarker')!;
    this.ammoEl = this.root.querySelector('.ammo .count')!;
    this.healthEl = this.root.querySelector('.health .bar')!;
    this.promptEl = this.root.querySelector('.prompt')!;
    this.objectiveEl = this.root.querySelector('.objective')!;
    this.compassStrip = this.root.querySelector('.compass .strip')!;
    this.compassMarkers = this.root.querySelector('.compass .markers')!;
    // Cardinal strip: 8 repetitions for wraparound (each 105px = 45°)
    const cardinals = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    this.compassStrip.innerHTML = Array(6)
      .fill(cardinals)
      .flat()
      .map((c: string) => `<span>${c}</span>`)
      .join('');
  }

  /** yaw: player yaw. markers: [{bearing (rad, world), color}] */
  private compassLastKey = '';
  private compassLastTime = 0;

  setCompass(yaw: number, markers: { bearing: number; color: string }[]): void {
    const pxPerRad = (105 * 8) / (Math.PI * 2); // 840px per 360°
    const stripOffset = -(((yaw % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) * pxPerRad;
    // Throttle DOM churn: rebuild only when something visibly changed
    const key = `${Math.round(stripOffset)}|${markers.map((m) => Math.round(m.bearing * 50) + m.color).join(',')}`;
    const now = performance.now();
    if (key === this.compassLastKey && now - this.compassLastTime < 120) return;
    this.compassLastKey = key;
    this.compassLastTime = now;
    this.compassStrip.style.transform = `translateX(${stripOffset - 840 * 2 + 210}px)`;
    this.compassMarkers.innerHTML = '';
    for (const m of markers) {
      let rel = m.bearing - yaw;
      while (rel > Math.PI) rel -= 2 * Math.PI;
      while (rel < -Math.PI) rel += 2 * Math.PI;
      if (Math.abs(rel) > Math.PI / 3) continue; // outside visible strip
      const x = 210 + rel * pxPerRad;
      const el = document.createElement('i');
      el.style.left = `${x}px`;
      el.style.background = m.color;
      this.compassMarkers.appendChild(el);
    }
  }

  setAmmo(label: string, weaponName: string, reloading: boolean): void {
    this.ammoEl.textContent = reloading ? 'RELOADING' : label;
    (this.root.querySelector('.ammo .wname') as HTMLElement).textContent = weaponName;
  }

  setHealth(frac: number): void {
    this.healthEl.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
  }

  setSpread(px: number): void {
    this.crosshair.style.transform = `scale(${1 + px * 0.15})`;
  }

  setPrompt(text: string | null): void {
    this.promptEl.style.display = text ? 'block' : 'none';
    if (text) this.promptEl.textContent = text;
  }

  hitmark(): void {
    this.hitTtl = 0.25;
  }

  setObjective(title: string | null, hint?: string): void {
    this.objectiveEl.innerHTML = title ? `<b>◈ ${title}</b><small>${hint ?? ''}</small>` : '';
  }

  setXP(xp: number): void {
    (this.root.querySelector('.xp') as HTMLElement).textContent = xp > 0 ? `${xp} XP` : '';
  }

  tick(dt: number): void {
    if (this.hitTtl > 0) {
      this.hitTtl -= dt;
      this.hitmarker.style.opacity = String(Math.max(0, this.hitTtl / 0.25));
    }
  }
}
