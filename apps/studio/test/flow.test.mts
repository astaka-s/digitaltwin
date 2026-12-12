/**
 * The flow canvas's editing: what drawing a line, "+" and deleting do to the
 * definition, checked on the coal-mining package.
 * Run: node --import tsx apps/studio/test/flow.test.mts
 */
import type { PackageDef } from '@platform/contracts';
import { exprProblem } from '@platform/runtime';
import { coalMining, DEMO_SOURCE } from '@platform/coal-mining';
import { buildFlow } from '../src/flow/graph.ts';
import { connect, newType, nextSteps, removeEdge, removeNode } from '../src/flow/actions.ts';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};
const fresh = (): PackageDef => structuredClone(coalMining);

// Every pipeline line says which pipelines it stands for.
{
  const def = fresh();
  const domains = [...new Set(def.objectTypes.map((t) => `dom:${t.category ?? 'Other'}`))];
  const g = buildFlow({ def, report: null, live: false, rates: {}, expanded: new Set([`src:${DEMO_SOURCE}`, ...domains]) });
  const data = g.edges.filter((e) => e.kind === 'data' && (e.source.startsWith('pipe:') || e.target.startsWith('pipe:')));
  ok(data.length > 0 && data.every((e) => e.refs?.length === 1 && def.mappings.some((m) => m.id === e.refs![0])), 'pipeline lines carry their pipeline id', data.slice(0, 2));
  const collapsed = buildFlow({ def, report: null, live: false, rates: {}, expanded: new Set() });
  const agg = collapsed.edges.filter((e) => e.source === `src:${DEMO_SOURCE}`);
  ok(agg.length > 0 && agg.reduce((n, e) => n + (e.refs?.length ?? 0), 0) === def.mappings.filter((m) => m.source === DEMO_SOURCE && m.objectType !== 'alert').length, 'collapsed source lines carry all their pipelines');
}

// A stream onto a twin type opens the mapper with that type chosen.
{
  const def = fresh();
  const s = def.sources.find((x) => x.streams.length > 1)!;
  const t = def.objectTypes.find((x) => x.id === 'truck') ?? def.objectTypes[1];
  const o = connect(def, { node: `src:${s.id}`, handle: `s:${s.streams[1].id}` }, { node: `type:${t.id}` });
  ok(o.kind === 'mapper' && o.stream === s.streams[1].id && o.objectType === t.id, 'stream → twin type opens the mapper on it', o);
  const o2 = connect(def, { node: `src:${s.id}`, handle: 'out' }, { node: `type:${t.id}` });
  ok(o2.kind === 'mapper' && o2.stream === undefined, 'collapsed source asks which stream', o2);
}

// A twin type onto a rule changes what it watches, after asking.
{
  const def = fresh();
  const r = def.rules[0];
  const t = def.objectTypes.find((x) => x.id !== r.objectType && !x.interfaces?.includes(r.objectType) && x.id !== 'alert')!;
  const o = connect(def, { node: `type:${t.id}` }, { node: `rule:${r.id}` });
  ok(o.kind === 'apply' && !!o.confirm, 'type → rule asks first', o);
  if (o.kind === 'apply') o.apply(def);
  ok(def.rules[0].objectType === t.id, 'the rule now watches the type');
  const dom = connect(def, { node: 'dom:fleet' }, { node: `rule:${r.id}` });
  ok(dom.kind === 'refuse', 'a domain cannot feed a rule');
  ok(connect(def, { node: `type:${t.id}` }, { node: 'vision' }).kind === 'refuse', 'nothing is drawn into Vision');
  ok(connect(def, { node: `type:${t.id}` }, { node: `src:${DEMO_SOURCE}` }).kind === 'refuse', 'nothing is drawn into a source');
}

// "+" after a twin type: a rule (off, with a condition that compiles) and a webhook.
{
  const def = fresh();
  const t = def.objectTypes.find((x) => x.properties.some((p) => p.thresholds && p.type === 'number'))!;
  const steps = nextSteps(def, { node: `type:${t.id}`, handle: 'out' });
  const rule = steps.find((s) => s.id === `rule:${t.id}`);
  ok(!!rule && rule.run.kind === 'apply', '+ offers an alert rule', steps.map((s) => s.id));
  const before = def.rules.length;
  if (rule?.run.kind === 'apply') rule.run.apply(def);
  const added = def.rules[def.rules.length - 1];
  ok(def.rules.length === before + 1 && !added.enabled && exprProblem(added.when) === null && added.objectType === t.id, 'the new rule is off and its condition compiles', added);
  const hook = steps.find((s) => s.id === 'hook');
  if (hook?.run.kind === 'apply') hook.run.apply(def);
  const w = def.integrations!.webhooks[def.integrations!.webhooks.length - 1];
  ok(w && !w.enabled && w.url === '' && w.objectTypes?.join() === t.id, 'the new webhook is off and limited to the type', w);
  // Removing its only type would widen it to every twin: ask first.
  const un = removeEdge(def, { node: `type:${t.id}` }, { node: `hook:${w.id}` });
  ok(un.kind === 'apply' && !!un.confirm, 'removing the last type from a webhook asks first', un);
  ok(nextSteps(def, { node: `src:${DEMO_SOURCE}`, handle: 'out' }).every((s) => s.run.kind === 'mapper'), '+ after a source maps its streams');
}

// Twin types: add, refuse a duplicate, refuse deleting one in use, delete an unused one.
{
  const def = fresh();
  const o = newType(def, 'Water truck', 'Fleet');
  ok(o.kind === 'apply', 'a new twin type can be added', o);
  if (o.kind === 'apply') o.apply(def);
  const t = def.objectTypes.find((x) => x.id === 'water-truck');
  ok(t?.category === 'Fleet' && t.properties.length === 2, 'it lands in its domain with a name and an area', t);
  ok(newType(def, 'Water truck', 'Fleet').kind === 'refuse', 'a duplicate is refused');
  const used = def.mappings[0].objectType;
  ok(removeNode(def, `type:${used}`).kind === 'refuse', 'a twin type in use cannot be deleted');
  const del = removeNode(def, 'type:water-truck');
  if (del.kind === 'apply') del.apply(def);
  ok(!def.objectTypes.some((x) => x.id === 'water-truck'), 'an unused twin type is deleted');
}

// Deleting lines and nodes.
{
  const def = fresh();
  const m = def.mappings[0];
  const o = removeEdge(def, { node: `pipe:${m.id}` }, { node: `type:${m.objectType}` }, [m.id]);
  ok(o.kind === 'apply' && !!o.confirm, 'deleting a pipeline line asks first');
  if (o.kind === 'apply') o.apply(def);
  ok(!def.mappings.some((x) => x.id === m.id), 'the pipeline is gone');
  const src = def.sources.find((s) => !(def.vaEngines ?? []).some((e) => e.source === s.id))!;
  const n = def.mappings.filter((x) => x.source === src.id).length;
  const ds = removeNode(def, `src:${src.id}`);
  if (ds.kind === 'apply') ds.apply(def);
  ok(!def.sources.some((s) => s.id === src.id) && !def.mappings.some((x) => x.source === src.id), `deleting a source takes its ${n} pipeline(s) with it`);
  const eng = (def.vaEngines ?? [])[0];
  if (eng) ok(removeNode(def, `src:${eng.source}`).kind === 'refuse', 'a source an AI engine reads cannot be deleted');
  ok(removeNode(def, 'vision').kind === 'refuse' && removeNode(def, 'alerts').kind === 'refuse', 'Vision and Alerts stay');
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
