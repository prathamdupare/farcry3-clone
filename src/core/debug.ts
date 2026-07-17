/**
 * Toggleable debug overlay (backtick key). Shows frame time, FPS, draw calls,
 * renderer backend, entity counts. Present from Phase 1 onward per spec.
 */

export class DebugOverlay {
  private el: HTMLElement;
  private visible = false;
  private frameTimes: number[] = [];
  private lastUpdate = 0;
  private extra: Record<string, string | number> = {};

  constructor() {
    const el = document.getElementById('debug-overlay');
    if (!el) throw new Error('debug-overlay element missing from index.html');
    this.el = el;
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Backquote') {
        this.visible = !this.visible;
        this.el.style.display = this.visible ? 'block' : 'none';
      }
    });
  }

  set(key: string, value: string | number): void {
    this.extra[key] = value;
  }

  /** Call once per rendered frame. */
  tick(frameDt: number, backend: string, info: { calls: number; triangles: number }): void {
    if (!this.visible) return;
    this.frameTimes.push(frameDt * 1000);
    if (this.frameTimes.length > 60) this.frameTimes.shift();

    const now = performance.now();
    if (now - this.lastUpdate < 250) return;
    this.lastUpdate = now;

    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    const fps = 1000 / avg;
    const lines = [
      `backend   ${backend}`,
      `fps       ${fps.toFixed(0)}`,
      `frame     ${avg.toFixed(2)} ms`,
      `draws     ${info.calls}`,
      `tris      ${info.triangles}`,
    ];
    for (const [k, v] of Object.entries(this.extra)) {
      lines.push(`${k.padEnd(10)}${v}`);
    }
    this.el.textContent = lines.join('\n');
  }
}
