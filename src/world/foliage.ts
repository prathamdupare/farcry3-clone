/**
 * Per-chunk instanced vegetation with REAL VARIETY:
 * - Grass: small 3-blade tufts, per-instance hue/height/rotation jitter,
 *   clumped by a low-frequency density noise so meadows feel organic.
 * - Trees: 3 archetypes (palm, broadleaf, kapok) + shrubs, each with vertex-
 *   colored baked geometry, per-instance scale/lean/color jitter.
 * Placement deterministic per chunk (seeded PRNG) — stable across streaming.
 */
import * as THREE from 'three/webgpu';
import { islandHeight, mulberry32, forestDensity, roadFactor } from './heightmap';
import { CHUNK_SIZE } from './terrain';
import type { ModelRegistry, ModelId } from '../assets/models';

const GRASS_PER_CHUNK = 700;
const TREES_PER_CHUNK_BASE = 14;
const TREES_PER_CHUNK_MAX = 35; // dense jungle zones
const SHRUBS_PER_CHUNK_BASE = 10;
const SHRUBS_PER_CHUNK_MAX = 22;
const ROCKS_PER_CHUNK = 6;

/** Optional drop-in registry for real glTF models (set from main after boot). */
let REG: ModelRegistry | null = null;
export function setFoliageModels(r: ModelRegistry | null): void {
  REG = r;
}

/** Pick the geometry+material for an archetype: real model if loaded, else procedural. */
function archetypeAssets(id: ModelId, procedural: { geo: THREE.BufferGeometry; mat: THREE.Material }): {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
} {
  if (REG && REG.has(id)) {
    const e = REG.get(id)!;
    if (e.geometry && e.material) return { geo: e.geometry, mat: e.material };
  }
  return procedural;
}

/** True when a real (textured) external model is used — skip per-instance color tint. */
function usingExternal(id: ModelId): boolean {
  return !!(REG && REG.has(id));
}

export class FoliageChunk {
  private meshes: THREE.InstancedMesh[] = [];
  /** World-space centers of tall-grass patches (stealth concealment). */
  readonly grassPatches: { x: number; z: number; r: number }[] = [];

  private static shared: {
    grassGeo: THREE.BufferGeometry;
    palmGeo: THREE.BufferGeometry;
    broadGeo: THREE.BufferGeometry;
    kapokGeo: THREE.BufferGeometry;
    shrubGeo: THREE.BufferGeometry;
    rockGeo: THREE.BufferGeometry;
    mat: THREE.Material; // vertexColors + instanceColor
  };

  // ---------- geometry builders (vertex-colored, merged) ----------
  private static initShared(): void {
    if (FoliageChunk.shared) return;
    const white = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide });

    // Grass tuft: 3 quads at 60° offsets, tapered tops, height ~0.5
    const blades: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 3; i++) {
      const b = new THREE.PlaneGeometry(0.28, 0.55, 1, 2);
      // taper: pull top verts inward
      const pos = b.attributes.position as THREE.BufferAttribute;
      for (let v = 0; v < pos.count; v++) {
        const y = pos.getY(v);
        if (y > 0) pos.setX(v, pos.getX(v) * 0.25);
      }
      b.translate(0, 0.27, 0);
      b.rotateY((i * Math.PI) / 3);
      paintVertexColor(b, new THREE.Color(0x5da13f));
      blades.push(b);
    }
    const grassGeo = mergeGeos(blades);

    // Palm: 3-segment leaning trunk + 7 fronds (flattened, drooping)
    const palmParts: THREE.BufferGeometry[] = [];
    const trunkCol = new THREE.Color(0x8a6b42);
    let tx = 0;
    let ty = 0;
    for (let i = 0; i < 3; i++) {
      const seg = new THREE.CylinderGeometry(0.09 - i * 0.015, 0.11 - i * 0.015, 1.5, 5);
      seg.translate(0, 0.75, 0);
      seg.rotateZ(0.12 * (i + 1));
      seg.translate(tx, ty, 0);
      tx += Math.sin(0.12 * (i + 1)) * 1.4;
      ty += Math.cos(0.12 * (i + 1)) * 1.45;
      paintVertexColor(seg, trunkCol);
      palmParts.push(seg);
    }
    const frondCol = new THREE.Color(0x3e9e46);
    for (let i = 0; i < 7; i++) {
      const f = new THREE.ConeGeometry(0.16, 1.9, 3);
      f.scale(1, 1, 0.18); // flatten
      f.translate(0, 0.95, 0);
      f.rotateX(2.15 + (i % 3) * 0.22); // droop outward/down
      f.rotateY((i / 7) * Math.PI * 2);
      f.translate(tx, ty, 0);
      paintVertexColor(f, frondCol);
      palmParts.push(f);
    }
    const palmGeo = mergeGeos(palmParts);

    // Broadleaf: short trunk + 3 offset canopy blobs
    const broadParts: THREE.BufferGeometry[] = [];
    const bTrunk = new THREE.CylinderGeometry(0.13, 0.2, 2.2, 5);
    bTrunk.translate(0, 1.1, 0);
    paintVertexColor(bTrunk, new THREE.Color(0x6b4f30));
    broadParts.push(bTrunk);
    const canopyCols = [0x2e8b3a, 0x3a9e42, 0x27793a];
    const blobs = [
      { x: 0, y: 2.7, z: 0, r: 1.35 },
      { x: 0.8, y: 2.2, z: 0.3, r: 0.9 },
      { x: -0.7, y: 2.3, z: -0.4, r: 0.85 },
    ];
    blobs.forEach((b, i) => {
      const g = new THREE.IcosahedronGeometry(b.r, 1);
      g.scale(1, 0.75, 1);
      g.translate(b.x, b.y, b.z);
      paintVertexColor(g, new THREE.Color(canopyCols[i % 3]));
      broadParts.push(g);
    });
    const broadGeo = mergeGeos(broadParts);

    // Kapok (tall emergent): long trunk + flat top canopy disc
    const kapokParts: THREE.BufferGeometry[] = [];
    const kTrunk = new THREE.CylinderGeometry(0.16, 0.3, 6.5, 6);
    kTrunk.translate(0, 3.25, 0);
    paintVertexColor(kTrunk, new THREE.Color(0x7d6448));
    kapokParts.push(kTrunk);
    const kTop = new THREE.IcosahedronGeometry(2.3, 1);
    kTop.scale(1, 0.42, 1);
    kTop.translate(0, 6.8, 0);
    paintVertexColor(kTop, new THREE.Color(0x2a7d33));
    kapokParts.push(kTop);
    const kTop2 = new THREE.IcosahedronGeometry(1.4, 1);
    kTop2.scale(1, 0.5, 1);
    kTop2.translate(0.9, 6.2, 0.5);
    paintVertexColor(kTop2, new THREE.Color(0x359e3c));
    kapokParts.push(kTop2);
    const kapokGeo = mergeGeos(kapokParts);

    // Shrub: 2 small blobs
    const s1 = new THREE.IcosahedronGeometry(0.55, 1);
    s1.scale(1, 0.7, 1);
    s1.translate(0, 0.35, 0);
    paintVertexColor(s1, new THREE.Color(0x3c8b3e));
    const s2 = new THREE.IcosahedronGeometry(0.4, 1);
    s2.scale(1, 0.65, 1);
    s2.translate(0.4, 0.25, 0.2);
    paintVertexColor(s2, new THREE.Color(0x4a9e46));
    const shrubGeo = mergeGeos([s1, s2]);

    // Rock: low-poly boulder (icosahedron, flattened, vertex-color gray)
    const rockGeo = new THREE.IcosahedronGeometry(0.9, 0);
    rockGeo.scale(1.2, 0.7, 1.0);
    paintVertexColor(rockGeo, new THREE.Color(0x6a6660));

    FoliageChunk.shared = { grassGeo, palmGeo, broadGeo, kapokGeo, shrubGeo, rockGeo, mat: white };
  }

  constructor(scene: THREE.Scene, cx: number, cz: number) {
    FoliageChunk.initShared();
    const S = FoliageChunk.shared;
    const rand = mulberry32(hashChunk(cx, cz));
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    // --- grass: clumped by low-freq trig "noise", hue jitter ---
    const grassAsset = archetypeAssets('grass', { geo: S.grassGeo, mat: S.mat });
    const grass = new THREE.InstancedMesh(grassAsset.geo, grassAsset.mat, GRASS_PER_CHUNK);
    let gi = 0;
    for (let i = 0; i < GRASS_PER_CHUNK * 2 && gi < GRASS_PER_CHUNK; i++) {
      const wx = cx * CHUNK_SIZE + (rand() - 0.5) * CHUNK_SIZE;
      const wz = cz * CHUNK_SIZE + (rand() - 0.5) * CHUNK_SIZE;
      const h = islandHeight(wx, wz);
      if (h < 2.5 || h > 45) continue;
      // Roads suppress grass
      if (roadFactor(wx, wz) > 0.5) continue;
      // clumping: skip candidates in sparse zones, boosted in forests
      const fd = forestDensity(wx, wz);
      const density = 0.5 + 0.5 * Math.sin(wx * 0.045 + 7.3) * Math.sin(wz * 0.05 + 2.1);
      const threshold = fd > 0.5 ? density * 1.4 : density * 1.15;
      if (rand() > threshold) continue;
      dummy.position.set(wx, h - 0.03, wz);
      dummy.rotation.set((rand() - 0.5) * 0.25, rand() * Math.PI, (rand() - 0.5) * 0.25);
      const s = 0.55 + rand() * 0.75;
      dummy.scale.set(s * (0.8 + rand() * 0.5), s * (0.6 + rand() * 0.9), s * (0.8 + rand() * 0.5));
      dummy.updateMatrix();
      grass.setMatrixAt(gi, dummy.matrix);
      if (!usingExternal('grass')) {
        // Darker grass in dense forest
        const lBase = fd > 0.6 ? 0.22 : 0.32;
        col.setHSL(0.26 + rand() * 0.06, 0.5 + rand() * 0.25, lBase + rand() * 0.18);
        grass.setColorAt(gi, col);
      }
      gi++;
      if (gi % 55 === 0) this.grassPatches.push({ x: wx, z: wz, r: 6 });
    }
    grass.count = gi;
    grass.instanceMatrix.needsUpdate = true;
    if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
    grass.castShadow = true;
    this.meshes.push(grass);
    scene.add(grass);

    // --- trees: archetype chosen per position (stable hash), jittered ---
    const buckets: {
      id: ModelId;
      procedural: THREE.BufferGeometry;
      list: THREE.Matrix4[];
      cols: THREE.Color[];
    }[] = [
      { id: 'tree_palm', procedural: S.palmGeo, list: [], cols: [] },
      { id: 'tree_broadleaf', procedural: S.broadGeo, list: [], cols: [] },
      { id: 'tree_kapok', procedural: S.kapokGeo, list: [], cols: [] },
    ];
    // Sample chunk center forest density to determine tree budget
    const chunkForest = forestDensity(cx * CHUNK_SIZE, cz * CHUNK_SIZE);
    const treeBudget = Math.round(TREES_PER_CHUNK_BASE + (TREES_PER_CHUNK_MAX - TREES_PER_CHUNK_BASE) * Math.min(1, chunkForest * 1.3));
    for (let i = 0; i < treeBudget * 3; i++) {
      const wx = cx * CHUNK_SIZE + (rand() - 0.5) * CHUNK_SIZE;
      const wz = cz * CHUNK_SIZE + (rand() - 0.5) * CHUNK_SIZE;
      const h = islandHeight(wx, wz);
      if (h < 2.5 || h > 45) continue;
      // Roads suppress trees
      if (roadFactor(wx, wz) > 0.4) continue;
      // forest clumping: use biome density
      const fd = forestDensity(wx, wz);
      const forest = fd * 0.7 + 0.3 * (0.5 + 0.5 * Math.sin(wx * 0.02 + 3.7) * Math.sin(wz * 0.024 + 9.2));
      if (rand() > forest * 1.3) continue;
      // archetype by stable spatial hash → groves of same type
      const grove = Math.abs(Math.sin(Math.floor(wx / 55) * 12.9 + Math.floor(wz / 55) * 78.2) * 43758.5) % 1;
      const arche = h < 6 ? 0 : grove < 0.5 ? 1 : grove < 0.8 ? 0 : 2; // palms near beach, broadleaf groves, kapok rare
      dummy.position.set(wx, h - 0.08, wz);
      dummy.rotation.set((rand() - 0.5) * 0.12, rand() * Math.PI * 2, (rand() - 0.5) * 0.12);
      const s = 0.75 + rand() * 0.85;
      dummy.scale.set(s * (0.9 + rand() * 0.2), s, s * (0.9 + rand() * 0.2));
      dummy.updateMatrix();
      buckets[arche].list.push(dummy.matrix.clone());
      if (usingExternal(buckets[arche].id)) {
        buckets[arche].cols.push(new THREE.Color(0xffffff));
      } else {
        col.setHSL(0.28 + rand() * 0.05, 0.45 + rand() * 0.2, 0.4 + rand() * 0.15);
        buckets[arche].cols.push(col.clone());
      }
      if (buckets[0].list.length + buckets[1].list.length + buckets[2].list.length >= treeBudget) break;
    }
    for (const b of buckets) {
      if (b.list.length === 0) continue;
      const asset = archetypeAssets(b.id, { geo: b.procedural, mat: S.mat });
      const im = new THREE.InstancedMesh(asset.geo, asset.mat, b.list.length);
      b.list.forEach((m, i) => {
        im.setMatrixAt(i, m);
        im.setColorAt(i, b.cols[i]);
      });
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      this.meshes.push(im);
      scene.add(im);
    }

    // --- shrubs ---
    const shrubMats: THREE.Matrix4[] = [];
    const shrubCols: THREE.Color[] = [];
    const shrubBudget = Math.round(SHRUBS_PER_CHUNK_BASE + (SHRUBS_PER_CHUNK_MAX - SHRUBS_PER_CHUNK_BASE) * Math.min(1, chunkForest * 1.5));
    for (let i = 0; i < shrubBudget * 2; i++) {
      const wx = cx * CHUNK_SIZE + (rand() - 0.5) * CHUNK_SIZE;
      const wz = cz * CHUNK_SIZE + (rand() - 0.5) * CHUNK_SIZE;
      const h = islandHeight(wx, wz);
      if (h < 2 || h > 42) continue;
      if (roadFactor(wx, wz) > 0.5) continue;
      dummy.position.set(wx, h - 0.04, wz);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      const s = 0.7 + rand() * 1.1;
      dummy.scale.set(s, s * (0.7 + rand() * 0.5), s);
      dummy.updateMatrix();
      shrubMats.push(dummy.matrix.clone());
      if (usingExternal('shrub')) {
        shrubCols.push(new THREE.Color(0xffffff));
      } else {
        col.setHSL(0.25 + rand() * 0.09, 0.4 + rand() * 0.25, 0.3 + rand() * 0.15);
        shrubCols.push(col.clone());
      }
      if (shrubMats.length >= shrubBudget) break;
    }
    if (shrubMats.length > 0) {
      const asset = archetypeAssets('shrub', { geo: S.shrubGeo, mat: S.mat });
      const im = new THREE.InstancedMesh(asset.geo, asset.mat, shrubMats.length);
      shrubMats.forEach((m, i) => {
        im.setMatrixAt(i, m);
        im.setColorAt(i, shrubCols[i]);
      });
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      this.meshes.push(im);
      scene.add(im);
    }

    // --- rocks: scattered boulders (procedural low-poly or external) ---
    const rockMats: THREE.Matrix4[] = [];
    const rockCols: THREE.Color[] = [];
    for (let i = 0; i < ROCKS_PER_CHUNK * 2; i++) {
      const wx = cx * CHUNK_SIZE + (rand() - 0.5) * CHUNK_SIZE;
      const wz = cz * CHUNK_SIZE + (rand() - 0.5) * CHUNK_SIZE;
      const h = islandHeight(wx, wz);
      if (h < 1 || h > 44) continue;
      dummy.position.set(wx, h - 0.1, wz);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      const s = 0.6 + rand() * 1.8;
      dummy.scale.set(s * (0.8 + rand() * 0.5), s * (0.5 + rand() * 0.5), s * (0.8 + rand() * 0.5));
      dummy.updateMatrix();
      rockMats.push(dummy.matrix.clone());
      if (usingExternal('rock')) {
        rockCols.push(new THREE.Color(0xffffff));
      } else {
        col.setHSL(0.08 + rand() * 0.04, 0.05 + rand() * 0.1, 0.3 + rand() * 0.18);
        rockCols.push(col.clone());
      }
      if (rockMats.length >= ROCKS_PER_CHUNK) break;
    }
    if (rockMats.length > 0) {
      const asset = archetypeAssets('rock', { geo: S.rockGeo, mat: S.mat });
      const im = new THREE.InstancedMesh(asset.geo, asset.mat, rockMats.length);
      rockMats.forEach((m, i) => {
        im.setMatrixAt(i, m);
        im.setColorAt(i, rockCols[i]);
      });
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      this.meshes.push(im);
      scene.add(im);
    }
  }

  dispose(scene: THREE.Scene): void {
    for (const m of this.meshes) {
      scene.remove(m);
      m.dispose();
    }
    this.meshes.length = 0;
  }
}

function hashChunk(cx: number, cz: number): number {
  return ((cx * 73856093) ^ (cz * 19349663)) >>> 0;
}

/** Bake a flat color into a geometry's vertex colors. */
function paintVertexColor(geo: THREE.BufferGeometry, c: THREE.Color): void {
  const count = geo.attributes.position.count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
}

/** Merge geometries (positions/normals/uvs/colors + rebuilt index). */
function mergeGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv', 'color'] as const) {
    const arrays = geos.map((g) => g.getAttribute(name)).filter((a) => a !== undefined);
    if (arrays.length !== geos.length) continue; // skip attr if any geo lacks it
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
