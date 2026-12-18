import type { FieldDef, PropertyType, SourceDef, StreamDef } from '@platform/contracts';

/**
 * What can be added to the twin, sorted the way people think about it: by the
 * kind of thing, not by the protocol. Six families; each holds the ways a
 * thing of that family is reached. Some are ready-made templates (settings
 * filled in), some open a guided setup, and some come with the site server.
 * Pure data and helpers: no React.
 */

export type FamilyId = 'field' | 'iot' | 'network' | 'apps' | 'cameras' | 'people';

export interface Family {
  id: FamilyId;
  label: string;
  icon: string;
  about: string;
  /** Twin-type category new types of this family go into. */
  category: string;
}

export const FAMILIES: Family[] = [
  { id: 'field', label: 'Industrial & field devices', icon: 'plant', about: 'PLCs, SCADA, sensors wired to the plant: pumps, conveyors, motors, meters, weighbridges.', category: 'Plant' },
  { id: 'iot', label: 'IoT & telemetry', icon: 'wave', about: 'Wireless sensors, gateways and vehicle units that publish their readings: MQTT, LoRaWAN, GPS and engine trackers.', category: 'Sensors' },
  { id: 'network', label: 'Network devices', icon: 'globe', about: 'Routers, switches, radios, modems and access points: reachability, health and remote management (ping, SNMP, NETCONF, TR-069).', category: 'Network' },
  { id: 'apps', label: 'Applications & data', icon: 'database', about: 'Other software and its data: APIs, databases, files, the ERP, webhooks.', category: 'Business' },
  { id: 'cameras', label: 'Cameras & video AI', icon: 'cctv', about: 'IP cameras and the video analytics that watch them.', category: 'Safety' },
  { id: 'people', label: 'People', icon: 'user', about: 'What people know and record: rosters, registers, manual readings and checklists.', category: 'People' },
];

/** How an option is set up. */
export type Route =
  /** A connector, maybe with settings filled in. `perObject`: settings that differ per object when adding many. */
  | { kind: 'connect'; connector: string; preset?: Record<string, unknown>; perObject?: string[] }
  /** A guided setup that does more than connect (twin types, alerts…). */
  | { kind: 'guide'; dialog: 'tracker' | 'kit' | 'maker-cloud' | 'router-health' | 'pole-power' }
  /** A page of the Studio that already handles it. */
  | { kind: 'page'; tab: 'cameras' }
  /** Not available yet: what it will need, and what it waits for. */
  | { kind: 'planned'; waits: 'site-server' | 'forms'; needs: string[] };

export interface Option {
  id: string;
  family: FamilyId;
  label: string;
  /** Protocol or standard, shown small. */
  protocol: string;
  about: string;
  icon: string;
  /** Words people may use for it (for "what is it?"). */
  keywords: string[];
  route: Route;
  /** A template: settings filled in for a typical device. */
  template?: boolean;
  /** Ready-made twin: units, card order and colour limits for the values it sends, by field. */
  props?: Record<string, PropHint>;
  /** Ready-made alerts on those values; {p} in `when` stands for the field's property. */
  alerts?: AlertHint[];
  /** How it shows in Vision by default: the value on its tag, and where its pin starts (site metres). */
  show?: { tag?: string; pinNear?: { x: number; z: number; label: string } };
}

export interface PropHint {
  label?: string;
  unit?: string;
  decimals?: number;
  thresholds?: { warn: number; alarm: number };
  cardOrder?: number;
}
export interface AlertHint {
  id: string;
  field: string;
  label: string;
  when: string;
  forSeconds?: number;
  severity: 'critical' | 'warning' | 'info';
  message: string;
}

export const WAITS_LABEL: Record<Extract<Route, { kind: 'planned' }>['waits'], string> = {
  'site-server': 'Comes with the site server',
  forms: 'Comes with forms',
};

export const OPTIONS: Option[] = [
  // ── Industrial & field devices
  { id: 'opcua', family: 'field', label: 'PLC or SCADA', protocol: 'OPC UA', icon: 'plant', about: 'Browse the address space of a PLC or SCADA server and pick the tags.', keywords: ['plc', 'scada', 'opc', 'opc ua', 'siemens', 'rockwell', 'allen bradley', 'schneider', 'tag', 'plant', 'line', 'machine'], route: { kind: 'connect', connector: 'opcua', perObject: ['endpoint'] } },
  {
    id: 'plc-opcua',
    family: 'field',
    label: 'PLC monitoring',
    protocol: 'OPC UA · health',
    icon: 'gauge',
    about: 'Is the PLC online, how fast it answers, its server state, clock and uptime; an alert when it stops answering. Add tags later to read its values.',
    keywords: ['plc', 'monitor', 'monitoring', 'health', 'online', 'offline', 'status', 'uptime', 'opc', 'opc ua', 'scada', 'controller'],
    template: true,
    route: { kind: 'connect', connector: 'opcua', perObject: ['endpoint'], preset: { tags: '', health: true, healthSeconds: 10 } },
  },
  {
    id: 'plc-modbus',
    family: 'field',
    label: 'PLC monitoring',
    protocol: 'Modbus TCP · health',
    icon: 'gauge',
    about: 'Is the PLC or device online, how fast it answers, its errors and Modbus exceptions; an alert when it stops answering.',
    keywords: ['plc', 'monitor', 'monitoring', 'health', 'online', 'offline', 'status', 'modbus', 'controller', 'rtu'],
    template: true,
    route: { kind: 'connect', connector: 'modbus', perObject: ['host', 'unitId'], preset: { registers: '', health: true, healthSeconds: 10 } },
  },
  { id: 'pole-power', family: 'field', label: 'Pole power: battery, solar, inverter', protocol: 'Modbus TCP through the router · guided', icon: 'bolt', about: 'Battery charge and how long it lasts, solar power and inverter output of CCTV poles and trailers (Victron GX or a charge controller on the router’s RS485).', keywords: ['battery', 'solar', 'pv', 'inverter', 'victron', 'gx', 'cerbo', 'bms', 'charge controller', 'mppt', 'pole', 'trailer', 'light tower', 'power', 'soc', 'autonomy'], route: { kind: 'guide', dialog: 'pole-power' } },
  { id: 'modbus', family: 'field', label: 'Modbus device', protocol: 'Modbus TCP', icon: 'bolt', about: 'Older PLCs, drives, indicators and meters that answer Modbus.', keywords: ['modbus', 'register', 'rtu', 'drive', 'vfd', 'indicator', 'sensor'], route: { kind: 'connect', connector: 'modbus', perObject: ['host', 'unitId'] } },
  {
    id: 'pump',
    family: 'field',
    label: 'Pump or sump',
    protocol: 'Modbus TCP · template',
    icon: 'wave',
    about: 'Level, flow, running and motor current of a dewatering pump.',
    keywords: ['pump', 'sump', 'dewatering', 'water', 'level', 'flow'],
    template: true,
    route: { kind: 'connect', connector: 'modbus', perObject: ['host', 'unitId'], preset: { registers: 'level = 40001 : float32\nflow = 40003 : float32\namps = 40005 : float32\nrunning = 00001 : bool', pollSeconds: 2 } },
  },
  {
    id: 'power-meter',
    family: 'field',
    label: 'Power meter',
    protocol: 'Modbus TCP · template',
    icon: 'bolt',
    about: 'Power, energy, voltage and power factor of a feeder or substation.',
    keywords: ['power', 'meter', 'energy', 'kwh', 'electric', 'substation', 'genset', 'generator'],
    template: true,
    route: { kind: 'connect', connector: 'modbus', perObject: ['host', 'unitId'], preset: { registers: 'kw = 30001 : float32\nkwh = 30003 : uint32\nvoltage = 30007 : float32\npf = 30009 : int16 * 0.001', pollSeconds: 5 } },
  },
  {
    id: 'weighbridge',
    family: 'field',
    label: 'Weighbridge',
    protocol: 'Modbus TCP · template',
    icon: 'truck',
    about: 'Live weight and stable flag from the weighbridge indicator.',
    keywords: ['weighbridge', 'scale', 'weight', 'tonnage', 'ticket'],
    template: true,
    route: { kind: 'connect', connector: 'modbus', perObject: ['host', 'unitId'], preset: { registers: 'weight = 40001 : int32 * 0.01\nstable = 10001 : bool', pollSeconds: 1 } },
  },
  {
    id: 'conveyor',
    family: 'field',
    label: 'Conveyor',
    protocol: 'OPC UA · template',
    icon: 'layers',
    about: 'Belt speed, motor current, running and tonnes per hour from the plant PLC.',
    keywords: ['conveyor', 'belt', 'tph', 'stacker', 'reclaimer'],
    template: true,
    route: { kind: 'connect', connector: 'opcua', perObject: ['endpoint'], preset: { tags: 'speed = ns=2;s={id}.Speed\namps = ns=2;s={id}.Motor.Current\nrunning = ns=2;s={id}.Running\ntph = ns=2;s={id}.Belt.Tph' } },
  },

  // ── IoT & telemetry
  { id: 'mqtt', family: 'iot', label: 'Sensor or gateway on MQTT', protocol: 'MQTT 3.1.1 / 5', icon: 'wave', about: 'Subscribe to the topics a gateway or IoT platform publishes.', keywords: ['mqtt', 'iot', 'sensor', 'gateway', 'broker', 'topic', 'json', 'wireless', 'telemetry'], route: { kind: 'connect', connector: 'mqtt' } },
  {
    id: 'lorawan',
    family: 'iot',
    label: 'LoRaWAN sensors',
    protocol: 'MQTT · template',
    icon: 'gps',
    about: 'Uplinks from a LoRaWAN network server (ChirpStack topics); one object per device.',
    keywords: ['lora', 'lorawan', 'chirpstack', 'things network', 'ttn', 'wireless', 'battery'],
    template: true,
    route: { kind: 'connect', connector: 'mqtt', preset: { topics: 'application/+/device/+/event/up', subjectTopicLevel: 4 } },
  },
  { id: 'tracker', family: 'iot', label: 'Vehicle GPS and engine data', protocol: 'OBD-II / J1939 tracker · guided', icon: 'truck', about: 'A tracker in a vehicle: position, speed, fuel, engine hours and fault codes, until the vehicle moves in the twin.', keywords: ['truck', 'car', 'van', 'forklift', 'obd', 'j1939', 'gps', 'tracker', 'telematics', 'vehicle', 'fleet', 'engine', 'fuel', 'teltonika', 'can'], route: { kind: 'guide', dialog: 'tracker' } },
  { id: 'maker-cloud', family: 'apps', label: 'Machine maker’s cloud', protocol: 'ISO 15143-3 (AEMP 2.0) · guided', icon: 'gauge', about: 'Engine hours, fuel, DEF, loads and last position from the maker: Komatsu KOMTRAX, Caterpillar VisionLink, Volvo, Hitachi, Liebherr, Deere.', keywords: ['komatsu', 'komtrax', 'caterpillar', 'cat', 'visionlink', 'product link', 'aemp', '15143', 'iso 15143', 'oem', 'maker', 'manufacturer', 'telematics', 'engine hours', 'fuel', 'def', 'hitachi', 'volvo', 'liebherr', 'deere'], route: { kind: 'guide', dialog: 'maker-cloud' } },
  { id: 'dms', family: 'iot', label: 'Driver monitoring', protocol: 'In-cab camera + engine data · guided', icon: 'eye', about: 'Drowsiness, phone, seatbelt and engine data for the fleet, with the driver twins and alerts.', keywords: ['driver', 'fatigue', 'drowsy', 'dms', 'seatbelt', 'in-cab', 'operator'], route: { kind: 'guide', dialog: 'kit' } },

  // ── Network devices (incl. TR-069)
  {
    id: 'linux-server',
    family: 'network',
    label: 'Linux server',
    protocol: 'SSH key · CPU, RAM, disk',
    icon: 'server',
    about: 'CPU, load, memory, disk use and uptime of an Ubuntu or other Linux server, read over SSH by a site agent. Nothing to install on the server; alerts when it runs hot, fills up or stops answering.',
    keywords: ['server', 'servers', 'monitor', 'monitoring', 'linux', 'ubuntu', 'debian', 'centos', 'ssh', 'vm', 'virtual machine', 'host', 'cpu', 'ram', 'memory', 'disk', 'storage', 'load', 'uptime', 'vps', 'cloud server', 'public ip'],
    template: true,
    route: { kind: 'connect', connector: 'ssh', perObject: ['host'], preset: { port: 22, pollSeconds: 15, disk: '/', health: true, healthSeconds: 15 } },
    props: {
      cpuPct: { label: 'CPU', unit: '%', decimals: 0, thresholds: { warn: 75, alarm: 90 }, cardOrder: 1 },
      memUsedPct: { label: 'RAM used', unit: '%', decimals: 0, thresholds: { warn: 80, alarm: 90 }, cardOrder: 2 },
      diskUsedPct: { label: 'Disk used', unit: '%', decimals: 0, thresholds: { warn: 85, alarm: 95 }, cardOrder: 3 },
      load1: { label: 'Load (1 min)', decimals: 2, cardOrder: 4 },
      diskFreeGb: { label: 'Disk free', unit: 'GB', decimals: 1, cardOrder: 5 },
      uptimeH: { label: 'Up for', unit: 'h', decimals: 1, cardOrder: 6 },
      load5: { label: 'Load (5 min)', decimals: 2 },
      load15: { label: 'Load (15 min)', decimals: 2 },
      memUsedMb: { label: 'RAM used (MB)', unit: 'MB', decimals: 0 },
      memTotalMb: { label: 'RAM', unit: 'MB', decimals: 0 },
      swapUsedPct: { label: 'Swap used', unit: '%', decimals: 0, thresholds: { warn: 50, alarm: 80 } },
      diskUsedGb: { label: 'Disk used (GB)', unit: 'GB', decimals: 1 },
      diskTotalGb: { label: 'Disk size', unit: 'GB', decimals: 1 },
      diskMount: { label: 'Main disk' },
      fullestDisk: { label: 'Fullest disk' },
      fullestDiskPct: { label: 'Fullest disk used', unit: '%', decimals: 0, thresholds: { warn: 85, alarm: 95 } },
      cores: { label: 'CPU cores' },
      hostname: { label: 'Host name' },
      os: { label: 'Operating system' },
    },
    alerts: [
      { id: 'cpu-high', field: 'cpuPct', label: 'CPU high', when: '{p} > 90', forSeconds: 300, severity: 'warning', message: '{id}: CPU above 90 % for 5 minutes ({cpu} %).' },
      { id: 'ram-high', field: 'memUsedPct', label: 'Memory almost full', when: '{p} > 90', forSeconds: 120, severity: 'warning', message: '{id}: memory {ram} % used.' },
      { id: 'disk-filling', field: 'fullestDiskPct', label: 'Disk filling up', when: '{p} > 85', forSeconds: 60, severity: 'warning', message: '{id}: a disk is {disk} % full.' },
      { id: 'disk-full', field: 'fullestDiskPct', label: 'Disk almost full', when: '{p} > 95', forSeconds: 60, severity: 'critical', message: '{id}: a disk is {disk} % full; services may stop.' },
    ],
    show: { tag: 'cpuPct', pinNear: { x: 2500, z: 1580, label: 'next to the CPP' } },
  },
  { id: 'router-health', family: 'network', label: 'Teltonika routers', protocol: 'MQTT publisher · guided', icon: 'server', about: 'Online, mobile signal, operator, connection, temperature and uptime of the routers on machines and poles; what depends on a router shows it as the cause when it goes down.', keywords: ['teltonika', 'rut', 'rutx', 'trb', 'router', 'cellular', '4g', 'lte', 'modem', 'signal', 'rssi', 'dbm', 'gateway', 'wifi'], route: { kind: 'guide', dialog: 'router-health' } },
  { id: 'icmp', family: 'network', label: 'Reachability (ping)', protocol: 'ICMP', icon: 'globe', about: 'Is it up, and how fast does it answer: any device with an IP address.', keywords: ['icmp', 'ping', 'up', 'down', 'reachable', 'latency', 'ip'], route: { kind: 'planned', waits: 'site-server', needs: ['IP address or host name', 'How often to check (default every 30 s)'] } },
  { id: 'snmp', family: 'network', label: 'Switch, router or radio', protocol: 'SNMP v2c / v3 polling', icon: 'server', about: 'Interface traffic, errors, CPU, temperature and uptime, read on a schedule.', keywords: ['snmp', 'switch', 'router', 'radio', 'mib', 'oid', 'cisco', 'mikrotik', 'ubiquiti', 'cambium', 'network', 'ups'], route: { kind: 'planned', waits: 'site-server', needs: ['IP address', 'SNMP version', 'v2c: the community string; v3: user, auth and privacy passwords', 'A device profile (or the OIDs to read)'] } },
  { id: 'snmp-trap', family: 'network', label: 'Alarms a device sends', protocol: 'SNMP traps', icon: 'bell', about: 'The device tells us when something happens: link down, power loss, high temperature.', keywords: ['trap', 'snmp trap', 'alarm', 'notification', 'link down'], route: { kind: 'planned', waits: 'site-server', needs: ['The site server’s address set as trap receiver on the device', 'Community string or v3 user'] } },
  { id: 'netconf', family: 'network', label: 'Managed network equipment', protocol: 'NETCONF / YANG', icon: 'link', about: 'Read state and configuration from modern routers and optical equipment.', keywords: ['netconf', 'yang', 'juniper', 'nokia', 'huawei', 'optical', 'olt', 'configuration'], route: { kind: 'planned', waits: 'site-server', needs: ['IP address and port (830)', 'SSH username and password or key', 'Which YANG paths to read'] } },
  { id: 'tr069', family: 'network', label: 'Modem, ONT or CPE', protocol: 'TR-069 / CWMP (our ACS)', icon: 'gps', about: 'Devices that report to an auto-configuration server: identity, parameters, remote settings.', keywords: ['tr-069', 'tr069', 'cwmp', 'acs', 'modem', 'ont', 'cpe', 'router', 'lte', '4g', '5g', 'fwa', 'wifi', 'access point'], route: { kind: 'planned', waits: 'site-server', needs: ['The ACS address to set on the device', 'The username and password the device uses with the ACS', 'Connection-request username and password'] } },
  { id: 'syslog', family: 'network', label: 'Device logs', protocol: 'Syslog', icon: 'file', about: 'Log lines devices send, kept and searchable, some turned into alerts.', keywords: ['syslog', 'log', 'logs', 'events'], route: { kind: 'planned', waits: 'site-server', needs: ['The site server’s address set as syslog target (UDP/TCP 514)'] } },

  // ── Applications & data
  { id: 'rest', family: 'apps', label: 'Web API', protocol: 'REST · JSON over HTTP', icon: 'globe', about: 'Poll a JSON endpoint: fleet systems, lab systems, vendor clouds.', keywords: ['api', 'rest', 'json', 'http', 'https', 'endpoint', 'cloud', 'vendor', 'fms', 'dispatch'], route: { kind: 'connect', connector: 'rest' } },
  {
    id: 'weather',
    family: 'apps',
    label: 'Weather',
    protocol: 'REST · template',
    icon: 'wave',
    about: 'Current temperature, rain, wind and humidity at the site from a public weather service (no key needed).',
    keywords: ['weather', 'rain', 'wind', 'temperature', 'humidity', 'forecast', 'station'],
    template: true,
    route: {
      kind: 'connect',
      connector: 'rest',
      preset: { url: 'https://api.open-meteo.com/v1/forecast?latitude=-3.62&longitude=115.64&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_gusts_10m', recordsPath: 'current', pollSeconds: 300, stream: 'current' },
    },
  },
  { id: 'webhook', family: 'apps', label: 'A system that pushes to us', protocol: 'Webhook · HTTPS POST', icon: 'bolt', about: 'The other system sends JSON to an address we give it.', keywords: ['webhook', 'push', 'post', 'callback', 'json', 'event'], route: { kind: 'connect', connector: 'webhook' } },
  { id: 'sql', family: 'apps', label: 'Database server', protocol: 'PostgreSQL · SQL Server · MySQL', icon: 'database', about: 'Read a table or query on a schedule: dispatch, weighbridge, lab, historian exports.', keywords: ['database', 'sql', 'db', 'postgres', 'postgresql', 'sql server', 'mssql', 'mysql', 'mariadb', 'table', 'query', 'historian'], route: { kind: 'connect', connector: 'sql' } },
  { id: 'file', family: 'apps', label: 'File', protocol: 'CSV · JSON', icon: 'file', about: 'Upload a list: an asset register, a plan, an export.', keywords: ['file', 'csv', 'json', 'excel', 'upload', 'list', 'register', 'spreadsheet'], route: { kind: 'connect', connector: 'file' } },
  { id: 'erp', family: 'apps', label: 'ERP or maintenance system', protocol: 'SAP S/4HANA · Maximo · REST', icon: 'briefcase', about: 'Equipment, work orders and notifications from the ERP.', keywords: ['erp', 'sap', 'maximo', 'maintenance', 'work order', 'cmms', 'equipment'], route: { kind: 'connect', connector: 'erp' } },

  // ── Cameras & video AI
  { id: 'camera', family: 'cameras', label: 'IP camera', protocol: 'RTSP / ONVIF', icon: 'cctv', about: 'A fixed or PTZ camera: placed on the site, streamed through a site agent.', keywords: ['camera', 'cctv', 'rtsp', 'onvif', 'ptz', 'video', 'nvr', 'hikvision', 'axis', 'dahua'], route: { kind: 'page', tab: 'cameras' } },
  { id: 'va-events', family: 'cameras', label: 'Video analytics events', protocol: 'Webhook · JSON', icon: 'eye', about: 'Detections an AI box or video platform sends: people, PPE, vehicles, smoke.', keywords: ['video analytics', 'ai', 'detection', 'ppe', 'smoke', 'intrusion', 'analytics', 'vms'], route: { kind: 'connect', connector: 'webhook' } },

  // ── People
  { id: 'register', family: 'people', label: 'A list or register', protocol: 'CSV upload', icon: 'file', about: 'Operators, crews, contractors, assets: a list people keep.', keywords: ['roster', 'crew', 'operator', 'employee', 'contractor', 'register', 'list', 'people', 'staff'], route: { kind: 'connect', connector: 'file' } },
  { id: 'form', family: 'people', label: 'Form or manual reading', protocol: 'Phone or tablet', icon: 'edit', about: 'Readings, inspections and checklists someone fills in on a phone, per shift.', keywords: ['form', 'user input', 'manual', 'reading', 'inspection', 'checklist', 'pre-start', 'shift', 'log', 'person'], route: { kind: 'planned', waits: 'forms', needs: ['Who fills it in (a role)', 'The questions or readings', 'How often (per shift, per day)'] } },
];

export const optionOf = (id: string) => OPTIONS.find((o) => o.id === id);
export const familyOf = (id: FamilyId) => FAMILIES.find((f) => f.id === id)!;

/** "What is it?": options ranked by how well the words match. Empty when nothing matches. */
export function suggest(text: string, limit = 4): Option[] {
  const words = text
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter((w) => w.length > 1);
  if (!words.length) return [];
  const q = text.toLowerCase();
  const scored = OPTIONS.map((o) => {
    let n = 0;
    for (const k of o.keywords) {
      if (k.includes(' ') ? q.includes(k) : words.includes(k)) n += 3;
      else if (words.some((w) => w.length > 3 && (k.startsWith(w) || w.startsWith(k)))) n += 1;
    }
    if (words.some((w) => o.label.toLowerCase().split(/\W+/).includes(w))) n += 2;
    if (o.template && n) n += 1;
    return { o, n };
  }).filter((x) => x.n > 0);
  return scored.sort((a, b) => b.n - a.n).slice(0, limit).map((x) => x.o);
}

// ── many objects of one kind

/** One object to add when adding many: its id, an optional name, and the settings that differ. */
export interface BulkRow {
  id: string;
  name?: string;
  values: Record<string, string>;
}

/** Parse pasted rows: "id, name, host, unit" (comma, semicolon or tab; a header row is skipped when it names the columns). */
export function parseBulk(text: string, columns: string[]): BulkRow[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const split = (l: string) => l.split(/\t|;|,/).map((c) => c.trim());
  const all = ['id', 'name', ...columns];
  let rows = lines.map(split);
  if (rows[0] && rows[0][0]?.toLowerCase() === 'id') rows = rows.slice(1);
  return rows
    .filter((r) => r[0])
    .map((r) => ({ id: r[0], name: r[1] || undefined, values: Object.fromEntries(all.slice(2).map((c, i) => [c, r[i + 2] ?? '']).filter(([, v]) => v !== '')) }));
}

/** Problems with the rows: missing ids, duplicates, a per-object setting left empty. */
export function bulkProblems(rows: BulkRow[], columns: string[], required: string[] = []): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.id)) out.push(`${r.id} is listed twice`);
    seen.add(r.id);
    for (const c of columns) if (required.includes(c) && !r.values[c]) out.push(`${r.id}: ${c} is empty`);
  }
  return out;
}

/** Fill {id} in text settings (e.g. OPC UA node ids "ns=2;s={id}.Speed"). */
export function fillId(settings: Record<string, unknown>, id: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(settings).map(([k, v]) => [k, typeof v === 'string' ? v.replaceAll('{id}', id) : v]));
}

/** Connectors whose source describes one object (it has a "subject" setting). */
export const ONE_OBJECT_PER_SOURCE = new Set(['opcua', 'modbus', 'ssh']);

/**
 * The sources for objects of one kind: one source per object for connectors
 * that read one device each (OPC UA, Modbus), the shared settings plus the
 * row's own; one source for everything else (each record names its object).
 */
export function sourcesFor(p: { base: string; label: string; connector: string; settings: Record<string, unknown>; streams: StreamDef[]; runsOn: SourceDef['runsOn']; agentId?: string; rows: BulkRow[]; taken: { id: string }[] }): SourceDef[] {
  const common = { connector: p.connector, runsOn: p.runsOn, ...(p.agentId ? { agentId: p.agentId } : {}), owner: 'Client', enabled: true };
  if (!ONE_OBJECT_PER_SOURCE.has(p.connector) || !p.rows.length) return [{ id: uniqueId(p.base, p.taken), label: p.label, settings: p.settings, streams: p.streams, ...common }];
  const taken = [...p.taken];
  return p.rows.map((r) => {
    const values = Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, numeric(p.connector, k) && v !== '' && Number.isFinite(Number(v)) ? Number(v) : v]));
    const s: SourceDef = { id: uniqueId(`${p.base}-${r.id}`, taken), label: `${p.label} · ${r.name ?? r.id}`, settings: fillId({ ...p.settings, ...values, subject: r.id }, r.id), streams: p.streams, ...common };
    taken.push(s);
    return s;
  });
}

const numeric = (connector: string, key: string) => (connector === 'modbus' && (key === 'unitId' || key === 'port')) || key === 'port';

export function uniqueId(label: string, taken: { id: string }[]): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'source';
  let id = base;
  for (let i = 2; taken.some((s) => s.id === id); i++) id = `${base}-${i}`;
  return id;
}

// ── what a device will send, before it can be reached from here

const MODBUS_TYPES: Record<string, PropertyType> = { bool: 'boolean', int16: 'integer', uint16: 'integer', int32: 'integer', uint32: 'integer', float32: 'number' };

/** The "health" stream the agent sends for a PLC (OPC UA and Modbus), when switched on. */
export const HEALTH_STREAM = 'health';
const HEALTH_COMMON: FieldDef[] = [
  { path: 'online', type: 'boolean' },
  { path: 'responseMs', type: 'number', unit: 'ms' },
  { path: 'errors', type: 'integer' },
  { path: 'consecutiveFailures', type: 'integer' },
  { path: 'lastError', type: 'string' },
  { path: 'lastGoodAt', type: 'timestamp' },
  { path: 'onlineForS', type: 'integer', unit: 's' },
];
export function healthFields(connector: string): FieldDef[] {
  if (connector === 'opcua')
    return [...HEALTH_COMMON, { path: 'serverState', type: 'string' }, { path: 'clockDriftS', type: 'number', unit: 's' }, { path: 'serverUptimeS', type: 'integer', unit: 's' }, { path: 'productName', type: 'string' }, { path: 'softwareVersion', type: 'string' }];
  if (connector === 'modbus') return [...HEALTH_COMMON, { path: 'exceptionCode', type: 'integer' }];
  if (connector === 'ssh') return HEALTH_COMMON;
  return [];
}

/** What the agent reads from a Linux server over SSH (agent/src/connectors/ssh.ts). */
export const SSH_FIELDS: FieldDef[] = [
  { path: 'hostname', type: 'string' },
  { path: 'os', type: 'string' },
  { path: 'cores', type: 'integer' },
  { path: 'cpuPct', type: 'number', unit: '%' },
  { path: 'load1', type: 'number' },
  { path: 'load5', type: 'number' },
  { path: 'load15', type: 'number' },
  { path: 'memTotalMb', type: 'integer', unit: 'MB' },
  { path: 'memUsedMb', type: 'integer', unit: 'MB' },
  { path: 'memUsedPct', type: 'number', unit: '%' },
  { path: 'swapUsedPct', type: 'number', unit: '%' },
  { path: 'diskMount', type: 'string' },
  { path: 'diskUsedPct', type: 'number', unit: '%' },
  { path: 'diskUsedGb', type: 'number', unit: 'GB' },
  { path: 'diskTotalGb', type: 'number', unit: 'GB' },
  { path: 'diskFreeGb', type: 'number', unit: 'GB' },
  { path: 'fullestDisk', type: 'string' },
  { path: 'fullestDiskPct', type: 'number', unit: '%' },
  { path: 'uptimeH', type: 'number', unit: 'h' },
];

/**
 * Applies an option's ready-made twin to a type: labels, units, card order and
 * colour limits on the properties its fields map to (kept where already set,
 * unless the type is `fresh`: made by this wizard), and its alerts. `propOf`
 * gives the property a field landed on.
 */
export function applyHints(d: { objectTypes: { id: string; label: string; properties: { id: string; label: string; unit?: string; decimals?: number; thresholds?: { warn: number; alarm: number }; cardOrder?: number }[] }[]; rules: { id: string }[] }, typeId: string, option: Option, propOf: (field: string) => string | undefined, fresh: boolean) {
  const t = d.objectTypes.find((x) => x.id === typeId);
  if (!t) return;
  // A type made just now gets the ready-made card; an existing one keeps its own.
  if (fresh) for (const p of t.properties) delete p.cardOrder;
  for (const [field, h] of Object.entries(option.props ?? {})) {
    const p = t.properties.find((x) => x.id === propOf(field));
    if (!p) continue;
    if (h.label && (fresh || !p.label)) p.label = h.label;
    if (h.unit && !p.unit) p.unit = h.unit;
    if (h.decimals !== undefined && p.decimals === undefined) p.decimals = h.decimals;
    if (h.thresholds && !p.thresholds) p.thresholds = { ...h.thresholds };
    if (fresh && h.cardOrder !== undefined) p.cardOrder = h.cardOrder;
  }
  const short: Record<string, string> = { cpuPct: 'cpu', memUsedPct: 'ram', fullestDiskPct: 'disk', diskUsedPct: 'disk' };
  for (const a of option.alerts ?? []) {
    const prop = propOf(a.field);
    const id = `${typeId}-${a.id}`;
    if (!prop || d.rules.some((r) => r.id === id)) continue;
    let message = a.message;
    for (const [f, k] of Object.entries(short)) {
      const pp = propOf(f);
      if (pp) message = message.replaceAll(`{${k}}`, `{${pp}}`);
    }
    (d.rules as unknown[]).push({ id, label: `${t.label}: ${a.label}`, objectType: typeId, when: a.when.replaceAll('{p}', prop), forSeconds: a.forSeconds, severity: a.severity, autoClear: true, enabled: true, message });
  }
}

/** A rule that raises an alert when a monitored device stops answering. */
export function offlineRule(typeId: string, typeLabel: string, onlineProp: string, errorProp?: string) {
  return {
    id: `${typeId}-offline`,
    label: `${typeLabel} not answering`,
    objectType: typeId,
    when: `${onlineProp} == false`,
    forSeconds: 30,
    severity: 'critical' as const,
    autoClear: true,
    enabled: true,
    message: `{id} does not answer${errorProp ? `: {${errorProp}}` : ''}.`,
  };
}

/**
 * The stream a source will produce, worked out from its settings, for
 * connectors that are tested on site (Modbus registers, OPC UA tags). Lets the
 * Atlas step go ahead before the agent has looked at the device.
 */
export function expectedStreams(connector: string, settings: Record<string, unknown>): StreamDef[] {
  const lines = (v: unknown) =>
    String(v ?? '')
      .split(/[\n,]/)
      .map((l) => l.trim())
      .filter((l) => l.includes('='));
  const health: StreamDef[] = (connector === 'modbus' || connector === 'opcua' || connector === 'ssh') && settings.health !== false ? [{ id: HEALTH_STREAM, label: connector === 'ssh' ? 'Server health' : 'PLC health', fields: healthFields(connector) }] : [];
  if (connector === 'ssh') return [{ id: 'host', label: 'Server readings', fields: SSH_FIELDS }, ...health];
  if (connector === 'modbus') {
    const fields: FieldDef[] = lines(settings.registers).map((l) => {
      const [name, rest] = l.split('=').map((x) => x.trim());
      const type = rest?.split(':')[1]?.split('*')[0]?.trim().toLowerCase() ?? 'uint16';
      const scaled = /\*/.test(rest ?? '');
      return { path: name, type: scaled ? 'number' : (MODBUS_TYPES[type] ?? 'number') };
    });
    return [...(fields.length ? [{ id: 'registers', label: 'Registers', fields }] : []), ...health];
  }
  if (connector === 'opcua') {
    const fields: FieldDef[] = lines(settings.tags).map((l) => ({ path: l.split('=')[0].trim(), type: /running|alarm|fault|on$|stop/i.test(l.split('=')[0]) ? 'boolean' : 'number' }));
    return [...(fields.length ? [{ id: 'tags', label: 'Tags', fields }] : []), ...health];
  }
  return [];
}
