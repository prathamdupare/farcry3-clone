/**
 * Static decorative world props (Kenney Pirate Kit assets):
 * barrels, crates, chests near outposts + shipwrecks beached on coastline.
 * Placed once at boot — not streamed (few instances total).
 */
import * as THREE from 'three/webgpu';
import type { ModelRegistry, ModelId } from '../assets/models';
import { islandHeight, mulberry32 } from '../world/heightmap';

/** Simple static instanced-mesh prop batch. */
interface PropBatch {
  mesh: THREE.InstancedMesh;
}

export class WorldProps {
  private batches: PropBatch[] = [];

  constructor(
    private scene: THREE.Scene,
    private registry: ModelRegistry,
  ) {}

  /**
   * Place props around the outpost centers and along the coast.
   * @param outposts  Array of {cx, cz} centres for outpost clusters
   * @param spawnPos  Player spawn position — extra dressing near the landing
   */
  placeAll(
    outposts: { cx: number; cz: number }[],
    spawnPos: { x: number; z: number },
  ): void {
    const rand = mulberry32(55555);

    // --- Barrels + crates around outposts ---
    const barrelPositions: THREE.Matrix4[] = [];
    const cratePositions: THREE.Matrix4[] = [];
    const chestPositions: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    for (const op of outposts) {
      // 3–5 barrels in a loose cluster near each outpost
      const count = 3 + Math.floor(rand() * 3);
      for (let i = 0; i < count; i++) {
        const a = rand() * Math.PI * 2;
        const r = 5 + rand() * 10;
        const x = op.cx + Math.cos(a) * r;
        const z = op.cz + Math.sin(a) * r;
        const h = islandHeight(x, z);
        if (h < 1 || h > 35) continue;
        dummy.position.set(x, h, z);
        dummy.rotation.set(
          (rand() - 0.5) * 0.15,
          rand() * Math.PI * 2,
          (rand() - 0.5) * 0.15,
        );
        const s = 0.8 + rand() * 0.5;
        dummy.scale.setScalar(s);
        dummy.updateMatrix();
        barrelPositions.push(dummy.matrix.clone());
      }

      // 2–4 crates stacked/scattered
      const cc = 2 + Math.floor(rand() * 3);
      for (let i = 0; i < cc; i++) {
        const a = rand() * Math.PI * 2;
        const r = 4 + rand() * 12;
        const x = op.cx + Math.cos(a) * r;
        const z = op.cz + Math.sin(a) * r;
        const h = islandHeight(x, z);
        if (h < 1 || h > 35) continue;
        dummy.position.set(x, h, z);
        dummy.rotation.set(0, rand() * Math.PI * 2, 0);
        const s = 0.7 + rand() * 0.6;
        dummy.scale.setScalar(s);
        dummy.updateMatrix();
        cratePositions.push(dummy.matrix.clone());
      }

      // 1 chest per outpost
      {
        const a = rand() * Math.PI * 2;
        const r = 3 + rand() * 7;
        const x = op.cx + Math.cos(a) * r;
        const z = op.cz + Math.sin(a) * r;
        const h = islandHeight(x, z);
        if (h > 1 && h < 35) {
          dummy.position.set(x, h, z);
          dummy.rotation.set(0, rand() * Math.PI * 2, 0);
          dummy.scale.setScalar(0.9 + rand() * 0.3);
          dummy.updateMatrix();
          chestPositions.push(dummy.matrix.clone());
        }
      }
    }

    // Extra barrels + crates near the spawn beach
    for (let i = 0; i < 4; i++) {
      const x = spawnPos.x + (rand() - 0.5) * 30;
      const z = spawnPos.z + (rand() - 0.5) * 20;
      const h = islandHeight(x, z);
      if (h < 0.5 || h > 5) continue;
      dummy.position.set(x, h, z);
      dummy.rotation.set((rand() - 0.5) * 0.3, rand() * Math.PI * 2, (rand() - 0.5) * 0.2);
      dummy.scale.setScalar(0.7 + rand() * 0.5);
      dummy.updateMatrix();
      if (i % 2 === 0) barrelPositions.push(dummy.matrix.clone());
      else cratePositions.push(dummy.matrix.clone());
    }

    this.emitBatch('barrel', barrelPositions);
    this.emitBatch('crate', cratePositions);
    this.emitBatch('chest', chestPositions);

    // --- Shipwrecks beached along the coast ---
    this.placeShipwrecks(rand);

    // --- Fences: small clusters near some outposts ---
    this.placeFences(outposts, rand);
  }

  /** Place 2–3 shipwrecks at the coastline (height near 0). */
  private placeShipwrecks(rand: () => number): void {
    const entry = this.registry.get('ship_wreck');
    if (!entry?.geometry || !entry.material) return;

    const positions: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();
    const wreckAngles = [0.6, 2.4, 4.1]; // spread around the island

    for (const angle of wreckAngles) {
      // Walk outward from center until we hit the surf zone
      for (let r = 600; r < 950; r += 8) {
        const x = Math.cos(angle) * r;
        const z = Math.sin(angle) * r;
        const h = islandHeight(x, z);
        if (h > -0.8 && h < 2.0) {
          dummy.position.set(x, h - 0.3, z);
          // Tilt the wreck slightly and face outward
          dummy.rotation.set(
            (rand() - 0.5) * 0.2,
            angle + Math.PI + (rand() - 0.5) * 0.5,
            0.08 + rand() * 0.15,
          );
          const s = 0.8 + rand() * 0.5;
          dummy.scale.setScalar(s);
          dummy.updateMatrix();
          positions.push(dummy.matrix.clone());
          break;
        }
      }
    }
    this.emitBatch('ship_wreck', positions);
  }

  /** Place fence segments near a few outposts for fortification flavor. */
  private placeFences(
    outposts: { cx: number; cz: number }[],
    rand: () => number,
  ): void {
    const positions: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    // Only place fences at ~half the outposts
    for (let oi = 0; oi < outposts.length; oi += 2) {
      const op = outposts[oi];
      const segments = 2 + Math.floor(rand() * 3);
      for (let i = 0; i < segments; i++) {
        const a = (i / segments) * Math.PI * 2 + rand() * 0.5;
        const r = 10 + rand() * 6;
        const x = op.cx + Math.cos(a) * r;
        const z = op.cz + Math.sin(a) * r;
        const h = islandHeight(x, z);
        if (h < 1 || h > 35) continue;
        dummy.position.set(x, h, z);
        dummy.rotation.set(0, a + Math.PI / 2, 0); // face tangentially
        dummy.scale.setScalar(0.9 + rand() * 0.3);
        dummy.updateMatrix();
        positions.push(dummy.matrix.clone());
      }
    }
    this.emitBatch('fence', positions);
  }

  /** Create an InstancedMesh batch for a model ID and add to scene. */
  private emitBatch(id: ModelId, matrices: THREE.Matrix4[]): void {
    if (matrices.length === 0) return;
    const entry = this.registry.get(id);
    if (!entry?.geometry || !entry.material) return;

    const mesh = new THREE.InstancedMesh(entry.geometry, entry.material, matrices.length);
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.batches.push({ mesh });
  }

  dispose(): void {
    for (const b of this.batches) {
      this.scene.remove(b.mesh);
      b.mesh.dispose();
    }
    this.batches.length = 0;
  }
}
