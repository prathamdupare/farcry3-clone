/**
 * Outposts: hand-placed enemy camps. Composition: perimeter props, guards
 * with patrol routes, an alarm panel (reinforcements if triggered unless
 * disabled), liberation when all hostiles down, persistent liberated state
 * that converts the camp to a friendly waypoint.
 */
import * as THREE from 'three/webgpu';
import { RAPIER, type Physics } from '../core/physics';
import { islandHeight } from '../world/heightmap';
import { spawnGuard } from '../ai/guards';
import { world, Dead, AIState, AIStateEnum } from '../ecs/world';
import { hasComponent } from 'bitecs';
import { bus } from '../core/events';

import type { ModelRegistry } from '../assets/models';

export interface OutpostDef {
  id: string;
  name: string;
  cx: number;
  cz: number;
  radius: number;
  guards: { x: number; z: number }[][]; // patrol loops, relative to center
  alarmOffset: { x: number; z: number };
}

export interface Outpost {
  def: OutpostDef;
  guardEids: number[];
  alarmPos: THREE.Vector3;
  alarmMesh: THREE.Mesh;
  alarmDisabled: boolean;
  liberated: boolean;
  alarmRaised: boolean;
  reinforcementsSent: boolean;
  alarmLight: THREE.PointLight;
}

export class OutpostSystem {
  outposts: Outpost[] = [];

  constructor(
    private physics: Physics,
    private scene: THREE.Scene,
    private models?: ModelRegistry,
  ) {}

  spawnOutpost(def: OutpostDef, opts: { liberated: boolean; alarmDisabled: boolean }): Outpost {
    const baseY = islandHeight(def.cx, def.cz);

    // Perimeter: simple plank walls + crates for cover (placeholder dressing)
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x7a6248, roughness: 1 });
    const crateMat = new THREE.MeshStandardMaterial({ color: 0x8a6f4a, roughness: 1 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const wx = def.cx + Math.cos(a) * def.radius;
      const wz = def.cz + Math.sin(a) * def.radius;
      const wy = islandHeight(wx, wz);
      // skip south segment as entrance; skip segments that would be underwater
      if (i === 6 || wy < 0.5) continue;
      const wall = new THREE.Mesh(new THREE.BoxGeometry(def.radius * 0.7, 2.2, 0.25), wallMat);
      wall.position.set(wx, wy + 1.1, wz);
      wall.rotation.y = -a + Math.PI / 2;
      this.scene.add(wall);
      const body = this.physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed()
          .setTranslation(wx, wy + 1.1, wz)
          .setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -a + Math.PI / 2, 0))),
      );
      this.physics.world.createCollider(RAPIER.ColliderDesc.cuboid(def.radius * 0.35, 1.1, 0.125), body);
    }
    for (let i = 0; i < 5; i++) {
      const kx = def.cx + (Math.sin(i * 2.3) * 0.5) * def.radius;
      const kz = def.cz + (Math.cos(i * 1.7) * 0.5) * def.radius;
      const ky = islandHeight(kx, kz);
      const crate = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4), crateMat);
      crate.position.set(kx, ky + 0.7, kz);
      crate.rotation.y = i;
      this.scene.add(crate);
      const body = this.physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(kx, ky + 0.7, kz).setRotation(
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, i, 0)),
        ),
      );
      this.physics.world.createCollider(RAPIER.ColliderDesc.cuboid(0.7, 0.7, 0.7), body);
    }

    // Alarm panel: red box on a pole, center-ish
    const ax = def.cx + def.alarmOffset.x;
    const az = def.cz + def.alarmOffset.z;
    const ay = islandHeight(ax, az);
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 2.2, 6),
      new THREE.MeshStandardMaterial({ color: 0x444444 }),
    );
    pole.position.set(ax, ay + 1.1, az);
    this.scene.add(pole);
    const alarmMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.7, 0.25),
      new THREE.MeshStandardMaterial({
        color: opts.alarmDisabled || opts.liberated ? 0x3a3a3a : 0xaa2222,
        emissive: opts.alarmDisabled || opts.liberated ? 0x000000 : 0x550000,
      }),
    );
    alarmMesh.position.set(ax, ay + 2.0, az);
    this.scene.add(alarmMesh);
    const alarmLight = new THREE.PointLight(0xff3020, 0, 25, 1.8);
    alarmLight.position.set(ax, ay + 2.4, az);
    this.scene.add(alarmLight);

    // Guards
    const guardEids: number[] = [];
    if (!opts.liberated) {
      for (const loop of def.guards) {
        const absLoop = loop.map((p) => ({ x: def.cx + p.x, z: def.cz + p.z }));
        guardEids.push(spawnGuard(this.physics, this.scene, { outpostId: def.id, waypoints: absLoop }, this.models));
      }
    }

    const outpost: Outpost = {
      def,
      guardEids,
      alarmPos: new THREE.Vector3(ax, ay, az),
      alarmMesh,
      alarmDisabled: opts.alarmDisabled || opts.liberated,
      liberated: opts.liberated,
      alarmRaised: false,
      reinforcementsSent: false,
      alarmLight,
    };
    this.outposts.push(outpost);

    // Friendly flag if liberated
    if (opts.liberated) this.markLiberatedVisuals(outpost);
    void baseY;
    return outpost;
  }

  private markLiberatedVisuals(o: Outpost): void {
    (o.alarmMesh.material as THREE.MeshStandardMaterial).color.setHex(0x2a6e3f);
    (o.alarmMesh.material as THREE.MeshStandardMaterial).emissive.setHex(0x0a3a1a);
    o.alarmLight.color.setHex(0x30ff60);
    o.alarmLight.intensity = 2;
  }

  /** Called when any guard of an outpost becomes Alert (via PlayerSpotted listener). */
  step(_dt: number, playerPos: THREE.Vector3): { prompt: string | null; outpost: Outpost | null } {
    let prompt: string | null = null;
    let promptOutpost: Outpost | null = null;

    for (const o of this.outposts) {
      if (o.liberated) continue;

      // Alarm: any alerted guard with a live alarm triggers reinforcements once
      if (!o.alarmDisabled && !o.alarmRaised) {
        for (const eid of o.guardEids) {
          if (!hasComponent(world, Dead, eid) && AIState.state[eid] === AIStateEnum.Alert) {
            o.alarmRaised = true;
            bus.emit('AlarmRaised', { outpostId: o.def.id });
            break;
          }
        }
      }
      if (o.alarmRaised && !o.reinforcementsSent) {
        o.reinforcementsSent = true;
        o.alarmLight.intensity = 6;
        // Reinforcement squad rushes in from outside the perimeter
        for (let i = 0; i < 2; i++) {
          const rx = o.def.cx + Math.cos(i * 2.4) * (o.def.radius + 14);
          const rz = o.def.cz + Math.sin(i * 2.4) * (o.def.radius + 14);
          const eid = spawnGuard(this.physics, this.scene, {
            outpostId: o.def.id,
            waypoints: [
              { x: rx, z: rz },
              { x: o.def.cx, z: o.def.cz },
            ],
          });
          o.guardEids.push(eid);
        }
      }

      // Liberation check
      const alive = o.guardEids.filter((e) => !hasComponent(world, Dead, e));
      if (alive.length === 0 && o.guardEids.length > 0) {
        o.liberated = true;
        this.markLiberatedVisuals(o);
        bus.emit('OutpostLiberated', { outpostId: o.def.id });
        continue;
      }

      // Alarm-disable prompt
      const d = playerPos.distanceTo(o.alarmPos);
      if (!o.alarmDisabled && d < 2.2) {
        prompt = 'E — Disable alarm';
        promptOutpost = o;
      }
    }
    return { prompt, outpost: promptOutpost };
  }

  disableAlarm(o: Outpost): void {
    o.alarmDisabled = true;
    (o.alarmMesh.material as THREE.MeshStandardMaterial).color.setHex(0x3a3a3a);
    (o.alarmMesh.material as THREE.MeshStandardMaterial).emissive.setHex(0x000000);
    o.alarmLight.intensity = 0;
  }

  livingGuardCount(o: Outpost): number {
    return o.guardEids.filter((e) => !hasComponent(world, Dead, e)).length;
  }
}

