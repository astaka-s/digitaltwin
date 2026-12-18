import type { MappingDef, ObjectTypeDef, PackageDef, PropertyDef, RuleDef, SourceDef } from '@platform/contracts';
import { ROUTER_FIELDS, ROUTER_STREAM, teltonikaManifest } from './teltonika';

/**
 * Router health in one pass: the source, the values it adds to the router
 * kind, one pipeline (each answer onto the router registered with that
 * serial number), and alerts. What depends on a router (cameras, tablets)
 * then shows it as the cause when it goes down.
 */

export const ROUTER_SOURCE = 'router-health';
export const ROUTER_TYPE = 'cell-router';

export interface RouterKitOptions {
  settings: Record<string, unknown>;
  agentId?: string;
  /** The router kind (a device type with a serial number identifier). */
  type: string;
  rules: Record<string, boolean>;
}

const p = (id: string, label: string, type: PropertyDef['type'], o: Partial<PropertyDef> = {}): PropertyDef => ({ id, label, type, kind: 'telemetry', systemOfRecord: 'sensor', optional: true, ...o });

export const ROUTER_PROPERTIES: PropertyDef[] = [
  p('online', 'Online', 'boolean', { cardOrder: 1, optional: false }),
  p('signalDbm', 'Signal', 'number', { unit: 'dBm', cardOrder: 2, thresholds: { warn: -100, alarm: -110, direction: 'below' } }),
  p('temperatureC', 'Temperature', 'number', { unit: '°C', decimals: 1, thresholds: { warn: 65, alarm: 75 } }),
  p('operator', 'Operator', 'string'),
  p('network', 'Network', 'string'),
  p('connection', 'Connection', 'string', { cardOrder: 4 }),
  p('wanIp', 'WAN address', 'string'),
  p('uptimeH', 'Up for', 'number', { unit: 'h', decimals: 1 }),
  p('lastSeen', 'Last answer', 'timestamp'),
];

/** Field → router value. */
export const ROUTER_MAP: { path: string; property: string }[] = [
  { path: 'online', property: 'online' },
  { path: 'signalDbm', property: 'signalDbm' },
  { path: 'temperatureC', property: 'temperatureC' },
  { path: 'operator', property: 'operator' },
  { path: 'network', property: 'network' },
  { path: 'connection', property: 'connection' },
  { path: 'wanIp', property: 'wanIp' },
  { path: 'uptimeH', property: 'uptimeH' },
  { path: 'seenAt', property: 'lastSeen' },
];

const seen = '!isEmpty(lastSeen)';
export const ROUTER_RULES: (RuleDef & { blurb: string })[] = [
  { id: 'router-offline', label: 'Router offline', blurb: 'Stopped answering for 2 minutes: everything behind it loses its data path', objectType: ROUTER_TYPE, when: `${seen} && online == false`, forSeconds: 120, severity: 'critical', autoClear: true, enabled: true, message: '{id} stopped answering (last answer {lastSeen}). Everything that sends through it is cut off.' },
  { id: 'router-weak-signal', label: 'Weak mobile signal', blurb: 'Under −105 dBm for 5 minutes', objectType: ROUTER_TYPE, when: `${seen} && online && signalDbm < -105`, forSeconds: 300, severity: 'info', autoClear: true, enabled: true, message: '{id} has a weak signal ({signalDbm} dBm on {operator}). Check the antenna or move the pole.' },
  { id: 'router-hot', label: 'Router overheating', blurb: '70 °C or more for 1 minute', objectType: ROUTER_TYPE, when: `${seen} && temperatureC >= 70`, forSeconds: 60, severity: 'warning', autoClear: true, enabled: true, message: '{id} is at {temperatureC} °C. Shade the cabinet or check its fan.' },
];

/** Kinds that can be a router: devices with a serial number identifier, the package's router first. */
export function routerTypes(def: PackageDef): ObjectTypeDef[] {
  const ts = def.objectTypes.filter((t) => t.family === 'device' && t.properties.some((x) => x.identifier && /serial/i.test(x.id)));
  return [...ts.filter((t) => t.id === ROUTER_TYPE), ...ts.filter((t) => t.id !== ROUTER_TYPE && /router|gateway|modem/i.test(`${t.id} ${t.label}`))];
}

export function routerSource(opts: RouterKitOptions): SourceDef {
  const agent = !!opts.agentId;
  return {
    id: ROUTER_SOURCE,
    label: 'Router health (Teltonika MQTT)',
    connector: teltonikaManifest.id,
    runsOn: agent ? 'agent' : 'browser',
    ...(agent ? { agentId: opts.agentId } : {}),
    owner: 'Network',
    location: 'Routers on machines and poles',
    system: 'sensor',
    enabled: true,
    settings: { prefix: 'router', pollSeconds: 60, offlineAfter: 3, ...opts.settings },
    streams: [{ id: ROUTER_STREAM, label: 'Routers', description: 'One record per router each poll, by serial number.', fields: ROUTER_FIELDS }],
  };
}

export function routerMapping(opts: RouterKitOptions): MappingDef {
  return {
    id: `${ROUTER_SOURCE}-routers`,
    label: 'Router answers → routers',
    source: ROUTER_SOURCE,
    stream: ROUTER_STREAM,
    objectType: opts.type,
    key: { from: 'identity', path: 'serial' },
    mode: 'patch',
    fields: ROUTER_MAP.map((x) => ({ property: x.property, path: x.path })),
  };
}

export function routerKitBlocked(def: PackageDef, opts: RouterKitOptions): string | null {
  const url = String(opts.settings.url ?? '').trim();
  if (!url) return 'Enter the broker the routers publish to.';
  if (!opts.agentId && !/^wss?:\/\//i.test(url)) return 'In this browser the broker must be wss:// (choose a site agent for mqtt://).';
  if (opts.agentId && !/^(wss?|mqtts?):\/\//i.test(url)) return 'The broker URL starts with mqtt://, mqtts://, ws:// or wss://';
  if (!def.objectTypes.some((t) => t.id === opts.type)) return 'Choose the router kind.';
  return null;
}

/** Registered routers of the kind and whether answers can find them (their serial number). */
export function routerReadiness(def: PackageDef, type: string): { ready: { id: string; serial: string; host?: string }[]; noSerial: string[] } {
  const t = def.objectTypes.find((x) => x.id === type);
  const idProp = t?.properties.find((x) => x.identifier && /serial/i.test(x.id))?.id ?? 'serial';
  const ready: { id: string; serial: string; host?: string }[] = [];
  const noSerial: string[] = [];
  for (const o of (def.objects ?? []).filter((x) => x.type === type)) {
    const serial = String(o.attributes?.[idProp] ?? '').trim();
    const host = o.links?.find((l) => l.kind === 'installed-in')?.to;
    if (serial) ready.push({ id: o.id, serial, host });
    else noSerial.push(o.id);
  }
  return { ready, noSerial };
}

export function applyRouterKit(input: PackageDef, opts: RouterKitOptions): { def: PackageDef; changes: string[] } {
  const def: PackageDef = structuredClone(input);
  const changes: string[] = [];
  const src = routerSource(opts);
  const had = def.sources.some((s) => s.id === ROUTER_SOURCE);
  def.sources = had ? def.sources.map((s) => (s.id === ROUTER_SOURCE ? src : s)) : [...def.sources, src];
  changes.push(`${had ? 'Updated' : 'Added'} the data source “${src.label}”, asking every ${src.settings.pollSeconds} s ${opts.agentId ? `from the site agent ${opts.agentId}` : 'from the twin in the browser'}`);
  const t = def.objectTypes.find((x) => x.id === opts.type)!;
  const add = ROUTER_PROPERTIES.filter((x) => !t.properties.some((y) => y.id === x.id));
  def.objectTypes = def.objectTypes.map((x) => (x.id === opts.type ? { ...x, statusProperty: x.statusProperty ?? 'online', properties: [...x.properties, ...add] } : x));
  if (add.length) changes.push(`${t.plural} get ${add.map((x) => x.label.toLowerCase()).join(', ')}`);
  const m = routerMapping(opts);
  def.mappings = [...def.mappings.filter((x) => x.id !== m.id), m];
  changes.push(`Each answer goes onto the ${t.label.toLowerCase()} registered with that serial number; one that stops answering shows offline after ${src.settings.offlineAfter} polls, and what depends on it shows it as the cause`);
  const rules = ROUTER_RULES.map(({ blurb: _b, ...r }) => ({ ...r, objectType: opts.type, enabled: opts.rules[r.id] ?? true }));
  def.rules = [...(def.rules ?? []).filter((r) => !rules.some((x) => x.id === r.id)), ...rules];
  const on = rules.filter((r) => r.enabled);
  changes.push(on.length ? `Alerts: ${on.map((r) => r.label.replace(/^./, (c) => c.toLowerCase())).join(', ')}` : 'No alerts');
  return { def, changes };
}
