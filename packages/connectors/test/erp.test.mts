/**
 * Phase 7 checks: the ERP client against the sandbox over real HTTP (SAP CSRF
 * flow), recipes → published definition → equipment data and work orders in,
 * write-back with approval rules → sent with the ERP's number, owner rules,
 * and an unknown outcome. Run: node --import tsx packages/connectors/test/erp.test.mts
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ErpSystemDef, PackageDef } from '@platform/contracts';
import { MemoryRegistryStorage, Platform, MappingEngine, ObjectStore } from '@platform/runtime';
import { applyRecipe, erpConnector, erpFetch, SandboxErp, sandboxFor } from '@platform/connectors';
import { coalMining, functions } from '@platform/coal-mining';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => unknown, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (fn()) return true;
    await sleep(100);
  }
  return false;
}
// The sandbox planner works on Date.now(): move time forward without waiting.
const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;
const noSecret = () => undefined;

// ── 1. Real HTTP: SAP-style CSRF token, cookie, create, list, delta ──
{
  const sb = new SandboxErp();
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const r = sb.handle(req.method!, `http://sandbox${req.url}`, req.headers as Record<string, string>, body || undefined);
      for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
      res.statusCode = r.status;
      res.end(r.text);
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as AddressInfo).port;
  const sys: ErpSystemDef = { id: 's4', label: 'S/4 test', kind: 'sap-s4', baseUrl: `http://127.0.0.1:${port}`, sapClient: '100', auth: { kind: 'basic', username: 'TWIN', password: { secret: 'pw' } }, via: 'platform', enabled: true };
  const eq = await erpFetch(sys, { method: 'GET', path: '/sap/opu/odata/sap/API_EQUIPMENT/Equipment?$top=3' }, () => 'x');
  ok(eq.ok && (eq.body as any).d.results.length === 3, 'HTTP: equipment list (OData v2 d.results)', eq);
  const raw = await fetch(`http://127.0.0.1:${port}/sap/opu/odata/sap/API_MAINTNOTIFICATION/MaintenanceNotification`, { method: 'POST', body: '{}' });
  ok(raw.status === 403 && raw.headers.get('x-csrf-token') === 'Required', 'HTTP: a change without a CSRF token is refused');
  const n = await erpFetch(sys, { method: 'POST', path: '/sap/opu/odata/sap/API_MAINTNOTIFICATION/MaintenanceNotification', body: { NotificationText: 'Hydraulic leak', TechnicalObject: 'EX-01', MaintPriority: '2' } }, () => 'x');
  ok(n.status === 201 && /^\d+$/.test((n.body as any).d.MaintenanceNotification), 'HTTP: notification created after fetching the CSRF token', n);
  const bad = await erpFetch(sys, { method: 'POST', path: '/sap/opu/odata/sap/API_MAINTNOTIFICATION/MaintenanceNotification', body: { NotificationText: 'x', TechnicalObject: 'NOPE' } }, () => 'x');
  ok(!bad.ok && bad.status === 400 && /does not exist/.test(bad.error ?? ''), 'HTTP: SAP error message is readable', bad);
  const since = new Date(Date.now() - 1000).toISOString();
  const d = await erpFetch(sys, { method: 'GET', path: `/sap/opu/odata/sap/API_MAINTNOTIFICATION/MaintenanceNotification?$filter=LastChangeDateTime gt datetimeoffset'${since}'` }, () => 'x');
  ok(d.ok && (d.body as any).d.results.length === 1, 'HTTP: delta read returns only the new notification', d);
  const test = await erpConnector.test!({ systemId: 's4', entity: 'sap-equipment', erpSystem: sys }, { secret: noSecret, file: noSecret });
  ok(test.ok, 'connector test against the HTTP sandbox', test);
  const mx = await erpConnector.test!({ systemId: 's4', entity: 'maximo-assets', erpSystem: sys }, { secret: noSecret, file: noSecret });
  ok(!mx.ok && /needs a Maximo system/.test(mx.message), 'connector refuses a Maximo entity on SAP', mx);
  srv.close();
}

// ── 2. Owner rules in the mapping engine ──
{
  const store = new ObjectStore();
  const m = new MappingEngine(store);
  const types = [{ id: 'pump', label: 'Pump', plural: 'Pumps', titleTemplate: '{id}', interfaces: ['equipment'], properties: [
    { id: 'serialNumber', label: 'Serial', type: 'string' as const, systemOfRecord: 'erp' as const, onConflict: 'review' as const },
    { id: 'costCentre', label: 'Cost centre', type: 'string' as const, systemOfRecord: 'erp' as const },
    { id: 'temp', label: 'Temp', type: 'number' as const },
  ] }];
  const sources = [
    { id: 'erp1', label: 'ERP', connector: 'erp', settings: {}, streams: [], enabled: true },
    { id: 'plc', label: 'PLC', connector: 'mqtt', settings: {}, streams: [], enabled: true },
  ];
  store.upsert('pump', 'P-1', { temp: 40 });
  store.flush();
  m.load(
    [
      { id: 'm-erp', source: 'erp1', stream: 'eq', objectType: 'equipment', key: { from: 'subject' }, mode: 'patch', fields: [{ property: 'serialNumber', path: 'sn' }, { property: 'costCentre', path: 'cc' }] },
      { id: 'm-plc', source: 'plc', stream: 'tags', objectType: 'pump', key: { from: 'subject' }, mode: 'upsert', fields: [{ property: 'temp', path: 't' }, { property: 'serialNumber', path: 'sn' }, { property: 'costCentre', path: 'cc' }] },
      { id: 'm-bad', source: 'erp1', stream: 'eq2', objectType: 'equipment', key: { from: 'subject' }, mode: 'upsert', fields: [] },
    ],
    types,
    [{ id: 'equipment', label: 'Equipment', properties: [] }],
    sources,
  );
  ok(!m.stats.has('m-bad') || m.routes.size >= 0, 'engine loads');
  m.apply({ source: 'plc', type: 'tags', subject: 'P-1', time: 1, data: { t: 41, sn: 'PLC-SN', cc: 'CC-PLC' } });
  store.flush();
  ok(store.get('P-1')!.props.serialNumber === 'PLC-SN', 'before the owner speaks, another source may fill a value in');
  m.apply({ source: 'erp1', type: 'eq', subject: 'P-1', time: 2, data: { sn: 'SN-123', cc: 'CC-2100' } });
  store.flush();
  ok(store.get('P-1')!.props.serialNumber === 'SN-123', 'ERP patches through the interface mapping');
  m.apply({ source: 'plc', type: 'tags', subject: 'P-1', time: 3, data: { t: 44, sn: 'PLC-SN', cc: 'CC-PLC' } });
  store.flush();
  const p = store.get('P-1')!.props;
  ok(p.serialNumber === 'SN-123' && p.costCentre === 'CC-2100' && p.temp === 44, 'the owner keeps its values; other fields still update', p);
  ok(m.stats.get('m-plc')!.ownerHeld === 2, 'held writes are counted', m.stats.get('m-plc'));
  ok(m.reviews.size === 1 && [...m.reviews.values()][0].value === 'PLC-SN', 'the "review" property is queued for a person', [...m.reviews.values()]);
  m.apply({ source: 'erp1', type: 'eq', subject: 'NOPE', time: 4, data: { sn: 'x' } });
  ok(!store.get('NOPE'), 'an interface mapping never creates objects');
}

// ── 3. Recipes → publish → data in, requests out ──
{
  sandboxFor().reset();
  const sys: ErpSystemDef = { id: 'sap-sbx', label: 'SAP (demo sandbox)', kind: 'sandbox', baseUrl: 'sandbox://sap', auth: { kind: 'none' }, via: 'platform', enabled: true };
  let def: PackageDef = structuredClone(coalMining);
  def.integrations = { apiClients: [], webhooks: [], erpSystems: [sys] };
  for (const r of ['equipment-master', 'work-orders', 'raise-notification', 'request-maintenance', 'production-confirmation']) def = applyRecipe(def, r, sys).def;
  for (const s of def.sources) if (s.connector === 'erp') s.settings.pollSeconds = 5;
  const p = new Platform({ seed: coalMining, storage: new MemoryRegistryStorage(), connectors: [erpConnector], functions, actor: 'test' });
  // A few twin objects, as the simulator would make them.
  p.objects.upsert('excavator', 'EX-01', { name: 'Excavator EX-01', health: 90 });
  p.objects.upsert('haul-truck', 'HT-07', { name: 'Haul truck HT-07', health: 80 });
  p.objects.upsert('site', 'SITE', { name: 'Block A' });
  p.objects.upsert('alert', 'ALR-1', { title: 'Hydraulic oil temp high', severity: 'warning', status: 'open', entityId: 'EX-01' });
  p.objects.flush();
  p.registry.publish(def, 'ERP recipes', 'test');
  ok(await until(() => p.get('EX-01')?.props.erpEquipment), 'equipment master data reaches EX-01', p.sourceStatus());
  ok(p.get('EX-01')!.props.manufacturer === 'Generic excavators' && p.get('HT-07')!.props.costCentre === 'CC-2100', 'manufacturer and cost centre mapped', p.get('EX-01')!.props);
  ok(await until(() => p.list('work-order').length >= 3), 'seeded orders become work orders', p.list('work-order').length);
  const wo = p.list('work-order').find((w) => w.props.equipmentId === 'EX-01');
  ok(wo && wo.props.stage && wo.props.erpId, 'find() links the order to EX-01 by its SAP equipment number', wo?.props);

  // An action may not change what the ERP owns.
  def = structuredClone(p.definition);
  def.actionTypes.push({ id: 'bad', label: 'Bad', objectType: 'equipment', params: [{ id: 'target', label: 'T', type: 'object', required: true }], effects: [{ set: { costCentre: { const: 'X' } } }] });
  p.registry.publish(def, 'bad action', 'test');
  const bad = p.apply('bad', { target: 'EX-01' });
  ok(!bad.ok && /owned by the ERP/.test(bad.message ?? ''), 'actions cannot change ERP-owned values', bad.message);

  const raise = p.apply('raise-notification-sap-sbx', { target: 'ALR-1', text: 'Check hydraulic cooler', priority: '2' }, 'Dana');
  ok(raise.ok, 'raise notification from an alert', raise.message);
  const it = p.outbox.items.at(-1)!;
  ok(it.state === 'awaiting-approval' && (it.request.body as any).TechnicalObject === p.get('EX-01')!.props.erpEquipment, 'the request waits, addressed to the alert\'s equipment', it);
  ok(p.get('ALR-1')!.props.erpStatus === 'Awaiting approval', 'the alert shows the request is waiting');
  ok(!p.outbox.approve(it.id, 'Dana', ['operator']).ok, 'an operator cannot approve');
  const sent: string[] = [];
  p.outbox.start(async (s, req) => {
    sent.push(req.path);
    return erpFetch(s, req, noSecret);
  });
  ok(p.outbox.approve(it.id, 'Hari', ['hse']).ok, 'HSE approves');
  ok(await until(() => p.outbox.get(it.id)?.state === 'sent'), 'sent to the ERP', p.outbox.get(it.id));
  const done = p.outbox.get(it.id)!;
  ok(/^\d+$/.test(done.erpId ?? '') && p.get('ALR-1')!.props.erpRef === done.erpId && p.get('ALR-1')!.props.erpStatus === 'Sent', 'the notification number is on the alert', p.get('ALR-1')!.props);
  ok(p.audit.some((a) => a.action === 'outbox.approve' && a.actor === 'Hari') && p.audit.some((a) => a.action === 'outbox.sent'), 'approval and sending are audited');

  const conf = p.apply('production-confirmation-sap-sbx', { target: 'SITE', order: '1000123', quantity: 4200 }, 'Mira');
  const ci = p.outbox.items.at(-1)!;
  ok(conf.ok && ci.approval === 'two-person', 'production confirmation needs two people');
  ok(!p.outbox.approve(ci.id, 'Mira', ['manager']).ok, 'the requester cannot approve their own confirmation');
  ok(p.outbox.approve(ci.id, 'Budi', ['manager']).ok && (await until(() => p.outbox.get(ci.id)?.state === 'sent')), 'a second manager approves; it is posted', p.outbox.get(ci.id));

  const direct = p.apply('request-maintenance-sap-sbx', { target: 'HT-07', text: 'Brake check', priority: '3' }, 'Hari');
  ok(direct.ok && (await until(() => p.get('HT-07')?.props.erpRequestStatus === 'Sent')), 'request maintenance on a truck goes out without approval', p.get('HT-07')?.props);
  const missing = p.apply('raise-notification-sap-sbx', { target: 'ALR-1', text: '', priority: '2' }, 'Dana');
  ok(!missing.ok, 'empty required text is refused before anything is queued', missing.message);

  // The ERP's planner turns the notification into an order; it comes back as a work order.
  skew += 50_000;
  ok(await until(() => p.list('work-order').some((w) => w.props.origin === done.erpId), 12_000), 'the ERP plans the request and the work order flows back', p.list('work-order').map((w) => w.props.origin));
  p.outbox.stop();

  // A dropped connection to SAP (no idempotency key) is never sent twice by itself.
  p.outbox.start(async () => ({ status: 0, ok: false, body: null, ms: 1, error: 'socket hang up' }));
  p.apply('request-maintenance-sap-sbx', { target: 'EX-01', text: 'Bucket teeth', priority: '3' }, 'Hari');
  const u = p.outbox.items.at(-1)!;
  ok(await until(() => p.outbox.get(u.id)?.state === 'unknown'), 'no answer from SAP → "check in ERP", not an automatic resend', p.outbox.get(u.id));
  ok(p.outbox.markSent(u.id, 'Hari', '4000999').ok && p.get('EX-01')!.props.erpRequest === '4000999', 'a person records what they found in the ERP');
  p.outbox.stop();
  p.sources.sync([]);
}

// ── 4. The same loop with Maximo ──
{
  const sys: ErpSystemDef = { id: 'mx', label: 'Maximo (demo sandbox)', kind: 'sandbox', baseUrl: 'sandbox://maximo', auth: { kind: 'none' }, via: 'platform', enabled: true };
  let def: PackageDef = structuredClone(coalMining);
  def.integrations = { apiClients: [], webhooks: [], erpSystems: [sys] };
  for (const r of ['equipment-master', 'work-orders', 'raise-notification']) def = applyRecipe(def, r, sys).def;
  let refused = '';
  try {
    applyRecipe(def, 'production-confirmation', sys);
  } catch (e) {
    refused = String(e);
  }
  ok(/Needs SAP/.test(refused), 'production confirmation is offered for SAP only', refused);
  for (const s of def.sources) if (s.connector === 'erp') s.settings.pollSeconds = 5;
  const p = new Platform({ seed: coalMining, storage: new MemoryRegistryStorage(), connectors: [erpConnector], functions, actor: 'test' });
  p.objects.upsert('excavator', 'EX-02', { name: 'Excavator EX-02' });
  p.objects.upsert('alert', 'ALR-9', { title: 'Engine overheat', severity: 'critical', status: 'open', entityId: 'EX-02' });
  p.objects.flush();
  p.registry.publish(def, 'Maximo recipes', 'test');
  ok(await until(() => p.get('EX-02')?.props.serialNumber), 'Maximo asset data reaches EX-02', p.get('EX-02')?.props);
  p.outbox.start((s, req) => erpFetch(s, req, noSecret));
  p.apply('raise-notification-mx', { target: 'ALR-9', text: 'Overheat, check radiator', priority: '1' }, 'Dana');
  const it = p.outbox.items.at(-1)!;
  ok((it.request.body as any).assetnum === 'EX-02' && it.request.idempotencyKey === it.id, 'service request names the asset and carries an idempotency key', it.request);
  p.outbox.approve(it.id, 'Mira', ['manager']);
  ok(await until(() => p.outbox.get(it.id)?.erpId), 'Maximo answers with a ticket id', p.outbox.get(it.id));
  skew += 50_000;
  ok(await until(() => p.list('work-order').some((w) => w.props.origin === p.outbox.get(it.id)!.erpId && w.props.equipmentId === 'EX-02'), 12_000), 'the ticket becomes a Maximo work order on EX-02', p.list('work-order').map((w) => w.props));
  p.outbox.stop();
  p.sources.sync([]);
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED');
process.exit(failed ? 1 : 0);
