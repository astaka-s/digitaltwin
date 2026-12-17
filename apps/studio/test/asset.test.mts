/**
 * Atlas › Assets: one type's values with where each comes from and what uses
 * it, its connections, kits, rules and KPIs (coal mining package).
 */
import { coalMining } from '@platform/coal-mining';
import { assetAreas, describeAsset, rateText } from '../src/lib/asset';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};
const def = coalMining;
const v = (type: string, prop: string) => {
  const a = describeAsset(def, type)!;
  return [...a.values.details, ...a.values.readings, ...a.values.calculated].find((x) => x.prop.id === prop)!;
};

// ── where values come from ──
const heading = v('excavator', 'heading');
ok(heading.group === 'readings' && heading.origins[0]?.kind === 'stream' && heading.origins[0].text === 'Excavators and loader (demo) › Excavator GNSS' && heading.origins[0].rate === 'once a second', 'a reading names its source, stream and rate', heading.origins);
const speed = v('haul-truck', 'speedKmh');
ok(speed.origins.some((o) => o.from === 'speed') && speed.origins[0].rate === '30 a second', 'and the record field it is read from', speed.origins);
const elev = v('haul-truck', 'elevationRL');
ok(elev.group === 'calculated' && elev.origins[0].kind === 'calculated' && elev.origins[0].text === 'Worked out from Position' && elev.inputs.map((p) => p.id).join() === 'position', 'a calculated value says what it is worked out from', elev.origins);
ok(v('haul-truck', 'position').feeds.some((p) => p.id === 'elevationRL'), 'and its input knows what it feeds');
const cap = v('haul-truck', 'capacity');
ok(cap.group === 'details' && cap.origins[0].kind !== 'none', 'a detail with no stream says who keeps it', cap.origins);
ok(describeAsset(def, 'jetty')!.values.details.every((x) => x.origins.length > 0), 'every value has an origin line');

// ── what uses a value ──
ok(v('haul-truck', 'speedKmh').onCard, 'a value knows its card');
const radio = def.objectTypes.find((t) => t.id === 'radio-link')!;
ok(v(radio.id, 'rssiDbm').rules.length === 1 && v(radio.id, 'status').rules.length >= 1, 'and the rules that watch it (through a shared set)', v(radio.id, 'rssiDbm').rules.map((r) => r.id));
const loader = v('haul-truck', 'loader');
ok(loader.relation?.to === 'excavator' && loader.relation.toLabel === 'Excavator', 'a value naming another object shows the relation', loader.relation);
const site = describeAsset(def, 'site')!;
ok(site.kpis.length === def.kpis.length && site.values.readings.concat(site.values.calculated, site.values.details).some((x) => x.kpis.length), 'the site carries the KPI bar, value by value', site.kpis.length);

// ── connections, shared sets, kits ──
const ex = describeAsset(def, 'excavator')!;
ok(ex.connections.some((c) => c.dir === 'in' && c.other === 'haul-truck' && c.text === 'Haul truck → loaded by it'), 'relations pointing here read from the other side', ex.connections.map((c) => c.text));
const truck = describeAsset(def, 'haul-truck')!;
ok(truck.connections.some((c) => c.dir === 'out' && c.text === 'Loaded by → Excavator'), 'and relations it holds read forwards', truck.connections.map((c) => c.text));
ok(truck.shared.some((s) => s.label === 'Vehicle') && truck.kits.length > 0, 'shared sets and kits', [truck.shared, truck.kits.map((k) => k.id)]);
ok(truck.sources.length >= 1 && truck.sources[0].streams.some((s) => s.id === 'haul-truck-gps'), 'its sources, each once with its streams', truck.sources);
ok(describeAsset(def, radio.id)!.rules.length >= 2 && truck.rules.length === 0, 'rules on the type or its shared sets', describeAsset(def, radio.id)!.rules.map((r) => r.id));
const parts = def.kits?.[0]?.parts[0];
if (parts) ok(describeAsset(def, parts.type)!.partOf.length > 0, 'a part type knows the kits it is in');
ok(describeAsset(def, 'nope') === null, 'an unknown type gives nothing');

// ── grouping and order ──
const areas = assetAreas(def);
ok(areas.reduce((n, a) => n + a.types.length, 0) === def.objectTypes.length && new Set(areas.map((a) => a.area)).size === areas.length, 'every type in exactly one area');
ok(truck.values.readings[0].prop.cardOrder !== undefined, 'card values come first');
ok(rateText(30) === '30 a second' && rateText(1) === 'once a second' && rateText(0.2) === 'every 5 s' && rateText(1 / 120) === 'every 2 min' && rateText(undefined) === undefined, 'rates in words');

console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
