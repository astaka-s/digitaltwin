/**
 * The flow canvas's editing: what drawing a line, "+" and deleting do to the
 * definition, checked on the coal-mining package.
 * Run: node --import tsx apps/studio/test/flow.test.mts
 */
import type { PackageDef } from '@platform/contracts';
import { exprProblem } from '@platform/runtime';
import { coalMining, DEMO_SOURCE } from '@platform/coal-mining';
import { buildFlow, pathOf } from '../src/flow/graph.ts';
import { flowRows, fullGraph, rowsCsv } from '../src/flow/rows.ts';
import { addMenu, connect, newType, nextSteps, removeEdge, removeNode } from '../src/flow/actions.ts';
import type { ActionTypeDef, ErpSystemDef } from '@platform/contracts';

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

// ── Phase 3: what follows an alert, the historian, templates ──
{
  const def = fresh();
  const rule = def.rules[0];
  // A webhook for one rule's alerts.
  const steps = nextSteps(def, { node: `rule:${rule.id}`, handle: 'out' });
  const hookStep = steps.find((x) => x.id === 'hook');
  if (hookStep?.run.kind === 'apply') hookStep.run.apply(def);
  const w = def.integrations!.webhooks.at(-1)!;
  ok(w.rules?.join() === rule.id && w.events.includes('alert.opened'), '+ after a rule adds a webhook for its alerts', w);
  let g = buildFlow({ def, report: null, live: false, rates: {}, expanded: new Set() });
  ok(g.edges.some((e) => e.source === `rule:${rule.id}` && e.target === `hook:${w.id}`) && !g.edges.some((e) => e.source === 'alerts' && e.target === `hook:${w.id}`), 'the line runs from the rule, not from all alerts');
  ok(steps.some((x) => x.id === 'erp' && x.run.kind === 'tab'), 'without an ERP, + offers to connect one');
  // Another rule onto the same webhook.
  const r2 = def.rules[1];
  const o = connect(def, { node: `rule:${r2.id}` }, { node: `hook:${w.id}` });
  if (o.kind === 'apply') o.apply(def);
  ok(def.integrations!.webhooks.at(-1)!.rules!.length === 2, 'a second rule can feed the webhook');
  // Removing the last rule stops alerts altogether (asks first).
  for (const r of [rule.id, r2.id]) {
    const x = removeEdge(def, { node: `rule:${r}` }, { node: `hook:${w.id}` });
    if (x.kind === 'apply') x.apply(def);
  }
  const w2 = def.integrations!.webhooks.at(-1)!;
  ok(!w2.rules && !w2.events.some((e) => e.startsWith('alert.')), 'without rules left, the webhook sends no alerts', w2);

  // ERP: a request for each alert.
  def.integrations!.erpSystems = [{ id: 'sap', label: 'SAP PM', kind: 'sap', baseUrl: 'https://erp', enabled: true } as unknown as ErpSystemDef];
  const act: ActionTypeDef = {
    id: 'raise-notification', label: 'Maintenance request', objectType: 'alert',
    params: [{ id: 'target', label: 'Alert', type: 'object', objectType: 'alert', required: true }, { id: 'text', label: 'What', type: 'string', required: true }, { id: 'priority', label: 'Priority', type: 'string', required: true }],
    effects: [], writeBack: { system: 'sap', operation: 'notification', body: '{}', approval: 'one' } as ActionTypeDef['writeBack'],
  };
  def.actionTypes.push(act);
  const e = connect(def, { node: `rule:${rule.id}` }, { node: 'erp:sap' });
  ok(e.kind === 'apply' && /approver/.test(e.confirm ?? ''), 'rule → ERP asks first and says it waits for approval', e);
  if (e.kind === 'apply') e.apply(def);
  const then = def.rules[0].then?.[0];
  ok(then?.action === act.id && then.params?.text === '{title}: {detail}' && /^[234]$/.test(then.params?.priority ?? ''), 'the rule runs the action with values from the alert', then);
  g = buildFlow({ def, report: null, live: false, rates: {}, expanded: new Set() });
  ok(g.edges.some((x) => x.source === `rule:${rule.id}` && x.target === 'erp:sap' && x.label?.includes('automatic')), 'the line rule → ERP is drawn');
  ok(connect(def, { node: `rule:${rule.id}` }, { node: 'erp:sap' }).kind === 'refuse', 'the same request twice is refused');
  const un = removeEdge(def, { node: `rule:${rule.id}` }, { node: 'erp:sap' }, [act.id]);
  if (un.kind === 'apply') un.apply(def);
  ok(!def.rules[0].then, 'deleting the line stops it');

  // Historian.
  const t = def.objectTypes.find((x) => x.id === 'haul-truck')!;
  const h = connect(def, { node: `type:${t.id}` }, { node: 'historian' });
  if (h.kind === 'apply') h.apply(def);
  ok(def.historian?.enabled && def.historian.objectTypes.join() === t.id && def.historian.everySeconds > 0, 'type → Historian keeps it', def.historian);
  const dom = connect(def, { node: 'dom:vehicles' }, { node: 'historian' });
  if (dom.kind === 'apply') dom.apply(def);
  ok(def.historian!.objectTypes.length > 1, 'a domain → Historian keeps all its types', def.historian);
  g = buildFlow({ def, report: null, live: false, rates: {}, expanded: new Set() });
  const he = g.edges.find((x) => x.target === 'historian');
  ok(g.nodes.some((n) => n.id === 'historian') && he?.refs?.length === def.historian!.objectTypes.length, 'one line from the collapsed domain stands for all its kept types', he);
  ok(connect(def, { node: 'alerts' }, { node: 'historian' }).kind === 'refuse', 'alerts are not drawn into the historian');
  const off = removeEdge(def, { node: 'dom:vehicles' }, { node: 'historian' }, he!.refs);
  if (off.kind === 'apply') off.apply(def);
  ok(def.historian!.objectTypes.length === 0, 'deleting the line stops keeping them');
  const plus = nextSteps(def, { node: `type:${t.id}`, handle: 'out' });
  ok(plus.some((x) => x.id === 'history'), '+ after a twin type offers to keep its history');

  // Deleting a rule takes it off webhooks.
  const d3 = fresh();
  const hs = nextSteps(d3, { node: `rule:${d3.rules[0].id}` }).find((x) => x.id === 'hook');
  if (hs?.run.kind === 'apply') hs.run.apply(d3);
  const rm = removeNode(d3, `rule:${d3.rules[0].id}`);
  if (rm.kind === 'apply') rm.apply(d3);
  ok(!d3.integrations!.webhooks.at(-1)!.rules?.length, 'deleting a rule takes it off its webhooks');
  ok(addMenu().some((x) => x.run.kind === 'dialog' && x.run.dialog === 'tracker') && addMenu().some((x) => x.run.kind === 'dialog' && x.run.dialog === 'kit'), 'Add offers the kit templates');
}

// ── Phase 4: a node's path ──
{
  const def = fresh();
  const g = buildFlow({ def, report: null, live: false, rates: {}, expanded: new Set(['dom:Vehicles', 'src:demo-haul-truck']) });
  const p = pathOf(g, 'type:haul-truck');
  const pipes = def.mappings.filter((m) => m.objectType === 'haul-truck').map((m) => `pipe:${m.id}`);
  ok(pipes.every((x) => p.nodes.has(x)) && p.nodes.has('src:demo-haul-truck'), 'upstream: its pipelines and source', [...p.nodes]);
  ok(p.nodes.has('vision') && p.nodes.has('alerts') && p.nodes.has('dom:vehicles'), 'downstream: rules, alerts, Vision; its domain box stays lit', [...p.nodes]);
  ok(!p.nodes.has('type:excavator') && !pipes.some((x) => x.includes('excavator')), 'other twin types are not on it');
  ok(![...p.edges].some((id) => g.edges.find((e) => e.id === id)?.kind === 'relation'), 'relations are not followed');
  const d = pathOf(g, 'dom:vehicles');
  ok(d.nodes.has('type:excavator') && d.nodes.has('type:haul-truck'), 'an open domain lights all its types');
}

// The table view: every step of the fully opened canvas, in canvas order, with both ends of each line.
{
  const def = fresh();
  const rows = flowRows(def, null, false, {});
  const g = fullGraph(def, null, false, {});
  const steps = g.nodes.filter((n) => n.type !== 'lane');
  ok(rows.length === steps.length && new Set(rows.map((r) => r.id)).size === rows.length, 'one row per canvas step', [rows.length, steps.length]);
  ok(def.objectTypes.filter((t) => t.id !== 'alert').every((t) => rows.some((r) => r.id === `type:${t.id}`)), 'every twin type has a row');
  ok(def.mappings.filter((m) => m.objectType !== 'alert').every((m) => rows.some((r) => r.kind === 'pipeline' && r.id.includes(m.id))), 'every pipeline has a row');
  const lanes = rows.map((r) => r.lane);
  const order = ['agents', 'sources', 'pipelines', 'atlas', 'intelligence', 'vision', 'outputs'];
  ok(lanes.every((l, i) => i === 0 || order.indexOf(lanes[i - 1]) <= order.indexOf(l)), 'rows follow the stages left to right');
  const pipe = rows.find((r) => r.kind === 'pipeline')!;
  ok(pipe.from.some((l) => l.id.startsWith('src:') || l.id.startsWith('stream:')) && pipe.to.some((l) => l.id.startsWith('type:')), 'a pipeline is fed by a source and feeds a twin type', [pipe.from, pipe.to]);
  for (const r of rows) for (const l of r.to) if (!rows.some((x) => x.id === l.id)) { ok(false, 'every link points at a row', l); break; }
  const typed = rows.filter((r) => r.kind === 'type' && r.openKey);
  ok(typed.length > 0 && typed.every((r) => r.openKey!.startsWith('dom:')), 'a twin type knows which domain to open on the canvas');
  const csv = rowsCsv(rows).split('\n');
  ok(csv.length === rows.length + 1 && csv[0].startsWith('Stage,Kind,Name'), 'CSV has a header and a line per row');
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
