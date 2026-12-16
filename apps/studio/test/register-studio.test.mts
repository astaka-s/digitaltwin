/**
 * The Studio's register screens without a browser: register a CCTV pole
 * with the package's kit, publish it to a running twin, feed some parts,
 * and check the readiness line, the parts tree, the publish check, the
 * draft's change list and removal.
 * Run: node --import tsx apps/studio/test/register-studio.test.mts
 */
import type { ConnectorManifest, Envelope, PackageDef } from '@platform/contracts';
import { buildReport, MemoryRegistryStorage, Platform, Relations, type Connector } from '@platform/runtime';
import { coalMining } from '@platform/coal-mining';
import { flatParts, kitsFor, partTree, readyLine, registerWithKit, unregister } from '../src/lib/register';
import { diff, validate } from '../src/lib/model';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};

const queue: Envelope[] = [];
const feed: Connector = {
  manifest: { id: 'feed', label: 'Feed', kind: 'simulator', settings: [], streams: [] } as unknown as ConnectorManifest,
  start(ctx) {
    return { tick: () => queue.splice(0).forEach((e) => ctx.emit({ ...e, source: ctx.source.id })), stop() {} };
  },
};
const send = (type: string, data: Record<string, unknown>, subject?: string) => queue.push({ source: 'feeds', type, subject, time: Date.now(), data } as Envelope);

// The package as published, without its simulators (this test feeds by hand).
const base: PackageDef = { ...structuredClone(coalMining), sources: [{ id: 'feeds', label: 'Feeds', connector: 'feed', settings: {}, streams: [], enabled: true }], mappings: [], cameras: [], vaEngines: [] };
base.mappings = [
  { id: 'rtr', label: 'Routers', source: 'feeds', stream: 'router', objectType: 'cell-router', key: { from: 'identity', path: 'serial' }, mode: 'upsert', fields: [{ path: 'online', property: 'online' }, { path: 'rssi', property: 'signalDbm' }] },
  { id: 'cam', label: 'Cameras', source: 'feeds', stream: 'camera', objectType: 'pole-camera', key: { from: 'identity', path: 'serial' }, mode: 'upsert', fields: [{ path: 'online', property: 'online' }] },
  { id: 'inv', label: 'Inverters', source: 'feeds', stream: 'inverter', objectType: 'inverter', key: { from: 'identity', path: 'serial' }, mode: 'upsert', fields: [{ path: 'online', property: 'online' }, { path: 'w', property: 'outputW' }] },
] as PackageDef['mappings'];

// Kits in the package
const kits = kitsFor(base, 'cctv-pole');
ok(kits.length === 1 && kits[0].id === 'cctv-pole', 'the CCTV pole kit fits a pole', kits.map((k) => k.id));
ok(kitsFor(base, 'haul-truck').some((k) => k.id === 'mobile-equipment') && kitsFor(base, 'excavator').some((k) => k.id === 'mobile-equipment'), 'the mobile equipment kit fits trucks (by interface) and excavators');
ok(!kitsFor(base, 'crusher').length, 'no kit for a crusher');

// Register a pole with its kit, as the Register panel does
const draft = structuredClone(base);
registerWithKit(draft, kits[0], { id: 'CP-01', type: 'cctv-pole', name: 'Pole 1' }, Object.fromEntries(kits[0].parts.map((p) => [p.slot, { id: `CP-01-${p.slot.toUpperCase()}` }])));
ok(draft.objects?.length === 7, 'pole and its 6 parts registered', draft.objects?.map((o) => o.id));
const changes = diff(base, draft);
ok(changes.filter((c) => c.area === 'Object' && c.kind === 'added').length === 7, 'the draft lists 7 added objects', changes);
let issues = validate(draft, { functionIds: [] }).filter((i) => i.where.startsWith('Object'));
ok(issues.some((i) => i.message.startsWith('Not complete') && i.where.includes('CP-01-ROUTER')), 'publish check: router serial not set', issues);
ok(!issues.some((i) => i.level === 'error'), 'no register errors', issues);

// Fill in identifiers
const set = (id: string, a: Record<string, unknown>) => {
  const o = draft.objects!.find((x) => x.id === id)!;
  o.attributes = { ...(o.attributes ?? {}), ...a };
};
set('CP-01', { zone: 'Pit north' });
set('CP-01-ROUTER', { serial: 'RUT-9001' });
set('CP-01-CAMERA', { serial: 'CAM-9001' });
set('CP-01-INVERTER', { serial: 'INV-9001' });
set('CP-01-BATTERY', { capacityKwh: 10 });
set('CP-01-SOLAR', { ratedKw: 2 });
issues = validate(draft, { functionIds: [] }).filter((i) => i.where.startsWith('Object'));
ok(!issues.length, 'complete: no register warnings left', issues);
set('CP-01-INVERTER', { serial: 'rut-9001 ' });
ok(validate(draft, { functionIds: [] }).some((i) => i.level === 'error' && i.message.includes('share the identifier')), 'a shared identifier (any case) is an error');
set('CP-01-INVERTER', { serial: 'INV-9001' });

// Parts tree
const rel = new Relations(draft);
const tree = partTree(rel, 'CP-01');
ok(tree.length === 6 && flatParts(tree).every((n) => n.how === 'installed-in'), 'six parts under the pole', tree.map((n) => n.id));

// Publish to a running twin and feed it
const p = new Platform({ seed: base, storage: new MemoryRegistryStorage(), connectors: [feed], functions: {} as never, actor: 'test' });
p.registry.publish(draft, 'pole', 'test');
const t = draft.objectTypes.find((x) => x.id === 'cctv-pole')!;
const watch = ['CP-01', ...flatParts(tree).map((n) => n.id)];
let r = buildReport(p, 'ws', 'test', watch);
let line = readyLine(draft, t, 'CP-01', r.objects, rel, true, Date.now());
ok(line.text.startsWith('Attributes 2/2'), 'pole attributes complete', line);
ok(line.parts?.text === 'Parts 0/6 up · 6 with no data yet', 'no part has data yet', line.parts);

send('router', { serial: 'RUT-9001', online: true, rssi: -71 });
send('inverter', { serial: 'inv-9001', online: true, w: 180 });
send('camera', { serial: 'CAM-9001', online: false });
for (let i = 0; i < 3; i++) p.tick(0.1);
r = buildReport(p, 'ws', 'test', watch);
ok(r.objects?.['CP-01-ROUTER']?.props.signalDbm === -71, 'router reading lands on the router by its serial', r.objects?.['CP-01-ROUTER']);
ok(r.objects?.['CP-01-INVERTER']?.health === 'up', 'inverter found by its serial in another case, and up', r.objects?.['CP-01-INVERTER']);
ok(r.objects?.['CP-01-CAMERA']?.health === 'down', 'camera down', r.objects?.['CP-01-CAMERA']);
line = readyLine(draft, t, 'CP-01', r.objects, rel, true, Date.now());
ok(line.parts?.text.startsWith('Parts 2/6 up · Pole 1 camera down'), 'readiness counts parts and names the one down', line.parts);
ok(line.parts?.tone === 'alarm', 'a part down makes it red');

// Root cause through the data path: router down → camera down because of the router
send('router', { serial: 'RUT-9001', online: false, rssi: -120 });
for (let i = 0; i < 3; i++) p.tick(0.1);
r = buildReport(p, 'ws', 'test', watch);
line = readyLine(draft, t, 'CP-01', r.objects, rel, true, Date.now());
ok(/Pole 1 camera down, caused by Pole 1 router/.test(line.parts?.text ?? ''), 'the camera is down because of the router', line.parts);

// Not live: no claim about parts
line = readyLine(draft, t, 'CP-01', undefined, rel, false, Date.now());
ok(line.parts?.text.includes('open Vision') && line.tone === 'off', 'Vision closed: says so', line);

// Removal keeps the parts, no longer fitted
const d2 = structuredClone(draft);
unregister(d2, 'CP-01');
ok(d2.objects!.length === 6 && d2.objects!.every((o) => !(o.links ?? []).some((l) => l.to === 'CP-01')), 'removing the pole keeps its parts, unfitted', d2.objects);

// The wizard's kit: a truck with its tracker's IMEI; tracker data lands on the tracker by IMEI.
const d3 = structuredClone(base);
const mk = kitsFor(d3, 'haul-truck')[0];
registerWithKit(d3, mk, { id: 'HT-77', type: 'haul-truck', name: 'Truck 77', attributes: { model: 'HD785', capacity: 91 } }, { tracker: { id: 'HT-77-TRACKER', attributes: { imei: '352094000000777' } }, router: { id: 'HT-77-ROUTER' } });
ok(d3.objects?.find((o) => o.id === 'HT-77-TRACKER')?.attributes?.imei === '352094000000777', 'kit part keeps its identifier');
ok(d3.objects?.find((o) => o.id === 'HT-77')?.attributes?.capacity === 91, 'host keeps its attributes');
d3.mappings.push({ id: 'trk', label: 'Trackers', source: 'feeds', stream: 'tracker', objectType: 'gps-tracker', key: { from: 'identity', path: 'imei' }, mode: 'upsert', fields: [{ path: 'gsm', property: 'gsmSignal' }, { path: 'online', property: 'online' }] } as PackageDef['mappings'][number]);
const p3 = new Platform({ seed: base, storage: new MemoryRegistryStorage(), connectors: [feed], functions: {} as never, actor: 'test' });
p3.registry.publish(d3, 'truck', 'test');
send('tracker', { imei: '352094000000777', gsm: 64, online: true });
for (let i = 0; i < 3; i++) p3.tick(0.1);
const r3 = buildReport(p3, 'ws', 'test', ['HT-77-TRACKER']);
ok(r3.objects?.['HT-77-TRACKER']?.props.gsmSignal === 64, 'tracker data lands on the kit part by its IMEI', r3.objects?.['HT-77-TRACKER']);

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
