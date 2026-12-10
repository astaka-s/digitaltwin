import type { DataPackageDef, InterfaceDef, LinkTypeDef, ObjectTypeDef, PropertyDef, PropertyType, RuleDef } from '@platform/contracts';

/**
 * The site network: routers, switches, radios and the links between them
 * (fibre and microwave), from the device on a truck to the core router.
 *
 * Every connected thing has an `uplink`: the next hop towards the core. A
 * device's uplink is the radio or switch it is attached to; a node's uplink is
 * the link it rides; a link's uplink is the node at its upstream end. Following
 * `uplink` from anything gives its path to the core, and everything whose path
 * passes through a failed element is cut off.
 *
 *   HT-03 → RD-PIT-01 → RL-01 → SW-PIT-01 → FO-02 → R-CORE-01
 *
 * NetworkSim (bottom) is the demo's network management system: it reports
 * every element and decides which radio or switch each device is on.
 */

export const NET_CATEGORY = 'Network';
export const NET_ELEMENT = 'network-element';
export const NET_NODE = 'network-node';
export const NET_LINK = 'network-link';
export const NET_TYPES = ['router', 'switch', 'radio', 'radio-link', 'fiber-link'] as const;
export type NetType = (typeof NET_TYPES)[number];

type P = Partial<PropertyDef>;
const prop = (id: string, label: string, type: PropertyType, o: P = {}): PropertyDef => ({ id, label, type, systemOfRecord: 'sensor', ...o });
const num = (id: string, label: string, unit?: string, o: P = {}) => prop(id, label, 'number', { unit, ...o });
const str = (id: string, label: string, o: P = {}) => prop(id, label, 'string', o);

/** On every device that talks over the network (trucks, plant, cameras). */
export const NET_DEVICE_PROPS: PropertyDef[] = [
  str('uplink', 'Connected to', { description: 'The radio or switch this device is attached to' }),
  prop('netOnline', 'Online', 'boolean', { description: 'The device can reach the core network' }),
];
/** Vehicles also report their radio signal. */
export const NET_VEHICLE_PROPS: PropertyDef[] = [...NET_DEVICE_PROPS, num('netRssi', 'Radio signal', 'dBm', { thresholds: { warn: -80, alarm: -90, direction: 'below' } })];

const STATUS = prop('status', 'Status', 'enum', {
  enum: [
    { value: 'up', label: 'Up', level: 'ok' },
    { value: 'degraded', label: 'Degraded', level: 'warn' },
    { value: 'down', label: 'Down', level: 'alarm' },
    { value: 'unreachable', label: 'Unreachable (cut off upstream)', level: 'warn' },
  ],
});
const common: PropertyDef[] = [
  str('name', 'Name', { systemOfRecord: 'erp' }),
  str('model', 'Model', { systemOfRecord: 'erp' }),
  str('zone', 'Area', { systemOfRecord: 'platform' }),
  prop('position', 'Position', 'vec3', { systemOfRecord: 'static', description: 'Site coordinates (m): east, up, south' }),
  STATUS,
  num('health', 'Health', '%', { systemOfRecord: 'platform', range: { min: 0, max: 100 } }),
  str('uplink', 'Upstream', { cardOrder: 8, description: 'Next hop towards the core: the link a node rides, or the node at a link’s upstream end' }),
  str('impact', 'Cut off', { cardOrder: 9, description: 'What loses its connection while this element is down' }),
  num('behind', 'Devices behind it', '', { systemOfRecord: 'platform', cardOrder: 7, description: 'Everything whose path to the core passes through here' }),
];
const hot = { thresholds: { warn: 65, alarm: 75 } };

const netType = (o: Omit<ObjectTypeDef, 'titleTemplate' | 'kindProperty' | 'zoneProperty' | 'statusProperty' | 'healthProperty' | 'properties'> & { properties: PropertyDef[] }): ObjectTypeDef => ({
  titleTemplate: '{name}',
  kindProperty: 'model',
  zoneProperty: 'zone',
  statusProperty: 'status',
  healthProperty: 'health',
  category: NET_CATEGORY,
  ...o,
  properties: [...common, ...o.properties],
});

const nodeProps = [num('cpuPct', 'CPU', '%', { thresholds: { warn: 75, alarm: 90 }, cardOrder: 4 }), num('tempC', 'Temperature', '°C', { ...hot, cardOrder: 3 }), num('uptimeH', 'Up for', 'h', { decimals: 1 }), num('throughputMbps', 'Traffic', 'Mbit/s', { decimals: 1, cardOrder: 2 })];
const linkProps = [
  str('downlink', 'Downstream end', { systemOfRecord: 'static' }),
  num('lengthKm', 'Length', 'km', { systemOfRecord: 'static', decimals: 2 }),
  num('capacityMbps', 'Capacity', 'Mbit/s', { systemOfRecord: 'erp' }),
  num('throughputMbps', 'Traffic', 'Mbit/s', { decimals: 1 }),
  num('utilPct', 'Utilisation', '%', { decimals: 0, thresholds: { warn: 80, alarm: 92 }, bar: { max: 100 }, cardOrder: 1 }),
  num('latencyMs', 'Latency', 'ms', { decimals: 1, thresholds: { warn: 50, alarm: 120 }, cardOrder: 2 }),
  num('lossPct', 'Packet loss', '%', { decimals: 2, thresholds: { warn: 1, alarm: 5 }, cardOrder: 3 }),
];

export const NET_OBJECT_TYPES: ObjectTypeDef[] = [
  netType({
    id: 'router',
    label: 'Router',
    plural: 'Routers',
    icon: 'globe',
    description: 'Routes traffic between the site networks and the outside world. The core router is the end of every path.',
    interfaces: [NET_ELEMENT, NET_NODE],
    properties: [str('role', 'Role', { systemOfRecord: 'erp' }), ...nodeProps, num('memPct', 'Memory', '%', { thresholds: { warn: 80, alarm: 92 } })],
  }),
  netType({
    id: 'switch',
    label: 'Network switch',
    plural: 'Network switches',
    icon: 'server',
    description: 'Connects wired devices in one area (plant PLCs, cameras, offices) and powers some over the cable (PoE).',
    interfaces: [NET_ELEMENT, NET_NODE],
    properties: [...nodeProps, num('portsUp', 'Ports in use', '', { cardOrder: 1 }), num('portsTotal', 'Ports', '', { systemOfRecord: 'erp' }), num('poeW', 'Power to devices (PoE)', 'W', { decimals: 0 })],
  }),
  netType({
    id: 'radio',
    label: 'Radio',
    plural: 'Radios',
    icon: 'wave',
    description: 'A base station or access point on a mast: vehicles and remote equipment connect to it over the air.',
    interfaces: [NET_ELEMENT, NET_NODE],
    properties: [str('technology', 'Technology', { systemOfRecord: 'erp' }), num('clients', 'Connected devices', '', { cardOrder: 1 }), ...nodeProps],
  }),
  netType({
    id: 'radio-link',
    label: 'Radio link',
    plural: 'Radio links',
    icon: 'link',
    description: 'A point-to-point microwave hop between two masts. Heavy rain weakens the signal (rain fade).',
    interfaces: [NET_ELEMENT, NET_LINK],
    properties: [...linkProps, num('bandGHz', 'Band', 'GHz', { systemOfRecord: 'erp' }), num('rssiDbm', 'Signal (RSSI)', 'dBm', { decimals: 1, cardOrder: 4, thresholds: { warn: -65, alarm: -72, direction: 'below' } }), num('snrDb', 'Signal to noise', 'dB', { decimals: 1, thresholds: { warn: 20, alarm: 12, direction: 'below' } })],
  }),
  netType({
    id: 'fiber-link',
    label: 'Fibre link',
    plural: 'Fibre links',
    icon: 'flow',
    description: 'An optical fibre run in a cable trench or on poles. A cut or a dirty connector shows as low received light.',
    interfaces: [NET_ELEMENT, NET_LINK],
    properties: [...linkProps, num('txPowerDbm', 'Light sent', 'dBm', { decimals: 1 }), num('rxPowerDbm', 'Light received', 'dBm', { decimals: 1, cardOrder: 4, thresholds: { warn: -20, alarm: -24, direction: 'below' } }), num('crcErrors', 'Errors (last minute)', '')],
  }),
];

export const NET_INTERFACES: InterfaceDef[] = [
  { id: NET_ELEMENT, label: 'Network element', description: 'Anything in the site network: a node or a link.', properties: ['status', 'uplink'] },
  { id: NET_NODE, label: 'Network node', description: 'A router, switch or radio.', properties: ['tempC', 'cpuPct'] },
  { id: NET_LINK, label: 'Network link', description: 'A fibre or radio connection between two nodes.', properties: ['utilPct', 'latencyMs', 'downlink'] },
];

export const NET_LINK_TYPES: LinkTypeDef[] = [
  { id: 'net-upstream', label: 'Upstream', from: NET_ELEMENT, to: NET_ELEMENT, cardinality: 'many-to-one', resolve: { by: 'property', property: 'uplink' } },
  { id: 'device-connected-to', label: 'Connected to', from: 'equipment', to: NET_NODE, cardinality: 'many-to-one', resolve: { by: 'property', property: 'uplink' } },
  { id: 'camera-connected-to', label: 'Connected to', from: 'camera', to: NET_NODE, cardinality: 'many-to-one', resolve: { by: 'property', property: 'uplink' } },
];

export const NET_DATA_PACKAGES: DataPackageDef[] = [
  { id: 'network', label: 'Network', description: 'Connection to the site network, from the network management system', appliesTo: ['equipment', 'camera'], folders: [{ folder: '', properties: ['uplink', 'netOnline', 'netRssi'] }] },
  { id: 'net-traffic', label: 'Traffic', appliesTo: [NET_LINK], folders: [{ folder: '', properties: ['capacityMbps', 'throughputMbps', 'utilPct', 'latencyMs', 'lossPct'] }] },
  { id: 'net-radio', label: 'Radio', appliesTo: ['radio-link'], folders: [{ folder: '', properties: ['rssiDbm', 'snrDb', 'bandGHz'] }] },
  { id: 'net-optics', label: 'Optics', appliesTo: ['fiber-link'], folders: [{ folder: '', properties: ['rxPowerDbm', 'txPowerDbm', 'crcErrors'] }] },
  { id: 'net-hardware', label: 'Hardware', appliesTo: [NET_NODE], folders: [{ folder: '', properties: ['cpuPct', 'memPct', 'tempC', 'uptimeH', 'portsUp', 'portsTotal', 'poeW', 'clients', 'throughputMbps'] }] },
  { id: 'net-topology', label: 'Topology', appliesTo: [NET_ELEMENT], folders: [{ folder: '', properties: ['uplink', 'downlink', 'lengthKm', 'behind', 'impact'] }] },
];

export const NET_RULES: RuleDef[] = [
  { id: 'net-down', label: 'Network element down', objectType: NET_ELEMENT, when: "status == 'down'", forSeconds: 3, severity: 'critical', autoClear: true, enabled: true, message: '{name} is down. Cut off: {impact}.' },
  { id: 'net-rain-fade', label: 'Radio link signal weak', objectType: 'radio-link', when: "status != 'down' && rssiDbm < -68", forSeconds: 8, severity: 'warning', autoClear: true, enabled: true, message: '{name}: signal {rssiDbm} dBm, {lossPct} % of packets lost. Likely rain fade.' },
  { id: 'net-low-light', label: 'Fibre light low', objectType: 'fiber-link', when: "status != 'down' && rxPowerDbm < -22", forSeconds: 8, severity: 'warning', autoClear: true, enabled: true, message: '{name}: only {rxPowerDbm} dBm of light arriving. Check the connectors and the cable route.' },
  { id: 'net-congested', label: 'Link congested', objectType: NET_LINK, when: "status != 'down' && utilPct > 90", forSeconds: 15, severity: 'warning', autoClear: true, enabled: true, message: '{name} is {utilPct} % full, latency {latencyMs} ms. Video may stutter.' },
  { id: 'net-hot', label: 'Network equipment hot', objectType: NET_NODE, when: "status != 'down' && tempC > 70", forSeconds: 10, severity: 'warning', autoClear: true, enabled: true, message: '{name} is at {tempC} °C. Check the cabinet’s fan and air filter.' },
];

/** Stream fields, as the demo source declares them: [path, type, unit?]. */
const f = (t: ObjectTypeDef): [string, PropertyType, string?][] => t.properties.map((p) => [p.id, p.type, p.unit]);
export const NET_STREAMS = NET_OBJECT_TYPES.map((t) => ({ id: `net-${t.id}`, label: `Network management · ${t.plural.toLowerCase()}`, rateHz: 1, objectType: t.id, fields: f(t) }));

// ───────────────────────── the demo network ─────────────────────────

interface NodeSpec {
  id: string;
  type: 'router' | 'switch' | 'radio';
  name: string;
  model: string;
  zone: string;
  at: [number, number];
  uplink?: string;
  role?: string;
  technology?: string;
  portsTotal?: number;
  /** Radio coverage for vehicles, metres. */
  reach?: number;
}
interface LinkSpec {
  id: string;
  type: 'radio-link' | 'fiber-link';
  name: string;
  model: string;
  from: string;
  to: string;
  capacityMbps: number;
  bandGHz?: number;
}

/** Positions in site metres (x east, z south). */
const NODES: NodeSpec[] = [
  { id: 'R-CORE-01', type: 'router', name: 'Core router', model: 'Cisco-class core router (demo)', zone: 'Site office', at: [2230, 1540], role: 'Core · internet and corporate WAN' },
  { id: 'SW-PLANT-01', type: 'switch', name: 'Plant switch', model: 'Industrial 24-port switch', zone: 'CPP', at: [2380, 1640], uplink: 'FO-01', portsTotal: 24 },
  { id: 'SW-PIT-01', type: 'switch', name: 'Pit office switch', model: 'Industrial 16-port switch', zone: 'Open Pit', at: [1250, 1220], uplink: 'FO-02', portsTotal: 16 },
  { id: 'RD-PIT-01', type: 'radio', name: 'Pit LTE tower', model: 'Private LTE base station', zone: 'Open Pit', at: [1350, 150], uplink: 'RL-01', technology: 'Private LTE (band 40)', reach: 2600 },
  { id: 'RD-HAUL-01', type: 'radio', name: 'Haul road radio', model: 'Wi-Fi mesh node', zone: 'Haul Road HR-1', at: [1750, 1450], uplink: 'FO-03', technology: 'Wi-Fi mesh (5 GHz)', reach: 1400 },
  { id: 'RD-CHR-01', type: 'radio', name: 'Simpang Telkom relay', model: 'Microwave relay + LTE', zone: 'Hauling Road CHR-1', at: [2260, 7470], uplink: 'RL-02', technology: 'Private LTE + microwave relay', reach: 5200 },
  { id: 'SW-PORT-01', type: 'switch', name: 'Port switch', model: 'Industrial 24-port switch', zone: 'Bunati Port', at: [2190, 13080], uplink: 'RL-03', portsTotal: 24 },
  { id: 'RD-PORT-01', type: 'radio', name: 'Port access point', model: 'Wi-Fi mesh node', zone: 'River Jetty', at: [2400, 13440], uplink: 'FO-04', technology: 'Wi-Fi mesh (5 GHz)', reach: 1800 },
];
const LINKS: LinkSpec[] = [
  { id: 'FO-01', type: 'fiber-link', name: 'Fibre: plant to core', model: 'Single-mode, 12 core', from: 'SW-PLANT-01', to: 'R-CORE-01', capacityMbps: 10000 },
  { id: 'FO-02', type: 'fiber-link', name: 'Fibre: pit office to core', model: 'Single-mode, 12 core, buried', from: 'SW-PIT-01', to: 'R-CORE-01', capacityMbps: 10000 },
  { id: 'FO-03', type: 'fiber-link', name: 'Fibre: haul road radio', model: 'Single-mode, 6 core, on poles', from: 'RD-HAUL-01', to: 'R-CORE-01', capacityMbps: 1000 },
  { id: 'FO-04', type: 'fiber-link', name: 'Fibre: port access point', model: 'Single-mode, 6 core', from: 'RD-PORT-01', to: 'SW-PORT-01', capacityMbps: 1000 },
  { id: 'RL-01', type: 'radio-link', name: 'Microwave: pit tower to pit office', model: 'Licensed microwave 23 GHz', from: 'RD-PIT-01', to: 'SW-PIT-01', capacityMbps: 600, bandGHz: 23 },
  { id: 'RL-02', type: 'radio-link', name: 'Microwave: Simpang Telkom to core', model: 'Licensed microwave 11 GHz', from: 'RD-CHR-01', to: 'R-CORE-01', capacityMbps: 400, bandGHz: 11 },
  { id: 'RL-03', type: 'radio-link', name: 'Microwave: port to Simpang Telkom', model: 'Licensed microwave 11 GHz', from: 'SW-PORT-01', to: 'RD-CHR-01', capacityMbps: 400, bandGHz: 11 },
];

/** Fixed devices and cameras: which radio or switch each one is wired or paired to. Vehicles roam. */
const ATTACHED: Record<string, string> = {
  'EX-01': 'RD-PIT-01', 'EX-02': 'RD-PIT-01', 'RAD-01': 'RD-PIT-01', 'SUMP-01': 'RD-PIT-01', 'CAM-01': 'RD-PIT-01', 'CAM-02': 'RD-PIT-01',
  'CAM-03': 'SW-PIT-01',
  'CR-01': 'SW-PLANT-01', 'HP-01': 'SW-PLANT-01', 'SC-01': 'SW-PLANT-01', 'DMC-01': 'SW-PLANT-01', 'TH-01': 'SW-PLANT-01', 'CV-01': 'SW-PLANT-01', 'CV-02': 'SW-PLANT-01', 'CV-03': 'SW-PLANT-01',
  'WL-01': 'SW-PLANT-01', 'WB-01': 'SW-PLANT-01', 'FB-01': 'SW-PLANT-01', 'CAM-04': 'SW-PLANT-01', 'CAM-05': 'SW-PLANT-01', 'CAM-06': 'SW-PLANT-01', 'CAM-07': 'SW-PLANT-01',
  'CP-MTN': 'RD-HAUL-01', 'CP-TLK': 'RD-CHR-01',
  'CV-04': 'SW-PORT-01', 'SL-01': 'SW-PORT-01', 'TT-01': 'SW-PORT-01', 'JT-01': 'SW-PORT-01', 'CAM-08': 'SW-PORT-01', 'TB-01': 'RD-PORT-01',
};
export const NET_CAMERAS = Object.keys(ATTACHED).filter((k) => k.startsWith('CAM-'));

const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const r1 = (x: number) => Math.round(x * 10) / 10;

/** One incident in the demo's 10-minute cycle. */
interface Incident {
  at: number;
  len: number;
  what: string;
}
const CYCLE = 600;
const INCIDENTS: Incident[] = [
  { at: 60, len: 110, what: 'rain-fade' }, // RL-03 weakens, drops for 30 s, recovers
  { at: 250, len: 70, what: 'fibre-cut' }, // FO-02 cut near the pit office: the pit goes dark
  { at: 400, len: 120, what: 'hot-switch' }, // plant switch fan failure, and RL-02 congested by camera uploads
];

export interface NetRecord {
  type: NetType;
  id: string;
  data: Record<string, unknown>;
}

export class NetworkSim {
  t = 0;
  private status = new Map<string, 'up' | 'degraded' | 'down'>();
  private reachable = new Map<string, boolean>();
  private uplinkOf = new Map<string, string>();
  /** Devices attached in the last report, by access node. */
  private attached = new Map<string, string>();
  private rssi = new Map<string, number>();

  constructor(private heightAt: (x: number, z: number) => number = () => 0) {
    for (const n of NODES) if (n.uplink) this.uplinkOf.set(n.id, n.uplink);
    for (const l of LINKS) this.uplinkOf.set(l.id, l.to);
    this.evaluate();
  }

  static readonly nodes = NODES;
  static readonly links = LINKS;

  /** Phase of an incident: 0..1 while it runs, else -1. */
  private phase(what: string) {
    const i = INCIDENTS.find((x) => x.what === what)!;
    const c = this.t % CYCLE;
    return c >= i.at && c < i.at + i.len ? (c - i.at) / i.len : -1;
  }

  step(dt: number) {
    this.t += dt;
    this.evaluate();
  }

  private evaluate() {
    const fade = this.phase('rain-fade');
    const cut = this.phase('fibre-cut');
    for (const x of [...NODES, ...LINKS]) this.status.set(x.id, 'up');
    if (fade >= 0) this.status.set('RL-03', fade > 0.35 && fade < 0.65 ? 'down' : 'degraded');
    if (cut >= 0) this.status.set('FO-02', 'down');
    if (this.phase('hot-switch') >= 0) (this.status.set('SW-PLANT-01', 'degraded'), this.status.set('RL-02', 'degraded'));
    this.reachable.clear();
    for (const x of [...NODES, ...LINKS]) this.reachable.set(x.id, this.path(x.id).every((h) => this.status.get(h) !== 'down'));
  }

  /** The hops from an element up to the core (itself included). */
  path(id: string): string[] {
    const out: string[] = [];
    for (let at: string | undefined = id; at && out.length < 20; at = this.uplinkOf.get(at)) out.push(at);
    return out;
  }

  /** The access node a device is on, whether it is online, and (for vehicles) its signal. */
  attach(id: string, pos?: readonly number[]): { uplink: string; netOnline: boolean; netRssi?: number } {
    let uplink = ATTACHED[id];
    let netRssi: number | undefined;
    if (!uplink && pos) {
      // Vehicles: the strongest radio in reach (a reachable one first).
      let best: { id: string; d: number } | null = null;
      for (const n of NODES) {
        if (n.type !== 'radio' || !n.reach) continue;
        const d = dist(n.at, [pos[0], pos[2]]);
        const score = d / n.reach + (this.reachable.get(n.id) ? 0 : 1);
        if (d < n.reach * 1.2 && (!best || score < best.d)) best = { id: n.id, d: score };
      }
      uplink = best?.id ?? '';
      if (best) {
        const n = NODES.find((x) => x.id === best!.id)!;
        const d = Math.max(60, dist(n.at, [pos[0], pos[2]]));
        const noise = Math.sin(this.t * 0.7 + id.length * 3 + d) * 2;
        netRssi = r1(Math.max(-100, -48 - 22 * Math.log10(d / 60) + noise));
        this.rssi.set(id, netRssi);
      }
    }
    if (!uplink) return { uplink: '', netOnline: false, ...(pos ? { netRssi: -110 } : {}) };
    this.attached.set(id, uplink);
    const netOnline = !!this.reachable.get(uplink) && this.status.get(uplink) !== 'down' && (netRssi === undefined || netRssi > -95);
    return { uplink, netOnline, ...(netRssi !== undefined ? { netRssi } : {}) };
  }

  /** Everything (elements and devices) whose path passes through an element. */
  private behind(id: string): string[] {
    const out: string[] = [];
    for (const x of [...NODES, ...LINKS]) if (x.id !== id && this.path(x.id).includes(id)) out.push(x.id);
    const nodesBehind = new Set([id, ...out]);
    for (const [dev, up] of this.attached) if (nodesBehind.has(up)) out.push(dev);
    return out;
  }

  private impact(id: string): string {
    if (this.status.get(id) !== 'down') return '';
    const b = this.behind(id);
    const net = b.filter((x) => this.uplinkOf.has(x) && !x.startsWith('FO-') && !x.startsWith('RL-'));
    const devices = b.length - b.filter((x) => this.uplinkOf.has(x)).length;
    return [...net, ...(devices ? [`${devices} device${devices === 1 ? '' : 's'}`] : [])].join(', ') || 'nothing';
  }

  private statusOf(id: string) {
    const s = this.status.get(id)!;
    return s === 'down' ? 'down' : !this.reachable.get(id) ? 'unreachable' : s;
  }

  /** One report per element, like a network management system's poll. */
  report(): NetRecord[] {
    const t = this.t;
    const w = (k: number) => Math.sin(t * 0.05 + k);
    const at = (p: [number, number]) => [p[0], this.heightAt(p[0], p[1]), p[1]];
    const out: NetRecord[] = [];
    const clients = new Map<string, number>();
    for (const up of this.attached.values()) clients.set(up, (clients.get(up) ?? 0) + 1);
    const hot = this.phase('hot-switch');
    NODES.forEach((n, i) => {
      const status = this.statusOf(n.id);
      const seen = status !== 'unreachable';
      const base = { name: n.name, model: n.model, zone: n.zone, position: at(n.at), status, uplink: n.uplink ?? '', impact: this.impact(n.id), behind: this.behind(n.id).length, health: status === 'up' ? 96 - i : status === 'degraded' ? 70 : 20 };
      // An unreachable node cannot report its own readings: only what the network knows.
      if (!seen) return out.push({ type: n.type, id: n.id, data: base });
      const tempC = r1(n.id === 'SW-PLANT-01' && hot >= 0 ? 52 + Math.min(1, hot * 2.5) * 26 : 41 + i * 1.5 + w(i) * 2);
      const traffic = r1((clients.get(n.id) ?? 2) * 3.2 + 40 * (n.type === 'router' ? 4 : 1) + w(i + 2) * 6);
      const d: Record<string, unknown> = { ...base, cpuPct: r1(18 + i * 3 + w(i + 1) * 6 + (n.id === 'SW-PLANT-01' && hot >= 0 ? 30 : 0)), tempC, uptimeH: r1(1200 + i * 211 + t / 3600), throughputMbps: traffic };
      if (n.type === 'router') Object.assign(d, { role: n.role, memPct: r1(46 + w(7) * 4) });
      if (n.type === 'switch') Object.assign(d, { portsTotal: n.portsTotal, portsUp: Math.min(n.portsTotal ?? 24, 4 + (clients.get(n.id) ?? 0)), poeW: Math.round(60 + (clients.get(n.id) ?? 0) * 9) });
      if (n.type === 'radio') Object.assign(d, { technology: n.technology, clients: clients.get(n.id) ?? 0 });
      out.push({ type: n.type, id: n.id, data: d });
    });
    LINKS.forEach((l, i) => {
      const status = this.statusOf(l.id);
      const a = NODES.find((n) => n.id === l.from)!.at;
      const b = NODES.find((n) => n.id === l.to)!.at;
      const lengthKm = Math.round(dist(a, b) / 10) / 100;
      const base = { name: l.name, model: l.model, zone: NODES.find((n) => n.id === l.from)!.zone, position: at([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]), status, uplink: l.to, downlink: l.from, lengthKm, capacityMbps: l.capacityMbps, impact: this.impact(l.id), behind: this.behind(l.id).length, health: status === 'up' ? 95 : status === 'degraded' ? 65 : 15 };
      if (status === 'unreachable') return out.push({ type: l.type, id: l.id, data: base });
      const down = status === 'down';
      const congested = l.id === 'RL-02' && hot >= 0;
      const utilPct = down ? 0 : congested ? r1(93 + w(i) * 3) : r1(22 + i * 6 + w(i) * 8);
      const d: Record<string, unknown> = {
        ...base,
        utilPct,
        throughputMbps: r1((utilPct / 100) * l.capacityMbps),
        latencyMs: down ? null : r1(l.type === 'fiber-link' ? 0.4 + lengthKm * 0.01 : 2.5 + lengthKm * 0.3 + (congested ? 130 + w(i) * 20 : 0)),
        lossPct: down ? 100 : 0,
      };
      if (l.type === 'radio-link') {
        const fade = l.id === 'RL-03' ? this.phase('rain-fade') : -1;
        const dip = fade >= 0 ? Math.sin(fade * Math.PI) * 38 : 0;
        const rssi = r1(-46 - lengthKm * 1.2 + w(i) * 1.5 - dip);
        Object.assign(d, { bandGHz: l.bandGHz, rssiDbm: down ? null : rssi, snrDb: down ? null : r1(Math.max(0, 38 + (rssi + 52))), lossPct: down ? 100 : r1(Math.max(0, (-64 - rssi) * 0.9)) });
      } else {
        const tx = -1.5;
        const rx = r1(tx - lengthKm * 0.35 - 2.2 + w(i) * 0.2);
        Object.assign(d, { txPowerDbm: tx, rxPowerDbm: down ? -40 : rx, crcErrors: down ? 0 : Math.max(0, Math.round(w(i + 5) * 2)) });
      }
      out.push({ type: l.type, id: l.id, data: d });
    });
    return out;
  }
}
