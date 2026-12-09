import { AGENT_VERSION, type AgentCall, type AgentConfig, type AgentDef, type AgentHealth, type AgentMessage, type CameraStreamDef, type PackageDef, type PlatformMessage, type RelayDef } from '@platform/contracts';
import type { ConnectorHost } from './connectors';
import { resolveErpSources } from './outbox';
import { steadyInterval } from './timer';

/**
 * The platform's side of the on-site agents. It connects out to the relay,
 * checks every agent that says hello (its key must be the paired one, proven
 * by signing a fresh challenge; a new agent needs a valid pairing code and a
 * person's approval in the Studio), sends each agent the sources and cameras
 * it runs, takes in their records (in order, each batch once) and health, and
 * passes on calls from the Studio (test, discover, network check, logs).
 */

export type AgentState = 'offline' | 'pending' | 'online' | 'rejected';

export interface AgentLive {
  agentId: string;
  state: AgentState;
  /** Pairing requests: the key the agent presented, for a person to compare and approve. */
  pending?: { fingerprint: string; host: AgentHealth['host']; version: string; at: number; ip: string };
  connectedAt: number | null;
  lastSeen: number | null;
  health?: AgentHealth;
  version?: string;
  ip?: string;
  rttMs?: number | null;
  reason?: string;
  records: number;
}

export interface RelayStatus {
  url: string | null;
  state: 'off' | 'connecting' | 'connected' | 'error';
  error?: string;
  since: number | null;
  open?: boolean;
}

interface Conn {
  cid: string;
  agentId: string;
  publicKey: string;
  fingerprint: string;
  nonce?: string;
  state: AgentState;
  bufferId: string;
  config?: string;
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const sha256Hex = async (s: string | Uint8Array) => hex(await crypto.subtle.digest('SHA-256', typeof s === 'string' ? new TextEncoder().encode(s) : (s as Uint8Array<ArrayBuffer>)));
/** Pairing codes are compared without case, spaces or dashes. */
export const normaliseCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** A key fingerprint in groups of four, as both the agent's log and the Studio show it. */
export const showFingerprint = (fp: string) => fp.slice(0, 32).toUpperCase().match(/.{4}/g)!.join(' ');

export class AgentHub {
  private ws: WebSocket | null = null;
  private def: PackageDef | null = null;
  private url: string | null = null;
  private key: string | undefined;
  private retry = 1000;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = true;
  private conns = new Map<string, Conn>();
  private calls = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; t: ReturnType<typeof setTimeout> }>();
  private lastSeq = new Map<string, number>();
  readonly live = new Map<string, AgentLive>();
  relay: RelayStatus = { url: null, state: 'off', since: null };
  private stopPing: (() => void) | null = null;

  constructor(
    private sources: ConnectorHost,
    private workspace: string,
    private secret: (name: string) => string | undefined,
  ) {}

  /** Start connecting to the relay named in the definitions (only one runtime per workspace should). */
  start() {
    this.stopped = false;
    this.reconnect(true);
    // A worker-driven timer: the Console holding the link is often a background tab.
    this.stopPing ??= steadyInterval(() => this.ping(), 10_000);
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.stopPing?.();
    this.stopPing = null;
    this.ws?.close();
    this.ws = null;
  }

  load(def: PackageDef) {
    this.def = def;
    const agents = new Map((def.agents ?? []).map((a) => [a.id, a]));
    for (const a of agents.values()) if (!this.live.has(a.id)) this.live.set(a.id, { agentId: a.id, state: 'offline', connectedAt: null, lastSeen: null, records: 0 });
    for (const id of [...this.live.keys()]) if (!agents.has(id)) this.live.delete(id);
    const url = def.relay?.url?.trim() || null;
    const key = def.relay?.key ? this.secret(def.relay.key.secret) : undefined;
    if (url !== this.url || key !== this.key) {
      this.url = url;
      this.key = key;
      if (!this.stopped) this.reconnect(true);
    }
    // Re-check connected agents against the new definitions.
    for (const c of [...this.conns.values()]) {
      const a = agents.get(c.agentId);
      if (!a || !a.enabled) {
        this.reject(c, a ? 'This agent is switched off in the Studio.' : 'This agent was removed in the Studio.');
        continue;
      }
      if (c.state === 'pending' && a.keyFingerprint === c.fingerprint) void this.challenge(c);
      else if (c.state === 'online' && a.keyFingerprint !== c.fingerprint) this.reject(c, 'This agent is no longer paired.');
      else if (c.state === 'online') this.sendConfig(c, false);
    }
    this.markRemoteSources();
  }

  private reconnect(now = false) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      old.onclose = null;
      old.close();
    }
    this.goneAll('The platform lost the relay.');
    if (this.stopped || !this.url || !(this.def?.agents ?? []).length) {
      this.relay = { url: this.url, state: 'off', since: null };
      return;
    }
    const go = () => {
      const base = this.url!.replace(/\/+$/, '');
      const q = `ws=${encodeURIComponent(this.workspace)}${this.key ? `&key=${encodeURIComponent(this.key)}` : ''}`;
      this.relay = { url: this.url, state: 'connecting', since: Date.now() };
      let ws: WebSocket;
      try {
        ws = new WebSocket(`${base}/platform?${q}`);
      } catch (e) {
        this.relay = { url: this.url, state: 'error', error: (e as Error).message, since: Date.now() };
        return this.later();
      }
      this.ws = ws;
      ws.onopen = () => {
        this.retry = 1000;
        this.relay = { url: this.url, state: 'connected', since: Date.now() };
      };
      ws.onmessage = (e) => this.onRelay(String(e.data));
      ws.onerror = () => {
        this.relay = { ...this.relay, state: 'error', error: `Cannot reach the relay at ${this.url}${this.key ? '' : ' (or it needs the workspace key)'}` };
      };
      ws.onclose = (e) => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.goneAll('The platform lost the relay.');
        this.relay = { url: this.url, state: 'error', error: e.code === 4000 ? 'Another runtime of this workspace took over the relay.' : this.relay.error ?? `Relay closed (${e.code})`, since: Date.now() };
        if (e.code !== 4000) this.later();
      };
    };
    if (now) go();
    else this.timer = setTimeout(go, this.retry);
  }

  private later() {
    if (this.stopped) return;
    this.retry = Math.min(30_000, this.retry * 2);
    this.timer = setTimeout(() => this.reconnect(true), this.retry);
  }

  private goneAll(reason: string) {
    for (const c of this.conns.values()) this.gone(c.cid, reason);
  }

  private toRelay(m: unknown) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m));
  }
  private toAgent(c: Conn, msg: PlatformMessage, extra: Record<string, unknown> = {}) {
    this.toRelay({ to: c.cid, msg, ...extra });
  }

  private onRelay(text: string) {
    let m: { from?: string; ip?: string; msg?: AgentMessage; gone?: boolean; relay?: { open?: boolean } };
    try {
      m = JSON.parse(text);
    } catch {
      return;
    }
    if (m.relay) {
      this.relay = { ...this.relay, open: m.relay.open };
      return;
    }
    if (!m.from) return;
    if (m.gone) return this.gone(m.from, 'Disconnected');
    if (m.msg) void this.onAgent(m.from, m.ip ?? '', m.msg);
  }

  private gone(cid: string, reason: string) {
    const c = this.conns.get(cid);
    if (!c) return;
    this.conns.delete(cid);
    const l = this.live.get(c.agentId);
    if (l && ![...this.conns.values()].some((x) => x.agentId === c.agentId)) {
      l.state = l.state === 'rejected' ? 'rejected' : 'offline';
      l.connectedAt = null;
      l.reason = reason;
      l.pending = undefined;
      this.markRemoteSources();
    }
  }

  private reject(c: Conn, reason: string) {
    const l = this.live.get(c.agentId);
    if (l) {
      l.state = 'rejected';
      l.reason = reason;
    }
    this.toAgent(c, { t: 'reject', reason }, { close: reason });
    this.conns.delete(c.cid);
    this.markRemoteSources();
  }

  private async onAgent(cid: string, ip: string, m: AgentMessage) {
    const c = this.conns.get(cid);
    if (m.t === 'hello') return this.hello(cid, ip, m);
    if (!c) return;
    const l = this.live.get(c.agentId);
    if (l) l.lastSeen = Date.now();
    if (m.t === 'proof') return this.proof(c, m.signature);
    if (m.t === 'pong' && l) {
      l.rttMs = Date.now() - m.at;
      return;
    }
    if (c.state !== 'online') return;
    if (m.t === 'records') {
      const k = `${c.agentId}/${m.bufferId}`;
      const last = this.lastSeq.get(k) ?? 0;
      if (m.seq > last) {
        const mine = new Set((this.def?.sources ?? []).filter((s) => s.runsOn === 'agent' && s.agentId === c.agentId).map((s) => s.id));
        for (const e of m.envelopes) {
          // An agent may only speak for the sources it was given.
          if (mine.has(e.source)) this.sources.remoteRecord(e.source, e);
        }
        if (l) l.records += m.envelopes.length;
        this.lastSeq.set(k, m.seq);
      }
      this.toAgent(c, { t: 'ack', bufferId: m.bufferId, seq: m.seq });
      return;
    }
    if (m.t === 'health' && l) {
      l.health = m.health;
      l.version = m.health.version;
      for (const st of m.health.sources) {
        const s = this.def?.sources.find((x) => x.id === st.sourceId);
        if (s?.agentId === c.agentId) this.sources.setRemoteStatus(st.sourceId, { state: st.state, lastError: st.lastError, errors: st.errors });
      }
      return;
    }
    if (m.t === 'reply') {
      const p = this.calls.get(m.id);
      if (!p) return;
      clearTimeout(p.t);
      this.calls.delete(m.id);
      if (m.ok) p.resolve(m.result);
      else p.reject(new Error(m.error ?? 'The agent could not do it.'));
    }
  }

  private async hello(cid: string, ip: string, m: Extract<AgentMessage, { t: 'hello' }>) {
    const a = this.def?.agents?.find((x) => x.id === m.agentId);
    let fp: string;
    try {
      fp = await sha256Hex(b64(m.publicKey));
    } catch {
      return this.toRelay({ to: cid, msg: { t: 'reject', reason: 'Malformed key.' }, close: 'Malformed key.' });
    }
    const c: Conn = { cid, agentId: m.agentId, publicKey: m.publicKey, fingerprint: fp, state: 'pending', bufferId: m.bufferId };
    if (!a) return this.toRelay({ to: cid, msg: { t: 'reject', reason: `No agent "${m.agentId}" in this workspace. Check TWIN_AGENT_ID.` }, close: 'unknown agent' });
    if (!a.enabled) return this.toRelay({ to: cid, msg: { t: 'reject', reason: 'This agent is switched off in the Studio.' }, close: 'disabled' });
    this.conns.set(cid, c);
    const l = this.live.get(a.id)!;
    l.ip = ip;
    l.version = m.version;
    l.lastSeen = Date.now();
    if (a.keyFingerprint && a.keyFingerprint === fp) return this.challenge(c);
    const codeOk = !!(m.pairingCode && a.pairing && a.pairing.expiresAt > Date.now() && (await sha256Hex(normaliseCode(m.pairingCode))) === a.pairing.codeHash);
    if (codeOk) {
      l.state = 'pending';
      l.pending = { fingerprint: fp, host: m.host, version: m.version, at: Date.now(), ip };
      l.reason = undefined;
      this.toAgent(c, { t: 'pending', message: `Waiting for approval in the Studio (Agents tab). Key fingerprint ${showFingerprint(fp)}.` });
      return;
    }
    this.reject(
      c,
      a.keyFingerprint
        ? 'This agent\'s key is not the one that was paired. If the machine was replaced, make a new pairing code in the Studio.'
        : a.pairing && a.pairing.expiresAt <= Date.now()
          ? 'The pairing code has expired. Make a new one in the Studio.'
          : 'Wrong or missing pairing code (TWIN_PAIRING_CODE).',
    );
  }

  private async challenge(c: Conn) {
    const n = new Uint8Array(32);
    crypto.getRandomValues(n);
    c.nonce = hex(n.buffer);
    c.state = 'pending';
    this.toAgent(c, { t: 'challenge', nonce: c.nonce });
  }

  private async proof(c: Conn, signature: string) {
    if (!c.nonce) return;
    let ok = false;
    try {
      const key = await crypto.subtle.importKey('spki', b64(c.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64(signature), new TextEncoder().encode(c.nonce));
    } catch {
      ok = false;
    }
    c.nonce = undefined;
    if (!ok) return this.reject(c, 'The agent could not prove it holds the paired key.');
    c.state = 'online';
    const l = this.live.get(c.agentId)!;
    l.state = 'online';
    l.connectedAt = Date.now();
    l.pending = undefined;
    l.reason = undefined;
    this.sendConfig(c, true);
    this.markRemoteSources();
  }

  configFor(agentId: string): AgentConfig {
    const d = this.def!;
    const a = d.agents!.find((x) => x.id === agentId)!;
    return {
      agentId,
      label: a.label,
      sources: resolveErpSources(d).filter((s) => s.enabled && s.runsOn === 'agent' && s.agentId === agentId),
      cameras: (d.cameras ?? [])
        .filter((cam) => cam.enabled && cam.stream?.kind === 'rtsp' && cam.stream.agentId === agentId && cam.stream.url)
        .map((cam) => ({ id: cam.id, label: cam.label, url: cam.stream!.url!, username: cam.stream!.username, password: cam.stream!.password, transcode: cam.stream!.transcode })),
      bufferMb: a.bufferMb ?? 500,
      latestVersion: AGENT_VERSION,
    };
  }

  private sendConfig(c: Conn, first: boolean) {
    const config = this.configFor(c.agentId);
    const s = JSON.stringify(config);
    if (!first && s === c.config) return;
    c.config = s;
    this.toAgent(c, first ? { t: 'welcome', config } : { t: 'config', config }, { authorize: { agentId: c.agentId, cameras: config.cameras.map((x) => x.id) } });
  }

  /** Sources run by agents: their status says which agent and whether it is there. */
  private markRemoteSources() {
    for (const s of this.def?.sources ?? []) {
      if (s.runsOn !== 'agent' || !s.enabled) continue;
      const l = s.agentId ? this.live.get(s.agentId) : undefined;
      if (!s.agentId) this.sources.setRemoteStatus(s.id, { state: 'down', lastError: 'Choose the on-site agent that runs this source.' });
      else if (!l) this.sources.setRemoteStatus(s.id, { state: 'down', lastError: `Agent ${s.agentId} does not exist.` });
      else if (l.state !== 'online') this.sources.setRemoteStatus(s.id, { state: 'down', lastError: `Agent ${s.agentId} is ${l.state === 'pending' ? 'waiting for approval' : 'offline'}${this.relay.state !== 'connected' ? ' (the platform is not connected to the relay)' : ''}.` });
    }
  }

  private ping() {
    for (const c of this.conns.values()) if (c.state === 'online') this.toAgent(c, { t: 'ping', at: Date.now() });
  }

  /** Ask an agent to do something; resolves with its answer. */
  call(agentId: string, call: AgentCall, timeoutMs = 20_000): Promise<unknown> {
    const c = [...this.conns.values()].find((x) => x.agentId === agentId && x.state === 'online');
    if (!c) return Promise.reject(new Error(`Agent ${agentId} is not connected.`));
    const id = Math.random().toString(36).slice(2);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.calls.delete(id);
        reject(new Error(`Agent ${agentId} did not answer in ${Math.round(timeoutMs / 1000)} s.`));
      }, timeoutMs);
      this.calls.set(id, { resolve, reject, t });
      this.toAgent(c, { t: 'call', id, call });
    });
  }

  /** For reports: relay and every agent. */
  snapshot() {
    return { relay: this.relay, agents: Object.fromEntries([...this.live].map(([k, v]) => [k, { ...v }])) };
  }
}

/** Studio → the primary Console's AgentHub, over a browser channel (the demo's stand-in for the server API). */
export type AgentRpc = { agentId: string; call: AgentCall };

const rpcChannel = (ws: string) => `platform.agents.${ws}`;

export function startBrowserAgentService(workspace: string, hub: AgentHub) {
  const ch = new BroadcastChannel(rpcChannel(workspace));
  ch.onmessage = async (e: MessageEvent<{ kind: string; id: string; req: AgentRpc }>) => {
    if (e.data?.kind !== 'req') return;
    const { agentId, call } = e.data.req;
    try {
      const result = await hub.call(agentId, call, call.op === 'find-cameras' ? 30_000 : 25_000);
      ch.postMessage({ kind: 'res', id: e.data.id, ok: true, result });
    } catch (err) {
      ch.postMessage({ kind: 'res', id: e.data.id, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  };
  return () => ch.close();
}

export function callBrowserAgent<T = unknown>(workspace: string, req: AgentRpc, timeoutMs = 35_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const ch = new BroadcastChannel(rpcChannel(workspace));
    const id = Math.random().toString(36).slice(2);
    const t = setTimeout(() => (ch.close(), reject(new Error('The Console did not answer. Open it in another tab: it holds the link to the agents.'))), timeoutMs);
    ch.onmessage = (e: MessageEvent<{ kind: string; id: string; ok: boolean; result?: T; error?: string }>) => {
      if (e.data?.kind !== 'res' || e.data.id !== id) return;
      clearTimeout(t);
      ch.close();
      if (e.data.ok) resolve(e.data.result as T);
      else reject(new Error(e.data.error));
    };
    ch.postMessage({ kind: 'req', id, req });
  });
}

export type { AgentDef };

/** The relay's HLS address for a camera an agent relays (http(s) form of the relay URL). */
export function relayVideoUrl(relayUrl: string, workspace: string, camera: string, key?: string) {
  const base = relayUrl.trim().replace(/\/+$/, '').replace(/^ws(s?):\/\//i, 'http$1://');
  return `${base}/video/${encodeURIComponent(workspace)}/${encodeURIComponent(camera)}/index.m3u8${key ? `?key=${encodeURIComponent(key)}` : ''}`;
}

/**
 * What a browser can play for a camera: an RTSP camera with an agent plays
 * from the relay as HLS; everything else as configured.
 */
export function viewableStream(stream: CameraStreamDef, cameraId: string, relay: RelayDef | undefined, workspace: string, secret: (name: string) => string | undefined): CameraStreamDef {
  if (stream.kind !== 'rtsp' || !stream.agentId || !relay?.url) return stream;
  return { kind: 'hls', agentId: stream.agentId, url: relayVideoUrl(relay.url, workspace, cameraId, relay.key ? secret(relay.key.secret) : undefined) };
}
