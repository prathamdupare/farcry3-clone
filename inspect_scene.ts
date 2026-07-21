import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!DOCTYPE html><canvas id="game-canvas"></canvas><div id="debug-overlay"></div><div id="hud"><div class="crosshair"></div><div class="hitmarker"></div><div class="ammo"><span class="wname"></span><span class="count"></span></div><div class="health"><div class="bar"></div></div><div class="prompt"></div><div class="compass"><div class="strip"></div><div class="markers"></div></div><div class="xp"></div><div class="objective"></div></div>');
global.document = dom.window.document;
global.window = dom.window;
global.HTMLElement = dom.window.HTMLElement;
global.HTMLDivElement = dom.window.HTMLDivElement;
global.performance = { now: () => 0 };
global.requestAnimationFrame = () => 0;

// Polyfill fetch for Node
import * as fs from 'fs';
global.fetch = async (url) => {
  if (url === 'models/manifest.json') {
    return { ok: true, text: async () => fs.readFileSync('public/models/manifest.json', 'utf8') };
  }
  return { ok: false };
};

import { initGame } from './src/main';

async function run() {
  // Can't run full game loop headless without mocking WebGPU
}
