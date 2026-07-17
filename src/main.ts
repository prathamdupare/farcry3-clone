/**
 * ISLANDFALL — entry point.
 * Phase 0: renderer bootstrap + placeholder scene + debug overlay.
 */
import * as THREE from 'three/webgpu';
import { createRenderer } from './core/renderer';
import { GameLoop } from './core/loop';
import { DebugOverlay } from './core/debug';

async function boot(): Promise<void> {
  const container = document.getElementById('app');
  const bootScreen = document.getElementById('boot-screen');
  const bootStatus = document.getElementById('boot-status');
  if (!container || !bootScreen || !bootStatus) throw new Error('DOM scaffold missing');

  bootStatus.textContent = 'INITIALIZING RENDERER...';
  const { renderer, backend } = await createRenderer(container);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87b5c9);

  const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 2000);
  camera.position.set(0, 12, 24);
  camera.lookAt(0, 0, 0);

  // Lighting placeholder
  const sun = new THREE.DirectionalLight(0xfff2dd, 2.5);
  sun.position.set(60, 100, 40);
  scene.add(sun);
  scene.add(new THREE.HemisphereLight(0xbfd9e8, 0x3a5f3a, 0.8));

  // Placeholder ground + reference geometry
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 200),
    new THREE.MeshStandardMaterial({ color: 0x4a7c46 }),
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  const box = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.MeshStandardMaterial({ color: 0xc9753d }),
  );
  box.position.set(0, 1, 0);
  scene.add(box);

  scene.add(new THREE.GridHelper(200, 40, 0x2c4a2c, 0x3a5f3a));

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  const debug = new DebugOverlay();
  debug.set('backend', backend);

  const loop = new GameLoop(
    (dt) => {
      box.rotation.y += dt * 0.8;
    },
    (_alpha, frameDt) => {
      renderer.render(scene, camera);
      const info = renderer.info;
      debug.tick(frameDt, backend, { calls: info.render.drawCalls, triangles: info.render.triangles });
    },
  );

  bootScreen.classList.add('hidden');
  loop.start();
}

boot().catch((err) => {
  const status = document.getElementById('boot-status');
  if (status) status.textContent = `BOOT FAILED: ${String(err)}`;
  console.error(err);
});
