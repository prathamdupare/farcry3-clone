/**
 * Phase 1 test level: flat ground + boxes/ramps/steps to exercise the
 * character controller (autostep, slopes, collisions). Replaced by island
 * terrain in Phase 2.
 */
import * as THREE from 'three/webgpu';
import { RAPIER, type Physics } from '../core/physics';

export function buildPlayground(physics: Physics, scene: THREE.Scene): void {
  const boxMat = new THREE.MeshStandardMaterial({ color: 0x8a7a5c });
  const rampMat = new THREE.MeshStandardMaterial({ color: 0x5c7a8a });

  // Ground
  const groundMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(300, 300),
    new THREE.MeshStandardMaterial({ color: 0x4a7c46 }),
  );
  groundMesh.rotation.x = -Math.PI / 2;
  scene.add(groundMesh);
  physics.world.createCollider(RAPIER.ColliderDesc.cuboid(150, 0.5, 150).setTranslation(0, -0.5, 0));

  const addBox = (
    x: number, y: number, z: number,
    hx: number, hy: number, hz: number,
    mat: THREE.Material = boxMat,
    rotZ = 0,
  ) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.z = rotZ;
    scene.add(mesh);
    const body = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z).setRotation(
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rotZ)),
      ),
    );
    physics.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz), body);
  };

  // Scatter obstacles
  addBox(5, 0.5, -8, 1.5, 0.5, 1.5);
  addBox(-6, 1, -12, 2, 1, 2);
  addBox(0, 0.25, -20, 3, 0.25, 3); // low step — autostep test
  addBox(0, 0.75, -20.001, 3, 0.25, 1.5); // second step
  addBox(10, 1.2, 4, 3, 0.15, 3, rampMat, -0.4); // ramp
  addBox(-12, 2, 6, 0.5, 2, 6); // wall
  addBox(14, 0.9, -14, 4, 0.9, 0.4); // low wall for mantle later
}
