/**
 * bitECS world + shared components + entity registry.
 *
 * Design note: the player is a managed singleton class (tightly coupled to
 * camera/input/character-controller) — a deliberate deviation from pure ECS,
 * documented in AGENTS.md. All NPCs, wildlife, dummies, projectiles and
 * loot are pure ECS entities.
 */
import { createWorld, defineComponent, Types } from 'bitecs';
import type * as THREE from 'three/webgpu';

export const world = createWorld();

export const Health = defineComponent({
  current: Types.f32,
  max: Types.f32,
});

export const Faction = defineComponent({
  id: Types.ui8, // 0 = player/allies, 1 = enemy, 2 = wildlife-prey, 3 = wildlife-predator
});

export const Dead = defineComponent({
  at: Types.f32, // sim time of death (for corpse cleanup)
});

/** AI perception/behavior state. */
export const AIState = defineComponent({
  state: Types.ui8, // AIStateEnum
  detect: Types.f32, // 0..1 detection meter
  timer: Types.f32, // generic state timer
  lastKnownX: Types.f32,
  lastKnownY: Types.f32,
  lastKnownZ: Types.f32,
  wpIndex: Types.ui8,
  alertBroadcast: Types.f32, // countdown until squad shout lands
});

export const enum AIStateEnum {
  Patrol = 0,
  Suspicious = 1,
  Alert = 2,
  Search = 3,
}

/** Kinematic position for AI-driven entities (mirrored to collider + meshes). */
export const AIPosition = defineComponent({
  x: Types.f32,
  y: Types.f32,
  z: Types.f32,
  yaw: Types.f32,
});

/** Non-serializable per-entity references kept outside bitECS stores. */
export interface EntityRefs {
  meshes: THREE.Object3D[];
  colliderHandle?: number;
  kind: 'dummy' | 'guard' | 'wildlife' | 'loot' | 'vehicle';
}

const refs = new Map<number, EntityRefs>();
const colliderToEid = new Map<number, number>();

export function registerEntity(eid: number, r: EntityRefs): void {
  refs.set(eid, r);
  if (r.colliderHandle !== undefined) colliderToEid.set(r.colliderHandle, eid);
}

export function entityRefs(eid: number): EntityRefs | undefined {
  return refs.get(eid);
}

export function eidFromCollider(handle: number): number | undefined {
  return colliderToEid.get(handle);
}

export function unregisterEntity(eid: number): void {
  const r = refs.get(eid);
  if (r?.colliderHandle !== undefined) colliderToEid.delete(r.colliderHandle);
  refs.delete(eid);
}
