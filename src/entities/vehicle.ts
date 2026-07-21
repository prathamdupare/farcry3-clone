/**
 * Buggy: Rapier DynamicRayCastVehicleController (4 raycast wheels + dynamic
 * chassis). Arcade tuning: strong engine force, high side friction (no drift
 * sim), direct steering. Enter/exit via interact; player rides along.
 */
import * as THREE from 'three/webgpu';
import { RAPIER, type Physics } from '../core/physics';
import type { Input } from '../core/input';

const ENGINE_FORCE = 2600;
const BRAKE_FORCE = 28;
const MAX_STEER = 0.55;

export class Buggy {
  chassis: RAPIER.RigidBody;
  controller: RAPIER.DynamicRayCastVehicleController;
  group: THREE.Group;
  occupied = false;
  private wheelMeshes: THREE.Mesh[] = [];

  constructor(
    physics: Physics,
    scene: THREE.Scene,
    pos: THREE.Vector3,
  ) {
    this.chassis = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y + 2.0, pos.z)
        .setLinearDamping(0.15)
        .setAngularDamping(2.5),
    );
    physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.75, 0.4, 1.5)
        .setMass(420)
        .setMassProperties(
          420,
          { x: 0, y: -0.3, z: 0 }, // lower center of mass for stability
          { x: 50, y: 50, z: 50 }, // principal angular inertia
          { x: 0, y: 0, z: 0, w: 1 }, // angular inertia local frame (identity)
        ),
      this.chassis,
    );

    this.controller = physics.world.createVehicleController(this.chassis);
    const wheelOffsets = [
      { x: -0.75, z: -1.0 }, // front-left
      { x: 0.75, z: -1.0 }, // front-right
      { x: -0.75, z: 1.0 }, // rear-left
      { x: 0.75, z: 1.0 }, // rear-right
    ];
    for (const off of wheelOffsets) {
      this.controller.addWheel(
        { x: off.x, y: -0.1, z: off.z },
        { x: 0, y: -1, z: 0 },
        { x: 1, y: 0, z: 0 },
        0.55,
        0.38,
      );
      const i = this.controller.numWheels() - 1;
      this.controller.setWheelSuspensionStiffness(i, 32);
      this.controller.setWheelSuspensionCompression(i, 0.82);
      this.controller.setWheelSuspensionRelaxation(i, 0.88);
      this.controller.setWheelMaxSuspensionTravel(i, 0.8);
      this.controller.setWheelSideFrictionStiffness(i, 14);
      this.controller.setWheelFrictionSlip(i, 3.2);
    }

    // Visuals
    this.group = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xb85c20, roughness: 0.5, metalness: 0.3 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.55, 3.0), bodyMat);
    body.position.y = 0.1;
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.5, 0.9), new THREE.MeshStandardMaterial({ color: 0x333333 }));
    seat.position.set(0, 0.5, 0.4);
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.4, 6), new THREE.MeshStandardMaterial({ color: 0x222222 }));
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, 0.75, -0.2);
    this.group.add(body, seat, bar);
    const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.28, 10);
    wheelGeo.rotateZ(Math.PI / 2);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.9 });
    for (let i = 0; i < 4; i++) {
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      this.wheelMeshes.push(w);
      this.group.add(w);
    }
    scene.add(this.group);
    this.syncMeshes();
  }

  get position(): THREE.Vector3 {
    const t = this.chassis.translation();
    return new THREE.Vector3(t.x, t.y, t.z);
  }

  get speed(): number {
    const v = this.chassis.linvel();
    return Math.hypot(v.x, v.z);
  }

  get heading(): number {
    const r = this.chassis.rotation();
    // Extract yaw from quaternion {x,y,z,w}
    const sin = 2 * (r.w * r.x + r.y * r.z);
    const cos = 1 - 2 * (r.x * r.x + r.y * r.y);
    return Math.atan2(sin, cos);
  }

  drive(dt: number, input: Input): void {
    const fwd = (input.isDown('forward') ? 1 : 0) - (input.isDown('back') ? 1 : 0);
    const steer = (input.isDown('left') ? 1 : 0) - (input.isDown('right') ? 1 : 0);
    for (let i = 0; i < 4; i++) {
      const isFront = i < 2;
      this.controller.setWheelEngineForce(i, isFront ? 0 : fwd * ENGINE_FORCE * 0.5);
      this.controller.setWheelSteering(i, isFront ? steer * MAX_STEER : 0);
      this.controller.setWheelBrake(i, fwd === 0 ? BRAKE_FORCE * 0.2 : 0);
    }
    this.controller.updateVehicle(dt);
  }

  idle(dt: number): void {
    for (let i = 0; i < 4; i++) {
      this.controller.setWheelEngineForce(i, 0);
      this.controller.setWheelBrake(i, BRAKE_FORCE);
    }
    this.controller.updateVehicle(dt);
  }

  syncMeshes(): void {
    const t = this.chassis.translation();
    const r = this.chassis.rotation();
    this.group.position.set(t.x, t.y, t.z);
    this.group.quaternion.set(r.x, r.y, r.z, r.w);
    // Wheel meshes: suspension-aware offsets from controller
    for (let i = 0; i < 4; i++) {
      const cs = this.controller.wheelChassisConnectionPointCs(i) ?? { x: 0, y: 0, z: 0 };
      const susp = this.controller.wheelSuspensionLength(i) ?? 0.3;
      const w = this.wheelMeshes[i];
      w.position.set(cs.x, cs.y - susp, cs.z);
      const steer = this.controller.wheelSteering(i) ?? 0;
      w.rotation.set(0, 0, 0);
      w.rotateY(steer);
      w.rotateZ(this.controller.wheelRotation(i) ?? 0);
    }
  }
}
