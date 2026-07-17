/**
 * Per-chunk instanced foliage: grass tufts + palm-ish placeholder trees.
 * Placement is deterministic per chunk (seeded PRNG) so foliage is stable
 * across unload/reload and matches nothing in the save file. Concealment
 * queries (stealth grass) use the same placement function.
 */
import * as THREE from 'three/webgpu';
import { islandHeight, mulberry32 } from './heightmap';
import { CHUNK_SIZE } from './terrain';

const GRASS_PER_CHUNK = 420;
const TREE_TRIES = 26;

export class FoliageChunk {
  private grass: THREE.InstancedMesh | null = null;
  private trunks: THREE.InstancedMesh | null = null;
  private canopies: THREE.InstancedMesh | null = null;
  /** World-space centers of tall-grass patches (stealth concealment). */
  readonly grassPatches: { x: number; z: number; r: number }[] = [];

  // Shared resources (created once)
  private static grassGeo: THREE.BufferGeometry;
  private static grassMat: THREE.Material;
  private static trunkGeo: THREE.BufferGeometry;
  private static trunkMat: THREE.Material;
  private static canopyGeo: THREE.BufferGeometry;
  private static canopyMat: THREE.Material;

  private static initShared(): void {
    if (FoliageChunk.grassGeo) return;
    // Grass tuft: two crossed quads
    const quad = new THREE.PlaneGeometry(0.9, 0.9);
    quad.translate(0, 0.45, 0);
    const quad2 = quad.clone();
    quad2.rotateY(Math.PI / 2);
    FoliageChunk.grassGeo = mergeGeos([quad, quad2]);
    FoliageChunk.grassMat = new THREE.MeshStandardMaterial({
      color: 0x5a9a3e,
      side: THREE.DoubleSide,
      roughness: 1,
    });
    FoliageChunk.trunkGeo = new THREE.CylinderGeometry(0.14, 0.22, 4.4, 5);
    FoliageChunk.trunkGeo.translate(0, 2.2, 0);
    FoliageChunk.trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4f30, roughness: 1 });
    FoliageChunk.canopyGeo = new THREE.IcosahedronGeometry(1.9, 0);
    FoliageChunk.canopyGeo.translate(0, 4.6, 0);
    FoliageChunk.canopyMat = new THREE.MeshStandardMaterial({ color: 0x2e7d32, roughness: 1, flatShading: true });
  }

  constructor(scene: THREE.Scene, cx: number, cz: number) {
    FoliageChunk.initShared();
    const rand = mulberry32(hashChunk(cx, cz));
    const dummy = new THREE.Object3D();

    // --- grass ---
    const grass = new THREE.InstancedMesh(FoliageChunk.grassGeo, FoliageChunk.grassMat, GRASS_PER_CHUNK);
    let gi = 0;
    for (let i = 0; i < GRASS_PER_CHUNK; i++) {
      const wx = cx * CHUNK_SIZE + (rand() - 0.5) * CHUNK_SIZE;
      const wz = cz * CHUNK_SIZE + (rand() - 0.5) * CHUNK_SIZE;
      const h = islandHeight(wx, wz);
      if (h < 2.5 || h > 40) continue; // no grass on beach/rock
      dummy.position.set(wx, h - 0.05, wz);
      dummy.rotation.y = rand() * Math.PI;
      const s = 0.7 + rand() * 0.9;
      dummy.scale.set(s, s * (0.8 + rand() * 0.6), s);
      dummy.updateMatrix();
      grass.setMatrixAt(gi++, dummy.matrix);
      if (i % 40 === 0) this.grassPatches.push({ x: wx, z: wz, r: 6 });
    }
    grass.count = gi;
    grass.instanceMatrix.needsUpdate = true;
    this.grass = grass;
    scene.add(grass);

    // --- trees ---
    const trunks = new THREE.InstancedMesh(FoliageChunk.trunkGeo, FoliageChunk.trunkMat, TREE_TRIES);
    const canopies = new THREE.InstancedMesh(FoliageChunk.canopyGeo, FoliageChunk.canopyMat, TREE_TRIES);
    let ti = 0;
    for (let i = 0; i < TREE_TRIES; i++) {
      const wx = cx * CHUNK_SIZE + (rand() - 0.5) * CHUNK_SIZE;
      const wz = cz * CHUNK_SIZE + (rand() - 0.5) * CHUNK_SIZE;
      const h = islandHeight(wx, wz);
      if (h < 3 || h > 38) continue;
      dummy.position.set(wx, h - 0.1, wz);
      dummy.rotation.set((rand() - 0.5) * 0.15, rand() * Math.PI * 2, (rand() - 0.5) * 0.15);
      const s = 0.8 + rand() * 0.9;
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      trunks.setMatrixAt(ti, dummy.matrix);
      canopies.setMatrixAt(ti, dummy.matrix);
      ti++;
    }
    trunks.count = ti;
    canopies.count = ti;
    trunks.instanceMatrix.needsUpdate = true;
    canopies.instanceMatrix.needsUpdate = true;
    if (ti > 0) {
      this.trunks = trunks;
      this.canopies = canopies;
      scene.add(trunks);
      scene.add(canopies);
    }
  }

  dispose(scene: THREE.Scene): void {
    for (const m of [this.grass, this.trunks, this.canopies]) {
      if (m) {
        scene.remove(m);
        m.dispose();
      }
    }
  }
}

function hashChunk(cx: number, cz: number): number {
  return ((cx * 73856093) ^ (cz * 19349663)) >>> 0;
}

/** Minimal geometry merge (positions/normals/uvs) to avoid three/examples import. */
function mergeGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv'] as const) {
    const arrays = geos.map((g) => g.getAttribute(name));
    const total = arrays.reduce((n, a) => n + a.count, 0);
    const itemSize = arrays[0].itemSize;
    const merged = new Float32Array(total * itemSize);
    let offset = 0;
    for (const a of arrays) {
      merged.set(a.array as Float32Array, offset);
      offset += a.count * itemSize;
    }
    out.setAttribute(name, new THREE.BufferAttribute(merged, itemSize));
  }
  // rebuild index
  const index: number[] = [];
  let base = 0;
  for (const g of geos) {
    const idx = g.getIndex();
    const posCount = g.getAttribute('position').count;
    if (idx) {
      for (let i = 0; i < idx.count; i++) index.push(idx.getX(i) + base);
    } else {
      for (let i = 0; i < posCount; i++) index.push(i + base);
    }
    base += posCount;
  }
  out.setIndex(index);
  return out;
}
