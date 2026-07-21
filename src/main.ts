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
import { world, Dead, AIState } from './ecs/world';
import { OutpostSystem } from './gameplay/outposts';
import { TowerSystem } from './gameplay/towers';
import { MapScreen, type FastTravelPoint } from './ui/mapscreen';
import { writeSave, readSave, type SaveData } from './save/save';
import { Inventory } from './gameplay/inventory';
import { CraftScreen } from './ui/craftscreen';
import { InventoryScreen } from './ui/inventoryscreen';
import { LootSystem } from './gameplay/loot';
import { PlantSystem } from './gameplay/plants';
import { spawnAnimal, wildlifeSystem, animalDrops, initWildlifeHearing } from './entities/wildlife';
import { Buggy } from './entities/vehicle';
import { SkillSystem, SKILLS, XP_VALUES } from './gameplay/skills';
import { SkillScreen } from './ui/skillscreen';
import { sound } from './audio/soundmanager';
import { PauseMenu, DeathScreen, loadSettings, type MenuSettings } from './ui/menus';
import { QuestSystem } from './gameplay/quests';
import { buildOutpostDefs, buildTowerDefs } from './gameplay/content';
import { spawnStalker, stalkerSystem } from './entities/predator';
import { RockSystem } from './gameplay/rocks';
import { Boat } from './entities/boat';
import { ModelRegistry } from './assets/models';
import { setFoliageModels } from './world/foliage';
import { WorldProps } from './world/worldprops';
import { entityRefs, AIPosition } from './ecs/world';

async function boot(): Promise<void> {
  const container = document.getElementById('app');
  const bootScreen = document.getElementById('boot-screen');
  const bootStatus = document.getElementById('boot-status');
  if (!container || !bootScreen || !bootStatus) throw new Error('DOM scaffold missing');

  bootStatus.textContent = 'INITIALIZING RENDERER...';
  const { renderer, backend } = await createRenderer(container);

  bootStatus.textContent = 'LOADING ASSETS...';
  const models = new ModelRegistry();
  await models.loadManifest().catch(() => false);
  if (models.has('tree_palm') || models.has('tree_broadleaf') || models.has('tree_kapok') || models.has('grass') || models.has('shrub') || models.has('rock')) {
    setFoliageModels(models);
  }

  bootStatus.textContent = 'LOADING PHYSICS...';
  const physics = await Physics.create();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9ecfe0);
  scene.fog = new THREE.Fog(0x9ecfe0, 100, 380);

  const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.08, 2000);
  scene.add(camera); // viewmodel meshes are camera children

  const sun = new THREE.DirectionalLight(0xfff2dd, 2.8);
  sun.position.set(180, 260, 120);
  // Shadows crush software rasterizers — allow disabling for headless testing
  sun.castShadow = !new URLSearchParams(window.location.search).has('noshadows');
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 600;
  sun.shadow.camera.left = -140;
  sun.shadow.camera.right = 140;
  sun.shadow.camera.top = 140;
  sun.shadow.camera.bottom = -140;
  sun.shadow.bias = -0.0015;
  scene.add(sun);
  scene.add(sun.target);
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
  const menuSettings = loadSettings();
  const settings: PlayerSettings = {
    fov: menuSettings.fov,
    headBob: menuSettings.headBob,
    sensitivity: menuSettings.sensitivity,
  };
  input.sensitivity = settings.sensitivity;
  camera.fov = settings.fov;
  camera.updateProjectionMatrix();

  // Audio starts on first user gesture (pointer lock click)
  renderer.domElement.addEventListener('mousedown', () => {
    sound.init();
    sound.resume();
  });
  sound.volume = menuSettings.volume;

  // --- Menus / death (Phase 10) ---
  const pauseMenu = new PauseMenu(menuSettings);
  pauseMenu.onSettings = (s: MenuSettings) => {
    settings.fov = s.fov;
    settings.headBob = s.headBob;
    input.sensitivity = s.sensitivity;
    settings.sensitivity = s.sensitivity;
    camera.fov = s.fov;
    camera.updateProjectionMatrix();
    sound.setVolume(s.volume);
  };
  const deathScreen = new DeathScreen();
  deathScreen.onRespawn = () => {
    // Respawn at nearest friendly point (liberated outpost > unlocked tower > spawn)
    let best = spawn;
    let bestD = Number.POSITIVE_INFINITY;
    for (const o of outposts.outposts) {
      if (!o.liberated) continue;
      const d = Math.hypot(player.position.x - o.def.cx, player.position.z - o.def.cz);
      if (d < bestD) {
        bestD = d;
        best = new THREE.Vector3(o.def.cx, 0, o.def.cz);
      }
    }
    for (const t of towers.towers) {
      if (!t.unlocked) continue;
      const d = Math.hypot(player.position.x - t.def.x, player.position.z - t.def.z);
      if (d < bestD) {
        bestD = d;
        best = new THREE.Vector3(t.def.x, 0, t.def.z);
      }
    }
    player.teleport(new THREE.Vector3(best.x, islandHeight(best.x, best.z) + 1.2, best.z));
    player.health = player.maxHealth;
    bus.emit('PlayerRespawned', {});
  };
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') {
      if (mapScreen.isOpen) mapScreen.close();
      else if (craftScreen.isOpen) craftScreen.close();
      else if (inventoryScreen.isOpen) inventoryScreen.close();
      else if (skillScreen.isOpen) skillScreen.close();
      else if (pauseMenu.isOpen) pauseMenu.close();
      else pauseMenu.open();
    }
  });
  pauseMenu.onSave = () => void writeSave(buildSave());

  const quests = new QuestSystem();

  // --- Combat (Phase 3) ---
  const weapons = new WeaponSystem(physics, scene, camera, models);
  const hud = new HUD();
  weapons.onDamage = (eid, dmg) => {
    const killed = damageEntity(eid, dmg);
    hud.hitmark();
    sound.hitmark();
    if (killed) bus.emit('EntityKilled', { entity: eid, byPlayer: true, silent: false });
    return killed;
  };
  // --- Outposts + save/load (Phase 5) ---
  const outposts = new OutpostSystem(physics, scene, models);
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
    // Island content: 6 outposts + 4 relays (Phase 12)
    for (const def of buildOutpostDefs()) {
      outposts.spawnOutpost(def, {
        liberated: saveData?.liberatedOutposts.includes(def.id) ?? false,
        alarmDisabled: saveData?.disabledAlarms.includes(def.id) ?? false,
      });
    }
  }

  // --- Towers / signal relays (Phase 6) ---
  const towers = new TowerSystem(physics, scene);
  if (!usePlayground) {
    for (const def of buildTowerDefs()) {
      towers.spawnTower(def, saveData?.unlockedTowers.includes(def.id) ?? false);
    }
  }

  // --- World props: decorative Kenney Pirate Kit assets ---
  if (!usePlayground && models.loaded) {
    const worldProps = new WorldProps(scene, models);
    worldProps.placeAll(
      outposts.outposts.map((o) => ({ cx: o.def.cx, cz: o.def.cz })),
      { x: spawn.x, z: spawn.z },
    );
  }
  const mapScreen = new MapScreen();
  const discovered = new Set<string>();
  mapScreen.onTravel = (p) => {
    player.teleport(new THREE.Vector3(p.x, islandHeight(p.x, p.z) + 1.2, p.z));
  };

  // --- Crafting / inventory / loot / wildlife (Phase 7) ---
  const inventory = new Inventory();
  if (saveData) inventory.load(saveData.inventory, saveData.craftedUpgrades);
  const craftScreen = new CraftScreen();
  const inventoryScreen = new InventoryScreen();
  const loot = new LootSystem(scene);
  const plants = new PlantSystem(scene);
  if (!usePlayground) {
    plants.scatter(spawn.x, spawn.z - 30, 24, 60, 42);
    // Wildlife around spawn
    const rand = (s: number) => {
      let a = s;
      return () => {
        a = (a * 16807) % 2147483647;
        return a / 2147483647;
      };
    };
    const r = rand(7);
    for (let i = 0; i < 6; i++) {
      const wx = spawn.x + (r() - 0.5) * 120;
      const wz = spawn.z - 40 - r() * 120;
      if (islandHeight(wx, wz) > 2.5) spawnAnimal(physics, scene, i % 2 === 0 ? 'deer' : 'boar', wx, wz, models);
    }
    // Scrap crates at the outpost
    for (let i = 0; i < 3; i++) {
      const sx = spawn.x + 30 + Math.sin(i * 2.1) * 8;
      const sz = spawn.z - 70 + Math.cos(i * 1.3) * 8;
      loot.spawn(new THREE.Vector3(sx, islandHeight(sx, sz), sz), { scrap: 1 }, true);
    }
  }
  initWildlifeHearing((cb) => bus.on('NoiseHeard', cb));

  // --- Vehicles (Phase 8) ---
  let buggy: Buggy | null = null;
  let driving = false;
  if (!usePlayground) {
    buggy = new Buggy(physics, scene, new THREE.Vector3(spawn.x + 6, islandHeight(spawn.x + 6, spawn.z - 6) + 0.5, spawn.z - 6));
  }

  // --- Boat, rocks, predators (Phase 12) ---
  let boat: Boat | null = null;
  let boating = false;
  const rocks = new RockSystem(scene);
  if (!usePlayground) {
    // Boat moored off the spawn beach
    let bx = spawn.x;
    let bz = spawn.z;
    for (let r = 0; r < 120; r += 4) {
      bz = spawn.z + r;
      if (islandHeight(bx, bz) < -1.5) break; // find open water
    }
    boat = new Boat(scene, bx, bz);
    // Stalkers prowl the jungle belt
    const sr = (s: number) => {
      let a = s;
      return () => {
        a = (a * 16807) % 2147483647;
        return a / 2147483647;
      };
    };
    const rnd = sr(99);
    for (let i = 0; i < 4; i++) {
      const a = rnd() * Math.PI * 2;
      const d = 250 + rnd() * 350;
      const sx = Math.cos(a) * d;
      const sz = Math.sin(a) * d;
      if (islandHeight(sx, sz) > 4) spawnStalker(physics, scene, sx, sz, models);
    }
  }
  const stalkerCtx = {
    player,
    onPlayerDamaged: (dmg: number) => {
      player.takeDamage(dmg);
      sound.hurt();
    },
    onAttackGuard: () => {
      sound.gunshot(true, 20); // muffled scuffle — cheap placeholder
    },
  };
  // --- Skills / XP (Phase 9) ---
  const skills = new SkillSystem();
  if (saveData) skills.load(saveData.player.xp, saveData.player.skills);
  const skillScreen = new SkillScreen();
  skillScreen.onUnlock = (s) => {
    if (s.id === 'thick_skin') {
      player.maxHealth += 25;
      player.health += 25;
    }
    if (s.id === 'steady_hands') weapons.recoilMult = 0.7;
    if (s.id === 'fast_hands') weapons.reloadMult *= 0.8;
    if (s.id === 'dead_eye') weapons.spreadMult = 0.6;
    void writeSave(buildSave());
  };
  bus.on('EntityKilled', ({ entity, byPlayer, silent }) => {
    const refs = entityRefs(entity);
    if (refs?.kind === 'wildlife') {
      const drops = animalDrops(entity);
      if (skills.has('scavenger')) {
        for (const k of Object.keys(drops)) if (k.endsWith('_hide')) drops[k] += 1;
      }
      loot.spawn(new THREE.Vector3(AIPosition.x[entity], AIPosition.y[entity], AIPosition.z[entity]), drops);
      if (byPlayer) {
        skills.addXp(XP_VALUES.animalKill, 'hunt');
        quests.complete('q_hunt');
      }
    } else if (refs?.kind === 'guard' && byPlayer) {
      skills.addXp(silent ? XP_VALUES.silentTakedown : XP_VALUES.guardKill, silent ? 'takedown' : 'kill');
    }
  });
  bus.on('OutpostLiberated', () => skills.addXp(XP_VALUES.outpostLiberated, 'outpost'));
  bus.on('TowerUnlocked', () => skills.addXp(XP_VALUES.towerUnlocked, 'tower'));
  // Apply owned skills on load
  for (const s of SKILLS) {
    if (skills.has(s.id)) {
      if (s.id === 'thick_skin') player.maxHealth += 25;
      if (s.id === 'steady_hands') weapons.recoilMult = 0.7;
      if (s.id === 'fast_hands') weapons.reloadMult *= 0.8;
      if (s.id === 'dead_eye') weapons.spreadMult = 0.6;
    }
  }
  if (skills.has('thick_skin')) player.health = Math.min(player.maxHealth, player.health + 25);
  craftScreen.onCraft = (r) => {
    skills.addXp(XP_VALUES.craft, 'craft');
    quests.complete('q_craft');
    // Apply mechanical effects of upgrades immediately
    if (r.id === 'ammo_pouch') {
      weapons.reserve.rifle += 60;
      weapons.reserve.pistol += 40;
    } else if (r.id === 'hide_vest') {
      player.maxHealth += 25;
      player.health += 25;
    } else if (r.id === 'holster_quick') {
      weapons.reloadMult = 0.75;
    }
    void writeSave(buildSave());
  };

  const buildSave = (): SaveData => ({
    version: 1,
    savedAt: Date.now(),
    player: {
      x: player.position.x,
      y: player.position.y,
      z: player.position.z,
      health: player.health,
      xp: skills.xp,
      skills: [...skills.owned],
    },
    weapons: { mag: { ...weapons.magAmmo }, reserve: { ...weapons.reserve } },
    liberatedOutposts: outposts.outposts.filter((o) => o.liberated).map((o) => o.def.id),
    unlockedTowers: towers.towers.filter((t) => t.unlocked).map((t) => t.def.id),
    disabledAlarms: outposts.outposts.filter((o) => o.alarmDisabled).map((o) => o.def.id),
    inventory: inventory.serialize().items,
    craftedUpgrades: inventory.serialize().upgrades,
  });
  bus.on('OutpostLiberated', () => void writeSave(buildSave()));
  bus.on('AlarmRaised', () => void writeSave(buildSave()));
  bus.on('TowerUnlocked', () => void writeSave(buildSave()));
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
    detectionMult: 1,
    time: 0,
    onPlayerDamaged: (dmg: number) => {
      player.takeDamage(dmg);
      sound.hurt();
    },
    spawnTracer: (from: THREE.Vector3, to: THREE.Vector3, color: number) => {
      sound.gunshot(false, from.distanceTo(player.position));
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

  // Audio SFX hooks
  weapons.onFire = (silenced: boolean) => sound.gunshot(silenced, 0);
  bus.on('TowerUnlocked', () => sound.towerChime());
  bus.on('OutpostLiberated', () => sound.liberatedJingle());
  bus.on('AlarmRaised', () => sound.alarm());
  bus.on('SkillUnlocked', () => sound.click(1100, 0.08));

  const loop = new GameLoop(
    (dt) => {
      if (driving && buggy) {
        buggy.drive(dt, input);
        const bp = buggy.position;
        player.teleport(new THREE.Vector3(bp.x, bp.y + 0.4, bp.z));
        player.yaw = buggy.heading;
        player.pitch = THREE.MathUtils.damp(player.pitch, -0.06, 3, dt);
        input.consumeMouse(); // discard mouse while driving
      } else if (boating && boat) {
        boat.drive(dt, input);
        const bp = boat.position;
        player.teleport(new THREE.Vector3(bp.x, bp.y + 0.9, bp.z));
        player.yaw = boat.heading;
        player.pitch = THREE.MathUtils.damp(player.pitch, -0.06, 3, dt);
        input.consumeMouse(); // discard mouse while boating
      } else {
        player.step(dt, input);
        buggy?.idle(dt);
        boat?.idle();
      }

      // Rock throw (distraction)
      if (input.justPressed('throwRock')) {
        const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
        const eye = player.position.clone();
        eye.y += 1.5;
        rocks.throw(eye, dir);
      }
      rocks.update(dt);
      stalkerSystem(physics, dt, stalkerCtx);
      if (input.justPressed('weapon1')) weapons.equip('rifle');
      if (input.justPressed('weapon2')) weapons.equip('pistol');

      // Footstep noise (stealth; Quiet Feet halves radius)
      footstepTimer -= dt;
      if (player.isGrounded && player.speed2D > 0.5 && footstepTimer <= 0) {
        footstepTimer = 0.35;
        const radius =
          (player.stance === 'prone' ? 1.2
          : player.stance === 'crouch' ? 2.5
          : player.speed2D > 6 ? 16
          : 7) * (skills.has('quiet_feet') ? 0.5 : 1);
        bus.emit('NoiseHeard', { x: player.position.x, z: player.position.z, radius, byPlayer: true });
        sound.footstep(player.speed2D > 6);
      }

      // Melee takedown (Long Reach extends range)
      const reach = skills.has('long_reach') ? 2.7 : 1.8;
      if (input.justPressed('melee')) {
        const target = takedownTarget(player.position, player.yaw, reach);
        if (target !== null) {
          damageEntity(target, 1000);
          sound.takedown();
          bus.emit('EntityKilled', { entity: target, byPlayer: true, silent: true });
        }
      }
      // Interact: vehicle / outpost alarm / tower console / loot / plants / takedown
      const op = outposts.step(dt, player.position);
      const takedown = takedownTarget(player.position, player.yaw, reach);
      const towerTarget = towers.interactTarget(player.position);
      const plantTarget = plants.pickable(player.position);
      const lootNear = loot.nearestBag(player.position);
      const buggyNear = buggy ? player.position.distanceTo(buggy.position) < 3.2 : false;
      const boatNear = boat ? player.position.distanceTo(boat.position) < 3.5 : false;
      if (input.justPressed('interact')) {
        if (driving && buggy) {
          driving = false;
          buggy.occupied = false;
          const bp = buggy.position;
          player.teleport(new THREE.Vector3(bp.x + 2.2, islandHeight(bp.x + 2.2, bp.z) + 1.0, bp.z));
        } else if (boating && boat) {
          boating = false;
          boat.occupied = false;
          // Step ashore toward land
          const bp = boat.position;
          let lx = bp.x;
          let lz = bp.z;
          for (let r = 2; r < 40; r += 2) {
            const tx = bp.x + 2 * r * 0.1;
            const tz = bp.z - r;
            if (islandHeight(tx, tz) > 0.5) {
              lx = tx;
              lz = tz;
              break;
            }
          }
          player.teleport(new THREE.Vector3(lx, islandHeight(lx, lz) + 1.0, lz));
        } else if (buggyNear && buggy) {
          driving = true;
          buggy.occupied = true;
          // Wake up the chassis and nudge upward so wheels find ground
          buggy.chassis.wakeUp();
          buggy.chassis.applyImpulse({ x: 0, y: 800, z: 0 }, true);
        } else if (boatNear && boat) {
          boating = true;
          boat.occupied = true;
        }
      }
      if (!driving && !boating && input.justPressed('interact')) {
        if (lootNear) {
          const items = loot.collect(player.position);
          if (items) for (const [k, v] of Object.entries(items)) inventory.add(k, v);
        } else if (plantTarget) {
          plants.pick(plantTarget, performance.now() / 1000);
          inventory.add('herb_green', 1);
        } else if (towerTarget) {
          towers.activate(towerTarget);
        } else if (op.outpost) {
          outposts.disableAlarm(op.outpost);
        }
      }

      // Heal (Field Medic +50%)
      if (input.justPressed('heal') && player.health < player.maxHealth && inventory.count('syringe') > 0) {
        inventory.remove('syringe', 1);
        player.health = Math.min(player.maxHealth, player.health + (skills.has('field_medic') ? 67 : 45));
        sound.heal();
      }

      // Skill screen toggle
      if (input.justPressed('skills')) {
        skillScreen.toggle(skills);
        if (skillScreen.isOpen) document.exitPointerLock();
      }

      // Craft screen toggle
      if (input.justPressed('craft')) {
        craftScreen.toggle(inventory);
        if (craftScreen.isOpen) document.exitPointerLock();
      }

      // Inventory screen toggle
      if (input.justPressed('inventory')) {
        inventoryScreen.toggle(inventory);
        if (inventoryScreen.isOpen) document.exitPointerLock();
      }

      // Wildlife
      wildlifeSystem(physics, dt, player);
      plants.update(performance.now() / 1000);
      // Map screen toggle
      if (input.justPressed('map')) {
        const points: FastTravelPoint[] = [];
        for (const t of towers.towers) {
          points.push({
            id: t.def.id, name: t.def.name, kind: 'tower',
            x: t.def.x, z: t.def.z,
            canTravel: t.unlocked, discovered: discovered.has(t.def.id),
          });
        }
        for (const o of outposts.outposts) {
          points.push({
            id: o.def.id, name: o.def.name, kind: 'outpost',
            x: o.def.cx, z: o.def.cz,
            canTravel: o.liberated, discovered: discovered.has(o.def.id),
          });
        }
        points.push({
          id: 'spawn', name: 'Landing Beach', kind: 'spawn',
          x: spawn.x, z: spawn.z, canTravel: true, discovered: true,
        });
        mapScreen.toggle(points);
        if (mapScreen.isOpen) document.exitPointerLock();
      }
      hud.setPrompt(
        driving
          ? 'E — Exit buggy'
          : boating
            ? 'E — Disembark'
            : buggyNear
              ? 'E — Drive buggy'
              : boatNear
                ? 'E — Board boat'
                : lootNear
                  ? 'E — Collect'
                  : plantTarget
                    ? 'E — Pick herb'
                    : towerTarget
                      ? 'E — Activate relay'
                      : (op.prompt ?? (takedown !== null ? 'F — Takedown' : null)),
      );

      // POI discovery: unlocked towers reveal in radius; proximity also discovers
      for (const t of towers.towers) {
        if (t.unlocked) {
          for (const o of outposts.outposts) {
            const d = Math.hypot(o.def.cx - t.def.x, o.def.cz - t.def.z);
            if (d < t.def.revealRadius) discovered.add(o.def.id);
          }
          for (const t2 of towers.towers) {
            const d = Math.hypot(t2.def.x - t.def.x, t2.def.z - t.def.z);
            if (d < t.def.revealRadius) discovered.add(t2.def.id);
          }
        }
        if (player.position.distanceTo(t.topPos) < 80) discovered.add(t.def.id);
      }
      for (const o of outposts.outposts) {
        if (Math.hypot(player.position.x - o.def.cx, player.position.z - o.def.cz) < 80) {
          discovered.add(o.def.id);
        }
      }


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
      guardCtx.detectionMult = skills.has('ghost') ? 0.7 : 1;
      guardSystem(physics, dt, guardCtx);

      // Music state from guard alertness
      let musicState: 'calm' | 'alert' | 'combat' = 'calm';
      for (const g of guardEntities) {
        if (hasComponent(world, Dead, g)) continue;
        const st = AIState.state[g];
        if (st === 2) {
          musicState = 'combat';
          break;
        }
        if (st === 1 || st === 3) musicState = 'alert';
      }
      sound.setMusicState(musicState);

      // Death check
      if (player.health <= 0) {
        bus.emit('PlayerDied', { cause: 'enemy fire' });
        deathScreen.show('Shot by island militia');
        player.health = 1; // prevent repeat until respawn
      }
      input.endStep();
    },
    (alpha, frameDt) => {
      streamer?.update(player.position);
      // Shadow camera follows player
      sun.position.set(player.position.x + 120, player.position.y + 160, player.position.z + 80);
      sun.target.position.copy(player.position);
      player.updateCamera(camera, alpha, settings);
      buggy?.syncMeshes();
      weapons.updateViewmodel(frameDt, player.speed2D, performance.now() / 1000);
      hud.setAmmo(weapons.ammoLabel, weapons.current.name, weapons.reloading > 0);
      hud.setHealth(player.health / player.maxHealth);
      // Compass markers for discovered POIs
      const markers: { bearing: number; color: string }[] = [];
      for (const t of towers.towers) {
        if (!discovered.has(t.def.id)) continue;
        markers.push({
          bearing: Math.atan2(t.def.x - player.position.x, -(t.def.z - player.position.z)) + Math.PI,
          color: t.unlocked ? '#40ff80' : '#ffb040',
        });
      }
      for (const o of outposts.outposts) {
        if (!discovered.has(o.def.id)) continue;
        markers.push({
          bearing: Math.atan2(o.def.cx - player.position.x, -(o.def.cz - player.position.z)) + Math.PI,
          color: o.liberated ? '#40ff80' : '#ff5040',
        });
      }
      hud.setCompass(player.yaw, markers);
      hud.setXP(skills.xp);
      const q = quests.active;
      hud.setObjective(q ? q.title : 'Island liberated — explore!', q?.hint);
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

  (window as unknown as { __game: unknown }).__game = { renderer, scene, camera, backend, player, input, streamer, THREE };
}

boot().catch((err) => {
  const status = document.getElementById('boot-status');
  if (status) status.textContent = `BOOT FAILED: ${String(err)}`;
  console.error(err);
});
