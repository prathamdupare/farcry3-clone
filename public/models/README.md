# Drop-in 3D models (optional)

The island ships with procedural placeholder foliage (3 tree archetypes: palm,
broadleaf, kapok — plus shrubs, grass tufts, and rocks), all instance-colored
and varied. To swap in real models, drop uncompressed **glTF/GLB** files here
and rename `manifest.json.example` → `manifest.json`, editing the filenames.

At boot `src/assets/models.ts` fetches `models/manifest.json`, loads each GLB,
merges its meshes into one geometry (instancing-friendly) and registers it. The
foliage streamer (`src/world/foliage.ts`) then uses the registered model in
place of the procedural one for that archetype. Per-instance color tinting is
disabled for textured external models so textures show as-is.

Supported model ids (match keys in manifest.json):

| id             | replaces             |
|----------------|----------------------|
| tree_palm      | palm archetype       |
| tree_broadleaf | broadleaf archetype  |
| tree_kapok     | kapok archetype      |
| shrub          | shrubs               |
| rock           | boulders             |
| grass          | grass tufts          |
| barrel         | world prop (outpost) |
| crate          | world prop (outpost) |
| chest          | world prop (outpost) |
| ship_wreck     | world prop (coast)   |
| fence          | world prop (outpost) |

Notes:
- GLBs must be **uncompressed** and **non-Draco** (no Draco/KTX2 loaders pulled
  in to keep the build self-contained). Export with mesh + plain PNG/JPG
  textures; flip -Y up axis optional (merge applies matrixWorld).
- Skinned meshes are ignored (only static meshes are merged).
- One shared material per model is sampled from the first mesh; a model with
  multiple distinct materials will bake them onto one. If you need per-part
  materials, split into multiple ids later.
- Scale: the procedural archetypes are ~3–7 m tall; aim your GLBs at a similar
  real-world scale so the per-instance jitter (`0.75–1.6×`) lands sensibly.

Place original or royalty-free assets only (Quaternius, Kenney, cc0 archives,
your own sculpts, etc.). The shipped game uses no copyrighted assets.