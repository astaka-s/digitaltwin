/**
 * Driver monitoring kit: apply → publish → the demo feed patches the fleet
 * (driver state, engine data), quality checks drop low-confidence events and
 * skip bad readings, operators appear, rules open alerts and clear them.
 * Run: node --import tsx packages/connectors/test/dms.test.mts
 */
import type { RuleDef } from '@platform/contracts';
import { MemoryRegistryStorage, Platform, RulesEngine, ObjectStore } from '@platform/runtime';
import { applyDmsKit, dmsDemoConnector, dmsKitBlocked, DMS_INTERFACE, DMS_RULES } from '@platform/connectors';
import { coalMining, DEMO_SOURCE, functions } from '@platform/coal-mining';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 500)}` : ''}`);
  if (!cond) failed++;
};
const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;

// ── 1. Rules engine on its own ──
{
  const store = new ObjectStore();
  const rules = new RulesEngine(store);
  const def = structuredClone(coalMining);
  const rule: RuleDef = { id: 'hot', label: 'Engine hot', objectType: 'vehicle', when: 'engineTemp >= 105', forSeconds: 5, severity: 'critical', autoClear: true, enabled: true, message: '{id} at {engineTemp} °C' };
  def.rules = [rule, { ...rule, id: 'bad', when: 'engineTemp >>> 3' }];
  store.upsert('haul-truck', 'HT-01', { engineTemp: 90, zone: 'Pit', position: [1, 2, 3] });
  store.flush();
  rules.load(def);
  ok(rules.stats.get('bad')?.error, 'a rule that does not compile reports why', rules.stats.get('bad'));
  ok(rules.stats.get('hot')?.watching === 1, 'a rule on an interface watches every type that has it', rules.stats.get('hot'));
  store.patch('HT-01', { engineTemp: 107 });
  store.flush();
  const alerts = () => store.list('alert');
  ok(alerts().length === 0, 'nothing before forSeconds');
  skew += 6000;
  rules.tick();
  store.flush();
  ok(alerts().length === 1 && alerts()[0].props.detail === 'HT-01 at 107 °C' && alerts()[0].props.entityId === 'HT-01', 'alert opens after forSeconds, about the object, with the message filled', alerts()[0]?.props);
  store.patch(alerts()[0].id, { status: 'closed', closedBy: 'operator' });
  store.patch('HT-01', { engineTemp: 108 });
  store.flush();
  ok(alerts().length === 1, 'a person closing it does not reopen it while the condition lasts');
  store.patch('HT-01', { engineTemp: 95 });
  store.flush();
  store.patch('HT-01', { engineTemp: 110 });
  store.flush();
  skew += 6000;
  rules.tick();
  store.flush();
  ok(alerts().length === 1, 'a condition flapping within 30 s does not open another alert');
  skew += 31_000;
  store.patch('HT-01', { engineTemp: 95 });
  store.flush();
  store.patch('HT-01', { engineTemp: 111 });
  store.flush();
  skew += 6000;
  rules.tick();
  store.flush();
  const open = alerts().find((a) => a.props.status === 'open');
  ok(alerts().length === 2 && open, 'after 30 s a new episode opens a new alert');
  store.patch('HT-01', { engineTemp: 90 });
  store.flush();
  ok(store.get(open!.id)!.props.status === 'closed' && store.get(open!.id)!.props.closedBy === 'auto', 'the alert clears by itself when the condition ends', store.get(open!.id)?.props);
  ok(rules.stats.get('hot')!.opened === 2 && rules.stats.get('hot')!.cleared === 1, 'counters', rules.stats.get('hot'));
}

// ── 2. The kit ──
const fleet = ['HT-01', 'HT-02', 'HT-03', 'HT-04', 'DT-01', 'DT-02'];
const def0 = structuredClone(coalMining);
ok(dmsKitBlocked(def0, { feed: 'demo', objectTypes: [] }), 'the kit needs vehicle types');
const { def, changes, sourceId } = applyDmsKit(def0, { feed: 'demo', objectTypes: ['haul-truck', 'coal-tipper', 'excavator'], obdTypes: ['coal-tipper'], rules: { 'dms-smoking': { enabled: false } } });
console.log('  changes:\n   - ' + changes.join('\n   - '));
ok(def.interfaces.some((i) => i.id === DMS_INTERFACE) && def.objectTypes.find((t) => t.id === 'haul-truck')!.interfaces!.includes(DMS_INTERFACE), 'haul trucks get the in-cab interface');
ok(def.objectTypes.find((t) => t.id === 'excavator')!.properties.some((p) => p.id === 'coolantTemp') && !def.objectTypes.find((t) => t.id === 'crusher')!.properties.some((p) => p.id === 'coolantTemp'), 'only chosen types get the properties');
ok(def.objectTypes.some((t) => t.id === 'operator') && def.mappings.filter((m) => m.source === sourceId).length === 4, 'operator type and four mappings');
ok(def.rules.filter((r) => DMS_RULES.some((d) => d.id === r.id)).length === DMS_RULES.length && def.rules.find((r) => r.id === 'dms-smoking')!.enabled === false, 'rules added; switched-off ones stay off');
const again = applyDmsKit(def, { feed: 'demo', objectTypes: ['haul-truck', 'coal-tipper', 'excavator'] });
ok(again.def.sources.filter((s) => s.id.startsWith('driver-monitoring')).length === 1 && again.def.mappings.length === def.mappings.length && again.def.objectTypes.find((t) => t.id === 'haul-truck')!.properties.length === def.objectTypes.find((t) => t.id === 'haul-truck')!.properties.length, 'applying twice changes nothing twice');

// Busy feed so a short test sees events. The simulator is not running: trucks are placed by hand.
def.sources = def.sources.filter((s) => s.connector !== 'simulator' && s.id !== 'edge-ai');
def.sources.find((s) => s.id === sourceId)!.settings.eventsPerHour = 600;
const p = new Platform({ seed: coalMining, storage: new MemoryRegistryStorage(), connectors: [dmsDemoConnector], functions, actor: 'test' });
for (const [i, id] of fleet.entries()) p.objects.upsert(id.startsWith('HT') ? 'haul-truck' : 'coal-tipper', id, { name: id, speedKmh: 30 + i, phase: 'hauling', loaded: true, zone: 'Haul Road', position: [i * 10, 0, 0] });
p.objects.upsert('excavator', 'EX-01', { name: 'EX-01', position: [0, 0, 50] });
p.objects.flush();
p.registry.publish(def, 'Driver monitoring kit', 'test');
for (let i = 0; i < 180; i++) {
  skew += 500;
  p.tick(0.5);
}
const ht = p.get('HT-03')!.props;
ok(typeof ht.driverName === 'string' && typeof ht.engineRpm === 'number' && typeof ht.coolantTemp === 'number' && typeof ht.dtcCodes === 'string', 'trucks carry driver and engine data', ht);
ok(p.get('EX-01')!.props.obdProtocol === 'J1939' && p.get('DT-01')!.props.obdProtocol === 'OBD-II', 'machines report J1939, tippers OBD-II');
const ops = p.list('operator');
ok(ops.length === fleet.length + 1 && ops.every((o) => typeof o.props.fatigueScore === 'number' && ['fit', 'tired', 'rest'].includes(String(o.props.fatigueLevel))), 'every unit’s driver is an Operator with a fatigue level', ops[0]?.props);
const linked = p.linkedOf(p.get('HT-01')!);
ok(linked?.type === 'operator', 'a vehicle links to its operator', linked?.id);
const stats = p.mapping.stats;
const ev = stats.get(`${sourceId}-dms-events`)!;
ok(ev.in > 5 && ev.dropped > 0 && ev.dropped < ev.in, 'low-confidence events are dropped by the check, the rest written', ev);
const st = stats.get(`${sourceId}-dms-state`)!;
ok(st.written > 50, 'driver state written', st);
const alerts = p.list('alert').filter((a) => String(a.props.kind).startsWith('rule:'));
const kinds = new Set(alerts.map((a) => a.props.kind));
console.log('  rule alerts:', alerts.length, [...kinds].join(', '));
ok(alerts.length > 0 && alerts.every((a) => a.props.entityId && a.props.title && a.props.severity), 'rules open alerts about vehicles', alerts[0]?.props);
ok(kinds.has('rule:obd-overheat'), 'the overheating truck raises Engine overheating', [...kinds]);
ok(!kinds.has('rule:dms-smoking'), 'a switched-off rule opens nothing');
ok(alerts.some((a) => a.props.status === 'closed' && a.props.closedBy === 'auto'), 'episodes end and their alerts clear by themselves');

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
