# ISLANDFALL — agent notes

Browser 3D open-world survival FPS (Far Cry 3 genre DNA, original setting: the
Chatham Reach archipelago, occupied by the "Kompass" militia). No copyrighted
names/assets; all art is placeholder primitives, all audio is synthesized.

## Commands

- `npm run dev` — Vite dev server (HMR)
- `npm run build` — typecheck + production build
- `npx tsc --noEmit` — typecheck (strict mode, must stay clean)
- `npx tsx scripts/test-ai.ts` — guard AI/stealth acceptance tests (Node, no browser)
- `npx tsx scripts/test-outpost.ts` — outpost/alarm/save tests (fake-indexeddb)
- Browser smoke: `node scripts/smoke.mjs` (Playwright + swiftshader; ALWAYS use
  `?forcewebgl` — swiftshader's WebGPU renders blank, its WebGL2 works)

## Stack (do not change without reason)

Three.js **WebGPURenderer** (`three/webgpu`) with `forceWebGL` fallback via
`?forcewebgl` query param or missing `navigator.gpu` · TypeScript strict · Vite ·
Rapier (`@dimforge/rapier3d-compat`) physics · bitECS for NPC entities ·
Zustand installed but HUD is plain DOM so far · IndexedDB saves via `idb`.

## Architecture decisions (documented deviations)

1. **Player is a singleton class** (`src/entities/player.ts`), not ECS — it is
   tightly coupled to camera/input/character-controller. All NPCs, wildlife,
   dummies ARE pure bitECS entities (`src/ecs/world.ts`).
2. **Audio is synthesized Web Audio** (`src/audio/soundmanager.ts`), not
   Howler+files — zero binary assets, self-contained build. Music = layered
   pad with calm/alert/combat intensity driven by guard states.
3. **AI movement is kinematic** (ground-height snap + obstacle probe rays),
   not navmesh — island is mostly open terrain; navmesh would be overkill at
   this density. yuka/recast not integrated (deps deliberately omitted).
4. **Terrain vertex-color splatting**, not TSL texture splat yet — works on
   both GPU backends with one code path. Texture splat = polish pass.
5. **Rapier heightfield heights are COLUMN-major** (`heights[i*verts+j]`).
   Getting this wrong silently warps collision vs visuals. Also: the physics
   broad-phase only indexes new colliders after `world.step()` — raycasts
   before the first step miss everything.

## Layout

```
src/core     renderer, fixed-step loop (60Hz sim), event bus, input, physics, debug overlay
src/ecs      bitECS world, components (Health/Faction/AIState/AIPosition/Dead), entity registry
src/world    heightmap (single source of truth), terrain chunk streamer, foliage, playground
src/entities player, dummy, wildlife (prey), predator (stalker), vehicle (buggy), boat
src/ai       guard FSM + perception (vision cone/LOS/hearing/squad shout/takedown)
src/gameplay weapons, outposts, towers, inventory, loot, plants, skills, quests, rocks, content placement
src/ui       hud (compass/objective/xp), map/craft/skill screens, menus (pause/death/settings)
src/save     IndexedDB save shapes + IO
src/audio    synthesized sound manager
scripts      Node acceptance tests + playwright smoke
```

## State layers

1. Persistent: `SaveData` (IndexedDB, autosave on events + 30s interval) —
   outposts/towers/alarms, player, weapons, inventory, skills, xp.
2. Session: guard positions/states, loot bags, corpses — NOT saved; guards of
   non-liberated outposts respawn on load by design.
3. Transient: tracers, muzzle flash, particles, UI animation.

## Content

6 outposts + 4 relays placed deterministically by `src/gameplay/content.ts`
(seed-jitter search for flat land, h 4–30, slope < 0.88). Island = seeded fBm
+ ridge, `src/world/heightmap.ts` seed 1337 — same island every session.
Change seeds only with a save-version bump.

## Testing rules

- Logic acceptance tests run in pure Node via tsx (Rapier WASM works headless).
- Browser runs are expensive — max ONE attempt, `?forcewebgl`, screenshot to
  `scripts/smoke.png`. Never retry loops.
- Heightmap/terrain changes: re-run both Node test suites.
