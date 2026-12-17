import type { Envelope } from '@platform/contracts';
import type { Connector, ConnectorContext } from '@platform/runtime';
import { simulatorManifest } from '@platform/connectors';
import { MockTelemetryStream, type AlertCleared, type AlertEvent, type FaultKind, type TruckState } from './simulator';
import { JETTY } from '../data/siteLayout';
import { heightAt, inPit } from '../scene/terrain/heightfield';
import { NET_CAMERAS, NetworkSim } from '@platform/coal-mining';
import { sceneToLatLon } from '../scene/core/geo';
import { EXCAVATORS, excavatorPhase, excavatorPose, headingOfYaw, LOADER_CYCLE, loaderPose } from './machines';
import { bargeStart, portHeading, portToScene, stepBarge, stepTug, tugStart, type Mover } from './port';

/**
 * The demo simulator as a connector plugin. The package splits the demo into
 * one source per site system (truck OBD, the CPP PLCs, the port …); every one
 * of them runs this connector. They share one simulation, and each source
 * gets only the records of the streams it declares, the same shape a real
 * fleet system, PLC gateway or network manager would send. Mappings in the
 * published definition turn them into objects; replacing a demo source with
 * a real one needs no app change.
 */

/** The running simulator, for demo-only controls and debugging. */
export let simulator: MockTelemetryStream | null = null;

interface Member {
  ctx: ConnectorContext;
  streams: Set<string>;
}

/** The one simulation behind all the demo sources. */
class Hub {
  readonly sim = new MockTelemetryStream();
  readonly members: Member[] = [];
  readonly emitter = new Emitter(this.sim, (type) => this.members.find((m) => m.streams.has(type))?.ctx);
  private offs: (() => void)[];
  constructor() {
    const sim = this.sim;
    const em = this.emitter;
    this.offs = [
      sim.subscribe('site/fleet/+/gps', (m) => {
        const id = m.topic.split('/')[2];
        const g = m.payload as { lat: number; lon: number; heading: number };
        em.send(id.startsWith('HT-') ? 'haul-truck-gps' : 'tipper-gps', id, { lat: g.lat, lon: g.lon, heading: g.heading }, m.ts);
      }),
      sim.subscribe('site/alerts/#', (m) => {
        const a = m.payload as AlertEvent;
        em.send('alert', a.entityId, { ...a, entityId: a.entityId ?? null } as unknown as Record<string, unknown>, a.ts);
      }),
      sim.subscribe('site/alert-status/cleared', (m) => {
        const c = m.payload as AlertCleared;
        em.send('alert-cleared', undefined, { ...c }, c.ts);
      }),
      sim.subscribe('site/kpi/summary', (m) => {
        em.send('site-kpi', 'SITE', { name: 'Block A · Pit-to-Port', ...(m.payload as Record<string, unknown>) }, m.ts);
      }),
    ];
  }
  join(m: Member) {
    this.members.push(m);
    // Initial snapshot, like a real source's first full read, so its objects exist before the first tick.
    this.emitter.only = m.ctx;
    this.emitter.all(0, true);
    this.emitter.send('site-kpi', 'SITE', { name: 'Block A · Pit-to-Port', ...this.sim.kpiSnapshot() });
    this.emitter.only = undefined;
  }
  step(dt: number) {
    this.sim.update(dt);
    this.emitter.net.step(dt);
    this.emitter.all(dt, false);
  }
  close() {
    this.offs.forEach((o) => o());
  }
}

let hub: Hub | null = null;

export const simulatorConnector: Connector = {
  manifest: simulatorManifest,
  start(ctx) {
    const h = (hub ??= new Hub());
    simulator = h.sim;
    const me: Member = { ctx, streams: new Set(ctx.source.streams.map((s) => s.id)) };
    h.join(me);
    return {
      tick(dt) {
        // The first running demo source moves the simulation; the others only receive.
        if (dt <= 0 || h.members[0] !== me) return; // paused
        h.step(dt);
      },
      command(name, args) {
        if (name === 'triggerFault') return h.sim.triggerFault(args as FaultKind);
        throw new Error(`Unknown simulator command "${name}"`);
      },
      stop() {
        const i = h.members.indexOf(me);
        if (i >= 0) h.members.splice(i, 1);
        if (h.members.length) return;
        h.close();
        if (hub === h) hub = null;
        if (simulator === h.sim) simulator = null;
      },
    };
  },
};

const sin = Math.sin;

/** Streams whose devices are on the site network: each report also says which radio or switch they are on. */
const NETWORKED = new Set(['haul-truck-state', 'tipper-state', 'excavator', 'wheel-loader', 'crusher', 'hopper', 'screen', 'cyclone', 'thickener', 'conveyor', 'shiploader', 'slope-radar', 'sump', 'weighbridge', 'fuel-station', 'tug', 'transfer-tower', 'checkpoint', 'jetty', 'barge']);

class Emitter {
  private acc = new Map<string, number>();
  /** The demo's network management system. */
  readonly net = new NetworkSim(heightAt);
  /** The wheel loader's point in its pile → tipper cycle, and where it was last tick. */
  private loaderPhase = 0;
  private loaderAt?: { x: number; z: number };
  /** The barges and the tug at the jetty (jetty-local). */
  private bargeAt = new Map<string, Mover>();
  private tugAt = tugStart();
  /** While set, records go only to this source (its first snapshot). */
  only?: ConnectorContext;
  constructor(
    private sim: MockTelemetryStream,
    private route: (type: string) => ConnectorContext | undefined,
  ) {}

  send(type: string, subject: string | undefined, data: Record<string, unknown>, time = Date.now()) {
    const ctx = this.route(type);
    if (!ctx || (this.only && ctx !== this.only)) return;
    if (subject && NETWORKED.has(type)) data = { ...data, ...this.net.attach(subject, data.position as number[] | undefined) };
    const e: Envelope = { source: ctx.source.id, type, subject, time, data };
    ctx.emit(e);
  }

  /** True when a stream with this rate is due (always on the first call). */
  private due(stream: string, hz: number, dt: number, first: boolean) {
    if (first) return true;
    const a = (this.acc.get(stream) ?? 0) + dt;
    if (a < 1 / hz) {
      this.acc.set(stream, a);
      return false;
    }
    this.acc.set(stream, 0);
    return true;
  }

  all(dt: number, first: boolean) {
    const s = this.sim;
    const p = s.plant;
    const t = s.simTime;
    const due = (stream: string, hz: number) => this.due(stream, hz, dt, first);
    const fixed = (type: string, id: string, name: string, model: string, zone: string, state: string, health: number, data: Record<string, unknown>) =>
      this.send(type, id, { name, model, zone, state, health, ...data });

    for (const v of s.fleet) this.send('haul-truck-state', v.id, this.vehicle(v, s.speedLimit(v), inPit(v.pos.x, v.pos.z) ? 'Open Pit' : 'Haul Road HR-1', '91 t Rigid Dump Truck', 'EX-01'));
    for (const v of s.coalFleet) this.send('tipper-state', v.id, this.vehicle(v, s.coalSpeedLimit(v), 'Coal Haul Road CHR-1', '30 t 6×4 Tipper · contractor', 'WL-01'));

    ['EX-01', 'EX-02'].forEach((id, i) =>
      fixed('excavator', id, `Hydraulic Excavator ${id}`, '250 t Face Shovel / Backhoe', 'Open Pit', 'Running', p.excavatorHealth[i], {
        activity: i === 0 ? 'Loading coal trucks' : 'Overburden stripping',
        digCycle: p.excavatorCycle[i],
        ...(i === 0 ? { productivityCoal: 1520 } : { productivityOb: s.kpi.obRateBcmh * 0.32 }),
        bucketFill: 0.92 + sin(t * 0.3 + i) * 0.04,
        hydOilTemp: 71 + i * 4 + sin(t * 0.1) * 2,
        engineHours: i === 0 ? '18,402' : '22,915',
        maintHealth: p.excavatorHealth[i],
      }),
    );
    fixed('crusher', 'CR-01', 'Rotary Breaker CR-01', 'Primary Rotary Crusher', 'CPP', p.chuteBlocked ? 'Overload — downstream blocked' : 'Running', p.crusherHealth, {
      amps: p.crusherAmps,
      throughput: p.cv['CV-01'],
      bearingTemp: 61 + sin(t * 0.1) * 2,
      vibration: 3.2 + sin(t) * 0.2,
      nextPm: 38,
    });
    for (const id of Object.keys(p.cv)) {
      const tripped = id === 'CV-02' && p.chuteBlocked;
      fixed('conveyor', id, `Belt Conveyor ${id}`, id === 'CV-04' ? 'Jetty Conveyor' : 'Inclined Troughed Conveyor', id === 'CV-04' ? 'River Jetty' : 'CPP', tripped ? 'TRIPPED — chute blocked' : 'Running', p.cvHealth[id], {
        throughput: p.cv[id],
        beltSpeed: tripped ? 0 : 4.2,
        ...(id === 'CV-02' ? { chuteFill: p.chuteLevel, chuteBlocked: p.chuteBlocked } : {}),
        idlerTemp: 44 + sin(t * 0.2) * 3,
      });
    }
    const loading = s.barges.some((b) => b.status === 'loading');
    fixed('shiploader', 'SL-01', 'Luffing Shiploader SL-01', 'Travelling Luffing Shiploader', 'River Jetty', loading ? 'Loading' : 'Standby', 91, {
      loadRate: p.cv['CV-04'],
      boomLuff: -4 + p.shiploaderBoom * 10,
      chuteHeight: 3.2 + p.shiploaderBoom,
      boom: p.shiploaderBoom,
      slew: p.shiploaderSlew,
    });
    for (const b of s.barges) {
      this.send('barge', b.id, {
        name: b.name,
        model: '300 ft Coal Barge',
        zone: 'River Jetty',
        health: 92,
        state: b.status,
        active: b.active,
        tonnes: b.tonnes,
        capacity: b.capacity,
        draft: b.draft,
        trim: b.trim,
        loadRate: b.active ? p.cv['CV-04'] : 0,
        loader: 'SL-01',
      });
    }

    // GNSS on the loading machines: the excavators swing at the face (tracks still); the loader
    // shuttles pile → tipper while one is loading. The 3D scene draws the same motion.
    if (due('excavator-gnss', 1)) {
      for (const ex of EXCAVATORS) {
        const pose = excavatorPose(ex, excavatorPhase(ex, t));
        const ll = sceneToLatLon(ex.x, ex.z);
        this.send('excavator-gnss', ex.id, { position: [ex.x, heightAt(ex.x, ex.z), ex.z], speedKmh: 0, heading: Math.round(headingOfYaw(pose.yaw)), lat: +ll.lat.toFixed(7), lon: +ll.lon.toFixed(7) });
      }
    }
    {
      const loading = s.coalFleet.some((v) => v.phase === 'loading');
      if (dt > 0 && (loading || this.loaderPhase % 1 > 0.02)) this.loaderPhase += dt / LOADER_CYCLE;
      const lp = loaderPose(this.loaderPhase);
      const moved = this.loaderAt ? Math.hypot(lp.x - this.loaderAt.x, lp.z - this.loaderAt.z) : 0;
      this.loaderAt = { x: lp.x, z: lp.z };
      const ll = sceneToLatLon(lp.x, lp.z);
      this.send('wheel-loader-gnss', 'WL-01', {
        position: [lp.x, heightAt(lp.x, lp.z), lp.z],
        speedKmh: dt > 0 ? +((moved / dt) * 3.6).toFixed(1) : 0,
        heading: Math.round(headingOfYaw(lp.yaw)),
        lat: +ll.lat.toFixed(7),
        lon: +ll.lon.toFixed(7),
      });
    }

    // GNSS on the barges and the tug: barges move between berth, mooring and departure; the tug escorts.
    {
      s.barges.forEach((b, i) => {
        if (!this.bargeAt.has(b.id)) this.bargeAt.set(b.id, bargeStart(i));
      });
      for (const b of s.barges) stepBarge(this.bargeAt.get(b.id)!, b.status, dt);
      const dep = s.barges.find((b) => b.status === 'departing');
      stepTug(this.tugAt, dep && this.bargeAt.get(dep.id), dt);
      const gnss = (type: string, id: string, m: Mover) => {
        const at = portToScene(m.x, m.z);
        const ll = sceneToLatLon(at.x, at.z);
        this.send(type, id, { position: [at.x, JETTY.waterY, at.z], speedKmh: +(m.speed * 3.6).toFixed(1), heading: Math.round(portHeading(m.yaw)), lat: +ll.lat.toFixed(7), lon: +ll.lon.toFixed(7) });
      };
      for (const b of s.barges) gnss('barge-gnss', b.id, this.bargeAt.get(b.id)!);
      gnss('tug-gnss', 'TB-01', this.tugAt);
    }

    if (due('stockpile', 4)) {
      for (const sp of s.stockpiles) {
        this.send('stockpile', sp.id, {
          name: sp.name,
          model: 'Coal Stockpile',
          zone: sp.id.startsWith('SP-P') ? 'Port Stockyard' : sp.id === 'SP-NTH' ? 'Hauling Road CHR-1' : 'CPP',
          position: [sp.center.x, sp.center.y, sp.center.z],
          radius: sp.radius,
          height: sp.height,
          tonnes: sp.tonnes,
          capacity: sp.capacity,
          hotspots: sp.hotspots.map((h) => ({ ang: h.ang, rf: h.rf, temp: h.temp })),
          daysInStorage: sp.id === 'SP-PB' ? 23 : 9,
        });
      }
    }

    if (due('plant-slow', 2)) {
      fixed('hopper', 'HP-01', 'ROM Receiving Hopper', 'Dump Hopper 150 t', 'CPP', 'Receiving', 97, {
        level: 45 + sin(t * 0.3) * 20,
        feedRate: p.romFeedTph,
        dumpsPerHour: 16,
      });
      fixed('screen', 'SC-01', 'Sizing Screens SC-01/02', 'Double-deck Banana Screens', 'CPP', 'Running', 89, { vibration: p.screenVib, feed: p.cv['CV-01'], oversize: 18, deckWear: 62 });
      fixed('cyclone', 'DMC-01', 'Dense-Medium Cyclones', 'DMC Module ×3', 'CPP', 'Running', 94, {
        mediumRd: p.dmcDensity,
        inletPressure: 118 + sin(t * 0.4) * 4,
        yield: p.yieldPct,
        magnetiteLoss: 0.42,
      });
      fixed('thickener', 'TH-01', 'Thickener TH-01', 'Ø28 m High-rate Thickener', 'CPP', 'Running', 90, { rakeTorque: p.thickenerTorque, turbidity: p.thickenerTurbidity, underflowDensity: 1.38 });
      fixed('slope-radar', 'RAD-01', 'Slope Stability Radar RAD-01', 'Real-aperture SSR', 'Open Pit', p.radarDisp > 8 ? 'ALARM — accelerating' : 'Monitoring', 98, {
        displacement: p.radarDisp,
        scanInterval: 4,
        coverage: 2.6,
        alarmUntil: p.radarAlarmUntil,
      });
      fixed('sump', 'SUMP-01', 'Pit Dewatering Sump', 'Sump + 2× diesel pumps', 'Open Pit', `${p.pumpsRunning} pumps running`, 88, { level: p.sumpLevel, pumpFlow: 640, rain24h: 18, pumpsRunning: p.pumpsRunning });
      const busy = s.coalFleet.some((v) => v.phase === 'loading');
      fixed('wheel-loader', 'WL-01', 'Wheel Loader WL-01', '20 t Wheel Loader · 5.5 m³ bucket', 'CPP Loadout · CHR-1', busy ? 'Loading tipper' : 'Waiting for truck', 92, {
        loadsToday: s.kpi.coalLoadsToday,
        haulRate: p.chrTph,
        queued: s.coalFleet.filter((v) => v.phase === 'queued').length,
        fuel: 63,
      });
      fixed('transfer-tower', 'TT-01', 'Shore Transfer Tower', 'CV-04 transfer · 2,000 t/h', 'Bunati Port', p.cv['CV-04'] > 200 ? 'Transferring' : 'Idle', 93, {
        beltLoad: p.cv['CV-04'],
        linerWear: 38,
        dustSuppression: 'On',
      });
    }

    if (due('road', 1)) {
      fixed('weighbridge', 'WB-01', 'Weighbridge WB-01', '120 t Pitless Weighbridge', 'Haul Road', 'Online', 99, {
        trucksToday: s.fleet.reduce((a, v) => a + v.cycles, 0),
        avgPayload: 90.6,
        calibration: 'Valid',
      });
      const loaded = s.coalFleet.filter((v) => v.loaded).length;
      for (const [id, name, at] of [
        ['CP-MTN', 'Pos Martani', 0.25],
        ['CP-TLK', 'Simpang Telkom', 0.55],
      ] as const) {
        fixed('checkpoint', id, `Checkpoint · ${name}`, 'Hauling road guard post · ANPR gate', 'Hauling Road CHR-1', 'Manned', 97, {
          passesToday: s.kpi.coalLoadsToday * 2 + 14,
          nearNow: s.checkpointNear(at),
          loadedEmpty: `${loaded} / ${s.coalFleet.length - loaded}`,
        });
      }
    }

    if (due('network', 1)) {
      for (const r of this.net.report()) this.send(`net-${r.type}`, r.id, r.data);
      for (const id of NET_CAMERAS) this.send('camera-net', id, this.net.attach(id));
    }

    if (due('static', 0.2)) {
      fixed('fuel-station', 'FB-01', 'Fuel Bay FB-01', 'Diesel Station 2×110 kL', 'Haul Road', 'Available', 95, { tankA: 68, tankB: 41, issuedToday: 18250 });
      fixed('tug', 'TB-01', 'Tug TB Sungai Kutai', '1,600 HP Harbour Tug', 'Bunati Port', 'Standby', 86, { bollardPull: 20, fuel: 57, seaState: 0.6 });
      fixed('jetty', 'JT-01', 'Bunati Barge Jetty', `Pile trestle ${Math.round(JETTY.length)} m + loading head`, 'Bunati Port', 'Operational', 95, {
        length: Math.round(JETTY.length),
        berthDepth: 7.5,
        tide: '+1.2',
      });
    }
  }

  private vehicle(v: TruckState, limit: number, zone: string, model: string, loader: string): Record<string, unknown> {
    return {
      model,
      zone,
      health: v.health,
      phase: v.phase,
      status: v.status,
      overspeed: this.sim.simTime < v.speedingUntil,
      position: [v.pos.x, v.pos.y, v.pos.z],
      direction: [v.dir.x, v.dir.y, v.dir.z],
      routeDistance: v.s,
      speed: v.speed,
      speedLimit: limit,
      payload: v.payload,
      capacity: model.startsWith('91') ? 91 : 30,
      loaded: v.loaded,
      bedTilt: v.bedTilt,
      fuel: v.fuel,
      engineTemp: v.engineTemp,
      lastCycle: v.lastCycle,
      cycles: v.cycles,
      fatigue: v.fatigue,
      loader,
    };
  }
}
