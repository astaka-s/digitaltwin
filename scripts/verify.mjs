// End-to-end visual verification: presets, view modes, alerts, CCTV PiP,
// grounding audit, frame rate and console errors.
// Usage: node scripts/verify.mjs [url] [outDir]
import { chromium } from 'playwright';
import fs from 'node:fs';

const url = process.argv[2] ?? 'http://localhost:5173/';
const out = process.argv[3] ?? 'verify-out';
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1680, height: 945 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

const t0 = Date.now();
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.__twin, null, { timeout: 60000 });
console.log(`scene ready in ${Date.now() - t0} ms`);

const fps = async (ms = 2500) =>
  page.evaluate(
    (ms) =>
      new Promise((res) => {
        let n = 0;
        const t = performance.now();
        const f = () => {
          n++;
          if (performance.now() - t < ms) requestAnimationFrame(f);
          else res(Math.round((n * 1000) / (performance.now() - t)));
        };
        requestAnimationFrame(f);
      }),
    ms,
  );
const shot = async (name) => page.screenshot({ path: `${out}/${name}.png` });
const wait = (ms) => page.waitForTimeout(ms);
const results = {};

await wait(1500);
results.renderer = await page.evaluate(() => {
  const gl = window.__twin.renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
});
results.drawCalls = await page.evaluate(() => window.__twin.renderer.info.render.calls);
results.triangles = await page.evaluate(() => window.__twin.renderer.info.render.triangles);

for (const p of ['overview', 'pit', 'haul', 'plant', 'coal', 'port']) {
  await page.evaluate((p) => window.__twin.flyToPreset(p), p);
  await wait(2300);
  results[`fps_${p}`] = await fps();
  await shot(`preset-${p}`);
}

// View modes (keyboard shortcuts drive the store)
await page.evaluate(() => window.__twin.flyToPreset('plant'));
await wait(2200);
await page.keyboard.press('e');
await wait(2000);
results.fps_exploded = await fps();
await shot('mode-exploded');
await page.keyboard.press('e');
await wait(1500);
await page.keyboard.press('x');
await wait(600);
results.fps_xray = await fps();
await shot('mode-xray');
await page.keyboard.press('x');
await page.keyboard.press('t');
await wait(600);
await shot('mode-thermal');
await page.keyboard.press('t');

// Grounding audit (exploded view off)
await wait(1200);
results.audit = await page.evaluate(() => window.__twin.audit());

// Alerts via the fault-injection buttons (Simulation panel starts collapsed)
const sim = page.getByRole('button', { name: /^Simulation/ }).first();
if ((await sim.getAttribute('aria-expanded')) === 'false') await sim.click();
for (const label of ['Chute Blockage', 'Thermal Hotspot >65°C', 'Highwall Slope Movement', 'Truck Speeding']) {
  await page.getByRole('button', { name: new RegExp(label.replace(/[>°]/g, '.')) }).first().click();
  await wait(400);
}
await wait(800);
await shot('alerts-raised');
results.alertCount = await page.locator('aside li').count();
// Fly to the first alert
await page.getByRole('button', { name: /Fly to Alert/ }).first().click();
await wait(2300);
results.fps_alert = await fps();
await shot('alert-flyto');

// CCTV PiP from the alert card
await page.getByRole('button', { name: /CAM-0/ }).first().click();
await wait(1500);
results.fps_pip = await fps();
await shot('cctv-pip');
await page.keyboard.press('Escape');

// Click-select a truck by projecting its position to screen space.
await page.evaluate(() => window.__twin.flyToPreset('haul'));
await wait(2300);
const pt = await page.evaluate(() => {
  const t = window.__twin;
  const cam = t.camera;
  const rect = t.renderer.domElement.getBoundingClientRect();
  const fleet = t.haul['fleet'];
  for (const tr of fleet) {
    const v = tr.pos.clone();
    v.y += 3.5;
    v.project(cam);
    const x = ((v.x + 1) / 2) * rect.width;
    const y = ((1 - v.y) / 2) * rect.height;
    if (v.z < 1 && x > 300 && x < rect.width - 400 && y > 120 && y < rect.height - 200) return { x, y, id: tr.id };
  }
  return null;
});
if (pt) {
  await page.mouse.click(pt.x, pt.y);
  await wait(900);
  results.clickedTruck = pt.id;
  results.inspectorTitle = await page.locator('text=Haul Truck').first().textContent().catch(() => null);
  await shot('inspector-truck');
}

console.log(JSON.stringify(results, null, 2));
console.log(`console errors/warnings: ${errors.length}`);
for (const e of errors.slice(0, 30)) console.log('  ' + e);
await browser.close();
