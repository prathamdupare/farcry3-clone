/**
 * Headless AI/stealth acceptance tests — pure Node, no browser.
 * Phase 4 criteria:
 *  1. stealth-kill one guard without alerting a second guard 20m away
 *  2. stand in the open → detection → full squad alert → player takes damage
 */
import * as THREE from 'three';
import { Physics } from '../src/core/physics';
import { world, Health, AIState, AIStateEnum, AIPosition, Dead } from '../src/ecs/world';
import { spawnGuard, guardSystem, takedownTarget, initGuardHearing, guardEntities } from '../src/ai/guards';
import { damageEntity } from '../src/entities/dummy';
import { hasComponent } from 'bitecs';

const scene = new THREE.Scene();
const noop = () => {};

function fakePlayer(x: number, z: number) {
  return {
    position: new THREE.Vector3(x, 0, z),
    stance: 'stand' as const,
    speed2D: 0,
    takeDamage(d: number) {
      this.hp -= d;
      this.hits++;
    },
    hp: 100,
    hits: 0,
  };
}

function step(physics: Physics, player: ReturnType<typeof fakePlayer>, seconds: number) {
  const ctx = {
    player: player as never,
    playerConcealment: 0,
    detectionMult: 1,
    onPlayerDamaged: (d: number) => player.takeDamage(d),
    spawnTracer: noop,
    time: 0,
  };
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) {
    ctx.time += dt;
    guardSystem(physics, dt, ctx);
    physics.step();
  }
}

let failures = 0;
function assert(cond: boolean, msg: string) {
  console.log((cond ? '  PASS ' : '  FAIL ') + msg);
  if (!cond) failures++;
}

async function main() {
  const physics = await Physics.create();

  // Flat test ground so guards don't need island terrain
  const { RAPIER } = await import('../src/core/physics');
  physics.world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0));

  initGuardHearing();

  // Guard A patrols a small loop; Guard B 22m away
  const A = spawnGuard(physics as never, scene as never, {
    outpostId: 'camp',
    waypoints: [{ x: 0, z: 0 }],
  });
  const B = spawnGuard(physics as never, scene as never, {
    outpostId: 'camp',
    waypoints: [{ x: 22, z: 0 }],
  });

  // --- TEST 1: stealth takedown, second guard unaware
  console.log('TEST 1: stealth takedown isolation');
  // park player directly behind A's current position/facing
  const behind = new THREE.Vector3(
    AIPosition.x[A] - Math.sin(AIPosition.yaw[A]) * 1.2,
    0,
    AIPosition.z[A] - Math.cos(AIPosition.yaw[A]) * 1.2,
  );
  const p1 = fakePlayer(behind.x, behind.z);
  p1.stance = 'crouch' as never;
  const target = takedownTarget(p1.position, 0);
  assert(target === A, `takedown target found behind guard (got ${target}, want ${A})`);
  if (target !== null) damageEntity(target, 1000);
  assert(hasComponent(world, Dead, A), 'guard A dead after takedown');
  step(physics, p1, 3);
  assert(AIState.state[B] === AIStateEnum.Patrol, `guard B still patrolling (state=${AIState.state[B]})`);
  assert(AIState.detect[B] < 0.35, `guard B detection low (${AIState.detect[B].toFixed(2)})`);

  // --- TEST 2: stand in the open in front of guard B → full squad alert
  console.log('TEST 2: open sight triggers squad alert + damage');
  const { islandHeight } = await import('../src/world/heightmap');
  const p2 = fakePlayer(AIPosition.x[B] + 0.1, AIPosition.z[B] - 10);
  p2.position.y = islandHeight(p2.position.x, p2.position.z);
  // face guard B toward player: patrol will rotate; force yaw toward player
  AIPosition.yaw[B] = Math.atan2(-(p2.position.x - AIPosition.x[B]), -(p2.position.z - AIPosition.z[B])) + Math.PI;
  step(physics, p2, 8); // long window: many shots at ~0.58 hit chance → deterministic pass
  assert(AIState.state[B] === AIStateEnum.Alert, `guard B alerted (state=${AIState.state[B]})`);
  assert(p2.hits > 0, `player took fire (${p2.hits} hits, hp=${p2.hp.toFixed(0)})`);

  // --- TEST 3: lost sight → search → back to patrol
  console.log('TEST 3: breaking contact leads to search then patrol');
  p2.position.set(500, 0, 500); // teleport far away
  step(physics, p2, 10);
  const s = AIState.state[B];
  assert(s === AIStateEnum.Search || s === AIStateEnum.Patrol, `guard B searching/patrolling after losing player (state=${s})`);
  step(physics, p2, 30);
  assert(AIState.state[B] === AIStateEnum.Patrol, `guard B returned to patrol (state=${AIState.state[B]})`);

  console.log(failures === 0 ? '\nALL AI TESTS PASS' : `\n${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
