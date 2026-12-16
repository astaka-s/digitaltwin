/**
 * Relations between objects, on three worked examples:
 *  (a) haul truck HT-01 with a GPS tracker, router, tablet + dispatch app,
 *      engine data from the maker's cloud (ISO 15143-3) by machine serial;
 *  (b) mobile CCTV pole CP-03 with camera, router, antenna, battery,
 *      inverter and solar array (data and power paths);
 *  (c) excavator EX-05 with the same mobile equipment kit and an operator.
 * Checks identity resolution, readings placed on the host (noting the
 * device), parts and roll-up, position from the host, root cause and impact,
 * dated relations (a tracker moved to another truck), and the report.
 * Run: node --import tsx packages/runtime/test/relations.test.mts
 */
import type { ConnectorManifest, Envelope, KitDef, PackageDef, PropertyDef } from '@platform/contracts';
import { buildReport, expandKit, MemoryRegistryStorage, Platform, type Connector } from '@platform/runtime';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 500)}` : ''}`);
  if (!cond) failed++;
};

// A source we feed by hand.
const queue: Envelope[] = [];
const feed: Connector = {
  manifest: { id: 'feed', label: 'Feed', kind: 'simulator', settings: [], streams: [] } as unknown as ConnectorManifest,
  start(ctx) {
    return { tick: () => queue.splice(0).forEach((e) => ctx.emit({ ...e, source: ctx.source.id })), stop() {} };
  },
};
const send = (type: string, data: Record<string, unknown>, subject?: string) => queue.push({ source: 'feeds', type, subject, time: Date.now(), data } as Envelope);

const attr = (id: string, label: string, more: Partial<PropertyDef> = {}): PropertyDef => ({ id, label, type: 'string', kind: 'attribute', ...more });
const tel = (id: string, label: string, type: PropertyDef['type'] = 'number'): PropertyDef => ({ id, label, type, kind: 'telemetry' });
const device = (id: string, label: string, identifier: string, extra: PropertyDef[] = []) => ({
  id,
  label,
  plural: `${label}s`,
  family: 'device' as const,
  titleTemplate: '{name}',
  properties: [attr('name', 'Name'), attr(identifier, identifier.toUpperCase(), { identifier: true }), tel('online', 'Online', 'boolean'), ...extra],
});

const MOBILE: KitDef = {
  id: 'mobile-equipment',
  label: 'Mobile equipment kit',
  appliesTo: ['mobile-equipment'],
  parts: [
    { slot: 'tracker', label: 'GPS tracker', type: 'gps-tracker', required: true },
    { slot: 'router', label: 'Router', type: 'router', required: true },
    { slot: 'tablet', label: 'Tablet', type: 'tablet', links: [{ kind: 'depends-on', to: 'router', medium: 'data', via: 'wifi' }] },
    { slot: 'app', label: 'Dispatch app', type: 'dispatch-app', links: [{ kind: 'runs-on', to: 'tablet' }] },
  ],
};
const POLE: KitDef = {
  id: 'cctv-pole',
  label: 'CCTV pole kit',
  appliesTo: ['cctv-pole'],
  parts: [
    { slot: 'camera', label: 'Camera', type: 'camera', required: true, mount: { x: 1, y: 6 }, links: [{ kind: 'depends-on', to: 'router', medium: 'data', via: 'ethernet' }, { kind: 'depends-on', to: 'inverter', medium: 'power', via: '230 V AC' }] },
    { slot: 'router', label: 'Router', type: 'router', mount: { y: 4 }, links: [{ kind: 'depends-on', to: 'battery', medium: 'power', via: '12 V DC' }] },
    { slot: 'antenna', label: 'Sector antenna', type: 'antenna', mount: { y: 7 } },
    { slot: 'battery', label: 'Battery', type: 'battery', links: [{ kind: 'depends-on', to: 'solar', medium: 'power', via: 'charge controller' }] },
    { slot: 'inverter', label: 'Inverter', type: 'inverter', links: [{ kind: 'depends-on', to: 'battery', medium: 'power', via: '24 V DC' }] },
    { slot: 'solar', label: 'Solar array', type: 'solar-array' },
  ],
};

const ht = expandKit(MOBILE, { id: 'HT-01', type: 'haul-truck', name: 'Haul truck 01', attributes: { pin: 'KMT0HD785X1234' } }, {
  tracker: { id: 'TR-0001', attributes: { imei: '352094000000001' } },
  router: { id: 'RT-0101', attributes: { imei: '861000000000101' } },
  tablet: { id: 'TB-0101', attributes: { serial: 'SM-T1' } },
  app: { id: 'APP-0101', attributes: { appId: 'disp-0101' } },
});
const ex = expandKit(MOBILE, { id: 'EX-05', type: 'excavator', name: 'Excavator 05', attributes: { pin: 'CAT0390FX0005' } }, {
  tracker: { id: 'TR-0005', attributes: { imei: '352094000000005' } },
  router: { id: 'RT-0505', attributes: { imei: '861000000000505' } },
  tablet: { id: 'TB-0505', attributes: { serial: 'SM-T5' } },
  app: { id: 'APP-0505', attributes: { appId: 'disp-0505' } },
});
const cp = expandKit(POLE, { id: 'CP-03', type: 'cctv-pole', name: 'CCTV pole 03' }, {
  camera: { id: 'CAM-31', attributes: { ip: '10.0.7.31' } },
  router: { id: 'RT-0303', attributes: { imei: '861000000000303' } },
  antenna: { id: 'ANT-03', attributes: { azimuth: 120 } },
  battery: { id: 'BAT-03', attributes: { serial: 'BAT-SN-03' } },
  inverter: { id: 'INV-03', attributes: { serial: 'INV-SN-03' } },
  solar: { id: 'SOL-03', attributes: { serial: 'SOL-SN-03' } },
});
const missing = expandKit(POLE, { id: 'CP-09', type: 'cctv-pole' }, { router: { id: 'RT-0909' } });
ok(missing.missing.includes('camera'), 'a kit without a required part says which is missing', missing.missing);

const spare = { id: 'HT-02', type: 'haul-truck', name: 'Haul truck 02', attributes: { pin: 'KMT0HD785X2222' } };
const operator = { id: 'OP-BUDI', type: 'operator', name: 'Budi' };
ex.objects[0].links = [{ kind: 'operated-by', to: 'OP-BUDI', since: '2026-12-01T00:00:00Z' }];

const def = {
  id: 'test',
  name: 'Test',
  version: '1',
  interfaces: [{ id: 'mobile-equipment', label: 'Mobile equipment', properties: ['position', 'speedKmh', 'engineHours'] }],
  linkTypes: [],
  actionTypes: [],
  rules: [],
  kpis: [],
  kits: [MOBILE, POLE],
  objectTypes: [
    ...['haul-truck', 'excavator'].map((id) => ({ id, label: id, plural: id, family: 'asset' as const, interfaces: ['mobile-equipment'], titleTemplate: '{name}', properties: [attr('name', 'Name'), attr('pin', 'Machine serial', { identifier: true }), tel('position', 'Position', 'vec3'), tel('speedKmh', 'Speed'), tel('engineHours', 'Engine hours')] })),
    device('gps-tracker', 'GPS tracker', 'imei', [tel('signal', 'Signal')]),
    device('router', 'Router', 'imei', [tel('rssi', 'Signal')]),
    device('tablet', 'Tablet', 'serial', [tel('battery', 'Battery')]),
    { ...device('dispatch-app', 'Dispatch app', 'appId', [tel('duty', 'Duty', 'string')]), family: 'software' as const },
    device('camera', 'Camera', 'ip'),
    device('antenna', 'Antenna', 'serial', [attr('azimuth', 'Azimuth', { type: 'number' })]),
    device('battery', 'Battery', 'serial', [tel('socPct', 'Charge')]),
    device('inverter', 'Inverter', 'serial'),
    device('solar-array', 'Solar array', 'serial'),
    { id: 'cctv-pole', label: 'CCTV pole', plural: 'CCTV poles', family: 'asset' as const, titleTemplate: '{name}', properties: [attr('name', 'Name')] },
    { id: 'operator', label: 'Operator', plural: 'Operators', family: 'person' as const, titleTemplate: '{name}', properties: [attr('name', 'Name')] },
  ],
  sources: [{ id: 'feeds', label: 'Feeds', connector: 'feed', settings: {}, streams: [], enabled: true }],
  mappings: [
    // About the vehicle: onto the host of the tracker that sent it.
    { id: 'pos', source: 'feeds', stream: 'tracker', objectType: 'mobile-equipment', key: { from: 'identity', path: 'imei' }, onto: 'host', mode: 'patch', fields: [{ path: 'speed', property: 'speedKmh' }] },
    // About the tracker itself.
    { id: 'trk', source: 'feeds', stream: 'tracker', objectType: 'gps-tracker', key: { from: 'identity', path: 'imei' }, mode: 'upsert', fields: [{ path: 'gsm', property: 'signal' }, { path: 'online', property: 'online' }] },
    // Engine data from the maker's cloud, by machine serial.
    { id: 'oem', source: 'feeds', stream: 'aemp', objectType: 'mobile-equipment', key: { from: 'identity', path: 'SerialNumber' }, mode: 'patch', fields: [{ path: 'Hour', property: 'engineHours' }] },
    { id: 'rtr', source: 'feeds', stream: 'router', objectType: 'router', key: { from: 'identity' }, mode: 'upsert', fields: [{ path: 'online', property: 'online' }, { path: 'rssi', property: 'rssi' }] },
    { id: 'tab', source: 'feeds', stream: 'tablet', objectType: 'tablet', key: { from: 'identity', path: 'serial' }, mode: 'upsert', fields: [{ path: 'online', property: 'online' }] },
    { id: 'app', source: 'feeds', stream: 'app', objectType: 'dispatch-app', key: { from: 'identity', path: 'appId' }, mode: 'upsert', fields: [{ path: 'online', property: 'online' }, { path: 'duty', property: 'duty' }] },
    { id: 'cam', source: 'feeds', stream: 'camera', objectType: 'camera', key: { from: 'identity', path: 'ip' }, mode: 'upsert', fields: [{ path: 'online', property: 'online' }] },
    { id: 'bat', source: 'feeds', stream: 'power', objectType: 'battery', key: { from: 'identity', path: 'serial' }, mode: 'upsert', fields: [{ path: 'online', property: 'online' }, { path: 'soc', property: 'socPct' }] },
  ],
  objects: [...ht.objects, ...ex.objects, ...cp.objects, spare, operator, { id: 'TR-LOOSE', type: 'gps-tracker', attributes: { imei: '352094000000999' } }],
  site: { crs: { system: 'local', origin: { lat: 0, lon: 0 } }, assets: [], placements: [], layers: {}, geofences: [], pins: [{ objectId: 'CP-03', type: 'cctv-pole', x: 100, z: 200, heading: 90 }] },
} as unknown as PackageDef;

const p = new Platform({ seed: def, storage: new MemoryRegistryStorage(), connectors: [feed], functions: {} as never, actor: 'test' });
const run = () => {
  p.tick(0.1);
  p.objects.flush();
};
run();
const r = p.relations;

// ── identity
ok(r.identity('352094000000001') === 'TR-0001', 'a tracker IMEI finds its tracker');
ok(r.identity(' kmt0hd785x1234 ') === 'HT-01', 'a machine serial finds its machine (case and spaces ignored)');
ok(r.identity('HT-01') === 'HT-01', 'an object id is an identifier of itself');

// ── (a) haul truck: readings on the machine, noting the device
send('tracker', { imei: '352094000000001', speed: 32, gsm: 21, online: true });
send('aemp', { SerialNumber: 'KMT0HD785X1234', Hour: 12850.5 });
run();
const t1 = p.get('HT-01')!;
ok(t1.props.speedKmh === 32 && t1.propsVia?.speedKmh === 'TR-0001', 'speed from the tracker lands on HT-01, noted as measured by TR-0001', t1);
ok(t1.props.engineHours === 12850.5 && !t1.propsVia?.engineHours, 'engine hours from the maker cloud land on HT-01 by machine serial', t1);
ok(p.get('TR-0001')?.props.signal === 21 && p.get('TR-0001')?.props.speedKmh === undefined, 'the tracker keeps its own signal, not the truck speed');
send('tracker', { imei: '352094000000777', speed: 10 });
send('tracker', { imei: '352094000000999', speed: 10, gsm: 5, online: true });
run();
const st = p.mapping.stats.get('pos')!;
ok(st.noId === 2, 'unknown IMEI and a tracker in no vehicle are not written to any machine', st);
ok(p.mapping.unregistered.get('pos')?.has('352094000000777'), 'the unknown IMEI is listed as not registered');
ok(p.get('TR-LOOSE')?.props.signal === 5, 'the loose tracker still gets its own health');

// ── parts and roll-up
const parts = p.parts('HT-01');
ok(['TR-0001', 'RT-0101', 'TB-0101', 'APP-0101'].every((x) => parts.ids.includes(x)) && parts.ids.length === 4, 'HT-01 parts: tracker, router, tablet, and the dispatch app on the tablet', parts.ids);
ok(r.hostOf('APP-0101') === undefined && r.links('APP-0101', 'runs-on')[0]?.to === 'TB-0101', 'the app runs on the tablet; it is not installed in the truck itself');

// ── (b) CCTV pole: position from the host, root cause, impact
const cam = p.placeOf('CAM-31');
ok(cam && cam.from === 'CP-03' && Math.abs(cam.y - 6) < 1e-9 && Math.abs(cam.x - 101) < 1e-9 && Math.abs(cam.z - 200) < 1e-9, 'the camera stands on the pole: 6 m up, 1 m in front of it (pole facing east)', cam);
const turned = p.relations.placeOf('CAM-31', [{ objectId: 'CP-03', x: 100, z: 200, heading: 0 }]);
ok(turned && Math.abs(turned.x - 100) < 1e-9 && Math.abs(turned.z - 199) < 1e-9, 'pole turned to face north: the camera moves with it to the north side', turned);
ok(p.placeOf('ANT-03')?.y === 7, 'the antenna at 7 m');
send('power', { serial: 'BAT-SN-03', online: false, soc: 3 });
send('router', { online: false }, '861000000000303');
send('camera', { ip: '10.0.7.31', online: false });
run();
ok(p.health('BAT-03') === 'down' && p.health('CAM-31') === 'down', 'battery and camera are down');
ok(JSON.stringify(p.rootCause('CAM-31')) === '["BAT-03"]', 'camera down: root cause is the battery (through the router power path)', p.rootCause('CAM-31'));
const imp = p.impact('BAT-03');
ok(['INV-03', 'RT-0303', 'CAM-31'].every((x) => imp.includes(x)), 'battery down: inverter, router and camera go with it', imp);
ok(p.impact('SOL-03').includes('CAM-31'), 'solar array down would reach the camera too');
const pole = p.parts('CP-03');
ok(pole.parts === 6 && pole.down === 3 && pole.worst === 'down' && pole.downParts.includes('CAM-31'), 'pole roll-up: 6 parts, 3 down', pole);
ok(r.needs('CAM-31', 'power').map((e) => e.to).join() === 'INV-03' && r.needs('CAM-31', 'data').map((e) => e.to).join() === 'RT-0303', 'camera needs the inverter for power and the router for data');

// ── (c) excavator: dispatch app down because the router is
send('router', { online: false, rssi: -120 }, '861000000000505');
send('tablet', { serial: 'SM-T5', online: false });
send('app', { appId: 'disp-0505', online: false, duty: 'Dig block B3' });
run();
ok(JSON.stringify(p.rootCause('APP-0505')) === '["RT-0505"]', 'dispatch app down: cause is the router (app on tablet, tablet on router wifi)', p.rootCause('APP-0505'));
ok(r.links('EX-05', 'operated-by')[0]?.to === 'OP-BUDI', 'EX-05 is operated by Budi');
ok(JSON.stringify(p.rootCause('TB-0101')) === '[]', 'something not down has no root cause');

// ── report: watched objects carry who measured what, and the cause
const rep = buildReport(p, 'test', 'test', ['HT-01', 'CAM-31']);
ok(rep.objects?.['HT-01']?.propsVia?.speedKmh === 'TR-0001', 'report: HT-01 speed measured by TR-0001');
ok(rep.objects?.['CAM-31']?.health === 'down' && rep.objects?.['CAM-31']?.cause?.[0] === 'BAT-03', 'report: camera down, caused by BAT-03', rep.objects?.['CAM-31']);

// ── dated relations: the tracker moves to HT-02
const v2 = structuredClone(def);
const trk = v2.objects!.find((o) => o.id === 'TR-0001')!;
trk.links = [
  { kind: 'installed-in', to: 'HT-01', since: '2026-01-01T00:00:00Z', until: '2026-12-01T00:00:00Z' },
  { kind: 'installed-in', to: 'HT-02', since: '2026-12-01T00:00:00Z' },
];
p.registry.publish(v2, 'tracker moved', 'test');
run();
send('tracker', { imei: '352094000000001', speed: 41 });
run();
ok(p.relations.hostOf('TR-0001') === 'HT-02', 'after the move the tracker is in HT-02');
ok(p.get('HT-02')?.props.speedKmh === 41 && p.get('HT-01')?.props.speedKmh === 32, 'its readings now go to HT-02; HT-01 keeps its last value');
ok(p.relations.history('TR-0001').filter((e) => e.kind === 'installed-in').length === 2, 'the history keeps both installs');

// ── identity conflicts
const v3 = structuredClone(v2);
v3.objects!.push({ id: 'TR-COPY', type: 'gps-tracker', attributes: { imei: '352094000000005' } });
p.registry.publish(v3, 'duplicate imei', 'test');
run();
ok(p.relations.identity('352094000000005') === undefined && p.relations.identityConflicts.some(([k, ids]) => k === '352094000000005' && ids.includes('TR-COPY')), 'two objects with the same IMEI: neither is guessed, the clash is reported', p.relations.identityConflicts);

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
