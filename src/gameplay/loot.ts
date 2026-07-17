/**
 * Loot bags: dropped by killed wildlife (hides/meat) and placed as scrap
 * crates. Interact (E) to collect into inventory.
 */
import * as THREE from 'three/webgpu';

export interface LootBag {
  pos: THREE.Vector3;
  items: Record<string, number>;
  mesh: THREE.Mesh;
}

export class LootSystem {
  bags: LootBag[] = [];
  private static mat = new THREE.MeshStandardMaterial({ color: 0xb08a4a, roughness: 1 });
  private static scrapMat = new THREE.MeshStandardMaterial({ color: 0x7a8a92, roughness: 0.6, metalness: 0.5 });

  constructor(private scene: THREE.Scene) {}

  spawn(pos: THREE.Vector3, items: Record<string, number>, scrap = false): void {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.32, 6, 5), scrap ? LootSystem.scrapMat : LootSystem.mat);
    mesh.position.copy(pos).add(new THREE.Vector3(0, 0.3, 0));
    this.scene.add(mesh);
    this.bags.push({ pos: mesh.position.clone(), items, mesh });
  }

  /** Nearest collectible bag in range; removes it from world. */
  collect(playerPos: THREE.Vector3, range = 2.2): Record<string, number> | null {
    let best: LootBag | null = null;
    let bestD = range;
    for (const b of this.bags) {
      const d = playerPos.distanceTo(b.pos);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    if (!best) return null;
    this.scene.remove(best.mesh);
    best.mesh.geometry.dispose();
    this.bags.splice(this.bags.indexOf(best), 1);
    return best.items;
  }

  nearestBag(playerPos: THREE.Vector3, range = 2.2): boolean {
    return this.bags.some((b) => playerPos.distanceTo(b.pos) < range);
  }
}
