/**
 * Boat: kinematic water vehicle. Arcade drive model (accel/steer/drag),
 * locked to sea level, blocked from beaching onto land above waterline.
 */
import * as THREE from 'three/webgpu';
import type { Input } from '../core/input';
import { islandHeight } from '../world/heightmap';

const ACCEL = 7;
const MAX_SPEED = 14;
const TURN_RATE = 1.4;

export class Boat {
  group: THREE.Group;
  occupied = false;
  private pos: THREE.Vector3;
  private _heading = 0;
  private _speed = 0;

  constructor(scene: THREE.Scene, x: number, z: number) {
    this.pos = new THREE.Vector3(x, 0.25, z);

    this.group = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({ color: 0x7a5230, roughness: 0.8 });
    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.6, 4.2), hullMat);
    hull.position.y = 0.3;
    // tapered bow
    const bow = new THREE.Mesh(new THREE.ConeGeometry(0.9, 1.4, 4), hullMat);
    bow.rotation.x = -Math.PI / 2;
    bow.rotation.y = Math.PI / 4;
    bow.position.set(0, 0.3, -2.7);
    const rim = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.12, 4.3), new THREE.MeshStandardMaterial({ color: 0x5c3c22 }));
    rim.position.y = 0.64;
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.15, 0.4), new THREE.MeshStandardMaterial({ color: 0x8a6a42 }));
    seat.position.set(0, 0.6, 0.6);
    this.group.add(hull, bow, rim, seat);
    this.group.position.copy(this.pos);
    scene.add(this.group);
  }

  get position(): THREE.Vector3 {
    return this.pos;
  }

  get heading(): number {
    return this._heading;
  }

  drive(dt: number, input: Input): void {
    const fwd = (input.isDown('forward') ? 1 : 0) - (input.isDown('back') ? 0.5 : 0);
    const steer = (input.isDown('right') ? 1 : 0) - (input.isDown('left') ? 1 : 0);
    this._speed += fwd * ACCEL * dt;
    this._speed *= Math.max(0, 1 - dt * 0.7); // water drag
    // Wave effect: slight speed oscillation
    this._speed += Math.sin(performance.now() / 1200) * 0.02;
    this._speed = THREE.MathUtils.clamp(this._speed, -4, MAX_SPEED);
    this._heading += steer * TURN_RATE * dt * Math.min(1, Math.abs(this._speed) / 4) * Math.sign(this._speed || 1);

    const nx = this.pos.x - Math.sin(this._heading) * this._speed * dt;
    const nz = this.pos.z - Math.cos(this._heading) * this._speed * dt;
    // Block beaching: stop if terrain rises above waterline (relaxed threshold)
    if (islandHeight(nx, nz) < 0.3) {
      this.pos.x = nx;
      this.pos.z = nz;
    } else {
      this._speed *= 0.5;
    }
    this.pos.y = 0.25 + Math.sin(performance.now() / 700) * 0.08; // gentle bob
    this.syncMesh();
  }

  idle(): void {
    this._speed *= 0.95;
    this.pos.y = 0.25 + Math.sin(performance.now() / 700) * 0.06;
    this.syncMesh();
  }

  private syncMesh(): void {
    this.group.position.copy(this.pos);
    this.group.rotation.y = this._heading;
    this.group.rotation.z = Math.sin(performance.now() / 900) * 0.02;
  }
}
