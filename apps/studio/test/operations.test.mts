/**
 * Atlas › Operations: the pit-to-port chain from the coal mining package,
 * resolved against a running twin's report (who is where, what needs attention).
 */
import { coalMining } from '@platform/coal-mining';
import type { RuntimeReport } from '@platform/runtime';
import { withNewSections } from '@platform/runtime';
import { describeOperations } from '../src/lib/operations';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};
const def = coalMining;

// ── structure, without a running twin ──
const bare = describeOperations(def, null)!;
ok(bare.stages.map((s) => s.id).join() === 'pit,haul,plant,chr,port', 'five stages in the order coal moves', bare.stages.map((s) => s.id));
ok(bare.stages.every((s) => s.objects === null && s.members.every((m) => m.ids === null)), 'no counts without a running twin');
ok(bare.flows.length === 5 && bare.flows[4].to === undefined, 'five flows, the last leaves the site');
ok(bare.stages[0].figures[0].label === 'Coal mined today' && bare.stages[0].figures[0].prop?.unit === 't', 'figures take the property label and unit');
ok(bare.flows[1].rate?.label === 'Into the hopper', 'a flow figure keeps its own label');
ok(bare.figureObjects.join() === 'SITE', 'figures are read from the site object');
ok(!bare.elsewhere.some((a) => a.types.some((t) => t.type.id === 'excavator')), 'a type in the chain is not listed elsewhere');
ok(describeOperations({ ...def, operations: undefined }, null) === null, 'no chain, no view');

// ── live ──
const ids = { 'haul-truck': ['HT-01', 'HT-02', 'HT-03'], excavator: ['EX-01'], stockpile: ['SP-01', 'SP-NTH', 'SP-P1'], conveyor: ['CV-01', 'CV-04'], camera: ['CAM-01'] };
const report = {
  at: Date.now(),
  counts: { 'haul-truck': 3, excavator: 1, stockpile: 3, conveyor: 2, camera: 1, site: 1 },
  ids,
  glance: {
    'haul-truck': { 'HT-01': { zone: 'Open Pit', level: 'ok' }, 'HT-02': { zone: 'Haul Road HR-1', level: 'warn', status: 'Needs attention' }, 'HT-03': { zone: 'Haul Road HR-1', level: 'alarm', status: 'Hauling loaded', why: 'Speed 40 km/h' } },
    excavator: { 'EX-01': { zone: 'Open Pit', status: 'Running' } },
    stockpile: { 'SP-01': { zone: 'CPP' }, 'SP-NTH': { zone: 'Hauling Road CHR-1' }, 'SP-P1': { zone: 'Port Stockyard', level: 'warn', status: 'Warm' } },
    conveyor: { 'CV-01': { zone: 'CPP' }, 'CV-04': { zone: 'River Jetty' } },
  },
  openAlerts: [{ id: 'a1', entityId: 'EX-01', severity: 'critical', title: 'Bucket teeth worn' }],
  samples: { site: { id: 'SITE', props: { tonnesToday: 18420, romTph: 1234.4 } } },
  objects: { SITE: { type: 'site', props: { tonnesToday: 18500 }, propsAt: {}, updatedAt: 0, calc: {} } },
} as unknown as RuntimeReport;
const v = describeOperations(def, report)!;
const st = (id: string) => v.stages.find((s) => s.id === id)!;
const m = (s: string, t: string) => st(s).members.find((x) => x.type.id === t)!;
ok(m('pit', 'haul-truck').ids?.join() === 'HT-01' && m('haul', 'haul-truck').ids?.join() === 'HT-02,HT-03', 'trucks belong to the stage they are in now', [m('pit', 'haul-truck').ids, m('haul', 'haul-truck').ids]);
ok(m('plant', 'stockpile').ids?.join() === 'SP-01' && m('chr', 'stockpile').ids?.join() === 'SP-NTH' && m('port', 'stockpile').ids?.join() === 'SP-P1', 'stockpiles by their area');
ok(m('plant', 'conveyor').ids?.join() === 'CV-01' && m('port', 'conveyor').ids?.join() === 'CV-04', 'conveyors by their area');
ok(st('pit').attention[0]?.id === 'EX-01' && st('pit').attention[0].level === 'alarm' && st('pit').attention[0].why === 'Bucket teeth worn', 'an open alert puts its object on the attention list', st('pit').attention);
ok(st('pit').level === 'alarm' && st('haul').level === 'alarm' && st('plant').level === 'ok', 'a stage is as bad as its worst object', v.stages.map((s) => s.level));
ok(st('haul').attention.map((a) => a.why).join() === 'Speed 40 km/h,Needs attention', 'the reading that made it worse says why, worst first', st('haul').attention);
ok(st('port').attention[0]?.why === 'Warm', 'otherwise the status says why');
ok(st('pit').objects === 2 && st('haul').objects === 2, 'objects counted per stage');
ok(st('pit').figures[0].value === 18500, 'a watched object is read before the sample', st('pit').figures[0]);
ok(v.flows[1].rate?.value === 1234.4, 'flows read their rate');
ok(v.flows[0].carriedBy[0].moving === 3, 'carried by: the trucks in both stages', v.flows[0].carriedBy);
ok(v.elsewhere.some((a) => a.types.some((t) => t.type.id === 'camera' && t.count === 1)), 'cameras are listed as serving the whole site', v.elsewhere);
const noGlance = describeOperations(def, { ...report, glance: undefined } as RuntimeReport)!;
ok(noGlance.stages[0].members.find((x) => x.type.id === 'haul-truck')!.ids!.length === 0 && noGlance.stages[0].members.find((x) => x.type.id === 'excavator')!.ids!.length === 1, 'an older twin without areas: whole types still count, filtered ones do not');

// ── upgrade ──
const old = { ...def, operations: undefined };
ok(withNewSections(old, def).operations?.stages.length === 5, 'a saved definition gets the chain');
const edited = { ...def, operations: { stages: [def.operations!.stages[0]], flows: [] } };
ok(withNewSections(edited, def).operations?.stages.length === 1, 'an edited chain is kept');

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
