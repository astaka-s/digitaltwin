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

await sb.close();
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
