/**
 * Throwable rocks (G): ballistic arc, noise event on landing — the classic
 * stealth distraction tool.
 */
import * as THREE from 'three/webgpu';
import { islandHeight } from '../world/heightmap';
import { bus } from '../core/events';

interface Rock {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  landed: number; // timestamp of landing, -1 = flying
}

export class RockSystem {
  private rocks: Rock[] = [];
  private static geo = new THREE.IcosahedronGeometry(0.09, 0);
  private static mat = new THREE.MeshStandardMaterial({ color: 0x8a8578, roughness: 1 });

  constructor(private scene: THREE.Scene) {}

  throw(from: THREE.Vector3, dir: THREE.Vector3): void {
    const mesh = new THREE.Mesh(RockSystem.geo, RockSystem.mat);
    mesh.position.copy(from);
    this.scene.add(mesh);
    this.rocks.push({
      mesh,
      vel: dir.clone().multiplyScalar(16).add(new THREE.Vector3(0, 3.5, 0)),
      landed: -1,
    });
  }

  update(dt: number): void {
    const now = performance.now() / 1000;
    for (let i = this.rocks.length - 1; i >= 0; i--) {
      const r = this.rocks[i];
      if (r.landed < 0) {
        r.vel.y -= 19.62 * dt;
        r.mesh.position.addScaledVector(r.vel, dt);
        const ground = islandHeight(r.mesh.position.x, r.mesh.position.z);
        if (r.mesh.position.y <= ground + 0.05) {
          r.mesh.position.y = ground + 0.05;
          r.landed = now;
          // The point of the rock: guards investigate the landing spot
          bus.emit('NoiseHeard', {
            x: r.mesh.position.x,
            z: r.mesh.position.z,
            radius: 14,
            byPlayer: true,
          });
        }
      } else if (now - r.landed > 6) {
        this.scene.remove(r.mesh);
        this.rocks.splice(i, 1);
      }
    }
  }
}
