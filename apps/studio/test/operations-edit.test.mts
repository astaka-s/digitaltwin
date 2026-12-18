/**
 * Editing the operation's chain: stages added, renamed, moved and removed
 * with the flows kept in step; members, figures and flows; what the draft
 * reports as changed and what the checks say (coal mining package).
 */
import { coalMining } from '@platform/coal-mining';
import type { PackageDef } from '@platform/contracts';
import { addFigure, addMember, addStage, checkOperations, figureObjects, moveStage, removeFigure, removeMember, removeStage, setFlow, setMemberArea, typeOfObject, updateStage } from '../src/lib/operationsEdit';
import { describeOperations } from '../src/lib/operations';
import { diff, validate } from '../src/lib/model';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};
const copy = (): PackageDef => structuredClone(coalMining);
const ops0 = copy().operations!;
const chain = (o: typeof ops0) => o.flows.map((f) => `${f.from}>${f.to ?? 'out'}`).join(' ');

ok(chain(ops0) === 'pit>haul haul>plant plant>chr chr>port port>out', 'the package chain', chain(ops0));
ok(checkOperations(copy()).length === 0, 'the package chain has no problems', checkOperations(copy()));

// add a stage at the end: the old last flow now goes to it
{
  const r = addStage(ops0, 'Rail loadout');
  ok('ops' in r && r.id === 'rail-loadout', 'a new stage gets an id from its name', r);
  if ('ops' in r) {
    ok(r.ops.stages.at(-1)?.label === 'Rail loadout' && r.ops.stages.at(-1)?.members.length === 0, 'it goes at the end, empty');
    ok(chain(r.ops) === 'pit>haul haul>plant plant>chr chr>port port>rail-loadout', 'what left the site now goes to it', chain(r.ops));
    const d = copy();
    d.operations = r.ops;
    ok(checkOperations(d).some((i) => /Nothing works here/.test(i.message)), 'the check says nothing works there yet');
    ok(diff(copy(), d).some((c) => c.area === 'Operations stage' && c.kind === 'added' && c.label === 'Rail loadout'), 'the draft lists the new stage', diff(copy(), d));
  }
  ok('error' in addStage(ops0, 'port') && 'error' in addStage(ops0, '  '), 'not the same name twice, not nameless');
  const after = addStage(ops0, 'ROM pad', 'haul');
  ok('ops' in after && after.ops.stages.map((s) => s.id).join() === 'pit,haul,rom-pad,plant,chr,port', 'a stage after another', 'ops' in after && after.ops.stages.map((s) => s.id));
  ok('ops' in after && chain(after.ops).startsWith('pit>haul haul>rom-pad plant>chr'), 'the flow before it now goes to it', 'ops' in after && chain(after.ops));
  ok('ops' in addStage(undefined, 'Pit') && (addStage(undefined, 'Pit') as { id: string }).id === 'pit', 'the first stage of an empty chain');
}

// rename, describe
{
  let o = updateStage(ops0, 'pit', { label: 'Pit 1', description: '' });
  ok(o.stages[0].label === 'Pit 1' && o.stages[0].id === 'pit' && !('description' in o.stages[0]), 'renamed (same id), empty description dropped', o.stages[0]);
  o = updateStage(o, 'pit', { description: 'Digging.' });
  ok(o.stages[0].description === 'Digging.', 'described');
  const d = copy();
  d.operations = o;
  ok(diff(copy(), d).some((c) => c.area === 'Operations stage' && c.kind === 'changed'), 'the draft lists the change');
}

// move
{
  const o = moveStage(ops0, 'chr', -1);
  ok(o.stages.map((s) => s.id).join() === 'pit,haul,chr,plant,port', 'moved earlier');
  ok(chain(o) === 'pit>haul haul>chr chr>plant plant>port port>out', 'flows follow the new order', chain(o));
  ok(moveStage(ops0, 'pit', -1) === ops0 && moveStage(ops0, 'port', 1) === ops0, 'not past either end');
  const d = copy();
  d.operations = o;
  ok(diff(copy(), d).some((c) => c.area === 'Operations' && c.label === 'Order of the stages'), 'the draft lists the new order', diff(copy(), d));
}

// remove
{
  const o = removeStage(ops0, 'haul');
  ok(o.stages.map((s) => s.id).join() === 'pit,plant,chr,port', 'stage removed');
  ok(chain(o) === 'pit>plant plant>chr chr>port port>out', 'its flow goes; the flow into it goes to the next stage', chain(o));
  const last = removeStage(ops0, 'port');
  ok(chain(last) === 'pit>haul haul>plant plant>chr chr>out', 'remove the last: the one before it now leaves the site', chain(last));
}

// members
{
  let o = addMember(ops0, 'haul', 'dozer-none');
  o = addMember(o, 'haul', 'wheel-loader', 'haul');
  const haul = o.stages.find((s) => s.id === 'haul')!;
  ok(haul.members.at(-1)?.type === 'wheel-loader' && haul.members.at(-1)?.where?.matches === 'haul' && haul.members.at(-1)?.where?.property === 'zone', 'a type, only where its area matches', haul.members.at(-1));
  ok(addMember(o, 'haul', 'wheel-loader', 'haul') === o || addMember(o, 'haul', 'wheel-loader', 'haul').stages.find((s) => s.id === 'haul')!.members.length === haul.members.length, 'not twice');
  const d = copy();
  d.operations = o;
  ok(checkOperations(d).some((i) => /dozer-none/.test(i.message)), 'an unknown type is flagged');
  const i = haul.members.length - 1;
  o = setMemberArea(o, 'haul', i, '');
  ok(!o.stages.find((s) => s.id === 'haul')!.members[i].where, 'empty area means everywhere');
  o = setMemberArea(o, 'haul', i, '(bad');
  d.operations = o;
  ok(checkOperations(d).some((x) => x.level === 'error' && /pattern/.test(x.message)), 'a pattern the twin cannot match is an error');
  ok(validate(d, []).some((x) => x.where.startsWith('Operations stage') && /pattern/.test(x.message)), 'and the Check step shows it');
  o = removeMember(o, 'haul', i);
  ok(o.stages.find((s) => s.id === 'haul')!.members.length === haul.members.length - 1, 'member removed');
}

// figures
{
  let o = addFigure(ops0, 'haul', { objectId: 'SITE', property: 'romTph' });
  const n = o.stages.find((s) => s.id === 'haul')!.figures!.length;
  ok(n === 3, 'figure added', n);
  ok(addFigure(o, 'haul', { objectId: 'SITE', property: 'romTph' }).stages.find((s) => s.id === 'haul')!.figures!.length === 3, 'not twice');
  o = removeFigure(removeFigure(removeFigure(o, 'haul', 2), 'haul', 1), 'haul', 0);
  ok(!('figures' in o.stages.find((s) => s.id === 'haul')!), 'the last one removed leaves no empty list');
  const d = copy();
  d.operations = addFigure(ops0, 'pit', { objectId: 'SITE', property: 'noSuchValue' });
  ok(checkOperations(d).some((x) => /noSuchValue/.test(x.message)), 'a site value that does not exist is flagged');
  const def = copy();
  ok(typeOfObject(def, null, 'SITE')?.id === 'site', 'SITE is the site');
  ok(figureObjects(def, { ids: { 'haul-truck': ['HT-01'] } } as never)[0]?.id === 'SITE' && figureObjects(def, { ids: { 'haul-truck': ['HT-01'] } } as never).some((x) => x.id === 'HT-01'), 'objects to pick from: the site first, then the twin');
  ok(typeOfObject(def, { ids: { 'haul-truck': ['HT-01'] } } as never, 'HT-01')?.id === 'haul-truck', 'an object from the twin has its type');
}

// flows
{
  let o = setFlow(ops0, 'plant', { label: 'Clean coal', carriedBy: ['conveyor'], rate: { objectId: 'SITE', property: 'cleanTph' } });
  const f = o.flows.find((x) => x.from === 'plant')!;
  ok(f.to === 'chr' && f.carriedBy?.[0] === 'conveyor' && f.rate?.property === 'cleanTph' && !('total' in f), 'a flow set, to the next stage', f);
  ok(o.flows.filter((x) => x.from === 'plant').length === 1, 'one flow per stage');
  o = setFlow(o, 'plant', null);
  ok(!o.flows.some((x) => x.from === 'plant') && o.flows.length === 4, 'a flow removed');
  const d = copy();
  d.operations = o;
  ok(diff(copy(), d).some((c) => c.area === 'Operations flow' && c.kind === 'removed' && /Clean coal from Coal preparation plant/.test(c.label)), 'the draft lists it by what and where', diff(copy(), d).filter((c) => c.area.startsWith('Operations')));
  // and the page still draws it
  const v = describeOperations(d, null);
  ok(v?.stages.length === 5 && v.flows.length === 4, 'the Operations view reads the edited chain');
}

if (failed) {
  console.log(`\n${failed} FAILED`);
  process.exit(1);
}
console.log('\nALL PASS');
