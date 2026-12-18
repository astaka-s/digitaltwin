/**
 * Editing the model on the Map: new kind, new value, a relation drawn from a
 * value, and removing with what depends on it (coal mining package).
 */
import { coalMining } from '@platform/coal-mining';
import type { PackageDef } from '@platform/contracts';
import { impactOf, newKind, newRelation, newValue, remove } from '../src/lib/modelEdit';
import { validate } from '../src/lib/model';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};
const copy = (): PackageDef => structuredClone(coalMining);
const errors = (d: PackageDef) => validate(d, []).filter((i) => i.level === 'error' && !/function/i.test(i.message));
const base = errors(copy()).length;

// new kind
{
  const d = copy();
  const r = newKind(d, 'Dozer', 'Vehicles');
  ok(r.ok && r.id === 'dozer', 'a new kind gets an id from its name', r);
  if (r.ok) r.apply(d);
  const t = d.objectTypes.find((x) => x.id === 'dozer');
  ok(t?.category === 'Vehicles' && t.plural === 'Dozers' && t.properties.map((p) => p.id).join() === 'name,zone', 'in its area, with a name and an area to start', t);
  ok(!newKind(d, 'dozer', 'Vehicles').ok && !newKind(d, '  ', 'X').ok, 'not twice, not nameless');
  ok(errors(d).length === base, 'the definition stays valid', errors(d));
}
// new value
{
  const d = copy();
  const ex = d.objectTypes.find((t) => t.id === 'excavator')!;
  const r = newValue(ex, 'Bucket teeth wear', 'telemetry');
  if (r.ok) r.apply(d);
  const p = d.objectTypes.find((t) => t.id === 'excavator')!.properties.find((x) => x.id === 'bucketTeethWear');
  ok(p?.kind === 'telemetry' && p.type === 'number' && p.cardOrder !== undefined, 'a live reading goes on the card', p);
  ok(!newValue(d.objectTypes.find((t) => t.id === 'excavator')!, 'bucket teeth wear', 'attribute').ok, 'not the same name twice');
  const a = newValue(ex, 'Owner', 'attribute');
  ok(a.ok && a.id === 'owner', 'a detail');
}
// relation
{
  const d = copy();
  const ex = d.objectTypes.find((t) => t.id === 'excavator')!;
  const v = newValue(ex, 'Assigned pit', 'attribute');
  if (v.ok) v.apply(d);
  const r = newRelation(d, 'excavator', 'assignedPit', 'site');
  ok(r.ok, 'a text value can link to another kind', r);
  if (r.ok) r.apply(d);
  const l = d.linkTypes.find((x) => x.from === 'excavator' && x.to === 'site');
  ok(l?.label === 'Assigned pit' && l.resolve.by === 'property' && l.resolve.property === 'assignedPit' && l.cardinality === 'many-to-one', 'named after the value, many to one', l);
  ok(!newRelation(d, 'excavator', 'assignedPit', 'crusher').ok, 'one relation per value');
  ok(!newRelation(d, 'haul-truck', 'payload', 'excavator').ok, 'a number cannot hold an id');
  ok(errors(d).length === base, 'still valid', errors(d));
  const rm = remove(d, { kind: 'relation', id: l!.id });
  ok(impactOf(d, { kind: 'relation', id: l!.id }).length === 0 && rm.ok, 'removing a relation touches nothing else');
  if (rm.ok) rm.apply(d);
  ok(!d.linkTypes.some((x) => x.id === l!.id) && d.objectTypes.find((t) => t.id === 'excavator')!.properties.some((p) => p.id === 'assignedPit'), 'the value stays');
}
// removing a value
{
  const d = copy();
  const im = impactOf(d, { kind: 'value', type: 'haul-truck', id: 'loader' });
  ok(im.some((x) => x.what === 'Relation' && /Loaded by/.test(x.label)) && im.some((x) => x.what === 'Mapping'), 'a value lists its relation and the mappings that write it', im);
  const r = remove(d, { kind: 'value', type: 'haul-truck', id: 'loader' });
  if (r.ok) r.apply(d);
  ok(!d.linkTypes.some((l) => l.id === 'truck-loaded-by') && !d.mappings.some((m) => m.objectType === 'haul-truck' && m.fields.some((f) => f.property === 'loader')), 'they go with it');
  ok(errors(d).length === base, 'still valid', errors(d));
  const site = impactOf(copy(), { kind: 'value', type: 'site', id: 'tonnesToday' });
  ok(site.some((x) => x.what === 'KPI' && x.label === 'Coal mined'), 'a KPI that reads it is listed', site);
}
// removing a kind
{
  const d = copy();
  const im = impactOf(d, { kind: 'type', id: 'excavator' });
  ok(im.some((x) => x.what === 'Relation') && im.some((x) => x.what === 'Mapping') && im.some((x) => x.what === 'Operations stage' && x.label === 'Open pit'), 'a kind lists its relations, mappings and stage', im);
  const r = remove(d, { kind: 'type', id: 'excavator' });
  if (r.ok) r.apply(d);
  ok(!d.objectTypes.some((t) => t.id === 'excavator') && !d.linkTypes.some((l) => l.to === 'excavator') && !d.mappings.some((m) => m.objectType === 'excavator'), 'they go with it');
  ok(!d.operations!.stages[0].members.some((m) => m.type === 'excavator'), 'and it leaves its stage');
  ok(errors(d).length === base, 'still valid', errors(d).slice(0, 3));
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
