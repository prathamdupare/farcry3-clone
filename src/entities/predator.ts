/**
 * Jungle stalker (predator): ambush predator. Stalks player or guards —
 * whichever prey is closer — lunges in melee, flees when badly hurt.
 * Creates emergent wildlife-vs-militia fights (system #8).
 */
import * as THREE from 'three/webgpu';
import { addEntity, addComponent, hasComponent } from 'bitecs';
import { RAPIER, type Physics } from '../core/physics';
import { world, Health, Faction, Dead, AIPosition, AIState, AIStateEnum, registerEntity, entityRefs } from '../ecs/world';
import { islandHeight } from '../world/heightmap';
import { damageEntity } from './dummy';
import { guardEntities } from '../ai/guards';
import type { Player } from './player';

interface StalkerMeta {
  wanderTarget: THREE.Vector3;
  wanderTimer: number;
  attackCooldown: number;
  targetEid: number | null; // guard target; null = player or none
}

const meta = new Map<number, StalkerMeta>();
export const stalkerEntities: number[] = [];

const STALK_RANGE = 30;
const LUNGE_RANGE = 2.6;
const SPEED_STALK = 3.2;
const SPEED_CHARGE = 7.5;

import type { ModelRegistry } from '../assets/models';

export function spawnStalker(
  physics: Physics,
  scene: THREE.Scene,
  x: number,
  z: number,
  models?: ModelRegistry,
): number {
  const eid = addEntity(world);
  addComponent(world, Health, eid);
  addComponent(world, Faction, eid);
  addComponent(world, AIPosition, eid);
  Health.current[eid] = 80;
  Health.max[eid] = 80;
  Faction.id[eid] = 3;

  const y = islandHeight(x, z);
  AIPosition.x[eid] = x;
  AIPosition.y[eid] = y;
  AIPosition.z[eid] = z;

  const body = physics.world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y + 0.5, z),
  );
  const collider = physics.world.createCollider(RAPIER.ColliderDesc.capsule(0.35, 0.3), body);

  const group = new THREE.Group();
  const tigerModel = models?.get('animal_tiger');

  if (tigerModel) {
    const mesh = new THREE.Mesh(tigerModel.geometry, tigerModel.material || undefined);
    mesh.rotation.y = Math.PI; // Face forward
    mesh.scale.setScalar(1.2);
    group.add(mesh);
  } else {
    const mat = new THREE.MeshStandardMaterial({ color: 0x2e2a24, roughness: 0.9 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 0.9, 4, 6), mat);
    torso.rotation.x = Math.PI / 2;
    torso.position.y = 0.5;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 6, 5), mat);
    head.position.set(0, 0.55, 0.65);
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0xffcc22, emissive: 0xcc8800 });
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.03, 4, 4), eyeMat);
      eye.position.set(s * 0.08, 0.6, 0.82);
      group.add(eye);
    }
    group.add(torso, head);
  }
  group.position.set(x, y, z);
  scene.add(group);

  registerEntity(eid, { meshes: [group], colliderHandle: collider.handle, kind: 'wildlife' });
  meta.set(eid, {
    wanderTarget: new THREE.Vector3(x, 0, z),
    wanderTimer: 0,
    attackCooldown: 0,
    targetEid: null,
  });
  stalkerEntities.push(eid);
  return eid;
}

export interface StalkerContext {
  player: Player;
  onPlayerDamaged: (dmg: number) => void;
  onAttackGuard: (guardEid: number) => void;
}

export function stalkerSystem(physics: Physics, dt: number, ctx: StalkerContext): void {
  for (const eid of stalkerEntities) {
    if (hasComponent(world, Dead, eid)) continue;
    const m = meta.get(eid)!;
    m.attackCooldown = Math.max(0, m.attackCooldown - dt);

    const px = ctx.player.position.x;
    const pz = ctx.player.position.z;
    const playerDist = Math.hypot(px - AIPosition.x[eid], pz - AIPosition.z[eid]);

    // Nearest living guard
    let guardDist = Number.POSITIVE_INFINITY;
    let guardTarget: number | null = null;
    for (const g of guardEntities) {
      if (hasComponent(world, Dead, g)) continue;
      if (AIState.state[g] === AIStateEnum.Alert) continue; // avoid brawling alerted guards at range
      const d = Math.hypot(AIPosition.x[g] - AIPosition.x[eid], AIPosition.z[g] - AIPosition.z[eid]);
      if (d < guardDist) {
        guardDist = d;
        guardTarget = g;
      }
    }

    // Pick prey
    let tx: number;
    let tz: number;
    let preyDist: number;
    m.targetEid = null;
    if (playerDist < STALK_RANGE && playerDist <= guardDist) {
      tx = px;
      tz = pz;
      preyDist = playerDist;
    } else if (guardTarget !== null && guardDist < STALK_RANGE * 0.7) {
      tx = AIPosition.x[guardTarget];
      tz = AIPosition.z[guardTarget];
      preyDist = guardDist;
      m.targetEid = guardTarget;
    } else {
      // Wander
      m.wanderTimer -= dt;
      if (m.wanderTimer <= 0) {
        m.wanderTimer = 4 + Math.random() * 4;
        const a = Math.random() * Math.PI * 2;
        const r = 8 + Math.random() * 18;
        m.wanderTarget.set(AIPosition.x[eid] + Math.cos(a) * r, 0, AIPosition.z[eid] + Math.sin(a) * r);
      }
      tx = m.wanderTarget.x;
      tz = m.wanderTarget.z;
      preyDist = Number.POSITIVE_INFINITY;
    }

    // Flee when badly hurt
    const fleeing = Health.current[eid] < 25;

    const dx = tx - AIPosition.x[eid];
    const dz = tz - AIPosition.z[eid];
    const d = Math.max(0.001, Math.hypot(dx, dz));

    if (preyDist < LUNGE_RANGE && m.attackCooldown <= 0 && !fleeing) {
      // Lunge attack
      m.attackCooldown = 2;
      if (m.targetEid !== null) {
        ctx.onAttackGuard(m.targetEid);
        damageEntity(m.targetEid, 45);
      } else {
        ctx.onPlayerDamaged(16);
      }
    } else if (preyDist < STALK_RANGE * 2 || fleeing) {
      const speed = fleeing ? SPEED_CHARGE : preyDist < 12 ? SPEED_CHARGE : SPEED_STALK;
      const dir = fleeing ? -1 : 1;
      const step = speed * dt * dir;
      AIPosition.x[eid] += (dx / d) * step;
      AIPosition.z[eid] += (dz / d) * step;
      if (!fleeing) AIPosition.yaw[eid] = Math.atan2(-dx, -dz) + Math.PI;
    }

    AIPosition.y[eid] = islandHeight(AIPosition.x[eid], AIPosition.z[eid]);
    const refs = entityRefs(eid);
    if (refs) {
      for (const mesh of refs.meshes) {
        mesh.position.set(AIPosition.x[eid], AIPosition.y[eid], AIPosition.z[eid]);
        mesh.rotation.y = AIPosition.yaw[eid];
      }
      if (refs.colliderHandle !== undefined) {
        physics.world
          .getCollider(refs.colliderHandle)
          ?.parent()
          ?.setTranslation({ x: AIPosition.x[eid], y: AIPosition.y[eid] + 0.5, z: AIPosition.z[eid] }, true);
      }
    }
  }
}
