/**
 * Weapon system: hitscan + projectile-ready defs, recoil patterns, ADS,
 * reload state machine, ammo, spread, tracers, impact FX.
 * Viewmodel = low-poly placeholder meshes attached to camera.
 */
import * as THREE from 'three/webgpu';
import { RAPIER, type Physics } from '../core/physics';
import { eidFromCollider } from '../ecs/world';
import { bus } from '../core/events';
import { type ModelRegistry } from '../assets/models';

export interface WeaponDef {
  id: string;
  name: string;
  damage: number;
  headshotMult: number;
  rpm: number;
  magSize: number;
  reserveStart: number;
  reloadTime: number; // seconds
  spreadHip: number; // radians
  spreadAds: number;
  recoilPitch: number; // radians per shot
  recoilYaw: number;
  auto: boolean;
  range: number;
  silenced: boolean;
}

export const WEAPONS: Record<string, WeaponDef> = {
  rifle: {
    id: 'rifle', name: 'Kestrel AR', damage: 34, headshotMult: 2.2, rpm: 540,
    magSize: 30, reserveStart: 120, reloadTime: 2.1,
    spreadHip: 0.018, spreadAds: 0.004, recoilPitch: 0.011, recoilYaw: 0.004,
    auto: true, range: 300, silenced: false,
  },
  pistol: {
    id: 'pistol', name: 'Mako 9', damage: 26, headshotMult: 2.0, rpm: 380,
    magSize: 12, reserveStart: 60, reloadTime: 1.5,
    spreadHip: 0.014, spreadAds: 0.003, recoilPitch: 0.014, recoilYaw: 0.005,
    auto: false, range: 120, silenced: true,
  },
};

export interface ShotResult {
  hit: boolean;
  eid?: number;
  point: THREE.Vector3;
  killed?: boolean;
  headshot?: boolean;
}

interface Tracer {
  line: THREE.Line;
  ttl: number;
}

export class WeaponSystem {
  current: WeaponDef = WEAPONS.rifle;
  magAmmo: Record<string, number> = { rifle: WEAPONS.rifle.magSize, pistol: WEAPONS.pistol.magSize };
  reserve: Record<string, number> = { rifle: WEAPONS.rifle.reserveStart, pistol: WEAPONS.pistol.reserveStart };
  reloading = 0; // seconds remaining
  adsAmount = 0; // 0..1 smoothed
  aiming = false;
  reloadMult = 1; // Quick Holster upgrade sets 0.75
  recoilMult = 1; // Steady Hands skill sets 0.7
  spreadMult = 1; // Dead Eye skill sets 0.6
  private cooldown = 0;
  private tracers: Tracer[] = [];
  private viewModels: Record<string, THREE.Object3D> = {};
  private recoilRecovery = new THREE.Vector2();
  private muzzleFlash: THREE.PointLight;
  private flashTtl = 0;

  /** Noise event radius of last shot (stealth system reads this). */
  lastShotNoise = 0;

  constructor(
    private physics: Physics,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    private models: ModelRegistry,
  ) {
    this.muzzleFlash = new THREE.PointLight(0xffb85c, 0, 18, 2);
    scene.add(this.muzzleFlash);
    this.buildViewModels();
    this.equip('rifle');
  }

  private buildViewModels(): void {
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x2b2f33, roughness: 0.6, metalness: 0.4 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x5c4630, roughness: 0.9 });

    const rifle = new THREE.Group();
    const rifleModel = this.models.get('weapon_rifle');
    if (rifleModel) {
      const mesh = new THREE.Mesh(rifleModel.geometry, rifleModel.material || gunMat);
      mesh.rotation.y = Math.PI; // point -Z
      mesh.position.set(0, -0.08, 0.05);
      mesh.scale.setScalar(0.8); // make gun smaller on screen
      rifle.add(mesh);
    } else {
      const rBody = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.14, 0.62), gunMat);
      const rBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 6), gunMat);
      rBarrel.rotation.x = Math.PI / 2;
      rBarrel.position.set(0, 0.03, -0.42);
      const rStock = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.22), woodMat);
      rStock.position.set(0, -0.02, 0.36);
      const rMag = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.08), gunMat);
      rMag.position.set(0, -0.14, -0.05);
      rifle.add(rBody, rBarrel, rStock, rMag);
    }

    const pistol = new THREE.Group();
    const pistolModel = this.models.get('weapon_pistol');
    if (pistolModel) {
      const mesh = new THREE.Mesh(pistolModel.geometry, pistolModel.material || gunMat);
      mesh.rotation.y = Math.PI;
      mesh.position.set(0.1, -0.08, -0.15); // pushed right and forward to avoid near-clip
      mesh.scale.setScalar(0.7);
      pistol.add(mesh);
    } else {
      const pBody = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.09, 0.24), gunMat);
      const pGrip = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.13, 0.06), woodMat);
      pGrip.position.set(0, -0.09, 0.08);
      pGrip.rotation.x = 0.2;
      const pSupp = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.12, 6), gunMat);
      pSupp.rotation.x = Math.PI / 2;
      pSupp.position.set(0, 0.01, -0.18);
      pistol.add(pBody, pGrip, pSupp);
    }

    this.viewModels = { rifle, pistol };
    for (const [k, vm] of Object.entries(this.viewModels)) {
      vm.scale.setScalar(0.5);
      vm.visible = k === 'rifle'; // Fix: default to hiding inactive viewmodels
      vm.traverse((o) => {
        o.frustumCulled = false; // viewmodel always visible
        if (o instanceof THREE.Mesh) o.renderOrder = 10;
      });
      this.camera.add(vm);
    }
  }

  equip(id: string): void {
    const def = WEAPONS[id];
    if (!def || this.current.id === id) return;
    this.current = def;
    this.reloading = 0;
    for (const [k, vm] of Object.entries(this.viewModels)) vm.visible = k === id;
  }

  get ammoLabel(): string {
    return `${this.magAmmo[this.current.id]} / ${this.reserve[this.current.id]}`;
  }

  /** Damage callback wired by main (applies to ECS Health). */
  onDamage: ((eid: number, dmg: number, headshot: boolean) => boolean) | null = null;
  /** Fired on every shot (audio hook). */
  onFire: ((silenced: boolean) => void) | null = null;

  step(
    dt: number,
    wantsFire: boolean,
    wantsAim: boolean,
    justReload: boolean,
    applyRecoil: (pitch: number, yaw: number) => void,
    eyePos: THREE.Vector3,
  ): void {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.aiming = wantsAim && this.reloading <= 0;
    this.adsAmount = THREE.MathUtils.damp(this.adsAmount, this.aiming ? 1 : 0, 12, dt);

    // Recoil spring-back
    this.recoilRecovery.multiplyScalar(Math.max(0, 1 - dt * 8));

    // Muzzle flash decay
    this.flashTtl -= dt;
    if (this.flashTtl <= 0) this.muzzleFlash.intensity = 0;

    // Tracers decay
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.ttl -= dt;
      const m = t.line.material as THREE.LineBasicMaterial;
      m.opacity = Math.max(0, t.ttl / 0.08);
      if (t.ttl <= 0) {
        this.scene.remove(t.line);
        t.line.geometry.dispose();
        m.dispose();
        this.tracers.splice(i, 1);
      }
    }

    // Reload
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0) {
        const need = this.current.magSize - this.magAmmo[this.current.id];
        const take = Math.min(need, this.reserve[this.current.id]);
        this.magAmmo[this.current.id] += take;
        this.reserve[this.current.id] -= take;
      }
      return; // no firing mid-reload
    }

    if (justReload && this.magAmmo[this.current.id] < this.current.magSize && this.reserve[this.current.id] > 0) {
      this.reloading = this.current.reloadTime * this.reloadMult;
      return;
    }

    const canFire = this.cooldown <= 0 && this.magAmmo[this.current.id] > 0;
    if (wantsFire && canFire && (this.current.auto || this.cooldown === 0)) {
      this.fire(applyRecoil, eyePos);
    }
  }

  private fire(applyRecoil: (p: number, y: number) => void, eyePos: THREE.Vector3): void {
    this.cooldown = 60 / this.current.rpm;
    this.magAmmo[this.current.id]--;
    this.lastShotNoise = this.current.silenced ? 8 : 90; // meters

    // Spread
    const spread = THREE.MathUtils.lerp(this.current.spreadHip, this.current.spreadAds, this.adsAmount) * this.spreadMult;
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    dir.x += (Math.random() - 0.5) * 2 * spread;
    dir.y += (Math.random() - 0.5) * 2 * spread;
    dir.normalize();

    // Recoil (kicks up + slight random yaw)
    const rp = this.current.recoilPitch * (1 - this.adsAmount * 0.4) * this.recoilMult;
    const ry = this.current.recoilYaw * (Math.random() - 0.5) * 2 * this.recoilMult;
    applyRecoil(rp, ry);

    // Raycast against physics world
    const ray = new RAPIER.Ray({ x: eyePos.x, y: eyePos.y, z: eyePos.z }, { x: dir.x, y: dir.y, z: dir.z });
    const hit = this.physics.world.castRay(ray, this.current.range, true);
    let end = eyePos.clone().addScaledVector(dir, this.current.range);

    if (hit) {
      const point = ray.pointAt(hit.timeOfImpact);
      end = new THREE.Vector3(point.x, point.y, point.z);
      const eid = eidFromCollider(hit.collider.handle);
      if (eid !== undefined && this.onDamage) {
        // Headshot heuristic: hit above 80% of a ~1.8m humanoid collider's center height
        const headshot = false; // refined by hitbox parts in Phase 4
        this.onDamage(eid, this.current.damage, headshot);
      }
    }

    // Tracer + flash
    this.spawnTracer(eyePos.clone().addScaledVector(dir, 0.9).add(new THREE.Vector3(0, -0.08, 0)), end);
    this.muzzleFlash.position.copy(eyePos).addScaledVector(dir, 0.8);
    this.muzzleFlash.intensity = this.current.silenced ? 2 : 14;
    this.flashTtl = 0.05;

    // Stealth: gunshots are noise events (silenced = tiny radius)
    bus.emit('NoiseHeard', { x: eyePos.x, z: eyePos.z, radius: this.lastShotNoise, byPlayer: true });
    if (this.onFire) this.onFire(this.current.silenced);
  }

  private spawnTracer(from: THREE.Vector3, to: THREE.Vector3): void {
    const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
    const mat = new THREE.LineBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0.9 });
    const line = new THREE.Line(geo, mat);
    this.scene.add(line);
    this.tracers.push({ line, ttl: 0.08 });
  }

  /** Viewmodel pose per frame (render loop): ADS lerp + sway. */
  updateViewmodel(dt: number, moveSpeed: number, time: number): void {
    const vm = this.viewModels[this.current.id];
    if (!vm) return;
    const hip = new THREE.Vector3(0.16, -0.16, -0.35);
    const ads = new THREE.Vector3(0, -0.115, -0.28);
    const pos = hip.lerp(ads, this.adsAmount);
    // breathing + walk sway
    const sway = Math.min(moveSpeed / 8, 1) * (1 - this.adsAmount * 0.8);
    pos.x += Math.sin(time * 5.2) * 0.006 * sway;
    pos.y += Math.abs(Math.cos(time * 5.2)) * 0.008 * sway + Math.sin(time * 1.7) * 0.002;
    vm.position.lerp(pos, Math.min(1, dt * 14));
    // reload dip
    const dip = this.reloading > 0 ? 0.18 : 0;
    vm.rotation.x = THREE.MathUtils.damp(vm.rotation.x, -dip * 2.2, 10, dt);
  }
}
