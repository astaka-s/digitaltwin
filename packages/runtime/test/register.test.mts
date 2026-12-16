/**
 * Object register and property kinds: registered objects exist before their
 * data with their attributes, each property keeps when it was last set, the
 * kinds follow the owner when not given, readiness counts attributes set,
 * telemetry live and calculated values, and watched objects are reported.
 * Run: node --import tsx packages/runtime/test/register.test.mts
 */
import type { ConnectorManifest, PackageDef } from '@platform/contracts';
import { buildReport, MemoryRegistryStorage, Platform, propertyKind, readiness, telemetryState, type Connector } from '@platform/runtime';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};

let sending = false;
let temp = 40;
const probe: Connector = {
  manifest: { id: 'probe', label: 'Probe', kind: 'simulator', settings: [], streams: [] } as unknown as ConnectorManifest,
  start(ctx) {
    const send = () => sending && ctx.emit({ source: ctx.source.id, type: 'reading', subject: 'SP-N-T02', time: Date.now(), data: { sensorId: 'SP-N-T02', tempC: (temp += 0.5) } });
    return { tick: send, stop() {} };
  },
};

const def: PackageDef = {
  id: 'test',
  name: 'Test',
  version: '1',
  interfaces: [],
  linkTypes: [],
  actionTypes: [],
  rules: [],
  kpis: [],
  objectTypes: [
    {
      id: 'temp-probe',
      label: 'Temperature probe',
      plural: 'Temperature probes',
      titleTemplate: '{name}',
      properties: [
        { id: 'name', label: 'Name', type: 'string', systemOfRecord: 'person' },
        { id: 'serial', label: 'Serial', type: 'string', kind: 'attribute' },
        { id: 'depthM', label: 'Depth', type: 'number', unit: 'm', systemOfRecord: 'static' },
        { id: 'note', label: 'Note', type: 'string', kind: 'attribute', optional: true },
        { id: 'tempC', label: 'Temperature', type: 'number', unit: '°C', systemOfRecord: 'sensor', expectEverySec: 2 },
        { id: 'battery', label: 'Battery', type: 'number', unit: '%' },
        { id: 'hot', label: 'Hot', type: 'boolean', derive: 'probe.hot' },
      ],
    },
  ],
  sources: [{ id: 'probes', label: 'Probes', connector: 'probe', settings: {}, streams: [], enabled: true }],
  mappings: [
    {
      id: 'probes.reading.temp-probe',
      label: 'Probe readings',
      source: 'probes',
      stream: 'reading',
      objectType: 'temp-probe',
      key: { from: 'fixed', id: 'temp_stockpile_north' },
      filter: "subject == 'SP-N-T02'",
      mode: 'upsert',
      fields: [{ path: 'tempC', property: 'tempC' }],
    },
  ],
  objects: [{ id: 'temp_stockpile_north', type: 'temp-probe', name: 'North stockpile probe', attributes: { serial: 'TP-0042', depthM: 3 } }],
} as unknown as PackageDef;

const functions = { 'probe.hot': (o: { props: Record<string, unknown> }) => (typeof o.props.tempC === 'number' ? o.props.tempC > 60 : undefined) };
const p = new Platform({ seed: def, storage: new MemoryRegistryStorage(), connectors: [probe], functions: functions as never, actor: 'test' });
const run = () => {
  p.tick(0.1);
  p.objects.flush();
};
run();

// Kinds
const t = p.registry.objectType('temp-probe')!;
const kind = (id: string) => propertyKind(t.properties.find((x) => x.id === id)!);
ok(kind('name') === 'attribute' && kind('serial') === 'attribute' && kind('depthM') === 'attribute', 'person, static and explicit properties are attributes');
ok(kind('tempC') === 'telemetry' && kind('battery') === 'telemetry', 'sensor-owned and unowned properties are telemetry');
ok(kind('hot') === 'calculated', 'derived properties are calculated');

// Register: the object exists before its data, with its attributes
const o = p.get('temp_stockpile_north');
ok(o && o.type === 'temp-probe', 'registered object exists before any data', o);
ok(o?.props.name === 'North stockpile probe' && o?.props.serial === 'TP-0042' && o?.props.depthM === 3, 'it carries its name and attributes', o?.props);
ok(o?.updatedAt === 0, 'setting fixed details is not a reading (no last change yet)', o?.updatedAt);
let r = readiness(def, t, o!.props, o!.propsAt ?? {}, {});
ok(r.attributes.set === 3 && r.attributes.of === 3, 'attributes 3/3 (optional note not counted)', r);
ok(r.telemetry.of === 1 && r.telemetry.live === 0, 'telemetry: 1 bound (tempC), not live yet; battery unbound is not counted', r);
ok(!r.ready, 'not ready before its first reading');

// Data arrives: telemetry becomes live, the time is per property
sending = true;
run();
const o2 = p.get('temp_stockpile_north')!;
ok(typeof o2.props.tempC === 'number' && (o2.propsAt?.tempC ?? 0) > 0, 'tempC arrives with its own time', o2);
ok(o2.updatedAt > 0, 'the object now has a last change');
ok(telemetryState(t.properties.find((x) => x.id === 'tempC')!, o2.propsAt?.tempC, true) === 'live', 'tempC is live');
ok(telemetryState(t.properties.find((x) => x.id === 'tempC')!, Date.now() - 60_000, true) === 'stale', 'tempC every 2 s is stale after a minute');
const calc = { hot: p.read('temp_stockpile_north', 'hot') };
r = readiness(def, t, o2.props, o2.propsAt ?? {}, calc);
ok(r.telemetry.live === 1 && r.calculated.ok === 1 && r.ready, 'ready: attributes set, telemetry live, calculated computing', r);

// Watched objects in the report
const rep = buildReport(p, 'test', 'test', ['temp_stockpile_north', 'nobody']);
const w = rep.objects?.temp_stockpile_north;
ok(w && w.props.serial === 'TP-0042' && typeof w.propsAt.tempC === 'number' && w.calc.hot === false, 'watched object reported with values, times and calculated values', w);
ok(!rep.objects?.nobody, 'unknown ids are left out');
ok(!buildReport(p, 'test', 'test').objects, 'nothing watched: no objects in the report');

// A new version changes an attribute; a version without the object removes it
const v2 = structuredClone(def);
v2.objects![0].attributes!.serial = 'TP-0099';
p.registry.publish(v2, 'serial', 'test');
run();
ok(p.get('temp_stockpile_north')?.props.serial === 'TP-0099' && typeof p.get('temp_stockpile_north')?.props.tempC === 'number', 'a published register change updates the attribute and keeps the readings');
const v3 = structuredClone(v2);
v3.objects = [];
v3.mappings = [];
p.registry.publish(v3, 'remove', 'test');
run();
ok(!p.get('temp_stockpile_north'), 'taken out of the register (and no longer fed): the object goes');

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
