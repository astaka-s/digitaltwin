import type { ErpSystemDef } from '@platform/contracts';
import type { Connector, ConnectorEnv } from '@platform/runtime';
import { inferFields } from '@platform/runtime';
import { envelope, errMsg, num, str } from '../common';
import { cleanRecord, erpFetch, listOf, nextOf } from './client';
import { flavourOf, type ErpFlavour } from './operations';

/**
 * Reads master data and work from an ERP or maintenance system: SAP S/4HANA
 * (OData v2), IBM Maximo (OSLC), or any JSON API. After the first full read it
 * asks only for records changed since the newest change it has seen, and it
 * follows the system's paging.
 *
 * The system itself (address, sign-in) is defined once under Integrations and
 * referenced here by id; the runtime puts it into `settings.erpSystem`.
 */

export interface ErpEntity {
  id: string;
  label: string;
  flavour: ErpFlavour;
  path: string;
  deltaField: string;
  subjectField: string;
  stream: string;
}

export const ERP_ENTITIES: ErpEntity[] = [
  { id: 'sap-equipment', label: 'SAP equipment (API_EQUIPMENT)', flavour: 'sap', path: '/sap/opu/odata/sap/API_EQUIPMENT/Equipment', deltaField: 'LastChangeDateTime', subjectField: 'TechIdentificationNumber', stream: 'equipment' },
  { id: 'sap-notifications', label: 'SAP maintenance notifications', flavour: 'sap', path: '/sap/opu/odata/sap/API_MAINTNOTIFICATION/MaintenanceNotification', deltaField: 'LastChangeDateTime', subjectField: 'MaintenanceNotification', stream: 'notifications' },
  { id: 'sap-orders', label: 'SAP maintenance orders', flavour: 'sap', path: '/sap/opu/odata/sap/API_MAINTENANCEORDER/MaintenanceOrder', deltaField: 'LastChangeDateTime', subjectField: 'MaintenanceOrder', stream: 'work-orders' },
  { id: 'maximo-assets', label: 'Maximo assets (mxapiasset)', flavour: 'maximo', path: '/oslc/os/mxapiasset?lean=1&oslc.select=*', deltaField: 'changedate', subjectField: 'assetnum', stream: 'equipment' },
  { id: 'maximo-workorders', label: 'Maximo work orders (mxapiwodetail)', flavour: 'maximo', path: '/oslc/os/mxapiwodetail?lean=1&oslc.select=*', deltaField: 'changedate', subjectField: 'wonum', stream: 'work-orders' },
  { id: 'maximo-srs', label: 'Maximo service requests (mxapisr)', flavour: 'maximo', path: '/oslc/os/mxapisr?lean=1&oslc.select=*', deltaField: 'changedate', subjectField: 'ticketid', stream: 'service-requests' },
];

const MAX_PAGES = 40;

function plan(s: Record<string, unknown>) {
  const sys = s.erpSystem as ErpSystemDef | undefined;
  if (!sys) throw new Error(s.systemId ? `ERP system "${str(s.systemId)}" is not defined (Integrations › ERP & maintenance).` : 'Choose the ERP system.');
  if (!sys.baseUrl) throw new Error(`ERP system "${sys.label}" has no address.`);
  const e = ERP_ENTITIES.find((x) => x.id === str(s.entity));
  const flavour = e?.flavour ?? (str(s.deltaStyle) === 'maximo' ? 'maximo' : str(s.deltaStyle) === 'odata' ? 'sap' : 'rest');
  if (e && flavourOf(sys) !== e.flavour) throw new Error(`${e.label} needs a ${e.flavour === 'sap' ? 'SAP' : 'Maximo'} system; "${sys.label}" is ${flavourOf(sys) === 'rest' ? 'a REST API' : flavourOf(sys) === 'sap' ? 'SAP' : 'Maximo'}.`);
  const path = e?.path ?? str(s.path).trim();
  if (!path) throw new Error('Enter the path to read, e.g. /api/work-orders');
  return {
    sys,
    flavour,
    path,
    deltaField: str(s.deltaField) || e?.deltaField || '',
    subjectField: str(s.subjectField) || e?.subjectField || '',
    stream: str(s.stream) || e?.stream || 'records',
  };
}

type Plan = ReturnType<typeof plan>;

/** The path with "changed since" added in the system's own syntax. */
function withSince(p: Plan, since: string | null, top?: number) {
  const [base, q = ''] = p.path.split('?');
  const qs = new URLSearchParams(q);
  if (since && p.deltaField) {
    if (p.flavour === 'sap') qs.set('$filter', `${p.deltaField} gt datetimeoffset'${since}'`);
    else if (p.flavour === 'maximo') qs.set('oslc.where', `${p.deltaField}>"${since}"`);
    else qs.set('since', since);
  }
  if (top) {
    if (p.flavour === 'sap') qs.set('$top', String(top));
    else if (p.flavour === 'maximo') qs.set('pageSize', String(top));
  }
  const s = qs.toString().replace(/%24/g, '$').replace(/%2C/g, ',').replace(/%2A/g, '*');
  return s ? `${base}?${s}` : base;
}

async function readAll(p: Plan, secret: ConnectorEnv['secret'], since: string | null, top?: number) {
  const out: Record<string, unknown>[] = [];
  let path: string | null = withSince(p, since, top);
  let pages = 0;
  let ms = 0;
  while (path && pages < MAX_PAGES) {
    const r = await erpFetch(p.sys, { method: 'GET', path }, secret);
    ms += r.ms;
    if (!r.ok) throw new Error(r.error ?? `The system answered ${r.status}`);
    out.push(...listOf(r.body).map(cleanRecord));
    pages++;
    if (top) break;
    path = nextOf(r.body);
  }
  return { records: out, ms };
}

const isoOf = (v: unknown) => {
  const ms = typeof v === 'number' ? v : Date.parse(String(v));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

export const erpConnector: Connector = {
  manifest: {
    id: 'erp',
    label: 'ERP / maintenance system',
    version: '1.0.0',
    icon: 'briefcase',
    protocol: 'SAP OData · Maximo OSLC · REST',
    category: 'erp',
    description: 'Equipment master data, notifications and work orders from SAP S/4HANA PM, IBM Maximo or the site\'s middleware. Reads only what changed.',
    settingsSchema: {
      type: 'object',
      required: ['systemId', 'entity'],
      properties: {
        systemId: { type: 'string', title: 'System', format: 'erp-system', description: 'Defined once under Integrations › ERP & maintenance (address and sign-in).' },
        entity: {
          type: 'string',
          title: 'Read',
          enum: [...ERP_ENTITIES.map((e) => e.id), 'custom'],
          'x-labels': [...ERP_ENTITIES.map((e) => e.label), 'Other (enter the path)'],
          default: 'sap-equipment',
        },
        path: { type: 'string', title: 'Path', description: 'Below the system\'s address, with any query, e.g. /api/v1/workorders?site=MINE1', 'x-when': { entity: 'custom' } },
        deltaStyle: { type: 'string', title: 'Changed-since filter', enum: ['odata', 'maximo', 'query', 'none'], 'x-labels': ["OData $filter … gt datetimeoffset'…'", 'Maximo oslc.where … > "…"', '?since=… query parameter', 'None: read everything each time'], default: 'none', 'x-when': { entity: 'custom' } },
        deltaField: { type: 'string', title: 'Changed-at field', description: 'Field holding when the record last changed. Leave empty for the usual one.', 'x-advanced': true },
        subjectField: { type: 'string', title: 'Object id field', description: 'Leave empty for the usual one (e.g. TechIdentificationNumber for SAP equipment).', 'x-advanced': true },
        pollSeconds: { type: 'number', title: 'Check every (seconds)', default: 60, minimum: 5 },
        stream: { type: 'string', title: 'Stream name', description: 'Leave empty for the usual one (equipment, work-orders…).', 'x-advanced': true },
      },
    },
    capabilities: ['test', 'discover', 'preview', 'read'],
    runsOn: ['browser', 'cloud', 'agent'],
  },
  start(ctx) {
    const s = ctx.settings;
    let p: Plan;
    try {
      p = plan(s);
    } catch (e) {
      ctx.error(errMsg(e));
      return { stop() {} };
    }
    const settings = { ...s, subjectField: p.subjectField, timeField: str(s.timeField) || p.deltaField };
    const delta = p.deltaField && !(str(s.entity) === 'custom' && str(s.deltaStyle, 'none') === 'none');
    let since: string | null = null;
    let polls = 0;
    let busy = false;
    let stopped = false;
    const poll = async () => {
      if (busy || stopped) return;
      busy = true;
      try {
        // Every 30th check reads everything again, so a record missed earlier (or whose lookup failed) is caught up.
        const full = polls++ % 30 === 0;
        const { records } = await readAll(p, ctx.env.secret, delta && !full ? since : null);
        if (stopped) return;
        for (const r of records) {
          ctx.emit(envelope(ctx.source.id, p.stream, r, settings));
          const t = delta ? isoOf(r[p.deltaField]) : null;
          if (t && (!since || t > since)) since = t;
        }
        ctx.recovered();
      } catch (e) {
        if (!stopped) ctx.error(errMsg(e));
      } finally {
        busy = false;
      }
    };
    void poll();
    const id = setInterval(poll, Math.max(5, num(s.pollSeconds, 60)) * 1000);
    return {
      stop() {
        stopped = true;
        clearInterval(id);
      },
    };
  },
  async test(s, env) {
    try {
      const p = plan(s);
      const { records, ms } = await readAll(p, env.secret, null, 5);
      return { ok: true, latencyMs: ms, message: `Connected to ${p.sys.label} in ${ms} ms · read ${records.length} sample record${records.length === 1 ? '' : 's'}` };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    }
  },
  async discover(s, env) {
    const p = plan(s);
    const { records } = await readAll(p, env.secret, null, 20);
    const settings = { ...s, subjectField: p.subjectField, timeField: str(s.timeField) || p.deltaField };
    return {
      streams: [{ id: p.stream, label: p.stream, rateHz: 1 / Math.max(5, num(s.pollSeconds, 60)), fields: inferFields(records) }],
      samples: records.map((r) => envelope('preview', p.stream, r, settings)),
    };
  },
};
