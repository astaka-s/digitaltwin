import type { ConnectionTest, Discovery, Envelope, SiteCrsDef, StreamDef } from '@platform/contracts';
import { siteToLatLon, type Connector, type ConnectorContext, type ObjectsView } from '@platform/runtime';
import { num, str } from '../common';

/**
 * A GPS tracker with an engine-diagnostics link (OBD-II on cars and road vehicles,
 * J1939 on heavy vehicles), demo feed. What a typical tracker sends every few seconds:
 * its IMEI, a GPS fix (latitude, longitude, altitude, speed, heading,
 * satellites) and engine values read from the diagnostics port (ignition,
 * RPM, load, coolant, fuel level, battery, fault codes).
 *
 * The demo vehicles drive the site's real roads: each one replays the path of a
 * simulated vehicle a little later (it "follows" that vehicle), converted to GPS
 * with the site's coordinates. One of them overheats now and then and raises a
 * fault code; about 1 in 100 fixes is invalid (0, 0), as real trackers do.
 */

const f = (path: string, type: StreamDef['fields'][number]['type'], unit?: string, description?: string) => ({ path, type, unit, description });

export const TRACKER_STREAM: StreamDef = {
  id: 'telemetry',
  label: 'Tracker messages (GPS + engine)',
  description: 'Every 2 s per tracker: a GPS fix and engine values from the diagnostics port.',
  rateHz: 0.5,
  fields: [
    f('ident', 'string', undefined, 'Tracker id (IMEI, 15 digits on its label)'),
    f('timestamp', 'timestamp', 's', 'When the fix was taken (seconds since 1970)'),
    f('position.latitude', 'number', '°'),
    f('position.longitude', 'number', '°'),
    f('position.altitude', 'number', 'm'),
    f('position.speed', 'number', 'km/h'),
    f('position.direction', 'number', '°', 'Heading, degrees from north'),
    f('position.satellites', 'integer'),
    f('position.valid', 'boolean', undefined, 'false when the tracker has no GPS fix'),
    f('engine.ignition', 'boolean'),
    f('engine.rpm', 'number', 'rpm'),
    f('engine.load', 'number', '%'),
    f('engine.coolantTemp', 'number', '°C'),
    f('fuel.level', 'number', '%'),
    f('odometerKm', 'number', 'km'),
    f('batteryV', 'number', 'V'),
    f('dtc', 'json', undefined, 'Active fault codes, e.g. ["P0217"]'),
  ],
};

export const TRACKER_EXAMPLE = {
  ident: '352094081234567',
  timestamp: 1765335247,
  position: { latitude: -3.62171, longitude: 115.63914, altitude: 21.4, speed: 38.2, direction: 74, satellites: 12, valid: true },
  engine: { ignition: true, rpm: 1640, load: 58, coolantTemp: 91.5 },
  fuel: { level: 61.8 },
  odometerKm: 184211.6,
  batteryV: 27.6,
  dtc: [],
};

interface Crumb {
  t: number;
  x: number;
  y: number;
  z: number;
  kmh: number;
  dx: number;
  dz: number;
}

interface Unit {
  imei: string;
  follow: string;
  trail: Crumb[];
  fuel: number;
  odo: number;
  sinceSend: number;
  phase: number;
}

const crsOf = (s: Record<string, unknown>): SiteCrsDef | undefined => {
  const c = typeof s.crs === 'string' ? (() => { try { return JSON.parse(s.crs as string); } catch { return undefined; } })() : s.crs;
  return c && typeof c === 'object' && 'zone' in c ? (c as SiteCrsDef) : undefined;
};
const list = (v: unknown) => str(v).split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);

export class TrackerFeed {
  readonly units: Unit[];
  private clock = 0;
  private crs?: SiteCrsDef;
  private lag: number;
  private faults: boolean;

  constructor(
    settings: Record<string, unknown>,
    private sourceId: string,
    private emit: (e: Envelope) => void,
    private objects?: ObjectsView,
  ) {
    const imeis = list(settings.devices);
    const follow = list(settings.follow);
    this.units = (imeis.length ? imeis : ['352094081234567']).map((imei, i) => ({ imei, follow: follow[i] ?? follow[0] ?? '', trail: [], fuel: 62 - i * 9, odo: 184_000 + i * 23_517, sinceSend: i * 0.4, phase: i * 97 }));
    this.crs = crsOf(settings);
    this.lag = num(settings.lagSeconds, 40);
    this.faults = num(settings.faults, 1) > 0;
  }

  tick(dt: number) {
    this.clock += dt;
    for (const u of this.units) {
      this.record(u);
      u.sinceSend += dt;
      if (u.sinceSend < 2) continue;
      u.sinceSend = 0;
      const m = this.message(u, dt);
      if (m) this.emit(this.envelope(u, m));
    }
  }

  /** One message per tracker, for previews. */
  samples(): Envelope[] {
    return this.units.map((u) => this.envelope(u, this.message(u, 2, true)!));
  }

  private envelope(u: Unit, data: Record<string, unknown>): Envelope {
    return { source: this.sourceId, type: TRACKER_STREAM.id, subject: u.imei, time: Date.now(), data };
  }

  /** Breadcrumbs of the followed vehicle (or a loop round the site origin when there is none). */
  private record(u: Unit) {
    const o = this.objects?.get(u.follow);
    const p = o?.props.position;
    if (Array.isArray(p) && p.length === 3) {
      const d = o!.props.direction;
      const [dx, , dz] = Array.isArray(d) ? (d as number[]) : [1, 0, 0];
      u.trail.push({ t: this.clock, x: +p[0], y: +p[1], z: +p[2], kmh: num(o!.props.speedKmh, num(o!.props.speed, 0) * 3.6), dx, dz });
    } else {
      const a = (this.clock + u.phase) / 60;
      u.trail.push({ t: this.clock, x: Math.cos(a) * 300, y: 0, z: Math.sin(a) * 300, kmh: 32, dx: -Math.sin(a), dz: Math.cos(a) });
    }
    while (u.trail.length > 2 && u.trail[1].t < this.clock - this.lag - 5) u.trail.shift();
  }

  private message(u: Unit, dt: number, preview = false): Record<string, unknown> | null {
    if (!u.trail.length) this.record(u);
    // Where the followed vehicle was `lag` seconds ago (the start of its trail until then).
    const at = this.clock - this.lag;
    const c = u.trail.find((x) => x.t >= at) ?? u.trail[u.trail.length - 1];
    const kmh = Math.max(0, c.kmh);
    const moving = kmh > 1;
    const heading = (((Math.atan2(c.dx, -c.dz) * 180) / Math.PI) + 360) % 360;
    const ll = this.crs ? siteToLatLon(this.crs, c.x, c.z) : { lat: -3.62 - c.z / 111_320, lon: 115.64 + c.x / 111_000 };
    const elev = (this.crs?.origin.elevation ?? 0) + c.y;
    if (!preview) {
      u.fuel = Math.max(4, u.fuel - dt * (moving ? 0.004 : 0.0008));
      u.odo += (kmh * dt) / 3600;
    }
    // The first tracker overheats for ~40 s every 5 min and raises P0217.
    const cyc = (this.clock + u.phase) % 300;
    const hot = this.faults && u === this.units[0] && cyc > 240 && cyc < 285;
    const coolant = hot ? 99 + (cyc - 240) * 0.3 : 86 + Math.sin(this.clock / 40 + u.phase) * 3 + (moving ? 2 : 0);
    const bad = !preview && Math.random() < 0.01;
    const r1 = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
    return {
      ident: u.imei,
      timestamp: Math.round(Date.now() / 1000),
      position: {
        latitude: bad ? 0 : r1(ll.lat, 6),
        longitude: bad ? 0 : r1(ll.lon, 6),
        altitude: r1(elev),
        speed: r1(kmh),
        direction: Math.round(heading),
        satellites: bad ? 0 : 9 + ((Math.round(this.clock / 7) + u.phase) % 5),
        valid: !bad,
      },
      engine: {
        ignition: true,
        rpm: Math.round(moving ? 900 + kmh * 28 + Math.random() * 60 : 650 + Math.random() * 30),
        load: Math.round(moving ? Math.min(98, 30 + kmh * 0.9 + Math.random() * 6) : 12 + Math.random() * 4),
        coolantTemp: r1(coolant),
      },
      fuel: { level: r1(u.fuel) },
      odometerKm: r1(u.odo),
      batteryV: r1(27.4 + Math.random() * 0.4),
      dtc: hot && coolant > 104 ? ['P0217'] : [],
    };
  }
}

export const trackerDemoConnector: Connector = {
  manifest: {
    id: 'gps-tracker-demo',
    label: 'GPS + engine tracker (demo)',
    version: '1.0.0',
    icon: 'truck',
    protocol: 'Built in · same JSON as a tracker sending over MQTT',
    category: 'demo',
    description: 'A GPS tracker plugged into a vehicle’s diagnostics port (OBD-II / J1939): position, speed, heading and engine values every 2 s. The demo vehicles drive the site’s roads behind simulated vehicles.',
    settingsSchema: {
      type: 'object',
      properties: {
        devices: { type: 'string', title: 'Tracker IMEIs', description: 'One per vehicle, separated by commas', default: '352094081234567' },
        follow: { type: 'string', title: 'Drive behind', description: 'Simulated vehicles whose route each demo tracker drives, in the same order (none: a loop round the site origin)', default: '' },
        lagSeconds: { type: 'number', title: 'Seconds behind', default: 40, minimum: 5, maximum: 600, 'x-advanced': true },
        faults: { type: 'number', title: 'Engine faults', description: '1: the first vehicle overheats now and then. 0: none.', default: 1, minimum: 0, maximum: 1 },
        crs: { type: 'string', title: 'Site coordinates (JSON)', description: 'Set by the setup guide from the site settings', 'x-advanced': true },
      },
    },
    capabilities: ['test', 'discover', 'preview', 'stream'],
    runsOn: ['browser'],
  },
  start(ctx: ConnectorContext) {
    const feed = new TrackerFeed(ctx.settings, ctx.source.id, (e) => ctx.emit(e), ctx.objects);
    return { tick: (dt) => feed.tick(dt), stop() {} };
  },
  async test(settings): Promise<ConnectionTest> {
    const n = list(settings.devices).length || 1;
    return { ok: true, message: `Demo tracker${n === 1 ? '' : 's'} ready: ${n} vehicle${n === 1 ? '' : 's'}, a message every 2 s.` };
  },
  async discover(settings): Promise<Discovery> {
    const feed = new TrackerFeed(settings, 'preview', () => {});
    return { streams: [TRACKER_STREAM], samples: feed.samples() };
  },
};
