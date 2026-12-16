/**
 * The Objects page: every object, named in the definitions or running, with its state.
 * Run: node --import tsx apps/studio/test/objects.test.mts
 */
import { coalMining } from '@platform/coal-mining';
import { applyTrackerKit, type TrackerKitOptions } from '@platform/connectors';
import { definedObjects, listObjects, lookupIds } from '../src/lib/objects.ts';
import { search } from '../src/lib/search.ts';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};

ok(JSON.stringify(lookupIds('ident == "111" ? "DT-1" : ident == "222" ? "DT-2" : ""')) === JSON.stringify([{ id: 'DT-1', field: 'ident', value: '111' }, { id: 'DT-2', field: 'ident', value: '222' }]), 'reads an IMEI lookup', lookupIds('ident == "111" ? "DT-1" : ident == "222" ? "DT-2" : ""'));
ok(lookupIds('concat("GPS-", ident)').length === 0, 'a computed id is not a name');

// The user's case: a coal tipper DT-ABL089 added with the tracker guide.
const opts: TrackerKitOptions = { feed: 'demo', objectType: 'coal-tipper', devices: [{ imei: '352094081234567', truckId: 'DT-ABL089', follow: 'DT-05' }], speedLimitKmh: 40, rules: {} };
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
  ok(f?.run.kind === 'object' && f.run.id === 'DT-ABL089', `search "${q}" finds the truck`, f);
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
