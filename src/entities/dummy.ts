/**
 * Target dummy (Phase 3): ECS entity + capsule collider + placeholder mesh.
 * Dies when health depleted; corpse tips over and fades out later.
 */
import * as THREE from 'three/webgpu';
import { addEntity, addComponent } from 'bitecs';
import { RAPIER, type Physics } from '../core/physics';
import { world, Health, Faction, Dead, registerEntity, entityRefs, unregisterEntity } from '../ecs/world';

export function spawnDummy(physics: Physics, scene: THREE.Scene, pos: THREE.Vector3): number {
  const eid = addEntity(world);
  addComponent(world, Health, eid);
  addComponent(world, Faction, eid);
  Health.current[eid] = 100;
  Health.max[eid] = 100;
  Faction.id[eid] = 1;

  const body = physics.world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(pos.x, pos.y + 0.9, pos.z),
  );
  const collider = physics.world.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.35), body);

  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xa33b2e, roughness: 0.8 });
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 1.1, 4, 8), mat);
  torso.position.y = 0.9;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), new THREE.MeshStandardMaterial({ color: 0xd9b28c }));
  head.position.y = 1.72;
  group.add(torso, head);
  group.position.copy(pos);
  scene.add(group);

  registerEntity(eid, { meshes: [group], colliderHandle: collider.handle, kind: 'dummy' });
  return eid;
}

/** Apply damage; returns true if this killed the entity. */
export function damageEntity(eid: number, dmg: number): boolean {
  if (Health.current[eid] <= 0) return false;
  Health.current[eid] -= dmg;
  if (Health.current[eid] > 0) return false;

  Health.current[eid] = 0;
  addComponent(world, Dead, eid);
  Dead.at[eid] = performance.now() / 1000;

  const refs = entityRefs(eid);
  if (refs) {
    for (const m of refs.meshes) {
      m.rotation.z = Math.PI / 2; // tip over
      m.position.y += 0.1;
      m.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          (o.material as THREE.MeshStandardMaterial).color.multiplyScalar(0.4);
        }
      });
    }
  }
  return true;
}

export function despawnEntity(physics: Physics, scene: THREE.Scene, eid: number): void {
  const refs = entityRefs(eid);
  if (!refs) return;
  for (const m of refs.meshes) scene.remove(m);
  if (refs.colliderHandle !== undefined) {
    const col = physics.world.getCollider(refs.colliderHandle);
    if (col) physics.world.removeCollider(col, true);
  }
  unregisterEntity(eid);
}
