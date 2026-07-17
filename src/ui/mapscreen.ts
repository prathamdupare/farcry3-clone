/**
 * Map screen (M): discovered POIs + fast travel to liberated outposts and
 * activated relays. Plain DOM overlay; pauses input while open.
 */
export interface FastTravelPoint {
  id: string;
  name: string;
  kind: 'tower' | 'outpost' | 'spawn';
  x: number;
  z: number;
  canTravel: boolean;
  discovered: boolean;
}

export class MapScreen {
  private root: HTMLDivElement;
  private listEl: HTMLDivElement;
  isOpen = false;
  onTravel: ((p: FastTravelPoint) => void) | null = null;

  constructor() {
    this.root = document.createElement('div');
    this.root.id = 'map-screen';
    this.root.innerHTML = `
      <style>
        #map-screen { position: fixed; inset: 0; background: rgba(4, 14, 18, 0.92);
          z-index: 60; display: none; color: #d8ecd8;
          font-family: 'Segoe UI', system-ui, sans-serif; }
        #map-screen.open { display: flex; }
        #map-screen .panel { margin: auto; width: 520px; max-height: 70vh; overflow: auto;
          background: #0d2230; border: 1px solid #2a4a55; border-radius: 8px; padding: 24px; }
        #map-screen h2 { margin: 0 0 4px; letter-spacing: 0.3em; font-size: 20px; }
        #map-screen .sub { opacity: 0.6; font-size: 12px; margin-bottom: 16px; }
        #map-screen .poi { display: flex; justify-content: space-between; align-items: center;
          padding: 10px 12px; margin: 6px 0; background: #123243; border-radius: 5px; }
        #map-screen .poi.undiscovered { opacity: 0.35; }
        #map-screen .poi button { background: #2a6e3f; color: #fff; border: 0; padding: 6px 14px;
          border-radius: 4px; cursor: pointer; font-weight: 600; }
        #map-screen .poi button:disabled { background: #334; cursor: default; }
        #map-screen .tag { font-size: 10px; padding: 2px 6px; border-radius: 3px;
          background: #1a4a5a; margin-left: 8px; }
      </style>
      <div class="panel">
        <h2>CHATHAM REACH</h2>
        <div class="sub">M — close · click TRAVEL to fast travel</div>
        <div class="list"></div>
      </div>`;
    document.body.appendChild(this.root);
    this.listEl = this.root.querySelector('.list')!;
  }

  toggle(points: FastTravelPoint[]): void {
    this.isOpen = !this.isOpen;
    this.root.classList.toggle('open', this.isOpen);
    if (this.isOpen) this.render(points);
  }

  close(): void {
    this.isOpen = false;
    this.root.classList.remove('open');
  }

  private render(points: FastTravelPoint[]): void {
    this.listEl.innerHTML = '';
    for (const p of points) {
      const row = document.createElement('div');
      row.className = 'poi' + (p.discovered ? '' : ' undiscovered');
      const label = p.discovered ? p.name : '???';
      row.innerHTML = `<span>${label}<span class="tag">${p.kind.toUpperCase()}</span></span>`;
      const btn = document.createElement('button');
      btn.textContent = 'TRAVEL';
      btn.disabled = !p.canTravel || !p.discovered;
      btn.onclick = () => {
        if (this.onTravel) this.onTravel(p);
        this.close();
      };
      row.appendChild(btn);
      this.listEl.appendChild(row);
    }
  }
}
