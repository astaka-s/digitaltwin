import type { KitDef, ObjectTypeDef, PropertyDef, PropertyType } from '@platform/contracts';

/**
 * Parts that go on machines and poles: trackers, routers, tablets, engine
 * telematics, cameras, power. Each is its own object with its own
 * identifier and health; kits register them with a host in one go. The
 * readings about the machine (fuel, engine hours) land on the machine; the
 * readings about the device (signal, battery) on the device.
 */

const attr = (id: string, label: string, more: Partial<PropertyDef> = {}): PropertyDef => ({ id, label, type: 'string', kind: 'attribute', systemOfRecord: 'static', ...more });
const tel = (id: string, label: string, type: PropertyType = 'number', more: Partial<PropertyDef> = {}): PropertyDef => ({ id, label, type, kind: 'telemetry', systemOfRecord: 'sensor', ...more });
const online = tel('online', 'Online', 'boolean', { cardOrder: 1 });
const name = attr('name', 'Name');
const model = attr('model', 'Model', { optional: true });

const part = (id: string, label: string, icon: string, family: ObjectTypeDef['family'], properties: PropertyDef[], description: string): ObjectTypeDef => ({
  id,
  label,
  plural: `${label}s`,
  family,
  icon,
  description,
  titleTemplate: '{name}',
  statusProperty: properties.some((p) => p.id === 'online') ? 'online' : undefined,
  category: 'Devices',
  properties,
});

export const PART_TYPES: ObjectTypeDef[] = [
  {
    id: 'cctv-pole',
    label: 'Mobile CCTV pole',
    plural: 'Mobile CCTV poles',
    family: 'asset',
    icon: 'cctv',
    description: 'A relocatable mast with its own camera, network and solar power.',
    titleTemplate: '{name}',
    zoneProperty: 'zone',
    category: 'Cameras',
    render3d: { kind: 'marker' },
    properties: [name, attr('zone', 'Area', { systemOfRecord: 'platform' }), model, tel('position', 'Position', 'vec3', { systemOfRecord: 'platform', optional: true })],
  },
  part('gps-tracker', 'GPS tracker', 'gps', 'device', [name, attr('imei', 'IMEI', { identifier: true }), model, online, tel('gsmSignal', 'Cellular signal', 'number', { unit: '%', cardOrder: 2 })], 'Reports where the machine is; the position goes on the machine.'),
  part('cell-router', 'Cellular router', 'server', 'device', [name, attr('serial', 'Serial number', { identifier: true }), attr('mac', 'MAC address', { identifier: true, optional: true }), model, online, tel('signalDbm', 'Signal', 'number', { unit: 'dBm', cardOrder: 2 }), tel('wifiClients', 'Wi-Fi clients', 'integer', { cardOrder: 3 })], 'Cellular to Wi-Fi router (e.g. Teltonika): the data path of everything on board.'),
  part('tablet', 'Operator tablet', 'chip', 'device', [name, attr('serial', 'Serial number', { identifier: true }), model, online, tel('batteryPct', 'Battery', 'number', { unit: '%', cardOrder: 2 })], 'The screen in the cab.'),
  part('dispatch-app', 'Dispatch app', 'layers', 'software', [name, attr('version', 'Version', { optional: true }), online, tel('duty', 'Current duty', 'string', { cardOrder: 2, optional: true })], 'The operator’s dispatch screen: duty, area, messages.'),
  part('engine-telematics', 'Engine telematics', 'gauge', 'device', [name, attr('machineSerial', 'Machine serial / PIN', { identifier: true }), attr('maker', 'Maker', { optional: true }), online], 'Engine data from the maker’s cloud (ISO 15143-3) or an on-board reader; engine readings go on the machine.'),
  part('driver-camera', 'Driver camera', 'eye', 'device', [name, attr('serial', 'Serial number', { identifier: true }), online], 'Watches the driver for fatigue and distraction.'),
  part('pole-camera', 'Pole camera', 'cctv', 'device', [name, attr('serial', 'Serial number', { identifier: true }), model, online], 'The camera on a mobile pole.'),
  part('antenna', 'Sector antenna', 'wave', 'device', [name, model, attr('azimuthDeg', 'Pointing', { type: 'number', unit: '°', optional: true }), attr('beamDeg', 'Beam width', { type: 'number', unit: '°', optional: true })], 'Gives the router’s Wi-Fi a sector of coverage.'),
  part('battery', 'Battery bank', 'bolt', 'device', [name, attr('capacityKwh', 'Capacity', { type: 'number', unit: 'kWh' }), tel('socPct', 'Charge', 'number', { unit: '%', cardOrder: 1, bar: { max: 100 }, thresholds: { warn: 30, alarm: 15, direction: 'below' } }), tel('voltageV', 'Voltage', 'number', { unit: 'V', cardOrder: 2 })], 'Stores the solar power for the night.'),
  part('inverter', 'DC-AC inverter', 'plug', 'device', [name, attr('serial', 'Serial number', { identifier: true, optional: true }), model, online, tel('outputW', 'Output', 'number', { unit: 'W', cardOrder: 2 })], 'Turns the battery’s DC into AC for the equipment.'),
  part('solar-array', 'Solar array', 'sun', 'device', [name, attr('ratedKw', 'Rated power', { type: 'number', unit: 'kW' }), tel('powerW', 'Power now', 'number', { unit: 'W', cardOrder: 1 })], 'Charges the battery.'),
];

export const KITS: KitDef[] = [
  {
    id: 'mobile-equipment',
    label: 'Mobile equipment kit',
    description: 'Tracker, router, operator tablet with the dispatch app, engine telematics and driver camera.',
    appliesTo: ['vehicle', 'excavator', 'wheel-loader'],
    parts: [
      { slot: 'tracker', label: 'GPS tracker', type: 'gps-tracker', required: true },
      { slot: 'router', label: 'Router', type: 'cell-router', required: true, mount: { y: 3 } },
      { slot: 'tablet', label: 'Tablet', type: 'tablet', links: [{ kind: 'depends-on', to: 'router', medium: 'data', via: 'wifi' }] },
      { slot: 'app', label: 'Dispatch app', type: 'dispatch-app', links: [{ kind: 'runs-on', to: 'tablet' }] },
      { slot: 'engine', label: 'Engine telematics', type: 'engine-telematics' },
      { slot: 'camera', label: 'Driver camera', type: 'driver-camera', links: [{ kind: 'depends-on', to: 'tablet', medium: 'data', via: 'USB' }] },
    ],
  },
  {
    id: 'cctv-pole',
    label: 'CCTV pole kit',
    description: 'Camera, router as access point with a sector antenna, and the solar power chain.',
    appliesTo: ['cctv-pole'],
    parts: [
      { slot: 'camera', label: 'Camera', type: 'pole-camera', required: true, mount: { y: 8 }, links: [{ kind: 'depends-on', to: 'router', medium: 'data', via: 'ethernet' }, { kind: 'depends-on', to: 'inverter', medium: 'power', via: '230 V AC' }] },
      { slot: 'router', label: 'Router', type: 'cell-router', required: true, mount: { y: 2 }, links: [{ kind: 'depends-on', to: 'inverter', medium: 'power', via: '230 V AC' }] },
      { slot: 'antenna', label: 'Sector antenna', type: 'antenna', mount: { y: 7 }, links: [{ kind: 'depends-on', to: 'router', medium: 'data', via: 'coax' }] },
      { slot: 'inverter', label: 'Inverter', type: 'inverter', links: [{ kind: 'depends-on', to: 'battery', medium: 'power', via: '48 V DC' }] },
      { slot: 'battery', label: 'Battery', type: 'battery', links: [{ kind: 'depends-on', to: 'solar', medium: 'power', via: 'charge controller' }] },
      { slot: 'solar', label: 'Solar array', type: 'solar-array', mount: { y: 5 } },
    ],
  },
];
