/**
 * Rapier physics world singleton. Stepped at fixed SIM_DT from the game loop.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { SIM_DT } from './loop';

export class Physics {
  private constructor(public world: RAPIER.World) {}

  static async create(): Promise<Physics> {
    await RAPIER.init();
    const world = new RAPIER.World({ x: 0, y: -19.62, z: 0 }); // 2x g — punchier game feel
    world.timestep = SIM_DT;
    return new Physics(world);
  }

  step(): void {
    this.world.step();
  }
}

export { RAPIER };
