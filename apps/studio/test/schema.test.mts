/**
 * Atlas › Diagram: the coal mining package as a schema (cards, rows by kind,
 * relations with cardinality, kits, shared sets), its search and its layout.
 */
import { coalMining } from '@platform/coal-mining';
import { withNewSections } from '@platform/runtime';
import type { PackageDef } from '@platform/contracts';
import { buildSchema, cardHeight, layoutSchema, namesIn, neighbours, searchSchema } from '../src/lib/schema';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};
const def = coalMining;

// ── cards ──
const s = buildSchema(def);
const card = (id: string) => s.cards.find((c) => c.id === id)!;
ok(s.cards.filter((c) => c.kind === 'type').length === def.objectTypes.length, 'one card per twin type', s.cards.length);
ok(s.cards.filter((c) => c.kind === 'interface').length === def.interfaces.length && s.cards.filter((c) => c.kind === 'kit').length === (def.kits ?? []).length, 'a card per shared set and per kit');
const ht = card('type:haul-truck');
ok(ht.rows[0].key === 'id' && ht.rows.length === def.objectTypes.find((t) => t.id === 'haul-truck')!.properties.length + 1, 'a type card lists the id, then every property', ht.rows.length);
const order = ht.rows.map((r) => r.kind);
ok(order.join(',') === [...order].sort((a, b) => ['id', 'attribute', 'telemetry', 'calculated'].indexOf(a) - ['id', 'attribute', 'telemetry', 'calculated'].indexOf(b)).join(','), 'rows grouped: attributes, telemetry, calculated', order);
ok(ht.counts.telemetry > 10 && ht.counts.calculated >= 1, 'with counts per kind', ht.counts);
ok(ht.shown.length < ht.rows.length && ht.shown.some((r) => r.key === 'loader'), 'folded: the key rows only, and the row its relation starts on', ht.shown.map((r) => r.key));
const payload = ht.rows.find((r) => r.key === 'payload')!;
ok(payload.kind === 'telemetry' && payload.unit === 't' && payload.fedBy?.includes('Haul truck OBD (demo)'), 'telemetry says which source feeds it', payload);
const elev = ht.rows.find((r) => r.key === 'elevationRL')!;
ok(elev.kind === 'calculated' && elev.fn === 'vehicle.elevationRL', 'calculated says what works it out', elev);
ok(buildSchema(def, { expanded: new Set(['type:haul-truck']) }).cards.find((c) => c.id === 'type:haul-truck')!.shown.length === ht.rows.length, 'expanded: every row');
ok(buildSchema(def, { expandAll: true }).cards.every((c) => c.shown.length === c.rows.length), 'show every property: all cards open');

// ── lines ──
const rel = s.edges.find((e) => e.id === 'rel:truck-loaded-by')!;
ok(rel && rel.from === 'type:haul-truck' && rel.fromRow === 'loader' && rel.to === 'type:excavator' && rel.toRow === 'id' && rel.fromEnd === 'many' && rel.toEnd === 'one', 'relation: from the loader row to the excavator id, many to one', rel);
ok(s.edges.find((e) => e.id === 'rel:device-connected-to')?.from === 'interface:equipment', 'relations on a shared set start on its card');
ok(s.edges.some((e) => e.id === 'fits:mobile-equipment:excavator') && s.edges.some((e) => e.id === 'slot:mobile-equipment:tracker' && e.to === 'type:gps-tracker'), 'kits: fitted to their hosts, each slot to its part type');
ok(s.edges.some((e) => e.id === 'inh:haul-truck:vehicle'), 'shared sets: which types have them');
ok(s.edges.every((e) => s.cards.some((c) => c.id === e.from) && s.cards.some((c) => c.id === e.to)), 'every line joins two cards');
ok(s.cards.every((c) => c.expanded || s.edges.filter((e) => e.from === c.id && e.fromRow !== 'id').every((e) => c.shown.some((r) => r.key === e.fromRow))), 'a folded card still shows the rows its lines start on');

// ── highlight ──
const n = neighbours(s, 'type:haul-truck', undefined, new Set(['relations']));
ok(n.cards.has('type:excavator') && n.edges.has('rel:truck-loaded-by') && !n.edges.has('inh:haul-truck:vehicle'), 'clicking a card lights its neighbours on the shown layers', [...n.cards]);
const nr = neighbours(s, 'type:haul-truck', 'payload', new Set(['relations']));
ok(nr.edges.size === 0 && nr.cards.size === 1, 'a row with no lines on the shown layers lights only itself');

// ── search ──
const first = (q: string) => searchSchema(s, q)[0];
ok(first('haul truck')?.card === 'type:haul-truck' && !first('haul truck')?.row, 'a type by its name comes first', searchSchema(s, 'haul truck').slice(0, 3));
ok(first('payload')?.row === 'payload', 'a property by its name', first('payload'));
ok(searchSchema(s, 'truck obd', 400).some((h) => h.card === 'type:haul-truck' && h.row === 'payload'), 'properties by the source that feeds them');
ok(searchSchema(s, 'imei').some((h) => h.card === 'type:gps-tracker'), 'identifiers by id', searchSchema(s, 'imei').slice(0, 2));
ok(searchSchema(s, 'battery').some((h) => h.card === 'kit:cctv-pole' && h.row === 'battery'), 'kit slots');
ok(searchSchema(s, '°c').length > 3 && searchSchema(s, '°c').every((h) => h.row), 'by unit', searchSchema(s, '°c').length);
ok(searchSchema(s, 'zzqx').length === 0 && searchSchema(s, '  ').length === 0, 'nothing for no match or an empty box');

// ── layout ──
const p = layoutSchema(s);
ok(Object.keys(p.cards).length === s.cards.length, 'every card is placed');
const boxes = s.cards.map((c) => ({ id: c.id, ...p.cards[c.id], h: cardHeight(c) }));
const overlap = boxes.find((a) => boxes.some((b) => a !== b && a.x < b.x + 270 && b.x < a.x + 270 && a.y < b.y + b.h && b.y < a.y + a.h));
ok(!overlap, 'no two cards overlap', overlap);
ok(p.areas.every((a) => s.cards.filter((c) => c.area === a.area).every((c) => p.cards[c.id].x >= a.x && p.cards[c.id].x + 270 <= a.x + a.w && p.cards[c.id].y + cardHeight(c) <= a.y + a.h)), 'every card sits inside its area box');
const only = layoutSchema(s, new Set(['Vehicles']));
ok(Object.keys(only.cards).length === s.cards.filter((c) => c.area === 'Vehicles').length && only.areas.length === 1, 'hiding areas leaves only the shown ones');
ok(JSON.stringify(layoutSchema(s)) === JSON.stringify(p), 'the same model always lands the same way');

// ── step 2: lineage ──
{
  const open = buildSchema(def, { expanded: new Set(['type:crusher', 'type:barge', 'type:stockpile']) });
  const e = (id: string) => open.edges.find((x) => x.id === id);
  ok(e('calc:crusher:motorLoad:amps')?.fromRow === 'amps' && e('calc:crusher:motorLoad:amps')?.toRow === 'motorLoad', 'calculation: amps is worked into motor load', open.edges.filter((x) => x.layer === 'calc').length);
  ok(['active', 'capacity', 'tonnes', 'loadRate'].every((i) => e(`calc:barge:etaFull:${i}`)), 'a value from several inputs has a line from each');
  ok(!s.edges.some((x) => x.layer === 'calc' && x.from === 'type:crusher'), 'folded cards draw no calculation lines (open the card to see them)');
  const motor = card('type:crusher').rows.find((r) => r.key === 'motorLoad')!;
  ok(motor.inputs?.join() === 'amps', 'the row knows its inputs', motor);
  const lit = neighbours(open, 'type:crusher', 'motorLoad');
  ok(lit.edges.has('calc:crusher:motorLoad:amps'), 'clicking a calculated value lights its inputs');

  ok(card('kpis:all').rows.length === def.kpis.length, 'a KPI card with every KPI');
  ok(s.edges.some((x) => x.id === 'kpi:sr:srToday' && x.from === 'type:site') && s.edges.some((x) => x.id === 'kpi:sr:srPlan' && x.label === 'plan'), 'KPI lines: the value and its plan, from the object it reads', s.edges.filter((x) => x.layer === 'kpis').map((x) => x.id).slice(0, 5));
  ok(['fleetActive', 'coalActive', 'fleetTotal', 'coalTotal'].every((p) => s.edges.some((x) => x.id === `kpi:fleet:${p}`)), 'and the values its expression uses');
  ok(card('type:site').shown.some((r) => r.key === 'tonnesToday'), 'a folded card still shows the rows a KPI reads');

  ok(card('rules:all').rows.length === def.rules.length, 'a rules card with every rule');
  ok(s.edges.some((x) => x.id === 'rule:net-rain-fade:rssiDbm' && x.from === 'type:radio-link') && s.edges.some((x) => x.id === 'rule:net-rain-fade:status'), 'rule lines: the properties its condition names', s.edges.filter((x) => x.layer === 'rules').map((x) => x.id));
  ok(s.edges.some((x) => x.id === 'rule:net-congested:utilPct' && x.from === 'interface:network-link'), 'a rule on a shared set watches the set');
  ok(s.edges.some((x) => x.id === 'rules:alerts' && x.to === 'type:alert'), 'rules open alerts');
  ok(namesIn("status != 'down' && rssiDbm < -68", ['status', 'rssiDbm', 'down', 'tempC']).join() === 'status,rssiDbm', 'names in an expression, not in its quoted text');

  const src = card('source:demo-haul-truck');
  ok(src && src.area === 'Sources' && src.rows.map((r) => r.key).join() === 'haul-truck-state,haul-truck-gps', 'a card per source with its mapped streams', src?.rows.map((r) => r.key));
  const feed = s.edges.find((x) => x.layer === 'sources' && x.from === 'source:demo-haul-truck' && x.fromRow === 'haul-truck-state')!;
  ok(feed?.to === 'type:haul-truck' && feed.props?.includes('payload'), 'source lines: stream to twin type, with the properties it fills');
  ok(neighbours(s, 'type:haul-truck', 'payload').edges.has(feed.id), 'clicking a reading lights the stream that feeds it');
  ok(searchSchema(s, 'rssiDbm').some((h) => h.card === 'rules:all'), 'search finds rules by what they watch');
  ok(s.areas[0] === 'Sources' && s.areas.includes('KPIs and rules'), 'sources first, KPIs and rules last', s.areas);

  // A definition saved before inputs were described gets them from the package.
  const old: PackageDef = JSON.parse(JSON.stringify(def));
  for (const t of old.objectTypes) for (const p of t.properties) delete p.inputs;
  const up = withNewSections(old, def);
  ok(up.objectTypes.find((t) => t.id === 'crusher')!.properties.find((p) => p.id === 'motorLoad')!.inputs?.join() === 'amps', 'saved definitions get the inputs from the package');
  ok(withNewSections(up, def) === up, 'and again changes nothing');
}

console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
