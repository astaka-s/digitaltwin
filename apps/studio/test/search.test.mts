/**
 * The Studio's search: own words in, things to do, answers, finds and guides out.
 * Run: node --import tsx apps/studio/test/search.test.mts
 */
import { coalMining } from '@platform/coal-mining';
import { close, EXAMPLES, parse, search } from '../src/lib/search.ts';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};
const def = coalMining;
const ctx = { ids: { 'haul-truck': ['HT-01', 'HT-04', 'HT-05'], 'coal-tipper': ['DT-01', 'DT-05'] } };
const titles = (a: { title: string }[]) => a.map((x) => x.title);

// Reading the words.
{
  const p = parse('integrate a dump truck OBD');
  ok(p.intent === 'add', 'integrate → add', p);
  ok(p.terms.map((t) => t.word).join('|') === 'dump truck|obd', 'phrase kept whole, stop words dropped', p.terms);
  ok(p.terms[1].alts.includes('j1939'), 'OBD knows J1939');
  ok(parse('OBD + Dump Truck').intent === null && parse('OBD + Dump Truck').terms.length === 2, '"+" splits terms');
  ok(parse('where does truck speed come from').intent === 'explain', 'where does … come from → explain');
  ok(parse('show pumps on the map').intent === 'show', 'show … on the map → show');
  ok(parse('alert when a PLC is offline').intent === 'alert', 'alert when → alert');
  ok(close('trukc', 'truck') && close('excavtor', 'excavator') && !close('pump', 'truck'), 'near spellings, swapped letters too');
}

// "integrate a dump truck OBD" and "OBD + Dump Truck": the truck tracker guide first, for the haul truck.
for (const q of ['integrate a dump truck OBD', 'OBD + Dump Truck', 'connect obd to dump trucks', 'dump trukc obd']) {
  const r = search(def, q, ctx);
  const first = r.do[0];
  ok(first?.run.kind === 'dialog' && first.run.dialog === 'tracker', `${q}: first thing to do is the truck tracker guide`, r.do);
  ok(r.answers.some((a) => a.id === 'type-haul-truck'), `${q}: explains the Haul truck`, titles(r.answers));
  ok(r.guides[0]?.id === 'g-vehicle', `${q}: the OBD guide`, titles(r.guides));
}
{
  const r = search(def, 'integrate a dump truck OBD', ctx);
  ok(r.do.some((d) => d.run.kind === 'wizard' && d.run.name === 'Dump truck OBD'), 'also: the wizard, with the name filled in', r.do);
  ok(!r.answers.some((a) => a.id.startsWith('prop-')), 'adding does not list single values', titles(r.answers));
  const t = r.answers.find((a) => a.id === 'type-haul-truck')!;
  ok(t.lines.some((l) => l.label === 'Data from' && /telematics|GNSS/i.test(l.text)), 'says where the haul truck’s data comes from', t.lines);
  ok(t.lines.some((l) => l.label === 'In Vision' && /built-in 3D model/.test(l.text)), 'says how it shows in Vision', t.lines);
  ok(t.lines.some((l) => l.label === 'Objects' && l.text.includes('HT-01')), 'lists its live objects', t.lines);
}

// Understanding the data.
{
  const r = search(def, 'where does truck speed come from', ctx);
  const a = r.answers[0];
  ok(a?.id.startsWith('prop-haul-truck-') && /Speed/.test(a.title), 'truck speed → the speed value first', titles(r.answers));
  ok(a?.lines.some((l) => l.label === 'Comes from' && /field|Calculated/.test(l.text)), 'with its source and field', a?.lines);
  ok(a?.links.some((l) => l.run.kind === 'asset' && l.run.value === 'speedKmh' || l.run.kind === 'asset'), 'and a link to it on the asset page', a?.links);
  const c = search(def, 'how is the crusher defined', ctx);
  ok(c.answers[0]?.id === 'type-crusher', 'crusher → the Crusher type first', titles(c.answers));
}

// Showing, alerts, finding.
{
  const s = search(def, 'show pumps on the map', ctx);
  ok(s.do[0]?.run.kind === 'display' && s.do[0].run.type === 'sump', 'pumps on the map → Show Sumps in Vision', s.do);
  const al = search(def, 'alert when a PLC is offline', ctx);
  ok(al.do.some((d) => d.run.kind === 'wizard' && d.run.option === 'plc-opcua' && !d.run.name), 'PLC offline → PLC monitoring', al.do);
  ok(al.guides.some((g) => g.id === 'g-plc'), 'and its guide');
  const o = search(def, 'DT-05', ctx);
  ok(o.found[0]?.run.kind === 'asset' && o.found[0].run.object === 'DT-05' && o.found[0].run.type === 'coal-tipper', 'an object id opens its asset page', o.found);
  const cam = search(def, 'connect a camera', ctx);
  ok(cam.do.some((d) => d.run.kind === 'tab' && d.run.tab === 'cameras'), 'camera → the Cameras page', cam.do);
  ok(cam.guides[0]?.id === 'g-camera', 'and the camera guide');
  const w = search(def, 'weather station', ctx);
  ok(w.do[0]?.run.kind === 'wizard' && w.do[0].run.option === 'weather', 'weather station → the weather template', w.do);
  ok(!search(def, 'pump', ctx).guides.some((g) => g.id === 'g-vehicle'), 'pump is not near "dump"');
  ok(search(def, '', ctx).do.length === 0, 'nothing typed → nothing listed');
}

// Every example gives something.
for (const q of EXAMPLES) {
  const r = search(def, q, ctx);
  ok(r.do.length + r.answers.length + r.found.length + r.guides.length > 0, `example "${q}" finds something`);
}

// "Where": a value now and where it comes from; where an object is.
{
  const now = 1_000_000;
  const report = {
    at: now,
    counts: { excavator: 2, 'haul-truck': 2 },
    ids: { excavator: ['EX-01', 'EX-02'], 'haul-truck': ['HT-01', 'HT-04'] },
    glance: { 'haul-truck': { 'HT-04': { zone: 'Haul Road HR-1', status: 'Hauling loaded', level: 'alarm', why: 'Speed 31 km/h' } } },
    samples: { excavator: { id: 'EX-02', props: { heading: 120 } } },
    objects: {
      'EX-01': { type: 'excavator', props: { heading: 341 }, propsAt: { heading: now - 3000 }, updatedAt: now, calc: {} },
      'HT-04': { type: 'haul-truck', props: { lat: -3.62, lon: 115.63 }, propsAt: { lat: now - 1000 }, updatedAt: now, calc: {} },
    },
  } as any;
  const ids = { excavator: ['EX-01', 'EX-02'], 'haul-truck': ['HT-01', 'HT-04'] };
  const line = (a: any, label: string) => a?.lines.find((l: any) => l.label === label)?.text ?? '';
  const h = search(def, 'excavator heading', { ids, report, now });
  const a = h.answers[0];
  ok(a?.title === 'Heading of Excavator', 'excavator heading → the Heading value first', titles(h.answers));
  ok(/Excavator GNSS · once a second/.test(line(a, 'Comes from')), 'with its source, stream and rate', a?.lines);
  ok(line(a, 'Now, e.g.') === '120 ° on EX-02 (one of them)', 'and a live example', a?.lines);
  ok(a?.links[0].run.kind === 'asset' && (a.links[0].run as any).value === 'heading', 'opening the value on the asset page', a?.links);
  const e = search(def, 'EX-01 heading', { ids, report, now });
  ok(e.objects.join() === 'EX-01', 'an object named by id is asked for', e.objects);
  ok(e.answers[0]?.title === 'Heading of EX-01' && line(e.answers[0], 'Now') === '341 ° · 3 s ago', "EX-01 heading → that excavator's heading now", e.answers[0]?.lines);
  ok((e.answers[0]?.links[0].run as any).object === 'EX-01', 'its asset page');
  const off = search(def, 'EX-01 heading', { ids, now });
  ok(line(off.answers[0], 'Now') === 'Open Vision to see it live.', 'without a running twin it says so', off.answers[0]?.lines);
  const w = search(def, 'where is HT-04', { ids, report, now });
  const wa = w.answers[0];
  ok(wa?.title === 'Where HT-04 is', 'where is HT-04 → where it is', titles(w.answers));
  ok(line(wa, 'Area') === 'Haul Road HR-1' && line(wa, 'In the operation') === 'Stage 2: Haul road HR-1', 'its area and its stage of the operation', wa?.lines);
  ok(line(wa, 'Position').startsWith('-3.620000, 115.630000') && line(wa, 'Doing') === 'Hauling loaded · Speed 31 km/h', 'its position and what it is doing', wa?.lines);
  ok(search(def, 'ht04', { ids, report, now }).answers[0]?.title === 'Where HT-04 is', 'the id typed without its dash');
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
