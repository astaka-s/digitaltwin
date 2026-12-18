/**
 * Sources for machines and their parts (part 5): the machine maker's cloud
 * over ISO 15143-3 against a local stand-in API, its setup in the draft,
 * and its reports landing on registered machines by PIN.
 * Run: node --import tsx apps/studio/test/machine-sources.test.mts
 */
import type { ConnectorManifest, Envelope, PackageDef } from '@platform/contracts';
import { buildReport, MemoryRegistryStorage, Platform, type Connector } from '@platform/runtime';
import { coalMining } from '@platform/coal-mining';
import { aempConnector, aempKitBlocked, aempReadiness, applyAempKit, defaultMachineTypes, AEMP_SOURCE, fleetUrl, machineTypes, parseFleet, readFleet } from '@platform/connectors';
import { kitsFor, registerWithKit } from '../src/lib/register';
import { diff, validate } from '../src/lib/model';
import { SANDBOX_MACHINES, startAempSandbox } from '../../../scripts/aemp-sandbox.mts';
import { startMiniBroker } from '../../../scripts/mini-broker.mts';
import { answerRequests, SIM_ROUTERS } from '../../../scripts/demo-teltonika-routers.mts';
import { applyRouterKit, routerKitBlocked, routerReadiness, routerTypes, RouterPoller, ROUTER_SOURCE, teltonikaConnector } from '@platform/connectors';
import mqtt from 'mqtt';
import ModbusRTU from 'modbus-serial';
import { applyPowerKit, poweredPoles, powerKitBlocked, powerParts, powerSourceId, POWER_PROFILES, type PowerKitOptions } from '@platform/connectors';
import { modbusConnector } from '../../../agent/src/connectors/modbus';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};

// ── parsing the standard's JSON ──
{
  const at = '2026-12-18T09:59:00Z';
  const page = parseFleet({
    Links: [{ rel: 'self', href: 'https://x/Fleet/1' }, { rel: 'next', href: 'https://x/Fleet/2' }],
    version: 1,
    snapshotTime: '2026-12-18T10:00:00Z',
    Equipment: [
      {
        EquipmentHeader: { OEMName: 'CAT', Model: '336', EquipmentID: 'Excavator 7', SerialNumber: 'SN0001', PIN: 'ABC123' },
        Location: { datetime: at, Latitude: -0.5, Longitude: 117.1, Altitude: 10, AltitudeUnits: 'metre' },
        CumulativeOperatingHours: { datetime: at, Hour: 1234.56 },
        Distance: { datetime: at, OdometerUnits: 'kilometre', Odometer: 5678.9 },
        FuelUsed: { datetime: at, FuelUnits: 'litre', FuelConsumed: 12345 },
        FuelRemaining: { datetime: '2026-12-18T09:58:00Z', Percent: 64.5 },
        DEFRemaining: { datetime: at, Percent: 80 },
        EngineStatus: { datetime: at, EngineNumber: 'E-1', Running: true },
        CumulativePayloadTotals: { datetime: '2026-12-18T10:01:00Z', PayloadUnits: 'kilogram', Payload: 123456 },
      },
      // lower-case keys, gallons and miles, no PIN
      { equipmentHeader: { oemName: 'Deere', serialNumber: 'D-77' }, distance: { odometerUnits: 'mile', odometer: 100 }, fuelUsed: { fuelUnits: 'gallon', fuelConsumed: 10 } },
      { EquipmentHeader: { OEMName: 'Nobody' } },
    ],
  });
  const [a, b] = page.machines;
  ok(page.machines.length === 2, 'machines without an identifier are left out', page.machines);
  ok(a.ident === 'ABC123' && a.serialNumber === 'SN0001' && a.oem === 'CAT' && a.model === '336', 'known by PIN, serial kept', a);
  ok(a.engineHours === 1234.6 && a.fuelUsedL === 12345 && a.fuelPct === 64.5 && a.defPct === 80 && a.odometerKm === 5678.9 && a.engineRunning === true, 'hours, fuel, DEF, odometer, engine', a);
  ok(a.lat === -0.5 && a.lon === 117.1 && a.payloadTotalT === 123.5, 'position; payload in tonnes', a);
  ok(a.reportedAt === '2026-12-18T10:01:00Z', 'the newest time of any element', a.reportedAt);
  ok(b.ident === 'D-77' && b.odometerKm === 160.9 && b.fuelUsedL === 37.9, 'case-blind; miles and gallons converted', b);
  ok(page.next === 'https://x/Fleet/2', 'the next page from the links');
  ok(parseFleet({ Equipment: [{ EquipmentHeader: { PIN: 'P1', SerialNumber: 'S1' } }] }, 'serial').machines[0].ident === 'S1', 'or known by serial number');
  let err = '';
  try {
    parseFleet({ foo: 1 });
  } catch (e) {
    err = (e as Error).message;
  }
  ok(/no Equipment list/.test(err), 'not a fleet: says so', err);
  ok(fleetUrl('https://api.x.com/15143/-3/') === 'https://api.x.com/15143/-3/Fleet/1' && fleetUrl('https://a/Fleet') === 'https://a/Fleet/1' && fleetUrl('https://a/Fleet/3') === 'https://a/Fleet/3', 'the fleet address from the base');
}

// ── the stand-in API: OAuth, pages ──
const sb = await startAempSandbox();
const settings = { url: sb.url, auth: 'oauth', tokenUrl: sb.tokenUrl, clientId: 'demo', clientSecret: 'demo-secret', match: 'pin' };
{
  const r = await readFleet(settings);
  ok(r.machines.length === 4 && r.pages === 2, 'all machines over two pages', { n: r.machines.length, pages: r.pages });
  ok(sb.requests.filter((x) => x === 'POST /oauth/token').length === 1, 'one token for both pages', sb.requests);
  await readFleet(settings);
  ok(sb.requests.filter((x) => x === 'POST /oauth/token').length === 1, 'the token is kept until it expires');
  const t = await aempConnector.test!(settings, { secret: () => undefined, file: () => undefined });
  ok(t.ok && /4 machines, e\.g\. Komatsu PC2000-11 KMTPC200EX0001/.test(t.message ?? ''), 'test: signed in, machines named', t);
  const bad = await aempConnector.test!({ ...settings, clientId: 'other' }, { secret: () => undefined, file: () => undefined });
  ok(!bad.ok && /refused the client id or secret/.test(bad.message ?? ''), 'wrong secret: says so', bad);
  const wrong = await aempConnector.test!({ ...settings, url: sb.url.replace('/15143/-3', '/nope') }, { secret: () => undefined, file: () => undefined });
  ok(!wrong.ok && /404/.test(wrong.message ?? ''), 'wrong address: says so', wrong);
  const d = await aempConnector.discover!(settings, { secret: () => undefined, file: () => undefined });
  ok(d.streams[0].fields.some((f) => f.path === 'engineHours') && d.samples.length === 4, 'discover: the machine stream and samples', d.streams[0].fields.map((f) => f.path));
  // the connector emits one record per machine, and API health
  const got: Envelope[] = [];
  const inst = aempConnector.start({ source: { id: 'mc', label: '', connector: 'iso15143', settings, streams: [], enabled: true }, settings, env: { secret: () => undefined, file: () => undefined }, emit: (e) => got.push(e), error: () => {}, recovered: () => {} });
  for (let i = 0; i < 40 && got.length < 5; i++) await new Promise((r) => setTimeout(r, 25));
  inst.stop();
  ok(got.filter((e) => e.type === 'equipment').length === 4 && got.some((e) => e.type === 'health' && e.data.online === true && e.data.machines === 4), 'records per machine and API health', got.map((e) => `${e.type}:${e.subject ?? ''}`));
  ok(got.find((e) => e.subject === 'CAT0793FHT0004')?.data.fuelPct === 13, 'each record names its machine');
}

// ── setup in the draft ──
const base: PackageDef = { ...structuredClone(coalMining), mappings: [], cameras: [], vaEngines: [] };
const types = machineTypes(base).map((t) => t.id);
ok(types.includes('excavator') && types.includes('haul-truck') && types.includes('wheel-loader') && !types.includes('crusher') && !types.includes('engine-telematics'), 'machine kinds: those the equipment kit fits', types);
const dflt = defaultMachineTypes(base);
ok(dflt.includes('excavator') && dflt.includes('haul-truck') && !dflt.includes('barge') && !dflt.includes('tug'), 'ticked to start: machines, not vessels', dflt);
const opts = { settings, types: ['excavator', 'haul-truck'], usePosition: false, rules: { 'oem-low-def': false } };
ok(aempKitBlocked(base, { ...opts, settings: {} }) && aempKitBlocked(base, { ...opts, types: [] }) && !aempKitBlocked(base, opts), 'needs an address and a kind of machine');
const { def: applied, changes } = applyAempKit(base, opts);
ok(applied.sources.some((s) => s.id === AEMP_SOURCE && s.connector === 'iso15143' && s.runsOn === 'agent'), 'the source, read by a site agent');
const ex = applied.objectTypes.find((t) => t.id === 'excavator')!;
ok(ex.interfaces?.includes('oem-telematics') && ex.properties.some((p) => p.id === 'engineHours') && ex.properties.some((p) => p.id === 'defLevelPct'), 'excavators get the maker’s values', ex.interfaces);
ok(!applied.objectTypes.find((t) => t.id === 'wheel-loader')!.properties.some((p) => p.id === 'engineHours'), 'kinds not chosen are left alone');
ok(applied.rules?.find((r) => r.id === 'oem-low-def')?.enabled === false && applied.rules?.find((r) => r.id === 'oem-low-fuel')?.enabled === true, 'alerts as chosen');
ok(changes.length >= 4 && /Haul trucks, Excavators/.test(changes.join('|')), 'changes in plain words', changes);
const errors = validate(applied, { functionIds: [] }).filter((i) => i.level === 'error' && !/function|provides/i.test(i.message));
ok(!errors.length, 'the definition stays valid', errors);
ok(diff(base, applied).some((c) => c.area === 'Source' && c.kind === 'added'), 'the draft lists it');
const again = applyAempKit(applied, opts);
ok(again.def.sources.filter((s) => s.id === AEMP_SOURCE).length === 1 && again.def.mappings.length === applied.mappings.length && again.def.rules?.length === applied.rules?.length, 'applying again updates, never doubles');

// ── reports land on registered machines ──
{
  const d = structuredClone(applied);
  const kit = kitsFor(d, 'excavator')[0];
  registerWithKit(d, kit, { id: 'EX-01', type: 'excavator', name: 'Excavator 1' }, { tracker: { id: 'EX-01-TRK' }, router: { id: 'EX-01-RTR' }, engine: { id: 'EX-01-ENG', attributes: { machineSerial: SANDBOX_MACHINES[0].pin } } });
  registerWithKit(d, kitsFor(d, 'haul-truck')[0], { id: 'HT-04', type: 'haul-truck', name: 'Truck 4' }, { tracker: { id: 'HT-04-TRK' }, router: { id: 'HT-04-RTR' }, engine: { id: 'HT-04-ENG' } });
  const ready = aempReadiness(d, opts.types);
  ok(ready.ready.join() === 'EX-01' && ready.noIdent.join() === 'HT-04', 'readiness: EX-01 has its PIN, HT-04 not yet', ready);

  // Feed the connector's records through the runtime (the source swapped for a hand feed).
  const queue: Envelope[] = [];
  const feed: Connector = { manifest: { id: 'feed' } as unknown as ConnectorManifest, start: (ctx) => ({ tick: () => queue.splice(0).forEach((e) => ctx.emit({ ...e, source: ctx.source.id })), stop() {} }) };
  d.sources = [{ id: 'feeds', label: 'Feeds', connector: 'feed', settings: {}, streams: [], enabled: true }];
  d.mappings = d.mappings.map((m) => (m.source === AEMP_SOURCE ? { ...m, source: 'feeds' } : m));
  const p = new Platform({ seed: { ...base, sources: d.sources }, storage: new MemoryRegistryStorage(), connectors: [feed], functions: {} as never, actor: 'test' });
  p.registry.publish(d, 'maker cloud', 'test');
  const { machines } = await readFleet(settings);
  for (const m of machines) queue.push({ source: 'feeds', type: 'equipment', subject: m.ident, time: Date.now(), data: { ...m } } as Envelope);
  for (let i = 0; i < 3; i++) p.tick(0.1);
  const r = buildReport(p, 'ws', 'test', ['EX-01', 'EX-01-ENG']);
  const exo = r.objects?.['EX-01'];
  ok(typeof exo?.props.engineHours === 'number' && exo.props.engineHours >= 18234.5 && exo.props.fuelLevelPct === 62, 'EX-01 gets its engine hours and fuel from the maker, by PIN', exo?.props);
  ok(exo?.props.oemReportedAt !== undefined, 'and when the maker reported it');
  const eng = r.objects?.['EX-01-ENG'];
  ok(eng?.props.online === true && eng.props.maker === 'Komatsu' && eng.props.lastReport !== undefined, 'its engine telematics part is online, maker and last report set', eng?.props);
  // a stale report: the part goes offline
  queue.push({ source: 'feeds', type: 'equipment', subject: machines[0].ident, time: Date.now(), data: { ...machines[0], reportedAt: '2026-01-01T00:00:00Z' } } as Envelope);
  for (let i = 0; i < 3; i++) p.tick(0.1);
  const r2 = buildReport(p, 'ws', 'test', ['EX-01-ENG']);
  ok(r2.objects?.['EX-01-ENG']?.props.online === false, 'not reported for a day: the part is offline', r2.objects?.['EX-01-ENG']?.props);
}

// ── Teltonika routers: the poll logic ──
{
  const pl = new RouterPoller('site/router/', 2, ['9999']);
  ok(pl.prefix === 'site/router' && pl.topics[0] === 'site/router/#', 'prefix trimmed, one subscription');
  ok(pl.requests().map((r) => r.payload).join() === 'id,signal,temperature,operator,network,connection,wan,uptime,name' && pl.requests().every((r) => r.topic === 'site/router/get'), 'asks for everything on <prefix>/get');
  pl.onMessage('site/router/id', '1110000001');
  pl.onMessage('site/router/1110000001/signal', '-71');
  pl.onMessage('site/router/1110000001/temperature', '387');
  pl.onMessage('site/router/1110000001/uptime', '90000');
  pl.onMessage('site/router/1110000001/connection', '4G (LTE)');
  ok(pl.onMessage('site/router/get', 'signal') === undefined && pl.onMessage('other/x/signal', '1') === undefined, 'its own requests and other topics are ignored');
  let recs = pl.endPoll();
  const a = recs.find((r) => r.serial === '1110000001')!;
  ok(a.online && a.signalDbm === -71 && a.temperatureC === 38.7 && a.uptimeH === 25 && a.connection === '4G (LTE)', 'answers become values (tenths of a degree, hours)', a);
  ok(recs.find((r) => r.serial === '9999')?.online === false, 'a known router that never answered is offline');
  recs = pl.endPoll();
  ok(recs.find((r) => r.serial === '1110000001')?.online === true, 'one silent poll: still online');
  recs = pl.endPoll();
  ok(recs.find((r) => r.serial === '1110000001')?.online === false && recs.find((r) => r.serial === '1110000001')?.signalDbm === -71, 'two silent polls: offline, last values kept');
  ok(new RouterPoller('router').onMessage('router/1110000001/temperature', '41') !== undefined, 'a router can be first heard on any parameter');
}

// ── Teltonika routers over a real MQTT broker, answered by the simulator ──
{
  const broker = await startMiniBroker();
  const sim = mqtt.connect(broker.url, { clientId: 'sim' });
  await new Promise((r) => sim.once('connect', r));
  answerRequests(sim, 'twin/router', SIM_ROUTERS.slice(0, 2));
  await new Promise((r) => setTimeout(r, 100));
  const st = { url: broker.url, prefix: 'twin/router', pollSeconds: 10, offlineAfter: 2, serials: '1110000003' };
  const env = { secret: () => undefined, file: () => undefined };
  const t = await teltonikaConnector.test!(st, env);
  ok(t.ok && /2 routers answered: 1110000001 \(-\d+ dBm\), 1110000002/.test(t.message ?? ''), 'test: the routers that answered, with signal', t);
  const none = await teltonikaConnector.test!({ ...st, prefix: 'nobody/here' }, env);
  ok(!none.ok && /no router answered/.test(none.message ?? ''), 'wrong prefix: says what to check', none);
  const got: Envelope[] = [];
  const inst = teltonikaConnector.start({ source: { id: 'rh', label: '', connector: 'teltonika-mqtt', settings: st, streams: [], enabled: true }, settings: st, env, emit: (e) => got.push(e), error: () => {}, recovered: () => {} });
  for (let i = 0; i < 80 && got.length < 3; i++) await new Promise((r) => setTimeout(r, 100));
  inst.stop();
  const by = (s: string) => got.find((e) => e.subject === s)?.data;
  ok(by('1110000001')?.online === true && typeof by('1110000001')?.signalDbm === 'number' && by('1110000002')?.connection === '3G (WCDMA)', 'one record per router that answered', got.map((e) => e.subject));
  ok(by('1110000003')?.online === false, 'a listed router that is silent shows offline');
  sim.end(true);
  await broker.close();
}

// ── router setup in the draft, and answers landing on registered routers ──
{
  ok(routerTypes(base)[0]?.id === 'cell-router', 'the package router is the default kind');
  const ro = { settings: { url: 'wss://broker.example:8884/mqtt', prefix: 'router' }, type: 'cell-router', rules: { 'router-weak-signal': false } };
  ok(!routerKitBlocked(base, ro) && /wss/.test(routerKitBlocked(base, { ...ro, settings: { url: 'mqtt://x' } }) ?? '') && !routerKitBlocked(base, { ...ro, agentId: 'a1', settings: { url: 'mqtt://x' } }), 'browser needs wss; an agent can use mqtt://');
  const { def: rd, changes: rc } = applyRouterKit(base, ro);
  const src = rd.sources.find((s) => s.id === ROUTER_SOURCE);
  ok(src?.runsOn === 'browser' && src.connector === 'teltonika-mqtt', 'runs in the browser without an agent', src);
  ok(applyRouterKit(base, { ...ro, agentId: 'a1' }).def.sources.find((s) => s.id === ROUTER_SOURCE)?.runsOn === 'agent', 'or on the chosen agent');
  const rt = rd.objectTypes.find((t) => t.id === 'cell-router')!;
  ok(['temperatureC', 'operator', 'connection', 'wanIp', 'uptimeH', 'lastSeen'].every((id) => rt.properties.some((p) => p.id === id)) && rt.properties.filter((p) => p.id === 'online').length === 1, 'routers get the new values, nothing doubled', rt.properties.map((p) => p.id));
  ok(rd.rules?.find((r) => r.id === 'router-weak-signal')?.enabled === false && rd.rules?.find((r) => r.id === 'router-offline')?.objectType === 'cell-router', 'alerts on the router kind, as chosen');
  ok(rc.some((c) => /what depends on it shows it as the cause/.test(c)), 'changes say what it means', rc);
  const errs = validate(rd, { functionIds: [] }).filter((i) => i.level === 'error' && !/function|provides/i.test(i.message));
  ok(!errs.length, 'the definition stays valid', errs);

  // Register a pole with its kit; the router has the first simulated serial.
  const d = structuredClone(rd);
  const kit = kitsFor(d, 'cctv-pole')[0];
  registerWithKit(d, kit, { id: 'CP-01', type: 'cctv-pole', name: 'Pole 1' }, Object.fromEntries(kit.parts.map((x) => [x.slot, { id: `CP-01-${x.slot.toUpperCase()}`, ...(x.slot === 'router' ? { attributes: { serial: '1110000001' } } : x.slot === 'camera' ? { attributes: { serial: 'CAM-1' } } : {}) }])));
  const rr = routerReadiness(d, 'cell-router');
  ok(rr.ready.length === 1 && rr.ready[0].host === 'CP-01' && rr.ready[0].serial === '1110000001', 'readiness: the pole’s router has its serial', rr);
  const queue: Envelope[] = [];
  const feed: Connector = { manifest: { id: 'feed' } as unknown as ConnectorManifest, start: (ctx) => ({ tick: () => queue.splice(0).forEach((e) => ctx.emit({ ...e, source: ctx.source.id })), stop() {} }) };
  d.sources = [{ id: 'feeds', label: 'Feeds', connector: 'feed', settings: {}, streams: [], enabled: true }];
  d.mappings = [
    ...d.mappings.map((m) => (m.source === ROUTER_SOURCE ? { ...m, source: 'feeds' } : m)),
    { id: 'cam', label: 'Cameras', source: 'feeds', stream: 'camera', objectType: 'pole-camera', key: { from: 'identity', path: 'serial' }, mode: 'upsert', fields: [{ path: 'online', property: 'online' }] } as PackageDef['mappings'][number],
  ];
  const p = new Platform({ seed: { ...base, sources: d.sources }, storage: new MemoryRegistryStorage(), connectors: [feed], functions: {} as never, actor: 'test' });
  p.registry.publish(d, 'routers', 'test');
  const send = (type: string, data: Record<string, unknown>) => queue.push({ source: 'feeds', type, subject: String(data.serial), time: Date.now(), data } as Envelope);
  send('routers', { serial: '1110000001', online: true, signalDbm: -71, temperatureC: 41.5, connection: '4G (LTE)', seenAt: new Date().toISOString() });
  send('routers', { serial: '5550000000', online: true, signalDbm: -60 });
  send('camera', { serial: 'CAM-1', online: true });
  for (let i = 0; i < 3; i++) p.tick(0.1);
  let r = buildReport(p, 'ws', 'test', ['CP-01-ROUTER', 'CP-01-CAMERA']);
  ok(r.objects?.['CP-01-ROUTER']?.props.signalDbm === -71 && r.objects?.['CP-01-ROUTER']?.props.connection === '4G (LTE)' && r.objects?.['CP-01-ROUTER']?.health === 'up', 'the pole’s router gets its health by serial', r.objects?.['CP-01-ROUTER']);
  ok(!Object.values(r.objects ?? {}).some((o) => o.props.signalDbm === -60), 'a router not in the register is left aside');
  send('routers', { serial: '1110000001', online: false, signalDbm: -71, seenAt: new Date().toISOString() });
  send('camera', { serial: 'CAM-1', online: false });
  for (let i = 0; i < 3; i++) p.tick(0.1);
  r = buildReport(p, 'ws', 'test', ['CP-01-ROUTER', 'CP-01-CAMERA']);
  ok(r.objects?.['CP-01-ROUTER']?.health === 'down' && (r.objects?.['CP-01-CAMERA']?.cause ?? []).includes('CP-01-ROUTER'), 'router offline: the camera behind it is down because of it', { router: r.objects?.['CP-01-ROUTER']?.health, cam: r.objects?.['CP-01-CAMERA'] });
}

// ── pole power over Modbus through the router ──
{
  // A registered pole with its kit: battery 10 kWh.
  const d0 = structuredClone(base);
  const kit = kitsFor(d0, 'cctv-pole')[0];
  registerWithKit(d0, kit, { id: 'CP-02', type: 'cctv-pole', name: 'Pole 2' }, Object.fromEntries(kit.parts.map((x) => [x.slot, { id: `CP-02-${x.slot.toUpperCase()}`, ...(x.slot === 'battery' ? { attributes: { capacityKwh: 10 } } : {}) }])));
  const poles = poweredPoles(d0);
  ok(poles.length === 1 && poles[0].id === 'CP-02' && poles[0].parts.battery === 'CP-02-BATTERY' && poles[0].parts.solar === 'CP-02-SOLAR' && poles[0].parts.inverter === 'CP-02-INVERTER', 'the pole and its battery, solar array and inverter, from the register', poles);
  const vic = POWER_PROFILES.victron;
  const po: PowerKitOptions = { settings: { profile: 'victron', port: 502, unitId: vic.unitId, registers: vic.registers, pollSeconds: 10 }, agentId: 'a1', poles: [{ poleId: 'CP-02', host: '10.64.12.7' }], rules: {} };
  ok(powerKitBlocked(d0, { ...po, poles: [{ poleId: 'CP-02', host: '' }] }) && powerKitBlocked(d0, { ...po, poles: [{ poleId: 'CP-02', host: 'bad host!' }] }) && !powerKitBlocked(d0, po), 'needs an address per pole');
  ok(/names none/.test(powerKitBlocked(d0, { ...po, settings: { ...po.settings, registers: 'foo = 40001' } }) ?? ''), 'a map without known values is refused');
  const { def: pd, changes: pc } = applyPowerKit(d0, po);
  const src = pd.sources.find((x) => x.id === powerSourceId('CP-02'))!;
  ok(src.connector === 'modbus' && src.runsOn === 'agent' && src.agentId === 'a1' && src.settings.host === '10.64.12.7' && src.settings.unitId === 100 && src.settings.subject === 'CP-02', 'one Modbus source for the pole, on the agent', src.settings);
  ok(pd.mappings.filter((m) => m.source === src.id).map((m) => m.objectType).sort().join() === 'battery,inverter,inverter,solar-array', 'battery, solar, inverter output and controller health', pd.mappings.filter((m) => m.source === src.id).map((m) => m.id));
  ok(pd.objectTypes.find((t) => t.id === 'battery')!.properties.some((p) => p.id === 'autonomyH') && pd.objectTypes.find((t) => t.id === 'inverter')!.properties.filter((p) => p.id === 'online').length === 1, 'the battery gets how long it lasts; nothing doubled');
  ok(pc.some((c) => /10\.64\.12\.7:502, unit 100/.test(c)), 'changes name the address', pc);
  const errs = validate(pd, { functionIds: [] }).filter((i) => i.level === 'error' && !/function|provides/i.test(i.message));
  ok(errs.length === 1 && /agent "a1", which does not exist/.test(errs[0].message), 'valid, except the made-up agent (Check names it)', errs);
  const removed = applyPowerKit(pd, { ...po, poles: [{ poleId: 'CP-02', host: '' }] });
  ok(!removed.def.sources.some((x) => x.id === src.id) && !removed.def.mappings.some((m) => m.source === src.id), 'clearing the address takes the pole’s source away');

  // A stand-in Victron GX: system values at unit 100.
  const regs: Record<number, number> = { 840: 512, 841: 0xffff - 52 + 1, 842: -266 & 0xffff, 843: 64, 817: 46, 850: 0 };
  const port = 15000 + Math.floor(Math.random() * 2000);
  const server = new ModbusRTU.ServerTCP({ getHoldingRegister: (a: number) => regs[a] ?? 0, getInputRegister: () => 0, getCoil: () => false, getDiscreteInput: () => false, setRegister: () => {}, setCoil: () => {} }, { host: '127.0.0.1', port, unitID: 100 });
  await new Promise((r) => setTimeout(r, 200));
  const st = { ...src.settings, host: '127.0.0.1', port, pollSeconds: 0.5 };
  const env = { secret: () => undefined, file: () => undefined };
  const t = await modbusConnector.test!(st, env);
  ok(t.ok, 'the agent’s Modbus reader reads the Victron map', t);
  const got: Envelope[] = [];
  const inst = modbusConnector.start({ source: { ...src, settings: st }, settings: st, env, emit: (e) => got.push(e), error: () => {}, recovered: () => {} });
  for (let i = 0; i < 40 && !got.some((e) => e.type === 'registers'); i++) await new Promise((r) => setTimeout(r, 100));
  inst.stop();
  await new Promise<void>((r) => server.close(() => r()));
  const rec = got.find((e) => e.type === 'registers')?.data;
  ok(rec?.batteryV === 51.2 && rec?.batteryA === -5.2 && rec?.batteryW === -266 && rec?.batterySoc === 64 && rec?.loadW === 46 && rec?.solarW === 0, 'volts ×0.1, signed current and power, charge, load, solar', rec);

  // …through the pipelines onto the pole's parts.
  const queue: Envelope[] = [];
  const feed: Connector = { manifest: { id: 'feed' } as unknown as ConnectorManifest, start: (ctx) => ({ tick: () => queue.splice(0).forEach((e) => ctx.emit({ ...e, source: ctx.source.id })), stop() {} }) };
  const d = structuredClone(pd);
  d.sources = [{ id: 'feeds', label: 'Feeds', connector: 'feed', settings: {}, streams: [], enabled: true }];
  d.mappings = d.mappings.map((m) => (m.source === src.id ? { ...m, source: 'feeds' } : m));
  const p = new Platform({ seed: { ...base, sources: d.sources }, storage: new MemoryRegistryStorage(), connectors: [feed], functions: {} as never, actor: 'test' });
  p.registry.publish(d, 'pole power', 'test');
  queue.push({ source: 'feeds', type: 'registers', subject: 'CP-02', time: Date.now(), data: rec ?? {} } as Envelope);
  queue.push({ source: 'feeds', type: 'health', subject: 'CP-02', time: Date.now(), data: { online: true } } as Envelope);
  for (let i = 0; i < 3; i++) p.tick(0.1);
  const r = buildReport(p, 'ws', 'test', ['CP-02-BATTERY', 'CP-02-SOLAR', 'CP-02-INVERTER']);
  const bat = r.objects?.['CP-02-BATTERY']?.props;
  ok(bat?.socPct === 64 && bat?.voltageV === 51.2 && bat?.chargeW === -266, 'the battery gets its charge, voltage and power', bat);
  ok(bat?.autonomyH === 139.1, 'and lasts 10 kWh × 64 % ÷ 46 W = 139.1 h', bat?.autonomyH);
  ok(r.objects?.['CP-02-SOLAR']?.props.powerW === 0 && r.objects?.['CP-02-INVERTER']?.props.outputW === 46 && r.objects?.['CP-02-INVERTER']?.props.online === true, 'solar at night, inverter output, controller online', { s: r.objects?.['CP-02-SOLAR']?.props, i: r.objects?.['CP-02-INVERTER']?.props });
  ok(Object.keys(powerParts(d, 'CP-02')).length === 3, 'parts found again after publishing');
}

await sb.close();
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
