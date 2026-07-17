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
import { guardSystem, initGuardHearing, takedownTarget, guardEntities, guardDetection } from './ai/guards';
import { hasComponent } from 'bitecs';
import { world, Dead } from './ecs/world';
import { OutpostSystem } from './gameplay/outposts';
import { writeSave, readSave, type SaveData } from './save/save';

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
  // --- Outposts + save/load (Phase 5) ---
  const outposts = new OutpostSystem(physics, scene);
  let saveData = await readSave().catch(() => null);
  if (new URLSearchParams(window.location.search).has('newgame')) saveData = null;

  // Test dummies near spawn
  const dummies: number[] = [];
  if (!usePlayground) {
    for (let i = 0; i < 4; i++) {
      const dx = spawn.x + (i - 1.5) * 4;
      const dz = spawn.z - 12 - (i % 2) * 6;
      dummies.push(spawnDummy(physics, scene, new THREE.Vector3(dx, islandHeight(dx, dz), dz)));
    }
    initGuardHearing();
    // First outpost: "Driftwood Camp" inland from spawn beach
    const ox = spawn.x + 30;
    const oz = spawn.z - 70;
    outposts.spawnOutpost(
      {
        id: 'driftwood-camp',
        name: 'Driftwood Camp',
        cx: ox,
        cz: oz,
        radius: 16,
        alarmOffset: { x: 2, z: -3 },
        guards: [
          [{ x: -8, z: -8 }, { x: 8, z: -8 }],
          [{ x: 8, z: 6 }, { x: -6, z: 8 }, { x: 2, z: 12 }],
          [{ x: 0, z: 0 }, { x: -10, z: 2 }, { x: 6, z: -10 }],
          [{ x: 12, z: 0 }, { x: 12, z: -12 }],
        ],
      },
      {
        liberated: saveData?.liberatedOutposts.includes('driftwood-camp') ?? false,
        alarmDisabled: saveData?.disabledAlarms.includes('driftwood-camp') ?? false,
      },
    );
  }

  const buildSave = (): SaveData => ({
    version: 1,
    savedAt: Date.now(),
    player: {
      x: player.position.x,
      y: player.position.y,
      z: player.position.z,
      health: player.health,
      xp: 0,
      skills: [],
    },
    weapons: { mag: { ...weapons.magAmmo }, reserve: { ...weapons.reserve } },
    liberatedOutposts: outposts.outposts.filter((o) => o.liberated).map((o) => o.def.id),
    unlockedTowers: [],
    disabledAlarms: outposts.outposts.filter((o) => o.alarmDisabled).map((o) => o.def.id),
    inventory: {},
    craftedUpgrades: [],
  });
  bus.on('OutpostLiberated', () => void writeSave(buildSave()));
  bus.on('AlarmRaised', () => void writeSave(buildSave()));
  setInterval(() => void writeSave(buildSave()).catch(() => {}), 30000); // periodic autosave
  if (saveData) {
    player.health = saveData.player.health;
    weapons.magAmmo = { ...saveData.weapons.mag };
    weapons.reserve = { ...saveData.weapons.reserve };
  }

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  const debug = new DebugOverlay();
  debug.set('backend', backend);

  let footstepTimer = 0;
  const guardCtx = {
    player,
    playerConcealment: 0,
    time: 0,
    onPlayerDamaged: (dmg: number) => player.takeDamage(dmg),
    spawnTracer: (from: THREE.Vector3, to: THREE.Vector3, color: number) => {
      const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
      const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 });
      const line = new THREE.Line(geo, mat);
      scene.add(line);
      setTimeout(() => {
        scene.remove(line);
        geo.dispose();
        mat.dispose();
      }, 80);
    },
  };

  const loop = new GameLoop(
    (dt) => {
      player.step(dt, input);
      if (input.justPressed('weapon1')) weapons.equip('rifle');
      if (input.justPressed('weapon2')) weapons.equip('pistol');

      // Footstep noise (stealth)
      footstepTimer -= dt;
      if (player.isGrounded && player.speed2D > 0.5 && footstepTimer <= 0) {
        footstepTimer = 0.35;
        const radius =
          player.stance === 'prone' ? 1.2
          : player.stance === 'crouch' ? 2.5
          : player.speed2D > 6 ? 16
          : 7;
        bus.emit('NoiseHeard', { x: player.position.x, z: player.position.z, radius, byPlayer: true });
      }

      // Melee takedown
      if (input.justPressed('melee')) {
        const target = takedownTarget(player.position, player.yaw);
        if (target !== null) {
          damageEntity(target, 1000);
          bus.emit('EntityKilled', { entity: target, byPlayer: true, silent: true });
        }
      }
      // Interact: outpost alarm / takedown prompts
      const op = outposts.step(dt, player.position);
      const takedown = takedownTarget(player.position, player.yaw);
      if (input.justPressed('interact') && op.outpost) {
        outposts.disableAlarm(op.outpost);
      }
      hud.setPrompt(op.prompt ?? (takedown !== null ? 'F — Takedown' : null));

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
      // Guard AI
      guardCtx.time += dt;
      guardCtx.playerConcealment = streamer ? streamer.concealmentAt(player.position.x, player.position.z) : 0;
      guardSystem(physics, dt, guardCtx);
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
      let maxDetect = 0;
      for (const g of guardEntities) {
        if (!hasComponent(world, Dead, g)) maxDetect = Math.max(maxDetect, guardDetection(g));
      }
      debug.set('detect', maxDetect.toFixed(2));
      debug.set('hp', player.health.toFixed(0));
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
