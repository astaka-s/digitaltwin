/**
 * A ground survey replaces the terrain heights where it has data.
 * Run: node --import tsx apps/console/test/survey.test.mts
 */
import { distanceToEdge, makeSurvey, surveyAt } from '../src/scene/terrain/survey';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra)}` : ''}`);
  if (!cond) failed++;
};

// 1 km square, 5 m cells (201 × 201), a 30 m deep pit in the middle; the online ground is flat at 20 m.
const W = 201;
const bounds = { minX: 0, maxX: 1000, minZ: 0, maxZ: 1000 };
const pit = (x: number, z: number) => (Math.hypot(x - 500, z - 500) < 200 ? -30 : 0);
const grid = new Float32Array(W * W);
for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) grid[j * W + i] = 22 + pit(i * 5, j * 5);
const online = () => 20;
const asset = { id: 'DEM-1', label: 'Drone survey', raster: { bounds } };
const s = makeSurvey(asset, 'k1', grid, W, W, online);
const o = { h: 0, w: 0 };

ok(s.offset === 0, 'a survey on sea level is not shifted', s.offset);
surveyAt(s, 300, 300, o);
ok(Math.abs(o.h - 22) < 1e-4 && o.w > 0.999, 'inside: the survey height decides', o);
surveyAt(s, 500, 500, o);
ok(Math.abs(o.h + 8) < 1e-4 && o.w > 0.999, 'the pit the survey shows is there', o);
surveyAt(s, 1200, 300, o);
ok(o.w === 0, 'outside the survey it decides nothing', o);
surveyAt(s, 1, 300, o);
ok(o.w < 0.05, 'at its edge it fades out', o);
surveyAt(s, 20, 300, o);
const mid = o.w;
surveyAt(s, 38, 300, o);
ok(mid > 0.05 && mid < o.w && o.w < 1, 'and fades in over ~40 m', { mid, w: o.w });

// A hole with no data: the online ground shows through, with a fade around it.
const holed = grid.slice();
for (let j = 60; j < 80; j++) for (let i = 30; i < 50; i++) holed[j * W + i] = NaN;
const h = makeSurvey(asset, 'k2', holed, W, W, online);
surveyAt(h, 200, 350, o);
ok(o.w === 0, 'no data: the survey decides nothing there', o);
surveyAt(h, 200, 420, o);
ok(o.w > 0 && o.w < 1 && Math.abs(o.h - 22) < 1e-4, 'next to a hole it fades, its heights unchanged', o);

// A mine datum (sea level + 1000 m) is shifted onto the online heights.
const local = grid.map((v) => v + 1000);
const m = makeSurvey(asset, 'k3', local, W, W, online);
ok(Math.abs(m.offset + 1002) < 0.2, 'a survey 1000 m off is shifted onto sea level', m.offset);
surveyAt(m, 300, 300, o);
ok(Math.abs(o.h - 20) < 0.2, 'and then meets the online ground', o);
// A deep pit alone does not trigger a shift: its edge is undisturbed ground.
ok(s.offset === 0 && Math.abs(makeSurvey(asset, 'k4', grid.map((v) => v - 30), W, W, online).offset) === 0, 'a survey 32 m below the online heights is taken as it is');

const d = distanceToEdge(new Float32Array(25).fill(1), 5, 5);
ok(d[12] === 3 && d[0] === 1, 'distance to the edge', [...d]);

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
