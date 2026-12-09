/**
 * The demo ERP sandbox: a small stand-in for SAP S/4HANA plant maintenance
 * (OData v2: API_EQUIPMENT, API_MAINTNOTIFICATION, API_MAINTENANCEORDER,
 * production confirmations) and IBM Maximo (OSLC: mxapiasset, mxapiwodetail,
 * mxapisr), at sandbox://sap and sandbox://maximo. It exists so the demo can
 * show the whole loop without a real ERP; it is labelled as a sandbox
 * everywhere it appears. Its planner turns new notifications and service
 * requests into work orders after a short while and moves them through their
 * statuses, so changes flow back into the twin.
 *
 * The field names follow the public SAP and Maximo APIs as far as this needs;
 * a real system has more fields and often custom ones.
 */

interface Equipment {
  Equipment: string;
  EquipmentName: string;
  TechIdentificationNumber: string;
  ManufacturerName: string;
  ManufacturerPartTypeName: string;
  SerialNumber: string;
  CostCenter: string;
  MaintenancePlant: string;
  ConstructionYear: string;
  changed: number;
}
interface Notification {
  MaintenanceNotification: string;
  NotificationText: string;
  NotificationType: string;
  TechnicalObject: string;
  MaintPriority: string;
  ReportedByUser: string;
  NotificationLongText: string;
  created: number;
  order?: string;
}
interface Order {
  MaintenanceOrder: string;
  MaintenanceOrderDesc: string;
  MaintenanceOrderType: string;
  Equipment: string;
  MaintPriority: string;
  MaintenanceNotification: string;
  created: number;
  /** Planned orders seeded at the start move on their own schedule. */
  plan?: number[];
}
interface Ticket {
  ticketid: string;
  description: string;
  assetnum: string;
  reportedpriority: number;
  reportedby: string;
  created: number;
  wonum?: string;
}
interface WorkOrder {
  wonum: string;
  description: string;
  assetnum: string;
  wopriority: number;
  worktype: string;
  origrecordid?: string;
  created: number;
  plan?: number[];
}
interface Confirmation {
  id: string;
  body: unknown;
  created: number;
}
interface State {
  seq: number;
  equipment: Equipment[];
  notifications: Notification[];
  orders: Order[];
  tickets: Ticket[];
  workorders: WorkOrder[];
  confirmations: Confirmation[];
}

export interface SandboxSeed {
  id: string;
  name?: string;
  model?: string;
  type?: string;
}

/** Equipment of the Coal Mining demo, used when nothing else seeded the sandbox. */
const DEFAULT_SEED: SandboxSeed[] = [
  ...Array.from({ length: 14 }, (_, i) => ({ id: `HT-${String(i + 1).padStart(2, '0')}`, type: 'haul-truck' })),
  ...Array.from({ length: 10 }, (_, i) => ({ id: `DT-${String(i + 1).padStart(2, '0')}`, type: 'coal-tipper' })),
  { id: 'EX-01', type: 'excavator' },
  { id: 'EX-02', type: 'excavator' },
  { id: 'WL-01', type: 'wheel-loader' },
  { id: 'CR-01', type: 'crusher' },
];

const MAKES: Record<string, [string, string, string]> = {
  'haul-truck': ['Haul truck', 'Generic mining trucks', 'RT-100'],
  'coal-tipper': ['Coal tipper 30 t', 'Generic trucks', '6x4 tipper'],
  excavator: ['Hydraulic excavator', 'Generic excavators', 'HX-250'],
  'wheel-loader': ['Wheel loader', 'Generic loaders', 'WL-90'],
  crusher: ['Primary crusher', 'Generic process plant', 'Sizer 1200'],
};

const MIN = 60_000;
/** Status changes after creation, in ms: [released, in progress / approved, completed]. */
const FLOW = [1 * MIN, 3 * MIN, 6 * MIN];
const PLANNER_DELAY = 45_000;

const json = (status: number, body: unknown, headers: Record<string, string> = {}): { status: number; headers: Record<string, string>; text: string } => ({ status, headers: { 'content-type': 'application/json', ...headers }, text: JSON.stringify(body) });
const odataDate = (ms: number) => `/Date(${ms})/`;
const iso = (ms: number) => new Date(ms).toISOString();

export class SandboxErp {
  private mem: string | null = null;
  private token = Math.random().toString(36).slice(2);

  constructor(
    private storage?: { get(): string | null; set(v: string): void },
    private seed: SandboxSeed[] = DEFAULT_SEED,
  ) {}

  private load(): State {
    const raw = this.storage ? this.storage.get() : this.mem;
    if (raw) {
      try {
        return JSON.parse(raw) as State;
      } catch {
        // start again
      }
    }
    return this.fresh();
  }
  private save(s: State) {
    const raw = JSON.stringify(s);
    if (this.storage) this.storage.set(raw);
    else this.mem = raw;
  }

  /** Start again with this equipment list (the demo seeds it from the twin's objects). */
  reset(seed?: SandboxSeed[]) {
    if (seed?.length) this.seed = seed;
    this.save(this.fresh());
  }

  private fresh(): State {
    const now = Date.now();
    const equipment = this.seed.map((e, i) => {
      const [name, maker, model] = MAKES[e.type ?? ''] ?? ['Equipment', 'Generic', 'Model A'];
      return {
        Equipment: String(10_000_001 + i),
        EquipmentName: e.name ?? `${name} ${e.id}`,
        TechIdentificationNumber: e.id,
        ManufacturerName: maker,
        ManufacturerPartTypeName: e.model ?? model,
        SerialNumber: `SN${(73_400 + i * 37).toString()}`,
        CostCenter: e.type === 'crusher' ? 'CC-4100' : e.type === 'coal-tipper' ? 'CC-3200' : 'CC-2100',
        MaintenancePlant: '1000',
        ConstructionYear: String(2016 + (i % 8)),
        changed: now - 86_400_000,
      };
    });
    const eq = (id: string) => equipment.find((x) => x.TechIdentificationNumber === id);
    const s: State = { seq: 4_000_000, equipment, notifications: [], orders: [], tickets: [], workorders: [], confirmations: [] };
    // A few planned jobs, so work orders show from the start.
    const planned: [string, string, string, number[]][] = [
      ['EX-01', 'PM 500 h service: hydraulic filters and oil', 'PM02', [-1, -1, 4 * 3600_000]],
      ['HT-07', 'Replace front left tyre (tread at limit)', 'PM01', [-1, 20 * MIN, 90 * MIN]],
      ['CR-01', 'Inspect sizer teeth, rotate segment 3', 'PM02', [-1, 2 * 3600_000, 6 * 3600_000]],
    ];
    for (const [id, text, type, plan] of planned) {
      const e = eq(id);
      if (!e) continue;
      s.orders.push({ MaintenanceOrder: String(++s.seq), MaintenanceOrderDesc: text, MaintenanceOrderType: type, Equipment: e.Equipment, MaintPriority: type === 'PM01' ? '2' : '3', MaintenanceNotification: '', created: now - 2 * 3600_000, plan: plan.map((x) => (x < 0 ? -1 : now + x)) });
      s.workorders.push({ wonum: String(++s.seq), description: text, assetnum: id, wopriority: type === 'PM01' ? 2 : 3, worktype: type === 'PM01' ? 'CM' : 'PM', created: now - 2 * 3600_000, plan: plan.map((x) => (x < 0 ? -1 : now + x)) });
    }
    return s;
  }

  /** The planner: new requests become orders after a while. Returns whether anything changed. */
  private plan(s: State, now: number) {
    let changed = false;
    for (const n of s.notifications) {
      if (n.order || now - n.created < PLANNER_DELAY) continue;
      const o: Order = { MaintenanceOrder: String(++s.seq), MaintenanceOrderDesc: n.NotificationText, MaintenanceOrderType: 'PM01', Equipment: n.TechnicalObject, MaintPriority: n.MaintPriority, MaintenanceNotification: n.MaintenanceNotification, created: n.created + PLANNER_DELAY };
      s.orders.push(o);
      n.order = o.MaintenanceOrder;
      changed = true;
    }
    for (const t of s.tickets) {
      if (t.wonum || now - t.created < PLANNER_DELAY) continue;
      const w: WorkOrder = { wonum: String(++s.seq), description: t.description, assetnum: t.assetnum, wopriority: t.reportedpriority, worktype: 'CM', origrecordid: t.ticketid, created: t.created + PLANNER_DELAY };
      s.workorders.push(w);
      t.wonum = w.wonum;
      changed = true;
    }
    return changed;
  }

  /** Status and the time it last changed, from the order's age (or its plan). */
  private stage(created: number, plan: number[] | undefined, now: number): { step: number; at: number } {
    const at = plan ? plan.map((x) => (x < 0 ? created : x)) : FLOW.map((d) => created + d);
    let step = 0;
    let when = created;
    at.forEach((t, i) => {
      if (now >= t) {
        step = i + 1;
        when = t;
      }
    });
    return { step, at: when };
  }

  private sapOrder(o: Order, now: number) {
    const st = this.stage(o.created, o.plan, now);
    const status = ['CRTD', 'REL', 'REL PCNF', 'TECO'][st.step];
    return {
      MaintenanceOrder: o.MaintenanceOrder,
      MaintenanceOrderDesc: o.MaintenanceOrderDesc,
      MaintenanceOrderType: o.MaintenanceOrderType,
      Equipment: o.Equipment,
      MaintPriority: o.MaintPriority,
      MaintenanceNotification: o.MaintenanceNotification,
      OrderSystemStatus: status,
      OrderIsTechnicallyCompleted: st.step >= 3,
      MaintOrdBasicStartDateTime: odataDate(o.created),
      LastChangeDateTime: odataDate(st.at),
    };
  }

  private mxWo(w: WorkOrder, now: number) {
    const st = this.stage(w.created, w.plan, now);
    return {
      wonum: w.wonum,
      description: w.description,
      assetnum: w.assetnum,
      siteid: 'MINE1',
      status: ['WAPPR', 'APPR', 'INPRG', 'COMP'][st.step],
      wopriority: w.wopriority,
      worktype: w.worktype,
      origrecordid: w.origrecordid ?? null,
      reportdate: iso(w.created),
      changedate: iso(st.at),
    };
  }

  private eqByAny(s: State, v: string) {
    return s.equipment.find((e) => e.Equipment === v || e.TechIdentificationNumber === v);
  }

  /** Answer one HTTP request. */
  handle(method: string, rawUrl: string, headers: Record<string, string>, body?: string) {
    const url = new URL(rawUrl.replace(/^sandbox:\/\//, 'http://sandbox/'));
    const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    const s = this.load();
    const now = Date.now();
    const planned = this.plan(s, now);
    const done = <T,>(r: T) => {
      if (planned) this.save(s);
      return r;
    };
    const path = url.pathname.replace(/^\/(sap|maximo)(?=\/(sap|oslc)\/)/, '');
    const sap = path.match(/^\/sap\/opu\/odata\/sap\/([A-Z0-9_]+)\/?([A-Za-z0-9_]*)(?:\('([^']*)'\))?$/);
    if (sap) {
      const [, service, set] = sap;
      if (method === 'GET' && h['x-csrf-token']?.toLowerCase() === 'fetch') return done(json(200, { d: { EntitySets: [] } }, { 'x-csrf-token': this.token, 'set-cookie': 'SAP_SESSIONID_SBX=1' }));
      if (method !== 'GET' && h['x-csrf-token'] !== this.token) return done(json(403, { error: { code: 'CSRF', message: { lang: 'en', value: 'CSRF token validation failed' } } }, { 'x-csrf-token': 'Required' }));
      return done(this.sap(s, service, set, method, url, body, now));
    }
    const mx = path.match(/^\/oslc\/os\/(mxapiasset|mxapiwodetail|mxapisr)\/?$/);
    if (mx) return done(this.maximo(s, mx[1], method, url, body, now));
    return done(json(404, { error: { message: { value: `The sandbox has no ${url.pathname}. It offers SAP API_EQUIPMENT, API_MAINTNOTIFICATION, API_MAINTENANCEORDER, API_PROD_ORDER_CONFIRMATION_2_SRV and Maximo mxapiasset, mxapiwodetail, mxapisr.` } } }));
  }

  /** OData $filter=Field gt datetimeoffset'…' (or gt <date>), $top, $skip. */
  private page<T extends Record<string, unknown>>(rows: T[], url: URL, field: string) {
    const f = url.searchParams.get('$filter') ?? '';
    const m = f.match(new RegExp(`${field}\\s+(gt|ge)\\s+(?:datetimeoffset|datetime)?'?([^'\\s)]+)'?`));
    let list = rows;
    if (m) {
      const since = Date.parse(m[2]);
      list = rows.filter((r) => {
        const v = String(r[field]);
        const ms = Number(v.match(/\d+/)?.[0]);
        return m[1] === 'gt' ? ms > since : ms >= since;
      });
    }
    const skip = Number(url.searchParams.get('$skip') ?? 0);
    const top = Math.min(Number(url.searchParams.get('$top') ?? 50), 50);
    const out = list.slice(skip, skip + top);
    const next = skip + top < list.length ? (() => {
      const u = new URL(url);
      u.searchParams.set('$skip', String(skip + top));
      return u.toString().replace('http://sandbox/', 'sandbox://');
    })() : undefined;
    return { d: { results: out, ...(next ? { __next: next } : {}) } };
  }

  private sap(s: State, service: string, set: string, method: string, url: URL, body: string | undefined, now: number) {
    const parsed = (): Record<string, any> => {
      try {
        return JSON.parse(body ?? '{}');
      } catch {
        return {};
      }
    };
    const bad = (m: string) => json(400, { error: { code: 'SY/530', message: { lang: 'en', value: m } } });
    if (service === 'API_EQUIPMENT' && set === 'Equipment' && method === 'GET') {
      return json(200, this.page(s.equipment.map(({ changed, ...e }) => ({ ...e, LastChangeDateTime: odataDate(changed) })), url, 'LastChangeDateTime'));
    }
    if (service === 'API_MAINTNOTIFICATION' && set === 'MaintenanceNotification') {
      if (method === 'GET')
        return json(
          200,
          this.page(
            s.notifications.map(({ created, order, ...n }) => ({ ...n, MaintenanceOrder: order ?? '', NotificationCreationDate: odataDate(created), LastChangeDateTime: odataDate(order ? created + PLANNER_DELAY : created) })),
            url,
            'LastChangeDateTime',
          ),
        );
      if (method === 'POST') {
        const b = parsed();
        if (!b.NotificationText) return bad('Enter a short text (NotificationText).');
        const e = this.eqByAny(s, String(b.TechnicalObject ?? ''));
        if (!e) return bad(`Technical object ${b.TechnicalObject ?? '(empty)'} does not exist.`);
        const n: Notification = {
          MaintenanceNotification: String(++s.seq),
          NotificationText: String(b.NotificationText).slice(0, 40),
          NotificationType: String(b.NotificationType ?? 'M2'),
          TechnicalObject: e.Equipment,
          MaintPriority: String(b.MaintPriority ?? '3'),
          ReportedByUser: String(b.ReportedByUser ?? 'TWIN'),
          NotificationLongText: String(b.NotificationLongText ?? ''),
          created: now,
        };
        s.notifications.push(n);
        this.save(s);
        const { created, order, ...out } = n;
        return json(201, { d: { ...out, NotificationCreationDate: odataDate(created) } });
      }
    }
    if (service === 'API_MAINTENANCEORDER' && set === 'MaintenanceOrder') {
      if (method === 'GET') return json(200, this.page(s.orders.map((o) => this.sapOrder(o, now)), url, 'LastChangeDateTime'));
      if (method === 'POST') {
        const b = parsed();
        const e = this.eqByAny(s, String(b.Equipment ?? ''));
        if (!e) return bad(`Equipment ${b.Equipment ?? '(empty)'} does not exist.`);
        const o: Order = { MaintenanceOrder: String(++s.seq), MaintenanceOrderDesc: String(b.MaintenanceOrderDesc ?? 'Order from the twin').slice(0, 40), MaintenanceOrderType: String(b.MaintenanceOrderType ?? 'PM01'), Equipment: e.Equipment, MaintPriority: String(b.MaintPriority ?? '3'), MaintenanceNotification: '', created: now };
        s.orders.push(o);
        this.save(s);
        return json(201, { d: this.sapOrder(o, now) });
      }
    }
    if (service === 'API_PROD_ORDER_CONFIRMATION_2_SRV' && set === 'ProdnOrdConf2' && method === 'POST') {
      const b = parsed();
      if (!(Number(b.ConfirmationYieldQuantity) > 0)) return bad('Enter a yield quantity (ConfirmationYieldQuantity).');
      const c = { id: String(++s.seq), body: b, created: now };
      s.confirmations.push(c);
      this.save(s);
      return json(201, { d: { ConfirmationGroup: c.id, ConfirmationCount: '1', ...b } });
    }
    if (!set) return json(200, { d: { EntitySets: ['Equipment', 'MaintenanceNotification', 'MaintenanceOrder', 'ProdnOrdConf2'] } });
    return json(405, { error: { message: { value: `${method} ${service}/${set} is not offered by the sandbox.` } } });
  }

  private maximo(s: State, os: string, method: string, url: URL, body: string | undefined, now: number) {
    const where = url.searchParams.get('oslc.where') ?? '';
    const since = where.match(/changedate\s*>=?\s*"([^"]+)"/)?.[1];
    const page = (rows: Record<string, unknown>[]) => {
      const list = since ? rows.filter((r) => Date.parse(String(r.changedate)) > Date.parse(since)) : rows;
      const size = Number(url.searchParams.get('pageSize') ?? 50);
      const no = Number(url.searchParams.get('pageno') ?? 1);
      const out = list.slice((no - 1) * size, no * size);
      const more = no * size < list.length;
      const nu = new URL(url);
      nu.searchParams.set('pageno', String(no + 1));
      return json(200, { member: out, responseInfo: { totalCount: list.length, ...(more ? { nextPage: { href: nu.toString().replace('http://sandbox/', 'sandbox://') } } : {}) } });
    };
    if (os === 'mxapiasset' && method === 'GET')
      return page(s.equipment.map((e) => ({ assetnum: e.TechIdentificationNumber, description: e.EquipmentName, siteid: 'MINE1', serialnum: e.SerialNumber, manufacturer: e.ManufacturerName, status: 'OPERATING', changedate: iso(e.changed) })));
    if (os === 'mxapiwodetail' && method === 'GET') return page(s.workorders.map((w) => this.mxWo(w, now)));
    if (os === 'mxapisr') {
      if (method === 'GET') return page(s.tickets.map(({ created, wonum, ...t }) => ({ ...t, status: wonum ? 'INPROG' : 'NEW', relatedwonum: wonum ?? null, reportdate: iso(created), changedate: iso(wonum ? created + PLANNER_DELAY : created) })));
      if (method === 'POST') {
        let b: Record<string, any> = {};
        try {
          b = JSON.parse(body ?? '{}');
        } catch {
          // empty
        }
        if (!b.description) return json(400, { Error: { message: 'BMXAA4195E - A value is required for the Summary field (description).' } });
        if (b.assetnum && !this.eqByAny(s, String(b.assetnum))) return json(400, { Error: { message: `BMXAA4153E - Asset ${b.assetnum} is not valid.` } });
        const t: Ticket = { ticketid: String(++s.seq), description: String(b.description).slice(0, 100), assetnum: String(b.assetnum ?? ''), reportedpriority: Number(b.reportedpriority ?? 3), reportedby: String(b.reportedby ?? 'TWIN'), created: now };
        s.tickets.push(t);
        this.save(s);
        return json(201, { ticketid: t.ticketid, status: 'NEW', href: `sandbox://maximo/oslc/os/mxapisr/_${t.ticketid}` }, { location: `sandbox://maximo/oslc/os/mxapisr/_${t.ticketid}` });
      }
    }
    return json(405, { Error: { message: `${method} ${os} is not offered by the sandbox.` } });
  }
}

let shared: SandboxErp | null = null;
const browserStore = () =>
  typeof localStorage === 'undefined'
    ? undefined
    : {
        get: () => localStorage.getItem('platform.erp-sandbox'),
        set: (v: string) => localStorage.setItem('platform.erp-sandbox', v),
      };

/** The sandbox for this process (in a browser it is kept in localStorage, shared by the Studio and the Console). */
export function sandboxFor(_url?: string) {
  return (shared ??= new SandboxErp(browserStore()));
}
