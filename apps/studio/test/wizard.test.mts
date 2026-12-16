/**
 * The new-object wizard's logic: the six families, "what is it?", many objects
 * at once, the fields a device will send, and what step 5 writes.
 * Run: node --import tsx apps/studio/test/wizard.test.mts
 */
import type { PackageDef } from '@platform/contracts';
import { compilePipeline, runPipeline } from '@platform/runtime';
import { coalMining } from '@platform/coal-mining';
import { catalog } from '@platform/connectors';
import { bulkProblems, expectedStreams, FAMILIES, healthFields, offlineRule, OPTIONS, parseBulk, sourcesFor, suggest } from '../src/lib/families.ts';
import { exprProblem } from '@platform/runtime';
import { applyMapping, keyDef, keyOf, NEW_TYPE, suggestTargets } from '../src/lib/mapping.ts';
import { applyDisplay, displayNote, displayProblem, draftFrom, objectsOf } from '../src/lib/display.ts';
import { validate } from '../src/lib/model.ts';
import { siteFn } from '@platform/runtime';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};
const fresh = (): PackageDef => structuredClone(coalMining);

// The catalogue: six families, every option in one, every connector real.
{
  ok(FAMILIES.length === 6, 'six families');
  ok(OPTIONS.every((o) => FAMILIES.some((f) => f.id === o.family)), 'every option is in a family');
  ok(FAMILIES.every((f) => OPTIONS.some((o) => o.family === f.id)), 'every family has options');
  const bad = OPTIONS.filter((o) => o.route.kind === 'connect' && !catalog.some((m) => m.id === (o.route as { connector: string }).connector));
  ok(!bad.length, 'every connect option names a connector that exists', bad.map((o) => o.id));
  ok(new Set(OPTIONS.map((o) => o.id)).size === OPTIONS.length, 'option ids are unique');
  ok(OPTIONS.find((o) => o.id === 'tr069')?.family === 'network', 'TR-069 sits with the network devices');
}

// "What is it?" from the words people use.
{
  const top = (t: string) => suggest(t)[0]?.id;
  ok(top('Dewatering pump') === 'pump', 'a pump suggests the pump template', suggest('Dewatering pump').map((o) => o.id));
  ok(top('truck OBD') === 'tracker', 'truck OBD suggests the tracker guide');
  ok(top('core switch snmp') === 'snmp', 'a switch suggests SNMP');
  ok(top('ACS CWMP modem') === 'tr069', 'CWMP suggests TR-069');
  ok(top('postgres database server') === 'sql', 'a database server suggests SQL');
  ok(top('shift user input form') === 'form', 'user input suggests forms');
  ok(top('MQTT sensor') === 'mqtt', 'MQTT suggests MQTT');
  ok(suggest('').length === 0 && suggest('zzzz').length === 0, 'nothing for nothing');
}

// Many objects: pasted rows, problems, one source each where the connector reads one device.
{
  const rows = parseBulk('id, name, host, unitId\nPMP-01, Sump 1, 10.0.4.11, 1\nPMP-02;Sump 2;10.0.4.12\n\nPMP-03\t\t10.0.4.13\t3', ['host', 'unitId']);
  ok(rows.length === 3 && rows[0].values.host === '10.0.4.11' && rows[1].name === 'Sump 2' && rows[2].name === undefined && rows[2].values.unitId === '3', 'rows parse with commas, semicolons and tabs, header skipped', rows);
  ok(bulkProblems([...rows, rows[0]], ['host'], ['host']).some((p) => p.includes('twice')), 'duplicates are found');
  ok(bulkProblems([{ id: 'X', values: {} }], ['host'], ['host'])[0]?.includes('host is empty'), 'an empty required setting is found');
  const src = sourcesFor({ base: 'sump-pump', label: 'Sump pump', connector: 'modbus', settings: { host: '', registers: 'level = 40001 : float32', unitId: 1 }, streams: [], runsOn: 'agent', agentId: 'pit', rows, taken: [{ id: 'sump-pump-pmp-01' }] });
  ok(src.length === 3, 'one Modbus source per object');
  ok(src[0].id === 'sump-pump-pmp-01-2' && src[1].id === 'sump-pump-pmp-02', 'ids are unique', src.map((s) => s.id));
  ok(src[0].settings.subject === 'PMP-01' && src[0].settings.host === '10.0.4.11' && src[0].settings.unitId === 1 && src[2].settings.unitId === 3, 'each gets its own host, unit id and object id', src.map((s) => s.settings));
  ok(src[1].settings.unitId === 1, 'shared settings fill what a row leaves out');
  ok(src.every((s) => s.agentId === 'pit' && s.runsOn === 'agent'), 'all run on the chosen agent');
  const opc = sourcesFor({ base: 'conveyor', label: 'Conveyor', connector: 'opcua', settings: { endpoint: 'opc.tcp://plc:4840', tags: 'speed = ns=2;s={id}.Speed' }, streams: [], runsOn: 'agent', rows: [{ id: 'CV-01', values: {} }], taken: [] });
  ok(opc[0].settings.tags === 'speed = ns=2;s=CV-01.Speed', '{id} in settings becomes the object id');
  const mq = sourcesFor({ base: 'lora', label: 'LoRa', connector: 'mqtt', settings: { url: 'wss://x' }, streams: [], runsOn: 'browser', rows, taken: [] });
  ok(mq.length === 1, 'one MQTT source brings many objects');
}

// What a device will send, from its settings.
{
  const m = expectedStreams('modbus', { registers: 'level = 40001 : float32\nflow = 30005 : uint16 * 0.1\nrunning = 00001 : bool, count = 40010 : uint32' });
  ok(m[0]?.id === 'registers' && m[0].fields.map((f) => `${f.path}:${f.type}`).join() === 'level:number,flow:number,running:boolean,count:integer', 'Modbus registers become typed fields', m[0]?.fields);
  const o = expectedStreams('opcua', { tags: 'speed = ns=2;s=CV.Speed\nrunning = ns=2;s=CV.Running' });
  ok(o[0]?.id === 'tags' && o[0].fields[1].type === 'boolean', 'OPC UA tags become fields');
  ok(expectedStreams('rest', { url: 'x' }).length === 0, 'nothing expected for connectors that discover');
}

// PLC monitoring: the health stream and its alert.
{
  ok(suggest('PLC monitoring opc ua')[0]?.id === 'plc-opcua', 'PLC monitoring over OPC UA is suggested', suggest('PLC monitoring opc ua').map((o) => o.id));
  ok(suggest('monitor modbus plc health')[0]?.id === 'plc-modbus', 'PLC monitoring over Modbus is suggested');
  const o = expectedStreams('opcua', { tags: '', health: true });
  ok(o.length === 1 && o[0].id === 'health' && o[0].fields.some((f) => f.path === 'serverState'), 'OPC UA without tags: just the health stream');
  const m = expectedStreams('modbus', { registers: 'level = 40001 : float32' });
  ok(m.map((x) => x.id).join() === 'registers,health' && m[1].fields.some((f) => f.path === 'exceptionCode'), 'Modbus: registers and health (on unless switched off)');
  ok(expectedStreams('modbus', { registers: 'level = 40001', health: false }).length === 1, 'health off: no health stream');
  ok(healthFields('opcua').find((f) => f.path === 'online')?.type === 'boolean', 'online is a yes/no');
  const r = offlineRule('plc', 'PLC', 'online', 'lastError');
  ok(!exprProblem(r.when) && r.severity === 'critical' && r.autoClear && r.message.includes('{lastError}'), 'the offline rule is a valid expression that clears itself', { r, p: exprProblem(r.when) });
  const manifestOpc = catalog.find((x) => x.id === 'opcua')!;
  const manifestMb = catalog.find((x) => x.id === 'modbus')!;
  ok(!(manifestMb.settingsSchema.required as string[]).includes('registers') && 'health' in (manifestOpc.settingsSchema.properties as object), 'registers optional; both connectors have the health switch');
}

// Step 5: a new twin type, its properties, and the mapping.
{
  const d = fresh();
  d.sources.push({ id: 'weather', label: 'Weather', connector: 'rest', settings: {}, streams: [], enabled: true });
  const fields = [
    { path: 'time', type: 'string' as const },
    { path: 'temperature_2m', type: 'number' as const },
    { path: 'wind_speed_10m', type: 'number' as const },
  ];
  const targets = suggestTargets(fields, undefined, undefined, '__fixed', '');
  ok(targets.temperature_2m === '__new' && targets.time === '__skip', 'fields become new properties of a new type; the record time is left out', targets);
  targets.time = '__skip';
  const r = applyMapping(d, { source: 'weather', stream: 'current', fields, typeId: NEW_TYPE, newType: 'Site weather', icon: 'wave', category: 'Business', key: keyDef('__fixed', 'WX-01'), mode: 'upsert', targets });
  const t = d.objectTypes.find((x) => x.id === r.typeId)!;
  ok(r.typeId === 'site-weather' && t.category === 'Business' && t.icon === 'wave', 'the type is named, grouped and given an icon', { id: r.typeId, c: t?.category });
  ok(t.properties.map((p) => p.id).join() === 'temperature2m,windSpeed10m', 'two properties, the skipped field is not one', t.properties.map((p) => p.id));
  const m = d.mappings.find((x) => x.id === r.mappingId)!;
  ok(m.key.from === 'fixed' && keyOf(m.key) === '__fixed', 'the mapping always names one object');
  // The runtime writes every record to that one object.
  const c = compilePipeline(m, t);
  const res = runPipeline(c, { source: 'weather', type: 'current', time: Date.now(), data: { time: 'x', temperature_2m: 31.2, wind_speed_10m: 12 } }, () => undefined);
  ok(res.id === 'WX-01' && res.props.temperature2m === 31.2, 'records land on WX-01', res);
  // Mapping again keeps pipeline steps people added later.
  m.filter = 'temperature_2m > -50';
  applyMapping(d, { source: 'weather', stream: 'current', fields, typeId: r.typeId, key: keyDef('__fixed', 'WX-01'), mode: 'upsert', targets: { temperature_2m: 'temperature2m' }, existing: m });
  const again = d.mappings.filter((x) => x.source === 'weather');
  ok(again.length === 1 && again[0].filter === 'temperature_2m > -50' && again[0].fields.length === 1, 'remapping keeps the filter and replaces the fields', again);
  const empty = compilePipeline({ ...m, filter: undefined, key: { from: 'fixed', id: '  ' } }, t);
  ok(runPipeline(empty, { source: 'weather', type: 'current', time: 0, data: {} }, () => undefined).skip === 'no-id', 'an empty fixed id writes nothing');
}

// Step 6: how a type shows in Vision.
{
  const d = fresh();
  d.sources.push({ id: 'pumps', label: 'Pumps', connector: 'modbus', settings: { subject: 'PMP-01' }, streams: [{ id: 'registers', label: 'Registers', fields: [] }], enabled: true });
  const fields = [
    { path: 'level', type: 'number' as const },
    { path: 'running', type: 'boolean' as const },
  ];
  const r = applyMapping(d, { source: 'pumps', stream: 'registers', fields, typeId: NEW_TYPE, newType: 'Sump pump', key: keyDef('__subject', ''), mode: 'upsert', targets: { level: '__new', running: '__new' } });
  const t = d.objectTypes.find((x) => x.id === r.typeId)!;
  ok(objectsOf(d, t.id).join() === 'PMP-01', 'objects of a type: from the device settings');
  const draft = draftFrom(d, t, 'field');
  ok(draft.look === 'marker' && draft.shape === 'pump' && draft.position === 'fixed' && draft.tagProperty === 'level' && draft.layer === t.plural, 'first choices: a pump shape, placed, level on the tag', draft);
  ok(displayProblem(t, draft, ['PMP-01']) === null && displayNote(draft, ['PMP-01'])?.includes('1 of 1 not placed'), 'not placed yet: a note, not a block');
  draft.pins = { 'PMP-01': { x: 812.34, z: 1204.56 } };
  draft.card = ['running', 'level'];
  draft.statusProperty = undefined;
  draft.layer = 'Dewatering';
  ok(displayProblem(t, draft, ['PMP-01']) === null, 'placed: nothing blocks');
  const changes = applyDisplay(d, t.id, draft);
  const t2 = d.objectTypes.find((x) => x.id === r.typeId)!;
  ok(t2.render3d?.kind === 'marker' && t2.render3d.shape === 'pump' && t2.display?.position.from === 'fixed' && t2.display.layer === 'Dewatering', 'type gets its marker, place and layer', t2.display);
  ok(t2.properties.find((p) => p.id === 'running')?.cardOrder === 1 && t2.properties.find((p) => p.id === 'level')?.cardOrder === 2, 'card order follows the list');
  const pin = d.site!.pins!.find((p) => p.objectId === 'PMP-01');
  ok(pin?.x === 812.3 && pin.z === 1204.6 && pin.type === t.id, 'the pin is kept, rounded, with its type', pin);
  ok(changes.some((c) => c.includes('1 object placed')), 'changes are told in words', changes);
  const again = draftFrom(d, t2);
  ok(again.layer === 'Dewatering' && again.pins['PMP-01'] && again.card.join() === 'running,level', 'reading it back gives the same draft');
  const problems = validate(d, { functionIds: [], connectors: catalog, hasSecret: () => true }).filter((x) => x.where.includes('in Vision'));
  ok(!problems.length, 'a placed display passes the checks', problems);
  // Not on the site: no display, card kept.
  applyDisplay(d, t.id, { ...again, look: 'none' });
  ok(d.objectTypes.find((x) => x.id === t.id)!.display === undefined, 'not on the site: the display goes');
}
{
  // GPS: latitude and longitude become a place on the site, computed in the pipeline.
  const d = fresh();
  d.sources.push({ id: 'lora', label: 'LoRa', connector: 'mqtt', settings: {}, streams: [{ id: 'up', label: 'Up', fields: [] }], enabled: true });
  const fields = [
    { path: 'object.lat', type: 'number' as const },
    { path: 'object.lon', type: 'number' as const },
    { path: 'object.temp', type: 'number' as const },
  ];
  const r = applyMapping(d, { source: 'lora', stream: 'up', fields, typeId: NEW_TYPE, newType: 'Soil sensor', key: keyDef('__subject', ''), mode: 'upsert', targets: { 'object.lat': '__new', 'object.lon': '__new', 'object.temp': '__new' } });
  const t = d.objectTypes.find((x) => x.id === r.typeId)!;
  const draft = draftFrom(d, t);
  ok(draft.position === 'gps' && draft.lat === 'lat' && draft.lon === 'lon', 'latitude and longitude are found: GPS first', draft);
  applyDisplay(d, t.id, draft);
  const t2 = d.objectTypes.find((x) => x.id === r.typeId)!;
  const m = d.mappings.find((x) => x.id === r.mappingId)!;
  ok(t2.display?.position.from === 'property' && t2.properties.some((p) => p.id === 'position' && p.type === 'vec3'), 'a position value is added and used');
  ok(m.computed?.[0]?.expr === 'site(object.lat, object.lon)' && m.fields.some((f) => f.property === 'position' && f.path === '_sitePos'), 'the pipeline computes it', m);
  const c = compilePipeline(m, t2);
  const crs = d.site!.crs;
  const res = runPipeline(c, { source: 'lora', type: 'up', subject: 'SS-01', time: 0, data: { object: { lat: -3.6217, lon: 115.6391, temp: 29 } } }, () => undefined, undefined, siteFn(crs));
  const pos = res.props.position as number[];
  ok(Array.isArray(pos) && pos.length === 3 && pos.every((n) => Number.isFinite(n)), 'a record lands with a site position', res.props);
  const problems = validate(d, { functionIds: [], connectors: catalog, hasSecret: () => true }).filter((x) => x.level === 'error' && /Soil sensor|Mapping up/.test(x.where));
  ok(!problems.length, 'and its type and pipeline pass the checks', problems);
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
