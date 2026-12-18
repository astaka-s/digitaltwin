import type { FieldDef, MappingDef, PackageDef, PropertyDef, RuleDef, SourceDef, StreamDef } from '@platform/contracts';
import { slug } from '../common';

/**
 * Power on remote poles and trailers (battery, solar, inverter), read over
 * Modbus TCP through the pole's router: the router's serial-to-Modbus
 * gateway, or a power controller such as a Victron GX behind it. One source
 * per pole, read by a site agent; each value goes onto the pole's own part
 * (battery, solar array, inverter) as the register knows them. The battery
 * also gets how long it lasts at the present load.
 */

export const POWER_SOURCE_PREFIX = 'pole-power';
export const POWER_PART_TYPES = { battery: 'battery', solar: 'solar-array', inverter: 'inverter' } as const;

export type PowerProfile = 'victron' | 'custom';

/** The values a pole's power controller gives, by name in the register map. */
export const POWER_FIELDS: FieldDef[] = [
  { path: 'batterySoc', type: 'number', unit: '%' },
  { path: 'batteryV', type: 'number', unit: 'V' },
  { path: 'batteryA', type: 'number', unit: 'A' },
  { path: 'batteryW', type: 'number', unit: 'W' },
  { path: 'solarW', type: 'number', unit: 'W' },
  { path: 'loadW', type: 'number', unit: 'W' },
];

/** Register maps. Victron: the GX device's system values (unit 100), from Victron's Modbus TCP register list. */
export const POWER_PROFILES: Record<PowerProfile, { label: string; unitId: number; registers: string; note: string }> = {
  victron: {
    label: 'Victron GX (Cerbo, Venus)',
    unitId: 100,
    registers: ['batteryV = 40841 : uint16 * 0.1', 'batteryA = 40842 : int16 * 0.1', 'batteryW = 40843 : int16', 'batterySoc = 40844 : uint16', 'loadW = 40818 : uint16', 'solarW = 40851 : uint16'].join('\n'),
    note: 'Turn on Modbus TCP in the GX (Settings › Services). Unit 100 holds the system values; check the addresses against Victron’s register list for your firmware.',
  },
  custom: {
    label: 'Your own register map',
    unitId: 1,
    registers: ['# One line per value, from the controller’s manual: name = address : type * scale', 'batterySoc = 40001 : uint16', 'batteryV = 40002 : uint16 * 0.01', 'batteryA = 40003 : int16 * 0.01', 'batteryW = 40004 : int16', 'solarW = 40005 : uint16', 'loadW = 40006 : uint16'].join('\n'),
    note: 'Solar charge controllers and BMSs on the router’s RS485 port: turn on the router’s Modbus serial gateway, then use the controller’s own addresses. Keep the names on the left.',
  },
};

export interface PolePower {
  /** The pole (or trailer) in the register. */
  poleId: string;
  /** Where its controller answers: the router's address as the agent reaches it. */
  host: string;
}

export interface PowerKitOptions {
  settings: { profile: PowerProfile; port: number; unitId: number; registers: string; pollSeconds: number };
  agentId?: string;
  poles: PolePower[];
  rules: Record<string, boolean>;
}

const tel = (id: string, label: string, o: Partial<PropertyDef> = {}): PropertyDef => ({ id, label, type: 'number', kind: 'telemetry', systemOfRecord: 'sensor', optional: true, ...o });

/** Values added to the parts if they lack them. */
export const POWER_PROPERTIES: Record<keyof typeof POWER_PART_TYPES, PropertyDef[]> = {
  battery: [tel('socPct', 'Charge', { unit: '%', cardOrder: 1, bar: { max: 100 }, thresholds: { warn: 30, alarm: 15, direction: 'below' } }), tel('voltageV', 'Voltage', { unit: 'V', decimals: 1, cardOrder: 2 }), tel('currentA', 'Current', { unit: 'A', decimals: 1 }), tel('chargeW', 'Charging', { unit: 'W', description: 'Positive while charging, negative while the load draws from it.' }), tel('autonomyH', 'Lasts', { unit: 'h', decimals: 1, cardOrder: 3, description: 'At the present load, from the charge left and the capacity.' })],
  solar: [tel('powerW', 'Power now', { unit: 'W', cardOrder: 1 })],
  inverter: [tel('outputW', 'Output', { unit: 'W', cardOrder: 2 }), { id: 'online', label: 'Online', type: 'boolean', kind: 'telemetry', systemOfRecord: 'sensor', cardOrder: 1 }],
};

export const POWER_RULES: (RuleDef & { blurb: string })[] = [
  { id: 'pole-battery-low', label: 'Pole battery low', blurb: 'Under 25 % for 5 minutes: the camera goes dark tonight', objectType: POWER_PART_TYPES.battery, when: '!isEmpty(socPct) && socPct < 25', forSeconds: 300, severity: 'warning', autoClear: true, enabled: true, message: '{id} is at {socPct} % and lasts about {autonomyH} h at this load. Check the panels or bring a charged battery.' },
  { id: 'pole-battery-critical', label: 'Pole battery nearly empty', blurb: 'Under 12 % for 1 minute', objectType: POWER_PART_TYPES.battery, when: '!isEmpty(socPct) && socPct < 12', forSeconds: 60, severity: 'critical', autoClear: true, enabled: true, message: '{id} is at {socPct} %: the pole shuts down soon.' },
  { id: 'pole-power-silent', label: 'Power controller not answering', blurb: 'No Modbus answer for 2 minutes (router down, or the controller is off)', objectType: POWER_PART_TYPES.inverter, when: 'online == false', forSeconds: 120, severity: 'warning', autoClear: true, enabled: true, message: '{id} does not answer over Modbus. Its router may be down, or the controller is off.' },
];

const HEALTH_FIELDS: FieldDef[] = [
  { path: 'online', type: 'boolean' },
  { path: 'responseMs', type: 'number' },
  { path: 'errors', type: 'integer' },
  { path: 'consecutiveFailures', type: 'integer' },
  { path: 'lastError', type: 'string' },
  { path: 'lastGoodAt', type: 'timestamp' },
  { path: 'exceptionCode', type: 'integer' },
];

export const powerSourceId = (poleId: string) => `${POWER_SOURCE_PREFIX}-${slug(poleId)}`;

/** The pole's power parts in the register, by kind. */
export function powerParts(def: PackageDef, poleId: string): Partial<Record<keyof typeof POWER_PART_TYPES, string>> {
  const out: Partial<Record<keyof typeof POWER_PART_TYPES, string>> = {};
  const objs = def.objects ?? [];
  // Parts installed in the pole, and parts of those parts.
  const inside = new Set<string>([poleId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const o of objs) if (!inside.has(o.id) && o.links?.some((l) => l.kind === 'installed-in' && inside.has(l.to))) (inside.add(o.id), (grew = true));
  }
  for (const [slot, type] of Object.entries(POWER_PART_TYPES) as [keyof typeof POWER_PART_TYPES, string][]) {
    const o = objs.find((x) => x.type === type && x.id !== poleId && inside.has(x.id));
    if (o) out[slot] = o.id;
  }
  return out;
}

/** Registered objects that have power parts: CCTV poles, light towers, trailers. */
export function poweredPoles(def: PackageDef): { id: string; type: string; name?: string; parts: ReturnType<typeof powerParts> }[] {
  const partTypes = new Set<string>(Object.values(POWER_PART_TYPES));
  return (def.objects ?? [])
    .filter((o) => !partTypes.has(o.type) && !o.links?.some((l) => l.kind === 'installed-in'))
    .map((o) => ({ id: o.id, type: o.type, name: o.name, parts: powerParts(def, o.id) }))
    .filter((p) => Object.keys(p.parts).length > 0);
}

export function powerSource(opts: PowerKitOptions, pole: PolePower): SourceDef {
  const fields = POWER_FIELDS.filter((f) => new RegExp(`^\\s*${f.path}\\s*=`, 'm').test(opts.settings.registers));
  const streams: StreamDef[] = [{ id: 'registers', label: 'Registers', fields }, { id: 'health', label: 'Controller health', fields: HEALTH_FIELDS }];
  return {
    id: powerSourceId(pole.poleId),
    label: `${pole.poleId} power (Modbus)`,
    connector: 'modbus',
    runsOn: 'agent',
    ...(opts.agentId ? { agentId: opts.agentId } : {}),
    owner: 'Site services',
    location: `${pole.poleId}, through its router`,
    system: 'sensor',
    enabled: true,
    settings: { host: pole.host.trim(), port: opts.settings.port, unitId: opts.settings.unitId, registers: opts.settings.registers, subject: pole.poleId, pollSeconds: opts.settings.pollSeconds, health: true, healthSeconds: 30 },
    streams,
  };
}

export function powerMappings(def: PackageDef, opts: PowerKitOptions, pole: PolePower): MappingDef[] {
  const parts = powerParts(def, pole.poleId);
  const src = powerSourceId(pole.poleId);
  const out: MappingDef[] = [];
  const has = (f: string) => new RegExp(`^\\s*${f}\\s*=`, 'm').test(opts.settings.registers);
  if (parts.battery)
    out.push({
      id: `${src}-battery`,
      label: `${pole.poleId} power → battery`,
      source: src,
      stream: 'registers',
      objectType: POWER_PART_TYPES.battery,
      key: { from: 'fixed', id: parts.battery },
      mode: 'patch',
      ...(has('loadW') && has('batterySoc')
        ? {
            computed: [{ path: 'lasts', expr: 'loadW > 5 && number(self("capacityKwh")) > 0 ? round(number(self("capacityKwh")) * 10 * batterySoc / loadW, 1) : -1', description: 'Hours left at this load: capacity × charge ÷ load' }],
            checks: [{ id: 'has-load', label: 'Only while something draws power', path: 'lasts', kind: 'range' as const, min: 0, onFail: 'skip-field' as const }],
          }
        : {}),
      fields: [
        ...(has('batterySoc') ? [{ property: 'socPct', path: 'batterySoc' }] : []),
        ...(has('batteryV') ? [{ property: 'voltageV', path: 'batteryV' }] : []),
        ...(has('batteryA') ? [{ property: 'currentA', path: 'batteryA' }] : []),
        ...(has('batteryW') ? [{ property: 'chargeW', path: 'batteryW' }] : []),
        ...(has('loadW') && has('batterySoc') ? [{ property: 'autonomyH', path: 'lasts' }] : []),
      ],
    });
  if (parts.solar && has('solarW')) out.push({ id: `${src}-solar`, label: `${pole.poleId} power → solar array`, source: src, stream: 'registers', objectType: POWER_PART_TYPES.solar, key: { from: 'fixed', id: parts.solar }, mode: 'patch', fields: [{ property: 'powerW', path: 'solarW' }] });
  if (parts.inverter) {
    if (has('loadW')) out.push({ id: `${src}-inverter`, label: `${pole.poleId} power → inverter`, source: src, stream: 'registers', objectType: POWER_PART_TYPES.inverter, key: { from: 'fixed', id: parts.inverter }, mode: 'patch', fields: [{ property: 'outputW', path: 'loadW' }] });
    out.push({ id: `${src}-controller`, label: `${pole.poleId} controller health → inverter`, source: src, stream: 'health', objectType: POWER_PART_TYPES.inverter, key: { from: 'fixed', id: parts.inverter }, mode: 'patch', fields: [{ property: 'online', path: 'online' }] });
  }
  return out;
}

export function powerKitBlocked(def: PackageDef, opts: PowerKitOptions): string | null {
  const poles = opts.poles.filter((p) => p.host.trim());
  if (!poles.length) return 'Give at least one pole the address its power controller answers on.';
  for (const p of poles) {
    if (!/^[A-Za-z0-9.\-:[\]]+$/.test(p.host.trim())) return `${p.poleId}: the address may only hold letters, digits, dots, dashes and colons.`;
    if (!Object.keys(powerParts(def, p.poleId)).length) return `${p.poleId} has no battery, solar array or inverter in the register.`;
  }
  if (!POWER_FIELDS.some((f) => new RegExp(`^\\s*${f.path}\\s*=`, 'm').test(opts.settings.registers))) return 'The register map names none of batterySoc, batteryV, batteryA, batteryW, solarW, loadW.';
  return null;
}

export function applyPowerKit(input: PackageDef, opts: PowerKitOptions): { def: PackageDef; changes: string[] } {
  const def: PackageDef = structuredClone(input);
  const changes: string[] = [];
  const poles = opts.poles.filter((p) => p.host.trim());
  // Values the parts need.
  for (const [slot, type] of Object.entries(POWER_PART_TYPES) as [keyof typeof POWER_PART_TYPES, string][]) {
    const t = def.objectTypes.find((x) => x.id === type);
    if (!t) continue;
    const add = POWER_PROPERTIES[slot].filter((x) => !t.properties.some((y) => y.id === x.id));
    if (add.length) {
      def.objectTypes = def.objectTypes.map((x) => (x.id === type ? { ...x, properties: [...x.properties, ...add] } : x));
      changes.push(`${t.plural} get ${add.map((x) => x.label.toLowerCase()).join(', ')}`);
    }
  }
  for (const pole of poles) {
    const src = powerSource(opts, pole);
    const had = def.sources.some((s) => s.id === src.id);
    def.sources = had ? def.sources.map((s) => (s.id === src.id ? src : s)) : [...def.sources, src];
    const ms = powerMappings(def, opts, pole);
    def.mappings = [...def.mappings.filter((m) => m.source !== src.id), ...ms];
    const parts = powerParts(def, pole.poleId);
    changes.push(`${had ? 'Updated' : 'Added'} “${src.label}”: ${pole.host.trim()}:${opts.settings.port}, unit ${opts.settings.unitId}, every ${opts.settings.pollSeconds} s → ${[parts.battery, parts.solar, parts.inverter].filter(Boolean).join(', ')}`);
  }
  // Poles taken out of the list lose their source.
  const keep = new Set(poles.map((p) => powerSourceId(p.poleId)));
  const gone = def.sources.filter((s) => s.id.startsWith(`${POWER_SOURCE_PREFIX}-`) && !keep.has(s.id) && opts.poles.some((p) => powerSourceId(p.poleId) === s.id));
  if (gone.length) {
    def.sources = def.sources.filter((s) => !gone.includes(s));
    def.mappings = def.mappings.filter((m) => !gone.some((s) => s.id === m.source));
    changes.push(`Removed ${gone.map((s) => s.label).join(', ')} (no address)`);
  }
  const rules = POWER_RULES.map(({ blurb: _b, ...r }) => ({ ...r, enabled: opts.rules[r.id] ?? true }));
  def.rules = [...(def.rules ?? []).filter((r) => !rules.some((x) => x.id === r.id)), ...rules];
  const on = rules.filter((r) => r.enabled);
  changes.push(on.length ? `Alerts: ${on.map((r) => r.label.replace(/^./, (c) => c.toLowerCase())).join(', ')}` : 'No alerts');
  return { def, changes };
}
