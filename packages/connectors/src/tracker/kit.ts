import type { DataPackageDef, InterfaceDef, LinkTypeDef, MappingDef, ObjectTypeDef, PackageDef, PropertyDef, RuleDef, SourceDef } from '@platform/contracts';
import { slug } from '../common';
import { TRACKER_STREAM } from './feed';

/**
 * Vehicle GPS tracker kit: a tracker in a vehicle (GPS plus OBD-II / J1939 engine
 * data) becomes a vehicle in the twin, moving on the 3D site with its engine
 * values on its card and alerts when something is wrong. Applying it changes
 * the draft only; it is reviewed and published like any other change.
 */

export type TrackerFeedKind = 'demo' | 'mqtt';

export interface TrackerDevice {
  /** Tracker IMEI (the `ident` of its messages). */
  imei: string;
  /** The vehicle's id in the twin, e.g. VH-21. */
  vehicleId: string;
  /** Demo only: the simulated vehicle whose route it drives. */
  follow?: string;
}

export interface TrackerKitOptions {
  feed: TrackerFeedKind;
  /** MQTT: url, username, password, topic. */
  settings?: Record<string, unknown>;
  /** The vehicle type the trackers are in (a type with the vehicle interface). */
  objectType: string;
  devices: TrackerDevice[];
  speedLimitKmh: number;
  /** Rule id → on. */
  rules: Record<string, boolean>;
  /** Tracker fields left out (tracker path → false). */
  skip?: Record<string, boolean>;
}

export const TRACKER_SOURCE = 'gps-trackers';
/** The source id earlier versions used; applying the kit replaces it. */
export const LEGACY_TRACKER_SOURCE = 'truck-trackers';
export const TRACKER_INTERFACE = 'gps-tracked';
export const TRACKER_TOPIC = 'trackers/+/telemetry';

const p = (id: string, label: string, type: PropertyDef['type'], o: Partial<PropertyDef> = {}): PropertyDef => ({ id, label, type, systemOfRecord: 'sensor', ...o });

/** Properties a tracker adds to a vehicle (besides position, speed, heading, fuel and coolant, which vehicles have). */
export const TRACKER_PROPERTIES: PropertyDef[] = [
  p('trackerId', 'Tracker IMEI', 'string'),
  p('ignition', 'Ignition', 'boolean'),
  p('engineRpm', 'Engine speed', 'number', { unit: 'rpm', cardOrder: 21 }),
  p('engineLoad', 'Engine load', 'number', { unit: '%', bar: { max: 100 }, cardOrder: 22 }),
  p('batteryV', 'Battery', 'number', { unit: 'V', decimals: 1, thresholds: { warn: 24.4, alarm: 23.5, direction: 'below' } }),
  p('odometerKm', 'Odometer', 'number', { unit: 'km', decimals: 1 }),
  p('gpsSatellites', 'GPS satellites', 'integer'),
  p('gpsFixAt', 'Last GPS fix', 'timestamp'),
  p('dtcCount', 'Active fault codes', 'integer', { thresholds: { warn: 1, alarm: 3 } }),
  p('dtcCodes', 'Fault codes', 'string', { cardOrder: 26 }),
];

export const TRACKER_INTERFACE_DEF: InterfaceDef = {
  id: TRACKER_INTERFACE,
  label: 'GPS tracker',
  description: 'Vehicles with a GPS tracker on their diagnostics port (OBD-II / J1939).',
  properties: TRACKER_PROPERTIES.map((x) => x.id),
};

/** The tracker itself: an object of its own, installed in a vehicle. */
export const TRACKER_DEVICE = 'gps-tracker';
export const TRACKER_DEVICE_DEF: ObjectTypeDef = {
  id: TRACKER_DEVICE,
  label: 'GPS tracker',
  plural: 'GPS trackers',
  description: 'A GPS tracker on a vehicle’s diagnostics port. Its values belong to the vehicle; the tracker itself has an IMEI, a model and a last-seen time.',
  icon: 'gps',
  category: 'Devices',
  titleTemplate: 'GPS tracker {imei}',
  kindProperty: 'model',
  properties: [
    { id: 'imei', label: 'IMEI', type: 'string', systemOfRecord: 'static' },
    { id: 'model', label: 'Model', type: 'string', systemOfRecord: 'static' },
    { id: 'installedIn', label: 'Installed in', type: 'string', systemOfRecord: 'platform' },
    { id: 'lastSeen', label: 'Last seen', type: 'timestamp', systemOfRecord: 'sensor' },
    { id: 'satellites', label: 'Satellites', type: 'integer', systemOfRecord: 'sensor' },
    { id: 'gpsFix', label: 'GPS fix', type: 'boolean', systemOfRecord: 'sensor' },
    { id: 'supplyV', label: 'Supply voltage', type: 'number', unit: 'V', decimals: 1, systemOfRecord: 'sensor' },
  ],
};
export const TRACKER_LINK: LinkTypeDef = { id: 'tracker-installed-in', label: 'Installed in', from: TRACKER_DEVICE, to: 'vehicle', cardinality: 'one-to-one', resolve: { by: 'property', property: 'installedIn' } };

/** Folders in the data browser: the tracker (a device folder) and the engine (OBD). */
export const TRACKER_PACKAGES: DataPackageDef[] = [
  { id: 'gps-tracker', label: 'GPS Tracker', description: 'GPS tracker on the diagnostics port', appliesTo: [TRACKER_INTERFACE], device: { type: TRACKER_DEVICE, installedIn: 'installedIn' }, presentWhen: 'trackerId', replaces: ['gps'], folders: [{ folder: 'Location', properties: ['position', 'lat', 'lon', 'gpsSatellites', 'gpsFixAt'] }, { folder: '', properties: ['speedKmh', 'speed', 'heading', 'direction', 'trackerId'] }] },
  { id: 'obd', label: 'OBD', description: 'Engine data from the diagnostics port, read by the tracker', appliesTo: [TRACKER_INTERFACE], presentWhen: 'trackerId', replaces: ['engine'], folders: [{ folder: '', properties: ['engineRpm', 'engineLoad', 'engineTemp', 'fuel', 'batteryV', 'odometerKm', 'ignition'] }, { folder: 'Faults', properties: ['dtcCount', 'dtcCodes'] }] },
];

/** Tracker field → vehicle property, as the wizard shows them. `path` is in the message; `via` explains a conversion. */
export const TRACKER_FIELDS: { path: string; property: string; label: string; via?: string; group: 'Location' | 'Engine' | 'Tracker' }[] = [
  { path: 'pos', property: 'position', label: 'Position on the site', via: 'site(latitude, longitude): GPS to site metres', group: 'Location' },
  { path: 'dir', property: 'direction', label: 'Direction the vehicle faces', via: 'from the heading', group: 'Location' },
  { path: 'position.latitude', property: 'lat', label: 'Latitude', group: 'Location' },
  { path: 'position.longitude', property: 'lon', label: 'Longitude', group: 'Location' },
  { path: 'position.speed', property: 'speedKmh', label: 'Speed (km/h)', group: 'Location' },
  { path: 'speedMs', property: 'speed', label: 'Speed (m/s)', via: 'km/h ÷ 3.6', group: 'Location' },
  { path: 'position.direction', property: 'heading', label: 'Heading', group: 'Location' },
  { path: 'engine.coolantTemp', property: 'engineTemp', label: 'Engine coolant', group: 'Engine' },
  { path: 'fuel.level', property: 'fuel', label: 'Fuel level', group: 'Engine' },
  { path: 'engine.ignition', property: 'ignition', label: 'Ignition', group: 'Engine' },
  { path: 'engine.rpm', property: 'engineRpm', label: 'Engine speed', group: 'Engine' },
  { path: 'engine.load', property: 'engineLoad', label: 'Engine load', group: 'Engine' },
  { path: 'dtcCount', property: 'dtcCount', label: 'Active fault codes', via: 'count of dtc', group: 'Engine' },
  { path: 'dtcText', property: 'dtcCodes', label: 'Fault codes', via: 'dtc as text', group: 'Engine' },
  { path: 'batteryV', property: 'batteryV', label: 'Battery', group: 'Engine' },
  { path: 'odometerKm', property: 'odometerKm', label: 'Odometer', group: 'Engine' },
  { path: 'ident', property: 'trackerId', label: 'Tracker IMEI', group: 'Tracker' },
  { path: 'position.satellites', property: 'gpsSatellites', label: 'GPS satellites', group: 'Tracker' },
  { path: 'timestamp', property: 'gpsFixAt', label: 'Last GPS fix', group: 'Tracker' },
  { path: 'moveState', property: 'status', label: 'Status (moving or idle)', via: 'idle under 1 km/h', group: 'Tracker' },
];

/** Rules watch only vehicles that have a tracker (the type may also hold vehicles without one). */
const tracked = '!isEmpty(trackerId)';

export function trackerRules(limit: number): (RuleDef & { blurb: string })[] {
  return [
    { id: 'trk-overspeed', label: 'Over the speed limit', blurb: `Speed above ${limit} km/h for 5 s`, objectType: TRACKER_INTERFACE, when: `${tracked} && speedKmh > ${limit}`, forSeconds: 5, severity: 'warning', autoClear: true, enabled: true, message: `{id} is doing {speedKmh} km/h (limit ${limit} km/h).` },
    { id: 'trk-overheat', label: 'Engine overheating', blurb: 'Coolant 105 °C or more for 10 s', objectType: TRACKER_INTERFACE, when: `${tracked} && engineTemp >= 105`, forSeconds: 10, severity: 'critical', autoClear: true, enabled: true, message: '{id} coolant at {engineTemp} °C ({dtcCodes}). Stop safely and let the engine idle down.' },
    { id: 'trk-fault', label: 'Engine fault code', blurb: 'The engine reports a fault code', objectType: TRACKER_INTERFACE, when: `${tracked} && dtcCount > 0`, forSeconds: 10, severity: 'warning', autoClear: true, enabled: true, message: '{id} reports {dtcCodes}. Book it in with maintenance.' },
    { id: 'trk-lowfuel', label: 'Low fuel', blurb: 'Fuel under 15 % for 30 s', objectType: TRACKER_INTERFACE, when: `${tracked} && fuel < 15`, forSeconds: 30, severity: 'info', autoClear: true, enabled: true, message: '{id} is down to {fuel} % fuel. Send it to refuel.' },
  ];
}

/** The stream id the mapping reads: the demo's, or the MQTT topic's. */
export const trackerStream = (opts: TrackerKitOptions) => (opts.feed === 'mqtt' ? slug(String(opts.settings?.topics ?? TRACKER_TOPIC)) : TRACKER_STREAM.id);

export function trackerSource(opts: TrackerKitOptions, crs?: unknown): SourceDef {
  const base = { id: TRACKER_SOURCE, owner: 'Fleet', location: 'Trackers in the vehicles', system: 'sensor' as const, enabled: true };
  if (opts.feed === 'mqtt')
    return {
      ...base,
      label: 'Vehicle GPS trackers (MQTT)',
      connector: 'mqtt',
      runsOn: 'browser',
      streams: [{ ...TRACKER_STREAM, id: trackerStream(opts), label: String(opts.settings?.topics ?? TRACKER_TOPIC) }],
      settings: { url: '', topics: TRACKER_TOPIC, subjectTopicLevel: 0, subjectField: 'ident', ...opts.settings },
    };
  return {
    ...base,
    label: 'Vehicle GPS trackers (demo)',
    connector: 'gps-tracker-demo',
    runsOn: 'browser',
    streams: [TRACKER_STREAM],
    settings: { devices: opts.devices.map((d) => d.imei).join(', '), follow: opts.devices.map((d) => d.follow ?? '').join(', '), lagSeconds: 40, faults: 1, crs: crs ? JSON.stringify(crs) : '' },
  };
}

const quote = (s: string) => JSON.stringify(s);

export function trackerMapping(opts: TrackerKitOptions): MappingDef {
  // IMEI → vehicle id, as one expression: ident == "A" ? "DT-21" : ident == "B" ? "DT-22" : ""
  const lookup = opts.devices.reduceRight((rest, d) => `ident == ${quote(d.imei)} ? ${quote(d.vehicleId)} : ${rest}`, '""');
  return {
    id: `${TRACKER_SOURCE}-telemetry`,
    label: 'Tracker messages → vehicles',
    source: TRACKER_SOURCE,
    stream: trackerStream(opts),
    objectType: opts.objectType,
    key: { from: 'field', path: 'vehicle' },
    mode: 'upsert',
    computed: [
      { path: 'vehicle', expr: lookup, description: 'Which vehicle the tracker is in (by IMEI)' },
      { path: 'pos', expr: 'site(position.latitude, position.longitude, position.altitude)', description: 'GPS to site metres' },
      { path: 'dir', expr: 'headingDir(position.direction)', description: 'Heading to the direction the 3D vehicle faces' },
      { path: 'speedMs', expr: 'position.speed / 3.6' },
      { path: 'dtcCount', expr: 'len(dtc)' },
      { path: 'dtcText', expr: 'if(len(dtc) > 0, join(dtc, ", "), "none")' },
      { path: 'moveState', expr: 'position.speed < 1 ? "idle" : "ok"' },
    ],
    checks: [
      { id: 'known-tracker', label: 'Tracker is in a known vehicle', path: 'vehicle', kind: 'expr', expr: 'value != ""', onFail: 'drop' },
      { id: 'gps-fix', label: 'GPS fix is valid (0, 0 means no fix)', path: 'pos', kind: 'required', onFail: 'skip-field' },
      { id: 'lat-fix', label: 'Latitude is a real fix', path: 'position.latitude', kind: 'expr', expr: 'value != 0', onFail: 'skip-field' },
      { id: 'lon-fix', label: 'Longitude is a real fix', path: 'position.longitude', kind: 'expr', expr: 'value != 0', onFail: 'skip-field' },
      { id: 'coolant-reading', label: 'Coolant reading is real (255 = no reading)', path: 'engine.coolantTemp', kind: 'range', min: -40, max: 150, onFail: 'skip-field' },
    ],
    fields: [
      ...TRACKER_FIELDS.filter((x) => opts.skip?.[x.path] !== false).map((x) => ({ property: x.property, path: x.path })),
      { property: 'speedLimitKmh', const: opts.speedLimitKmh },
    ],
  };
}

/** Each tracker as a device object, installed in its vehicle. */
export function trackerDeviceMapping(opts: TrackerKitOptions): MappingDef {
  const vehicle = trackerMapping(opts).computed!.find((c) => c.path === 'vehicle')!;
  return {
    id: `${TRACKER_SOURCE}-devices`,
    label: 'Tracker messages → trackers',
    source: TRACKER_SOURCE,
    stream: trackerStream(opts),
    objectType: TRACKER_DEVICE,
    key: { from: 'field', path: 'device' },
    mode: 'upsert',
    computed: [vehicle, { path: 'device', expr: 'concat("GPS-", ident)', description: 'The tracker’s object id' }],
    checks: [{ id: 'known-tracker', label: 'Tracker is in a known vehicle', path: 'vehicle', kind: 'expr', expr: 'value != ""', onFail: 'drop' }],
    fields: [
      { property: 'imei', path: 'ident' },
      { property: 'installedIn', path: 'vehicle' },
      { property: 'lastSeen', path: 'timestamp' },
      { property: 'satellites', path: 'position.satellites' },
      { property: 'gpsFix', path: 'position.valid' },
      { property: 'supplyV', path: 'batteryV' },
    ],
  };
}

/** Why the kit cannot be applied, if it cannot. */
export function trackerKitBlocked(def: PackageDef, opts: TrackerKitOptions): string | null {
  if (!def.objectTypes.some((t) => t.id === opts.objectType)) return 'Choose the kind of vehicle.';
  if (!opts.devices.length) return 'Add at least one tracker.';
  for (const d of opts.devices) {
    if (!/^[A-Za-z0-9_-]{2,40}$/.test(d.vehicleId.trim())) return `Vehicle id “${d.vehicleId}” must be 2–40 letters, digits, - or _.`;
    if (!d.imei.trim()) return `Enter the tracker IMEI for ${d.vehicleId}.`;
  }
  const dupe = opts.devices.find((d, i) => opts.devices.findIndex((x) => x.vehicleId === d.vehicleId || x.imei === d.imei) !== i);
  if (dupe) return `${dupe.vehicleId} or its IMEI is used twice.`;
  if (opts.feed === 'mqtt' && !String(opts.settings?.url ?? '').trim()) return 'Enter the broker address.';
  return null;
}

/** Adds the kit to a definition (a copy): the new definition and what changed, in plain words. */
export function applyTrackerKit(input: PackageDef, opts: TrackerKitOptions): { def: PackageDef; changes: string[] } {
  const def: PackageDef = structuredClone(input);
  const changes: string[] = [];
  const src = trackerSource(opts, def.site?.crs);
  // An earlier version's tracker source (same trackers, older id) is replaced too.
  const legacy = def.sources.some((s) => s.id === LEGACY_TRACKER_SOURCE);
  if (legacy) {
    def.sources = def.sources.filter((s) => s.id !== LEGACY_TRACKER_SOURCE);
    def.mappings = def.mappings.filter((m) => m.source !== LEGACY_TRACKER_SOURCE);
  }
  const had = legacy || def.sources.some((s) => s.id === TRACKER_SOURCE);
  def.sources = def.sources.some((s) => s.id === TRACKER_SOURCE) ? def.sources.map((s) => (s.id === TRACKER_SOURCE ? src : s)) : [...def.sources, src];
  changes.push(`${had ? 'Updated' : 'Added'} the data source “${src.label}”`);

  if (!def.interfaces.some((i) => i.id === TRACKER_INTERFACE)) def.interfaces.push(TRACKER_INTERFACE_DEF);
  const type = def.objectTypes.find((t) => t.id === opts.objectType)!;
  def.objectTypes = def.objectTypes.map((t) => {
    if (t.id !== opts.objectType) return t;
    const add = TRACKER_PROPERTIES.filter((x) => !t.properties.some((y) => y.id === x.id));
    const ifaces = t.interfaces?.includes(TRACKER_INTERFACE) ? t.interfaces : [...(t.interfaces ?? []), TRACKER_INTERFACE];
    return { ...t, interfaces: ifaces, properties: [...t.properties, ...add] };
  });
  changes.push(`${type.plural} can carry a GPS tracker: ${TRACKER_PROPERTIES.length} engine and tracker values added`);

  if (!def.objectTypes.some((t) => t.id === TRACKER_DEVICE)) def.objectTypes.push(TRACKER_DEVICE_DEF);
  if (!def.linkTypes.some((l) => l.id === TRACKER_LINK.id)) def.linkTypes.push(TRACKER_LINK);
  def.dataPackages = [...(def.dataPackages ?? []).filter((x) => !TRACKER_PACKAGES.some((y) => y.id === x.id && x.appliesTo.join() === y.appliesTo.join())), ...TRACKER_PACKAGES];
  const m = trackerMapping(opts);
  const dm = trackerDeviceMapping(opts);
  def.mappings = [...def.mappings.filter((x) => x.id !== m.id && x.id !== dm.id), m, dm];
  changes.push(`Messages update ${opts.devices.map((d) => d.vehicleId).join(', ')} (matched by tracker IMEI; GPS converted to site positions)`);
  changes.push(`Each tracker becomes a device object installed in its vehicle (IMEI, last seen, GPS fix); in the data browser: ${opts.devices[0]?.vehicleId ?? 'the vehicle'} › GPS Tracker and OBD`);

  const rules = trackerRules(opts.speedLimitKmh).map(({ blurb: _b, ...r }) => ({ ...r, enabled: opts.rules[r.id] ?? true }));
  def.rules = [...(def.rules ?? []).filter((r) => !rules.some((x) => x.id === r.id)), ...rules];
  const on = rules.filter((r) => r.enabled);
  changes.push(on.length ? `Alerts: ${on.map((r) => r.label.toLowerCase()).join(', ')}` : 'No alerts');
  return { def, changes };
}
