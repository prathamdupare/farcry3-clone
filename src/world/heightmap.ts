/**
 * Island height function. Single source of truth: used by terrain meshes,
 * physics heightfields, foliage placement, AI spawn queries, and minimap.
 *
 * Shape: fBm simplex base modulated by a radial island mask so land falls
 * below sea level (y=0) at the island rim. A central volcanic ridge adds
 * a landmark. Deterministic from a fixed seed.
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
const MAX_HEIGHT = 78;

const noise = createNoise2D(mulberry32(1337));
const ridgeNoise = createNoise2D(mulberry32(9001));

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

/**
 * Height in meters at world (x, z). Sea level = 0; below 0 is underwater.
 */
export function islandHeight(x: number, z: number): number {
  const r = Math.hypot(x, z) / ISLAND_RADIUS; // 0 center → 1 rim
  if (r > 1.35) return -14; // deep ocean

  // Base rolling terrain
  const base = fbm(x * 0.0016, z * 0.0016, 5) * 0.5 + 0.5; // [0,1]
  // Central ridge with ridged noise (volcanic spine, offset from center)
  const dx = x - 120;
  const dz = z + 80;
  const ridgeDist = Math.hypot(dx, dz) / 420;
  const ridgeMask = Math.max(0, 1 - ridgeDist);
  const ridge = Math.pow(1 - Math.abs(ridgeNoise(x * 0.004, z * 0.004)), 2) * ridgeMask;

  // Island mask: smooth falloff to sea
  const mask = smoothstep(1.15, 0.55, r);

  let h = (base * 0.75 + ridge * 0.9) * MAX_HEIGHT * mask - 10 * (1 - mask);
  // Beach shelf: gently flatten terrain near sea level for walkable shores
  if (h > -3 && h < 4) h = h * 0.6 + 0.4;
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
