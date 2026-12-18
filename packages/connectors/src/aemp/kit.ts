import type { DataPackageDef, InterfaceDef, MappingDef, ObjectTypeDef, PackageDef, PropertyDef, RuleDef, SourceDef } from '@platform/contracts';
import { AEMP_FIELDS, AEMP_STREAM, aempManifest } from './fleet';

/**
 * Machine maker's cloud in one pass: the source (read by a site agent), the
 * values it adds to the chosen kinds of machine, two pipelines (readings
 * about the machine go onto the machine; the engine telematics part is
 * marked online), and alerts. Machines are matched by the PIN or serial
 * number on their engine telematics part in the register, so nothing is
 * keyed by hand. Applying changes the draft only.
 */

export const AEMP_SOURCE = 'maker-cloud';
export const AEMP_INTERFACE = 'oem-telematics';
/** The part on a machine that stands for the maker's telematics unit. */
export const ENGINE_PART = 'engine-telematics';

export interface AempKitOptions {
  settings: Record<string, unknown>;
  agentId?: string;
  /** Kinds of machine that get the values. */
  types: string[];
  /** Also move the machine in the twin from the maker's position (minutes old). */
  usePosition: boolean;
  rules: Record<string, boolean>;
}

const p = (id: string, label: string, type: PropertyDef['type'], o: Partial<PropertyDef> = {}): PropertyDef => ({ id, label, type, kind: 'telemetry', systemOfRecord: 'sensor', optional: true, ...o });

/** What the maker's cloud adds to a machine. */
export const AEMP_PROPERTIES: PropertyDef[] = [
  p('engineHours', 'Engine hours', 'number', { unit: 'h', decimals: 1, cardOrder: 30 }),
  p('idleHours', 'Idle hours', 'number', { unit: 'h', decimals: 1 }),
  p('fuelLevelPct', 'Fuel level (maker)', 'number', { unit: '%', bar: { max: 100 }, thresholds: { warn: 20, alarm: 10, direction: 'below' }, cardOrder: 31 }),
  p('defLevelPct', 'DEF level', 'number', { unit: '%', bar: { max: 100 }, thresholds: { warn: 15, alarm: 5, direction: 'below' } }),
  p('fuelUsedL', 'Fuel used (lifetime)', 'number', { unit: 'L' }),
  p('fuelUsed24hL', 'Fuel used, last 24 h', 'number', { unit: 'L', cardOrder: 32 }),
  p('engineRunning', 'Engine running (maker)', 'boolean'),
  p('odometerKm', 'Odometer', 'number', { unit: 'km', decimals: 1 }),
  p('loadCount', 'Loads (lifetime)', 'integer'),
  p('payloadTotalT', 'Payload (lifetime)', 'number', { unit: 't' }),
  p('loadFactorPct', 'Engine load, last 24 h', 'number', { unit: '%' }),
  p('oemReportedAt', 'Maker last report', 'timestamp'),
];

export const AEMP_INTERFACE_DEF: InterfaceDef = {
  id: AEMP_INTERFACE,
  label: 'Maker telematics',
  description: 'Machines whose maker reports them over ISO 15143-3 (engine hours, fuel, DEF, loads).',
  properties: AEMP_PROPERTIES.map((x) => x.id),
};

export const AEMP_PACKAGE: DataPackageDef = {
  id: 'maker-cloud',
  label: 'Maker’s cloud',
  description: 'Reported by the machine’s maker (ISO 15143-3), usually minutes behind.',
  appliesTo: [AEMP_INTERFACE],
  presentWhen: 'oemReportedAt',
  folders: [
    { folder: '', properties: ['engineHours', 'idleHours', 'engineRunning', 'loadFactorPct', 'oemReportedAt'] },
    { folder: 'Fuel', properties: ['fuelLevelPct', 'fuelUsed24hL', 'fuelUsedL', 'defLevelPct'] },
    { folder: 'Production', properties: ['loadCount', 'payloadTotalT', 'odometerKm'] },
  ],
};

/** Record field → machine value, as the dialog lists them. */
export const AEMP_MAP: { path: string; property: string }[] = [
  { path: 'engineHours', property: 'engineHours' },
  { path: 'idleHours', property: 'idleHours' },
  { path: 'fuelPct', property: 'fuelLevelPct' },
  { path: 'defPct', property: 'defLevelPct' },
  { path: 'fuelUsedL', property: 'fuelUsedL' },
  { path: 'fuelUsed24hL', property: 'fuelUsed24hL' },
  { path: 'engineRunning', property: 'engineRunning' },
  { path: 'odometerKm', property: 'odometerKm' },
  { path: 'loadCount', property: 'loadCount' },
  { path: 'payloadTotalT', property: 'payloadTotalT' },
  { path: 'loadFactorPct', property: 'loadFactorPct' },
  { path: 'reportedAt', property: 'oemReportedAt' },
];

const reported = '!isEmpty(oemReportedAt)';
export const AEMP_RULES: (RuleDef & { blurb: string })[] = [
  { id: 'oem-low-fuel', label: 'Low fuel (maker)', blurb: 'The maker reports under 15 % fuel', objectType: AEMP_INTERFACE, when: `${reported} && fuelLevelPct < 15`, forSeconds: 0, severity: 'warning', autoClear: true, enabled: true, message: '{id} is down to {fuelLevelPct} % fuel (maker’s report). Send the fuel truck.' },
  { id: 'oem-low-def', label: 'Low DEF', blurb: 'Under 10 % DEF: the engine will derate when it runs out', objectType: AEMP_INTERFACE, when: `${reported} && defLevelPct < 10`, forSeconds: 0, severity: 'warning', autoClear: true, enabled: true, message: '{id} has {defLevelPct} % DEF left. Top it up before the engine derates.' },
];

/** Kinds of machine an engine telematics part fits: by the kits that carry one, else every vehicle. */
export function machineTypes(def: PackageDef): ObjectTypeDef[] {
  const fits = new Set((def.kits ?? []).filter((k) => k.parts.some((x) => x.type === ENGINE_PART)).flatMap((k) => k.appliesTo));
  if (!fits.size) fits.add('vehicle');
  return def.objectTypes.filter((t) => t.family !== 'device' && t.family !== 'software' && (fits.has(t.id) || t.interfaces?.some((i) => fits.has(i))));
}

/** The kinds ticked to start with: those a kit names, and others in the same area (vessels with GPS are left out). */
export function defaultMachineTypes(def: PackageDef): string[] {
  const all = machineTypes(def);
  const named = new Set((def.kits ?? []).filter((k) => k.parts.some((x) => x.type === ENGINE_PART)).flatMap((k) => k.appliesTo));
  const areas = new Set(all.filter((t) => named.has(t.id)).map((t) => t.category));
  const picked = all.filter((t) => named.has(t.id) || (areas.size > 0 && areas.has(t.category)));
  return (picked.length ? picked : all).map((t) => t.id);
}

export function aempSource(opts: AempKitOptions): SourceDef {
  return {
    id: AEMP_SOURCE,
    label: 'Machine maker’s cloud (ISO 15143-3)',
    connector: aempManifest.id,
    runsOn: 'agent',
    ...(opts.agentId ? { agentId: opts.agentId } : {}),
    owner: 'Maintenance',
    location: 'Maker’s cloud (KOMTRAX, VisionLink…)',
    system: 'sensor',
    enabled: true,
    settings: { pollMinutes: 10, match: 'pin', auth: 'oauth', health: true, ...opts.settings },
    streams: [
      { id: AEMP_STREAM, label: 'Machines', description: 'One record per machine: hours, fuel, DEF, odometer, loads, last position.', rateHz: 1 / 600, fields: AEMP_FIELDS },
      { id: 'health', label: 'API health', fields: [{ path: 'online', type: 'boolean' }, { path: 'responseMs', type: 'number' }, { path: 'errors', type: 'integer' }, { path: 'lastError', type: 'string' }, { path: 'lastGoodAt', type: 'timestamp' }, { path: 'machines', type: 'integer' }] },
    ],
  };
}

export function aempMappings(opts: AempKitOptions): MappingDef[] {
  const onMachine: MappingDef = {
    id: `${AEMP_SOURCE}-machines`,
    label: 'Maker’s reports → machines',
    source: AEMP_SOURCE,
    stream: AEMP_STREAM,
    objectType: AEMP_INTERFACE,
    key: { from: 'identity', path: 'ident' },
    onto: 'host',
    mode: 'patch',
    ...(opts.usePosition ? { computed: [{ path: 'pos', expr: 'site(lat, lon, altitudeM)', description: 'GPS to site metres' }] } : {}),
    ...(opts.usePosition ? { checks: [{ id: 'fix', label: 'A real position (0, 0 means none)', path: 'lat', kind: 'expr' as const, expr: 'value != 0', onFail: 'skip-field' as const }] } : {}),
    fields: [...AEMP_MAP.map((x) => ({ property: x.property, path: x.path })), ...(opts.usePosition ? [{ property: 'position', path: 'pos' }, { property: 'lat', path: 'lat' }, { property: 'lon', path: 'lon' }] : [])],
  };
  const unit: MappingDef = {
    id: `${AEMP_SOURCE}-units`,
    label: 'Maker’s reports → engine telematics',
    source: AEMP_SOURCE,
    stream: AEMP_STREAM,
    objectType: ENGINE_PART,
    key: { from: 'identity', path: 'ident' },
    mode: 'patch',
    // The cloud keeps the last report: a unit that has not reported for a day counts as offline.
    computed: [{ path: 'fresh', expr: 'isEmpty(reportedAt) ? false : ageSeconds(reportedAt) < 86400', description: 'Reported in the last 24 hours' }],
    fields: [
      { property: 'online', path: 'fresh' },
      { property: 'maker', path: 'oem' },
      { property: 'lastReport', path: 'reportedAt' },
    ],
  };
  return [onMachine, unit];
}

const ENGINE_PART_DEF: ObjectTypeDef = {
  id: ENGINE_PART,
  label: 'Engine telematics',
  plural: 'Engine telematics',
  family: 'device',
  icon: 'gauge',
  category: 'Devices',
  description: 'Engine data from the maker’s cloud (ISO 15143-3) or an on-board reader; engine readings go on the machine.',
  titleTemplate: '{name}',
  statusProperty: 'online',
  properties: [
    { id: 'name', label: 'Name', type: 'string', kind: 'attribute', systemOfRecord: 'static' },
    { id: 'machineSerial', label: 'Machine serial / PIN', type: 'string', kind: 'attribute', systemOfRecord: 'static', identifier: true },
    { id: 'maker', label: 'Maker', type: 'string', kind: 'attribute', systemOfRecord: 'static', optional: true },
    { id: 'online', label: 'Online', type: 'boolean', kind: 'telemetry', systemOfRecord: 'sensor', cardOrder: 1 },
  ],
};
const LAST_REPORT: PropertyDef = { id: 'lastReport', label: 'Last report', type: 'timestamp', kind: 'telemetry', systemOfRecord: 'sensor', optional: true, cardOrder: 2 };

export function aempKitBlocked(def: PackageDef, opts: AempKitOptions): string | null {
  if (!String(opts.settings.url ?? '').trim()) return 'Enter the API address the maker gave you.';
  if (!/^https?:\/\//i.test(String(opts.settings.url).trim())) return 'The API address starts with https://';
  if (!opts.types.length) return 'Choose at least one kind of machine.';
  if (opts.types.some((t) => !def.objectTypes.some((x) => x.id === t))) return 'A chosen kind of machine is not in the Atlas.';
  return null;
}

/** Machines that can receive the maker's values: registered with an engine telematics part that has its PIN or serial. */
export function aempReadiness(def: PackageDef, types: string[]): { ready: string[]; noPart: string[]; noIdent: string[] } {
  const objs = def.objects ?? [];
  const machines = objs.filter((o) => types.includes(o.type));
  const parts = objs.filter((o) => o.type === ENGINE_PART);
  const hostOf = (o: (typeof objs)[number]) => o.links?.find((l) => l.kind === 'installed-in')?.to;
  const ready: string[] = [];
  const noPart: string[] = [];
  const noIdent: string[] = [];
  for (const m of machines) {
    const part = parts.find((x) => hostOf(x) === m.id);
    if (!part) noPart.push(m.id);
    else if (!String(part.attributes?.machineSerial ?? '').trim()) noIdent.push(m.id);
    else ready.push(m.id);
  }
  return { ready, noPart, noIdent };
}

export function applyAempKit(input: PackageDef, opts: AempKitOptions): { def: PackageDef; changes: string[] } {
  const def: PackageDef = structuredClone(input);
  const changes: string[] = [];
  const src = aempSource(opts);
  const had = def.sources.some((s) => s.id === AEMP_SOURCE);
  def.sources = had ? def.sources.map((s) => (s.id === AEMP_SOURCE ? src : s)) : [...def.sources, src];
  changes.push(`${had ? 'Updated' : 'Added'} the data source “${src.label}”, read by ${opts.agentId ? `the site agent ${opts.agentId}` : 'a site agent'} every ${src.settings.pollMinutes} minutes`);

  if (!def.interfaces.some((i) => i.id === AEMP_INTERFACE)) def.interfaces.push(AEMP_INTERFACE_DEF);
  const names: string[] = [];
  def.objectTypes = def.objectTypes.map((t) => {
    if (!opts.types.includes(t.id)) return t;
    names.push(t.plural);
    const add = AEMP_PROPERTIES.filter((x) => !t.properties.some((y) => y.id === x.id));
    return { ...t, interfaces: t.interfaces?.includes(AEMP_INTERFACE) ? t.interfaces : [...(t.interfaces ?? []), AEMP_INTERFACE], properties: [...t.properties, ...add] };
  });
  changes.push(`${names.join(', ')} get the maker’s values: engine hours, fuel and DEF level, fuel used, loads, odometer`);

  // The part the machines are matched by.
  const part = def.objectTypes.find((t) => t.id === ENGINE_PART);
  if (!part) def.objectTypes.push({ ...ENGINE_PART_DEF, properties: [...ENGINE_PART_DEF.properties, LAST_REPORT] });
  else if (!part.properties.some((x) => x.id === 'lastReport')) def.objectTypes = def.objectTypes.map((t) => (t.id === ENGINE_PART ? { ...t, properties: [...t.properties, LAST_REPORT] } : t));

  def.dataPackages = [...(def.dataPackages ?? []).filter((x) => x.id !== AEMP_PACKAGE.id), AEMP_PACKAGE];
  const ms = aempMappings(opts);
  def.mappings = [...def.mappings.filter((x) => !ms.some((m) => m.id === x.id)), ...ms];
  changes.push(`Each report goes onto the machine whose engine telematics part has that ${opts.settings.match === 'serial' ? 'serial number' : 'PIN'}; the part shows online while it reported in the last 24 hours, and its last report`);
  if (opts.usePosition) changes.push('The maker’s last position moves the machine in the twin');

  const rules = AEMP_RULES.map(({ blurb: _b, ...r }) => ({ ...r, enabled: opts.rules[r.id] ?? true }));
  def.rules = [...(def.rules ?? []).filter((r) => !rules.some((x) => x.id === r.id)), ...rules];
  const on = rules.filter((r) => r.enabled);
  changes.push(on.length ? `Alerts: ${on.map((r) => r.label.replace(/^./, (c) => c.toLowerCase())).join(', ')}` : 'No alerts');
  return { def, changes };
}
