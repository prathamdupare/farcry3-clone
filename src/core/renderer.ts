/**
 * Renderer bootstrap: Three.js WebGPURenderer with automatic WebGL2 fallback.
 * WebGPU is preferred; if navigator.gpu is absent or adapter request fails,
 * we force the WebGL2 backend of the same renderer so TSL shaders still compile.
 */
import * as THREE from 'three/webgpu';

export type RendererBackend = 'webgpu' | 'webgl2';

export interface RendererHandle {
  renderer: THREE.WebGPURenderer;
  backend: RendererBackend;
}

async function webGPUAvailable(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) return false;
  try {
    const adapter = await (navigator as Navigator & { gpu: GPU }).gpu.requestAdapter();
    return adapter !== null;
  } catch {
    return false;
  }
}

export async function createRenderer(container: HTMLElement): Promise<RendererHandle> {
  // ?forcewebgl disables WebGPU — used to test the WebGL2 fallback path.
  const forced = new URLSearchParams(window.location.search).has('forcewebgl');
  const gpuOk = forced ? false : await webGPUAvailable();
  const backend: RendererBackend = gpuOk ? 'webgpu' : 'webgl2';

  const renderer = new THREE.WebGPURenderer({
    canvas: undefined,
    antialias: true,
    forceWebGL: !gpuOk,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  await renderer.init();

  container.appendChild(renderer.domElement);
  return { renderer, backend };
}
