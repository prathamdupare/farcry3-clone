/**
 * Fixed-timestep simulation loop (60Hz) decoupled from variable-rate render.
 * Simulation steps accumulate real time; render interpolation alpha is passed
 * to the render callback so visuals stay smooth at any refresh rate.
 */

export const SIM_DT = 1 / 60;
const MAX_STEPS = 5; // avoid spiral of death after tab-switch

export type SimFn = (dt: number) => void;
export type RenderFn = (alpha: number, frameDt: number) => void;

export class GameLoop {
  private accumulator = 0;
  private lastTime = 0;
  private running = false;
  private rafId = 0;

  constructor(
    private sim: SimFn,
    private render: RenderFn,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    const tick = (now: number) => {
      if (!this.running) return;
      let frameDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      if (frameDt > 0.25) frameDt = 0.25; // clamp huge gaps

      this.accumulator += frameDt;
      let steps = 0;
      while (this.accumulator >= SIM_DT && steps < MAX_STEPS) {
        this.sim(SIM_DT);
        this.accumulator -= SIM_DT;
        steps++;
      }
      if (steps === MAX_STEPS) this.accumulator = 0;

      this.render(this.accumulator / SIM_DT, frameDt);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }
}
