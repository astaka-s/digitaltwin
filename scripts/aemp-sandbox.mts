/**
 * A stand-in for a machine maker's ISO 15143-3 API, for tests and demos:
 * OAuth client credentials at /oauth/token, the fleet at /15143/-3/Fleet/{page}
 * (two machines a page, "next" links), values that move with the clock.
 *
 *   npx tsx scripts/aemp-sandbox.mts            # http://localhost:8715
 *   API address:  http://localhost:8715/15143/-3
 *   Token address: http://localhost:8715/oauth/token
 *   Client id / secret: demo / demo-secret
 */
import { pathToFileURL } from 'node:url';
import http from 'node:http';

export interface SandboxMachine {
  pin: string;
  serial: string;
  oem: string;
  model: string;
  equipmentId: string;
  lat: number;
  lon: number;
  hours: number;
  fuelPct: number;
  defPct: number;
  /** Litres an hour while running. */
  burn: number;
}

export const SANDBOX_MACHINES: SandboxMachine[] = [
  { pin: 'KMTPC200EX0001', serial: 'A40001', oem: 'Komatsu', model: 'PC2000-11', equipmentId: 'EX-01', lat: -0.5021, lon: 117.1534, hours: 18234.5, fuelPct: 62, defPct: 48, burn: 190 },
  { pin: 'CAT0793FHT0004', serial: 'SSP00412', oem: 'CAT', model: '793F', equipmentId: 'HT-04', lat: -0.5047, lon: 117.1561, hours: 22891.2, fuelPct: 13, defPct: 35, burn: 160 },
  { pin: 'KMT0HD785HT07', serial: 'J10877', oem: 'Komatsu', model: 'HD785-7', equipmentId: 'HT-07', lat: -0.5063, lon: 117.1588, hours: 9120.8, fuelPct: 71, defPct: 8, burn: 95 },
  { pin: 'CAT0988KWL001', serial: 'RWA01288', oem: 'CAT', model: '988K', equipmentId: 'WL-01', lat: -0.4987, lon: 117.1622, hours: 6402.0, fuelPct: 55, defPct: 60, burn: 45 },
];

const iso = (t: number) => new Date(t).toISOString();

/** One machine as the standard names it, at time `now`. */
export function machineJson(m: SandboxMachine, now: number, t0: number) {
  const h = (now - t0) / 3_600_000;
  const at = iso(now - 4 * 60_000);
  return {
    EquipmentHeader: { OEMName: m.oem, Model: m.model, EquipmentID: m.equipmentId, SerialNumber: m.serial, PIN: m.pin },
    Location: { datetime: at, Latitude: m.lat, Longitude: m.lon, Altitude: 42, AltitudeUnits: 'metre' },
    CumulativeOperatingHours: { datetime: at, Hour: Math.round((m.hours + h) * 10) / 10 },
    CumulativeIdleHours: { datetime: at, Hour: Math.round((m.hours * 0.22 + h * 0.2) * 10) / 10 },
    Distance: { datetime: at, OdometerUnits: 'kilometre', Odometer: Math.round(m.hours * 9.3) },
    FuelUsed: { datetime: at, FuelUnits: 'litre', FuelConsumed: Math.round(m.hours * m.burn + h * m.burn) },
    FuelUsedLast24: { datetime: at, FuelUnits: 'litre', FuelConsumed: Math.round(m.burn * 19) },
    FuelRemaining: { datetime: at, Percent: Math.max(0, Math.round((m.fuelPct - h * 2) * 10) / 10) },
    DEFRemaining: { datetime: at, Percent: m.defPct },
    EngineStatus: { datetime: at, EngineNumber: '1', Running: true },
    CumulativeLoadCount: { datetime: at, Count: Math.round(m.hours * 6) },
    CumulativePayloadTotals: { datetime: at, PayloadUnits: 'kilogram', Payload: Math.round(m.hours * 6 * 220_000) },
    AverageLoadFactorLast24: { datetime: at, Percent: 58 },
  };
}

export function startAempSandbox(opts: { port?: number; clientId?: string; clientSecret?: string; perPage?: number; machines?: SandboxMachine[] } = {}): Promise<{ url: string; tokenUrl: string; close: () => Promise<void>; requests: string[] }> {
  const id = opts.clientId ?? 'demo';
  const secret = opts.clientSecret ?? 'demo-secret';
  const perPage = opts.perPage ?? 2;
  const machines = opts.machines ?? SANDBOX_MACHINES;
  const tokens = new Set<string>();
  const requests: string[] = [];
  const t0 = Date.now();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
    requests.push(`${req.method} ${url.pathname}`);
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'POST' && url.pathname === '/oauth/token') {
      const basic = Buffer.from(String(req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString();
      if (basic !== `${id}:${secret}`) return send(401, { error: 'invalid_client' });
      const token = `tok-${Math.random().toString(36).slice(2)}`;
      tokens.add(token);
      return send(200, { access_token: token, token_type: 'Bearer', expires_in: 3600 });
    }
    const m = url.pathname.match(/^\/15143\/-3\/Fleet\/(\d+)$/i);
    if (req.method === 'GET' && m) {
      const token = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
      if (!tokens.has(token)) return send(401, { error: 'unauthorized' });
      const page = Number(m[1]);
      const pages = Math.max(1, Math.ceil(machines.length / perPage));
      if (page < 1 || page > pages) return send(404, { error: 'no such page' });
      const base = `http://${req.headers.host}/15143/-3/Fleet`;
      const now = Date.now();
      return send(200, {
        Links: [{ rel: 'self', href: `${base}/${page}` }, ...(page < pages ? [{ rel: 'next', href: `${base}/${page + 1}` }] : []), { rel: 'last', href: `${base}/${pages}` }],
        version: 1,
        snapshotTime: iso(now),
        Equipment: machines.slice((page - 1) * perPage, page * perPage).map((x) => machineJson(x, now, t0)),
      });
    }
    send(404, { error: 'not found' });
  });
  return new Promise((resolve) =>
    server.listen(opts.port ?? 0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      resolve({ url: `http://127.0.0.1:${port}/15143/-3`, tokenUrl: `http://127.0.0.1:${port}/oauth/token`, requests, close: () => new Promise((r) => server.close(() => r())) });
    }),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = await startAempSandbox({ port: Number(process.env.PORT ?? 8715) });
  console.log(`ISO 15143-3 stand-in at ${s.url}\nToken address ${s.tokenUrl}\nClient id demo, secret demo-secret\nMachines (PIN): ${SANDBOX_MACHINES.map((m) => `${m.equipmentId} ${m.pin}`).join(', ')}`);
}
