import type { ActionTypeDef, ObjectTypeDef, PackageDef, RuleDef, RuleStepDef, WebhookDef, EventType } from '@platform/contracts';
import { domainOf } from './graph';

/**
 * What the canvas does to the definition: drawing a line, the "+" menu after
 * an output, and deleting. Pure: each returns what to change (applied to the
 * draft by the caller), what to ask first, or why it cannot be done.
 */

export interface End {
  node: string;
  handle?: string | null;
}

export type Outcome =
  | { kind: 'apply'; apply: (d: PackageDef) => void; done: string; confirm?: string; select?: string }
  | { kind: 'mapper'; source: string; stream?: string; objectType?: string }
  | { kind: 'refuse'; reason: string }
  | { kind: 'choose'; title: string; items: NextStep[] };

export interface NextStep {
  id: string;
  label: string;
  icon: string;
  hint?: string;
  run: Outcome | { kind: 'tab'; tab: 'integrations' | 'sources' | 'agents'; done?: string } | { kind: 'dialog'; dialog: 'add-source' | 'tracker' | 'kit' | 'new-object' } | { kind: 'new-type' };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const prefix = (id: string) => id.split(':')[0];
const rest = (id: string) => id.slice(id.indexOf(':') + 1);

/** The twin types a canvas node stands for (a type, or every type in a domain). */
export function typesAt(def: PackageDef, node: string): ObjectTypeDef[] {
  if (node.startsWith('type:')) return def.objectTypes.filter((t) => t.id === rest(node));
  if (node.startsWith('dom:')) return def.objectTypes.filter((t) => t.id !== 'alert' && slug(domainOf(t)) === rest(node));
  return [];
}
const typesOf = (def: PackageDef, idOrIface: string) => def.objectTypes.filter((t) => t.id === idOrIface || t.interfaces?.includes(idOrIface));
const names = (ts: ObjectTypeDef[]) => (ts.length > 3 ? `${ts.slice(0, 3).map((t) => t.label).join(', ')} and ${ts.length - 3} more` : ts.map((t) => t.label).join(', '));
const unique = (base: string, taken: string[]) => {
  if (!taken.includes(base)) return base;
  let n = 2;
  while (taken.includes(`${base}-${n}`)) n++;
  return `${base}-${n}`;
};
const ALERT_EVENTS: EventType[] = ['alert.opened', 'alert.closed'];
const PRIORITY: Record<RuleDef['severity'], string> = { critical: '2', warning: '3', info: '4' };

/** ERP actions that can run on an alert, by system. */
export const alertActions = (def: PackageDef, system?: string) => def.actionTypes.filter((a) => a.writeBack && (!system || a.writeBack.system === system) && def.objectTypes.some((t) => t.id === 'alert' && (a.objectType === 'alert' || t.interfaces?.includes(a.objectType))));

/** A rule's next step: the action, with its values taken from each alert. */
export function ruleStep(rule: RuleDef, a: ActionTypeDef): RuleStepDef {
  const params: Record<string, string> = {};
  for (const p of a.params) {
    if (p.id === 'target' || p.type === 'object') continue;
    if (/priority/i.test(p.id)) params[p.id] = PRIORITY[rule.severity];
    else if (p.type === 'string') params[p.id] = '{title}: {detail}';
  }
  return { action: a.id, params };
}

function runAction(def: PackageDef, rule: RuleDef, a: ActionTypeDef): Outcome {
  if ((rule.then ?? []).some((x) => x.action === a.id)) return { kind: 'refuse', reason: `“${rule.label}” already does “${a.label}”.` };
  const sys = def.integrations?.erpSystems?.find((x) => x.id === a.writeBack!.system);
  const appr = a.writeBack!.approval === 'none' ? 'It is sent at once.' : a.writeBack!.approval === 'one' ? 'Each one waits for an approver before it is sent.' : 'Each one needs two people to approve before it is sent.';
  return {
    kind: 'apply',
    confirm: `Every alert “${rule.label}” opens will create “${a.label}” in ${sys?.label ?? a.writeBack!.system}. ${appr}`,
    done: `“${rule.label}” now creates “${a.label}” for each alert`,
    apply: (d) => {
      const r = d.rules.find((x) => x.id === rule.id)!;
      r.then = [...(r.then ?? []), ruleStep(rule, a)];
    },
  };
}

const HISTORIAN_DEFAULT = { enabled: true, objectTypes: [] as string[], everySeconds: 10, keepHours: 6 };
function keepHistory(def: PackageDef, types: ObjectTypeDef[]): Outcome {
  const had = def.historian?.enabled ? def.historian.objectTypes : [];
  const add = types.filter((t) => !had.includes(t.id));
  if (!add.length) return { kind: 'refuse', reason: `The historian already keeps ${names(types)}.` };
  const numbers = add.reduce((n, t) => n + t.properties.filter((p) => p.type === 'number' || p.type === 'integer').length, 0);
  if (!numbers) return { kind: 'refuse', reason: `${names(add)} ha${add.length === 1 ? 's' : 've'} no number values to keep.` };
  return {
    kind: 'apply',
    done: `The historian will keep ${names(add)} (${numbers} number values) once published`,
    apply: (d) => {
      const h = (d.historian ??= { ...HISTORIAN_DEFAULT });
      h.objectTypes = [...new Set([...(h.enabled ? h.objectTypes : []), ...add.map((t) => t.id)])];
      h.enabled = true;
    },
  };
}

/** Drawing a line from one node to another. */
export function connect(def: PackageDef, from: End, to: End): Outcome {
  const a = prefix(from.node);
  const b = prefix(to.node);
  if (from.node === to.node) return { kind: 'refuse', reason: 'A node cannot feed itself.' };
  if (b === 'vision') return { kind: 'refuse', reason: 'Vision already shows every twin, its cards and the alert feed.' };

  // A source's stream into the Atlas: the mapper, with the type chosen when the line ends on one.
  if (a === 'src' && (b === 'type' || b === 'dom')) {
    const src = def.sources.find((s) => s.id === rest(from.node));
    if (!src) return { kind: 'refuse', reason: 'Unknown source.' };
    const stream = from.handle?.startsWith('s:') ? from.handle.slice(2) : src.streams.length === 1 ? src.streams[0].id : undefined;
    const types = typesAt(def, to.node);
    return { kind: 'mapper', source: src.id, stream, objectType: types.length === 1 ? types[0].id : undefined };
  }
  if (a === 'agent' && b === 'src') {
    const src = def.sources.find((s) => s.id === rest(to.node));
    const agent = (def.agents ?? []).find((x) => x.id === rest(from.node));
    if (!src || !agent) return { kind: 'refuse', reason: 'Unknown agent or source.' };
    if (src.runsOn === 'agent' && src.agentId === agent.id) return { kind: 'refuse', reason: `${src.label} already runs on ${agent.label}.` };
    return {
      kind: 'apply',
      confirm: `Run “${src.label}” on the site agent “${agent.label}”? It then reads from inside the site network, and is tested through the agent.`,
      done: `${src.label} now runs on ${agent.label}`,
      apply: (d) => {
        const s = d.sources.find((x) => x.id === src.id)!;
        s.runsOn = 'agent';
        s.agentId = agent.id;
      },
    };
  }
  if ((a === 'type' || a === 'dom') && b === 'rule') {
    const rule = def.rules.find((r) => r.id === rest(to.node));
    const types = typesAt(def, from.node);
    if (!rule) return { kind: 'refuse', reason: 'Unknown rule.' };
    if (a === 'dom') return { kind: 'refuse', reason: 'A rule watches one twin type (or a trait). Open the domain and draw the line from a twin type.' };
    const t = types[0];
    if (rule.objectType === t.id) return { kind: 'refuse', reason: `“${rule.label}” already watches ${t.label}.` };
    const now = typesOf(def, rule.objectType);
    return {
      kind: 'apply',
      confirm: `Make “${rule.label}” watch ${t.label} instead of ${names(now) || rule.objectType}? Its condition must use ${t.label}’s values.`,
      done: `“${rule.label}” now watches ${t.label}`,
      apply: (d) => (d.rules.find((r) => r.id === rule.id)!.objectType = t.id),
    };
  }
  if ((a === 'type' || a === 'dom') && b === 'api') {
    const types = typesAt(def, from.node);
    const c = def.integrations?.apiClients.find((x) => x.id === rest(to.node));
    if (!c) return { kind: 'refuse', reason: 'Unknown API client.' };
    if (c.scopes.includes('read:*')) return { kind: 'refuse', reason: `${c.label} can already read every twin.` };
    const add = types.filter((t) => !c.scopes.includes(`read:${t.id}`));
    if (!add.length) return { kind: 'refuse', reason: `${c.label} can already read ${names(types)}.` };
    return {
      kind: 'apply',
      done: `${c.label} can now read ${names(add)}`,
      apply: (d) => d.integrations!.apiClients.find((x) => x.id === c.id)!.scopes.push(...add.map((t) => `read:${t.id}`)),
    };
  }
  if ((a === 'type' || a === 'dom') && b === 'hook') {
    const types = typesAt(def, from.node);
    const w = def.integrations?.webhooks.find((x) => x.id === rest(to.node));
    if (!w) return { kind: 'refuse', reason: 'Unknown webhook.' };
    const had = w.objectTypes ?? [];
    const add = types.filter((t) => !had.includes(t.id));
    if (!add.length) return { kind: 'refuse', reason: `${w.label} already sends events about ${names(types)}.` };
    return {
      kind: 'apply',
      confirm: had.length ? undefined : `${w.label} sends events about every twin now. Limit it to ${names(add)}?`,
      done: `${w.label} sends events about ${names(add)}`,
      apply: (d) => {
        const x = d.integrations!.webhooks.find((y) => y.id === w.id)!;
        x.objectTypes = [...(x.objectTypes ?? []), ...add.map((t) => t.id)];
        if (!x.events.some((e) => e.startsWith('object.') || e === 'level.changed')) x.events.push('level.changed');
      },
    };
  }
  if (a === 'alerts' && b === 'hook') {
    const w = def.integrations?.webhooks.find((x) => x.id === rest(to.node));
    if (!w) return { kind: 'refuse', reason: 'Unknown webhook.' };
    if (ALERT_EVENTS.every((e) => w.events.includes(e))) return { kind: 'refuse', reason: `${w.label} already sends alerts.` };
    return { kind: 'apply', done: `${w.label} sends alerts as they open and close`, apply: (d) => (d.integrations!.webhooks.find((y) => y.id === w.id)!.events = [...new Set([...w.events, ...ALERT_EVENTS])]) };
  }
  if (a === 'rule' && b === 'hook') {
    const rule = def.rules.find((r) => r.id === rest(from.node));
    const w = def.integrations?.webhooks.find((x) => x.id === rest(to.node));
    if (!rule || !w) return { kind: 'refuse', reason: 'Unknown rule or webhook.' };
    if (w.rules?.includes(rule.id)) return { kind: 'refuse', reason: `${w.label} already sends “${rule.label}” alerts.` };
    const all = !w.rules?.length && w.events.some((e) => e.startsWith('alert.'));
    return {
      kind: 'apply',
      confirm: all ? `${w.label} sends every alert now. Send only alerts from “${rule.label}” (and other rules you connect)?` : undefined,
      done: `${w.label} sends “${rule.label}” alerts`,
      apply: (d) => {
        const x = d.integrations!.webhooks.find((y) => y.id === w.id)!;
        x.rules = [...(x.rules ?? []), rule.id];
        x.events = [...new Set([...x.events, ...ALERT_EVENTS])];
      },
    };
  }
  if (a === 'rule' && b === 'erp') {
    const rule = def.rules.find((r) => r.id === rest(from.node));
    if (!rule) return { kind: 'refuse', reason: 'Unknown rule.' };
    const acts = alertActions(def, rest(to.node));
    if (!acts.length) return { kind: 'refuse', reason: 'This ERP has no action on alerts yet. Apply the “Alert → maintenance request” recipe on the ERP page first.' };
    if (acts.length === 1) return runAction(def, rule, acts[0]);
    return { kind: 'choose', title: 'Which request?', items: acts.map((x) => ({ id: x.id, label: x.label, icon: 'briefcase', run: runAction(def, rule, x) })) };
  }
  if ((a === 'type' || a === 'dom') && b === 'historian') return keepHistory(def, typesAt(def, from.node));
  if (b === 'historian') return { kind: 'refuse', reason: a === 'alerts' || a === 'rule' ? 'Alerts are kept already, in the alert history.' : 'The historian keeps twins’ values: draw the line from a twin type.' };
  if (b === 'erp') return { kind: 'refuse', reason: 'An ERP request starts from a rule (automatic, for each alert it opens) or from a person in Vision.' };
  if ((a === 'type' || a === 'dom') && (b === 'type' || b === 'dom')) return { kind: 'refuse', reason: 'A relation needs the value that holds the other twin’s id: add it on the twin type’s page (Relations).' };
  if (b === 'src' || b === 'agent') return { kind: 'refuse', reason: 'Sources and agents start a flow: draw lines out of them.' };
  if (b === 'pipe') return { kind: 'refuse', reason: 'A pipeline belongs to one stream. Draw from a source’s stream to a twin type for a new one.' };
  if (b === 'alerts') return { kind: 'refuse', reason: 'Alerts come from rules, AI engines and geofences. Use + after a twin type to add a rule.' };
  if (b === 'rule') return { kind: 'refuse', reason: 'A rule watches a twin type: draw the line from one.' };
  return { kind: 'refuse', reason: 'These two cannot be connected.' };
}

/** A new rule on a type, off until it is checked: a limit from its thresholds when it has one. */
export function newRule(def: PackageDef, t: ObjectTypeDef): RuleDef {
  const p = t.properties.find((x) => x.thresholds && x.type === 'number');
  const when = p ? `${p.id} ${p.thresholds!.direction === 'below' ? '<' : '>='} ${p.thresholds!.alarm}` : 'false';
  return {
    id: unique(`rule-${t.id}`, def.rules.map((r) => r.id)),
    label: p ? `${t.label}: ${p.label.toLowerCase()} ${p.thresholds!.direction === 'below' ? 'low' : 'high'}` : `New rule on ${t.label}`,
    objectType: t.id,
    when,
    forSeconds: 10,
    severity: 'warning',
    autoClear: true,
    enabled: false,
    message: p ? `{id}: ${p.label.toLowerCase()} {${p.id}}${p.unit ? ` ${p.unit}` : ''}` : '{id}: check this twin',
  };
}

export function newWebhook(def: PackageDef, label: string, events: EventType[], objectTypes?: string[]): WebhookDef {
  return { id: unique(`hook-${slug(label)}`, (def.integrations?.webhooks ?? []).map((w) => w.id)), label, url: '', events, objectTypes, enabled: false, throttleSeconds: 60 };
}

const ensureIntegrations = (d: PackageDef) => (d.integrations ??= { apiClients: [], webhooks: [] });

/** The "+" menu after an output: what can follow it. */
export function nextSteps(def: PackageDef, from: End): NextStep[] {
  const a = prefix(from.node);
  const out: NextStep[] = [];
  if (a === 'src') {
    const src = def.sources.find((s) => s.id === rest(from.node));
    if (!src) return [];
    const streams = from.handle?.startsWith('s:') ? src.streams.filter((s) => s.id === from.handle!.slice(2)) : src.streams;
    for (const s of streams.slice(0, 12)) {
      const mapped = def.mappings.some((m) => m.source === src.id && m.stream === s.id);
      out.push({ id: `map:${s.id}`, label: `${mapped ? 'Edit the mapping of' : 'Map'} “${s.label}” into a twin type…`, icon: 'flow', run: { kind: 'mapper', source: src.id, stream: s.id } });
    }
    return out;
  }
  if (a === 'type' || a === 'dom') {
    const types = typesAt(def, from.node).slice(0, 8);
    for (const t of types) {
      const r = newRule(def, t);
      out.push({ id: `rule:${t.id}`, label: `Alert rule on ${t.label}`, icon: 'bell', hint: r.when === 'false' ? 'starts off; write its condition' : `starts off: ${r.when}`, run: { kind: 'apply', done: `Added “${r.label}” (off until you turn it on)`, select: `rule:${r.id}`, apply: (d) => d.rules.push(r) } });
    }
    const all = typesAt(def, from.node);
    const label = all.length === 1 ? all[0].label : rest(from.node).replace(/-/g, ' ');
    const w = newWebhook(def, `Webhook: ${label}`, ['level.changed'], all.map((t) => t.id));
    out.push({ id: 'hook', label: `Webhook when ${label} changes level`, icon: 'link', hint: 'starts off; add its URL', run: { kind: 'apply', done: `Added ${w.label} (off until it has a URL)`, select: `hook:${w.id}`, apply: (d) => ensureIntegrations(d).webhooks.push(w) } });
    const keep = keepHistory(def, all);
    if (keep.kind === 'apply') out.push({ id: 'history', label: `Keep the history of ${label}`, icon: 'history', hint: 'trends in Vision, past values in the API', run: { ...keep, select: 'historian' } });
    out.push({ id: 'api', label: `API client that reads ${label}…`, icon: 'plug', hint: 'on the API page (its key is shown once)', run: { kind: 'tab', tab: 'integrations', done: 'Add the client under API clients, then draw a line to it.' } });
    return out;
  }
  if (a === 'rule') {
    const rule = def.rules.find((r) => r.id === rest(from.node));
    if (!rule) return [];
    const w = { ...newWebhook(def, `Webhook: ${rule.label}`, ALERT_EVENTS), rules: [rule.id] };
    out.push({ id: 'hook', label: `Webhook for “${rule.label}” alerts`, icon: 'link', hint: 'starts off; add its URL', run: { kind: 'apply', done: `Added ${w.label} (off until it has a URL)`, select: `hook:${w.id}`, apply: (d) => ensureIntegrations(d).webhooks.push(w) } });
    const acts = alertActions(def);
    for (const x of acts) {
      const sys = def.integrations?.erpSystems?.find((e) => e.id === x.writeBack!.system);
      const o = runAction(def, rule, x);
      if (o.kind === 'apply') out.push({ id: `act:${x.id}`, label: `${x.label} in ${sys?.label ?? x.writeBack!.system}, for each alert`, icon: 'briefcase', hint: x.writeBack!.approval === 'none' ? 'sent at once' : 'waits for approval', run: o });
    }
    if (!acts.length) out.push({ id: 'erp', label: 'Maintenance request in the ERP…', icon: 'briefcase', hint: 'connect an ERP first', run: { kind: 'tab', tab: 'integrations', done: 'Connect an ERP and apply the “Alert → maintenance request” recipe, then draw a line from the rule to the ERP.' } });
    return out;
  }
  if (a === 'alerts') {
    const w = newWebhook(def, 'Webhook: alerts', ALERT_EVENTS);
    out.push({ id: 'hook', label: 'Webhook for alerts', icon: 'link', hint: 'starts off; add its URL', run: { kind: 'apply', done: `Added ${w.label} (off until it has a URL)`, select: `hook:${w.id}`, apply: (d) => ensureIntegrations(d).webhooks.push(w) } });
    return out;
  }
  if (a === 'agent') {
    for (const s of def.sources.filter((x) => x.runsOn !== 'agent').slice(0, 8)) {
      const o = connect(def, from, { node: `src:${s.id}` });
      if (o.kind === 'apply') out.push({ id: `run:${s.id}`, label: `Run “${s.label}” on this agent`, icon: 'server', run: o });
    }
    return out;
  }
  return out;
}

/** The canvas's own "Add" menu. */
export function addMenu(): NextStep[] {
  return [
    { id: 'source', label: 'New object', icon: 'database', hint: 'a device, system or list the twin reads', run: { kind: 'dialog', dialog: 'new-object' } },
    { id: 'type', label: 'Twin type', icon: 'cube', hint: 'a kind of asset in the Atlas', run: { kind: 'new-type' } },
    { id: 'agent', label: 'Site agent', icon: 'server', hint: 'on the Site agents page', run: { kind: 'tab', tab: 'agents' } },
    { id: 'api', label: 'API client', icon: 'plug', hint: 'on the API page', run: { kind: 'tab', tab: 'integrations' } },
    { id: 'tpl-tracker', label: 'Template: vehicle GPS tracker', icon: 'gps', hint: 'source, mappings, alerts; step by step', run: { kind: 'dialog', dialog: 'tracker' } },
    { id: 'tpl-dms', label: 'Template: driver monitoring', icon: 'cctv', hint: 'in-cab camera, operators, fatigue alerts', run: { kind: 'dialog', dialog: 'kit' } },
  ];
}

/** A new twin type in a domain. */
export function newType(def: PackageDef, label: string, domain: string): Outcome {
  const name = label.trim();
  if (!name) return { kind: 'refuse', reason: 'Give it a name.' };
  const id = slug(name);
  if (def.objectTypes.some((t) => t.id === id)) return { kind: 'refuse', reason: `There is already a twin type “${name}”.` };
  const t: ObjectTypeDef = {
    id,
    label: name,
    plural: name.endsWith('s') ? name : `${name}s`,
    icon: 'cube',
    category: domain.trim() || 'Other',
    titleTemplate: '{name}',
    zoneProperty: 'zone',
    properties: [
      { id: 'name', label: 'Name', type: 'string', systemOfRecord: 'erp' },
      { id: 'zone', label: 'Area', type: 'string', systemOfRecord: 'platform' },
    ],
  };
  return { kind: 'apply', done: `Added the twin type ${name} to ${t.category}. Map a stream into it to fill it.`, select: `type:${id}`, apply: (d) => d.objectTypes.push(t) };
}

/** Deleting a node. */
export function removeNode(def: PackageDef, node: string): Outcome {
  const a = prefix(node);
  const id = rest(node);
  if (a === 'pipe') {
    const m = def.mappings.find((x) => x.id === id);
    if (!m) return { kind: 'refuse', reason: 'Unknown pipeline.' };
    return { kind: 'apply', confirm: `Delete this pipeline? Records from “${m.stream}” stop updating its twins.`, done: 'Pipeline deleted', apply: (d) => (d.mappings = d.mappings.filter((x) => x.id !== id)) };
  }
  if (a === 'rule') {
    const r = def.rules.find((x) => x.id === id);
    if (!r) return { kind: 'refuse', reason: 'Unknown rule.' };
    return {
      kind: 'apply',
      confirm: `Delete the rule “${r.label}”?`,
      done: `Deleted “${r.label}”`,
      apply: (d) => {
        d.rules = d.rules.filter((x) => x.id !== id);
        for (const w of d.integrations?.webhooks ?? []) if (w.rules?.includes(id)) w.rules = w.rules.filter((x) => x !== id);
      },
    };
  }
  if (a === 'hook') return { kind: 'apply', confirm: 'Delete this webhook?', done: 'Webhook deleted', apply: (d) => (d.integrations!.webhooks = d.integrations!.webhooks.filter((x) => x.id !== id)) };
  if (a === 'api') return { kind: 'apply', confirm: 'Delete this API client? Its key stops working.', done: 'API client deleted', apply: (d) => (d.integrations!.apiClients = d.integrations!.apiClients.filter((x) => x.id !== id)) };
  if (a === 'src') {
    const s = def.sources.find((x) => x.id === id);
    if (!s) return { kind: 'refuse', reason: 'Unknown source.' };
    const ms = def.mappings.filter((m) => m.source === id);
    const engines = (def.vaEngines ?? []).filter((e) => e.source === id);
    if (engines.length) return { kind: 'refuse', reason: `${engines.map((e) => e.label).join(', ')} reads this source. Remove it under Cameras & AI first.` };
    return { kind: 'apply', confirm: `Delete the source “${s.label}” and its ${ms.length} pipeline${ms.length === 1 ? '' : 's'}? Its twins stop updating.`, done: `Deleted ${s.label}`, apply: (d) => ((d.sources = d.sources.filter((x) => x.id !== id)), (d.mappings = d.mappings.filter((m) => m.source !== id))) };
  }
  if (a === 'type') {
    const t = def.objectTypes.find((x) => x.id === id);
    if (!t) return { kind: 'refuse', reason: 'Unknown twin type.' };
    const users = [
      ...def.mappings.filter((m) => m.objectType === id).map(() => 'a pipeline'),
      ...def.rules.filter((r) => r.objectType === id).map((r) => `the rule “${r.label}”`),
      ...def.linkTypes.filter((l) => l.from === id || l.to === id).map((l) => `the relation “${l.label}”`),
      ...def.actionTypes.filter((x) => x.objectType === id).map((x) => `the action “${x.label}”`),
    ];
    if (users.length) return { kind: 'refuse', reason: `${t.label} is used by ${[...new Set(users)].slice(0, 4).join(', ')}. Remove those first.` };
    return {
      kind: 'apply',
      confirm: `Delete the twin type ${t.label}?`,
      done: `Deleted ${t.label}`,
      apply: (d) => {
        d.objectTypes = d.objectTypes.filter((x) => x.id !== id);
        if (d.historian) d.historian.objectTypes = d.historian.objectTypes.filter((x) => x !== id);
      },
    };
  }
  if (a === 'dom') return { kind: 'refuse', reason: 'A domain is just a folder for twin types: delete its types instead.' };
  if (a === 'historian') {
    if (!def.historian) return { kind: 'refuse', reason: 'The historian keeps nothing yet.' };
    return { kind: 'apply', confirm: 'Stop keeping history? Vision drops the values it kept when it loads the next version.', done: 'The historian is off', apply: (d) => delete d.historian };
  }
  if (a === 'vision' || a === 'alerts') return { kind: 'refuse', reason: 'This is part of the platform.' };
  return { kind: 'refuse', reason: 'Remove this on its page.' };
}

/** Deleting a line. */
export function removeEdge(def: PackageDef, from: End, to: End, refs?: string[]): Outcome {
  const a = prefix(from.node);
  const b = prefix(to.node);
  if ((a === 'src' && (b === 'type' || b === 'dom' || b === 'pipe')) || (a === 'pipe' && b === 'type')) {
    const ids = refs ?? [];
    if (!ids.length) return { kind: 'refuse', reason: 'Nothing to delete.' };
    return { kind: 'apply', confirm: `Delete ${ids.length === 1 ? 'this pipeline' : `these ${ids.length} pipelines`}? Their twins stop updating from this source.`, done: `Deleted ${ids.length} pipeline${ids.length === 1 ? '' : 's'}`, apply: (d) => (d.mappings = d.mappings.filter((m) => !ids.includes(m.id))) };
  }
  if ((a === 'type' || a === 'dom') && b === 'api') {
    const types = typesAt(def, from.node).map((t) => `read:${t.id}`);
    return { kind: 'apply', done: 'Access removed', apply: (d) => { const c = d.integrations!.apiClients.find((x) => x.id === rest(to.node))!; c.scopes = c.scopes.filter((s) => !types.includes(s)); } };
  }
  if ((a === 'type' || a === 'dom') && b === 'hook') {
    const types = typesAt(def, from.node).map((t) => t.id);
    const w0 = def.integrations?.webhooks.find((x) => x.id === rest(to.node));
    const left = (w0?.objectTypes ?? []).filter((t) => !types.includes(t));
    return { kind: 'apply', confirm: left.length ? undefined : `${w0?.label ?? 'The webhook'} then has no twin types left, which means it sends events about every twin. Go on?`, done: 'The webhook no longer sends these', apply: (d) => { const w = d.integrations!.webhooks.find((x) => x.id === rest(to.node))!; w.objectTypes = (w.objectTypes ?? []).filter((t) => !types.includes(t)); } };
  }
  if (a === 'alerts' && b === 'hook') return { kind: 'apply', done: 'The webhook no longer sends alerts', apply: (d) => { const w = d.integrations!.webhooks.find((x) => x.id === rest(to.node))!; w.events = w.events.filter((e) => !ALERT_EVENTS.includes(e)); } };
  if (a === 'rule' && b === 'hook') {
    const w = def.integrations?.webhooks.find((x) => x.id === rest(to.node));
    const rule = rest(from.node);
    const left = (w?.rules ?? []).filter((r) => r !== rule);
    return {
      kind: 'apply',
      confirm: left.length ? undefined : `${w?.label ?? 'The webhook'} then sends no alerts at all. Go on?`,
      done: left.length ? 'The webhook no longer sends this rule’s alerts' : 'The webhook no longer sends alerts',
      apply: (d) => {
        const x = d.integrations!.webhooks.find((y) => y.id === rest(to.node))!;
        x.rules = (x.rules ?? []).filter((r) => r !== rule);
        if (!x.rules.length) {
          delete x.rules;
          x.events = x.events.filter((e) => !ALERT_EVENTS.includes(e));
        }
      },
    };
  }
  if (a === 'rule' && b === 'erp') {
    const acts = new Set(refs?.length ? refs : alertActions(def, rest(to.node)).map((x) => x.id));
    return { kind: 'apply', confirm: 'Stop creating this request for each alert? Requests already sent stay in the ERP.', done: 'The rule no longer creates requests', apply: (d) => { const r = d.rules.find((x) => x.id === rest(from.node))!; r.then = (r.then ?? []).filter((x) => !acts.has(x.action)); if (!r.then.length) delete r.then; } };
  }
  if ((a === 'type' || a === 'dom') && b === 'historian') {
    const types = refs?.length ? refs : typesAt(def, from.node).map((t) => t.id);
    return { kind: 'apply', confirm: 'Stop keeping the history of these twins? Vision drops their kept values when it loads the next version.', done: 'No longer kept', apply: (d) => { if (d.historian) d.historian.objectTypes = d.historian.objectTypes.filter((t) => !types.includes(t)); } };
  }
  if (a === 'type' && b === 'type' && refs?.length) return { kind: 'apply', confirm: 'Delete this relation?', done: 'Relation deleted', apply: (d) => (d.linkTypes = d.linkTypes.filter((l) => !refs.includes(l.id))) };
  if (b === 'rule') return { kind: 'refuse', reason: 'A rule always watches one type. Delete the rule, or draw a line from another type to move it.' };
  if (a === 'agent') return { kind: 'refuse', reason: 'Choose where the source runs on its settings page.' };
  return { kind: 'refuse', reason: 'This line follows from the setup; change it on the page of either end.' };
}
