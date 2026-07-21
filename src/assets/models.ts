/**
 * glTF asset pipeline (polish): real GLB models drop into /public/models/ per
 * a manifest. At boot the loader fetches listed files, merges each model into a
 * single geometry (instancing-friendly) and registers it. Foliage / props use
 * registered models when present, else the procedural placeholders remain.
 * Uncompressed, non-Draco GLBs only — KTX2/Draco would pull extra WASM deps;
 * keep the build self-contained for now.
 *
 * Drop in (original or royalty-free assets only):
 *   public/models/manifest.json   -> { "tree_palm": "tree_palm.glb", ... }
 *   public/models/tree_palm.glb    etc.
 */
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type ModelId =
  | 'tree_palm'
  | 'tree_broadleaf'
  | 'tree_kapok'
  | 'shrub'
  | 'rock'
  | 'grass'
  | 'barrel'
  | 'crate'
  | 'chest'
  | 'ship_wreck'
  | 'fence'
  | 'weapon_rifle'
  | 'weapon_pistol'
  | 'target_dummy'
  | 'enemy_guard'
  | 'animal_deer'
  | 'animal_bunny'
  | 'animal_pig'
  | 'animal_tiger';

interface RegistryEntry {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | null;
}

export class ModelRegistry {
  private models = new Map<ModelId, RegistryEntry>();
  private loader = new GLTFLoader();
  loaded = false;

  /** Fetch manifest + load every listed GLB. Returns true if any loaded. */
  async loadManifest(): Promise<boolean> {
    let text: string;
    try {
      const res = await fetch('models/manifest.json', { cache: 'no-cache' });
      if (!res.ok) {
        this.loaded = true;
        return false;
      }
      text = await res.text();
    } catch {
      this.loaded = true;
      return false;
    }
    let manifest: Record<string, string>;
    try {
      manifest = JSON.parse(text);
    } catch {
      this.loaded = true;
      return false;
    }
    await Promise.all(
      Object.entries(manifest).map(async ([key, file]) => {
        const id = key as ModelId;
        try {
          const gltf = await this.loader.loadAsync(`models/${file}`);
          this.models.set(id, this.mergeScene(gltf.scene));
        } catch (err) {
          console.warn(`[assets] failed to load models/${file}:`, err);
        }
      }),
    );
    this.loaded = true;
    return this.models.size > 0;
  }

  has(id: ModelId): boolean {
    return this.models.has(id);
  }

  get(id: ModelId): RegistryEntry | null {
    return this.models.get(id) ?? null;
  }

  /** Merge a glTF scene's meshes into one geometry + shared material. */
  private mergeScene(scene: THREE.Object3D): RegistryEntry {
    const meshes: THREE.Mesh[] = [];
    scene.updateMatrixWorld(true);
    scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    const geos: THREE.BufferGeometry[] = [];
    let sharedMat: THREE.Material | null = null;
    for (const m of meshes) {
      const g = m.geometry.clone();
      g.applyMatrix4(m.matrixWorld);
      geos.push(g);
      if (!sharedMat) sharedMat = m.material as THREE.Material;
    }
    const merged = mergeGeometries(geos) ?? new THREE.BufferGeometry();
    merged.computeVertexNormals();
    return { geometry: merged, material: sharedMat };
  }
}