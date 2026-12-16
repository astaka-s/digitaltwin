import type { DataPackageDef, InterfaceDef, LinkTypeDef, MappingDef, ObjectTypeDef, PackageDef, PropertyDef, RuleDef, SourceDef } from '@platform/contracts';
import { DMS_STREAMS, DRIVER_STATES } from './feed';

/**
 * Driver behaviour monitoring kit: everything a new in-cab system needs, in
 * the order data flows. A source (the demo feed, an MQTT gateway or a webhook
 * from the vendor's cloud), the in-cab properties on the chosen vehicle types
 * plus an Operator type, the mappings with their quality checks, and the
 * rules that open alerts. Applying it changes the draft only; it is reviewed
 * and published like any other change, and everything stays editable.
 */

export type DmsFeedKind = 'demo' | 'mqtt' | 'webhook';

export interface DmsKitOptions {
  feed: DmsFeedKind;
  /** Connection settings for MQTT (url, username, password) or the webhook (secret). */
  settings?: Record<string, unknown>;
  /** Twin types that carry an in-cab unit. */
  objectTypes: string[];
  /** Demo feed: types read over OBD-II (road vehicles); the others over J1939. */
  obdTypes?: string[];
  /** Rule id → on/off and severity (defaults from DMS_RULES). */
  rules?: Record<string, { enabled: boolean; severity?: RuleDef['severity'] }>;
  /** Detections under this confidence are dropped as likely false alarms (0–1). */
  minConfidence?: number;
}

export const DMS_INTERFACE = 'in-cab-monitored';
export const OPERATOR_TYPE = 'operator';
export const DMS_SOURCE = 'driver-monitoring';

const sensor = (o: Partial<PropertyDef> = {}): Partial<PropertyDef> => ({ systemOfRecord: 'sensor', ...o });
const p = (id: string, label: string, type: PropertyDef['type'], o: Partial<PropertyDef> = {}): PropertyDef => ({ id, label, type, ...sensor(o) });

/** In-cab camera properties, then engine properties, as they appear on a vehicle. */
export const DMS_PROPERTIES: { group: 'Driver (in-cab camera)' | 'Engine (OBD-II / J1939)'; props: PropertyDef[] }[] = [
  {
    group: 'Driver (in-cab camera)',
    props: [
      p('driverName', 'Driver', 'string', { cardOrder: 20 }),
      p('driverId', 'Driver id', 'string'),
      p('driverState', 'Driver state', 'enum', { enum: DRIVER_STATES.map((s) => ({ value: s.value, label: s.label, level: s.level })), cardOrder: 21 }),
      p('seatbelt', 'Seatbelt', 'boolean', { cardOrder: 22 }),
      p('perclos', 'Eyes closed (PERCLOS)', 'number', { unit: '%', decimals: 0, thresholds: { warn: 15, alarm: 30 }, bar: { max: 100 } }),
      p('dmsCameraOk', 'In-cab camera working', 'boolean'),
      p('lastDmsEvent', 'Last in-cab event', 'string', { cardOrder: 23 }),
      p('lastDmsEventAt', 'Last in-cab event at', 'timestamp'),
      p('lastDmsConfidence', 'Last event confidence', 'number', { decimals: 2 }),
    ],
  },
  {
    group: 'Engine (OBD-II / J1939)',
    props: [
      p('obdProtocol', 'Diagnostics protocol', 'string'),
      p('obdSpeed', 'Speed (engine data)', 'number', { unit: 'km/h', decimals: 1 }),
      p('engineRpm', 'Engine speed', 'number', { unit: 'rpm', decimals: 0 }),
      p('engineLoad', 'Engine load', 'number', { unit: '%', decimals: 0, thresholds: { warn: 92, alarm: 98 }, bar: { max: 100 }, cardOrder: 24 }),
      p('coolantTemp', 'Coolant temp (engine data)', 'number', { unit: '°C', decimals: 1, thresholds: { warn: 100, alarm: 105 }, cardOrder: 25 }),
      p('oilTemp', 'Oil temp', 'number', { unit: '°C', decimals: 1, thresholds: { warn: 115, alarm: 125 } }),
      p('oilPressure', 'Oil pressure', 'number', { unit: 'kPa', decimals: 0, thresholds: { warn: 200, alarm: 150, direction: 'below' } }),
      p('fuelRate', 'Fuel rate', 'number', { unit: 'L/h', decimals: 1 }),
      p('batteryV', 'Battery', 'number', { unit: 'V', decimals: 1, thresholds: { warn: 24.4, alarm: 23.5, direction: 'below' } }),
      p('mil', 'Check-engine lamp', 'boolean'),
      p('dtcCount', 'Active fault codes', 'integer', { thresholds: { warn: 1, alarm: 3 } }),
      p('dtcCodes', 'Fault codes', 'string', { cardOrder: 26 }),
    ],
  },
];
const ALL_PROPS = DMS_PROPERTIES.flatMap((g) => g.props);

export const DMS_INTERFACE_DEF: InterfaceDef = {
  id: DMS_INTERFACE,
  label: 'In-cab monitoring',
  description: 'Vehicles and machines with a driver-facing camera and an engine diagnostics link.',
  properties: ALL_PROPS.map((x) => x.id),
};

export const OPERATOR_TYPE_DEF: ObjectTypeDef = {
  id: OPERATOR_TYPE,
  label: 'Operator',
  plural: 'Operators',
  description: 'A driver or machine operator: shift, the vehicle they drive, unsafe events and fatigue.',
  icon: 'user',
  category: 'People',
  titleTemplate: '{name}',
  kindProperty: 'crewLabel',
  statusProperty: 'fatigueLevel',
  render3d: { kind: 'none' },
  properties: [
    p('name', 'Name', 'string', { systemOfRecord: 'person' }),
    p('employeeId', 'Employee id', 'string', { systemOfRecord: 'person' }),
    p('crew', 'Crew', 'string', { systemOfRecord: 'person' }),
    p('crewLabel', 'Crew', 'string', { systemOfRecord: 'platform' }),
    p('vehicleId', 'Vehicle', 'string', { cardOrder: 1 }),
    p('onShift', 'On shift', 'boolean'),
    p('shiftStart', 'Shift started', 'timestamp'),
    p('hoursOnShift', 'Hours on shift', 'number', { unit: 'h', decimals: 1, thresholds: { warn: 10, alarm: 11.5 }, cardOrder: 2 }),
    p('fatigueScore', 'Fatigue score', 'number', { decimals: 0, thresholds: { warn: 60, alarm: 75 }, bar: { max: 100 }, cardOrder: 3 }),
    p('fatigueLevel', 'Fatigue', 'enum', {
      systemOfRecord: 'platform',
      enum: [
        { value: 'fit', label: 'Fit to drive', level: 'ok' },
        { value: 'tired', label: 'Tired: watch', level: 'warn' },
        { value: 'rest', label: 'Needs a rest', level: 'alarm' },
      ],
    }),
    p('eventsToday', 'Unsafe events today', 'integer', { thresholds: { warn: 4, alarm: 8 }, cardOrder: 4 }),
    p('lastEvent', 'Last event', 'string', { cardOrder: 5 }),
    p('lastEventAt', 'Last event at', 'timestamp'),
  ],
};

export const DMS_LINK: LinkTypeDef = { id: 'driven-by', label: 'Driven by', from: DMS_INTERFACE, to: OPERATOR_TYPE, cardinality: 'many-to-one', resolve: { by: 'property', property: 'driverId' } };

const moving = 'coalesce(speedKmh, obdSpeed, 0) > 5';
/** The rules, as they come; each can be switched off or given another severity. */
/** Folders in the data browser: the in-cab camera, the driver, and the engine (OBD-II / J1939). */
export const DMS_PACKAGES: DataPackageDef[] = [
  { id: 'driver-camera', label: 'Driver Camera', description: 'Driver-facing camera with in-cab analytics', appliesTo: [DMS_INTERFACE], presentWhen: 'driverState', folders: [{ folder: '', properties: ['driverState', 'seatbelt', 'perclos', 'dmsCameraOk'] }, { folder: 'Last event', properties: ['lastDmsEvent', 'lastDmsEventAt', 'lastDmsConfidence'] }] },
  { id: 'operator', label: 'Operator', appliesTo: [DMS_INTERFACE], presentWhen: 'driverId', folders: [{ folder: '', properties: ['driverName', 'driverId'] }] },
  { id: 'obd', label: 'OBD', description: 'Engine data from the diagnostics port (OBD-II / J1939)', appliesTo: [DMS_INTERFACE], presentWhen: 'obdProtocol', folders: [{ folder: '', properties: ['engineRpm', 'engineLoad', 'coolantTemp', 'oilTemp', 'oilPressure', 'fuelRate', 'batteryV'] }, { folder: 'Faults', properties: ['mil', 'dtcCount', 'dtcCodes'] }, { folder: 'Link', properties: ['obdProtocol', 'obdSpeed'] }] },
];

export const DMS_RULES: RuleDef[] = [
  { id: 'dms-sleeping', label: 'Driver eyes closed', objectType: DMS_INTERFACE, when: 'driverState == "sleeping"', severity: 'critical', autoClear: true, enabled: true, message: '{driverName} has their eyes closed in {id} at {speedKmh} km/h (PERCLOS {perclos}%). Call the driver on the radio now.' },
  { id: 'dms-drowsy', label: 'Driver drowsy', objectType: DMS_INTERFACE, when: 'driverState == "drowsy" || perclos >= 30', forSeconds: 2, severity: 'warning', autoClear: true, enabled: true, message: '{driverName} in {id} shows drowsiness (eyes closed {perclos}% of the time).' },
  { id: 'dms-phone', label: 'Phone while driving', objectType: DMS_INTERFACE, when: `driverState == "phone" && ${moving}`, forSeconds: 2, severity: 'warning', autoClear: true, enabled: true, message: '{driverName} is using a phone in {id} at {speedKmh} km/h.' },
  { id: 'dms-distracted', label: 'Driver looking away', objectType: DMS_INTERFACE, when: `driverState == "distracted" && ${moving}`, forSeconds: 3, severity: 'warning', autoClear: true, enabled: true, message: '{driverName} in {id} has looked away from the road for over 3 s.' },
  { id: 'dms-smoking', label: 'Smoking in the cab', objectType: DMS_INTERFACE, when: 'driverState == "smoking"', forSeconds: 5, severity: 'warning', autoClear: true, enabled: true, message: '{driverName} is smoking in {id}.' },
  { id: 'dms-seatbelt', label: 'No seatbelt', objectType: DMS_INTERFACE, when: `seatbelt == false && ${moving}`, forSeconds: 8, severity: 'warning', autoClear: true, enabled: true, message: '{driverName} is driving {id} without a seatbelt.' },
  { id: 'dms-camera', label: 'In-cab camera blocked', objectType: DMS_INTERFACE, when: 'dmsCameraOk == false', forSeconds: 30, severity: 'info', autoClear: true, enabled: true, message: 'The driver camera in {id} sees nothing: covered or dirty.' },
  { id: 'obd-overheat', label: 'Engine overheating', objectType: DMS_INTERFACE, when: 'coolantTemp >= 105', forSeconds: 10, severity: 'critical', autoClear: true, enabled: true, message: '{id} coolant at {coolantTemp} °C ({dtcCodes}). Stop safely and let the engine idle down.' },
  { id: 'obd-oil-pressure', label: 'Low oil pressure', objectType: DMS_INTERFACE, when: 'oilPressure < 150 && engineRpm > 600', forSeconds: 5, severity: 'critical', autoClear: true, enabled: true, message: '{id} oil pressure {oilPressure} kPa at {engineRpm} rpm. Shut down.' },
  { id: 'obd-fault', label: 'Engine fault code', objectType: DMS_INTERFACE, when: 'mil == true', forSeconds: 10, severity: 'warning', autoClear: true, enabled: true, message: '{id} reports {dtcCodes}. Book it in with maintenance.' },
  { id: 'operator-fatigue', label: 'Operator needs a rest', objectType: OPERATOR_TYPE, when: 'fatigueScore >= 75 && onShift == true', severity: 'warning', autoClear: true, enabled: true, message: '{name} ({vehicleId}) has a fatigue score of {fatigueScore} after {hoursOnShift} h. Arrange a rest break.' },
];

/** What goes where: stream → twin type, the key, and fields. */
function mappings(src: string, minConfidence: number): MappingDef[] {
  const m = (stream: string, objectType: string, key: string, mode: MappingDef['mode'], fields: [string, string][], extra: Partial<MappingDef> = {}): MappingDef => ({
    id: `${src}-${stream}`,
    source: src,
    stream,
    objectType,
    key: { from: 'field', path: key },
    mode,
    fields: fields.map(([property, path]) => ({ property, path })),
    ...extra,
  });
  return [
    m('dms-state', DMS_INTERFACE, 'vehicleId', 'patch', [
      ['driverId', 'driverId'],
      ['driverName', 'driverName'],
      ['driverState', 'state'],
      ['seatbelt', 'seatbelt'],
      ['perclos', 'perclos'],
      ['dmsCameraOk', 'cameraOk'],
    ], { label: 'Driver state → vehicles', checks: [{ id: 'state-known', label: 'Known driver state', path: 'state', kind: 'allowed', values: DRIVER_STATES.map((s) => s.value), onFail: 'skip-field' }] }),
    m('dms-events', DMS_INTERFACE, 'vehicleId', 'patch', [
      ['lastDmsEvent', 'label'],
      ['lastDmsEventAt', 'at'],
      ['lastDmsConfidence', 'confidence'],
    ], {
      label: 'In-cab events → vehicles',
      checks: [{ id: 'confident', label: `Confidence at least ${Math.round(minConfidence * 100)}% (lower: likely false alarm)`, path: 'confidence', kind: 'range', min: minConfidence, max: 1, onFail: 'drop' }],
    }),
    m('obd-telemetry', DMS_INTERFACE, 'vehicleId', 'patch', [
      ['obdProtocol', 'protocol'],
      ['obdSpeed', 'speedKmh'],
      ['engineRpm', 'rpm'],
      ['engineLoad', 'engineLoadPct'],
      ['coolantTemp', 'coolantTempC'],
      ['oilTemp', 'oilTempC'],
      ['oilPressure', 'oilPressureKpa'],
      ['fuelRate', 'fuelRateLph'],
      ['batteryV', 'batteryV'],
      ['mil', 'mil'],
      ['dtcCount', 'dtcCount'],
      ['dtcCodes', 'dtcText'],
    ], {
      label: 'Engine data → vehicles',
      computed: [
        { path: 'dtcCount', expr: 'len(dtc)', description: 'How many fault codes are active' },
        { path: 'dtcText', expr: 'if(len(dtc) > 0, join(dtc, ", "), "none")', description: 'Fault codes as text' },
      ],
      checks: [{ id: 'coolant-reading', label: 'Coolant reading is real (255 = no reading)', path: 'coolantTempC', kind: 'range', min: -40, max: 150, onFail: 'skip-field' }],
    }),
    m('dms-drivers', OPERATOR_TYPE, 'driverId', 'upsert', [
      ['name', 'name'],
      ['employeeId', 'employeeId'],
      ['crew', 'crew'],
      ['crewLabel', 'crewLabel'],
      ['vehicleId', 'vehicleId'],
      ['onShift', 'onShift'],
      ['shiftStart', 'shiftStart'],
      ['hoursOnShift', 'hoursOnShift'],
      ['fatigueScore', 'fatigueScore'],
      ['fatigueLevel', 'fatigueLevel'],
      ['eventsToday', 'eventsToday'],
      ['lastEvent', 'lastEvent'],
      ['lastEventAt', 'lastEventAt'],
    ], {
      label: 'Roster → operators',
      computed: [
        { path: 'crewLabel', expr: 'concat("Operator · crew ", crew)' },
        { path: 'fatigueLevel', expr: 'fatigueScore >= 75 ? "rest" : fatigueScore >= 60 ? "tired" : "fit"' },
      ],
      checks: [{ id: 'fatigue-range', label: 'Fatigue score 0–100', path: 'fatigueScore', kind: 'range', min: 0, max: 100, onFail: 'skip-field' }],
    }),
  ];
}

export function dmsSource(id: string, opts: DmsKitOptions): SourceDef {
  const base = { id, streams: DMS_STREAMS, owner: 'HSE · fleet safety', location: 'In-cab units on the fleet', system: 'sensor' as const, enabled: true };
  if (opts.feed === 'mqtt')
    return {
      ...base,
      label: 'Driver monitoring (MQTT gateway)',
      connector: 'mqtt',
      runsOn: 'browser',
      // Topic filters are named so each becomes the stream the mappings expect.
      settings: { url: '', topics: 'dms/state, dms/events, obd/telemetry, dms/drivers', subjectTopicLevel: 0, subjectField: 'vehicleId', ...opts.settings },
    };
  if (opts.feed === 'webhook') return { ...base, label: 'Driver monitoring (vendor webhook)', connector: 'webhook', runsOn: 'cloud', settings: { subjectField: 'vehicleId', ...opts.settings } };
  return { ...base, label: 'Driver monitoring (demo feed)', connector: 'dms-demo', runsOn: 'browser', settings: { objectTypes: opts.objectTypes.join(', '), obdTypes: (opts.obdTypes ?? []).join(', '), eventsPerHour: 8, faults: 1, standInUnits: 6, ...opts.settings } };
}

/** Why the kit cannot be applied, if it cannot. */
export function dmsKitBlocked(def: PackageDef, opts: DmsKitOptions): string | null {
  if (!opts.objectTypes.length) return 'Choose at least one vehicle type with an in-cab unit.';
  const missing = opts.objectTypes.filter((t) => !def.objectTypes.some((x) => x.id === t));
  if (missing.length) return `Unknown twin types: ${missing.join(', ')}`;
  const clash = def.objectTypes.find((t) => t.id === OPERATOR_TYPE && t.properties.some((x) => x.id === 'name') === false);
  if (clash) return 'There is already an "operator" type that is not a person.';
  return null;
}

/** Adds the kit to a definition (a copy): returns the new definition and what changed, in plain words. */
export function applyDmsKit(input: PackageDef, opts: DmsKitOptions): { def: PackageDef; changes: string[]; sourceId: string } {
  const def: PackageDef = structuredClone(input);
  const changes: string[] = [];
  const existing = def.sources.find((s) => s.id === DMS_SOURCE || s.id.startsWith(`${DMS_SOURCE}-`));
  const sourceId = existing?.id ?? DMS_SOURCE;
  const src = dmsSource(sourceId, opts);
  if (existing) {
    def.sources = def.sources.map((s) => (s.id === sourceId ? { ...src, enabled: s.enabled } : s));
    changes.push(`Updated source “${src.label}”`);
  } else {
    def.sources.push(src);
    changes.push(`Added source “${src.label}” with 4 streams`);
  }

  if (!def.interfaces.some((i) => i.id === DMS_INTERFACE)) {
    def.interfaces.push(DMS_INTERFACE_DEF);
    changes.push('Added the interface “In-cab monitoring”');
  }
  const touched: string[] = [];
  def.objectTypes = def.objectTypes.map((t) => {
    if (!opts.objectTypes.includes(t.id)) return t;
    const add = ALL_PROPS.filter((x) => !t.properties.some((y) => y.id === x.id));
    const ifaces = t.interfaces?.includes(DMS_INTERFACE) ? t.interfaces : [...(t.interfaces ?? []), DMS_INTERFACE];
    if (add.length || ifaces !== t.interfaces) touched.push(t.label);
    return { ...t, interfaces: ifaces, properties: [...t.properties, ...add] };
  });
  if (touched.length) changes.push(`Added ${ALL_PROPS.length} in-cab and engine properties to ${touched.join(', ')}`);

  if (!def.objectTypes.some((t) => t.id === OPERATOR_TYPE)) {
    def.objectTypes.push(OPERATOR_TYPE_DEF);
    changes.push('Added the twin type “Operator” (drivers and machine operators)');
  }
  def.dataPackages = [...(def.dataPackages ?? []).filter((x) => !DMS_PACKAGES.some((y) => y.id === x.id && x.appliesTo.join() === y.appliesTo.join())), ...DMS_PACKAGES];
  if (!def.linkTypes.some((l) => l.id === DMS_LINK.id)) {
    def.linkTypes.push(DMS_LINK);
    changes.push('Linked vehicles to their operator (“Driven by”)');
  }

  const ms = mappings(sourceId, opts.minConfidence ?? 0.6);
  def.mappings = [...def.mappings.filter((m) => !ms.some((x) => x.id === m.id)), ...ms];
  changes.push(`Added ${ms.length} mappings with ${ms.reduce((n, m) => n + (m.checks?.length ?? 0), 0)} quality checks`);

  const rules = DMS_RULES.map((r) => ({ ...r, enabled: opts.rules?.[r.id]?.enabled ?? r.enabled, severity: opts.rules?.[r.id]?.severity ?? r.severity }));
  def.rules = [...(def.rules ?? []).filter((r) => !rules.some((x) => x.id === r.id)), ...rules];
  changes.push(`Added ${rules.filter((r) => r.enabled).length} alert rules${rules.some((r) => !r.enabled) ? ` (${rules.filter((r) => !r.enabled).length} switched off)` : ''}`);
  return { def, changes, sourceId };
}

/** Example messages for the payload contract (what a gateway sends). */
export const DMS_EXAMPLES: Record<string, Record<string, unknown>> = {
  'dms-state': { vehicleId: 'HT-03', driverId: 'OP-1003', driverName: 'Rudi Hartono', state: 'drowsy', seatbelt: true, perclos: 31.5, headPose: 'down', cameraOk: true, speedKmh: 28.4, at: '2026-12-09T03:14:07Z' },
  'dms-events': { eventId: 'EV-8F21', vehicleId: 'HT-03', driverId: 'OP-1003', driverName: 'Rudi Hartono', type: 'drowsy', label: 'Drowsy', confidence: 0.87, speedKmh: 28.4, at: '2026-12-09T03:14:07Z' },
  'obd-telemetry': { vehicleId: 'HT-03', protocol: 'J1939', speedKmh: 28.4, rpm: 1790, engineLoadPct: 88, coolantTempC: 104.6, oilTempC: 116.2, oilPressureKpa: 372, fuelRateLph: 89.4, batteryV: 27.6, mil: true, dtc: ['SPN 110 FMI 0'], at: '2026-12-09T03:14:07Z' },
  'dms-drivers': { driverId: 'OP-1003', name: 'Rudi Hartono', employeeId: 'KTT-20414', crew: 'A', vehicleId: 'HT-03', onShift: true, shiftStart: '2026-12-08T18:00:00Z', hoursOnShift: 9.2, fatigueScore: 71, eventsToday: 5, lastEvent: 'Drowsy', lastEventAt: '2026-12-09T03:14:07Z' },
};
