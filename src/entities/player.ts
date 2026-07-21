/**
 * First-person player: Rapier kinematic character controller (capsule),
 * stances (stand/crouch/prone), sprint, jump, gravity, autostep, ground snap.
 * Camera yaw/pitch from mouse, smoothed eye height, optional head-bob.
 */
import * as THREE from 'three/webgpu';
import { RAPIER, type Physics } from '../core/physics';
import type { Input } from '../core/input';
import { islandHeight } from '../world/heightmap';

export type Stance = 'stand' | 'crouch' | 'prone';

interface StanceDef {
  halfHeight: number; // capsule half height (excludes caps)
  eye: number; // eye height above capsule bottom
  speed: number;
}

const RADIUS = 0.35;
const STANCES: Record<Stance, StanceDef> = {
  stand: { halfHeight: 0.55, eye: 1.62, speed: 4.5 },
  crouch: { halfHeight: 0.25, eye: 1.05, speed: 2.2 },
  prone: { halfHeight: 0.05, eye: 0.55, speed: 1.2 },
};
const SPRINT_MULT = 1.8;
const JUMP_SPEED = 7.5;
const GRAVITY = 19.62;
const ACCEL_GROUND = 14; // 1/s lerp rate
const ACCEL_AIR = 2.5;

export interface PlayerSettings {
  fov: number;
  headBob: boolean;
  sensitivity: number;
}

export class Player {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  controller: RAPIER.KinematicCharacterController;

  stance: Stance = 'stand';
  yaw = 0;
  pitch = 0;
  private vy = 0;
  private hvel = new THREE.Vector3();
  private grounded = false;
  private eyeSmooth = STANCES.stand.eye;
  private bobPhase = 0;
  private bobAmp = 0;

  private prevPos = new THREE.Vector3();
  private curPos = new THREE.Vector3();

  health = 100;
  maxHealth = 100;

  /** Hard move (fast travel, vehicle riding): resets interpolation state. */
  teleport(pos: THREE.Vector3): void {
    this.body.setTranslation(pos, true);
    this.curPos.copy(pos);
    this.prevPos.copy(pos);
    this.hvel.set(0, 0, 0);
    this.vy = 0;
  }

  addRecoil(pitch: number, yaw: number): void {
    this.pitch = THREE.MathUtils.clamp(this.pitch + pitch, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
    this.yaw += yaw;
  }

  takeDamage(dmg: number): void {
    this.health = Math.max(0, this.health - dmg);
  }

  constructor(
    private physics: Physics,
    spawn: THREE.Vector3,
  ) {
    this.body = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y, spawn.z),
    );
    this.collider = physics.world.createCollider(
      RAPIER.ColliderDesc.capsule(STANCES.stand.halfHeight, RADIUS),
      this.body,
    );
    const ctrl = physics.world.createCharacterController(0.01);
    ctrl.enableAutostep(0.55, 0.25, true);
    ctrl.enableSnapToGround(0.4);
    ctrl.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    ctrl.setMinSlopeSlideAngle((55 * Math.PI) / 180);
    ctrl.setApplyImpulsesToDynamicBodies(true);
    this.controller = ctrl;
    this.curPos.copy(spawn);
    this.prevPos.copy(spawn);
  }

  get position(): THREE.Vector3 {
    return this.curPos;
  }

  get isGrounded(): boolean {
    return this.grounded;
  }

  get speed2D(): number {
    return Math.hypot(this.hvel.x, this.hvel.z);
  }

  private setStance(next: Stance): void {
    if (next === this.stance) return;
    // Only stand up if there's headroom: cast a ray up from current capsule top.
    if (STANCES[next].halfHeight > STANCES[this.stance].halfHeight) {
      const p = this.curPos;
      const topNow = p.y + STANCES[this.stance].halfHeight * 2 + RADIUS * 2;
      const need = STANCES[next].halfHeight * 2 + RADIUS * 2 - (topNow - p.y);
      const ray = new RAPIER.Ray({ x: p.x, y: topNow, z: p.z }, { x: 0, y: 1, z: 0 });
      const hit = this.physics.world.castRay(ray, need, true, undefined, undefined, this.collider);
      if (hit) return; // blocked, stay low
    }
    this.stance = next;
    this.collider.setHalfHeight(STANCES[next].halfHeight);
  }

  step(dt: number, input: Input): void {
    // --- look ---
    const { dx, dy } = input.consumeMouse();
    this.yaw -= dx;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);

    // --- stance ---
    if (input.justPressed('prone')) {
      this.setStance(this.stance === 'prone' ? 'stand' : 'prone');
    } else if (input.isDown('crouch')) {
      this.setStance('crouch');
    } else if (this.stance !== 'prone') {
      this.setStance('stand');
    }

    // --- wish direction (camera-relative, on ground plane) ---
    const f = (input.isDown('forward') ? 1 : 0) - (input.isDown('back') ? 1 : 0);
    const s = (input.isDown('right') ? 1 : 0) - (input.isDown('left') ? 1 : 0);
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // forward = (-sinYaw, 0, -cosYaw), right = (cosYaw, 0, -sinYaw)
    const wish = new THREE.Vector3(-sin * f + cos * s, 0, -cos * f - sin * s);
    if (wish.lengthSq() > 0) wish.normalize();

    const sprinting = input.isDown('sprint') && this.stance === 'stand' && f > 0;
    const targetSpeed = STANCES[this.stance].speed * (sprinting ? SPRINT_MULT : 1);
    const accel = this.grounded ? ACCEL_GROUND : ACCEL_AIR;
    this.hvel.x = THREE.MathUtils.damp(this.hvel.x, wish.x * targetSpeed, accel, dt);
    this.hvel.z = THREE.MathUtils.damp(this.hvel.z, wish.z * targetSpeed, accel, dt);

    // --- vertical ---
    if (this.grounded && input.justPressed('jump') && this.stance !== 'prone') {
      this.vy = JUMP_SPEED * (this.stance === 'crouch' ? 0.8 : 1);
      this.grounded = false;
    }
    this.vy -= GRAVITY * dt;
    this.vy = Math.max(this.vy, -55);

    // --- move via character controller ---
    const desired = { x: this.hvel.x * dt, y: this.vy * dt, z: this.hvel.z * dt };
    this.controller.computeColliderMovement(this.collider, desired);
    const move = this.controller.computedMovement();
    this.grounded = this.controller.computedGrounded();

    const p = this.body.translation();
    this.prevPos.copy(this.curPos);
    this.curPos.set(p.x + move.x, p.y + move.y, p.z + move.z);

    // Island boundary enforcement (prevent walking into endless ocean void)
    const distFromCenter = Math.hypot(this.curPos.x, this.curPos.z);
    const MAX_MAP_RADIUS = 1150;
    if (distFromCenter > MAX_MAP_RADIUS) {
      const angle = Math.atan2(this.curPos.z, this.curPos.x);
      this.curPos.x = Math.cos(angle) * MAX_MAP_RADIUS;
      this.curPos.z = Math.sin(angle) * MAX_MAP_RADIUS;
    }
    // Void fall protection: if below ocean bed (-15m), reset to surface
    if (this.curPos.y < -15) {
      this.curPos.y = Math.max(0, islandHeight(this.curPos.x, this.curPos.z)) + 2;
      this.vy = 0;
    }

    this.body.setTranslation(this.curPos, true);

    if (this.grounded && this.vy < 0) this.vy = -0.5;
    if (move.y < desired.y - 1e-6 && this.vy > 0) this.vy = 0; // bonked head

    // --- eye height + head-bob ---
    const targetEye = STANCES[this.stance].eye;
    this.eyeSmooth = THREE.MathUtils.damp(this.eyeSmooth, targetEye, 10, dt);
    const spd = this.speed2D;
    if (this.grounded && spd > 0.5) {
      this.bobPhase += dt * (4 + spd * 0.9);
      this.bobAmp = THREE.MathUtils.damp(this.bobAmp, Math.min(spd / 8, 1), 6, dt);
    } else {
      this.bobAmp = THREE.MathUtils.damp(this.bobAmp, 0, 6, dt);
    }
  }

  /** Interpolated camera update — call from render loop. */
  updateCamera(camera: THREE.PerspectiveCamera, alpha: number, settings: PlayerSettings): void {
    const pos = this.prevPos.clone().lerp(this.curPos, alpha);
    const bobY = settings.headBob ? Math.sin(this.bobPhase * 2) * 0.035 * this.bobAmp : 0;
    const bobX = settings.headBob ? Math.cos(this.bobPhase) * 0.02 * this.bobAmp : 0;
    camera.position.set(
      pos.x + Math.cos(this.yaw) * bobX,
      pos.y + this.eyeSmooth + bobY,
      pos.z - Math.sin(this.yaw) * bobX,
    );
    camera.rotation.order = 'YXZ';
    camera.rotation.set(this.pitch, this.yaw, 0);

    // FOV kick when sprinting fast
    const targetFov = settings.fov + (this.speed2D > 6 ? 6 : 0);
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov = THREE.MathUtils.damp(camera.fov, targetFov, 8, 1 / 60);
      camera.updateProjectionMatrix();
    }
  }
}
