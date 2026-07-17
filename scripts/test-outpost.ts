/**
 * Phase 5 acceptance: outpost liberation (loud + persist), alarm reinforcements,
 * save/load roundtrip.
 */
import 'fake-indexeddb/auto';
import * as THREE from 'three';
import { Physics, RAPIER } from '../src/core/physics';
import { world, AIState, AIStateEnum, Dead } from '../src/ecs/world';
import { OutpostSystem } from '../src/gameplay/outposts';
import { damageEntity } from '../src/entities/dummy';
import { writeSave, readSave, type SaveData } from '../src/save/save';
import { bus } from '../src/core/events';
import { hasComponent } from 'bitecs';

let failures = 0;
function assert(cond: boolean, msg: string) {
  console.log((cond ? '  PASS ' : '  FAIL ') + msg);
  if (!cond) failures++;
}

async function main() {
  const physics = await Physics.create();
  physics.world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0));
  const scene = new THREE.Scene();
  const outposts = new OutpostSystem(physics as never, scene as never);

  const def = {
    id: 'test-post',
    name: 'Test Post',
    cx: 100,
    cz: 100,
    radius: 14,
    alarmOffset: { x: 0, z: 0 },
    guards: [
      [{ x: -5, z: -5 }, { x: 5, z: -5 }],
      [{ x: 5, z: 5 }, { x: -5, z: 5 }],
    ],
  };

  let liberatedFired = false;
  let alarmFired = false;
  bus.on('OutpostLiberated', ({ outpostId }) => {
    if (outpostId === 'test-post') liberatedFired = true;
  });
  bus.on('AlarmRaised', ({ outpostId }) => {
    if (outpostId === 'test-post') alarmFired = true;
  });

  const o = outposts.spawnOutpost(def, { liberated: false, alarmDisabled: false });
  const playerPos = new THREE.Vector3(500, 0, 500);

  console.log('TEST 1: alarm triggers reinforcements');
  const initialGuards = o.guardEids.length;
  // simulate a guard spotting the player
  AIState.state[o.guardEids[0]] = AIStateEnum.Alert;
  outposts.step(1 / 60, playerPos);
  assert(alarmFired, 'AlarmRaised event fired');
  outposts.step(1 / 60, playerPos);
  assert(o.guardEids.length === initialGuards + 2, `reinforcements spawned (${o.guardEids.length} vs ${initialGuards})`);

  console.log('TEST 2: alarm disabled → no reinforcements, liberation fires');
  const o2def = { ...def, id: 'test-post-2', cx: 300, cz: 300 };
  const o2 = outposts.spawnOutpost(o2def, { liberated: false, alarmDisabled: false });
  outposts.disableAlarm(o2);
  AIState.state[o2.guardEids[0]] = AIStateEnum.Alert;
  const n2 = o2.guardEids.length;
  outposts.step(1 / 60, playerPos);
  outposts.step(1 / 60, playerPos);
  assert(o2.guardEids.length === n2, 'no reinforcements when alarm disabled');
  for (const eid of [...o2.guardEids]) damageEntity(eid, 1000);
  outposts.step(1 / 60, playerPos);
  assert(o2.liberated, 'outpost liberated after all guards dead');

  console.log('TEST 3: liberated outpost skips guards + persists in save');
  for (const eid of [...o.guardEids]) if (!hasComponent(world, Dead, eid)) damageEntity(eid, 1000);
  outposts.step(1 / 60, playerPos);
  assert(o.liberated && liberatedFired, 'first outpost liberated + event');

  const save: SaveData = {
    version: 1,
    savedAt: Date.now(),
    player: { x: 1, y: 2, z: 3, health: 80, xp: 0, skills: [] },
    weapons: { mag: { rifle: 12 }, reserve: { rifle: 90 } },
    liberatedOutposts: ['test-post', 'test-post-2'],
    unlockedTowers: [],
    disabledAlarms: ['test-post-2'],
    inventory: {},
    craftedUpgrades: [],
  };
  await writeSave(save);
  const loaded = await readSave();
  assert(loaded !== null && loaded.liberatedOutposts.length === 2, 'save roundtrip: liberated list');
  assert(loaded?.player.health === 80 && loaded.weapons.mag.rifle === 12, 'save roundtrip: player + weapons');

  // respawn from save: liberated outposts spawn without guards
  const outposts2 = new OutpostSystem(physics as never, scene as never);
  const o3 = outposts2.spawnOutpost(def, {
    liberated: loaded!.liberatedOutposts.includes(def.id),
    alarmDisabled: loaded!.disabledAlarms.includes(def.id),
  });
  assert(o3.liberated && o3.guardEids.length === 0, 'liberated outpost reloads with no guards');

  console.log(failures === 0 ? '\nALL OUTPOST TESTS PASS' : `\n${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
