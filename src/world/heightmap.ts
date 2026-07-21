/**
 * Island height function. Single source of truth: used by terrain meshes,
 * physics heightfields, foliage placement, AI spawn queries, and minimap.
 *
 * Shape: fBm simplex base modulated by a radial island mask so land falls
 * below sea level (y=0) at the island rim. A central volcanic ridge adds
 * a landmark. Deterministic from a fixed seed.
 *
 * Phase 13 additions: secondary peak, river valleys, coastal cliffs,
 * road network, and forest density biomes.
 */
import { createNoise2D } from 'simplex-noise';

// Deterministic PRNG so the island is identical across sessions/saves.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const ISLAND_RADIUS = 950; // meters — land ends roughly here
export const SEA_LEVEL = 0;
const MAX_HEIGHT = 95; // raised from 78 for more dramatic peaks

const noise = createNoise2D(mulberry32(1337));
const ridgeNoise = createNoise2D(mulberry32(9001));
const hillNoise = createNoise2D(mulberry32(4242));
const valleyNoise = createNoise2D(mulberry32(7777));
const forestNoiseFn = createNoise2D(mulberry32(5555));
const cliffNoise = createNoise2D(mulberry32(6161));

function fbm(x: number, z: number, octaves: number, lacunarity = 2.0, gain = 0.5): number {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(x * freq, z * freq);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm; // [-1, 1]
}

// --- Road network: winding dirt roads connecting outposts and spawn ---
// Road segments as polylines (intermediate waypoints for winding feel).
// These are approximate outpost positions from content.ts bearings/distances.
// We add midpoints offset from straight lines to create natural curves.
interface RoadPoint { x: number; z: number }
const SPAWN = { x: 0, z: -200 }; // approximate spawn beach

// Pre-compute rough outpost positions (deterministic from content.ts bearings)
const OUTPOST_APPROX: RoadPoint[] = [
  { x: Math.cos(0.2) * 380, z: Math.sin(0.2) * 380 },
  { x: Math.cos(1.2) * 520, z: Math.sin(1.2) * 520 },
  { x: Math.cos(2.1) * 430, z: Math.sin(2.1) * 430 },
  { x: Math.cos(3.3) * 560, z: Math.sin(3.3) * 560 },
  { x: Math.cos(4.4) * 400, z: Math.sin(4.4) * 400 },
  { x: Math.cos(5.5) * 500, z: Math.sin(5.5) * 500 },
];

// Build road segments: spawn → nearest outposts, then ring connecting neighbors
function buildRoadSegments(): RoadPoint[][] {
  const segs: RoadPoint[][] = [];
  const rng = mulberry32(8888);

  // Spawn to two nearest outposts
  const sorted = [...OUTPOST_APPROX].sort(
    (a, b) => Math.hypot(a.x - SPAWN.x, a.z - SPAWN.z) - Math.hypot(b.x - SPAWN.x, b.z - SPAWN.z),
  );
  for (let k = 0; k < 2; k++) {
    const o = sorted[k];
    // Add 1-2 intermediate waypoints offset from the straight line for winding
    const mx = (SPAWN.x + o.x) / 2 + (rng() - 0.5) * 80;
    const mz = (SPAWN.z + o.z) / 2 + (rng() - 0.5) * 80;
    segs.push([SPAWN, { x: mx, z: mz }, o]);
  }

  // Ring road connecting adjacent outposts
  for (let i = 0; i < OUTPOST_APPROX.length; i++) {
    const a = OUTPOST_APPROX[i];
    const b = OUTPOST_APPROX[(i + 1) % OUTPOST_APPROX.length];
    const mx = (a.x + b.x) / 2 + (rng() - 0.5) * 60;
    const mz = (a.z + b.z) / 2 + (rng() - 0.5) * 60;
    segs.push([a, { x: mx, z: mz }, b]);
  }

  return segs;
}

const ROAD_SEGMENTS = buildRoadSegments();
const ROAD_WIDTH = 5.0;
const ROAD_FADE = 3.0; // soft edge fade

/** Distance from point (px,pz) to line segment (ax,az)→(bx,bz). */
function distToSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 0.01) return Math.hypot(px - ax, pz - az);
  let t = ((px - ax) * dx + (pz - az) * dz) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

/**
 * Road influence at (x, z): 0 = off road, 1 = road center.
 * Tests against all road polyline segments.
 */
export function roadFactor(x: number, z: number): number {
  let minDist = 1e9;
  for (const seg of ROAD_SEGMENTS) {
    for (let i = 0; i < seg.length - 1; i++) {
      const d = distToSeg(x, z, seg[i].x, seg[i].z, seg[i + 1].x, seg[i + 1].z);
      if (d < minDist) minDist = d;
    }
  }
  if (minDist > ROAD_WIDTH + ROAD_FADE) return 0;
  if (minDist < ROAD_WIDTH) return 1;
  return 1 - (minDist - ROAD_WIDTH) / ROAD_FADE;
}

// --- River valleys: 3 winding drainage channels ---
interface ValleyDef { cx: number; cz: number; angle: number; width: number; depth: number }
const VALLEYS: ValleyDef[] = [
  { cx: -100, cz: 50, angle: 0.8, width: 25, depth: 8 },
  { cx: 200, cz: -150, angle: 2.4, width: 20, depth: 6 },
  { cx: -250, cz: -100, angle: 4.5, width: 22, depth: 7 },
];

function valleyCarve(x: number, z: number): number {
  let carve = 0;
  for (const v of VALLEYS) {
    // Valley as a winding corridor along a direction
    const along = Math.cos(v.angle) * (x - v.cx) + Math.sin(v.angle) * (z - v.cz);
    const across = -Math.sin(v.angle) * (x - v.cx) + Math.cos(v.angle) * (z - v.cz);
    // Winding: offset across by noise
    const wander = valleyNoise(along * 0.003, v.cx * 0.01) * 40;
    const dist = Math.abs(across - wander);
    if (dist < v.width) {
      const t = 1 - dist / v.width;
      const fade = smoothstep(0, 600, Math.abs(along)); // fade at ends
      carve = Math.max(carve, t * t * v.depth * Math.min(1, fade));
    }
  }
  return carve;
}

/**
 * Forest density at world (x, z): 0 = open meadow, 1 = dense jungle.
 * Used by foliage.ts for biome-aware tree placement.
 */
export function forestDensity(x: number, z: number): number {
  const n1 = forestNoiseFn(x * 0.008, z * 0.008) * 0.6;
  const n2 = forestNoiseFn(x * 0.025, z * 0.025) * 0.25;
  const raw = n1 + n2 + 0.35; // bias toward some coverage
  // Roads suppress forest
  const road = roadFactor(x, z);
  const v = Math.max(0, Math.min(1, raw)) * (1 - road * 0.8);
  return v;
}

/**
 * Height in meters at world (x, z). Sea level = 0; below 0 is underwater.
 */
export function islandHeight(x: number, z: number): number {
  const r = Math.hypot(x, z) / ISLAND_RADIUS; // 0 center → 1 rim
  if (r > 1.2) return -14; // deep ocean

  // Base rolling terrain
  const base = fbm(x * 0.0016, z * 0.0016, 5) * 0.5 + 0.5; // [0,1]

  // Secondary rolling hills for mid-elevation variety
  const hills = hillNoise(x * 0.005, z * 0.005) * 0.3 + hillNoise(x * 0.012, z * 0.012) * 0.12;

  // Central ridge with ridged noise (volcanic spine, offset from center)
  const dx = x - 120;
  const dz = z + 80;
  const ridgeDist = Math.hypot(dx, dz) / 420;
  const ridgeMask = Math.max(0, 1 - ridgeDist);
  const ridge = Math.pow(1 - Math.abs(ridgeNoise(x * 0.004, z * 0.004)), 2) * ridgeMask;

  // Secondary peak (south-west, offset from main ridge)
  const dx2 = x + 280;
  const dz2 = z - 200;
  const peak2Dist = Math.hypot(dx2, dz2) / 300;
  const peak2Mask = Math.max(0, 1 - peak2Dist);
  const peak2 = Math.pow(1 - Math.abs(ridgeNoise(x * 0.006 + 5, z * 0.006 + 5)), 2) * peak2Mask * 0.7;

  // Island mask: smooth falloff to sea — land ends well inside r=1 so the
  // outer ring is beach then ocean (keeps the island feel)
  const mask = smoothstep(1.0, 0.5, r);

  // Coastal cliffs: sharpen falloff on north/east facing edges
  const cliffAngle = Math.atan2(z, x);
  const cliffFactor = Math.max(0, Math.sin(cliffAngle * 1.3 + 0.5) * 0.5 + 0.2)
    * cliffNoise(x * 0.01, z * 0.01) * 0.5;
  const cliffMask = smoothstep(0.8, 0.6, r);
  const cliffBoost = cliffFactor * cliffMask * 8; // modest cliff lift, no rim flooding

  let h = (base * 0.55 + hills * 0.3 + ridge * 0.85 + peak2 * 0.65) * MAX_HEIGHT * mask
    + cliffBoost
    - 16 * (1 - mask);

  // River valley carving
  const carve = valleyCarve(x, z);
  if (carve > 0 && h > 2) {
    h -= carve * mask;
    if (h < 1.5) h = 1.5 - (1.5 - h) * 0.3; // flatten valley floors near water
  }

  // Beach shelf: gently flatten terrain near sea level for walkable shores
  if (h > -3 && h < 4) h = h * 0.6 + 0.4;

  // Road flattening: roads pull height toward a local smooth average
  const road = roadFactor(x, z);
  if (road > 0.3) {
    // Smooth target: average of nearby heights (approximated cheaply)
    const smoothH = h;
    // Flatten toward smoothed height, reduce bumps
    const flatTarget = smoothH * 0.95 + 0.5; // slight upward bias for drainage
    h = h * (1 - road * 0.4) + flatTarget * road * 0.4;
    // Add fine-grain road roughness (dirt track bumps)
    h += (noise(x * 0.3, z * 0.3) * 0.15 + noise(x * 0.8, z * 0.8) * 0.06) * road;
  }

  return h;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Approximate terrain normal via central differences (for slope checks). */
export function terrainNormal(x: number, z: number, out: { x: number; y: number; z: number }): void {
  const e = 1.5;
  const hL = islandHeight(x - e, z);
  const hR = islandHeight(x + e, z);
  const hD = islandHeight(x, z - e);
  const hU = islandHeight(x, z + e);
  out.x = hL - hR;
  out.y = 2 * e;
  out.z = hD - hU;
  const len = Math.hypot(out.x, out.y, out.z);
  out.x /= len;
  out.y /= len;
  out.z /= len;
}

export { mulberry32 };
