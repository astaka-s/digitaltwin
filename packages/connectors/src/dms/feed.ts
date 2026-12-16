import type { ConnectionTest, Discovery, Envelope, StreamDef } from '@platform/contracts';
import type { Connector, ConnectorContext, ObjectsView } from '@platform/runtime';
import { num, str } from '../common';

/**
 * Driver behaviour monitoring, demo feed. What an in-cab system sends: a camera
 * facing the driver (drowsiness, microsleep, distraction, phone, smoking,
 * seatbelt), the vehicle's engine data over OBD-II or J1939 (speed, RPM, load,
 * temperatures, oil pressure, fault codes), and the driver roster with fatigue
 * scores. It follows the vehicles of the twin (their speed and activity), so
 * events happen where vehicles drive.
 *
 * The four streams use the payloads a real gateway is expected to send (the
 * kit's MQTT and webhook options read the same JSON), documented in DMS_STREAMS.
 */

export type DriverState = 'attentive' | 'yawning' | 'drowsy' | 'sleeping' | 'distracted' | 'phone' | 'smoking' | 'no-seatbelt' | 'camera-blocked';

export const DRIVER_STATES: { value: DriverState; label: string; level: 'ok' | 'warn' | 'alarm' }[] = [
  { value: 'attentive', label: 'Attentive', level: 'ok' },
  { value: 'yawning', label: 'Yawning', level: 'ok' },
  { value: 'drowsy', label: 'Drowsy', level: 'warn' },
  { value: 'sleeping', label: 'Eyes closed (microsleep)', level: 'alarm' },
  { value: 'distracted', label: 'Looking away', level: 'warn' },
  { value: 'phone', label: 'Using a phone', level: 'warn' },
  { value: 'smoking', label: 'Smoking', level: 'warn' },
  { value: 'no-seatbelt', label: 'No seatbelt', level: 'warn' },
  { value: 'camera-blocked', label: 'Camera blocked', level: 'warn' },
];
const LABEL = Object.fromEntries(DRIVER_STATES.map((s) => [s.value, s.label])) as Record<DriverState, string>;

const f = (path: string, type: StreamDef['fields'][number]['type'], unit?: string, description?: string) => ({ path, type, unit, description });

/** The payload contract: one stream per message kind. */
export const DMS_STREAMS: StreamDef[] = [
  {
    id: 'dms-state',
    label: 'In-cab camera: driver state',
    description: 'Every 2 s per vehicle: what the driver-facing camera sees now.',
    rateHz: 0.5,
    fields: [
      f('vehicleId', 'string', undefined, 'Vehicle or machine id, as in the twin'),
      f('driverId', 'string', undefined, 'Driver signed in (badge or face match)'),
      f('driverName', 'string'),
      f('state', 'string', undefined, DRIVER_STATES.map((s) => s.value).join(' | ')),
      f('seatbelt', 'boolean'),
      f('perclos', 'number', '%', 'Share of time the eyes are closed over the last minute (PERCLOS)'),
      f('headPose', 'string', undefined, 'forward | down | left | right'),
      f('cameraOk', 'boolean'),
      f('speedKmh', 'number', 'km/h'),
      f('at', 'timestamp'),
    ],
  },
  {
    id: 'dms-events',
    label: 'In-cab camera: events',
    description: 'One message when the camera detects unsafe behaviour, with its confidence.',
    rateHz: 0.01,
    fields: [
      f('eventId', 'string'),
      f('vehicleId', 'string'),
      f('driverId', 'string'),
      f('driverName', 'string'),
      f('type', 'string', undefined, 'drowsy | sleeping | yawning | distracted | phone | smoking | no-seatbelt | camera-blocked'),
      f('label', 'string'),
      f('confidence', 'number', '', '0–1'),
      f('speedKmh', 'number', 'km/h'),
      f('at', 'timestamp'),
    ],
  },
  {
    id: 'obd-telemetry',
    label: 'Engine data (OBD-II / J1939)',
    description: 'Every 2 s per vehicle from the diagnostics port: engine and fault codes.',
    rateHz: 0.5,
    fields: [
      f('vehicleId', 'string'),
      f('protocol', 'string', undefined, 'OBD-II | J1939'),
      f('speedKmh', 'number', 'km/h'),
      f('rpm', 'number', 'rpm'),
      f('engineLoadPct', 'number', '%'),
      f('coolantTempC', 'number', '°C', '255 means no reading'),
      f('oilTempC', 'number', '°C'),
      f('oilPressureKpa', 'number', 'kPa'),
      f('fuelRateLph', 'number', 'L/h'),
      f('batteryV', 'number', 'V'),
      f('mil', 'boolean', undefined, 'Check-engine lamp'),
      f('dtc', 'json', undefined, 'Active fault codes: P-codes (OBD-II) or "SPN 110 FMI 0" (J1939)'),
      f('at', 'timestamp'),
    ],
  },
  {
    id: 'dms-drivers',
    label: 'Driver roster and fatigue',
    description: 'Every 10 s per driver: shift, hours driven, events today and a fatigue score.',
    rateHz: 0.1,
    fields: [
      f('driverId', 'string'),
      f('name', 'string'),
      f('employeeId', 'string'),
      f('crew', 'string'),
      f('vehicleId', 'string'),
      f('onShift', 'boolean'),
      f('shiftStart', 'timestamp'),
      f('hoursOnShift', 'number', 'h'),
      f('fatigueScore', 'number', '', '0–100; above 75 needs a rest'),
      f('eventsToday', 'integer'),
      f('lastEvent', 'string'),
      f('lastEventAt', 'timestamp'),
      f('at', 'timestamp'),
    ],
  },
];

const NAMES = [
  'Budi Santoso', 'Agus Wijaya', 'Rudi Hartono', 'Dedi Kurniawan', 'Hendra Saputra', 'Yusuf Rahman', 'Andi Pratama', 'Slamet Riyadi', 'Joko Susilo', 'Eko Prasetyo',
  'Fajar Nugroho', 'Rizky Ramadhan', 'Arif Hidayat', 'Bambang Sutrisno', 'Wahyu Setiawan', 'Dimas Aditya', 'Taufik Hakim', 'Imam Syafii', 'Hari Purnomo', 'Iwan Gunawan',
  'Siti Rahmawati', 'Dewi Lestari', 'Nur Aisyah', 'Rina Marlina', 'Sri Wahyuni', 'Teguh Wibowo', 'Ahmad Fauzi', 'Rahmat Hidayat', 'Yoga Permana', 'Bayu Anggara',
  'Ilham Maulana', 'Gilang Ramadhan', 'Doni Saputra', 'Hadi Susanto', 'Indra Kusuma', 'Lukman Hakim', 'Mulyadi', 'Nanang Kosim', 'Oki Setiana', 'Putra Mahendra',
  'Robby Firmansyah', 'Samsul Arifin', 'Tono Sugiarto', 'Udin Sedunia', 'Wawan Hermawan', 'Yanto Basuki', 'Zainal Abidin', 'Asep Sunandar', 'Cecep Supriatna', 'Darto Wiyono',
  'Endang Suhendar', 'Feri Irawan', 'Galih Pamungkas', 'Heru Cahyono', 'Irfan Bachdim',
];

/** Episode kinds: weight, duration (s), and whether it only happens on the move. */
const EPISODES: { type: DriverState; w: number; dur: [number, number]; moving?: boolean }[] = [
  { type: 'drowsy', w: 28, dur: [4, 9] },
  { type: 'yawning', w: 14, dur: [2, 4] },
  { type: 'distracted', w: 18, dur: [3, 7], moving: true },
  { type: 'phone', w: 11, dur: [8, 20] },
  { type: 'smoking', w: 7, dur: [30, 80] },
  { type: 'no-seatbelt', w: 10, dur: [25, 70] },
  { type: 'camera-blocked', w: 3, dur: [40, 90] },
  { type: 'sleeping', w: 6, dur: [2, 4] },
];

interface Unit {
  id: string;
  type: string;
  j1939: boolean;
  driver: { id: string; name: string; employeeId: string; crew: string; shiftStart: number; base: number; events: number; lastEvent: string; lastEventAt: number | null };
  episode: { type: DriverState; until: number } | null;
  perclos: number;
  coolant: number;
  fault: 'none' | 'overheat' | 'mil';
  faultT: number;
  fakeSpeed: number;
  phase: number;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T extends { w: number }>(xs: T[]) => {
  let r = Math.random() * xs.reduce((n, x) => n + x.w, 0);
  for (const x of xs) if ((r -= x.w) <= 0) return x;
  return xs[0];
};

const list = (v: unknown) =>
  str(v, '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
const typesOf = (s: Record<string, unknown>) => list(s.objectTypes);

/** The vehicles with an in-cab unit: the twin's objects of the chosen types, or stand-ins when none are visible (Studio previews). */
function unitIds(s: Record<string, unknown>, objects?: ObjectsView): { id: string; type: string }[] {
  const out: { id: string; type: string }[] = [];
  for (const t of typesOf(s)) for (const o of objects?.list(t) ?? []) out.push({ id: o.id, type: t });
  if (out.length) return out;
  const n = Math.max(1, Math.min(60, num(s.standInUnits, 6)));
  return Array.from({ length: n }, (_, i) => ({ id: `VH-${String(i + 1).padStart(2, '0')}`, type: typesOf(s)[0] ?? 'vehicle' }));
}

export class DmsFeed {
  units = new Map<string, Unit>();
  private acc = { state: 0, obd: 1, drivers: 0, roster: 0 };
  private seq = 0;
  constructor(
    private s: Record<string, unknown>,
    private source: string,
    private emit: (e: Envelope) => void,
    private objects?: ObjectsView,
  ) {
    this.roster();
  }

  /** New vehicles get a unit and a driver; the roster follows the fleet. */
  roster() {
    const ids = unitIds(this.s, this.objects);
    const now = Date.now();
    ids.forEach(({ id, type }, i) => {
      if (this.units.has(id)) return;
      const k = this.units.size;
      this.units.set(id, {
        id,
        type,
        j1939: !list(this.s.obdTypes).includes(type),
        driver: {
          id: `OP-${1001 + k}`,
          name: NAMES[k % NAMES.length],
          employeeId: `KTT-${20400 + k * 7}`,
          crew: k % 2 ? 'B' : 'A',
          // Somewhere between half an hour and ten hours into a twelve-hour shift.
          shiftStart: now - rand(0.5, 10) * 3600_000,
          base: Math.random(),
          events: Math.floor(rand(0, 3)),
          lastEvent: '',
          lastEventAt: null,
        },
        episode: null,
        perclos: rand(2, 8),
        coolant: rand(86, 93),
        fault: num(this.s.faults, 1) && i === 2 ? 'overheat' : num(this.s.faults, 1) && i === Math.min(ids.length - 1, 17) ? 'mil' : 'none',
        faultT: 0,
        fakeSpeed: rand(0, 40),
        phase: Math.random() * 6,
      });
    });
  }

  private speedOf(u: Unit, t: number) {
    const o = this.objects?.get(u.id);
    const v = o?.props.speedKmh;
    if (typeof v === 'number') return Math.max(0, v);
    if (o) return 0;
    u.phase += t * 0.05;
    return Math.max(0, 22 + Math.sin(u.phase) * 24);
  }

  private fatigue(u: Unit, now: number) {
    const h = (now - u.driver.shiftStart) / 3600_000;
    const hour = new Date(now).getHours();
    const night = hour < 6 || hour >= 22 ? 10 : hour >= 13 && hour <= 15 ? 5 : 0;
    const recent = u.driver.lastEventAt && now - u.driver.lastEventAt < 15 * 60_000 ? 8 : 0;
    return Math.round(Math.min(100, Math.max(0, 6 + h * 4 + u.driver.base * 18 + night + recent + Math.min(15, u.driver.events * 2))));
  }

  tick(dt: number) {
    if (dt <= 0) return;
    const now = Date.now();
    const perHour = Math.max(0, num(this.s.eventsPerHour, 8));
    if ((this.acc.roster += dt) >= 15) {
      this.acc.roster = 0;
      this.roster();
    }
    for (const u of this.units.values()) {
      const speed = this.speedOf(u, dt);
      // Episodes: more likely the more tired the driver.
      if (u.episode && now > u.episode.until) u.episode = null;
      if (!u.episode && Math.random() < (perHour / 3600) * dt * (0.4 + this.fatigue(u, now) / 60)) {
        const kinds = EPISODES.filter((e) => !e.moving || speed > 8);
        const e = pick(kinds);
        // Microsleeps come out of drowsiness in tired drivers.
        const type = e.type === 'sleeping' && this.fatigue(u, now) < 45 ? 'drowsy' : e.type;
        const conf = Math.random() < 0.16 ? rand(0.32, 0.58) : rand(0.66, 0.98);
        // A low-confidence detection is a likely false alarm: sent as an event, not seen as the driver's state.
        if (conf >= 0.6) u.episode = { type, until: now + rand(e.dur[0], e.dur[1]) * 1000 };
        this.event(u, type, conf, speed, now);
      }
      const target = u.episode?.type === 'sleeping' ? 70 : u.episode?.type === 'drowsy' ? 34 : rand(3, 8);
      u.perclos += (target - u.perclos) * Math.min(1, dt * 0.8);
      // Engine faults: one vehicle slowly overheats and cools again, one has a fault lamp on.
      u.faultT += dt;
      if (u.fault === 'overheat') {
        // About a minute to overheat, two minutes hot, then it cools down for two.
        const cyc = u.faultT % 300;
        u.coolant += ((cyc < 180 ? 109 : 88) - u.coolant) * Math.min(1, dt * 0.03);
      } else u.coolant += (rand(86, 94) - u.coolant) * Math.min(1, dt * 0.05);
    }
    if ((this.acc.state += dt) >= 2) {
      this.acc.state = 0;
      for (const u of this.units.values()) this.sendState(u, now);
    }
    if ((this.acc.obd += dt) >= 2) {
      this.acc.obd = 0;
      for (const u of this.units.values()) this.sendObd(u, now);
    }
    if ((this.acc.drivers += dt) >= 10) {
      this.acc.drivers = 0;
      for (const u of this.units.values()) this.sendDriver(u, now);
    }
  }

  private send(type: string, subject: string, data: Record<string, unknown>, at: number) {
    this.emit({ source: this.source, type, subject, time: at, data });
  }

  private event(u: Unit, type: DriverState, confidence: number, speed: number, at: number) {
    if (confidence >= 0.6) {
      u.driver.events++;
      u.driver.lastEvent = LABEL[type];
      u.driver.lastEventAt = at;
    }
    this.send('dms-events', u.id, { eventId: `EV-${at.toString(36).toUpperCase()}${(++this.seq % 100).toString().padStart(2, '0')}`, vehicleId: u.id, driverId: u.driver.id, driverName: u.driver.name, type, label: LABEL[type], confidence: Math.round(confidence * 100) / 100, speedKmh: Math.round(speed * 10) / 10, at }, at);
  }

  stateOf(u: Unit, now: number) {
    const st: DriverState = u.episode?.type ?? 'attentive';
    const speed = this.speedOf(u, 0);
    return {
      vehicleId: u.id,
      driverId: u.driver.id,
      driverName: u.driver.name,
      state: st,
      seatbelt: st !== 'no-seatbelt',
      perclos: Math.round(u.perclos * 10) / 10,
      headPose: st === 'distracted' ? (Math.random() < 0.5 ? 'left' : 'right') : st === 'phone' || st === 'sleeping' ? 'down' : 'forward',
      cameraOk: st !== 'camera-blocked',
      speedKmh: Math.round(speed * 10) / 10,
      at: now,
    };
  }

  private sendState(u: Unit, now: number) {
    this.send('dms-state', u.id, this.stateOf(u, now), now);
  }

  obdOf(u: Unit, now: number) {
    const o = this.objects?.get(u.id);
    const speed = this.speedOf(u, 0);
    const phase = String(o?.props.phase ?? '');
    const loaded = o?.props.loaded === true || phase === 'hauling';
    const load = speed > 1 ? (loaded ? rand(72, 96) : rand(35, 58)) : phase === 'loading' || u.type === 'excavator' ? rand(55, 85) : rand(14, 24);
    const rpm = speed > 1 ? 1150 + speed * 22 + rand(-40, 40) : load > 40 ? rand(1500, 1800) : rand(650, 760);
    const dtc: string[] = [];
    if (u.coolant >= 104) dtc.push(u.j1939 ? 'SPN 110 FMI 0' : 'P0217');
    if (u.fault === 'mil') dtc.push(u.j1939 ? 'SPN 157 FMI 18' : 'P0087');
    // Now and then the sensor reads nothing (255): the pipeline's check skips it.
    const glitch = Math.random() < 0.004;
    return {
      vehicleId: u.id,
      protocol: u.j1939 ? 'J1939' : 'OBD-II',
      speedKmh: Math.round(speed * 10) / 10,
      rpm: Math.round(rpm),
      engineLoadPct: Math.round(load),
      coolantTempC: glitch ? 255 : Math.round(u.coolant * 10) / 10,
      oilTempC: Math.round((u.coolant + 7 + load * 0.05) * 10) / 10,
      oilPressureKpa: Math.round(speed > 1 || load > 30 ? rand(310, 430) : rand(180, 240)),
      fuelRateLph: Math.round((!u.j1939 ? 6 + load * 0.28 : 14 + load * 0.85) * 10) / 10,
      batteryV: Math.round(rand(27.2, 28.0) * 10) / 10,
      mil: dtc.length > 0,
      dtc,
      at: now,
    };
  }

  private sendObd(u: Unit, now: number) {
    this.send('obd-telemetry', u.id, this.obdOf(u, now), now);
  }

  driverOf(u: Unit, now: number) {
    return {
      driverId: u.driver.id,
      name: u.driver.name,
      employeeId: u.driver.employeeId,
      crew: u.driver.crew,
      vehicleId: u.id,
      onShift: true,
      shiftStart: u.driver.shiftStart,
      hoursOnShift: Math.round(((now - u.driver.shiftStart) / 3600_000) * 10) / 10,
      fatigueScore: this.fatigue(u, now),
      eventsToday: u.driver.events,
      lastEvent: u.driver.lastEvent,
      lastEventAt: u.driver.lastEventAt,
      at: now,
    };
  }

  private sendDriver(u: Unit, now: number) {
    this.send('dms-drivers', u.driver.id, this.driverOf(u, now), now);
  }

  /** A first message on every stream, for previews. */
  samples(): Envelope[] {
    const now = Date.now();
    const u = [...this.units.values()][0];
    const out: Envelope[] = [];
    if (!u) return out;
    const ev = { eventId: 'EV-SAMPLE01', vehicleId: u.id, driverId: u.driver.id, driverName: u.driver.name, type: 'drowsy', label: LABEL.drowsy, confidence: 0.87, speedKmh: 31.5, at: now };
    out.push({ source: this.source, type: 'dms-state', subject: u.id, time: now, data: this.stateOf(u, now) });
    out.push({ source: this.source, type: 'dms-events', subject: u.id, time: now, data: ev });
    out.push({ source: this.source, type: 'obd-telemetry', subject: u.id, time: now, data: this.obdOf(u, now) });
    out.push({ source: this.source, type: 'dms-drivers', subject: u.driver.id, time: now, data: this.driverOf(u, now) });
    return out;
  }
}

export const dmsDemoConnector: Connector = {
  manifest: {
    id: 'dms-demo',
    label: 'Driver monitoring (demo feed)',
    version: '1.0.0',
    icon: 'eye',
    protocol: 'Built in · same JSON as the MQTT / webhook gateway',
    category: 'demo',
    description: 'In-cab camera analytics (drowsiness, microsleep, distraction, phone, smoking, seatbelt) and engine data over OBD-II / J1939 for the twin’s vehicles and machines, with a driver roster and fatigue scores.',
    settingsSchema: {
      type: 'object',
      properties: {
        objectTypes: { type: 'string', title: 'Vehicles with an in-cab unit', description: 'Twin types, separated by commas', default: '' },
        obdTypes: { type: 'string', title: 'Read over OBD-II', description: 'Of those, the types with an OBD-II port (road vehicles); the others are read over J1939', default: '' },
        eventsPerHour: { type: 'number', title: 'Unsafe events per vehicle per hour', description: 'Busy for a demo; real fleets see far fewer', default: 8, minimum: 0, maximum: 120 },
        faults: { type: 'number', title: 'Engine faults', description: '1: one vehicle overheats now and then, one has a fault lamp on. 0: none.', default: 1, minimum: 0, maximum: 1 },
        standInUnits: { type: 'number', title: 'Stand-in vehicles', description: 'Used when no twin objects of those types exist (previews)', default: 6, minimum: 1, maximum: 60, 'x-advanced': true },
      },
    },
    capabilities: ['test', 'discover', 'preview', 'stream'],
    runsOn: ['browser'],
  },
  start(ctx: ConnectorContext) {
    const feed = new DmsFeed(ctx.settings, ctx.source.id, (e) => ctx.emit(e), ctx.objects);
    return {
      tick: (dt) => feed.tick(dt),
      command: (name) => (name === 'units' ? [...feed.units.keys()] : undefined),
      stop() {},
    };
  },
  async test(settings): Promise<ConnectionTest> {
    const n = typesOf(settings).length;
    return { ok: true, message: `Demo feed ready: in-cab units on ${n} vehicle type${n === 1 ? '' : 's'}, four streams (driver state, events, engine data, roster).` };
  },
  async discover(settings): Promise<Discovery> {
    const feed = new DmsFeed(settings, 'preview', () => {});
    return { streams: DMS_STREAMS, samples: feed.samples() };
  },
};
