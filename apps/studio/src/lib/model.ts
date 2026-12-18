import { attributeState, exprProblem, propertyKind, Relations } from '@platform/runtime';
import { drivenTypes } from './industry';
import { checkOperations } from './operationsEdit';
import { isSecretRef, type ConnectorManifest, type MappingDef, type ObjectTypeDef, type PackageDef, type PropertyDef } from '@platform/contracts';

/**
 * Questions the Studio asks about a definition: what feeds a type or a
 * property, what uses it, what changed since the published version, and what
 * is wrong with it. Pure functions of the definitions, shared by every tab.
 */

// ───────────────────────── lineage ─────────────────────────

export interface Feed {
  mapping: MappingDef;
  /** Field path in the source record, or a constant. */
  from: string;
  transform?: string;
}

/** Mappings that write a property (or any property of the type when `prop` is omitted). */
export function feedsOf(def: PackageDef, type: string, prop?: string): Feed[] {
  const out: Feed[] = [];
  const ifaces = def.objectTypes.find((t) => t.id === type)?.interfaces ?? [];
  for (const m of def.mappings) {
    if (m.objectType !== type && !ifaces.includes(m.objectType)) continue;
    for (const f of m.fields) {
      if (prop && f.property !== prop) continue;
      if (!prop && out.some((o) => o.mapping === m)) continue;
      const transform = f.transform
        ?.map((t) => (t.kind === 'scale' ? `× ${t.factor}${t.offset ? ` + ${t.offset}` : ''}` : t.kind === 'round' ? `round ${t.decimals}` : 'lookup'))
        .join(', ');
      const calc = f.path ? m.computed?.find((c) => c.path === f.path) : undefined;
      out.push({ mapping: m, from: calc ? `= ${calc.expr}` : (f.path ?? `= ${JSON.stringify(f.const)}`), transform: f.write === 'if-empty' ? [transform, 'only if empty'].filter(Boolean).join(', ') : transform });
    }
  }
  return out;
}

export interface Use {
  where: string;
  detail: string;
}

/** Where Vision (and other consumers) use a type or a property. */
export function usesOf(def: PackageDef, t: ObjectTypeDef, prop?: string): Use[] {
  const out: Use[] = [];
  const p = prop ? t.properties.find((x) => x.id === prop) : undefined;
  const onCard = prop ? p?.cardOrder !== undefined : t.properties.some((x) => x.cardOrder !== undefined);
  if (onCard) out.push({ where: 'Object card', detail: 'Vision inspector when the object is selected' });
  if (drivenTypes(def).some((x) => x.id === t.id) && (!prop || p?.cardOrder !== undefined || ['speedKmh', 'phase', 'status'].includes(prop))) {
    out.push({ where: 'Vehicle tags', detail: 'Floating tags above machines in 3D' });
  }
  if (t.render3d && t.render3d.kind !== 'none' && (!prop || ['position', 'direction', 'bedTilt', 'status', 'boom', 'tonnes', 'draft', 'trim', 'hotspots', 'throughput', 'amps'].includes(prop))) {
    out.push({ where: '3D scene', detail: t.render3d.kind === 'builtin' ? `Drawn as "${t.render3d.ref}"` : t.render3d.kind === 'marker' ? 'Drawn as a marker' : `Library model ${t.render3d.assetId}` });
  }
  if (prop && (t.statusProperty === prop || t.healthProperty === prop)) out.push({ where: 'Card header', detail: t.statusProperty === prop ? 'Status line' : 'Health bar' });
  for (const k of def.kpis) {
    if ((t.id === 'site' && (!prop || k.property === prop)) || (prop && k.plan === prop && t.id === 'site')) out.push({ where: 'KPI', detail: `${k.label} (top bar)` });
  }
  for (const a of def.actionTypes) if ((a.objectType === t.id || t.interfaces?.includes(a.objectType)) && (!prop || a.effects.some((e) => prop in e.set))) out.push({ where: 'Action', detail: a.label });
  for (const l of def.linkTypes) if ((l.from === t.id || l.to === t.id) && (!prop || (l.resolve.by === 'property' && l.resolve.property === prop))) out.push({ where: 'Link', detail: `${l.label}: ${l.from} → ${l.to}` });
  if (t.id === 'alert') out.push({ where: 'Alert feed', detail: 'Live alerts panel, pins and history' });
  return dedupe(out);
}

const dedupe = (u: Use[]) => u.filter((x, i) => u.findIndex((y) => y.where === x.where && y.detail === x.detail) === i);

/** Twin types a stream feeds. */
export const typesOfStream = (def: PackageDef, source: string, stream: string) =>
  [...new Set(def.mappings.filter((m) => m.source === source && m.stream === stream).map((m) => m.objectType))];

/** Properties not written by any mapping and not derived: shown as "not fed". */
export function unfed(def: PackageDef, t: ObjectTypeDef): PropertyDef[] {
  const fed = new Set(def.mappings.filter((m) => m.objectType === t.id || t.interfaces?.includes(m.objectType)).flatMap((m) => m.fields.map((f) => f.property)));
  // Camera objects are kept by the platform from the camera definitions and analytics.
  if (t.id === 'camera' && def.cameras) return [];
  return t.properties.filter((p) => !p.derive && !fed.has(p.id));
}

/** A source stream read by a video-analytics engine (it needs no mapping). */
export const vaEngineOf = (def: PackageDef, source: string, stream?: string) => def.vaEngines?.find((e) => e.source === source && (stream === undefined || e.stream === stream));

// ───────────────────────── diff ─────────────────────────

export interface Change {
  area: 'Twin type' | 'Property' | 'Mapping' | 'KPI' | 'Source' | 'Action' | 'Link' | 'API client' | 'Webhook' | 'Camera' | 'AI engine' | 'Site model' | 'Site layer' | 'Placement' | 'Geofence' | 'Site coordinates' | 'Layers shown' | 'Agent' | 'Relay' | 'ERP system' | 'Canvas layout' | 'Alert rule' | 'Historian' | 'Object place' | 'Object' | 'Kit' | 'Operations stage' | 'Operations flow' | 'Operations';
  kind: 'added' | 'removed' | 'changed';
  label: string;
  detail?: string;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function fieldChanges(a: object, b: object, skip: string[] = []) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const out: string[] = [];
  for (const k of keys) {
    if (skip.includes(k)) continue;
    const va = (a as Record<string, unknown>)[k];
    const vb = (b as Record<string, unknown>)[k];
    if (!same(va, vb)) out.push(`${k}: ${short(va)} → ${short(vb)}`);
  }
  return out;
}

const short = (v: unknown) => {
  if (v === undefined) return '—';
  const s = typeof v === 'string' ? `"${v}"` : JSON.stringify(v);
  return s.length > 40 ? `${s.slice(0, 38)}…` : s;
};

function byId<T extends { id: string }>(xs: T[]) {
  return new Map(xs.map((x) => [x.id, x]));
}

export function diff(pub: PackageDef, draft: PackageDef): Change[] {
  const out: Change[] = [];
  const pt = byId(pub.objectTypes);
  const dt = byId(draft.objectTypes);
  for (const [id, t] of dt) {
    const o = pt.get(id);
    if (!o) {
      out.push({ area: 'Twin type', kind: 'added', label: t.label });
      continue;
    }
    const top = fieldChanges(o, t, ['properties']);
    if (top.length) out.push({ area: 'Twin type', kind: 'changed', label: t.label, detail: top.join('; ') });
    const op = byId(o.properties);
    const np = byId(t.properties);
    for (const [pid, p] of np) {
      const before = op.get(pid);
      if (!before) out.push({ area: 'Property', kind: 'added', label: `${t.label} · ${p.label}` });
      else if (!same(before, p)) out.push({ area: 'Property', kind: 'changed', label: `${t.label} · ${p.label}`, detail: fieldChanges(before, p).join('; ') });
    }
    for (const [pid, p] of op) if (!np.has(pid)) out.push({ area: 'Property', kind: 'removed', label: `${t.label} · ${p.label}` });
  }
  for (const [id, t] of pt) if (!dt.has(id)) out.push({ area: 'Twin type', kind: 'removed', label: t.label });
  const coll = <T extends { id: string; label?: string }>(area: Change['area'], a: T[], b: T[]) => {
    const ma = byId(a);
    const mb = byId(b);
    for (const [id, x] of mb) {
      const y = ma.get(id);
      if (!y) out.push({ area, kind: 'added', label: x.label ?? id });
      else if (!same(x, y)) out.push({ area, kind: 'changed', label: x.label ?? id, detail: fieldChanges(y, x).join('; ') });
    }
    for (const [id, y] of ma) if (!mb.has(id)) out.push({ area, kind: 'removed', label: y.label ?? id });
  };
  coll('Mapping', pub.mappings, draft.mappings);
  coll('KPI', pub.kpis, draft.kpis);
  coll('Alert rule', pub.rules ?? [], draft.rules ?? []);
  coll('Source', pub.sources, draft.sources);
  coll('Action', pub.actionTypes, draft.actionTypes);
  coll('Link', pub.linkTypes, draft.linkTypes);
  coll('Object', (pub.objects ?? []).map((o) => ({ ...o, label: o.name ? `${o.name} (${o.id})` : o.id })), (draft.objects ?? []).map((o) => ({ ...o, label: o.name ? `${o.name} (${o.id})` : o.id })));
  coll('Kit', pub.kits ?? [], draft.kits ?? []);
  coll('API client', pub.integrations?.apiClients ?? [], draft.integrations?.apiClients ?? []);
  coll('Webhook', pub.integrations?.webhooks ?? [], draft.integrations?.webhooks ?? []);
  coll('ERP system', pub.integrations?.erpSystems ?? [], draft.integrations?.erpSystems ?? []);
  coll('Camera', pub.cameras ?? [], draft.cameras ?? []);
  coll('AI engine', pub.vaEngines ?? [], draft.vaEngines ?? []);
  // Agents: say what a pairing change means rather than showing hashes.
  for (const a of draft.agents ?? []) {
    const b = (pub.agents ?? []).find((x) => x.id === a.id);
    if (!b) out.push({ area: 'Agent', kind: 'added', label: a.label, detail: a.pairing ? 'with a pairing code' : undefined });
    else if (!same(a, b)) {
      const what: string[] = [];
      if (a.keyFingerprint !== b.keyFingerprint) what.push(a.keyFingerprint ? 'machine approved (paired key)' : 'pairing reset');
      if (!same(a.pairing, b.pairing) && a.pairing) what.push('new pairing code');
      if (a.enabled !== b.enabled) what.push(a.enabled ? 'switched on' : 'switched off');
      const rest = fieldChanges({ ...b, keyFingerprint: undefined, pairing: undefined, enabled: undefined }, { ...a, keyFingerprint: undefined, pairing: undefined, enabled: undefined });
      out.push({ area: 'Agent', kind: 'changed', label: a.label, detail: [...what, ...rest].join('; ') });
    }
  }
  for (const b of pub.agents ?? []) if (!(draft.agents ?? []).some((a) => a.id === b.id)) out.push({ area: 'Agent', kind: 'removed', label: b.label });
  if (!same(pub.relay ?? null, draft.relay ?? null)) out.push({ area: 'Relay', kind: draft.relay ? (pub.relay ? 'changed' : 'added') : 'removed', label: draft.relay?.url || pub.relay?.url || 'Relay' });
  const ps = pub.site;
  const ds = draft.site;
  coll('Site model', (ps?.assets ?? []).filter((a) => a.kind === 'model'), (ds?.assets ?? []).filter((a) => a.kind === 'model'));
  coll('Site layer', (ps?.assets ?? []).filter((a) => a.kind !== 'model'), (ds?.assets ?? []).filter((a) => a.kind !== 'model'));
  coll('Placement', ps?.placements ?? [], ds?.placements ?? []);
  coll('Object place', (ps?.pins ?? []).map((p) => ({ ...p, id: p.objectId, label: p.objectId })), (ds?.pins ?? []).map((p) => ({ ...p, id: p.objectId, label: p.objectId })));
  coll('Geofence', ps?.geofences ?? [], ds?.geofences ?? []);
  if (ds && (!ps || !same(ps.crs, ds.crs))) out.push({ area: 'Site coordinates', kind: 'changed', label: `UTM ${ds.crs.zone}${ds.crs.hemisphere}`, detail: ps ? fieldChanges(ps.crs, ds.crs).join('; ') : undefined });
  if (ds && !same(ps?.layers ?? {}, ds.layers)) out.push({ area: 'Layers shown', kind: 'changed', label: 'Imagery and elevation in the twin', detail: fieldChanges(ps?.layers ?? {}, ds.layers).join('; ') });
  if (!same(pub.historian ?? null, draft.historian ?? null)) {
    const h = draft.historian;
    out.push({ area: 'Historian', kind: h ? (pub.historian ? 'changed' : 'added') : 'removed', label: h ? `${h.enabled ? 'Keeps' : 'Off:'} ${h.objectTypes.length} twin type${h.objectTypes.length === 1 ? '' : 's'}, every ${h.everySeconds} s for ${h.keepHours} h` : 'History no longer kept' });
  }
  coll('Operations stage', pub.operations?.stages ?? [], draft.operations?.stages ?? []);
  const flowLabel = (d: PackageDef, f: { from: string; label: string }) => `${f.label} from ${d.operations?.stages.find((s) => s.id === f.from)?.label ?? f.from}`;
  coll('Operations flow', (pub.operations?.flows ?? []).map((f) => ({ ...f, id: f.from, label: flowLabel(pub, f) })), (draft.operations?.flows ?? []).map((f) => ({ ...f, id: f.from, label: flowLabel(draft, f) })));
  const order = (d: PackageDef) => (d.operations?.stages ?? []).map((s) => s.id).filter((id) => (pub.operations?.stages ?? []).some((s) => s.id === id) && (draft.operations?.stages ?? []).some((s) => s.id === id));
  if (!same(order(pub), order(draft))) out.push({ area: 'Operations', kind: 'changed', label: 'Order of the stages', detail: (draft.operations?.stages ?? []).map((s) => s.label).join(' → ') });
  if (!same(pub.canvas ?? null, draft.canvas ?? null)) out.push({ area: 'Canvas layout', kind: 'changed', label: 'Node positions on the flow canvas' });
  return out;
}

// ───────────────────────── validation ─────────────────────────

export interface Issue {
  level: 'error' | 'warning';
  where: string;
  message: string;
  /** Where to go to fix it. */
  target?: { type: string; prop?: string };
}

export interface ValidateEnv {
  functionIds: string[];
  connectors?: ConnectorManifest[];
  hasSecret?: (name: string) => boolean;
}

export function validate(def: PackageDef, functionIdsOrEnv: string[] | ValidateEnv): Issue[] {
  const venv: ValidateEnv = Array.isArray(functionIdsOrEnv) ? { functionIds: functionIdsOrEnv } : functionIdsOrEnv;
  const functionIds = venv.functionIds;
  const out: Issue[] = [];
  const srcIds = new Set<string>();
  for (const src of def.sources) {
    const where = `Source ${src.label || src.id}`;
    if (srcIds.has(src.id)) out.push({ level: 'error', where, message: `Two sources share the id "${src.id}".` });
    srcIds.add(src.id);
    if (!src.label.trim()) out.push({ level: 'error', where, message: 'Needs a name.' });
    const m = venv.connectors?.find((c) => c.id === src.connector);
    if (venv.connectors && !m) out.push({ level: 'error', where, message: `Uses connector "${src.connector}", which is not installed.` });
    if (m && src.enabled) {
      const props = (m.settingsSchema.properties ?? {}) as Record<string, { title?: string }>;
      for (const k of (m.settingsSchema.required ?? []) as string[]) {
        const v = src.settings[k];
        if (v === undefined || v === '' || v === null) out.push({ level: 'error', where, message: `${props[k]?.title ?? k} is required.` });
      }
    }
    for (const [k, v] of Object.entries(src.settings)) {
      if (isSecretRef(v) && venv.hasSecret && !venv.hasSecret(v.secret))
        out.push({ level: 'warning', where, message: `The ${k} secret is not stored in this browser, so the source cannot sign in from here.` });
    }
    const streamIds = new Set<string>();
    for (const st of src.streams) {
      if (streamIds.has(st.id)) out.push({ level: 'error', where, message: `Two streams share the id "${st.id}".` });
      streamIds.add(st.id);
    }
  }
  const types = byId(def.objectTypes);
  const fns = new Set(functionIds);
  for (const t of def.objectTypes) {
    const ids = new Set<string>();
    const props = byId(t.properties);
    for (const p of t.properties) {
      const where = `${t.label} · ${p.label || p.id}`;
      const target = { type: t.id, prop: p.id };
      if (ids.has(p.id)) out.push({ level: 'error', where, message: `Two properties share the id "${p.id}". Give one of them a different id.`, target });
      ids.add(p.id);
      if (!p.label.trim()) out.push({ level: 'error', where, message: 'Needs a label: it is what people see on cards.', target });
      if (p.thresholds) {
        const { warn, alarm, direction } = p.thresholds;
        const bad = direction === 'below' ? warn < alarm : warn > alarm;
        if (bad)
          out.push({
            level: 'error',
            where,
            message:
              direction === 'below'
                ? `When low values are bad, the warning level (${warn}) must be above the alarm level (${alarm}).`
                : `When high values are bad, the warning level (${warn}) must be below the alarm level (${alarm}).`,
            target,
          });
      }
      if (p.bar && typeof p.bar.max === 'string' && !props.has(p.bar.max)) out.push({ level: 'error', where, message: `The bar's maximum refers to "${p.bar.max}", which this type does not have.`, target });
      if (p.derive && !fns.has(p.derive)) out.push({ level: 'error', where, message: `Calculated by "${p.derive}", which no installed package provides.`, target });
      if (p.levelFn && !fns.has(p.levelFn)) out.push({ level: 'error', where, message: `Status comes from "${p.levelFn}", which no installed package provides.`, target });
      if (p.type === 'enum' && !p.enum?.length) out.push({ level: 'error', where, message: 'A list of values needs at least one value.', target });
    }
    for (const [k, label] of [
      ['statusProperty', 'status line'],
      ['healthProperty', 'health bar'],
      ['kindProperty', 'kind line'],
      ['zoneProperty', 'area'],
    ] as const) {
      const ref = t[k];
      if (ref && !props.has(ref)) out.push({ level: 'error', where: t.label, message: `The card's ${label} uses "${ref}", which this type does not have.`, target: { type: t.id } });
    }
    for (const m of t.titleTemplate.matchAll(/\{(\w+)\}/g)) {
      if (m[1] !== 'id' && !props.has(m[1])) out.push({ level: 'warning', where: t.label, message: `The title uses {${m[1]}}, which this type does not have; it will show empty.`, target: { type: t.id } });
    }
    for (const i of t.interfaces ?? []) {
      const iface = def.interfaces.find((x) => x.id === i);
      if (!iface) out.push({ level: 'warning', where: t.label, message: `Implements "${i}", which is not defined.`, target: { type: t.id } });
      else for (const req of iface.properties) if (!props.has(req)) out.push({ level: 'warning', where: t.label, message: `As ${iface.label}, it should have "${req}".`, target: { type: t.id } });
    }
  }
  for (const m of def.mappings) {
    const where = `Mapping ${m.stream} → ${m.objectType}`;
    const src = def.sources.find((s) => s.id === m.source);
    if (!src) out.push({ level: 'error', where, message: `Reads from source "${m.source}", which does not exist.` });
    else if (!src.streams.some((s) => s.id === m.stream)) out.push({ level: 'error', where, message: `Reads stream "${m.stream}", which ${src.label} does not have.` });
    if (m.key.from === 'fixed' && !m.key.id.trim()) out.push({ level: 'error', where, message: 'Set to always one object, but the object id is empty.' });
    const iface = !types.has(m.objectType) ? def.interfaces.find((i) => i.id === m.objectType) : undefined;
    if (iface) {
      // A mapping to an interface updates objects of every type that has it.
      const impl = def.objectTypes.filter((x) => x.interfaces?.includes(iface.id));
      if (m.mode !== 'patch') out.push({ level: 'error', where, message: `A mapping to the ${iface.label} interface can only update existing objects: set it to "Update only".` });
      if (!impl.length) out.push({ level: 'warning', where, message: `No twin type has the ${iface.label} interface.` });
      for (const f of m.fields) {
        const lacking = impl.filter((x) => !x.properties.some((p) => p.id === f.property));
        if (lacking.length) out.push({ level: 'error', where, message: `Writes "${f.property}", which ${lacking.map((x) => x.label).join(', ')} ${lacking.length === 1 ? 'does' : 'do'} not have.` });
      }
      for (const c of m.computed ?? []) {
        const p = exprProblem(c.expr);
        if (p) out.push({ level: 'error', where, message: `${c.path}: ${p}` });
      }
      continue;
    }
    const t = types.get(m.objectType);
    if (!t) {
      out.push({ level: 'error', where, message: `Writes to twin type "${m.objectType}", which does not exist.` });
      continue;
    }
    const step = (what: string, src: string | undefined) => {
      const p = src === undefined ? null : exprProblem(src);
      if (p) out.push({ level: 'error', where, message: `${what}: ${p}` });
    };
    if (m.filter?.trim()) step('Filter', m.filter);
    for (const c of m.computed ?? []) {
      if (!c.path.trim()) out.push({ level: 'error', where, message: 'A calculated field needs a name.' });
      step(`Calculated field ${c.path}`, c.expr);
    }
    for (const c of m.checks ?? []) {
      const what = `Check ${c.label || c.path}`;
      if (!c.path.trim()) out.push({ level: 'error', where, message: `${what} needs a field.` });
      if (c.kind === 'range' && c.min !== undefined && c.max !== undefined && c.min > c.max) out.push({ level: 'error', where, message: `${what}: the minimum (${c.min}) is above the maximum (${c.max}).` });
      if (c.kind === 'allowed' && !c.values?.length) out.push({ level: 'error', where, message: `${what}: list at least one allowed value.` });
      if (c.kind === 'pattern') {
        try {
          new RegExp(c.pattern ?? '');
        } catch {
          out.push({ level: 'error', where, message: `${what}: the pattern is not a valid regular expression.` });
        }
      }
      if (c.kind === 'expr') step(what, c.expr ?? '');
    }
    const props = new Set(t.properties.map((p) => p.id));
    for (const f of m.fields) {
      if (!props.has(f.property))
        out.push({ level: 'error', where, message: `Writes "${f.property}", which ${t.label} no longer has. Add the property back or remove it from the mapping.`, target: { type: t.id } });
    }
  }
  for (const c of def.integrations?.apiClients ?? []) {
    const where = `API client ${c.label || c.id}`;
    if (!c.label.trim()) out.push({ level: 'error', where, message: 'Needs a name.' });
    if (!c.scopes.length) out.push({ level: 'error', where, message: 'Give it at least one permission.' });
  }
  const erpIds = new Set<string>();
  for (const e of def.integrations?.erpSystems ?? []) {
    const where = `ERP system ${e.label || e.id}`;
    if (erpIds.has(e.id)) out.push({ level: 'error', where, message: `Two ERP systems share the id "${e.id}".` });
    erpIds.add(e.id);
    if (!e.label.trim()) out.push({ level: 'error', where, message: 'Needs a name.' });
    if (e.kind === 'sandbox' ? !/^sandbox:\/\//.test(e.baseUrl) : !/^https?:\/\/\S+$/i.test(e.baseUrl)) out.push({ level: 'error', where, message: e.kind === 'sandbox' ? 'A sandbox address starts with sandbox://' : 'Needs an address starting with https://' });
    else if (/^http:\/\//i.test(e.baseUrl) && !/^http:\/\/(localhost|127\.)/i.test(e.baseUrl)) out.push({ level: 'warning', where, message: 'Uses http://: passwords and data travel unencrypted.' });
    if (e.via === 'agent' && !e.agentId) out.push({ level: 'error', where, message: 'Choose the on-site agent that reaches it.' });
    if (e.via === 'agent' && e.agentId && !(def.agents ?? []).some((a) => a.id === e.agentId)) out.push({ level: 'error', where, message: `Agent "${e.agentId}" does not exist.` });
    if (e.kind === 'sandbox' && e.via === 'agent') out.push({ level: 'error', where, message: 'The demo sandbox runs in the browser; an agent cannot reach it.' });
    if (e.auth.kind === 'oauth2' && !e.auth.tokenUrl) out.push({ level: 'error', where, message: 'OAuth2 needs a token URL.' });
    if (e.via === 'platform' && venv.hasSecret)
      for (const k of ['password', 'token', 'apiKey', 'clientSecret'] as const) {
        const v = e.auth[k];
        if (v && typeof v === 'object' && 'secret' in v && !venv.hasSecret(v.secret)) out.push({ level: 'warning', where, message: `Its ${k} is not stored in this browser.` });
      }
  }
  for (const s of def.sources)
    if (s.connector === 'erp') {
      const id = s.settings.systemId;
      if (!id) out.push({ level: 'error', where: `Source ${s.label}`, message: 'Choose the ERP system it reads.' });
      else if (!erpIds.has(String(id))) out.push({ level: 'error', where: `Source ${s.label}`, message: `ERP system "${String(id)}" does not exist (Outputs › API, ERP & sharing).` });
    }
  for (const a of def.actionTypes) {
    const where = `Action ${a.label}`;
    if (!types.has(a.objectType) && !def.interfaces.some((i) => i.id === a.objectType)) out.push({ level: 'error', where, message: `Acts on "${a.objectType}", which is neither a twin type nor an interface.` });
    const wb = a.writeBack;
    if (!wb) continue;
    const sys = def.integrations?.erpSystems?.find((x) => x.id === wb.system);
    if (!sys) out.push({ level: 'error', where, message: `Sends to ERP system "${wb.system}", which does not exist.` });
    try {
      JSON.parse(wb.body.replace(/\{[a-zA-Z]+(?:\.[\w.-]+)?\}/g, 'x'));
    } catch {
      out.push({ level: 'error', where, message: 'The request body is not valid JSON.' });
    }
    if (wb.approval !== 'none' && !wb.approverRoles?.length) out.push({ level: 'warning', where, message: 'No approver role chosen: anyone may approve.' });
    const impl = def.objectTypes.filter((t) => t.id === a.objectType || t.interfaces?.includes(a.objectType));
    for (const k of ['resultProperty', 'statusProperty'] as const) {
      const prop = wb[k];
      if (prop && impl.some((t) => !t.properties.some((p) => p.id === prop))) out.push({ level: 'error', where, message: `Writes its ${k === 'resultProperty' ? 'ERP number' : 'progress'} to "${prop}", which not every target type has.` });
    }
    for (const e of a.effects)
      for (const k of Object.keys(e.set)) {
        const owner = impl.map((t) => t.properties.find((p) => p.id === k)?.systemOfRecord).find((x) => x === 'erp' || x === 'sensor');
        if (owner) out.push({ level: 'error', where, message: `Changes "${k}", which the ${owner === 'erp' ? 'ERP' : 'sensors'} own: actions cannot change it.` });
      }
  }
  for (const w of def.integrations?.webhooks ?? []) {
    const where = `Webhook ${w.label || w.id}`;
    if (!/^https?:\/\/\S+$/i.test(w.url)) out.push({ level: 'error', where, message: 'Needs an address starting with https://' });
    else if (/^http:\/\//i.test(w.url) && !/^http:\/\/(localhost|127\.)/i.test(w.url)) out.push({ level: 'warning', where, message: 'Uses http://: events travel unencrypted. Use https://.' });
    if (!w.events.length) out.push({ level: 'error', where, message: 'Choose at least one event.' });
    if (w.condition?.trim()) {
      const p = exprProblem(w.condition);
      if (p) out.push({ level: 'error', where, message: `Condition: ${p}` });
    }
    if (w.events.includes('object.changed') && !w.throttleSeconds && !w.condition?.trim())
      out.push({ level: 'warning', where, message: '"Object changed" fires many times a second for moving vehicles. Add a condition or a throttle.' });
    if (w.secret && venv.hasSecret && !venv.hasSecret(w.secret.secret)) out.push({ level: 'warning', where, message: 'Its signing secret is not stored in this browser.' });
  }
  const camIds = new Set<string>();
  for (const c of def.cameras ?? []) {
    const where = `Camera ${c.label || c.id}`;
    if (camIds.has(c.id)) out.push({ level: 'error', where, message: `Two cameras share the id "${c.id}".` });
    camIds.add(c.id);
    if (!c.label.trim()) out.push({ level: 'error', where, message: 'Needs a name.' });
    if (!(c.fov >= 5 && c.fov <= 120)) out.push({ level: 'error', where, message: 'Field of view must be between 5° and 120°.' });
    if (!(c.range > 0)) out.push({ level: 'error', where, message: 'Range must be more than 0 m.' });
    if (!(c.mastHeight >= 0)) out.push({ level: 'error', where, message: 'Mast height cannot be negative.' });
    if (!(c.tilt >= -45 && c.tilt <= 90)) out.push({ level: 'error', where, message: 'Tilt must be between -45° (up) and 90° (straight down).' });
    const st = c.stream;
    if (st && st.kind !== 'scene') {
      if (!st.url?.trim()) out.push({ level: 'error', where, message: 'Needs a stream address.' });
      else if (st.kind === 'rtsp') {
        // The agent that relays it is checked with the agents below.
        if (!/^rtsps?:\/\//i.test(st.url)) out.push({ level: 'error', where, message: 'An RTSP address starts with rtsp://.' });
      }
      else if (!/^(https?|wss?):\/\//i.test(st.url)) out.push({ level: 'error', where, message: 'The stream address must start with https://.' });
      else if (/^http:\/\//i.test(st.url) && !/^http:\/\/(localhost|127\.)/i.test(st.url)) out.push({ level: 'warning', where, message: 'Uses http://: browsers block it on an https:// site. Serve the stream over https://.' });
      if (st.password && !st.agentId && venv.hasSecret && !venv.hasSecret(st.password.secret)) out.push({ level: 'warning', where, message: 'Its camera password is not stored in this browser.' });
    }
    for (const m of c.masks ?? []) if (m.points.length < 3) out.push({ level: 'error', where, message: `Mask "${m.label}" needs at least 3 corners.` });
  }
  for (const e of def.vaEngines ?? []) {
    const where = `AI engine ${e.label || e.id}`;
    const src = def.sources.find((x) => x.id === e.source);
    if (!src) out.push({ level: 'error', where, message: `Reads source "${e.source}", which does not exist.` });
    else if (!src.streams.some((x) => x.id === e.stream)) out.push({ level: 'warning', where, message: `Source ${src.label} has no stream "${e.stream}" yet. Detections will be counted once it arrives.` });
    for (const k of ['camera', 'class', 'confidence'] as const) if (!e.fields[k]?.trim()) out.push({ level: 'error', where, message: `Say which field holds the ${k}.` });
    const seen = new Set<string>();
    for (const r of e.classes) {
      if (seen.has(r.class)) out.push({ level: 'error', where, message: `Class "${r.class}" is set up twice.` });
      seen.add(r.class);
      if (!(r.minConfidence >= 0 && r.minConfidence <= 1)) out.push({ level: 'error', where, message: `${r.label}: minimum confidence must be between 0 and 1.` });
      if (r.output === 'alert' && !r.cooldownSeconds) out.push({ level: 'warning', where, message: `${r.label}: without a cooldown, a person standing in view opens a new alert every few seconds.` });
    }
    for (const o of e.overrides ?? []) if (!camIds.has(o.camera)) out.push({ level: 'error', where, message: `Has a threshold for camera "${o.camera}", which does not exist.` });
  }
  for (const t of def.objectTypes) {
    const d = t.display;
    if (!d) continue;
    const where = `${t.label} in Vision`;
    if (d.position.from === 'property') {
      const pid = d.position.property;
      const p = t.properties.find((x) => x.id === pid);
      if (!p) out.push({ level: 'error', where, message: `Its place comes from "${pid}", which it does not have.` });
      else if (p.type !== 'vec3') out.push({ level: 'error', where, message: `Its place comes from ${p.label}, which is not a position.` });
    }
    if (d.tagProperty && !t.properties.some((x) => x.id === d.tagProperty)) out.push({ level: 'warning', where, message: `Its tag shows "${d.tagProperty}", which it does not have.` });
    if (d.position.from === 'fixed' && !(def.site?.pins ?? []).some((p) => p.type === t.id)) out.push({ level: 'warning', where, message: 'None of its objects is placed yet: it shows on the site once one is (Show in Vision).' });
  }
  const sd = def.site;
  if (sd) {
    const assets = new Map(sd.assets.map((a) => [a.id, a]));
    for (const t of def.objectTypes) {
      const r = t.render3d;
      if (r?.kind !== 'model') continue;
      const a = assets.get(r.assetId);
      const where = `${t.label} model`;
      if (!a) out.push({ level: 'error', where, message: `Uses model "${r.assetId}", which is not in the library.` });
      else if (a.kind !== 'model') out.push({ level: 'error', where, message: `"${a.label}" is a picture, not a model.` });
      else if (a.model && r.spec) {
        const k = r.scale ?? 1;
        const off = Math.abs((a.model.size[0] * k) / r.spec.length - 1);
        if (off > 0.25) out.push({ level: 'warning', where, message: `Drawn ${Math.round(a.model.size[0] * k * 10) / 10} m long; the real vehicle is ${r.spec.length} m. Fit it to the real size.` });
      }
      if ((a?.model?.triangles ?? 0) > 150_000) out.push({ level: 'warning', where, message: `${a!.model!.triangles.toLocaleString()} triangles per vehicle is heavy for a whole fleet. Use a lighter model (under 50,000).` });
    }
    for (const p of sd.pins ?? []) if (p.type && !def.objectTypes.some((t) => t.id === p.type)) out.push({ level: 'warning', where: `Place of ${p.objectId}`, message: `Belongs to the twin type "${p.type}", which no longer exists.` });
    const pids = new Set<string>();
    for (const p of sd.placements) {
      const where = `Placement ${p.label || p.id}`;
      if (pids.has(p.id)) out.push({ level: 'error', where, message: `Two placements share the id "${p.id}".` });
      pids.add(p.id);
      const a = assets.get(p.assetId);
      if (!a) out.push({ level: 'error', where, message: `Uses model "${p.assetId}", which is not in the library.` });
      else if (a.kind !== 'model') out.push({ level: 'error', where, message: `"${a.label}" is a picture, not a model.` });
      if (!(p.scale > 0)) out.push({ level: 'error', where, message: 'Scale must be more than 0.' });
      if (Math.abs(p.x) > 30_000 || Math.abs(p.z) > 30_000) out.push({ level: 'warning', where, message: `It is ${Math.round(Math.hypot(p.x, p.z) / 1000)} km from the site origin. Check the coordinates.` });
    }
    for (const [k, id] of [['imagery', sd.layers.imagery], ['elevation', sd.layers.elevation]] as const) {
      if (!id) continue;
      const a = assets.get(id);
      if (!a) out.push({ level: 'error', where: 'Layers shown', message: `The ${k} layer "${id}" is not in the library.` });
      else if (a.kind !== k) out.push({ level: 'error', where: 'Layers shown', message: `"${a.label}" is not ${k === 'imagery' ? 'imagery' : 'an elevation survey'}.` });
    }
    const fids = new Set<string>();
    const types = new Set(def.objectTypes.map((t) => t.id));
    for (const f of sd.geofences) {
      const where = `Geofence ${f.label || f.id}`;
      if (fids.has(f.id)) out.push({ level: 'error', where, message: `Two areas share the id "${f.id}".` });
      fids.add(f.id);
      if (!f.label.trim()) out.push({ level: 'error', where, message: 'Needs a name.' });
      if (f.points.length < 3) out.push({ level: 'error', where, message: 'Needs at least 3 corners.' });
      if (f.kind === 'speed' && !(f.speedLimit !== undefined && f.speedLimit > 0)) out.push({ level: 'error', where, message: 'A speed zone needs a speed limit.' });
      for (const t of f.objectTypes ?? []) if (!types.has(t)) out.push({ level: 'error', where, message: `Applies to "${t}", which is not a twin type.` });
    }
    if (!(sd.crs.zone >= 1 && sd.crs.zone <= 60)) out.push({ level: 'error', where: 'Site coordinates', message: 'The UTM zone must be between 1 and 60.' });
    if (sd.crs.localGrid && !(sd.crs.localGrid.scale > 0)) out.push({ level: 'error', where: 'Site coordinates', message: 'The site grid scale must be more than 0.' });
  }
  // On-site agents and the relay they meet the platform through.
  const agents = new Map((def.agents ?? []).map((a) => [a.id, a]));
  const agentIds = new Set<string>();
  for (const a of def.agents ?? []) {
    const where = `Agent ${a.label || a.id}`;
    if (agentIds.has(a.id)) out.push({ level: 'error', where, message: `Two agents share the id "${a.id}".` });
    agentIds.add(a.id);
    if (!a.label.trim()) out.push({ level: 'error', where, message: 'Needs a name.' });
    if (!a.keyFingerprint && a.pairing && a.pairing.expiresAt < Date.now()) out.push({ level: 'warning', where, message: 'Its pairing code has expired: make a new one to install it.' });
    if (a.bufferMb !== undefined && !(a.bufferMb >= 10)) out.push({ level: 'error', where, message: 'The buffer needs at least 10 MB.' });
  }
  if ((def.agents ?? []).length && !def.relay?.url?.trim()) out.push({ level: 'warning', where: 'Relay', message: 'Agents need a relay address to connect (Source › Site agents).' });
  if (def.relay?.url?.trim()) {
    const u = def.relay.url.trim();
    if (!/^wss?:\/\/[^/\s]+/i.test(u)) out.push({ level: 'error', where: 'Relay', message: 'The relay address starts with wss:// (or ws:// on this computer).' });
    else if (/^ws:\/\//i.test(u) && !/^ws:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(u)) out.push({ level: 'warning', where: 'Relay', message: 'Use wss:// for a relay on a network: ws:// is not encrypted.' });
  }
  for (const src of def.sources) {
    if (src.connector === 'sql' && String(src.settings.query ?? '').includes(':since') && !String(src.settings.timeField ?? '').trim())
      out.push({ level: 'error', where: `Source ${src.label}`, message: 'Its query uses :since: set the time field to the column it compares.' });
    if (src.runsOn !== 'agent' || !src.enabled) continue;
    const where = `Source ${src.label}`;
    if (!src.agentId) out.push({ level: 'warning', where, message: 'Runs on an agent, but none is chosen: it waits.' });
    else if (!agents.has(src.agentId)) out.push({ level: 'error', where, message: `Runs on agent "${src.agentId}", which does not exist.` });
  }
  for (const c of def.cameras ?? []) {
    if (c.stream?.kind !== 'rtsp' || !c.enabled) continue;
    const where = `Camera ${c.label || c.id}`;
    if (!c.stream.agentId) out.push({ level: 'warning', where, message: 'RTSP needs an on-site agent to relay it to browsers.' });
    else if (!agents.has(c.stream.agentId)) out.push({ level: 'error', where, message: `Relayed by agent "${c.stream.agentId}", which does not exist.` });
  }
  const site = def.objectTypes.find((t) => t.id === 'site');
  for (const k of def.kpis) {
    if (site && !site.properties.some((p) => p.id === k.property)) out.push({ level: 'error', where: `KPI ${k.label}`, message: `Reads "${k.property}", which Site does not have.`, target: { type: 'site' } });
  }
  // What follows an alert, and the historian.
  for (const r of def.rules)
    for (const x of r.then ?? []) {
      const a = def.actionTypes.find((y) => y.id === x.action);
      if (!a) out.push({ level: 'error', where: `Alert rule ${r.label}`, message: `Runs the action "${x.action}", which does not exist.` });
      else if (a.writeBack && !def.integrations?.erpSystems?.some((e) => e.id === a.writeBack!.system && e.enabled)) out.push({ level: 'warning', where: `Alert rule ${r.label}`, message: `“${a.label}” goes to an ERP system that is missing or switched off: requests will be refused.` });
    }
  for (const w of def.integrations?.webhooks ?? [])
    for (const r of w.rules ?? []) if (!def.rules.some((x) => x.id === r)) out.push({ level: 'warning', where: `Webhook ${w.label}`, message: `Sends alerts from the rule "${r}", which does not exist.` });
  // The object register.
  const regIds = new Set<string>();
  for (const o of def.objects ?? []) {
    const where = `Object ${o.name ? `${o.name} (${o.id})` : o.id}`;
    if (regIds.has(o.id)) out.push({ level: 'error', where, message: `Registered twice under the id "${o.id}".` });
    regIds.add(o.id);
    const t = def.objectTypes.find((x) => x.id === o.type);
    if (!t) {
      out.push({ level: 'error', where, message: `Its twin type "${o.type}" does not exist.` });
      continue;
    }
    const missing = t.properties.filter((p) => propertyKind(p) === 'attribute' && attributeState(p, p.id === 'name' ? (o.name ?? o.attributes?.name) : o.attributes?.[p.id]) === 'missing');
    if (missing.length) out.push({ level: 'warning', where, message: `Not complete: ${missing.map((p) => p.label).join(', ')} not set (Atlas › Objects).` });
    for (const l of o.links ?? []) if (l.to === o.id) out.push({ level: 'error', where, message: `Is related to itself (${l.kind}).` });
  }
  for (const o of def.objects ?? []) for (const l of o.links ?? []) if (!regIds.has(l.to)) out.push({ level: 'warning', where: `Object ${o.id}`, message: `Related to ${l.to}, which is not in the register: the relation holds once ${l.to} is registered.` });
  if (def.objects?.length)
    for (const [k, ids] of new Relations(def).identityConflicts) out.push({ level: 'error', where: 'Register', message: `${ids.join(' and ')} share the identifier "${k}": data naming it cannot be placed.` });
  if (def.historian?.enabled) {
    for (const t of def.historian.objectTypes) if (!def.objectTypes.some((x) => x.id === t)) out.push({ level: 'warning', where: 'Historian', message: `Keeps "${t}", which is not a twin type.` });
    if (!def.historian.objectTypes.length) out.push({ level: 'warning', where: 'Historian', message: 'It is on but keeps no twin type.' });
  }
  out.push(...checkOperations(def));
  return out;
}
