/**
 * One object and what is around it: relations read from values (live),
 * the register's parts and relations, alerts and the cause when down.
 */
import { coalMining } from '@platform/coal-mining';
import type { PackageDef } from '@platform/contracts';
import { describeObjectGraph } from '../src/lib/objectGraph';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};
const def: PackageDef = {
  ...structuredClone(coalMining),
  objects: [
    { id: 'HT-01', type: 'haul-truck' },
    { id: 'GPS-01', type: 'gps-tracker', links: [{ kind: 'installed-in', to: 'HT-01' }] },
    { id: 'APP-01', type: 'dispatch-app', links: [{ kind: 'runs-on', to: 'GPS-01' }] },
    { id: 'HT-02', type: 'haul-truck', links: [{ kind: 'depends-on', to: 'EX-01' }] },
  ],
};
const report = {
  at: 1,
  counts: {},
  ids: { 'haul-truck': ['HT-01', 'HT-02', 'HT-03'], excavator: ['EX-01', 'EX-02'], router: ['RT-01'] },
  glance: {
    'haul-truck': { 'HT-01': { refs: { loader: 'EX-01', uplink: 'RT-01' } }, 'HT-02': { refs: { loader: 'EX-01' }, level: 'alarm', status: 'Hauling' }, 'HT-03': { refs: { loader: 'EX-02' } } },
    excavator: { 'EX-01': { status: 'Loading' }, 'EX-02': {} },
    router: { 'RT-01': { level: 'warn' } },
  },
  openAlerts: [{ id: 'a1', entityId: 'EX-01', severity: 'critical', title: 'Hydraulic oil hot' }],
  objects: { 'EX-01': { type: 'excavator', props: {}, propsAt: {}, updatedAt: 1, calc: {}, health: 'down', cause: ['RT-01'] } },
} as any;

const ex = describeObjectGraph(def, report, 'EX-01')!;
const loaded = ex.in.find((g) => g.label === 'Loaded by' && g.typeLabel === 'Haul trucks');
ok(loaded?.nodes.map((n) => n.id).sort().join() === 'HT-01,HT-02', 'EX-01: the trucks it loads (read from their values), not HT-03', ex.in);
ok(loaded?.nodes[0].id === 'HT-02' && loaded.nodes[0].level === 'alarm', 'each with its level, those that need attention first', loaded?.nodes);
ok(ex.in.some((g) => g.label === 'Needed by' && g.nodes[0]?.id === 'HT-02' && g.from === 'register'), 'and what the register says depends on it', ex.in);
ok(ex.center.alerts === 1 && ex.center.level === 'alarm' && ex.alerts[0].title === 'Hydraulic oil hot', 'its open alerts', ex.alerts);
ok(ex.down && ex.cause.map((c) => c.id).join() === 'RT-01' && ex.cause[0].type === 'router', 'down, because of the router', ex.cause);

const ht = describeObjectGraph(def, report, 'HT-01')!;
ok(ht.out.some((o) => o.label === 'Loaded by' && o.node.id === 'EX-01' && o.node.type === 'excavator'), 'HT-01 points to its excavator', ht.out);
ok(ht.out.some((o) => o.label === 'Connected to' && o.node.id === 'RT-01'), 'and the network node it is connected to (a shared-set relation)', ht.out);
ok(ht.parts[0]?.node.id === 'GPS-01' && ht.parts[0].how === 'installed-in' && ht.parts[0].children[0]?.node.id === 'APP-01' && ht.parts[0].children[0].how === 'runs-on', 'its parts as a tree', ht.parts);
const gps = describeObjectGraph(def, report, 'APP-01')!;
ok(gps.hosts.map((h) => h.id).join() === 'GPS-01,HT-01', 'a part knows what it sits in, nearest first', gps.hosts);
const rt = describeObjectGraph(def, report, 'RT-01')!;
ok(rt.in.some((g) => g.label === 'Connected to' && g.nodes.some((n) => n.id === 'HT-01')), 'the router: what is connected to it', rt.in);

const off = describeObjectGraph(def, null, 'EX-01', 'excavator')!;
ok(off && off.in.every((g) => g.from === 'register') && !off.inKnown, 'without a running twin: only the register, and it says so', off?.in);
ok(describeObjectGraph(def, null, 'NOPE') === null, 'an unknown object: nothing');

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
