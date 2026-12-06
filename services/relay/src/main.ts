import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';

/**
 * The relay: where on-site agents and the platform runtime meet. Both only
 * dial out to it, so the mine network needs no inbound ports.
 *
 * It holds no trust of its own: an agent's messages reach the platform, but
 * nothing reaches the agent and no video is accepted until the platform has
 * verified the agent (key pairing) and told the relay so. Platform
 * connections need the workspace's relay key (RELAY_KEYS="ws:key,ws2:key2");
 * without RELAY_KEYS the relay runs open, for local development only.
 *
 * Camera video arrives from agents as HLS segments and is served to browsers
 * from memory at /video/<workspace>/<camera>/index.m3u8.
 */

const PORT = Number(process.env.PORT ?? 8787);
const KEYS = new Map(
  (process.env.RELAY_KEYS ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => x.split(':') as [string, string]),
);
const OPEN = KEYS.size === 0;
const MAX_PENDING = 50;
const KEEP_SEGMENTS = 12;

const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);

interface AgentConn {
  cid: string;
  ws: WebSocket;
  workspace: string;
  hello: string | null;
  /** Set by the platform once it has verified the agent. */
  agentId: string | null;
  cameras: Set<string>;
  ip: string;
}

interface Space {
  platform: WebSocket | null;
  agents: Map<string, AgentConn>;
}

const spaces = new Map<string, Space>();
const space = (ws: string) => {
  let s = spaces.get(ws);
  if (!s) spaces.set(ws, (s = { platform: null, agents: new Map() }));
  return s;
};

interface Cam {
  playlist: string | null;
  files: Map<string, Buffer>;
  order: string[];
  at: number;
}
const video = new Map<string, Cam>();

const keyOk = (workspace: string, key: string | null) => {
  if (OPEN) return true;
  const want = KEYS.get(workspace);
  if (!want || !key) return false;
  const a = Buffer.from(want);
  const b = Buffer.from(key);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const send = (ws: WebSocket | null, m: unknown) => ws?.readyState === 1 && ws.send(JSON.stringify(m));

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://relay');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (url.pathname === '/health') {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, open: OPEN, workspaces: Object.fromEntries([...spaces].map(([k, s]) => [k, { platform: !!s.platform, agents: s.agents.size }])) }));
    return;
  }
  const m = url.pathname.match(/^\/video\/([\w.-]+)\/([\w.-]+)\/([\w.-]+)$/);
  if (m && req.method === 'GET') {
    const [, wsName, cam, file] = m;
    const key = url.searchParams.get('key');
    if (!keyOk(wsName, key)) {
      res.statusCode = 403;
      return res.end('Needs the workspace key');
    }
    const c = video.get(`${wsName}/${cam}`);
    if (!c) {
      res.statusCode = 404;
      return res.end('No video from this camera');
    }
    if (file === 'index.m3u8') {
      if (!c.playlist) {
        res.statusCode = 404;
        return res.end('Starting');
      }
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Cache-Control', 'no-store');
      // Segment addresses carry the key on, so players need no headers.
      const q = key ? `?key=${encodeURIComponent(key)}` : '';
      return res.end(c.playlist.replace(/^([^#\s][^\s]*\.ts)$/gm, `$1${q}`));
    }
    const b = c.files.get(file);
    if (!b) {
      res.statusCode = 404;
      return res.end('Segment expired');
    }
    res.setHeader('Content-Type', 'video/mp2t');
    res.setHeader('Cache-Control', 'max-age=60');
    return res.end(b);
  }
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Headers', '*');
    return res.end();
  }
  res.statusCode = 404;
  res.end('Relay: /agent and /platform are WebSocket endpoints; /health; /video/<workspace>/<camera>/index.m3u8');
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });

server.on('upgrade', (req, sock, head) => {
  const url = new URL(req.url ?? '/', 'http://relay');
  const workspace = url.searchParams.get('ws') ?? '';
  if (!/^[\w.-]{1,64}$/.test(workspace) || !['/agent', '/platform'].includes(url.pathname)) {
    sock.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    return sock.destroy();
  }
  if (url.pathname === '/platform' && !keyOk(workspace, url.searchParams.get('key'))) {
    sock.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    return sock.destroy();
  }
  if (url.pathname === '/agent' && [...space(workspace).agents.values()].filter((a) => !a.agentId).length >= MAX_PENDING) {
    sock.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
    return sock.destroy();
  }
  wss.handleUpgrade(req, sock, head, (ws) => {
    track(ws);
    if (url.pathname === '/agent') onAgent(ws, workspace, req.socket.remoteAddress ?? '');
    else onPlatform(ws, workspace);
  });
});

function onPlatform(ws: WebSocket, workspace: string) {
  const s = space(workspace);
  if (s.platform) {
    // The newest platform connection wins (a restarted runtime, or the next primary Console).
    send(s.platform, { relay: { replaced: true } });
    s.platform.close(4000, 'replaced');
  }
  s.platform = ws;
  log(`platform connected: ${workspace}${OPEN ? ' (open relay, development only)' : ''}`);
  send(ws, { relay: { open: OPEN, agents: s.agents.size } });
  // Every connected agent must be verified again by this platform.
  for (const a of s.agents.values()) {
    a.agentId = null;
    a.cameras.clear();
    if (a.hello) send(ws, { from: a.cid, ip: a.ip, msg: JSON.parse(a.hello) });
  }
  ws.on('message', (data, binary) => {
    if (binary) return;
    let m: { to?: string; msg?: unknown; authorize?: { agentId: string; cameras?: string[] }; close?: string };
    try {
      m = JSON.parse(String(data));
    } catch {
      return;
    }
    const a = m.to ? s.agents.get(m.to) : undefined;
    if (!a) return;
    if (m.authorize) {
      // One connection per agent: an older one (a dropped link not yet noticed) goes.
      for (const o of s.agents.values()) if (o !== a && o.agentId === m.authorize.agentId) o.ws.close(4001, 'replaced by a newer connection');
      a.agentId = m.authorize.agentId;
      a.cameras = new Set(m.authorize.cameras ?? []);
      log(`agent verified: ${workspace}/${a.agentId} (${a.ip})`);
    }
    if (m.msg) send(a.ws, m.msg);
    if (m.close) {
      a.ws.close(4003, m.close.slice(0, 120));
    }
  });
  ws.on('close', () => {
    if (s.platform !== ws) return;
    s.platform = null;
    log(`platform gone: ${workspace}`);
    for (const a of s.agents.values()) {
      a.agentId = null;
      a.cameras.clear();
      send(a.ws, { t: 'waiting', reason: 'The platform is not connected to the relay.' });
    }
  });
  ws.on('error', () => {});
}

function onAgent(ws: WebSocket, workspace: string, ip: string) {
  const s = space(workspace);
  const a: AgentConn = { cid: crypto.randomUUID(), ws, workspace, hello: null, agentId: null, cameras: new Set(), ip };
  s.agents.set(a.cid, a);
  if (!s.platform) send(ws, { t: 'waiting', reason: 'The platform is not connected to the relay.' });
  ws.on('message', (data, binary) => {
    if (binary) return onVideo(a, data as Buffer);
    const text = String(data);
    if (!a.agentId) {
      // Before verification only the handshake goes through.
      let t = '';
      try {
        t = JSON.parse(text).t;
      } catch {
        return;
      }
      if (t === 'hello') a.hello = text;
      if (t !== 'hello' && t !== 'proof' && t !== 'pong') return;
    }
    if (s.platform?.readyState === 1) s.platform.send(`{"from":${JSON.stringify(a.cid)},"ip":${JSON.stringify(ip)},"msg":${text}}`);
    else send(ws, { t: 'waiting', reason: 'The platform is not connected to the relay.' });
  });
  ws.on('close', () => {
    s.agents.delete(a.cid);
    send(s.platform, { from: a.cid, gone: true });
  });
  ws.on('error', () => {});
}

/** Binary frame: 4-byte header length, JSON header {camera, name}, then the file. */
function onVideo(a: AgentConn, buf: Buffer) {
  if (!a.agentId || buf.length < 4) return;
  const n = buf.readUInt32BE(0);
  if (n > 1024 || buf.length < 4 + n) return;
  let h: { camera: string; name: string };
  try {
    h = JSON.parse(buf.subarray(4, 4 + n).toString());
  } catch {
    return;
  }
  if (!a.cameras.has(h.camera) || !/^[\w.-]{1,64}$/.test(h.name) || !/^[\w.-]{1,64}$/.test(h.camera)) return;
  const k = `${a.workspace}/${h.camera}`;
  let c = video.get(k);
  if (!c) video.set(k, (c = { playlist: null, files: new Map(), order: [], at: Date.now() }));
  const body = buf.subarray(4 + n);
  c.at = Date.now();
  if (h.name === 'index.m3u8') {
    c.playlist = body.toString();
    return;
  }
  c.files.set(h.name, Buffer.from(body));
  c.order.push(h.name);
  while (c.order.length > KEEP_SEGMENTS) c.files.delete(c.order.shift()!);
}

// Drop dead connections (a cut network cable does not close a socket).
const alive = new WeakSet<WebSocket>();
function track(ws: WebSocket) {
  alive.add(ws);
  ws.on('pong', () => alive.add(ws));
}
setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.has(ws)) {
      ws.terminate();
      continue;
    }
    alive.delete(ws);
    ws.ping();
  }
  // Forget video from cameras that stopped sending.
  for (const [k, c] of video) if (Date.now() - c.at > 120_000) video.delete(k);
}, 20_000);

server.listen(PORT, () => log(`relay on :${PORT}${OPEN ? ' — OPEN (no RELAY_KEYS): for local development only' : ` — ${KEYS.size} workspace key(s)`}`));
