/**
 * Truck GPS tracker kit: apply → publish → the demo tracker (driving behind a
 * simulated truck) creates a new truck in the twin, at the right site
 * position (GPS → site metres → back), with engine data, and the overheat
 * episode raises an alert. Invalid fixes keep the last good position.
 * Run: node --import tsx packages/connectors/test/tracker.test.mts
 */
import { MemoryRegistryStorage, Platform, siteToLatLon, latLonToSite, compileExpr } from '@platform/runtime';
import { applyTrackerKit, trackerDemoConnector, trackerKitBlocked, TRACKER_INTERFACE, type TrackerKitOptions } from '@platform/connectors';
import { coalMining, DEMO_SOURCE, functions } from '@platform/coal-mining';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 500)}` : ''}`);
  if (!cond) failed++;
};
const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;

const crs = coalMining.site!.crs;
const ll = siteToLatLon(crs, 1234.5, -678.9);
const back = latLonToSite(crs, ll.lat, ll.lon);
ok(Math.abs(back.x - 1234.5) < 0.05 && Math.abs(back.z + 678.9) < 0.05, 'site → GPS → site comes back within 5 cm', back);
ok(JSON.stringify(compileExpr('headingDir(90)')({ data: {} })) === '[1,0,0]', 'heading 90° faces east', compileExpr('headingDir(90)')({ data: {} }));

const opts: TrackerKitOptions = { feed: 'demo', objectType: 'coal-tipper', devices: [{ imei: '352094081234567', truckId: 'DT-21', follow: 'DT-05' }], speedLimitKmh: 40, rules: {} };
ok(trackerKitBlocked(coalMining, { ...opts, devices: [] }), 'the kit needs a tracker');
ok(trackerKitBlocked(coalMining, { ...opts, devices: [{ imei: '', truckId: 'DT-21' }] }), 'the kit needs an IMEI');
ok(!trackerKitBlocked(coalMining, opts), 'a complete setup is not blocked', trackerKitBlocked(coalMining, opts));
const { def, changes } = applyTrackerKit(coalMining, opts);
console.log('  changes:\n   - ' + changes.join('\n   - '));
ok(def.objectTypes.find((t) => t.id === 'coal-tipper')!.interfaces!.includes(TRACKER_INTERFACE) && !def.objectTypes.find((t) => t.id === 'haul-truck')!.interfaces!.includes(TRACKER_INTERFACE), 'only the chosen truck type gets the tracker values');
const again = applyTrackerKit(def, opts);
ok(again.def.sources.length === def.sources.length && again.def.mappings.length === def.mappings.length && again.def.rules.length === def.rules.length, 'applying twice changes nothing twice');

def.sources = def.sources.filter((s) => s.id !== DEMO_SOURCE && s.id !== 'edge-ai');
const p = new Platform({ seed: coalMining, storage: new MemoryRegistryStorage(), connectors: [trackerDemoConnector], functions, actor: 'test' });
// The simulated truck the demo drives behind: moving east along z = 200, hot enough later.
p.objects.upsert('coal-tipper', 'DT-05', { position: [0, 10, 200], direction: [1, 0, 0], speedKmh: 36 });
p.objects.flush();
p.registry.publish(def, 'Tracker kit', 'test');
let x = 0;
for (let i = 0; i < 700; i++) {
  skew += 500;
  x += 5; // 10 m/s
  p.objects.patch('DT-05', { position: [x, 10, 200] });
  p.tick(0.5);
}
const t = p.get('DT-21');
ok(t?.type === 'coal-tipper', 'the tracker created truck DT-21', t);
const pos = t?.props.position as number[] | undefined;
ok(pos && Math.abs(pos[2] - 200) < 0.5 && pos[0] > 0 && pos[0] < x, 'DT-21 is on DT-05’s road, behind it', { pos, lead: x });
ok(pos && Math.abs(pos[1] - 10) < 0.5, 'height from the GPS altitude', pos);
ok(Math.abs(Number(t?.props.heading) - 90) < 1 && JSON.stringify(t?.props.direction) === '[1,0,0]', 'heading east, facing east', [t?.props.heading, t?.props.direction]);
ok(Math.abs(Number(t?.props.speedKmh) - 36) < 0.5 && Math.abs(Number(t?.props.speed) - 10) < 0.2, 'speed in km/h and m/s', [t?.props.speedKmh, t?.props.speed]);
ok(typeof t?.props.engineRpm === 'number' && typeof t?.props.fuel === 'number' && t?.props.trackerId === '352094081234567' && t?.props.speedLimitKmh === 40, 'engine values, IMEI and speed limit', t?.props);
const st = p.mapping.stats.get('truck-trackers-telemetry')!;
ok(st.written > 100, 'messages written', st);
const kinds = new Set(p.list('alert').map((a) => String(a.props.kind)));
console.log('  rule alerts:', [...kinds].join(', '));
ok(kinds.has('rule:trk-overheat') && kinds.has('rule:trk-fault'), 'the overheat episode raises Engine overheating and a fault code', [...kinds]);
ok(!p.list('coal-tipper').some((o) => o.id === '' || o.id === '352094081234567'), 'no stray object for the IMEI');

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
