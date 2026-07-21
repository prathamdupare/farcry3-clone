/**
 * Enemy guard AI: patrol → suspicious → alert → search → combat state machine.
 * Perception: vision cone + LOS raycast (stance/grass/speed modified) and
 * hearing via NoiseHeard events. Squad propagation: alerted guard "shouts"
 * after a short delay, alerting nearby guards of the same outpost.
 * Combat: fire bursts with distance/stance-based accuracy; simple cover move.
 */
import * as THREE from 'three/webgpu';
import { addEntity, addComponent, hasComponent } from 'bitecs';
import { RAPIER, type Physics } from '../core/physics';
import {
  world, Health, Faction, Dead, AIState, AIStateEnum, AIPosition,
  registerEntity, entityRefs,
} from '../ecs/world';
import { islandHeight } from '../world/heightmap';
import { bus } from '../core/events';
import type { Player } from '../entities/player';
import type { ModelRegistry } from '../assets/models';

const VISION_RANGE = 38;
const VISION_HALF_ANGLE = (55 * Math.PI) / 180;
const HEAR_MULT = 1.0;
const WALK_SPEED = 2.2;
const RUN_SPEED = 5.0;
const SHOUT_DELAY = 1.2;
const SQUAD_RADIUS = 45;

export interface GuardDef {
  waypoints: { x: number; z: number }[];
  outpostId: string;
}

interface GuardMeta {
  outpostId: string;
  waypoints: THREE.Vector3[];
  fireCooldown: number;
  burstLeft: number;
  moveTarget: THREE.Vector3 | null;
  searchOrigin: THREE.Vector3;
}

const guardMeta = new Map<number, GuardMeta>();
export const guardEntities: number[] = [];

export function spawnGuard(physics: Physics, scene: THREE.Scene, def: GuardDef, models?: ModelRegistry): number {
  const eid = addEntity(world);
  addComponent(world, Health, eid);
  addComponent(world, Faction, eid);
  addComponent(world, AIState, eid);
  addComponent(world, AIPosition, eid);
  Health.current[eid] = 100;
  Health.max[eid] = 100;
  Faction.id[eid] = 1;
  AIState.state[eid] = AIStateEnum.Patrol;
  AIState.detect[eid] = 0;
  AIState.wpIndex[eid] = 0;

  const start = def.waypoints[0];
  const y = islandHeight(start.x, start.z);
  AIPosition.x[eid] = start.x;
  AIPosition.y[eid] = y;
  AIPosition.z[eid] = start.z;

  const body = physics.world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(start.x, y + 0.9, start.z),
  );
  const collider = physics.world.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.35), body);

  const group = new THREE.Group();
  const enemyModel = models?.get('enemy_guard');
  if (enemyModel) {
    const mesh = new THREE.Mesh(enemyModel.geometry, enemyModel.material || undefined);
    mesh.rotation.y = Math.PI; // Face forward
    mesh.position.y = 0;
    mesh.scale.setScalar(1.2);
    mesh.name = 'torso';
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.5), new THREE.MeshStandardMaterial({ color: 0x222222 }));
    gun.position.set(0.25, 1.0, -0.25);
    group.add(mesh, gun);
  } else {
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x4a4e6b, roughness: 0.8 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 1.1, 4, 8), bodyMat);
    torso.position.y = 0.9;
    torso.name = 'torso';
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), new THREE.MeshStandardMaterial({ color: 0xc9a17c }));
    head.position.y = 1.72;
    const gun = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.5), new THREE.MeshStandardMaterial({ color: 0x222222 }));
    gun.position.set(0.25, 1.25, -0.25);
    group.add(torso, head, gun);
  }
  group.position.set(start.x, y, start.z);
  scene.add(group);

  registerEntity(eid, { meshes: [group], colliderHandle: collider.handle, kind: 'guard' });
  guardMeta.set(eid, {
    outpostId: def.outpostId,
    waypoints: def.waypoints.map((w) => new THREE.Vector3(w.x, islandHeight(w.x, w.z), w.z)),
    fireCooldown: 1 + Math.random(),
    burstLeft: 0,
    moveTarget: null,
    searchOrigin: new THREE.Vector3(),
  });
  guardEntities.push(eid);
  return eid;
}

export interface GuardContext {
  player: Player;
  playerConcealment: number; // 0..1 (1 = fully concealed by grass)
  detectionMult: number; // Ghost skill sets 0.7
  onPlayerDamaged: (dmg: number, from: THREE.Vector3) => void;
  spawnTracer: (from: THREE.Vector3, to: THREE.Vector3, color: number) => void;
  time: number;
}

const _v1 = new THREE.Vector3();


function moveToward(physics: Physics, eid: number, target: THREE.Vector3, speed: number, dt: number): boolean {
  const dx = target.x - AIPosition.x[eid];
  const dz = target.z - AIPosition.z[eid];
  const dist = Math.hypot(dx, dz);
  if (dist < 0.6) return true;
  const step = Math.min(speed * dt, dist);
  let nx = AIPosition.x[eid] + (dx / dist) * step;
  let nz = AIPosition.z[eid] + (dz / dist) * step;
  // Obstacle probe: short ray forward at chest height
  const origin = { x: AIPosition.x[eid], y: AIPosition.y[eid] + 1.2, z: AIPosition.z[eid] };
  const dir = { x: dx / dist, y: 0, z: dz / dist };
  const ray = new RAPIER.Ray(origin, dir);
  const hit = physics.world.castRay(ray, 1.2, true, undefined, undefined, entityRefs(eid)?.colliderHandle !== undefined
    ? physics.world.getCollider(entityRefs(eid)!.colliderHandle!)
    : undefined);
  if (hit) {
    // slide along obstacle: rotate direction 45°
    const a = Math.atan2(dir.z, dir.x) + Math.PI / 4;
    nx = AIPosition.x[eid] + Math.cos(a) * step;
    nz = AIPosition.z[eid] + Math.sin(a) * step;
  }
  AIPosition.x[eid] = nx;
  AIPosition.z[eid] = nz;
  AIPosition.y[eid] = islandHeight(nx, nz);
  AIPosition.yaw[eid] = Math.atan2(-dx, -dz) + Math.PI; // face movement dir
  return false;
}

function canSeePlayer(physics: Physics, eid: number, ctx: GuardContext): number {
  // Returns visibility 0..1 (0 = no line of sight)
  const px = ctx.player.position.x;
  const py = ctx.player.position.y + 1.4;
  const pz = ctx.player.position.z;
  const ex = AIPosition.x[eid];
  const ey = AIPosition.y[eid] + 1.6;
  const ez = AIPosition.z[eid];
  const dx = px - ex;
  const dy = py - ey;
  const dz = pz - ez;
  const dist = Math.hypot(dx, dy, dz);
  if (dist > VISION_RANGE) return 0;

  // Vision cone (horizontal)
  const toPlayer = Math.atan2(-dx, -dz) + Math.PI;
  let dYaw = toPlayer - AIPosition.yaw[eid];
  while (dYaw > Math.PI) dYaw -= 2 * Math.PI;
  while (dYaw < -Math.PI) dYaw += 2 * Math.PI;
  if (Math.abs(dYaw) > VISION_HALF_ANGLE && dist > 2.5) return 0;

  // LOS raycast
  const len = Math.hypot(dx, dy, dz);
  const ray = new RAPIER.Ray({ x: ex, y: ey, z: ez }, { x: dx / len, y: dy / len, z: dz / len });
  const selfCol = entityRefs(eid)?.colliderHandle;
  const hit = physics.world.castRay(
    ray, len, true, undefined, undefined,
    selfCol !== undefined ? physics.world.getCollider(selfCol) : undefined,
  );
  if (hit && hit.timeOfImpact < len - 0.6) return 0; // blocked by terrain/props before reaching player

  // Base visibility by stance & concealment
  let vis = 1;
  const stance = ctx.player.stance;
  if (stance === 'crouch') vis *= 0.55;
  if (stance === 'prone') vis *= 0.35;
  vis *= 1 - ctx.playerConcealment * 0.75;
  if (ctx.player.speed2D > 6) vis *= 1.5; // sprinting is conspicuous
  vis *= 1 - dist / (VISION_RANGE * 1.4); // distance falloff
  return Math.max(0, Math.min(1, vis));
}

function hearNoise(eid: number, x: number, z: number, radius: number): boolean {
  const d = Math.hypot(x - AIPosition.x[eid], z - AIPosition.z[eid]);
  return d <= radius * HEAR_MULT;
}

export function guardSystem(physics: Physics, dt: number, ctx: GuardContext): void {
  for (const eid of guardEntities) {
    if (hasComponent(world, Dead, eid)) continue;
    const meta = guardMeta.get(eid)!;
    const state = AIState.state[eid];

    // --- perception ---
    const vis = canSeePlayer(physics, eid, ctx);
    if (vis > 0) {
      const rate = vis * (state === AIStateEnum.Alert ? 10 : 1.6) * (ctx.detectionMult ?? 1);
      AIState.detect[eid] = Math.min(1, AIState.detect[eid] + rate * dt);
      if (AIState.detect[eid] >= 1 && state !== AIStateEnum.Alert) {
        setState(eid, AIStateEnum.Alert);
        AIState.lastKnownX[eid] = ctx.player.position.x;
        AIState.lastKnownY[eid] = ctx.player.position.y;
        AIState.lastKnownZ[eid] = ctx.player.position.z;
        AIState.alertBroadcast[eid] = SHOUT_DELAY;
        bus.emit('PlayerSpotted', { byEntity: eid });
      } else if (AIState.detect[eid] > 0.35 && state === AIStateEnum.Patrol) {
        setState(eid, AIStateEnum.Suspicious);
        AIState.lastKnownX[eid] = ctx.player.position.x;
        AIState.lastKnownY[eid] = ctx.player.position.y;
        AIState.lastKnownZ[eid] = ctx.player.position.z;
      }
    } else {
      AIState.detect[eid] = Math.max(0, AIState.detect[eid] - 0.25 * dt);
    }

    // Squad shout propagation
    if (AIState.alertBroadcast[eid] > 0) {
      AIState.alertBroadcast[eid] -= dt;
      if (AIState.alertBroadcast[eid] <= 0) {
        for (const other of guardEntities) {
          if (other === eid || hasComponent(world, Dead, other)) continue;
          const om = guardMeta.get(other)!;
          if (om.outpostId !== meta.outpostId) continue;
          const d = Math.hypot(AIPosition.x[other] - AIPosition.x[eid], AIPosition.z[other] - AIPosition.z[eid]);
          if (d <= SQUAD_RADIUS && AIState.state[other] !== AIStateEnum.Alert) {
            setState(other, AIStateEnum.Alert);
            AIState.lastKnownX[other] = AIState.lastKnownX[eid];
            AIState.lastKnownY[other] = AIState.lastKnownY[eid];
            AIState.lastKnownZ[other] = AIState.lastKnownZ[eid];
          }
        }
      }
    }

    // --- behavior ---
    switch (state) {
      case AIStateEnum.Patrol: {
        const wp = meta.waypoints[AIState.wpIndex[eid] % meta.waypoints.length];
        if (moveToward(physics, eid, wp, WALK_SPEED, dt)) {
          AIState.wpIndex[eid] = (AIState.wpIndex[eid] + 1) % meta.waypoints.length;
        }
        break;
      }
      case AIStateEnum.Suspicious: {
        _v1.set(AIState.lastKnownX[eid], 0, AIState.lastKnownZ[eid]);
        if (moveToward(physics, eid, _v1, WALK_SPEED, dt)) {
          AIState.timer[eid] += dt;
          AIPosition.yaw[eid] += Math.sin(ctx.time * 1.3) * dt * 1.5; // scan around
          if (AIState.timer[eid] > 6) setState(eid, AIStateEnum.Patrol);
        }
        break;
      }
      case AIStateEnum.Alert: {
        // Update last known while visible
        if (vis > 0) {
          AIState.lastKnownX[eid] = ctx.player.position.x;
          AIState.lastKnownY[eid] = ctx.player.position.y;
          AIState.lastKnownZ[eid] = ctx.player.position.z;
          AIState.timer[eid] = 0;
        } else {
          AIState.timer[eid] += dt;
          if (AIState.timer[eid] > 8) {
            setState(eid, AIStateEnum.Search);
            meta.searchOrigin.set(AIState.lastKnownX[eid], 0, AIState.lastKnownZ[eid]);
            break;
          }
        }
        // Combat movement: keep 8-20m, strafe to cover-ish position
        const dist = Math.hypot(ctx.player.position.x - AIPosition.x[eid], ctx.player.position.z - AIPosition.z[eid]);
        if (!meta.moveTarget || Math.random() < dt * 0.3) {
          const angle = Math.random() * Math.PI * 2;
          const radius = 8 + Math.random() * 10;
          meta.moveTarget = new THREE.Vector3(
            ctx.player.position.x + Math.cos(angle) * radius,
            0,
            ctx.player.position.z + Math.sin(angle) * radius,
          );
        }
        if (dist > 22 || dist < 6 || Math.random() < dt * 0.5) {
          moveToward(physics, eid, meta.moveTarget, RUN_SPEED, dt);
        }
        // Face player
        AIPosition.yaw[eid] = Math.atan2(
          -(ctx.player.position.x - AIPosition.x[eid]),
          -(ctx.player.position.z - AIPosition.z[eid]),
        ) + Math.PI;
        // Fire
        meta.fireCooldown -= dt;
        if (meta.fireCooldown <= 0 && vis > 0 && dist < VISION_RANGE * 1.2) {
          guardShoot(physics, eid, ctx, dist);
          meta.burstLeft--;
          if (meta.burstLeft <= 0) {
            meta.burstLeft = 2 + Math.floor(Math.random() * 3);
            meta.fireCooldown = 0.7 + Math.random() * 0.9;
          } else {
            meta.fireCooldown = 0.12 + Math.random() * 0.08;
          }
        }
        break;
      }
      case AIStateEnum.Search: {
        AIState.timer[eid] += dt;
        if (!meta.moveTarget || moveToward(physics, eid, meta.moveTarget, WALK_SPEED, dt)) {
          const a = Math.random() * Math.PI * 2;
          const r = 4 + Math.random() * 14;
          meta.moveTarget = new THREE.Vector3(
            meta.searchOrigin.x + Math.cos(a) * r,
            0,
            meta.searchOrigin.z + Math.sin(a) * r,
          );
        }
        if (AIState.timer[eid] > 25) {
          setState(eid, AIStateEnum.Patrol);
          meta.moveTarget = null;
        }
        break;
      }
    }

    // --- sync transforms ---
    const refs = entityRefs(eid);
    if (refs) {
      for (const m of refs.meshes) {
        m.position.set(AIPosition.x[eid], AIPosition.y[eid], AIPosition.z[eid]);
        m.rotation.y = AIPosition.yaw[eid];
      }
      if (refs.colliderHandle !== undefined) {
        const col = physics.world.getCollider(refs.colliderHandle);
        if (col) {
          col.parent()?.setTranslation(
            { x: AIPosition.x[eid], y: AIPosition.y[eid] + 0.9, z: AIPosition.z[eid] },
            true,
          );
        }
      }
      // Debug tint by state
      const torso = refs.meshes[0].getObjectByName('torso') as THREE.Mesh | undefined;
      if (torso) {
        const mat = torso.material as THREE.MeshStandardMaterial;
        if (state === AIStateEnum.Alert) mat.color.setHex(0xb03030);
        else if (state === AIStateEnum.Suspicious) mat.color.setHex(0xb09a30);
        else if (state === AIStateEnum.Search) mat.color.setHex(0xb07030);
        else mat.color.setHex(0x4a4e6b);
      }
    }
  }
}

function setState(eid: number, s: AIStateEnum): void {
  AIState.state[eid] = s;
  AIState.timer[eid] = 0;
}

function guardShoot(_physics: Physics, eid: number, ctx: GuardContext, dist: number): void {
  const from = new THREE.Vector3(AIPosition.x[eid], AIPosition.y[eid] + 1.35, AIPosition.z[eid]);
  const target = new THREE.Vector3(
    ctx.player.position.x,
    ctx.player.position.y + (ctx.player.stance === 'prone' ? 0.4 : 1.2),
    ctx.player.position.z,
  );
  // Accuracy model: worse at range, vs low stances, vs moving player
  let hitChance = 0.75 - dist / 60;
  if (ctx.player.stance === 'crouch') hitChance -= 0.12;
  if (ctx.player.stance === 'prone') hitChance -= 0.2;
  if (ctx.player.speed2D > 5) hitChance -= 0.15;
  hitChance = Math.max(0.08, Math.min(0.9, hitChance));

  const hits = Math.random() < hitChance;
  const end = target.clone();
  if (!hits) {
    end.x += (Math.random() - 0.5) * 3;
    end.y += (Math.random() - 0.5) * 2;
    end.z += (Math.random() - 0.5) * 3;
  }
  ctx.spawnTracer(from, end, 0xff8866);
  if (hits) ctx.onPlayerDamaged(7 + Math.random() * 7, from);
  // Gunshot noise (alerts other guards/wildlife)
  bus.emit('NoiseHeard', { x: from.x, z: from.z, radius: 80, byPlayer: false });
}

/** Wire hearing: call once at startup. */
export function initGuardHearing(): void {
  bus.on('NoiseHeard', ({ x, z, radius, byPlayer }) => {
    if (!byPlayer) return; // guard shots don't re-alert guards
    for (const eid of guardEntities) {
      if (hasComponent(world, Dead, eid)) continue;
      if (AIState.state[eid] === AIStateEnum.Alert) continue;
      if (hearNoise(eid, x, z, radius)) {
        if (AIState.state[eid] === AIStateEnum.Patrol) {
          setState(eid, AIStateEnum.Suspicious);
        }
        AIState.lastKnownX[eid] = x;
        AIState.lastKnownY[eid] = 0;
        AIState.lastKnownZ[eid] = z;
        AIState.detect[eid] = Math.min(0.9, AIState.detect[eid] + 0.5);
      }
    }
  });
}

/** Melee takedown check: guard within reach, unaware, player behind. */
export function takedownTarget(playerPos: THREE.Vector3, _playerYaw: number, reach = 1.8): number | null {
  for (const eid of guardEntities) {
    if (hasComponent(world, Dead, eid)) continue;
    if (AIState.state[eid] === AIStateEnum.Alert) continue;
    const dx = AIPosition.x[eid] - playerPos.x;
    const dz = AIPosition.z[eid] - playerPos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > reach) continue;
    // Player must be behind guard: yaw of (guard→player) = atan2(dx, dz) + PI
    // (dx,dz here point player→guard, so negate via swapped args)
    const guardToPlayer = Math.atan2(dx, dz) + Math.PI;
    let dYaw = guardToPlayer - AIPosition.yaw[eid];
    while (dYaw > Math.PI) dYaw -= 2 * Math.PI;
    while (dYaw < -Math.PI) dYaw += 2 * Math.PI;
    if (Math.abs(dYaw) > Math.PI / 2) return eid; // player outside guard's front arc
  }
  return null;
}

export function guardDetection(eid: number): number {
  return AIState.detect[eid];
}
