import type { ConnectorManifest, Envelope, StreamDef } from '@platform/contracts';
import type { Connector } from '@platform/runtime';
import { inferFields } from '@platform/runtime';
import { errMsg, num, str } from '../common';
import { connect } from '../mqtt';

/**
 * Teltonika routers (RUT, RUTX, TRB) over their MQTT publisher: the twin
 * asks on <prefix>/get ("id", "signal", "temperature"…) and every router on
 * the broker answers on <prefix>/<serial>/<parameter>. Each poll gives one
 * record per router, named by its serial number; a router that stops
 * answering is reported offline after a few polls. Runs in the browser
 * (wss://) or on a site agent (mqtt://).
 */

export const ROUTER_STREAM = 'routers';

/** What the twin asks each poll, and what the answer becomes. */
export const ROUTER_PARAMS = ['signal', 'temperature', 'operator', 'network', 'connection', 'wan', 'uptime', 'name'] as const;

export interface RouterRecord {
  serial: string;
  online: boolean;
  signalDbm?: number;
  temperatureC?: number;
  operator?: string;
  network?: string;
  connection?: string;
  wanIp?: string;
  uptimeH?: number;
  name?: string;
  /** When it last answered. */
  seenAt?: string;
  /** Polls in a row without an answer. */
  missed: number;
}

const toNum = (v: string) => {
  const m = v.trim().match(/^-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : undefined;
};

/**
 * The poll logic, without a broker: what to send, what the answers mean, and
 * which routers are up. The connector feeds it messages and asks it for
 * records after each poll.
 */
export class RouterPoller {
  private routers = new Map<string, RouterRecord>();
  private heard = new Set<string>();

  constructor(
    readonly prefix: string,
    private offlineAfter = 3,
    known: string[] = [],
  ) {
    this.prefix = prefix.replace(/\/+$/, '') || 'router';
    for (const s of known) if (s.trim()) this.routers.set(s.trim(), { serial: s.trim(), online: false, missed: offlineAfter });
  }

  get topics() {
    return [`${this.prefix}/#`];
  }

  /** The messages that ask every router for everything. */
  requests(): { topic: string; payload: string }[] {
    return ['id', ...ROUTER_PARAMS].map((payload) => ({ topic: `${this.prefix}/get`, payload }));
  }

  /** An answer from a router. Returns the serial it was from, if it was one. */
  onMessage(topic: string, payload: string, now = Date.now()): string | undefined {
    if (!topic.startsWith(`${this.prefix}/`)) return undefined;
    const rest = topic.slice(this.prefix.length + 1).split('/');
    if (rest[0] === 'get') return undefined;
    let serial: string;
    let param: string | undefined;
    if (rest.length === 1 && rest[0] === 'id') serial = payload.trim();
    else if (rest.length === 2) [serial, param] = rest;
    else return undefined;
    if (!serial || serial.length > 40) return undefined;
    const r = this.routers.get(serial) ?? { serial, online: false, missed: 0 };
    r.online = true;
    r.missed = 0;
    r.seenAt = new Date(now).toISOString();
    const v = payload.trim();
    switch (param) {
      case 'signal':
        r.signalDbm = toNum(v);
        break;
      case 'temperature': {
        // Answered in tenths of a degree on most firmware ("387" = 38.7 °C).
        const t = toNum(v);
        r.temperatureC = t === undefined ? undefined : Math.abs(t) > 150 ? Math.round(t) / 10 : t;
        break;
      }
      case 'uptime': {
        const s = toNum(v);
        r.uptimeH = s === undefined ? undefined : Math.round((s / 3600) * 10) / 10;
        break;
      }
      case 'operator':
        r.operator = v;
        break;
      case 'network':
        r.network = v;
        break;
      case 'connection':
        r.connection = v;
        break;
      case 'wan':
        r.wanIp = v;
        break;
      case 'name':
        r.name = v;
        break;
    }
    this.routers.set(serial, r);
    this.heard.add(serial);
    return serial;
  }

  /** After a poll: every router known, up if it answered, offline after `offlineAfter` silent polls. */
  endPoll(): RouterRecord[] {
    const out: RouterRecord[] = [];
    for (const r of this.routers.values()) {
      if (!this.heard.has(r.serial)) {
        r.missed++;
        if (r.missed >= this.offlineAfter) r.online = false;
      }
      out.push({ ...r });
    }
    this.heard.clear();
    return out;
  }
}

export const teltonikaManifest: ConnectorManifest = {
  id: 'teltonika-mqtt',
  label: 'Teltonika routers (MQTT)',
  version: '1.0.0',
  icon: 'server',
  protocol: 'Teltonika MQTT publisher',
  category: 'network',
  description: 'Health of Teltonika routers (RUT, RUTX, TRB) through their MQTT publisher: online, mobile signal, operator and network, WAN address, temperature and uptime, one record per router by serial number.',
  settingsSchema: {
    type: 'object',
    required: ['url'],
    properties: {
      url: { type: 'string', title: 'Broker URL', description: 'The broker the routers publish to. In this browser: wss://… ; on a site agent also mqtt://…' },
      username: { type: 'string', title: 'Username' },
      password: { type: 'string', title: 'Password', format: 'secret' },
      prefix: { type: 'string', title: 'Topic prefix', default: 'router', description: 'As set in the router’s MQTT publisher: requests go to <prefix>/get, answers come on <prefix>/<serial>/…' },
      pollSeconds: { type: 'number', title: 'Ask every (seconds)', default: 60, minimum: 10 },
      offlineAfter: { type: 'number', title: 'Offline after (missed polls)', default: 3, minimum: 1, 'x-advanced': true },
      serials: { type: 'string', title: 'Known serial numbers', description: 'Optional, separated by commas: routers listed here show offline even if they never answered.', 'x-advanced': true },
    },
  },
  capabilities: ['test', 'discover', 'stream'],
  runsOn: ['browser', 'agent', 'cloud'],
};

const known = (s: Record<string, unknown>) =>
  str(s.serials)
    .split(/[,\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);

/** One poll against the broker: ask, wait `waitMs` for answers, return what answered. */
async function pollOnce(s: Record<string, unknown>, waitMs = 4000): Promise<{ routers: RouterRecord[]; ms: number }> {
  const t0 = Date.now();
  const c = await connect(s);
  const poller = new RouterPoller(str(s.prefix, 'router'), 1, known(s));
  try {
    await new Promise<void>((resolve, reject) => c.subscribe(poller.topics, (err) => (err ? reject(new Error(`Subscribe failed: ${err.message}`)) : resolve())));
    c.on('message', (topic, buf) => poller.onMessage(topic, new TextDecoder().decode(buf)));
    for (const r of poller.requests()) c.publish(r.topic, r.payload);
    await new Promise((r) => setTimeout(r, waitMs));
    return { routers: poller.endPoll(), ms: Date.now() - t0 };
  } finally {
    c.end(true);
  }
}

const record = (r: RouterRecord) => {
  const { missed: _m, ...rest } = r;
  return rest as Record<string, unknown>;
};

export const teltonikaConnector: Connector = {
  manifest: teltonikaManifest,
  start(ctx) {
    const s = ctx.settings;
    const poller = new RouterPoller(str(s.prefix, 'router'), Math.max(1, num(s.offlineAfter, 3)), known(s));
    const every = Math.max(10, num(s.pollSeconds, 60)) * 1000;
    let client: Awaited<ReturnType<typeof connect>> | null = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let flush: ReturnType<typeof setTimeout> | undefined;
    const emitAll = () => {
      const now = Date.now();
      for (const r of poller.endPoll()) ctx.emit({ source: ctx.source.id, type: ROUTER_STREAM, subject: r.serial, time: now, data: record(r) } as Envelope);
    };
    const poll = () => {
      if (stopped) return;
      if (client?.connected) {
        for (const r of poller.requests()) client.publish(r.topic, r.payload);
        // Answers come within a second or two; then every router is reported.
        flush = setTimeout(emitAll, Math.min(5000, every / 2));
      }
      // Broker down: nothing is known about the routers, so nothing is claimed (the source shows the error).
      timer = setTimeout(poll, every);
    };
    const open = async () => {
      try {
        const c = await connect(s);
        if (stopped) return void c.end(true);
        client = c;
        ctx.recovered();
        c.subscribe(poller.topics, (err) => err && ctx.error(`Subscribe failed: ${err.message}`));
        c.on('message', (topic, buf) => poller.onMessage(topic, new TextDecoder().decode(buf)));
        c.on('close', () => {
          if (stopped) return;
          ctx.error('Connection to the broker closed; retrying');
          setTimeout(open, 5000);
        });
      } catch (e) {
        if (stopped) return;
        ctx.error(errMsg(e));
        setTimeout(open, 10_000);
      }
    };
    void open().then(() => !stopped && poll());
    return {
      stop() {
        stopped = true;
        clearTimeout(timer);
        clearTimeout(flush);
        client?.end(true);
      },
    };
  },
  async test(s) {
    try {
      const { routers, ms } = await pollOnce(s);
      const up = routers.filter((r) => r.online);
      if (!up.length) return { ok: false, latencyMs: ms, message: `Connected to the broker, but no router answered on ${str(s.prefix, 'router')}/get in 4 s. Check the topic prefix and that the routers’ MQTT publisher is on and points at this broker.` };
      return { ok: true, latencyMs: ms, message: `${up.length} router${up.length === 1 ? '' : 's'} answered: ${up.slice(0, 4).map((r) => `${r.serial}${r.signalDbm !== undefined ? ` (${r.signalDbm} dBm)` : ''}`).join(', ')}${up.length > 4 ? '…' : ''}` };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    }
  },
  async discover(s) {
    const { routers } = await pollOnce(s);
    const rows = routers.map(record);
    const streams: StreamDef[] = [{ id: ROUTER_STREAM, label: 'Routers', description: `${routers.filter((r) => r.online).length} answered`, fields: inferFields(rows.length ? rows : [{ serial: '', online: false }]) }];
    return { streams, samples: rows.slice(0, 10).map((d) => ({ source: 'preview', type: ROUTER_STREAM, subject: String(d.serial), time: Date.now(), data: d })) };
  },
};

export const ROUTER_FIELDS: { path: string; type: 'string' | 'number' | 'boolean' | 'timestamp' }[] = [
  { path: 'serial', type: 'string' },
  { path: 'online', type: 'boolean' },
  { path: 'signalDbm', type: 'number' },
  { path: 'temperatureC', type: 'number' },
  { path: 'operator', type: 'string' },
  { path: 'network', type: 'string' },
  { path: 'connection', type: 'string' },
  { path: 'wanIp', type: 'string' },
  { path: 'uptimeH', type: 'number' },
  { path: 'name', type: 'string' },
  { path: 'seenAt', type: 'timestamp' },
];
