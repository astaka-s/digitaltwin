/**
 * The Objects page: every object, named in the definitions or running, with its state.
 * Run: node --import tsx apps/studio/test/objects.test.mts
 */
import { coalMining } from '@platform/coal-mining';
import { applyTrackerKit, type TrackerKitOptions } from '@platform/connectors';
import { definedObjects, listObjects, lookupIds, removalPlan } from '../src/lib/objects.ts';
import { MemoryRegistryStorage, Platform, namedObjects } from '@platform/runtime';
import { search } from '../src/lib/search.ts';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};

ok(JSON.stringify(lookupIds('ident == "111" ? "DT-1" : ident == "222" ? "DT-2" : ""')) === JSON.stringify([{ id: 'DT-1', field: 'ident', value: '111' }, { id: 'DT-2', field: 'ident', value: '222' }]), 'reads an IMEI lookup', lookupIds('ident == "111" ? "DT-1" : ident == "222" ? "DT-2" : ""'));
ok(lookupIds('concat("GPS-", ident)').length === 0, 'a computed id is not a name');

// The user's case: a coal tipper DT-ABL089 added with the tracker guide.
const opts: TrackerKitOptions = { feed: 'demo', objectType: 'coal-tipper', devices: [{ imei: '352094081234567', vehicleId: 'DT-ABL089', follow: 'DT-05' }], speedLimitKmh: 40, rules: {} };
const { def } = applyTrackerKit(coalMining, opts);
const named = [...definedObjects(def).values()];
const t = named.find((o) => o.id === 'DT-ABL089');
ok(t?.type === 'coal-tipper' && t.origins[0].kind === 'lookup' && t.origins[0].text.includes('352094081234567'), 'the tracker’s truck is named, with its IMEI', t);

const now = 1_000_000;
// Only in the draft.
let rows = listObjects(def, coalMining, null, false, now);
ok(rows.find((r) => r.id === 'DT-ABL089')?.state === 'draft', 'in the draft before publishing');
// Published, Vision closed.
rows = listObjects(def, def, null, false, now);
ok(rows.find((r) => r.id === 'DT-ABL089')?.state === 'unknown', 'published, Vision not open');
// Published, Vision open, no data yet.
const report = { at: now, ids: { 'coal-tipper': ['DT-01', 'DT-05'] }, seen: { 'coal-tipper': { 'DT-01': now - 3000, 'DT-05': now - 300_000 } } };
rows = listObjects(def, def, report, true, now);
ok(rows.find((r) => r.id === 'DT-ABL089')?.state === 'waiting', 'waiting for its first data');
ok(rows.find((r) => r.id === 'DT-01')?.state === 'live', 'a running truck is live');
ok(rows.find((r) => r.id === 'DT-05')?.state === 'quiet', 'one silent for 5 minutes is quiet');
// Its data arrives.
rows = listObjects(def, def, { ...report, ids: { 'coal-tipper': [...report.ids['coal-tipper'], 'DT-ABL089'] }, seen: { 'coal-tipper': { ...report.seen['coal-tipper'], 'DT-ABL089': now - 1000 } } }, true, now);
const r = rows.find((x) => x.id === 'DT-ABL089')!;
ok(r.state === 'live' && r.origins.length === 1 && rows.filter((x) => x.id === 'DT-ABL089').length === 1, 'live, still one row with how it is named', r);
// A stale report (Vision closed) does not count.
ok(listObjects(def, def, report, false, now).every((x) => x.id !== 'DT-01'), 'objects of a closed Vision are not listed');

// Search finds it without Vision.
const ids: Record<string, string[]> = {};
for (const o of listObjects(def, def, null, false, now)) (ids[o.type] ??= []).push(o.id);
for (const q of ['DT-ABL089', 'dt-abl089', 'ABL089']) {
  const f = search(def, q, { ids }).found[0];
  ok(f?.run.kind === 'asset' && f.run.object === 'DT-ABL089', `search "${q}" finds the truck`, f);
}

// Removing: two trackers, take one out.
{
  const two: TrackerKitOptions = { ...opts, devices: [opts.devices[0], { imei: '352094089999999', vehicleId: 'DT-ABL090', follow: 'DT-06' }] };
  const base = applyTrackerKit(coalMining, two).def;
  const plan = removalPlan(base, 'coal-tipper', 'DT-ABL089');
  ok(!plan.blocked && plan.changes.some((c) => c.includes('352094081234567')), 'the plan says which IMEI stops', plan.changes);
  const d = structuredClone(base);
  plan.apply(d);
  const names = namedObjects(d).map((n) => n.id);
  ok(!names.includes('DT-ABL089') && names.includes('DT-ABL090'), 'one truck goes, the other stays', names);
  const src = d.sources.find((s) => s.id === 'gps-trackers')!;
  ok(src.settings.devices === '352094089999999' && src.settings.follow === 'DT-06', 'the demo tracker stops simulating it', src.settings);
  ok(listObjects(d, base, null, false).find((r) => r.id === 'DT-ABL089')?.state === 'removed', 'shown as removed in the draft');
  // The last one: the tracker source goes too.
  const last = removalPlan(d, 'coal-tipper', 'DT-ABL090');
  const d2 = structuredClone(d);
  last.apply(d2);
  ok(!d2.sources.some((s) => s.id === 'gps-trackers') && !d2.mappings.some((m) => m.source === 'gps-trackers'), 'the last truck takes the tracker source with it', last.changes);
  // A simulator truck cannot be removed here.
  ok(removalPlan(base, 'coal-tipper', 'DT-05').blocked, 'a truck a source sends under its own id is blocked, with why');
  // A wizard object with its own source goes with it.
  const w = structuredClone(coalMining);
  w.sources.push({ id: 'plc-1', label: 'Crusher PLC 1', connector: 'opcua', runsOn: 'browser', settings: { subject: 'PLC-1' }, streams: [{ id: 'health', label: 'Health' }] } as never);
  w.mappings.push({ id: 'plc-1-health', source: 'plc-1', stream: 'health', objectType: 'crusher', key: { from: 'subject' }, mode: 'upsert', fields: [] } as never);
  const wp = removalPlan(w, 'crusher', 'PLC-1');
  wp.apply(w);
  ok(!w.sources.some((s) => s.id === 'plc-1') && !w.mappings.some((m) => m.id === 'plc-1-health'), 'an object with its own source goes with its source', wp.changes);
}

// The runtime drops an object a new version stops naming.
{
  const two: TrackerKitOptions = { ...opts, devices: [opts.devices[0], { imei: '352094089999999', vehicleId: 'DT-ABL090', follow: 'DT-06' }] };
  const v1 = applyTrackerKit(coalMining, two).def;
  const p = new Platform({ seed: v1, storage: new MemoryRegistryStorage(), connectors: [], functions: {} });
  p.objects.upsert('coal-tipper', 'DT-ABL089', { speed: 1 });
  p.objects.upsert('coal-tipper', 'DT-ABL090', { speed: 1 });
  p.objects.upsert('coal-tipper', 'DT-05', { speed: 1 });
  p.objects.flush();
  let removed: string[] = [];
  p.objects.subscribe((c) => (removed = c.removed ?? []));
  const v2 = structuredClone(p.registry.current.definition);
  removalPlan(v2, 'coal-tipper', 'DT-ABL089').apply(v2);
  p.registry.publish(v2, 'remove DT-ABL089', 'test');
  ok(!p.objects.get('DT-ABL089') && p.objects.get('DT-ABL090') && p.objects.get('DT-05'), 'after publishing only the removed truck is gone', p.objects.list('coal-tipper').map((o) => o.id));
  ok(removed.includes('DT-ABL089'), 'listeners hear it was removed', removed);
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
