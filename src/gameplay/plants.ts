/**
 * Gatherable herb plants. Interact (E) to pick; respawns after a cooldown.
 */
import * as THREE from 'three/webgpu';
import { islandHeight, mulberry32 } from '../world/heightmap';

interface Plant {
  pos: THREE.Vector3;
  mesh: THREE.Mesh;
  pickedAt: number; // -1 = available
}

const RESPAWN_S = 120;

export class PlantSystem {
  plants: Plant[] = [];
  private static mat = new THREE.MeshStandardMaterial({ color: 0x3fdc78, roughness: 0.8, emissive: 0x0a3018 });

  constructor(private scene: THREE.Scene) {}

  /** Scatter plants on grassy ground around a center point. */
  scatter(cx: number, cz: number, count: number, radius: number, seed: number): void {
    const rand = mulberry32(seed);
    for (let i = 0; i < count; i++) {
      const a = rand() * Math.PI * 2;
      const r = rand() * radius;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      const h = islandHeight(x, z);
      if (h < 2.5 || h > 38) continue; // grass band only
      const mesh = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.9, 5), PlantSystem.mat);
      mesh.position.set(x, h + 0.45, z);
      this.scene.add(mesh);
      this.plants.push({ pos: mesh.position.clone(), mesh, pickedAt: -1 });
    }
  }

  pickable(playerPos: THREE.Vector3, range = 2.0): Plant | null {
    for (const p of this.plants) {
      if (p.pickedAt >= 0) continue;
      if (playerPos.distanceTo(p.pos) < range) return p;
    }
    return null;
  }

  pick(p: Plant, now: number): void {
    p.pickedAt = now;
    p.mesh.visible = false;
  }

  update(now: number): void {
    for (const p of this.plants) {
      if (p.pickedAt >= 0 && now - p.pickedAt > RESPAWN_S) {
        p.pickedAt = -1;
        p.mesh.visible = true;
      }
    }
  }
}
