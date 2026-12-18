import type { ConnectorManifest, Envelope, StreamDef } from '@platform/contracts';
import type { Connector } from '@platform/runtime';
import { inferFields } from '@platform/runtime';
import { errMsg, num, str } from '../common';

/**
 * Machine makers' clouds over ISO 15143-3 (AEMP 2.0 telematics): Komatsu
 * KOMTRAX, Caterpillar VisionLink, Volvo, Hitachi, Liebherr, Deere and
 * mixed-fleet providers. Reads the fleet snapshot (GET …/Fleet/1, following
 * the "next" links) on a schedule and sends one record per machine: engine
 * hours, fuel, DEF, odometer, loads, last position. Each record names the
 * machine's PIN and serial number, so the register places it on the machine.
 *
 * Runs on a site agent or the server: makers' APIs do not allow browsers
 * (CORS), and the sign-in secret stays there.
 */

export const AEMP_STREAM = 'equipment';
const HEALTH = 'health';

export interface MachineRecord {
  /** What identifies the machine: its PIN, else its serial number (see `match`). */
  ident: string;
  pin?: string;
  serialNumber?: string;
  equipmentId?: string;
  oem?: string;
  model?: string;
  lat?: number;
  lon?: number;
  altitudeM?: number;
  locationAt?: string;
  engineHours?: number;
  idleHours?: number;
  odometerKm?: number;
  fuelUsedL?: number;
  fuelUsed24hL?: number;
  fuelPct?: number;
  defPct?: number;
  engineRunning?: boolean;
  loadCount?: number;
  payloadTotalT?: number;
  loadFactorPct?: number;
  maxSpeedKmh?: number;
  /** The newest time any element was measured. */
  reportedAt?: string;
}

// Field names differ in case between makers (Equipment / equipment, Hour / hour): read them case-blind.
const pick = (o: unknown, name: string): unknown => {
  if (!o || typeof o !== 'object') return undefined;
  const r = o as Record<string, unknown>;
  if (name in r) return r[name];
  const k = Object.keys(r).find((x) => x.toLowerCase() === name.toLowerCase());
  return k === undefined ? undefined : r[k];
};
const n = (v: unknown): number | undefined => {
  const x = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(x) ? x : undefined;
};
const s = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : undefined);
const r1 = (x: number | undefined) => (x === undefined ? undefined : Math.round(x * 10) / 10);

/** The machines in one fleet page, as records. `match`: which identifier names the machine. */
export function parseFleet(body: unknown, match: 'pin' | 'serial' = 'pin'): { machines: MachineRecord[]; next?: string; snapshotTime?: string } {
  const list = pick(body, 'Equipment');
  if (!Array.isArray(list)) throw new Error('The answer is not an ISO 15143-3 fleet: it has no Equipment list.');
  const machines: MachineRecord[] = [];
  for (const e of list) {
    const h = pick(e, 'EquipmentHeader');
    const pin = s(pick(h, 'PIN'));
    const serialNumber = s(pick(h, 'SerialNumber'));
    const ident = match === 'serial' ? (serialNumber ?? pin) : (pin ?? serialNumber);
    if (!ident) continue;
    const el = (name: string) => pick(e, name);
    const times: string[] = [];
    const at = (x: unknown) => {
      const t = s(pick(x, 'datetime'));
      if (t) times.push(t);
      return t;
    };
    const loc = el('Location');
    const m: MachineRecord = { ident, pin, serialNumber, equipmentId: s(pick(h, 'EquipmentID')), oem: s(pick(h, 'OEMName')), model: s(pick(h, 'Model')) };
    if (loc) {
      m.lat = n(pick(loc, 'Latitude'));
      m.lon = n(pick(loc, 'Longitude'));
      m.altitudeM = n(pick(loc, 'Altitude'));
      m.locationAt = at(loc);
    }
    const hours = (name: string) => {
      const x = el(name);
      if (!x) return undefined;
      at(x);
      return r1(n(pick(x, 'Hour')));
    };
    m.engineHours = hours('CumulativeOperatingHours');
    m.idleHours = hours('CumulativeIdleHours');
    const dist = el('Distance');
    if (dist) {
      at(dist);
      const km = n(pick(dist, 'Odometer'));
      // Some makers send miles; the standard says kilometre.
      m.odometerKm = r1(km !== undefined && /mile/i.test(String(pick(dist, 'OdometerUnits') ?? '')) ? km * 1.609344 : km);
    }
    const litres = (name: string) => {
      const x = el(name);
      if (!x) return undefined;
      at(x);
      const v = n(pick(x, 'FuelConsumed'));
      return v !== undefined && /gallon/i.test(String(pick(x, 'FuelUnits') ?? '')) ? r1(v * 3.785411784) : v;
    };
    m.fuelUsedL = litres('FuelUsed');
    m.fuelUsed24hL = litres('FuelUsedLast24');
    const pct = (name: string) => {
      const x = el(name);
      if (!x) return undefined;
      at(x);
      return r1(n(pick(x, 'Percent')));
    };
    m.fuelPct = pct('FuelRemaining');
    m.defPct = pct('DEFRemaining');
    m.loadFactorPct = pct('AverageLoadFactorLast24');
    const eng = el('EngineStatus');
    if (eng) {
      at(eng);
      const run = pick(eng, 'Running');
      m.engineRunning = typeof run === 'boolean' ? run : run === 'true' ? true : run === 'false' ? false : undefined;
    }
    const lc = el('CumulativeLoadCount');
    if (lc) (at(lc), (m.loadCount = n(pick(lc, 'Count'))));
    const pay = el('CumulativePayloadTotals');
    if (pay) {
      at(pay);
      const kg = n(pick(pay, 'Payload'));
      const unit = String(pick(pay, 'PayloadUnits') ?? 'kilogram');
      m.payloadTotalT = kg === undefined ? undefined : r1(/tonne|metric ton/i.test(unit) ? kg : kg / 1000);
    }
    const sp = el('MaximumSpeedLast24');
    if (sp) {
      at(sp);
      const v = n(pick(sp, 'Speed'));
      m.maxSpeedKmh = v === undefined ? undefined : r1(/metres per minute/i.test(String(pick(sp, 'SpeedUnits') ?? '')) ? (v * 60) / 1000 : v);
    }
    m.reportedAt = times.sort().at(-1);
    for (const k of Object.keys(m) as (keyof MachineRecord)[]) if (m[k] === undefined) delete m[k];
    machines.push(m);
  }
  const links = pick(body, 'Links');
  const next = Array.isArray(links) ? s(pick(links.find((l) => String(pick(l, 'rel')).toLowerCase() === 'next'), 'href')) : undefined;
  return { machines, next, snapshotTime: s(pick(body, 'SnapshotTime')) };
}

// ───────────────────────── reading the API ─────────────────────────

type Auth = 'bearer' | 'oauth' | 'basic' | 'none';

/** The fleet's first page, from the base address (…/15143/-3 or the full …/Fleet/1). */
export function fleetUrl(base: string) {
  const b = base.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(b)) throw new Error('Enter the API address, starting with https://');
  return /\/fleet\/\d+$/i.test(b) ? b : /\/fleet$/i.test(b) ? `${b}/1` : `${b}/Fleet/1`;
}

const tokens = new Map<string, { token: string; until: number }>();

async function authHeader(st: Record<string, unknown>): Promise<Record<string, string>> {
  const auth = (str(st.auth, 'oauth') as Auth) || 'oauth';
  if (auth === 'none') return {};
  if (auth === 'bearer') {
    const t = str(st.token).trim();
    if (!t) throw new Error('Enter the access token.');
    return { Authorization: `Bearer ${t}` };
  }
  const id = str(st.clientId).trim();
  const secret = str(st.clientSecret);
  if (!id || !secret) throw new Error(auth === 'basic' ? 'Enter the user and password.' : 'Enter the client id and client secret.');
  if (auth === 'basic') return { Authorization: `Basic ${btoa(`${id}:${secret}`)}` };
  const tokenUrl = str(st.tokenUrl).trim();
  if (!/^https?:\/\//i.test(tokenUrl)) throw new Error('Enter the token address (OAuth), starting with https://');
  const key = `${tokenUrl}|${id}`;
  const had = tokens.get(key);
  if (had && had.until > Date.now() + 30_000) return { Authorization: `Bearer ${had.token}` };
  const body = new URLSearchParams({ grant_type: 'client_credentials', ...(str(st.scope).trim() ? { scope: str(st.scope).trim() } : {}) });
  const r = await fetch(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${btoa(`${id}:${secret}`)}`, Accept: 'application/json' }, body, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(r.status === 400 || r.status === 401 ? 'The maker’s sign-in refused the client id or secret.' : `The token address answered ${r.status}.`);
  const j = (await r.json()) as { access_token?: string; expires_in?: number };
  if (!j.access_token) throw new Error('The token address answered without an access token.');
  tokens.set(key, { token: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000 });
  return { Authorization: `Bearer ${j.access_token}` };
}

/** Every machine in the fleet, page by page (up to `maxPages`). */
export async function readFleet(st: Record<string, unknown>, maxPages = 50): Promise<{ machines: MachineRecord[]; pages: number; ms: number }> {
  const t0 = Date.now();
  const match = str(st.match, 'pin') === 'serial' ? 'serial' : 'pin';
  let url: string | undefined = fleetUrl(str(st.url));
  const machines: MachineRecord[] = [];
  const seen = new Set<string>();
  let pages = 0;
  while (url && pages < maxPages && !seen.has(url)) {
    seen.add(url);
    const headers = { Accept: 'application/json', ...(await authHeader(st)) };
    let r: Response;
    try {
      r = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    } catch (e) {
      throw new Error(`No answer from ${new URL(url).host}: ${errMsg(e)}`);
    }
    if (r.status === 401 || r.status === 403) throw new Error('The maker’s API refused the sign-in (401/403): check the credentials and that the account may read this fleet.');
    if (r.status === 404 && pages > 0) break;
    if (r.status === 404) throw new Error('Not found (404): check the API address. It usually ends in /15143/-3 or /Fleet.');
    if (r.status === 429) throw new Error('The maker’s API asks to slow down (429): read less often.');
    if (!r.ok) throw new Error(`The maker’s API answered ${r.status}.`);
    const text = await r.text();
    if (/^\s*</.test(text)) throw new Error('The API answered in XML; ask for JSON (some makers need ?format=json or a JSON address).');
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error('The answer is not JSON.');
    }
    const page = parseFleet(body, match);
    machines.push(...page.machines);
    pages++;
    url = page.next;
  }
  return { machines, pages, ms: Date.now() - t0 };
}

// ───────────────────────── connector ─────────────────────────

export const aempManifest: ConnectorManifest = {
  id: 'iso15143',
  label: 'Machine maker’s cloud (ISO 15143-3)',
  version: '1.0.0',
  icon: 'gauge',
  protocol: 'ISO 15143-3 · AEMP 2.0 · HTTPS',
  category: 'api',
  description: 'Engine hours, fuel, DEF, odometer, loads and last position of machines from their maker’s cloud: Komatsu KOMTRAX, Caterpillar VisionLink, Volvo, Hitachi, Liebherr, Deere and mixed-fleet services. Read on a schedule; matched to machines by PIN or serial number.',
  settingsSchema: {
    type: 'object',
    required: ['url'],
    properties: {
      url: { type: 'string', title: 'API address', description: 'The fleet API’s base, from the maker, e.g. https://…/15143/-3 (the Fleet page is added).' },
      auth: { type: 'string', title: 'Sign-in', enum: ['oauth', 'bearer', 'basic', 'none'], 'x-labels': ['OAuth client (id and secret)', 'Access token', 'User and password', 'None (test server)'], default: 'oauth' },
      tokenUrl: { type: 'string', title: 'Token address', description: 'Where the agent gets an access token with the client id and secret.', 'x-when': { auth: 'oauth' } },
      clientId: { type: 'string', title: 'Client id / user', 'x-when': { auth: ['oauth', 'basic'] } },
      clientSecret: { type: 'string', title: 'Client secret / password', format: 'secret', 'x-when': { auth: ['oauth', 'basic'] } },
      scope: { type: 'string', title: 'Scope', 'x-advanced': true, 'x-when': { auth: 'oauth' } },
      token: { type: 'string', title: 'Access token', format: 'secret', 'x-when': { auth: 'bearer' } },
      match: { type: 'string', title: 'Machines are known by', enum: ['pin', 'serial'], 'x-labels': ['PIN (product identification number)', 'Serial number'], default: 'pin', description: 'The identifier written in the register on each machine’s engine telematics part.' },
      pollMinutes: { type: 'number', title: 'Read every (minutes)', default: 10, minimum: 1, description: 'Makers update every few minutes to hours and limit how often their API may be read.' },
      health: { type: 'boolean', title: 'Report whether it answers', default: true, 'x-advanced': true },
    },
  },
  capabilities: ['test', 'discover', 'stream'],
  runsOn: ['agent', 'cloud'],
};

class ApiHealth {
  online = false;
  errors = 0;
  lastError = '';
  responseMs: number | null = null;
  lastGoodAt: string | null = null;
  machines = 0;
  record() {
    return { online: this.online, responseMs: this.responseMs, errors: this.errors, lastError: this.lastError, lastGoodAt: this.lastGoodAt, machines: this.machines };
  }
}

const describe = (m: MachineRecord) => [m.oem, m.model, m.ident].filter(Boolean).join(' ');

export const aempConnector: Connector = {
  manifest: aempManifest,
  start(ctx) {
    const st = ctx.settings;
    const health = new ApiHealth();
    let stopped = false;
    let busy = false;
    const poll = async () => {
      if (busy || stopped) return;
      busy = true;
      try {
        const { machines, ms } = await readFleet(st);
        if (stopped) return;
        Object.assign(health, { online: true, responseMs: ms, lastGoodAt: new Date().toISOString(), machines: machines.length });
        const now = Date.now();
        for (const m of machines) ctx.emit({ source: ctx.source.id, type: AEMP_STREAM, subject: m.ident, time: m.reportedAt ? Date.parse(m.reportedAt) || now : now, data: { ...m } });
        ctx.recovered();
      } catch (e) {
        if (stopped) return;
        health.online = false;
        health.errors++;
        health.lastError = errMsg(e);
        ctx.error(health.lastError);
      } finally {
        busy = false;
        if (!stopped && st.health !== false) ctx.emit({ source: ctx.source.id, type: HEALTH, time: Date.now(), data: health.record() });
      }
    };
    void poll();
    const id = setInterval(poll, Math.max(1, num(st.pollMinutes, 10)) * 60_000);
    return {
      stop() {
        stopped = true;
        clearInterval(id);
      },
    };
  },
  async test(st) {
    try {
      const { machines, pages, ms } = await readFleet(st, 3);
      if (!machines.length) return { ok: true, latencyMs: ms, message: `Signed in (${ms} ms), but the fleet is empty: the account sees no machines.` };
      return { ok: true, latencyMs: ms, message: `Signed in in ${ms} ms · ${machines.length}${pages >= 3 ? '+' : ''} machines, e.g. ${machines.slice(0, 3).map(describe).join(', ')}` };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    }
  },
  async discover(st) {
    const { machines } = await readFleet(st, 3);
    const rows = machines.slice(0, 20).map((m) => ({ ...m }) as Record<string, unknown>);
    const streams: StreamDef[] = [{ id: AEMP_STREAM, label: 'Machines', description: 'One record per machine: hours, fuel, DEF, odometer, loads, last position.', rateHz: 1 / (Math.max(1, num(st.pollMinutes, 10)) * 60), fields: inferFields(rows.length ? rows : [{ ident: '' }]) }];
    if (st.health !== false) streams.push({ id: HEALTH, label: 'API health', description: 'Whether the maker’s API answers, how fast, and its last error.', fields: inferFields([new ApiHealth().record()]) });
    const samples: Envelope[] = rows.slice(0, 5).map((d) => ({ source: 'preview', type: AEMP_STREAM, subject: String(d.ident), time: Date.now(), data: d }));
    return { streams, samples };
  },
};

/** The fields a machine record carries (for mappings before anything was read). */
export const AEMP_FIELDS: { path: string; type: 'string' | 'number' | 'boolean' | 'timestamp' }[] = [
  { path: 'ident', type: 'string' },
  { path: 'pin', type: 'string' },
  { path: 'serialNumber', type: 'string' },
  { path: 'equipmentId', type: 'string' },
  { path: 'oem', type: 'string' },
  { path: 'model', type: 'string' },
  { path: 'lat', type: 'number' },
  { path: 'lon', type: 'number' },
  { path: 'altitudeM', type: 'number' },
  { path: 'locationAt', type: 'timestamp' },
  { path: 'engineHours', type: 'number' },
  { path: 'idleHours', type: 'number' },
  { path: 'odometerKm', type: 'number' },
  { path: 'fuelUsedL', type: 'number' },
  { path: 'fuelUsed24hL', type: 'number' },
  { path: 'fuelPct', type: 'number' },
  { path: 'defPct', type: 'number' },
  { path: 'engineRunning', type: 'boolean' },
  { path: 'loadCount', type: 'number' },
  { path: 'payloadTotalT', type: 'number' },
  { path: 'loadFactorPct', type: 'number' },
  { path: 'maxSpeedKmh', type: 'number' },
  { path: 'reportedAt', type: 'timestamp' },
];
