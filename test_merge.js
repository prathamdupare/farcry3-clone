import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as THREE from 'three';
// Can't easily use GLTFLoader in bare Node without lots of polyfills (needs fetch, DOM, WebGL contexts sometimes).
