import dns from 'node:dns/promises';
import net from 'node:net';
import type { AgentConfig } from '@platform/contracts';

/**
 * Can the agent reach what it is set to read? A name lookup and a TCP
 * connection to each source and camera (and the relay), with times.
 */
export interface NetResult {
  target: string;
  label: string;
  host: string;
  port: number;
  ok: boolean;
  ms: number | null;
  error?: string;
}

const PORTS: Record<string, number> = { 'opc.tcp:': 4840, 'mqtt:': 1883, 'mqtts:': 8883, 'ws:': 80, 'wss:': 443, 'http:': 80, 'https:': 443, 'rtsp:': 554 };
const SQL_PORTS: Record<string, number> = { postgres: 5432, sqlserver: 1433, mysql: 3306 };

export function targets(config: AgentConfig | null, relay: string) {
  const out: { target: string; label: string; host: string; port: number }[] = [];
  const fromUrl = (target: string, label: string, raw: unknown) => {
    try {
      const u = new URL(String(raw));
      out.push({ target, label, host: u.hostname, port: Number(u.port) || PORTS[u.protocol] || 80 });
    } catch {
      // not a URL: skipped
    }
  };
  fromUrl('relay', 'Relay', relay);
  for (const s of config?.sources ?? []) {
    const st = s.settings;
    if (s.connector === 'sql' || s.connector === 'modbus') {
      const port = Number(st.port) || (s.connector === 'modbus' ? 502 : SQL_PORTS[String(st.engine ?? 'postgres')] ?? 5432);
      if (st.host) out.push({ target: `source:${s.id}`, label: s.label, host: String(st.host), port });
    } else if (s.connector === 'opcua') fromUrl(`source:${s.id}`, s.label, st.endpoint);
    else if (s.connector === 'mqtt') fromUrl(`source:${s.id}`, s.label, st.url ?? st.broker);
    else if (s.connector === 'rest') fromUrl(`source:${s.id}`, s.label, st.url);
  }
  for (const c of config?.cameras ?? []) fromUrl(`camera:${c.id}`, c.label, c.url);
  return out;
}

function connect(host: string, port: number, timeout = 4000) {
  return new Promise<number>((resolve, reject) => {
    const t0 = Date.now();
    const s = net.connect({ host, port });
    const done = (e?: Error) => {
      s.destroy();
      if (e) reject(e);
      else resolve(Date.now() - t0);
    };
    s.setTimeout(timeout, () => done(new Error(`no answer in ${timeout / 1000} s (blocked by a firewall?)`)));
    s.once('connect', () => done());
    s.once('error', (e: NodeJS.ErrnoException) => done(new Error(e.code === 'ECONNREFUSED' ? 'refused (nothing listens on that port)' : e.code === 'EHOSTUNREACH' ? 'host unreachable' : e.message)));
  });
}

export async function netcheck(config: AgentConfig | null, relay: string): Promise<NetResult[]> {
  return Promise.all(
    targets(config, relay).map(async (t) => {
      try {
        if (!net.isIP(t.host)) await dns.lookup(t.host).catch(() => Promise.reject(new Error(`the name ${t.host} does not resolve`)));
        return { ...t, ok: true, ms: await connect(t.host, t.port) };
      } catch (e) {
        return { ...t, ok: false, ms: null, error: (e as Error).message };
      }
    }),
  );
}
