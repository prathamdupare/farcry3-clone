// Headless smoke test: boot dev server, load page, verify renderer comes up,
// capture backend + fps, take screenshot.
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ root: process.cwd(), logLevel: 'silent' });
await server.listen(5199);
const url = 'http://localhost:5199';

const browser = await chromium.launch({
  args: [
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--enable-unsafe-webgpu',
    '--use-webgpu-adapter=swiftshader',
  ],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});

await page.goto(url + '?forcewebgl', { waitUntil: 'networkidle' }); // swiftshader WebGPU renders blank; test GL path headless
// Wait for boot screen to hide (renderer up) or fail
try {
  await page.waitForSelector('#boot-screen.hidden', { timeout: 30000 });
  console.log('BOOT: ok');
} catch {
  const status = await page.textContent('#boot-status').catch(() => 'n/a');
  console.log('BOOT: FAILED —', status);
}
await page.waitForTimeout(3000);

// Read backend + fps from debug state by enabling overlay
await page.keyboard.press('Backquote');
await page.waitForTimeout(600);
const overlay = await page.textContent('#debug-overlay').catch(() => '');
console.log('OVERLAY:\n' + overlay);

await page.screenshot({ path: 'scripts/smoke.png' });
if (errors.length) {
  console.log('PAGE ERRORS:');
  for (const e of errors.slice(0, 10)) console.log('  ' + e);
} else {
  console.log('PAGE ERRORS: none');
}

await browser.close();
await server.close();
