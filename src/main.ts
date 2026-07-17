/**
 * ISLANDFALL — entry point.
 * Phase 1: first-person controller (Rapier character controller) on test level.
 */
import * as THREE from 'three/webgpu';
import { createRenderer } from './core/renderer';
import { GameLoop } from './core/loop';
import { DebugOverlay } from './core/debug';
import { Physics } from './core/physics';
import { Input } from './core/input';
import { Player, type PlayerSettings } from './entities/player';
import { buildPlayground } from './world/playground';

async function boot(): Promise<void> {
  const container = document.getElementById('app');
  const bootScreen = document.getElementById('boot-screen');
  const bootStatus = document.getElementById('boot-status');
  if (!container || !bootScreen || !bootStatus) throw new Error('DOM scaffold missing');

  bootStatus.textContent = 'INITIALIZING RENDERER...';
  const { renderer, backend } = await createRenderer(container);

  bootStatus.textContent = 'LOADING PHYSICS...';
  const physics = await Physics.create();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87b5c9);
  scene.fog = new THREE.Fog(0x87b5c9, 80, 400);

  const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.08, 2000);

  const sun = new THREE.DirectionalLight(0xfff2dd, 2.5);
  sun.position.set(60, 100, 40);
  scene.add(sun);
  scene.add(new THREE.HemisphereLight(0xbfd9e8, 0x3a5f3a, 0.8));

  buildPlayground(physics, scene);

  const input = new Input(renderer.domElement);
  const player = new Player(physics, new THREE.Vector3(0, 1.5, 6));
  const settings: PlayerSettings = { fov: 75, headBob: true, sensitivity: 1.0 };
  input.sensitivity = settings.sensitivity;

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  const debug = new DebugOverlay();
  debug.set('backend', backend);

  const loop = new GameLoop(
    (dt) => {
      player.step(dt, input);
      physics.step();
      input.endStep();
    },
    (alpha, frameDt) => {
      player.updateCamera(camera, alpha, settings);
      debug.set('pos', `${player.position.x.toFixed(1)},${player.position.y.toFixed(1)},${player.position.z.toFixed(1)}`);
      debug.set('stance', player.stance + (player.isGrounded ? ' gnd' : ' air'));
      renderer.render(scene, camera);
      const info = renderer.info;
      debug.tick(frameDt, backend, { calls: info.render.drawCalls, triangles: info.render.triangles });
    },
  );

  bootScreen.classList.add('hidden');
  loop.start();

  (window as unknown as { __game: unknown }).__game = { renderer, scene, camera, backend, player, input };
}

boot().catch((err) => {
  const status = document.getElementById('boot-status');
  if (status) status.textContent = `BOOT FAILED: ${String(err)}`;
  console.error(err);
});
