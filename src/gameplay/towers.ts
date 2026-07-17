/**
 * Signal relays (radio-tower-equivalent): climbable platform spiral with an
 * activation console on top. Activating reveals POIs in a radius and makes
 * the relay a fast-travel point. Original flavor: decommissioned colonial
 * signal network the protagonist re-powers.
 */
import * as THREE from 'three/webgpu';
import { RAPIER, type Physics } from '../core/physics';
import { islandHeight } from '../world/heightmap';
import { bus } from '../core/events';

export interface TowerDef {
  id: string;
  name: string;
  x: number;
  z: number;
  revealRadius: number;
}

export interface Tower {
  def: TowerDef;
  topPos: THREE.Vector3;
  consoleMesh: THREE.Mesh;
  unlocked: boolean;
  beacon: THREE.PointLight;
}

export class TowerSystem {
  towers: Tower[] = [];

  constructor(
    private physics: Physics,
    private scene: THREE.Scene,
  ) {}

  spawnTower(def: TowerDef, unlocked: boolean): Tower {
    const baseY = islandHeight(def.x, def.z);
    const height = 26;
    const group = new THREE.Group();

    const steel = new THREE.MeshStandardMaterial({ color: 0x5c666e, roughness: 0.7, metalness: 0.5 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x8a6f4a, roughness: 1 });

    // Central mast
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, height, 8), steel);
    mast.position.set(def.x, baseY + height / 2, def.z);
    group.add(mast);
    const mastBody = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(def.x, baseY + height / 2, def.z),
    );
    this.physics.world.createCollider(RAPIER.ColliderDesc.cylinder(height / 2, 0.45), mastBody);

    // Spiral platforms: jumpable gaps (1.1–1.5m rise, short horizontal hops)
    const steps = 16;
    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1);
      const a = t * Math.PI * 5;
      const r = 2.6;
      const px = def.x + Math.cos(a) * r;
      const pz = def.z + Math.sin(a) * r;
      const py = baseY + 0.6 + t * (height - 2.2);
      const plat = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.15, 1.4), wood);
      plat.position.set(px, py, pz);
      plat.rotation.y = -a;
      group.add(plat);
      const body = this.physics.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed()
          .setTranslation(px, py, pz)
          .setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -a, 0))),
      );
      this.physics.world.createCollider(RAPIER.ColliderDesc.cuboid(1.1, 0.075, 0.7), body);
    }

    // Top deck
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 0.2, 10), wood);
    deck.position.set(def.x, baseY + height, def.z);
    group.add(deck);
    const deckBody = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(def.x, baseY + height, def.z),
    );
    this.physics.world.createCollider(RAPIER.ColliderDesc.cylinder(0.1, 2.4), deckBody);

    // Activation console
    const consoleMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.7, 0.9, 0.4),
      new THREE.MeshStandardMaterial({
        color: unlocked ? 0x2a6e3f : 0x8a4a2a,
        emissive: unlocked ? 0x0a3a1a : 0x3a1a08,
      }),
    );
    consoleMesh.position.set(def.x + 1.2, baseY + height + 0.55, def.z);
    group.add(consoleMesh);

    // Beacon light (off until unlocked)
    const beacon = new THREE.PointLight(0x40ff80, unlocked ? 4 : 0, 60, 1.5);
    beacon.position.set(def.x, baseY + height + 2.5, def.z);
    group.add(beacon);
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 3.4, 5), steel);
    antenna.position.set(def.x, baseY + height + 1.7, def.z);
    group.add(antenna);

    this.scene.add(group);

    const tower: Tower = {
      def,
      topPos: new THREE.Vector3(def.x, baseY + height, def.z),
      consoleMesh,
      unlocked,
      beacon,
    };
    this.towers.push(tower);
    return tower;
  }

  /** Returns tower whose console is in interact range, else null. */
  interactTarget(playerPos: THREE.Vector3): Tower | null {
    for (const t of this.towers) {
      if (t.unlocked) continue;
      if (playerPos.distanceTo(t.consoleMesh.position) < 2.4) return t;
    }
    return null;
  }

  activate(t: Tower): void {
    if (t.unlocked) return;
    t.unlocked = true;
    (t.consoleMesh.material as THREE.MeshStandardMaterial).color.setHex(0x2a6e3f);
    (t.consoleMesh.material as THREE.MeshStandardMaterial).emissive.setHex(0x0a3a1a);
    t.beacon.intensity = 4;
    bus.emit('TowerUnlocked', { towerId: t.def.id });
  }
}
