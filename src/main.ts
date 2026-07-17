/**
 * ISLANDFALL — entry point.
 * Phase 2: procedural island terrain, chunk streaming, instanced foliage.
 */
import * as THREE from 'three/webgpu';
import { createRenderer } from './core/renderer';
import { GameLoop } from './core/loop';
import { DebugOverlay } from './core/debug';
import { Physics } from './core/physics';
import { Input } from './core/input';
import { Player, type PlayerSettings } from './entities/player';
import { buildPlayground } from './world/playground';
import { TerrainStreamer } from './world/terrain';
import { islandHeight } from './world/heightmap';
import { WeaponSystem } from './gameplay/weapons';
import { spawnDummy, damageEntity } from './entities/dummy';
import { HUD } from './ui/hud';
import { bus } from './core/events';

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
  scene.background = new THREE.Color(0x9ecfe0);
  scene.fog = new THREE.Fog(0x9ecfe0, 100, 380);

  const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.08, 2000);
  scene.add(camera); // viewmodel meshes are camera children

  const sun = new THREE.DirectionalLight(0xfff2dd, 2.8);
  sun.position.set(180, 260, 120);
  scene.add(sun);
  scene.add(new THREE.HemisphereLight(0xcfe3ee, 0x3a5f3a, 0.9));

  const usePlayground = new URLSearchParams(window.location.search).has('playground');
  let streamer: TerrainStreamer | null = null;
  let spawn: THREE.Vector3;
  if (usePlayground) {
    buildPlayground(physics, scene);
    spawn = new THREE.Vector3(0, 1.5, 6);
  } else {
    streamer = new TerrainStreamer(physics, scene);
    // Spawn on the south beach: walk out from center until sand height ~1.5m
    let sx = 0;
    let sz = 0;
    for (let r = 500; r < 900; r += 8) {
      const h = islandHeight(40, r);
      if (h > 1 && h < 3) {
        sx = 40;
        sz = r;
        break;
      }
    }
    spawn = new THREE.Vector3(sx, islandHeight(sx, sz) + 1.2, sz);
    // Force-load the spawn area so the player never falls through
    streamer.update(spawn);
    streamer.update(spawn);
    streamer.update(spawn);

    // Ocean
    const ocean = new THREE.Mesh(
      new THREE.CircleGeometry(1800, 48),
      new THREE.MeshStandardMaterial({
        color: 0x1a6f8a,
        transparent: true,
        opacity: 0.85,
        roughness: 0.3,
        metalness: 0.1,
      }),
    );
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.y = 0.05;
    scene.add(ocean);
  }

  const input = new Input(renderer.domElement);
  const player = new Player(physics, spawn);
  const settings: PlayerSettings = { fov: 75, headBob: true, sensitivity: 1.0 };
  input.sensitivity = settings.sensitivity;

  // --- Combat (Phase 3) ---
  const weapons = new WeaponSystem(physics, scene, camera);
  const hud = new HUD();
  weapons.onDamage = (eid, dmg) => {
    const killed = damageEntity(eid, dmg);
    hud.hitmark();
    if (killed) bus.emit('EntityKilled', { entity: eid, byPlayer: true, silent: false });
    return killed;
  };
  // Test dummies near spawn
  const dummies: number[] = [];
  if (!usePlayground) {
    for (let i = 0; i < 4; i++) {
      const dx = spawn.x + (i - 1.5) * 4;
      const dz = spawn.z - 12 - (i % 2) * 6;
      dummies.push(spawnDummy(physics, scene, new THREE.Vector3(dx, islandHeight(dx, dz), dz)));
    }
  }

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
      if (input.justPressed('weapon1')) weapons.equip('rifle');
      if (input.justPressed('weapon2')) weapons.equip('pistol');
      const eye = player.position.clone();
      eye.y += 1.6;
      weapons.step(
        dt,
        input.isDown('fire'),
        input.isDown('aim'),
        input.justPressed('reload'),
        (p, y) => player.addRecoil(p, y),
        eye,
      );
      physics.step();
      input.endStep();
    },
    (alpha, frameDt) => {
      streamer?.update(player.position);
      player.updateCamera(camera, alpha, settings);
      weapons.updateViewmodel(frameDt, player.speed2D, performance.now() / 1000);
      hud.setAmmo(weapons.ammoLabel, weapons.current.name, weapons.reloading > 0);
      hud.setHealth(player.health / player.maxHealth);
      hud.tick(frameDt);
      debug.set('pos', `${player.position.x.toFixed(1)},${player.position.y.toFixed(1)},${player.position.z.toFixed(1)}`);
      debug.set('stance', player.stance + (player.isGrounded ? ' gnd' : ' air'));
      if (streamer) debug.set('chunks', streamer.loadedCount);
      renderer.render(scene, camera);
      const info = renderer.info;
      debug.tick(frameDt, backend, { calls: info.render.drawCalls, triangles: info.render.triangles });
    },
  );

  bootScreen.classList.add('hidden');
  loop.start();

  (window as unknown as { __game: unknown }).__game = { renderer, scene, camera, backend, player, input, streamer };
}

boot().catch((err) => {
  const status = document.getElementById('boot-status');
  if (status) status.textContent = `BOOT FAILED: ${String(err)}`;
  console.error(err);
});
