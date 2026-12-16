import type { AddRecipe, RecipeConnect, RecipeGroup } from '@platform/contracts';
import { VOCABULARY } from '../lib/industry';

/**
 * Mock-up of the simpler Add flow: the things people add, by what they are.
 * The general recipes are here; the industry package adds its own (mining
 * adds dump trucks and crushers). Pure data; nothing here talks to a device.
 */

export type Recipe = AddRecipe;
export type Group = RecipeGroup;
export const GROUPS: Group[] = ['Vehicles', 'Equipment', 'Sensors', 'IT & network', 'Safety', 'People'];

const tracker = (product: string): RecipeConnect => ({
  kind: 'device',
  ask: { label: 'Its IMEI', placeholder: '15 digits, on the tracker’s label', hint: 'The tracker sends it with every message; that is how we know which vehicle is which.' },
  settings: [
    ['Server', 'gw.oculus-twin.app'],
    ['Port', '5027 (TCP)'],
    ['Protocol', product],
  ],
  where: 'In the tracker’s setup app (Teltonika Configurator, or by SMS), under GPRS › Server settings.',
});

const GENERAL: Recipe[] = [
  // Vehicles
  {
    id: 'vehicle', group: 'Vehicles', label: 'Vehicle', icon: 'truck', about: 'Cars, vans, trucks, buses or forklifts: where they are and how fast they go.', keywords: ['vehicle', 'lv', 'pickup', 'car', 'van', 'truck', 'bus', 'forklift'], prefix: 'VH', moves: true,
    connect: tracker('Teltonika (Codec 8)'),
    values: [{ label: 'Speed', unit: 'km/h', base: 35, jitter: 10 }, { label: 'Fuel', unit: '%', base: 80, jitter: 1 }],
    alerts: ['Speeding in a zone', 'Entered a restricted zone'],
    look: 'A vehicle on the 3D map', makes: ['Source: GPS trackers', 'Twin type: Vehicle', 'Mapping', '2 alert rules'],
    trouble: 'The tracker has not reported yet: check the server address and port in its setup app.',
  },
  // Equipment
  {
    id: 'pump', group: 'Equipment', label: 'Pump', icon: 'wave', about: 'Process, transfer or dewatering pump: running, flow, level and motor current.', keywords: ['pump', 'sump', 'dewatering', 'water'], prefix: 'PMP', moves: false,
    connect: { kind: 'read', ask: { label: 'Address of its PLC or controller', placeholder: 'e.g. 10.0.4.11', hint: 'The IP address on the plant network. Ask the electrician, or read it on the panel’s screen.' }, found: 'Found a Modbus controller · 8 values (level, flow, current, running…)' },
    values: [{ label: 'Running', base: 1, jitter: 0 }, { label: 'Flow', unit: 'm³/h', base: 212, jitter: 12 }, { label: 'Tank level', unit: '%', base: 47, jitter: 2, warn: 85 }, { label: 'Motor current', unit: 'A', base: 61, jitter: 3, warn: 90 }],
    alerts: ['Level high', 'Pump stopped while level rises', 'Motor overcurrent', 'Not answering'],
    look: 'A pump on the site, its light shows its status', makes: ['Source: Modbus TCP (read by the site gateway)', 'Twin type: Pump', 'Mapping', '4 alert rules'],
    trouble: 'The site gateway cannot reach that address. Check the IP, and that the controller allows Modbus on port 502.',
  },
  {
    id: 'conveyor', group: 'Equipment', label: 'Conveyor', icon: 'layers', about: 'Belt speed, tonnes per hour, motor current and trips.', keywords: ['conveyor', 'belt', 'cv', 'tph'], prefix: 'CV', moves: false,
    connect: { kind: 'read', ask: { label: 'Address of the plant PLC', placeholder: 'e.g. 10.0.4.20', hint: 'The PLC that runs the belt. We find its tags by ourselves.' }, found: 'Found an OPC UA server (Siemens S7-1500) · 24 tags for this belt' },
    values: [{ label: 'Belt speed', unit: 'm/s', base: 3.2, jitter: 0.1, decimals: 1 }, { label: 'Throughput', unit: 't/h', base: 1180, jitter: 60 }, { label: 'Motor current', unit: 'A', base: 207, jitter: 8, warn: 260 }],
    alerts: ['Belt tripped', 'Motor overcurrent', 'Not answering'],
    look: 'Its conveyor lights up on the site', makes: ['Source: OPC UA (read by the site gateway)', 'Twin type: Conveyor', 'Mapping', '3 alert rules'],
    trouble: 'The site gateway cannot reach the PLC. Check the address, and that OPC UA is switched on in the PLC (port 4840).',
  },
  {
    id: 'weighbridge', group: 'Equipment', label: 'Weighbridge', icon: 'truck', about: 'Live weight and each weighing ticket.', keywords: ['weighbridge', 'scale', 'weight', 'ticket', 'wb'], prefix: 'WB', moves: false,
    connect: { kind: 'read', ask: { label: 'Address of the weight indicator', placeholder: 'e.g. 10.0.5.3', hint: 'The box next to the scale that shows the weight; its IP is in its menu.' }, found: 'Found a weight indicator · live weight and stable flag' },
    values: [{ label: 'Weight', unit: 't', base: 41.2, jitter: 0.4, decimals: 1 }, { label: 'Tickets today', base: 212, jitter: 0 }],
    alerts: ['Overloaded', 'Not answering'],
    look: 'The weighbridge on the site shows each vehicle’s weight', makes: ['Source: Modbus TCP', 'Twin type: Weighbridge', 'Mapping', '2 alert rules'],
    trouble: 'The site gateway cannot reach the indicator: check its address.',
  },
  {
    id: 'power-meter', group: 'Equipment', label: 'Power meter', icon: 'bolt', about: 'Power, energy and voltage of a feeder, genset or substation.', keywords: ['power', 'meter', 'energy', 'kwh', 'genset', 'generator', 'substation'], prefix: 'PM', moves: false,
    connect: { kind: 'read', ask: { label: 'Address of the meter', placeholder: 'e.g. 10.0.6.8', hint: 'On the meter’s screen under Communication.' }, found: 'Found a power meter · 12 values' },
    values: [{ label: 'Power', unit: 'kW', base: 846, jitter: 30 }, { label: 'Voltage', unit: 'V', base: 398, jitter: 2 }, { label: 'Power factor', base: 0.93, jitter: 0.01, decimals: 2 }],
    alerts: ['Voltage out of range', 'Not answering'],
    look: 'A cabinet on the site', makes: ['Source: Modbus TCP', 'Twin type: Power meter', 'Mapping', '2 alert rules'],
    trouble: 'The site gateway cannot reach the meter: check its address.',
  },
  // Sensors
  {
    id: 'weather', group: 'Sensors', label: 'Weather station', icon: 'wave', about: 'Rain, wind and temperature on the site.', keywords: ['weather', 'rain', 'wind', 'temperature', 'station'], prefix: 'WX', moves: false,
    connect: { kind: 'device', ask: { label: 'Its serial number', placeholder: 'on the station’s label', hint: 'So we know which station is which.' }, settings: [['Broker', 'mqtt.oculus-twin.app:8883'], ['Topic', 'site/weather/<serial>'], ['User / password', 'shown once you press Next']], where: 'In the station’s web page, under Upload or MQTT.' },
    values: [{ label: 'Rain', unit: 'mm/h', base: 2.4, jitter: 0.8, decimals: 1, warn: 20 }, { label: 'Wind', unit: 'm/s', base: 6.1, jitter: 1.2, decimals: 1, warn: 15 }, { label: 'Temperature', unit: '°C', base: 29, jitter: 0.4, decimals: 1 }],
    alerts: ['Heavy rain', 'Strong wind', 'Silent for 30 min'],
    look: 'A mast on the site', makes: ['Source: MQTT (our broker)', 'Twin type: Weather station', 'Mapping', '3 alert rules'],
    trouble: 'Nothing has arrived on its topic. Check the broker address and that the station has internet.',
  },
  {
    id: 'water-level', group: 'Sensors', label: 'Water level sensor', icon: 'wave', about: 'Tank, sump or river level from a wireless sensor.', keywords: ['water', 'level', 'sump', 'river', 'lora', 'lorawan', 'flood'], prefix: 'WL', moves: false,
    connect: { kind: 'device', ask: { label: 'Its DevEUI', placeholder: '16 hex characters, on the sensor', hint: 'The wireless id on the sensor’s label.' }, settings: [['Network', 'our LoRaWAN gateway at the site'], ['Join', 'OTAA, keys shown once you press Next']], where: 'Scan its QR code with the sensor maker’s app.' },
    values: [{ label: 'Level', unit: 'm', base: 2.4, jitter: 0.05, decimals: 2, warn: 4 }, { label: 'Battery', unit: '%', base: 88, jitter: 0 }],
    alerts: ['Level rising fast', 'Battery low', 'Silent for 1 h'],
    look: 'A pole on the site', makes: ['Source: LoRaWAN', 'Twin type: Water level sensor', 'Mapping', '3 alert rules'],
    trouble: 'The sensor has not joined yet. It joins within a few minutes when it is in range of the site gateway.',
  },
  {
    id: 'dust', group: 'Sensors', label: 'Dust monitor', icon: 'wave', about: 'PM10 and PM2.5 near roads, plants or neighbours.', keywords: ['dust', 'pm10', 'pm2.5', 'air', 'quality', 'environment'], prefix: 'DM', moves: false,
    connect: { kind: 'device', ask: { label: 'Its serial number', placeholder: 'on the monitor', hint: 'So we know which monitor is which.' }, settings: [['Send to', 'https://gw.oculus-twin.app/in/<token>'], ['Every', '1 minute']], where: 'In the monitor’s cloud or web page, under Data forwarding.' },
    values: [{ label: 'PM10', unit: 'µg/m³', base: 64, jitter: 8, warn: 150 }, { label: 'PM2.5', unit: 'µg/m³', base: 21, jitter: 3, warn: 55 }],
    alerts: ['Dust above the limit', 'Silent for 30 min'],
    look: 'A mast on the site', makes: ['Source: Webhook (our address)', 'Twin type: Dust monitor', 'Mapping', '2 alert rules'],
    trouble: 'Nothing has arrived at its address yet. Check the address was copied whole.',
  },
  // IT & network
  {
    id: 'server', group: 'IT & network', label: 'Server', icon: 'server', about: 'CPU, memory, disk and uptime of a Linux server.', keywords: ['server', 'linux', 'ubuntu', 'vm', 'vps', 'cpu', 'ram', 'disk', 'storage'], prefix: 'SRV', moves: false,
    connect: { kind: 'line', what: 'It installs a small reporter (a 40-line script and a timer) that sends CPU, memory and disk every 15 s. Nothing else on the server changes; remove it any time with: sudo twin-reporter remove' },
    values: [{ label: 'CPU', unit: '%', base: 14, jitter: 6, warn: 90 }, { label: 'RAM used', unit: '%', base: 41, jitter: 2, warn: 90 }, { label: 'Disk used', unit: '%', base: 40, jitter: 0, warn: 85 }, { label: 'Up for', unit: 'days', base: 23, jitter: 0 }],
    alerts: ['CPU high for 5 min', 'Memory almost full', 'Disk filling up', 'Not reporting'],
    look: 'A cabinet on the site', makes: ['Source: Server reporter (push)', 'Twin type: Server (19 values)', 'Mapping', '4 alert rules'],
    trouble: 'No report yet. The line must run with sudo; run it again and wait 15 seconds.',
  },
  {
    id: 'router', group: 'IT & network', label: 'Router or switch', icon: 'globe', about: 'Up or down, traffic, CPU and temperature.', keywords: ['router', 'switch', 'network', 'mikrotik', 'cisco', 'snmp'], prefix: 'NET', moves: false,
    connect: { kind: 'read', ask: { label: 'Its IP address', placeholder: 'e.g. 10.0.0.1', hint: 'The address you use to log in to it.' }, found: 'Found a MikroTik router (SNMP) · 9 values' },
    values: [{ label: 'Up', base: 1, jitter: 0 }, { label: 'Traffic', unit: 'Mbit/s', base: 182, jitter: 30 }, { label: 'CPU', unit: '%', base: 11, jitter: 4, warn: 80 }],
    alerts: ['Down', 'Link saturated', 'Hot'],
    look: 'A cabinet on the site', makes: ['Source: SNMP (read by the site gateway)', 'Twin type: Router', 'Mapping', '3 alert rules'],
    trouble: 'It does not answer SNMP. Switch SNMP on in the router (read-only community “public” is enough).',
  },
  {
    id: 'radio', group: 'IT & network', label: 'Radio link', icon: 'link', about: 'Signal and lost packets of a microwave or Wi-Fi link.', keywords: ['radio', 'microwave', 'link', 'ptp', 'wireless', 'ubiquiti', 'cambium'], prefix: 'RL', moves: false,
    connect: { kind: 'read', ask: { label: 'IP address of one end', placeholder: 'e.g. 10.0.0.30', hint: 'Either radio of the pair.' }, found: 'Found a Cambium PTP radio · both ends · 7 values' },
    values: [{ label: 'Signal', unit: 'dBm', base: -61, jitter: 2 }, { label: 'Lost packets', unit: '%', base: 0.4, jitter: 0.3, decimals: 1, warn: 5 }],
    alerts: ['Signal weak', 'Link down'],
    look: 'A line between two masts', makes: ['Source: SNMP', 'Twin type: Radio link', 'Mapping', '2 alert rules'],
    trouble: 'It does not answer SNMP: switch it on in the radio’s web page.',
  },
  // Safety
  {
    id: 'camera', group: 'Safety', label: 'Camera', icon: 'cctv', about: 'A fixed or PTZ camera on the wall and in the 3D site.', keywords: ['camera', 'cctv', 'ptz', 'video', 'hikvision', 'axis', 'dahua'], prefix: 'CAM', moves: false,
    connect: { kind: 'read', ask: { label: 'Its IP address', placeholder: 'e.g. 10.0.7.14', hint: 'We find its video stream ourselves (ONVIF); you may be asked its password.' }, found: 'Found a Hikvision camera · main and sub stream · PTZ' },
    values: [{ label: 'Online', base: 1, jitter: 0 }, { label: 'Bitrate', unit: 'Mbit/s', base: 3.8, jitter: 0.4, decimals: 1 }],
    alerts: ['Camera offline'],
    look: 'A camera on its pole, with its view cone', makes: ['Camera (through the site gateway)', 'Placed on the 3D site', '1 alert rule'],
    trouble: 'No video yet. Check the address, and that ONVIF is on in the camera.',
  },
  {
    id: 'ai-box', group: 'Safety', label: 'AI camera box', icon: 'eye', about: 'Detections from video AI: no hard hat, person in zone, smoke.', keywords: ['ai', 'analytics', 'ppe', 'hard hat', 'smoke', 'detection', 'nvr'], prefix: 'AI', moves: false,
    connect: { kind: 'device', ask: { label: 'Its name or serial', placeholder: 'e.g. Plant AI box 1', hint: 'So we know which box sent a detection.' }, settings: [['Send events to', 'https://gw.oculus-twin.app/in/<token>'], ['Format', 'JSON']], where: 'In the box’s web page, under Event push or HTTP notification.' },
    values: [{ label: 'Detections today', base: 37, jitter: 0 }, { label: 'Cameras watched', base: 4, jitter: 0 }],
    alerts: ['No hard hat', 'Person in a danger zone', 'Smoke or fire'],
    look: 'Detections on the cameras and the alerts list', makes: ['Source: Webhook (our address)', 'Mapping: detections → Alerts', '3 alert rules'],
    trouble: 'No event yet. Trigger one (walk past a camera) and check the address was copied whole.',
  },
  // People
  {
    id: 'crew', group: 'People', label: 'Crew list', icon: 'user', about: 'Operators, drivers and staff, with their licences and shifts.', keywords: ['crew', 'operator', 'driver', 'roster', 'employee', 'people', 'staff'], prefix: 'CREW', moves: false,
    connect: { kind: 'people', how: 'list', ask: 'Upload the spreadsheet you already keep (Excel or CSV). We match the columns ourselves; you check them.' },
    values: [{ label: 'People', base: 146, jitter: 0 }, { label: 'On shift', base: 52, jitter: 0 }],
    alerts: ['Licence expires within 30 days'],
    look: 'Names on vehicles and machines in Vision', makes: ['Source: File upload', 'Twin type: Crew member', 'Mapping', '1 alert rule'],
    trouble: 'Some rows have no id: give each person a staff number in the sheet.',
  },
  {
    id: 'checklist', group: 'People', label: 'Shift checklist', icon: 'edit', about: 'Pre-start checks or manual readings someone fills in on a phone.', keywords: ['checklist', 'form', 'pre-start', 'inspection', 'manual', 'reading'], prefix: 'CHK', moves: false,
    connect: { kind: 'people', how: 'form', ask: 'Pick who fills it in and when; they get a link on their phone.' },
    values: [{ label: 'Done this shift', unit: '%', base: 86, jitter: 0, warn: 0 }],
    alerts: ['Check not done by 07:30', 'A check failed'],
    look: 'Its status on each machine in Vision', makes: ['Form: Pre-start checklist', 'Twin type values on each machine', '2 alert rules'],
    trouble: 'Nobody has filled it in yet this shift.',
  },
];

/** Every recipe: the general ones and the industry's, in catalogue order. */
export const RECIPES: Recipe[] = GROUPS.flatMap((g) => [...GENERAL, ...VOCABULARY.recipes].filter((r) => r.group === g));

/** Recipes matching what someone typed, best first. */
export function findRecipes(q: string): Recipe[] {
  const words = q.toLowerCase().split(/[^a-z0-9.+-]+/).filter((w) => w.length > 1);
  if (!words.length) return RECIPES;
  return RECIPES.map((r) => {
    let n = 0;
    for (const w of words) {
      if (r.label.toLowerCase().includes(w)) n += 3;
      if (r.keywords.some((k) => k === w || k.startsWith(w))) n += 2;
      if (r.about.toLowerCase().includes(w)) n += 1;
    }
    return { r, n };
  })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .map((x) => x.r);
}

/** Places a user can pick without hunting on the map (site metres). */
export const LANDMARKS = VOCABULARY.landmarks;
