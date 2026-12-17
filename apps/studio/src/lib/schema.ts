import type { KitDef, LinkTypeDef, ObjectTypeDef, PackageDef, PropertyDef, PropertyKind } from '@platform/contracts';
import { propertyKind } from '@platform/runtime';

/**
 * The Atlas as a schema diagram: one card per twin type with its attributes,
 * telemetry and calculated values; cards for the shared property sets
 * (interfaces) and the kits; lines for relations (with cardinality), kit
 * parts and what a type inherits. Pure: the canvas draws what this returns.
 */

export type CardKind = 'type' | 'interface' | 'kit' | 'kpis' | 'rules' | 'source';
export type Layer = 'relations' | 'kits' | 'calc' | 'kpis' | 'rules' | 'sources' | 'inherits';

export interface SchemaRow {
  /** Handle key: the property id, "id" for the object id, or a kit slot. */
  key: string;
  label: string;
  kind: PropertyKind | 'id' | 'slot' | 'kpi' | 'rule' | 'stream';
  type?: string;
  unit?: string;
  identifier?: boolean;
  required?: boolean;
  /** A relation starts here: the type it points to. */
  ref?: string;
  /** Telemetry: the sources that feed it. */
  fedBy?: string[];
  /** Calculated: the function that works it out. */
  fn?: string;
  /** Kit slot: the part's twin type. */
  part?: string;
  /** Calculated: the properties it is worked out from. */
  inputs?: string[];
  /** Rule: its condition. KPI: what it shows. Stream: its id. */
  detail?: string;
}

export interface SchemaCard {
  id: string;
  kind: CardKind;
  /** Twin type id, interface id or kit id. */
  ref: string;
  label: string;
  icon?: string;
  area: string;
  description?: string;
  /** Every row; `shown` are the ones drawn when the card is folded. */
  rows: SchemaRow[];
  shown: SchemaRow[];
  counts: Record<PropertyKind, number>;
  expanded: boolean;
}

export interface SchemaEdge {
  id: string;
  layer: Layer;
  from: string;
  fromRow: string;
  to: string;
  toRow: string;
  label: string;
  /** Relation ends (crow's foot): many or one at each end. */
  fromEnd?: 'one' | 'many';
  toEnd?: 'one' | 'many';
  /** Source lines: the properties of the target the stream fills (a property row lights them). */
  props?: string[];
}

export interface Schema {
  cards: SchemaCard[];
  edges: SchemaEdge[];
  areas: string[];
}

export const LAYER_LABEL: Record<Layer, string> = { relations: 'Relations', kits: 'Kits and parts', calc: 'Calculations', kpis: 'KPIs', rules: 'Rules', sources: 'Sources', inherits: 'Shared properties' };
export const LAYERS: Layer[] = ['relations', 'kits', 'calc', 'kpis', 'rules', 'sources', 'inherits'];
/** Layers drawn when the page opens. */
export const DEFAULT_LAYERS: Layer[] = ['relations', 'kits', 'calc', 'kpis', 'rules'];

/** Area order on the canvas: where the operation's data starts, to where it ends. */
export const AREA_ORDER = ['Sources', 'Site', 'Vehicles', 'Devices', 'Plant', 'Storage', 'Port', 'Site services', 'Cameras', 'Network', 'Shared', 'KPIs and rules', 'Other'];
const OUT_AREA = 'KPIs and rules';
export const areaOf = (t: ObjectTypeDef) => t.category ?? 'Other';

export const cardId = (kind: CardKind, ref: string) => `${kind}:${ref}`;
/** The card a relation end names: a twin type or a shared property set. */
const endCard = (def: PackageDef, id: string) => (def.objectTypes.some((t) => t.id === id) ? cardId('type', id) : def.interfaces.some((i) => i.id === id) ? cardId('interface', id) : null);

function propRow(def: PackageDef, t: ObjectTypeDef | undefined, p: PropertyDef, relations: LinkTypeDef[]): SchemaRow {
  const kind = propertyKind(p);
  const rel = relations.find((l) => l.resolve.by === 'property' && l.resolve.property === p.id);
  const fedBy =
    kind === 'telemetry' && t
      ? [...new Set(def.mappings.filter((m) => (m.objectType === t.id || t.interfaces?.includes(m.objectType)) && m.fields.some((f) => f.property === p.id)).map((m) => def.sources.find((s) => s.id === m.source)?.label ?? m.source))]
      : undefined;
  return {
    key: p.id,
    label: p.label,
    kind,
    type: p.type,
    unit: p.unit,
    identifier: p.identifier,
    required: kind === 'attribute' && !p.optional,
    ref: rel?.to,
    fedBy,
    fn: p.derive,
    inputs: p.derive ? p.inputs : undefined,
  };
}

const ID_ROW: SchemaRow = { key: 'id', label: 'id', kind: 'id', type: 'string', identifier: true };
const KIND_ORDER: Record<string, number> = { id: 0, attribute: 1, telemetry: 2, calculated: 3, slot: 4, kpi: 5, rule: 5, stream: 5 };

export function buildSchema(def: PackageDef, opts: { expanded?: Set<string>; expandAll?: boolean; typeOfObject?: (id: string) => string | undefined } = {}): Schema {
  const cards: SchemaCard[] = [];
  const edges: SchemaEdge[] = [];
  const isOpen = (id: string) => !!opts.expandAll || !!opts.expanded?.has(id);
  const none = { attribute: 0, telemetry: 0, calculated: 0 };
  const counts = (rows: SchemaRow[]) => ({
    attribute: rows.filter((r) => r.kind === 'attribute').length,
    telemetry: rows.filter((r) => r.kind === 'telemetry').length,
    calculated: rows.filter((r) => r.kind === 'calculated').length,
  });

  for (const t of def.objectTypes) {
    // Relations that start on this type, or on a property set it has.
    const relations = def.linkTypes.filter((l) => l.from === t.id);
    const rows: SchemaRow[] = [ID_ROW, ...t.properties.map((p) => propRow(def, t, p, relations))].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
    const id = cardId('type', t.id);
    // Folded: the id, identifiers, required attributes and where relations start.
    const shown = isOpen(id) ? rows : rows.filter((r) => r.kind === 'id' || r.identifier || r.ref || (r.kind === 'attribute' && r.required && r.key !== 'name'));
    cards.push({ id, kind: 'type', ref: t.id, label: t.label, icon: t.icon, area: areaOf(t), description: t.description, rows, shown, counts: counts(rows), expanded: isOpen(id) });
  }

  for (const i of def.interfaces) {
    const relations = def.linkTypes.filter((l) => l.from === i.id);
    // The property as the first type that has it defines it.
    const props = i.properties.map((pid) => def.objectTypes.flatMap((t) => (t.interfaces?.includes(i.id) ? t.properties : [])).find((p) => p.id === pid) ?? ({ id: pid, label: pid, type: 'string' } as PropertyDef));
    const rows: SchemaRow[] = [ID_ROW, ...props.map((p) => ({ ...propRow(def, undefined, p, relations), fedBy: undefined }))].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
    const id = cardId('interface', i.id);
    cards.push({ id, kind: 'interface', ref: i.id, label: i.label, area: 'Shared', description: i.description, rows, shown: rows, counts: counts(rows), expanded: true });
  }

  for (const k of def.kits ?? []) {
    const rows: SchemaRow[] = k.parts.map((p): SchemaRow => ({ key: p.slot, label: p.label, kind: 'slot', part: p.type, required: p.required, type: def.objectTypes.find((t) => t.id === p.type)?.label ?? p.type, unit: partLinks(k, p.slot) }));
    const id = cardId('kit', k.id);
    cards.push({ id, kind: 'kit', ref: k.id, label: k.label, area: 'Devices', description: k.description, rows, shown: rows, counts: { attribute: 0, telemetry: 0, calculated: 0 }, expanded: true });
  }

  // Relations: from the property that holds the other object's id, to that object's id.
  for (const l of def.linkTypes) {
    const from = endCard(def, l.from);
    const to = endCard(def, l.to);
    if (!from || !to) continue;
    const [fe, te] = l.cardinality.split('-to-') as ['one' | 'many', 'one' | 'many'];
    edges.push({ id: `rel:${l.id}`, layer: 'relations', from, fromRow: l.resolve.by === 'property' ? l.resolve.property : 'id', to, toRow: 'id', label: l.label, fromEnd: fe, toEnd: te });
  }

  // Kits: the kit fits its hosts; each slot is a part of a twin type.
  for (const k of def.kits ?? []) {
    const kc = cardId('kit', k.id);
    for (const h of k.appliesTo) {
      const to = endCard(def, h);
      if (to) edges.push({ id: `fits:${k.id}:${h}`, layer: 'kits', from: kc, fromRow: 'id', to, toRow: 'id', label: 'fitted to' });
    }
    for (const p of k.parts) {
      if (def.objectTypes.some((t) => t.id === p.type)) edges.push({ id: `slot:${k.id}:${p.slot}`, layer: 'kits', from: kc, fromRow: p.slot, to: cardId('type', p.type), toRow: 'id', label: 'part' });
    }
  }

  // Shared property sets a type has.
  for (const t of def.objectTypes)
    for (const i of t.interfaces ?? []) if (def.interfaces.some((x) => x.id === i)) edges.push({ id: `inh:${t.id}:${i}`, layer: 'inherits', from: cardId('type', t.id), fromRow: 'id', to: cardId('interface', i), toRow: 'id', label: 'has' });

  // KPIs: each reads a property of one object (and maybe its plan, or an expression over its values).
  const kpiType = (id: string) => opts.typeOfObject?.(id) ?? def.objects?.find((o) => o.id === id)?.type ?? def.objectTypes.find((t) => t.id === id.toLowerCase())?.id;
  if (def.kpis.length) {
    const id = 'kpis:all';
    const rows: SchemaRow[] = def.kpis.map((k) => ({ key: k.id, label: k.label, kind: 'kpi', unit: k.unit, detail: `${k.objectId} · ${k.valueExpr ?? k.property}` }));
    cards.push({ id, kind: 'kpis', ref: 'kpis', label: 'KPI bar', area: OUT_AREA, description: 'The KPIs at the top of Vision, each read from one object.', rows, shown: rows, counts: none, expanded: true });
    for (const k of def.kpis) {
      const t = kpiType(k.objectId);
      const tc = t ? cardId('type', t) : null;
      const type = def.objectTypes.find((x) => x.id === t);
      if (!tc || !type) continue;
      const reads = new Set([k.property, ...(typeof k.plan === 'string' ? [k.plan] : []), ...namesIn(k.valueExpr ?? '', type.properties.map((p) => p.id))]);
      for (const prop of reads) if (type.properties.some((p) => p.id === prop)) edges.push({ id: `kpi:${k.id}:${prop}`, layer: 'kpis', from: tc, fromRow: prop, to: id, toRow: k.id, label: prop === k.plan ? 'plan' : 'shows' });
    }
  }

  // Rules: what each watches (the properties its condition names), and the alerts it opens.
  if (def.rules.length) {
    const id = 'rules:all';
    const rows: SchemaRow[] = def.rules.map((r) => ({ key: r.id, label: r.label, kind: 'rule', unit: r.severity, detail: r.when }));
    cards.push({ id, kind: 'rules', ref: 'rules', label: 'Alert rules', area: OUT_AREA, description: 'Conditions on objects that open an alert.', rows, shown: rows, counts: none, expanded: true });
    for (const r of def.rules) {
      const on = endCard(def, r.objectType);
      if (!on) continue;
      const props = on.startsWith('type:') ? (def.objectTypes.find((t) => t.id === r.objectType)?.properties.map((p) => p.id) ?? []) : (def.interfaces.find((i) => i.id === r.objectType)?.properties ?? []);
      for (const prop of namesIn(r.when, props)) edges.push({ id: `rule:${r.id}:${prop}`, layer: 'rules', from: on, fromRow: prop, to: id, toRow: r.id, label: 'watched by' });
    }
    if (def.objectTypes.some((t) => t.id === 'alert')) edges.push({ id: 'rules:alerts', layer: 'rules', from: id, fromRow: 'id', to: cardId('type', 'alert'), toRow: 'id', label: 'opens' });
  }

  // Sources: each stream to the twin types its pipelines fill.
  for (const src of def.sources) {
    const maps = def.mappings.filter((m) => m.source === src.id);
    if (!maps.length) continue;
    const id = cardId('source', src.id);
    const rows: SchemaRow[] = src.streams.filter((st) => maps.some((m) => m.stream === st.id)).map((st) => ({ key: st.id, label: st.label, kind: 'stream', detail: st.id, unit: st.rateHz ? `${st.rateHz} Hz` : undefined }));
    cards.push({ id, kind: 'source', ref: src.id, label: src.label, area: 'Sources', description: [src.owner, src.location].filter(Boolean).join(' · ') || undefined, rows, shown: rows, counts: none, expanded: true });
    for (const m of maps) {
      const to = endCard(def, m.objectType);
      if (to && rows.some((r) => r.key === m.stream)) edges.push({ id: `src:${m.id}`, layer: 'sources', from: id, fromRow: m.stream, to, toRow: 'id', label: 'feeds', props: m.fields.map((f) => f.property) });
    }
  }

  // Folded cards still show the rows their lines start or end on.
  for (const c of cards) {
    if (c.expanded) continue;
    const need = new Set(edges.flatMap((e) => [e.from === c.id ? e.fromRow : '', e.to === c.id ? e.toRow : '']).filter(Boolean));
    c.shown = c.rows.filter((r) => c.shown.includes(r) || need.has(r.key));
  }

  // Calculations: from the inputs to the value, on cards open enough to show both.
  for (const c of cards) {
    for (const r of c.rows) {
      for (const inp of r.inputs ?? []) {
        if (!c.shown.some((x) => x.key === inp) || !c.shown.some((x) => x.key === r.key)) continue;
        edges.push({ id: `calc:${c.ref}:${r.key}:${inp}`, layer: 'calc', from: c.id, fromRow: inp, to: c.id, toRow: r.key, label: 'worked into' });
      }
    }
  }

  const present = new Set(cards.map((c) => c.area));
  const areas = [...AREA_ORDER.filter((a) => present.has(a)), ...[...present].filter((a) => !AREA_ORDER.includes(a))];
  return { cards, edges, areas };
}

/** Property ids named in an expression, e.g. "status != 'down' && rssiDbm < -68" → status, rssiDbm. */
export function namesIn(expr: string, known: string[]) {
  const words = new Set(expr.replace(/(['"]).*?\1/g, ' ').match(/[A-Za-z_][\w]*/g) ?? []);
  return known.filter((k) => words.has(k));
}

/** What a kit slot connects to, as short text: "depends on router (data)". */
function partLinks(k: KitDef, slot: string) {
  const p = k.parts.find((x) => x.slot === slot);
  const links = (p?.links ?? []).filter((l) => l.to !== 'host');
  return links.map((l) => `${l.kind.replace(/-/g, ' ')} ${l.to}${l.medium ? ` (${l.medium})` : ''}`).join(', ') || undefined;
}

// ───────────────────────── search ─────────────────────────

export interface SchemaHit {
  card: string;
  row?: string;
  /** "Haul truck", or "Haul truck › Payload". */
  text: string;
  /** What matched, e.g. "telemetry · t · fed by Haul truck OBD (demo)". */
  detail: string;
  score: number;
}

/**
 * Find twin types, properties, shared sets, kits and sources by name, id,
 * unit or kind. Best matches first: whole name, then start of a word, then
 * anywhere; types before their properties.
 */
export function searchSchema(s: Schema, query: string, limit = 14): SchemaHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/\s+/);
  const score = (hay: string[]) => {
    const text = hay.filter(Boolean).join(' ').toLowerCase();
    if (!words.every((w) => text.includes(w))) return 0;
    const first = (hay[0] ?? '').toLowerCase();
    if (first === q) return 100;
    if (first.startsWith(q)) return 80;
    if (new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(first)) return 60;
    return 30;
  };
  const hits: SchemaHit[] = [];
  const KIND_NAME: Record<CardKind, string> = { type: 'twin type', interface: 'shared properties', kit: 'kit', kpis: 'KPIs', rules: 'rules', source: 'source' };
  for (const c of s.cards) {
    const sc = score([c.label, c.ref, c.area, c.description ?? '']);
    if (sc) hits.push({ card: c.id, text: c.label, detail: `${KIND_NAME[c.kind]} · ${c.area}`, score: sc + 5 });
    for (const r of c.rows) {
      if (r.kind === 'id') continue;
      const rs = score([r.label, r.key, r.kind, r.unit ?? '', r.part ?? '', ...(r.fedBy ?? []), r.fn ?? '', r.detail ?? '']);
      if (!rs) continue;
      const detail = [r.kind === 'slot' ? `part · ${r.type}` : r.kind, r.detail ?? '', r.unit && r.kind !== 'slot' ? r.unit : '', r.fedBy?.length ? `fed by ${r.fedBy.join(', ')}` : ''].filter(Boolean).join(' · ');
      hits.push({ card: c.id, row: r.key, text: `${c.label} › ${r.label}`, detail, score: rs });
    }
  }
  return hits.sort((a, b) => b.score - a.score || a.text.localeCompare(b.text)).slice(0, limit);
}

// ───────────────────────── layout ─────────────────────────

export const CARD_W = 270;
export const CARD_HEAD = 46;
export const ROW_H = 20;
export const SECTION_H = 20;
export const FOOT_H = 24;
const GAP = 22;
const AREA_PAD = 16;
const AREA_HEAD = 30;
const AREA_GAP = 60;
const PER_COLUMN = 4;

/** How tall a card is drawn: its header, section titles, rows and the folded-rows line. */
export function cardHeight(c: SchemaCard) {
  const sections = new Set(c.shown.map((r) => (r.kind === 'id' ? 'attribute' : r.kind))).size;
  const hidden = c.rows.length - c.shown.length;
  return CARD_HEAD + sections * SECTION_H + c.shown.length * ROW_H + (hidden ? FOOT_H : 6);
}

export interface Placed {
  cards: Record<string, { x: number; y: number }>;
  areas: { area: string; x: number; y: number; w: number; h: number }[];
}

/**
 * Areas side by side, each a box of card columns (four cards a column),
 * wrapping into a new band past `maxWidth`. Deterministic: the same
 * definition always lands the same way.
 */
export function layoutSchema(s: Schema, visibleAreas: Set<string> = new Set(s.areas), maxWidth = 3400): Placed {
  const out: Placed = { cards: {}, areas: [] };
  let x = 0;
  let y = 0;
  let bandH = 0;
  for (const area of s.areas) {
    if (!visibleAreas.has(area)) continue;
    const cs = s.cards.filter((c) => c.area === area);
    if (!cs.length) continue;
    const cols = Math.ceil(cs.length / PER_COLUMN);
    const w = cols * CARD_W + (cols - 1) * GAP + AREA_PAD * 2;
    if (x > 0 && x + w > maxWidth) {
      x = 0;
      y += bandH + AREA_GAP;
      bandH = 0;
    }
    let h = 0;
    for (let col = 0; col < cols; col++) {
      let cy = AREA_HEAD + AREA_PAD;
      for (const c of cs.slice(col * PER_COLUMN, (col + 1) * PER_COLUMN)) {
        out.cards[c.id] = { x: x + AREA_PAD + col * (CARD_W + GAP), y: y + cy };
        cy += cardHeight(c) + GAP;
      }
      h = Math.max(h, cy - GAP + AREA_PAD);
    }
    out.areas.push({ area, x, y, w, h });
    x += w + AREA_GAP;
    bandH = Math.max(bandH, h);
  }
  return out;
}

/** Cards and lines connected to a card (or one of its rows), for highlighting. */
export function neighbours(s: Schema, card: string, row?: string, layers?: Set<Layer>) {
  const lit = s.edges.filter((e) => (!layers || layers.has(e.layer)) && ((e.from === card && (!row || e.fromRow === row)) || (e.to === card && (!row || e.toRow === row || !!e.props?.includes(row)))));
  return { edges: new Set(lit.map((e) => e.id)), cards: new Set([card, ...lit.flatMap((e) => [e.from, e.to])]) };
}
