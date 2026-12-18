import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGENT_VERSION, type AgentCall, type AgentConfig, type AgentHealth, type AgentMessage, type Envelope, type PlatformMessage } from '@platform/contracts';
import { ConnectorHost, resolveSettings, type ConnectorEnv } from '@platform/runtime';
import { aempConnector, erpConnector, teltonikaConnector, erpFetch, mqttConnector, restConnector } from '@platform/connectors';
import { DiskBuffer } from './buffer';
import { Cameras } from './cameras';
import { modbusConnector } from './connectors/modbus';
import { opcuaConnector, setPkiDir } from './connectors/opcua';
import { setSqlStateDir, sqlConnector } from './connectors/sql';
import { setKnownHostsFile, sshConnector } from './connectors/ssh';
import { findCameras } from './discovery';
import { loadIdentity, showFingerprint } from './identity';
import { log } from './log';
import { netcheck } from './netcheck';

/**
 * The on-site agent. It runs inside the mine network, reads the plant and
 * site systems the platform cannot reach (OPC UA, Modbus, site databases,
 * cameras), and sends what it reads out to the relay. It only dials out.
 * Records wait on disk while the link is down. Passwords for site systems
 * stay here (secrets.json in the data volume, or TWIN_SECRET_* variables).
 */
const env = (k: string, d?: string) => process.env[k]?.trim() || d;
const RELAY = env('TWIN_RELAY');
const WORKSPACE = env('TWIN_WORKSPACE', 'default')!;
const AGENT_ID = env('TWIN_AGENT_ID');
const PAIRING = env('TWIN_PAIRING_CODE');
const DATA = path.resolve(env('TWIN_DATA', '/data')!);

if (!RELAY || !AGENT_ID) {
  console.error('Set TWIN_RELAY (e.g. wss://relay.example.com) and TWIN_AGENT_ID (from the Studio\'s Agents tab).');
  process.exit(2);
}

fs.mkdirSync(DATA, { recursive: true });
const identity = loadIdentity(DATA);
setPkiDir(DATA);
setSqlStateDir(DATA);
setKnownHostsFile(path.join(DATA, 'known_hosts'));
log.info(`agent ${AGENT_ID} v${AGENT_VERSION} · workspace ${WORKSPACE} · relay ${RELAY}`);
log.info(`key fingerprint ${showFingerprint(identity.fingerprint)} (compare it with the Studio when approving)`);

// Site secrets: secrets.json { "name": "value" } or TWIN_SECRET_<NAME>.
const secretsFile = path.join(DATA, 'secrets.json');
let fileSecrets: Record<string, string> = {};
const loadSecrets = () => {
  try {
    fileSecrets = fs.existsSync(secretsFile) ? JSON.parse(fs.readFileSync(secretsFile, 'utf8')) : {};
  } catch (e) {
    log.error(`secrets.json is not valid JSON: ${(e as Error).message}`);
  }
};
loadSecrets();
const secret = (name: string) => fileSecrets[name] ?? process.env[`TWIN_SECRET_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`];
const cenv: ConnectorEnv = { secret, file: () => undefined };

// Records → disk buffer, in small batches.
let config: AgentConfig | null = null;
const configFile = path.join(DATA, 'config.json');
const buffer = new DiskBuffer(path.join(DATA, 'buffer'), 500);
let pending: Envelope[] = [];
/** Secrets a source refers to that this agent does not have. */
function missingSecrets(v: unknown, out = new Set<string>()) {
  if (v && typeof v === 'object') {
    if (typeof (v as { secret?: unknown }).secret === 'string') {
      const n = (v as { secret: string }).secret;
      if (secret(n) === undefined) out.add(n);
    } else Object.values(v).forEach((x) => missingSecrets(x, out));
  }
  return out;
}
const secretHint = (names: Set<string>) =>
  `Not set on this agent: ${[...names].map((n) => `"${n}" (secrets.json, or TWIN_SECRET_${n.toUpperCase().replace(/[^A-Z0-9]/g, '_')})`).join(', ')}.`;

const host = new ConnectorHost((e) => pending.push(e), cenv);
for (const c of [restConnector, mqttConnector, erpConnector, sqlConnector, opcuaConnector, modbusConnector, sshConnector, aempConnector, teltonikaConnector]) {
  // A source whose password is missing here says so, instead of the system's own login error.
  host.register({
    ...c,
    start(ctx) {
      const missing = missingSecrets(ctx.source.settings);
      if (!missing.size) return c.start(ctx);
      ctx.error(secretHint(missing));
      return { stop() {} };
    },
  });
}
setInterval(() => {
  if (pending.length) {
    buffer.add(pending);
    pending = [];
    pump();
  }
}, 250);
let last = Date.now();
setInterval(() => {
  const now = Date.now();
  host.tick((now - last) / 1000);
  last = now;
}, 1000);

const cameras = new Cameras(path.join(DATA, 'video'), secret, (camera, name, body) => upload(camera, name, body));

function apply(c: AgentConfig, why: string) {
  config = c;
  buffer.capBytes = Math.max(10, c.bufferMb) * 1024 * 1024;
  loadSecrets();
  const missing = missingSecrets([c.sources.map((s) => s.settings), c.cameras.map((x) => x.password)]);
  if (missing.size) log.warn(secretHint(missing));
  host.sync(c.sources.map((s) => ({ ...s, runsOn: 'agent' as const })));
  cameras.sync(c.cameras);
  fs.writeFileSync(configFile, JSON.stringify(c));
  log.info(`${why}: ${c.sources.length} source${c.sources.length === 1 ? '' : 's'}, ${c.cameras.length} camera${c.cameras.length === 1 ? '' : 's'}`);
  if (c.latestVersion && c.latestVersion !== AGENT_VERSION) log.warn(`a newer agent (${c.latestVersion}) is available; this is ${AGENT_VERSION}`);
}

// A password added to secrets.json takes effect without a restart.
let secretsMtime = fs.existsSync(secretsFile) ? fs.statSync(secretsFile).mtimeMs : 0;
setInterval(() => {
  const m = fs.existsSync(secretsFile) ? fs.statSync(secretsFile).mtimeMs : 0;
  if (m === secretsMtime) return;
  secretsMtime = m;
  log.info('secrets.json changed: restarting sources and cameras');
  host.sync([]);
  cameras.stopAll();
  if (config) apply(config, 'secrets changed');
}, 10_000);

// Keep reading through restarts and outages: run the last configuration until the platform sends a new one.
if (fs.existsSync(configFile)) {
  try {
    apply(JSON.parse(fs.readFileSync(configFile, 'utf8')), 'last known configuration');
  } catch {
    log.warn('saved configuration unreadable; waiting for the platform');
  }
}

// ---- The link to the relay ----
let ws: WebSocket | null = null;
let online = false;
let connectedAt: number | null = null;
let reconnects = 0;
let retry = 1000;
let rttMs: number | null = null;
const WINDOW = 4;
let batchesInFlight = 0;

const send = (m: AgentMessage) => ws?.readyState === 1 && ws.send(JSON.stringify(m));
let lastHeard = Date.now();
let linkDown: (code: number, reason?: string) => void = () => {};

// A link can die without closing (a cut cable, a NAT or proxy dropping it):
// the platform pings online agents every 10 s, so silence means the link is gone.
// Likewise a connection attempt can hang (a proxy that accepts but never answers).
setInterval(() => {
  if (!ws) return;
  const quiet = Date.now() - lastHeard;
  const stuck = ws.readyState === 0 && quiet > 10_000;
  if (stuck || (ws.readyState === 1 && quiet > (online ? 35_000 : 90_000))) {
    if (!stuck) log.warn(`nothing heard for ${Math.round(quiet / 1000)} s: reconnecting`);
    linkDown(4008, stuck ? 'connection attempt hung' : 'silent link');
  }
}, 5000);

function connect() {
  const url = `${RELAY!.replace(/\/+$/, '')}/agent?ws=${encodeURIComponent(WORKSPACE)}`;
  const sock = new WebSocket(url);
  lastHeard = Date.now();
  sock.binaryType = 'arraybuffer';
  ws = sock;
  sock.onopen = () => {
    retry = 1000;
    lastHeard = Date.now();
    log.info(reconnects ? `connected to the relay again (reconnect ${reconnects})` : 'connected to the relay');
    send({
      t: 'hello',
      agentId: AGENT_ID!,
      publicKey: identity.publicKey,
      fingerprint: identity.fingerprint,
      pairingCode: PAIRING,
      version: AGENT_VERSION,
      host: hostInfo(),
      bufferId: buffer.id,
    });
  };
  sock.onmessage = (e) => {
    lastHeard = Date.now();
    if (typeof e.data !== 'string') return;
    let m: PlatformMessage;
    try {
      m = JSON.parse(e.data);
    } catch {
      return;
    }
    void onMessage(m);
  };
  // Node's WebSocket can report an error without ever closing (a refused
  // connection behind some proxies), so error, close and the silence check
  // all end here, once.
  const down = (code: number, reason = '') => {
    if (ws !== sock) return;
    ws = null;
    sock.onclose = sock.onerror = sock.onmessage = null;
    try {
      sock.close();
    } catch {
      // never opened
    }
    if (online) log.warn(`link lost (${code}${reason ? ` ${reason}` : ''}); records wait on disk`);
    online = false;
    connectedAt = null;
    batchesInFlight = 0;
    buffer.rewind();
    reconnects++;
    // A rejection is not fixed by trying every second.
    const wait = code === 4003 ? 60_000 : retry;
    retry = Math.min(30_000, retry * 2);
    setTimeout(connect, wait + Math.random() * 500);
  };
  linkDown = down;
  sock.onerror = () => setTimeout(() => sock.readyState !== 1 && down(1006, 'cannot reach the relay'), 200);
  sock.onclose = (e) => down(e.code, e.reason);
}

let lastWaiting = '';
async function onMessage(m: PlatformMessage) {
  switch (m.t) {
    case 'challenge':
      send({ t: 'proof', signature: identity.sign(m.nonce) });
      return;
    case 'welcome':
      online = true;
      connectedAt = Date.now();
      lastWaiting = '';
      log.info('verified by the platform');
      apply(m.config, 'configuration from the platform');
      buffer.rewind();
      batchesInFlight = 0;
      cameras.resend();
      health();
      pump();
      return;
    case 'config':
      apply(m.config, 'configuration changed');
      return;
    case 'pending':
      log.info(m.message);
      return;
    case 'reject':
      log.error(`refused by the platform: ${m.reason}`);
      return;
    case 'waiting':
      if (m.reason !== lastWaiting) log.warn(m.reason);
      lastWaiting = m.reason;
      online = false;
      return;
    case 'ack':
      if (m.bufferId !== buffer.id) return;
      buffer.ack(m.seq);
      batchesInFlight = Math.max(0, batchesInFlight - 1);
      pump();
      return;
    case 'ping':
      send({ t: 'pong', at: m.at });
      return;
    case 'call':
      try {
        const result = await call(m.call);
        send({ t: 'reply', id: m.id, ok: true, result });
      } catch (e) {
        send({ t: 'reply', id: m.id, ok: false, error: e instanceof Error ? e.message : String(e) });
      }
      if (m.call.op === 'restart') {
        log.info('restarting (asked from the Studio)');
        setTimeout(() => process.exit(0), 300);
      }
  }
}

function pump() {
  if (!online || ws?.readyState !== 1) return;
  // Don't flood a slow link: a few batches in flight at a time.
  while (batchesInFlight < WINDOW && ws.bufferedAmount < 2 * 1024 * 1024) {
    const b = buffer.next();
    if (!b) return;
    batchesInFlight++;
    send({ t: 'records', bufferId: buffer.id, seq: b.seq, envelopes: b.envelopes });
  }
}

function upload(camera: string, name: string, body: Buffer) {
  if (!online || ws?.readyState !== 1 || ws.bufferedAmount > 8 * 1024 * 1024) return false;
  const h = Buffer.from(JSON.stringify({ camera, name }));
  const frame = Buffer.alloc(4 + h.length + body.length);
  frame.writeUInt32BE(h.length, 0);
  h.copy(frame, 4);
  body.copy(frame, 4 + h.length);
  ws.send(frame);
  return true;
}

async function call(c: AgentCall): Promise<unknown> {
  switch (c.op) {
    case 'test':
    case 'discover': {
      loadSecrets();
      const p = host.plugin(c.source.connector);
      if (!p) throw new Error(`This agent has no "${c.source.connector}" connector.`);
      const missing = missingSecrets(c.source.settings);
      if (missing.size) {
        if (c.op === 'test') return { ok: false, message: secretHint(missing) };
        throw new Error(secretHint(missing));
      }
      const s = resolveSettings(c.source.settings, cenv);
      if (c.op === 'test') {
        if (!p.test) throw new Error('This connector cannot test a connection.');
        return p.test(s, cenv);
      }
      if (!p.discover) throw new Error('This connector cannot discover.');
      return p.discover(s, cenv);
    }
    case 'netcheck':
      return netcheck(config, RELAY!);
    case 'logs':
      return log.tail(300);
    case 'restart':
      return { restarting: true };
    case 'find-cameras':
      return findCameras(c.seconds ?? 4);
    case 'erp': {
      // A write-back or test call to an ERP inside the site network, with this agent's credentials.
      loadSecrets();
      const missing = missingSecrets(c.system.auth);
      if (missing.size) return { status: 0, ok: false, body: null, ms: 0, error: secretHint(missing) };
      if (c.system.kind === 'sandbox') return { status: 0, ok: false, body: null, ms: 0, error: 'The demo sandbox runs in the browser; an agent cannot reach it.' };
      log.info(`ERP ${c.request.method} ${c.system.label} ${c.request.path.split('?')[0]}`);
      return erpFetch(c.system, c.request, secret);
    }
  }
}

// ---- Health ----
const startedAt = Date.now();
let cpuPrev = process.cpuUsage();
let cpuAt = Date.now();

function hostInfo(): AgentHealth['host'] {
  return { name: os.hostname(), os: `${os.type()} ${os.release()}`, arch: os.arch(), cpus: os.cpus().length, memMb: Math.round(os.totalmem() / 1048576), container: fs.existsSync('/.dockerenv') || !!process.env.TWIN_CONTAINER };
}

function health() {
  const u = process.cpuUsage(cpuPrev);
  const now = Date.now();
  const cpu = (u.user + u.system) / 1000 / Math.max(1, now - cpuAt);
  cpuPrev = process.cpuUsage();
  cpuAt = now;
  // For the container's health check: the process is alive and ticking.
  fs.writeFileSync(path.join(DATA, 'alive'), String(now));
  if (!online) return;
  send({
    t: 'health',
    health: {
      version: AGENT_VERSION,
      startedAt,
      host: hostInfo(),
      cpu: Math.round(cpu * 100) / 100,
      rssMb: Math.round(process.memoryUsage().rss / 1048576),
      buffer: buffer.stats(),
      // Samples travel as records already; the status alone is enough here.
      sources: host.statuses().map((s) => ({ ...s, samples: {} })),
      cameras: cameras.statuses(),
      link: { connectedAt, reconnects, rttMs },
    },
  });
}
setInterval(health, 5000);

const shutdown = () => {
  cameras.stopAll();
  if (pending.length) buffer.add(pending);
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
process.on('unhandledRejection', (e) => log.error('unhandled:', e));

connect();
