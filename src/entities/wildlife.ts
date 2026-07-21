/**
 * Wildlife (Phase 7 scope): huntable prey — boar & deer. Wander, flee when
 * player close or after damage, killable → drops loot (hides/meat).
 * Predators + wildlife-vs-guard interactions arrive in the content pass.
 */
import * as THREE from 'three/webgpu';
import { addEntity, addComponent, hasComponent } from 'bitecs';
import { RAPIER, type Physics } from '../core/physics';
import { world, Health, Faction, Dead, AIPosition, registerEntity, entityRefs } from '../ecs/world';
import { islandHeight } from '../world/heightmap';
import type { Player } from './player';

export type WildlifeKind = 'boar' | 'deer';

interface AnimalMeta {
  kind: WildlifeKind;
  wanderTarget: THREE.Vector3;
  wanderTimer: number;
  fleeTimer: number;
  speed: number;
}

const meta = new Map<number, AnimalMeta>();
export const wildlifeEntities: number[] = [];

const DEFS: Record<WildlifeKind, { hp: number; speed: number; color: number; scale: number; drops: Record<string, number> }> = {
  boar: { hp: 60, speed: 4.5, color: 0x5c4632, scale: 1, drops: { boar_hide: 2, meat: 1 } },
  deer: { hp: 40, speed: 7, color: 0x9a7248, scale: 1.15, drops: { deer_hide: 2, meat: 1 } },
};

import type { ModelRegistry } from '../assets/models';

export function spawnAnimal(
  physics: Physics,
  scene: THREE.Scene,
  kind: WildlifeKind,
  x: number,
  z: number,
  models?: ModelRegistry,
): number {
  const def = DEFS[kind];
  const eid = addEntity(world);
  addComponent(world, Health, eid);
  addComponent(world, Faction, eid);
  addComponent(world, AIPosition, eid);
  Health.current[eid] = def.hp;
  Health.max[eid] = def.hp;
  Faction.id[eid] = 2;

  const y = islandHeight(x, z);
  AIPosition.x[eid] = x;
  AIPosition.y[eid] = y;
  AIPosition.z[eid] = z;

  const body = physics.world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y + 0.55, z),
  );
  const collider = physics.world.createCollider(RAPIER.ColliderDesc.capsule(0.3, 0.3), body);

  const group = new THREE.Group();
  const modelId = kind === 'deer' ? 'animal_deer' : 'animal_pig';
  const animalModel = models?.get(modelId);

  if (animalModel) {
    const mesh = new THREE.Mesh(animalModel.geometry, animalModel.material || undefined);
    mesh.rotation.y = Math.PI; // Face forward
    mesh.scale.setScalar(1.0);
    group.add(mesh);
  } else {
    const mat = new THREE.MeshStandardMaterial({ color: def.color, roughness: 1 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.7, 4, 6), mat);
    torso.rotation.x = Math.PI / 2; // horizontal body
    torso.position.y = 0.55;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 6, 5), mat);
    head.position.set(0, 0.72, 0.55);
    group.add(torso, head);
    if (kind === 'deer') {
      const antlerMat = new THREE.MeshStandardMaterial({ color: 0xd8cbb0 });
      for (const s of [-1, 1]) {
        const antler = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.4, 4), antlerMat);
        antler.position.set(s * 0.1, 0.95, 0.5);
        antler.rotation.z = s * -0.5;
        group.add(antler);
      }
    }
  }
  group.scale.setScalar(def.scale);
  group.position.set(x, y, z);
  scene.add(group);

  registerEntity(eid, { meshes: [group], colliderHandle: collider.handle, kind: 'wildlife' });
  meta.set(eid, {
    kind,
    wanderTarget: new THREE.Vector3(x, 0, z),
    wanderTimer: 0,
    fleeTimer: 0,
    speed: def.speed,
  });
  wildlifeEntities.push(eid);
  return eid;
}

export function animalDrops(eid: number): Record<string, number> {
  const m = meta.get(eid);
  return m ? DEFS[m.kind].drops : {};
}

export function wildlifeSystem(physics: Physics, dt: number, player: Player): void {
  for (const eid of wildlifeEntities) {
    if (hasComponent(world, Dead, eid)) continue;
    const m = meta.get(eid)!;
    const px = player.position.x;
    const pz = player.position.z;
    const dist = Math.hypot(px - AIPosition.x[eid], pz - AIPosition.z[eid]);

    // Flee if player close (or recently hurt)
    if (dist < 14 || m.fleeTimer > 0) {
      m.fleeTimer = Math.max(m.fleeTimer, 3) - dt;
      const dx = AIPosition.x[eid] - px;
      const dz = AIPosition.z[eid] - pz;
      const d = Math.max(0.001, Math.hypot(dx, dz));
      const step = m.speed * dt;
      const nx = AIPosition.x[eid] + (dx / d) * step;
      const nz = AIPosition.z[eid] + (dz / d) * step;
      AIPosition.x[eid] = nx;
      AIPosition.z[eid] = nz;
      AIPosition.yaw[eid] = Math.atan2(-dx, -dz) + Math.PI;
    } else {
      // Wander
      m.wanderTimer -= dt;
      if (m.wanderTimer <= 0) {
        m.wanderTimer = 3 + Math.random() * 4;
        const a = Math.random() * Math.PI * 2;
        const r = 5 + Math.random() * 15;
        m.wanderTarget.set(AIPosition.x[eid] + Math.cos(a) * r, 0, AIPosition.z[eid] + Math.sin(a) * r);
      }
      const dx = m.wanderTarget.x - AIPosition.x[eid];
      const dz = m.wanderTarget.z - AIPosition.z[eid];
      const d = Math.hypot(dx, dz);
      if (d > 1) {
        const step = m.speed * 0.3 * dt;
        AIPosition.x[eid] += (dx / d) * step;
        AIPosition.z[eid] += (dz / d) * step;
        AIPosition.yaw[eid] = Math.atan2(-dx, -dz) + Math.PI;
      }
    }
    AIPosition.y[eid] = islandHeight(AIPosition.x[eid], AIPosition.z[eid]);

    // Sync
    const refs = entityRefs(eid);
    if (refs) {
      for (const mesh of refs.meshes) {
        mesh.position.set(AIPosition.x[eid], AIPosition.y[eid], AIPosition.z[eid]);
        mesh.rotation.y = AIPosition.yaw[eid];
      }
      if (refs.colliderHandle !== undefined) {
        const col = physics.world.getCollider(refs.colliderHandle);
        col?.parent()?.setTranslation(
          { x: AIPosition.x[eid], y: AIPosition.y[eid] + 0.55, z: AIPosition.z[eid] },
          true,
        );
      }
    }
  }
}

/** Animals panic when they hear loud noise. Wire once. */
export function initWildlifeHearing(busOn: (cb: (n: { x: number; z: number; radius: number }) => void) => void): void {
  busOn(({ x, z, radius }) => {
    if (radius < 20) return; // only loud noises (gunfire)
    for (const eid of wildlifeEntities) {
      if (hasComponent(world, Dead, eid)) continue;
      const d = Math.hypot(x - AIPosition.x[eid], z - AIPosition.z[eid]);
      if (d < radius) {
        const m = meta.get(eid)!;
        m.fleeTimer = 5;
      }
    }
  });
}
