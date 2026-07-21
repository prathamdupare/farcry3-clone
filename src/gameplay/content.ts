/**
 * Island content placement (Phase 12): 6 outposts + 4 signal relays placed
 * deterministically on validated land. Original setting: the Chatham Reach
 * archipelago, held by the "Kompass" militia.
 */
import { islandHeight, terrainNormal, mulberry32 } from '../world/heightmap';
import type { OutpostDef } from './outposts';
import type { TowerDef } from './towers';

const OUTPOST_NAMES = [
  'Driftwood Camp',
  'Kestrel Landing',
  'Old Copra Station',
  'Mangrove Post',
  'Ridgeline Depot',
  'Smuggler Cove',
];

const TOWER_NAMES = ['South Shore Relay', 'North Cape Relay', 'East Bluff Relay', 'West Point Relay'];

/** Find a flat-ish land spot near (bx, bz); deterministic via seed.
 *  Widens the search ring if nothing valid nearby. */
function findSpot(bx: number, bz: number, seed: number): { x: number; z: number } {
  const rand = mulberry32(seed);
  const n = { x: 0, y: 1, z: 0 };
  for (const jitter of [120, 260, 420]) {
    for (let tries = 0; tries < 60; tries++) {
      const x = bx + (rand() - 0.5) * jitter;
      const z = bz + (rand() - 0.5) * jitter;
      const h = islandHeight(x, z);
      if (h < 4 || h > 30) continue;
      terrainNormal(x, z, n);
      if (n.y < 0.88) continue; // too steep
      return { x, z };
    }
  }
  return { x: bx, z: bz }; // fallback
}

/** Guard patrol loops around an outpost center (deterministic). */
function patrolLoops(count: number, radius: number, seed: number): { x: number; z: number }[][] {
  const rand = mulberry32(seed);
  const loops: { x: number; z: number }[][] = [];
  for (let i = 0; i < count; i++) {
    const points = 2 + Math.floor(rand() * 2);
    const loop: { x: number; z: number }[] = [];
    const baseAngle = rand() * Math.PI * 2;
    for (let j = 0; j < points; j++) {
      const a = baseAngle + (j / points) * Math.PI * 2 + rand() * 0.6;
      const r = radius * (0.3 + rand() * 0.6);
      loop.push({ x: Math.cos(a) * r, z: Math.sin(a) * r });
    }
    loops.push(loop);
  }
  return loops;
}

export function buildOutpostDefs(): OutpostDef[] {
  // Bearings/distances from island center (hand-tuned spread)
  const placements = [
    { bearing: 0.2, dist: 380 },
    { bearing: 1.2, dist: 520 },
    { bearing: 2.1, dist: 430 },
    { bearing: 3.3, dist: 560 },
    { bearing: 4.4, dist: 400 },
    { bearing: 5.5, dist: 500 },
  ];
  return placements.map((p, i) => {
    const bx = Math.cos(p.bearing) * p.dist;
    const bz = Math.sin(p.bearing) * p.dist;
    const spot = findSpot(bx, bz, 100 + i);
    const radius = 14 + (i % 3) * 2;
    return {
      id: `outpost-${i + 1}`,
      name: OUTPOST_NAMES[i],
      cx: spot.x,
      cz: spot.z,
      radius,
      alarmOffset: { x: 2 - (i % 3), z: -3 + (i % 2) * 2 },
      guards: patrolLoops(4 + (i % 3), radius, 200 + i),
    };
  });
}

export function buildTowerDefs(): TowerDef[] {
  const placements = [
    { bearing: 4.9, dist: 300 },
    { bearing: 1.57, dist: 620 },
    { bearing: 0.0, dist: 640 },
    { bearing: 3.14, dist: 630 },
  ];
  return placements.map((p, i) => {
    const bx = Math.cos(p.bearing) * p.dist;
    const bz = Math.sin(p.bearing) * p.dist;
    const spot = findSpot(bx, bz, 300 + i);
    return {
      id: `relay-${i + 1}`,
      name: TOWER_NAMES[i],
      x: spot.x,
      z: spot.z,
      revealRadius: 420,
    };
  });
}
