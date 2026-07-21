/**
 * Chunked terrain streaming. Island divided into CHUNK_SIZE meter tiles.
 * Visual meshes stream in within VIEW_RADIUS chunks of the player; physics
 * heightfield colliders only within PHYS_RADIUS (saves memory, bullets/AI
 * far away don't need colliders). Load budget per frame avoids hitches.
 * Hysteresis band (+1 chunk) prevents thrash at boundaries.
 */
import * as THREE from 'three/webgpu';
import { RAPIER, type Physics } from '../core/physics';
import { islandHeight, terrainNormal, roadFactor, forestDensity } from './heightmap';
import { FoliageChunk } from './foliage';

export const CHUNK_SIZE = 64;
const CHUNK_RES = 32; // quads per side near player → 33x33 verts, 2m spacing
const CHUNK_RES_LOD = 8; // far chunks: 8x8 quads (LOD ring; small T-junction cracks accepted, hidden by fog)
const LOD_DIST = 2.5; // chunks beyond this (euclidean) use low res
const VIEW_RADIUS = 5; // chunks
const PHYS_RADIUS = 3;
const LOAD_BUDGET = 2; // chunks generated per frame

const SAND = new THREE.Color(0xd9c27a);
const GRASS = new THREE.Color(0x4e8a3c);
const JUNGLE = new THREE.Color(0x2f6b2e);
const DARK_JUNGLE = new THREE.Color(0x1f4f1e); // dense forest floor
const ROCK = new THREE.Color(0x77706a);
const SNOW = new THREE.Color(0xd8d8d0);
const DIRT_ROAD = new THREE.Color(0x9a8660);
const MUD = new THREE.Color(0x6b5a3a);
const LATERITE = new THREE.Color(0x8b5e3c); // red laterite patches

interface Chunk {
  cx: number;
  cz: number;
  mesh: THREE.Mesh;
  collider: RAPIER.Collider | null;
  foliage: FoliageChunk | null;
}

function buildChunkGeometry(cx: number, cz: number, res: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, res, res);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const ox = cx * CHUNK_SIZE;
  const oz = cz * CHUNK_SIZE;
  const n = { x: 0, y: 1, z: 0 };
  const c = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const wx = pos.getX(i) + ox;
    const wz = pos.getZ(i) + oz;
    const h = islandHeight(wx, wz);
    pos.setXYZ(i, wx, h, wz);

    // Splat by height + slope + biome
    terrainNormal(wx, wz, n);
    const slope = 1 - n.y; // 0 flat → 1 vertical
    const road = roadFactor(wx, wz);
    const forest = forestDensity(wx, wz);

    if (h < 2.2) {
      c.copy(SAND);
    } else if (h < 34) {
      // Blend grass→jungle, darken in dense forest
      c.lerpColors(GRASS, JUNGLE, Math.min(1, (h - 2) / 30));
      if (forest > 0.6) c.lerp(DARK_JUNGLE, (forest - 0.6) * 2.5);
      // Laterite patches at mid-elevation
      if (h > 12 && h < 25) {
        const lat = ((Math.sin(wx * 0.03 + 1.7) * Math.sin(wz * 0.04 + 3.1) + 1) * 0.5);
        if (lat > 0.7) c.lerp(LATERITE, (lat - 0.7) * 1.5);
      }
    } else {
      c.copy(ROCK);
    }

    // Steep slopes → rock
    if (slope > 0.35) c.lerp(ROCK, Math.min(1, (slope - 0.35) * 2.5));
    // Snowcaps
    if (h > 65 && slope < 0.4) c.lerp(SNOW, 0.6);

    // Valley floors → mud
    if (h > 1 && h < 5 && slope < 0.15) c.lerp(MUD, 0.4);

    // Road overlay
    if (road > 0.3) {
      c.lerp(DIRT_ROAD, road * 0.7);
    }

    // subtle variation
    const v = ((Math.sin(wx * 12.9898 + wz * 78.233) * 43758.5453) % 1) * 0.06;
    c.offsetHSL(0, 0, v);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function buildChunkCollider(physics: Physics, cx: number, cz: number): RAPIER.Collider {
  const verts = CHUNK_RES + 1;
  const heights = new Float32Array(verts * verts);
  const ox = cx * CHUNK_SIZE;
  const oz = cz * CHUNK_SIZE;
  const step = CHUNK_SIZE / CHUNK_RES;
  // Rapier heightfield heights are COLUMN-major: element (row j, col i) at
  // index j + i*(nrows+1). Col i maps to local x, row j to local z.
  for (let j = 0; j < verts; j++) {
    for (let i = 0; i < verts; i++) {
      const wx = ox - CHUNK_SIZE / 2 + i * step;
      const wz = oz - CHUNK_SIZE / 2 + j * step;
      heights[i * verts + j] = islandHeight(wx, wz);
    }
  }
  return physics.world.createCollider(
    RAPIER.ColliderDesc.heightfield(CHUNK_RES, CHUNK_RES, heights, {
      x: CHUNK_SIZE,
      y: 1,
      z: CHUNK_SIZE,
    }).setTranslation(ox, 0, oz),
  );
}

export class TerrainStreamer {
  private chunks = new Map<string, Chunk>();
  private material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  private pending: { cx: number; cz: number; d: number }[] = [];
  private lastCX = Number.NaN;
  private lastCZ = Number.NaN;
  loadedCount = 0;

  constructor(
    private physics: Physics,
    private scene: THREE.Scene,
  ) {}

  private key(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  /** Call every render frame with player position. */
  update(playerPos: THREE.Vector3): void {
    const pcx = Math.round(playerPos.x / CHUNK_SIZE);
    const pcz = Math.round(playerPos.z / CHUNK_SIZE);
    if (pcx === this.lastCX && pcz === this.lastCZ && this.pending.length === 0) return;
    this.lastCX = pcx;
    this.lastCZ = pcz;

    // Queue missing chunks in view radius
    if (this.pending.length === 0) {
      for (let dz = -VIEW_RADIUS; dz <= VIEW_RADIUS; dz++) {
        for (let dx = -VIEW_RADIUS; dx <= VIEW_RADIUS; dx++) {
          const dist = Math.hypot(dx, dz);
          if (dist > VIEW_RADIUS) continue;
          const cx = pcx + dx;
          const cz = pcz + dz;
          if (!this.chunks.has(this.key(cx, cz))) {
            this.pending.push({ cx, cz, d: dist });
          }
        }
      }
      this.pending.sort((a, b) => a.d - b.d);
    }

    // Load budget per frame
    let budget = LOAD_BUDGET;
    while (budget > 0 && this.pending.length > 0) {
      const { cx, cz } = this.pending.shift()!;
      if (this.chunks.has(this.key(cx, cz))) continue;
      this.loadChunk(cx, cz);
      budget--;
    }

    // Dynamic physics collider streaming for loaded chunks
    for (const chunk of this.chunks.values()) {
      const dist = Math.hypot(chunk.cx - pcx, chunk.cz - pcz);
      if (dist <= PHYS_RADIUS && !chunk.collider) {
        chunk.collider = buildChunkCollider(this.physics, chunk.cx, chunk.cz);
      } else if (dist > PHYS_RADIUS + 1 && chunk.collider) {
        this.physics.world.removeCollider(chunk.collider, true);
        chunk.collider = null;
      }
    }

    // Unload outside hysteresis band
    const unload: string[] = [];
    for (const [key, chunk] of this.chunks) {
      const dist = Math.hypot(chunk.cx - pcx, chunk.cz - pcz);
      if (dist > VIEW_RADIUS + 1) unload.push(key);
    }
    for (const key of unload) this.unloadChunk(key);
  }

  /** 0..1 grass concealment at world pos (stealth). 1 = inside a dense patch. */
  concealmentAt(x: number, z: number): number {
    let best = 0;
    for (const chunk of this.chunks.values()) {
      if (!chunk.foliage) continue;
      for (const p of chunk.foliage.grassPatches) {
        const d = Math.hypot(x - p.x, z - p.z);
        if (d < p.r) best = Math.max(best, 1 - d / p.r);
      }
    }
    return best;
  }

  private loadChunk(cx: number, cz: number): void {
    const distNow = Math.hypot(cx - this.lastCX, cz - this.lastCZ);
    const res = distNow > LOD_DIST ? CHUNK_RES_LOD : CHUNK_RES;
    const geo = buildChunkGeometry(cx, cz, res);
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    const dist = Math.hypot(cx - this.lastCX, cz - this.lastCZ);
    const collider = dist <= PHYS_RADIUS ? buildChunkCollider(this.physics, cx, cz) : null;
    const foliage = new FoliageChunk(this.scene, cx, cz);

    this.chunks.set(this.key(cx, cz), { cx, cz, mesh, collider, foliage });
    this.loadedCount = this.chunks.size;
  }

  private unloadChunk(key: string): void {
    const chunk = this.chunks.get(key);
    if (!chunk) return;
    this.scene.remove(chunk.mesh);
    chunk.mesh.geometry.dispose();
    if (chunk.collider) this.physics.world.removeCollider(chunk.collider, true);
    chunk.foliage?.dispose(this.scene);
    this.chunks.delete(key);
    this.loadedCount = this.chunks.size;
  }
}
