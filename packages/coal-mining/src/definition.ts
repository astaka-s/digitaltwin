import type { CameraDef, DataPackageDef, OperationsDef, FieldMapping, KpiDef, MappingDef, ObjectTypeDef, PackageDef, PropertyDef, PropertyType, SiteDef, SourceDef, StreamDef, Transform, VaEngineDef } from '@platform/contracts';
import { KITS, PART_TYPES } from './parts';
import { NET_DATA_PACKAGES, NET_DEVICE_PROPS, NET_INTERFACES, NET_LINK_TYPES, NET_OBJECT_TYPES, NET_RULES, NET_STREAMS, NET_VEHICLE_PROPS } from './network';

/**
 * Coal Mining package: the operation modelled as objects (ISA-95 terms where
 * they exist), plus the demo source and its mappings. A client edits a copy of
 * this in the Studio; the Console only ever sees the published result.
 */

export const PACKAGE_VERSION = '0.2.0';
export const DEMO_SOURCE = 'demo-simulator';
export const EDGE_AI_SOURCE = 'edge-ai';

// ───────────────────────── property helpers ─────────────────────────

type P = Partial<PropertyDef>;
const prop = (id: string, label: string, type: PropertyType, o: P = {}): PropertyDef => ({ id, label, type, ...o });
const num = (id: string, label: string, unit?: string, o: P = {}) => prop(id, label, 'number', { unit, ...o });
const str = (id: string, label: string, o: P = {}) => prop(id, label, 'string', o);
const sensor = (o: P = {}): P => ({ systemOfRecord: 'sensor', ...o });
const erp = (o: P = {}): P => ({ systemOfRecord: 'erp', ...o });

const common = {
  name: str('name', 'Name', { systemOfRecord: 'erp' }),
  model: str('model', 'Model', { systemOfRecord: 'erp' }),
  zone: str('zone', 'Area', { systemOfRecord: 'platform' }),
  state: str('state', 'State', { systemOfRecord: 'sensor' }),
  health: num('health', 'Health', '%', { systemOfRecord: 'platform', range: { min: 0, max: 100 } }),
  position: prop('position', 'Position', 'vec3', { systemOfRecord: 'sensor', description: 'Site coordinates (m): east, up, south' }),
};

const fixed = (o: Omit<ObjectTypeDef, 'titleTemplate' | 'kindProperty' | 'zoneProperty' | 'statusProperty' | 'healthProperty'> & { statusProperty?: string; titleTemplate?: string }): ObjectTypeDef => ({
  titleTemplate: '{name}',
  kindProperty: 'model',
  zoneProperty: 'zone',
  statusProperty: o.statusProperty ?? 'state',
  healthProperty: 'health',
  interfaces: ['equipment', ...(o.interfaces ?? [])],
  ...o,
  properties: [common.name, common.model, common.zone, common.state, common.health, ...o.properties, ...NET_DEVICE_PROPS],
});

const vehicleProps = (phases: [string, string][], extra: PropertyDef[]): PropertyDef[] => [
  common.model,
  common.zone,
  common.health,
  prop('phase', 'Activity', 'enum', {
    systemOfRecord: 'sensor',
    enum: phases.map(([value, label]) => ({ value, label })),
  }),
  prop('status', 'Status', 'enum', {
    systemOfRecord: 'platform',
    enum: [
      { value: 'ok', label: 'Normal', level: 'ok' },
      { value: 'idle', label: 'Idle', level: 'ok' },
      { value: 'warn', label: 'Needs attention', level: 'warn' },
      { value: 'alarm', label: 'Alarm', level: 'alarm' },
    ],
  }),
  common.position,
  prop('direction', 'Direction', 'vec3', sensor({ description: 'Unit vector of travel' })),
  num('routeDistance', 'Distance along route', 'm', { systemOfRecord: 'platform' }),
  num('speed', 'Speed (m/s)', 'm/s', sensor()),
  num('speedKmh', 'Speed', 'km/h', sensor({ decimals: 1, levelFn: 'vehicle.speedLevel', cardOrder: 2 })),
  num('speedLimitKmh', 'Speed limit', 'km/h', { systemOfRecord: 'platform' }),
  prop('overspeed', 'Over the speed limit', 'boolean', sensor()),
  num('payload', 'Payload', 't', sensor({ decimals: 1, bar: { max: 'capacity' }, cardOrder: 1 })),
  num('capacity', 'Rated payload', 't', erp()),
  prop('loaded', 'Loaded', 'boolean', sensor()),
  num('bedTilt', 'Tray tilt', '', sensor({ range: { min: 0, max: 1 } })),
  num('fuel', 'Fuel', '%', sensor({ bar: { max: 100 }, thresholds: { warn: 25, alarm: 12, direction: 'below' }, cardOrder: 6 })),
  num('engineTemp', 'Engine coolant', '°C', sensor({ decimals: 1, thresholds: { warn: 99, alarm: 104 } })),
  num('lastCycle', 'Cycle time (last)', 'min', { systemOfRecord: 'platform', decimals: 1, cardOrder: 3 }),
  num('cycles', 'Cycles today', '', { systemOfRecord: 'platform', cardOrder: 4 }),
  num('fatigue', 'Driver fatigue idx', '%', sensor({ displayScale: 100, thresholds: { warn: 0.5, alarm: 0.75 }, bar: { max: 1 }, cardOrder: 7 })),
  str('loader', 'Loaded by', { systemOfRecord: 'platform' }),
  num('lat', 'Latitude', '°', sensor({ decimals: 7 })),
  num('lon', 'Longitude', '°', sensor({ decimals: 7 })),
  num('heading', 'Heading', '°', sensor({ description: 'Degrees from true north' })),
  ...extra,
  ...NET_VEHICLE_PROPS,
];

/** GNSS on a machine or vessel that is not a haul vehicle: where it is, which way it faces, how fast it moves. */
const gnssProps = (heading: string): PropertyDef[] => [
  common.position,
  num('speedKmh', 'Speed', 'km/h', sensor({ decimals: 1 })),
  num('heading', 'Heading', '°', sensor({ description: heading })),
  num('lat', 'Latitude', '°', sensor({ decimals: 7 })),
  num('lon', 'Longitude', '°', sensor({ decimals: 7 })),
];

// ───────────────────────── object types ─────────────────────────

const objectTypes: ObjectTypeDef[] = [
  {
    id: 'site',
    label: 'Site',
    plural: 'Sites',
    icon: 'globe',
    titleTemplate: '{name}',
    description: 'One mine site and its production totals.',
    render3d: { kind: 'none' },
    properties: [
      common.name,
      num('tonnesToday', 'Coal mined today', 't'),
      num('obToday', 'Overburden today', 'bcm'),
      num('obRateBcmh', 'Overburden rate', 'bcm/h'),
      num('srToday', 'Strip ratio today', 'bcm/t', { decimals: 2 }),
      num('srLive', 'Strip ratio live', 'bcm/t', { decimals: 2 }),
      num('srPlan', 'Strip ratio plan', 'bcm/t', { decimals: 2, systemOfRecord: 'erp' }),
      num('coalPlanPct', 'Coal vs plan', '%', { decimals: 1 }),
      num('materialMovedBcm', 'Material moved', 'bcm'),
      num('romTph', 'ROM feed', 't/h'),
      num('plantFeedTph', 'Plant feed', 't/h'),
      num('cleanTph', 'Clean coal', 't/h'),
      num('yieldPct', 'Plant yield', '%', { decimals: 1 }),
      num('bargedToday', 'Barged today', 't'),
      str('bargeId', 'Barge loading'),
      num('bargePct', 'Barge loaded', '%', { decimals: 1 }),
      num('fleetActive', 'Haul trucks active', ''),
      num('fleetTotal', 'Haul trucks', ''),
      num('coalActive', 'Tippers active', ''),
      num('coalTotal', 'Tippers', ''),
      num('chrTph', 'CHR-1 haul rate', 't/h'),
      num('hauledToPortToday', 'Hauled to port today', 't'),
      num('fleetAvailability', 'Fleet availability', '%', { decimals: 1 }),
      num('crusherAmps', 'Crusher current', 'A'),
      num('maxStockpileC', 'Hottest stockpile', '°C', { decimals: 1 }),
      num('msgRate', 'Messages per second', 'msg/s'),
    ],
  },
  {
    id: 'haul-truck',
    label: 'Haul truck',
    plural: 'Haul trucks',
    icon: 'truck',
    interfaces: ['equipment', 'vehicle'],
    titleTemplate: 'Haul Truck {id}',
    kindProperty: 'model',
    zoneProperty: 'zone',
    statusProperty: 'phase',
    healthProperty: 'health',
    render3d: { kind: 'builtin', ref: 'rigid-dump-truck', spec: { length: 6.3, width: 3.7, height: 4.6 } },
    properties: vehicleProps(
      [
        ['to-load', 'Returning empty'],
        ['queued', 'Queued'],
        ['loading', 'Loading at EX-01'],
        ['hauling', 'Hauling loaded'],
        ['dumping', 'Dumping at ROM hopper'],
      ],
      [num('elevationRL', 'Elevation', 'm RL', { derive: 'vehicle.elevationRL', inputs: ['position'], decimals: 1, systemOfRecord: 'derived', cardOrder: 8 })],
    ).map((p) => (p.id === 'engineTemp' ? { ...p, cardOrder: 5.5 } : p)),
  },
  {
    id: 'coal-tipper',
    label: 'Coal tipper',
    plural: 'Coal tippers',
    icon: 'truck',
    interfaces: ['equipment', 'vehicle'],
    titleTemplate: 'Coal Truck {id}',
    kindProperty: 'model',
    zoneProperty: 'zone',
    statusProperty: 'phase',
    healthProperty: 'health',
    render3d: { kind: 'builtin', ref: 'road-tipper', spec: { length: 5.3, width: 1.55, height: 2.05 } },
    properties: vehicleProps(
      [
        ['to-load', 'Returning empty to CPP'],
        ['queued', 'Queued'],
        ['loading', 'Loading at clean coal stockpile (WL-01)'],
        ['hauling', 'Hauling to port stockyard'],
        ['dumping', 'Tipping at port stockyard'],
      ],
      [],
    ).map((p) =>
      p.id === 'speedLimitKmh' ? { ...p, cardOrder: 2.5 } : p.id === 'cycles' ? { ...p, label: 'Loads today' } : p,
    ),
  },
  fixed({
    id: 'excavator',
    label: 'Excavator',
    plural: 'Excavators',
    icon: 'pit',
    interfaces: ['vehicle'],
    titleTemplate: 'Hydraulic Excavator {id}',
    statusProperty: 'activity',
    render3d: { kind: 'builtin', ref: 'face-shovel' },
    properties: [
      str('activity', 'Activity', { systemOfRecord: 'platform' }),
      num('digCycle', 'Dig cycle', 's', sensor({ decimals: 1, cardOrder: 1 })),
      num('productivityCoal', 'Productivity (coal)', 't/h', { cardOrder: 2 }),
      num('productivityOb', 'Productivity (OB)', 'bcm/h', { cardOrder: 2 }),
      num('bucketFill', 'Bucket fill factor', '', sensor({ decimals: 2, cardOrder: 3 })),
      num('hydOilTemp', 'Hydraulic oil temp', '°C', sensor({ decimals: 1, cardOrder: 4 })),
      str('engineHours', 'Engine hours', erp({ cardOrder: 5 })),
      num('maintHealth', 'Maint. health', '%', erp({ bar: { max: 100 }, thresholds: { warn: 90, alarm: 80, direction: 'below' }, cardOrder: 6 })),
      ...gnssProps('Degrees from true north the upper structure faces (it swings between dig and dump; the tracks stay put).'),
    ],
  }),
  fixed({
    id: 'wheel-loader',
    label: 'Wheel loader',
    plural: 'Wheel loaders',
    icon: 'truck',
    interfaces: ['vehicle'],
    render3d: { kind: 'builtin', ref: 'wheel-loader' },
    properties: [
      num('loadsToday', 'Tippers loaded today', '', { cardOrder: 1 }),
      num('haulRate', 'CHR-1 haul rate', 't/h', { cardOrder: 2 }),
      num('queued', 'Queued at loadout', '', { cardOrder: 3 }),
      num('fuel', 'Fuel', '%', sensor({ bar: { max: 100 }, cardOrder: 4 })),
      ...gnssProps('Degrees from true north the loader faces (it reverses out of the pile and swings round to the tipper).'),
    ],
  }),
  fixed({
    id: 'crusher',
    label: 'Crusher',
    plural: 'Crushers',
    icon: 'plant',
    render3d: { kind: 'builtin', ref: 'cpp-crusher' },
    properties: [
      num('amps', 'Motor current', 'A', sensor({ thresholds: { warn: 235, alarm: 245 }, bar: { max: 280 }, cardOrder: 1 })),
      num('motorLoad', 'Motor load', '%', { derive: 'crusher.motorLoad', inputs: ['amps'], systemOfRecord: 'derived', cardOrder: 2 }),
      num('throughput', 'Throughput', 't/h', sensor({ cardOrder: 3 })),
      num('bearingTemp', 'Bearing temp', '°C', sensor({ decimals: 1, cardOrder: 4 })),
      num('vibration', 'Vibration', 'mm/s', sensor({ decimals: 1, cardOrder: 5 })),
      num('nextPm', 'Next PM', 'h', erp({ cardOrder: 6 })),
    ],
  }),
  fixed({
    id: 'hopper',
    label: 'Hopper',
    plural: 'Hoppers',
    icon: 'plant',
    properties: [
      num('level', 'Level', '%', sensor({ bar: { max: 100 }, cardOrder: 1 })),
      num('feedRate', 'Apron feeder', 't/h', sensor({ cardOrder: 2 })),
      num('dumpsPerHour', 'Dumps / hour', '', { cardOrder: 3 }),
    ],
  }),
  fixed({
    id: 'screen',
    label: 'Screen',
    plural: 'Screens',
    icon: 'plant',
    properties: [
      num('vibration', 'Vibration RMS', 'mm/s', sensor({ decimals: 2, thresholds: { warn: 6, alarm: 7.5 }, cardOrder: 1 })),
      num('feed', 'Feed', 't/h', sensor({ cardOrder: 2 })),
      num('oversize', 'Oversize split', '%', { cardOrder: 3 }),
      num('deckWear', 'Deck wear', '%', erp({ bar: { max: 100 }, thresholds: { warn: 60, alarm: 80 }, cardOrder: 4 })),
    ],
  }),
  fixed({
    id: 'cyclone',
    label: 'Dense-medium cyclone',
    plural: 'Dense-medium cyclones',
    icon: 'plant',
    properties: [
      num('mediumRd', 'Medium RD', 'g/cm³', sensor({ decimals: 3, cardOrder: 1 })),
      num('inletPressure', 'Inlet pressure', 'kPa', sensor({ cardOrder: 2 })),
      num('yield', 'Yield', '%', sensor({ decimals: 1, cardOrder: 3 })),
      num('magnetiteLoss', 'Magnetite loss', 'kg/t', { decimals: 2, cardOrder: 4 }),
    ],
  }),
  fixed({
    id: 'thickener',
    label: 'Thickener',
    plural: 'Thickeners',
    icon: 'plant',
    properties: [
      num('rakeTorque', 'Rake torque', '%', sensor({ bar: { max: 100 }, cardOrder: 1 })),
      num('turbidity', 'Overflow turbidity', 'NTU', sensor({ cardOrder: 2 })),
      num('underflowDensity', 'Underflow density', 't/m³', sensor({ decimals: 2, cardOrder: 3 })),
    ],
  }),
  fixed({
    id: 'conveyor',
    label: 'Conveyor',
    plural: 'Conveyors',
    icon: 'layers',
    render3d: { kind: 'builtin', ref: 'belt-conveyor' },
    properties: [
      num('throughput', 'Throughput', 't/h', sensor({ bar: { max: 2400 }, levelFn: 'conveyor.throughputLevel', cardOrder: 1 })),
      num('beltSpeed', 'Belt speed', 'm/s', sensor({ decimals: 1, cardOrder: 2 })),
      num('driveLoad', 'Drive load', '%', { derive: 'conveyor.driveLoad', inputs: ['throughput'], systemOfRecord: 'derived', cardOrder: 3 }),
      num('chuteFill', 'Chute fill', '%', sensor({ displayScale: 100, bar: { max: 1 }, thresholds: { warn: 0.6, alarm: 0.85 }, cardOrder: 4 })),
      prop('chuteBlocked', 'Chute blocked', 'boolean', sensor()),
      num('idlerTemp', 'Idler temp max', '°C', sensor({ cardOrder: 5 })),
    ],
  }),
  fixed({
    id: 'shiploader',
    label: 'Shiploader',
    plural: 'Shiploaders',
    icon: 'port',
    render3d: { kind: 'builtin', ref: 'luffing-shiploader' },
    properties: [
      num('loadRate', 'Load rate', 't/h', sensor({ bar: { max: 2400 }, cardOrder: 1 })),
      num('boomLuff', 'Boom luff', '°', sensor({ decimals: 1, cardOrder: 2 })),
      num('chuteHeight', 'Chute height', 'm', sensor({ decimals: 1, cardOrder: 3 })),
      num('boom', 'Boom position', '', sensor({ range: { min: 0, max: 1 } })),
      num('slew', 'Slew', '', sensor()),
    ],
  }),
  fixed({
    id: 'slope-radar',
    label: 'Slope stability radar',
    plural: 'Slope stability radars',
    icon: 'slope',
    properties: [
      num('displacement', 'Displacement rate', 'mm/day', sensor({ decimals: 2, thresholds: { warn: 5, alarm: 10 }, bar: { max: 20 }, cardOrder: 1 })),
      num('scanInterval', 'Scan interval', 'min', { cardOrder: 2 }),
      num('coverage', 'Coverage', 'km²', { decimals: 1, cardOrder: 3 }),
      num('alarmUntil', 'Alarm until (runtime s)', 's', sensor()),
    ],
  }),
  fixed({
    id: 'sump',
    label: 'Sump',
    plural: 'Sumps',
    icon: 'pit',
    properties: [
      num('level', 'Water level', '%', sensor({ displayScale: 100, bar: { max: 1 }, thresholds: { warn: 0.75, alarm: 0.88 }, cardOrder: 1 })),
      num('pumpFlow', 'Pump flow', 'm³/h', sensor({ cardOrder: 2 })),
      num('rain24h', 'Rain (24 h)', 'mm', { cardOrder: 3 }),
      num('pumpsRunning', 'Pumps running', '', sensor()),
    ],
  }),
  fixed({
    id: 'weighbridge',
    label: 'Weighbridge',
    plural: 'Weighbridges',
    icon: 'gauge',
    properties: [
      num('trucksToday', 'Trucks today', '', { cardOrder: 1 }),
      num('avgPayload', 'Avg payload', 't', { decimals: 1, cardOrder: 2 }),
      str('calibration', 'Calibration', erp({ cardOrder: 3 })),
    ],
  }),
  fixed({
    id: 'fuel-station',
    label: 'Fuel station',
    plural: 'Fuel stations',
    icon: 'gauge',
    properties: [
      num('tankA', 'Tank A', '%', sensor({ bar: { max: 100 }, cardOrder: 1 })),
      num('tankB', 'Tank B', '%', sensor({ bar: { max: 100 }, cardOrder: 2 })),
      num('issuedToday', 'Issued today', 'L', { cardOrder: 3 }),
    ],
  }),
  fixed({
    id: 'tug',
    label: 'Tug',
    plural: 'Tugs',
    icon: 'port',
    interfaces: ['vehicle'],
    properties: [
      num('bollardPull', 'Bollard pull', 't', erp({ cardOrder: 1 })),
      num('fuel', 'Fuel', '%', sensor({ bar: { max: 100 }, cardOrder: 2 })),
      num('seaState', 'Sea state', 'm Hs', { decimals: 1, cardOrder: 3 }),
      ...gnssProps('Degrees from true north the bow points'),
    ],
  }),
  fixed({
    id: 'transfer-tower',
    label: 'Transfer tower',
    plural: 'Transfer towers',
    icon: 'layers',
    properties: [
      num('beltLoad', 'Belt load', 't/h', sensor({ bar: { max: 2000 }, cardOrder: 1 })),
      num('linerWear', 'Chute liner wear', '%', erp({ bar: { max: 100 }, cardOrder: 2 })),
      str('dustSuppression', 'Dust suppression', sensor({ cardOrder: 3 })),
    ],
  }),
  fixed({
    id: 'checkpoint',
    label: 'Road checkpoint',
    plural: 'Road checkpoints',
    icon: 'road',
    properties: [
      num('passesToday', 'Tipper passes today', '', { cardOrder: 1 }),
      num('nearNow', 'Within 1 km now', '', { cardOrder: 2 }),
      str('loadedEmpty', 'Loaded / empty on road', { cardOrder: 3 }),
    ],
  }),
  fixed({
    id: 'jetty',
    label: 'Jetty',
    plural: 'Jetties',
    icon: 'port',
    properties: [
      num('length', 'Trestle length', 'm', erp({ cardOrder: 1 })),
      num('berthDepth', 'Berth depth', 'm', erp({ decimals: 1, cardOrder: 2 })),
      str('tide', 'Tide', sensor({ unit: 'm', cardOrder: 3 })),
    ],
  }),
  {
    id: 'stockpile',
    label: 'Stockpile',
    plural: 'Stockpiles',
    icon: 'flame',
    interfaces: ['equipment'],
    titleTemplate: '{name}',
    kindProperty: 'model',
    zoneProperty: 'zone',
    statusProperty: 'thermalState',
    healthProperty: 'health',
    render3d: { kind: 'builtin', ref: 'stockpile-cone' },
    properties: [
      common.name,
      common.model,
      common.zone,
      common.position,
      num('radius', 'Radius', 'm', erp()),
      num('height', 'Height', 'm', erp()),
      num('tonnes', 'Inventory', 't', sensor({ bar: { max: 'capacity' }, cardOrder: 1 })),
      num('capacity', 'Capacity', 't', erp()),
      prop('hotspots', 'Thermal hotspots', 'json', sensor({ description: 'Hotspot positions (angle, radius fraction) and temperatures from thermal cameras' })),
      num('maxTemp', 'Max surface temp', '°C', { derive: 'stockpile.maxTemp', inputs: ['hotspots'], systemOfRecord: 'derived', decimals: 1, thresholds: { warn: 55, alarm: 65 }, cardOrder: 2 }),
      num('hotspot1', 'Hotspot H1', '°C', { derive: 'stockpile.hotspot1', inputs: ['hotspots'], systemOfRecord: 'derived', decimals: 1, thresholds: { warn: 55, alarm: 65 }, cardOrder: 3 }),
      num('hotspot2', 'Hotspot H2', '°C', { derive: 'stockpile.hotspot2', inputs: ['hotspots'], systemOfRecord: 'derived', decimals: 1, thresholds: { warn: 55, alarm: 65 }, cardOrder: 4 }),
      num('hotspot3', 'Hotspot H3', '°C', { derive: 'stockpile.hotspot3', inputs: ['hotspots'], systemOfRecord: 'derived', decimals: 1, thresholds: { warn: 55, alarm: 65 }, cardOrder: 5 }),
      num('daysInStorage', 'Days in storage', '', { cardOrder: 6 }),
      prop('thermalState', 'Thermal state', 'enum', {
        derive: 'stockpile.thermalState', inputs: ['hotspots'],
        systemOfRecord: 'derived',
        enum: [
          { value: 'normal', label: 'Normal', level: 'ok' },
          { value: 'elevated', label: 'Elevated temp', level: 'warn' },
          { value: 'self-heating', label: 'SELF-HEATING', level: 'alarm' },
        ],
      }),
      num('health', 'Health', '%', { derive: 'stockpile.health', inputs: ['hotspots'], systemOfRecord: 'derived' }),
    ],
  },
  {
    id: 'barge',
    label: 'Barge',
    plural: 'Barges',
    icon: 'port',
    interfaces: ['equipment', 'vehicle'],
    titleTemplate: '{name}',
    kindProperty: 'model',
    zoneProperty: 'zone',
    statusProperty: 'state',
    healthProperty: 'health',
    render3d: { kind: 'builtin', ref: 'coal-barge' },
    properties: [
      common.name,
      common.model,
      common.zone,
      common.health,
      prop('state', 'State', 'enum', {
        systemOfRecord: 'sensor',
        enum: [
          { value: 'loading', label: 'Loading under shiploader' },
          { value: 'departing', label: 'Departing with tug' },
          { value: 'waiting', label: 'Waiting at mooring' },
        ],
      }),
      prop('active', 'At the loading berth', 'boolean', sensor()),
      num('tonnes', 'Loaded', 't', sensor({ bar: { max: 'capacity' }, cardOrder: 1 })),
      num('capacity', 'Capacity', 't', erp()),
      num('draft', 'Draft', 'm', sensor({ decimals: 2, thresholds: { warn: 4.7, alarm: 5.0 }, cardOrder: 2 })),
      num('trim', 'Trim (bow +)', 'm', sensor({ decimals: 2, levelFn: 'barge.trimLevel', cardOrder: 3 })),
      num('loadRate', 'Load rate', 't/h', sensor({ cardOrder: 4 })),
      num('etaFull', 'ETA full', 'min', { derive: 'barge.etaFull', inputs: ['active', 'capacity', 'tonnes', 'loadRate'], systemOfRecord: 'derived', cardOrder: 5 }),
      str('loader', 'Loaded by', { systemOfRecord: 'platform' }),
      ...gnssProps('Degrees from true north the bow points (barges are towed and do not turn in the demo)'),
      ...NET_DEVICE_PROPS,
    ],
  },
  {
    id: 'camera',
    label: 'Camera',
    plural: 'Cameras',
    icon: 'cctv',
    titleTemplate: '{name}',
    kindProperty: 'profile',
    zoneProperty: 'zone',
    statusProperty: 'state',
    render3d: { kind: 'marker' },
    properties: [
      str('name', 'Name', { systemOfRecord: 'platform' }),
      str('zone', 'Area', { systemOfRecord: 'platform' }),
      str('profile', 'Analytics', { systemOfRecord: 'platform', cardOrder: 1 }),
      prop('state', 'State', 'enum', {
        systemOfRecord: 'platform',
        enum: [
          { value: 'online', label: 'Online', level: 'ok' },
          { value: 'disabled', label: 'Turned off', level: 'warn' },
          { value: 'needs-agent', label: 'Needs an on-site agent', level: 'warn' },
        ],
      }),
      str('stream', 'Stream', { systemOfRecord: 'platform' }),
      num('detectionsToday', 'Detections today', '', { systemOfRecord: 'platform', cardOrder: 2 }),
      num('alertsToday', 'Alerts today', '', { systemOfRecord: 'platform', cardOrder: 3 }),
      str('lastClass', 'Last detection', { systemOfRecord: 'platform', cardOrder: 4 }),
      prop('lastDetectionAt', 'Last detection at', 'timestamp', { systemOfRecord: 'platform' }),
      num('heading', 'Heading', '°', { systemOfRecord: 'platform' }),
      num('fov', 'Field of view', '°', { systemOfRecord: 'platform' }),
      num('range', 'Range', 'm', { systemOfRecord: 'platform' }),
      common.position,
      ...NET_DEVICE_PROPS,
    ],
  },
  {
    id: 'alert',
    label: 'Alert',
    plural: 'Alerts',
    icon: 'bell',
    titleTemplate: '{title}',
    statusProperty: 'status',
    zoneProperty: 'zone',
    render3d: { kind: 'marker' },
    properties: [
      str('kind', 'Kind'),
      str('title', 'Title'),
      str('detail', 'Detail'),
      prop('severity', 'Severity', 'enum', {
        enum: [
          { value: 'critical', label: 'Critical', level: 'alarm' },
          { value: 'warning', label: 'Warning', level: 'warn' },
          { value: 'info', label: 'Info', level: 'ok' },
        ],
      }),
      str('zone', 'Area'),
      common.position,
      str('entityId', 'About'),
      prop('raisedAt', 'Raised', 'timestamp'),
      num('confidence', 'Confidence', '', { decimals: 2 }),
      str('source', 'Detected by'),
      prop('autoClear', 'Clears automatically', 'boolean'),
      prop('status', 'Status', 'enum', {
        systemOfRecord: 'platform',
        enum: [
          { value: 'open', label: 'Open', level: 'warn' },
          { value: 'closed', label: 'Closed', level: 'ok' },
        ],
      }),
      str('closedBy', 'Closed by'),
      str('closedByUser', 'Closed by (person)', { systemOfRecord: 'person' }),
      prop('closedAt', 'Closed at', 'timestamp'),
      str('closeNote', 'Closing note'),
      num('activeS', 'Active for', 's'),
    ],
  },
];

// ───────────────────────── demo source + mappings ─────────────────────────

/** One stream of the demo source and its mapping onto an object type, written side by side. */
interface StreamSpec {
  id: string;
  label: string;
  rateHz: number;
  objectType: string;
  mode?: 'upsert' | 'patch';
  key?: MappingDef['key'];
  /** [field path, type, unit?, property (defaults to the path), transforms?] */
  fields: [string, PropertyType, string?, string?, Transform[]?][];
  consts?: Record<string, unknown>;
  /** Properties written only when still empty (e.g. an operator closed the alert first). */
  ifEmpty?: string[];
}

const kmh: Transform[] = [{ kind: 'scale', factor: 3.6 }];

const vehicleFields: StreamSpec['fields'] = [
  ['model', 'string'],
  ['zone', 'string'],
  ['health', 'number', '%'],
  ['phase', 'string'],
  ['status', 'string'],
  ['overspeed', 'boolean'],
  ['position', 'vec3', 'm'],
  ['direction', 'vec3'],
  ['routeDistance', 'number', 'm'],
  ['speed', 'number', 'm/s'],
  ['speed', 'number', 'm/s', 'speedKmh', kmh],
  ['speedLimit', 'number', 'm/s', 'speedLimitKmh', kmh],
  ['payload', 'number', 't'],
  ['capacity', 'number', 't'],
  ['loaded', 'boolean'],
  ['bedTilt', 'number'],
  ['fuel', 'number', '%'],
  ['engineTemp', 'number', '°C'],
  ['lastCycle', 'number', 'min'],
  ['cycles', 'integer'],
  ['fatigue', 'number'],
  ['loader', 'string'],
  ['uplink', 'string'],
  ['netOnline', 'boolean'],
  ['netRssi', 'number', 'dBm'],
];
const gpsFields: StreamSpec['fields'] = [
  ['lat', 'number', '°'],
  ['lon', 'number', '°'],
  ['heading', 'number', '°'],
];
/** A machine or vessel's own GNSS: position on the site, speed, heading and the raw fix. */
const gnssFields: StreamSpec['fields'] = [['position', 'vec3', 'm'], ['speedKmh', 'number', 'km/h'], ['heading', 'number', '°'], ['lat', 'number', '°'], ['lon', 'number', '°']];
const fixedFields = (...extra: StreamSpec['fields']): StreamSpec['fields'] => [
  ['name', 'string'],
  ['model', 'string'],
  ['zone', 'string'],
  ['state', 'string'],
  ['health', 'number', '%'],
  ...extra,
  ['uplink', 'string'],
  ['netOnline', 'boolean'],
];

const streams: StreamSpec[] = [
  { id: 'haul-truck-state', label: 'Haul truck telematics', rateHz: 30, objectType: 'haul-truck', fields: vehicleFields },
  { id: 'haul-truck-gps', label: 'Haul truck GNSS', rateHz: 1, objectType: 'haul-truck', mode: 'patch', fields: gpsFields },
  { id: 'tipper-state', label: 'Coal tipper telematics', rateHz: 30, objectType: 'coal-tipper', fields: vehicleFields },
  { id: 'tipper-gps', label: 'Coal tipper GNSS', rateHz: 1, objectType: 'coal-tipper', mode: 'patch', fields: gpsFields },
  {
    id: 'excavator',
    label: 'Excavator monitoring',
    rateHz: 30,
    objectType: 'excavator',
    fields: fixedFields(['activity', 'string'], ['digCycle', 'number', 's'], ['productivityCoal', 'number', 't/h'], ['productivityOb', 'number', 'bcm/h'], ['bucketFill', 'number'], ['hydOilTemp', 'number', '°C'], ['engineHours', 'string'], ['maintHealth', 'number', '%']),
  },
  { id: 'excavator-gnss', label: 'Excavator GNSS', rateHz: 1, objectType: 'excavator', mode: 'patch', fields: gnssFields },
  { id: 'wheel-loader-gnss', label: 'Wheel loader GNSS', rateHz: 30, objectType: 'wheel-loader', mode: 'patch', fields: gnssFields },
  { id: 'wheel-loader', label: 'Wheel loader monitoring', rateHz: 2, objectType: 'wheel-loader', fields: fixedFields(['loadsToday', 'integer'], ['haulRate', 'number', 't/h'], ['queued', 'integer'], ['fuel', 'number', '%']) },
  { id: 'crusher', label: 'Crusher PLC', rateHz: 30, objectType: 'crusher', fields: fixedFields(['amps', 'number', 'A'], ['throughput', 'number', 't/h'], ['bearingTemp', 'number', '°C'], ['vibration', 'number', 'mm/s'], ['nextPm', 'number', 'h']) },
  { id: 'hopper', label: 'Hopper PLC', rateHz: 2, objectType: 'hopper', fields: fixedFields(['level', 'number', '%'], ['feedRate', 'number', 't/h'], ['dumpsPerHour', 'number']) },
  { id: 'screen', label: 'Screen vibration', rateHz: 2, objectType: 'screen', fields: fixedFields(['vibration', 'number', 'mm/s'], ['feed', 'number', 't/h'], ['oversize', 'number', '%'], ['deckWear', 'number', '%']) },
  { id: 'cyclone', label: 'DMC circuit', rateHz: 2, objectType: 'cyclone', fields: fixedFields(['mediumRd', 'number', 'g/cm³'], ['inletPressure', 'number', 'kPa'], ['yield', 'number', '%'], ['magnetiteLoss', 'number', 'kg/t']) },
  { id: 'thickener', label: 'Thickener PLC', rateHz: 2, objectType: 'thickener', fields: fixedFields(['rakeTorque', 'number', '%'], ['turbidity', 'number', 'NTU'], ['underflowDensity', 'number', 't/m³']) },
  { id: 'conveyor', label: 'Belt scales and drives', rateHz: 30, objectType: 'conveyor', fields: fixedFields(['throughput', 'number', 't/h'], ['beltSpeed', 'number', 'm/s'], ['chuteFill', 'number'], ['chuteBlocked', 'boolean'], ['idlerTemp', 'number', '°C']) },
  { id: 'shiploader', label: 'Shiploader PLC', rateHz: 30, objectType: 'shiploader', fields: fixedFields(['loadRate', 'number', 't/h'], ['boomLuff', 'number', '°'], ['chuteHeight', 'number', 'm'], ['boom', 'number'], ['slew', 'number']) },
  { id: 'slope-radar', label: 'Slope radar', rateHz: 2, objectType: 'slope-radar', fields: fixedFields(['displacement', 'number', 'mm/day'], ['scanInterval', 'number', 'min'], ['coverage', 'number', 'km²'], ['alarmUntil', 'number', 's']) },
  { id: 'sump', label: 'Pit dewatering', rateHz: 2, objectType: 'sump', fields: fixedFields(['level', 'number'], ['pumpFlow', 'number', 'm³/h'], ['rain24h', 'number', 'mm'], ['pumpsRunning', 'integer']) },
  { id: 'weighbridge', label: 'Weighbridge', rateHz: 1, objectType: 'weighbridge', fields: fixedFields(['trucksToday', 'integer'], ['avgPayload', 'number', 't'], ['calibration', 'string']) },
  { id: 'fuel-station', label: 'Fuel bay', rateHz: 0.2, objectType: 'fuel-station', fields: fixedFields(['tankA', 'number', '%'], ['tankB', 'number', '%'], ['issuedToday', 'number', 'L']) },
  { id: 'tug', label: 'Tug AIS and telemetry', rateHz: 0.2, objectType: 'tug', fields: fixedFields(['bollardPull', 'number', 't'], ['fuel', 'number', '%'], ['seaState', 'number', 'm']) },
  { id: 'tug-gnss', label: 'Tug GNSS', rateHz: 30, objectType: 'tug', mode: 'patch', fields: gnssFields },
  { id: 'transfer-tower', label: 'Transfer tower', rateHz: 2, objectType: 'transfer-tower', fields: fixedFields(['beltLoad', 'number', 't/h'], ['linerWear', 'number', '%'], ['dustSuppression', 'string']) },
  { id: 'checkpoint', label: 'Road checkpoints (ANPR)', rateHz: 1, objectType: 'checkpoint', fields: fixedFields(['passesToday', 'integer'], ['nearNow', 'integer'], ['loadedEmpty', 'string']) },
  { id: 'jetty', label: 'Jetty', rateHz: 0.2, objectType: 'jetty', fields: fixedFields(['length', 'number', 'm'], ['berthDepth', 'number', 'm'], ['tide', 'string', 'm']) },
  {
    id: 'stockpile',
    label: 'Stockpile survey and thermal cameras',
    rateHz: 4,
    objectType: 'stockpile',
    fields: [['name', 'string'], ['model', 'string'], ['zone', 'string'], ['position', 'vec3', 'm'], ['radius', 'number', 'm'], ['height', 'number', 'm'], ['tonnes', 'number', 't'], ['capacity', 'number', 't'], ['hotspots', 'json'], ['daysInStorage', 'integer']],
  },
  {
    id: 'barge',
    label: 'Barge loading',
    rateHz: 30,
    objectType: 'barge',
    fields: [['name', 'string'], ['model', 'string'], ['zone', 'string'], ['health', 'number', '%'], ['state', 'string'], ['active', 'boolean'], ['tonnes', 'number', 't'], ['capacity', 'number', 't'], ['draft', 'number', 'm'], ['trim', 'number', 'm'], ['loadRate', 'number', 't/h'], ['loader', 'string'], ['uplink', 'string'], ['netOnline', 'boolean']],
  },
  { id: 'barge-gnss', label: 'Barge GNSS', rateHz: 30, objectType: 'barge', mode: 'patch', fields: gnssFields },
  {
    id: 'site-kpi',
    label: 'Production summary',
    rateHz: 2,
    objectType: 'site',
    fields: (objectTypes[0].properties.map((p) => [p.id, p.type, p.unit]) as StreamSpec['fields']),
  },
  {
    id: 'alert',
    label: 'AI detections and condition alerts',
    rateHz: 0.05,
    objectType: 'alert',
    key: { from: 'field', path: 'id' },
    fields: [['kind', 'string'], ['title', 'string'], ['detail', 'string'], ['severity', 'string'], ['zone', 'string'], ['position', 'vec3'], ['entityId', 'string'], ['ts', 'timestamp', undefined, 'raisedAt'], ['confidence', 'number'], ['source', 'string'], ['autoClear', 'boolean']],
    consts: { status: 'open' },
  },
  {
    id: 'alert-cleared',
    label: 'Condition ended',
    rateHz: 0.05,
    objectType: 'alert',
    mode: 'patch',
    key: { from: 'field', path: 'id' },
    fields: [['ts', 'timestamp', undefined, 'closedAt'], ['note', 'string', undefined, 'closeNote'], ['activeS', 'number', 's']],
    consts: { status: 'closed', closedBy: 'auto' },
    ifEmpty: ['closedAt', 'closedBy'],
  },
  // Site network: one report per element from the network management system, and where each camera is plugged in.
  ...NET_STREAMS,
  { id: 'camera-net', label: 'Network management · cameras', rateHz: 1, objectType: 'camera', mode: 'patch', fields: [['uplink', 'string'], ['netOnline', 'boolean']] },
];

/**
 * The demo site simulator, split the way a real site's systems are: one
 * source per system (truck OBD, the plant PLCs, the port …), each with its
 * own health, pipelines and owner. In Vision they share one simulation.
 */
export const SIM_SOURCES: { id: string; label: string; owner: string; location: string; streams: string[] }[] = [
  { id: 'demo-haul-truck', label: 'Haul truck OBD (demo)', owner: 'Mine operations', location: 'Open pit · haul road HR-1', streams: ['haul-truck-state', 'haul-truck-gps'] },
  { id: 'demo-coal-tipper', label: 'Coal tipper OBD (demo)', owner: 'Hauling contractor', location: 'Coal haul road CHR-1', streams: ['tipper-state', 'tipper-gps'] },
  { id: 'demo-loading', label: 'Excavators and loader (demo)', owner: 'Mine operations', location: 'Open pit · CPP loadout', streams: ['excavator', 'excavator-gnss', 'wheel-loader', 'wheel-loader-gnss'] },
  { id: 'demo-cpp', label: 'CPP (demo)', owner: 'Plant team', location: 'Coal preparation plant', streams: ['crusher', 'hopper', 'screen', 'cyclone', 'thickener', 'conveyor'] },
  { id: 'demo-stockpile', label: 'Stockpile survey and thermal (demo)', owner: 'Plant team', location: 'CPP and port stockyards', streams: ['stockpile'] },
  { id: 'demo-pit', label: 'Slope radar and dewatering (demo)', owner: 'Geotechnical team', location: 'Open pit', streams: ['slope-radar', 'sump'] },
  { id: 'demo-haul-road', label: 'Weighbridge, checkpoints and fuel (demo)', owner: 'Mine operations', location: 'Haul roads', streams: ['weighbridge', 'checkpoint', 'fuel-station'] },
  { id: 'demo-port', label: 'Port and barge loading (demo)', owner: 'Port team', location: 'Bunati port · river jetty', streams: ['shiploader', 'barge', 'barge-gnss', 'tug', 'tug-gnss', 'transfer-tower', 'jetty'] },
  { id: 'demo-network', label: 'Site network NMS (demo)', owner: 'IT', location: 'Block A', streams: [...NET_STREAMS.map((s) => s.id), 'camera-net'] },
  { id: DEMO_SOURCE, label: 'Site KPIs and alerts (demo)', owner: 'Platform team', location: 'Block A · all areas', streams: ['site-kpi', 'alert', 'alert-cleared'] },
];

/** The demo source that sends a stream. */
const simSourceOf = (stream: string) => {
  const g = SIM_SOURCES.find((x) => x.streams.includes(stream));
  if (!g) throw new Error(`Demo stream "${stream}" belongs to no demo source`);
  return g.id;
};

const demoSources: SourceDef[] = SIM_SOURCES.map((g) => ({
  id: g.id,
  label: g.label,
  connector: 'simulator',
  settings: { speed: 1 },
  runsOn: 'browser',
  owner: g.owner,
  location: g.location,
  enabled: true,
  streams: streams
    .filter((s) => simSourceOf(s.id) === g.id)
    .map(
      (s): StreamDef => ({
        id: s.id,
        label: s.label,
        rateHz: s.rateHz,
        fields: [...new Map(s.fields.map(([path, type, unit]) => [path, { path, type, unit }])).values()],
      }),
    ),
}));

const mappings: MappingDef[] = streams.map((s) => ({
  id: `${s.id}-to-${s.objectType}`,
  source: simSourceOf(s.id),
  stream: s.id,
  objectType: s.objectType,
  key: s.key ?? { from: 'subject' },
  mode: s.mode ?? 'upsert',
  fields: [
    ...s.fields.map(([path, , , property, transform]): FieldMapping => ({ property: property ?? path, path, ...(transform ? { transform } : {}) })),
    ...Object.entries(s.consts ?? {}).map(([property, v]): FieldMapping => ({ property, const: v })),
  ].map((f) => (s.ifEmpty?.includes(f.property) ? { ...f, write: 'if-empty' as const } : f)),
}));

// ───────────────────────── cameras and video analytics ─────────────────────────

const cam = (o: Omit<CameraDef, 'enabled' | 'stream'> & Partial<Pick<CameraDef, 'stream'>>): CameraDef => ({ stream: { kind: 'scene' }, enabled: true, ...o });

/** Site cameras. Position in site metres (east, south of the origin); heading is a compass bearing. */
const cameras: CameraDef[] = [
  cam({ id: 'CAM-01', label: 'Pit Loading Face PTZ', zone: 'pit', x: 516.2, z: 311.5, mastHeight: 9, heading: 34.6, tilt: 6.2, fov: 44, range: 95, focus: 56, ptz: true, profile: 'excavator', profileLabel: 'Excavator Swing Zone & Truck Spotting' }),
  cam({ id: 'CAM-02', label: 'Highwall Slope Monitor', zone: 'pit', x: 156.2, z: 328.6, mastHeight: 10, heading: 201.1, tilt: -6, fov: 50, range: 646, focus: 572, ptz: false, profile: 'highwall', profileLabel: 'Highwall Crest Deformation Watch' }),
  cam({ id: 'CAM-03', label: 'Ramp Exit / Haul Road', zone: 'haul', x: 1161.9, z: 1152.3, mastHeight: 8, heading: 303.8, tilt: 8.7, fov: 46, range: 130, focus: 112, ptz: true, profile: 'haul-speed', profileLabel: 'Truck Speed & Driver Fatigue Analytics' }),
  cam({ id: 'CAM-04', label: 'Weighbridge WB-01', zone: 'haul', x: 2213, z: 1714, mastHeight: 7, heading: 321.3, tilt: 11.5, fov: 52, range: 55, focus: 26, ptz: false, profile: 'haul-speed', profileLabel: 'ANPR & Payload Verification' }),
  cam({ id: 'CAM-05', label: 'ROM Hopper Dump Station', zone: 'plant', x: 2216.7, z: 1689.7, mastHeight: 10, heading: 36.7, tilt: 6.2, fov: 48, range: 60, focus: 49, ptz: true, profile: 'ppe', profileLabel: 'PPE Check · Hard Hat / Hi-Vis' }),
  cam({ id: 'CAM-06', label: 'CV-02 Transfer Chute', zone: 'plant', x: 2403, z: 1662, mastHeight: 12, heading: 325, tilt: -1.6, fov: 40, range: 55, focus: 37, ptz: false, profile: 'chute', profileLabel: 'Chute Blockage Monitor' }),
  cam({ id: 'CAM-07', label: 'Clean Coal Stockpile IR', zone: 'plant', x: 2463, z: 1670, mastHeight: 12, heading: 319, tilt: 6.8, fov: 50, range: 75, focus: 51, ptz: false, profile: 'stockpile-thermal', profileLabel: 'Radiometric Thermal · Self-Heating' }),
  cam({ id: 'CAM-08', label: 'Jetty Shiploader', zone: 'port', x: 2629.2, z: 14105.9, mountY: -9.2, mastHeight: 12, heading: 149.4, tilt: 16.3, fov: 50, range: 105, focus: 57, ptz: true, profile: 'barge-trim', profileLabel: 'Barge Trim Alignment & Spillage' }),
];

const edgeAiSource: SourceDef = {
  id: EDGE_AI_SOURCE,
  label: 'Edge AI analytics (demo)',
  connector: 'edge-ai-demo',
  settings: { falseAlarms: 2 },
  runsOn: 'browser',
  owner: 'HSE team',
  location: 'Edge boxes at each camera',
  enabled: true,
  streams: [
    {
      id: 'detections',
      label: 'Detections',
      rateHz: 0.02,
      fields: [
        { path: 'camera', type: 'string' },
        { path: 'class', type: 'string' },
        { path: 'confidence', type: 'number' },
        { path: 'box', type: 'json' },
        { path: 'track', type: 'string' },
        { path: 'ts', type: 'timestamp' },
      ],
    },
  ],
};

const vaEngines: VaEngineDef[] = [
  {
    id: 'edge-ai',
    label: 'Edge AI analytics',
    source: EDGE_AI_SOURCE,
    stream: 'detections',
    fields: { camera: 'camera', class: 'class', confidence: 'confidence', box: 'box', time: 'ts', track: 'track' },
    classes: [
      { class: 'no-hardhat', label: 'No hard hat', output: 'alert', severity: 'critical', minConfidence: 0.6, cooldownSeconds: 120 },
      { class: 'no-hivis', label: 'No hi-vis vest', output: 'alert', severity: 'warning', minConfidence: 0.6, cooldownSeconds: 120 },
      { class: 'person-in-zone', label: 'Person in exclusion zone', output: 'alert', severity: 'critical', minConfidence: 0.55, cooldownSeconds: 60 },
      { class: 'smoke', label: 'Smoke or fire', output: 'alert', severity: 'critical', minConfidence: 0.7, cooldownSeconds: 300 },
      { class: 'spillage', label: 'Spillage', output: 'alert', severity: 'warning', minConfidence: 0.65, cooldownSeconds: 300 },
      { class: 'person', label: 'Person', output: 'record', severity: 'info', minConfidence: 0.5 },
      { class: 'vehicle', label: 'Vehicle', output: 'record', severity: 'info', minConfidence: 0.5 },
      { class: 'animal', label: 'Animal', output: 'ignore', severity: 'info', minConfidence: 0.5 },
    ],
    overrides: [{ camera: 'CAM-08', class: 'smoke', minConfidence: 0.85 }],
    enabled: true,
  },
];

// ───────────────────────── site and 3D ─────────────────────────

/**
 * Block A in UTM zone 50S (WGS 84). Scene (0, 0, 0) is the origin below; the
 * built-in models (pit, plant, port, fleet) need no uploads. Two example
 * geofences: a speed limit on the pit ramp and a blast exclusion area.
 */
const site: SiteDef = {
  name: 'Block A · Pit-to-Port',
  timeZone: 'Asia/Makassar',
  crs: { datum: 'WGS 84', projection: 'UTM', zone: 50, hemisphere: 'S', origin: { easting: 347_240.2, northing: 9_599_203.2, elevation: 15 } },
  assets: [],
  placements: [],
  layers: {},
  geofences: [
    {
      id: 'ramp-speed',
      label: 'Pit ramp',
      kind: 'speed',
      speedLimit: 25,
      points: [
        [400.8, 851.2],
        [419.2, 804.8],
        [1137.7, 1090.3],
        [1119.3, 1136.7],
      ],
      objectTypes: ['haul-truck'],
      severity: 'warning',
      enabled: true,
    },
    {
      id: 'blast-b3',
      label: 'Blast area B3 (no entry)',
      kind: 'exclusion',
      points: [
        [180, 380],
        [265, 372],
        [272, 455],
        [186, 462],
      ],
      severity: 'critical',
      enabled: true,
    },
  ],
};

// ───────────────────────── KPIs ─────────────────────────

const kpi = (id: string, label: string, property: string, unit: string, o: Partial<KpiDef> = {}): KpiDef => ({ id, label, objectId: 'SITE', property, unit, ...o });

// Roles that see a card by default: operator (dispatch), hse, manager (everything).
const OPS = ['operator', 'manager'];
const kpis: KpiDef[] = [
  kpi('coal', 'Coal mined', 'tonnesToday', 't', { sub: '{coalPlanPct}% of day plan', roles: ['operator', 'hse', 'manager'] }),
  kpi('ob', 'Overburden', 'obToday', 'bcm', { sub: '{obRateBcmh} bcm/h', about: 'Overburden (waste rock) removed today, in bank cubic metres', roles: ['manager'] }),
  kpi('sr', 'Strip ratio', 'srToday', 'bcm/t', {
    decimals: 2,
    plan: 'srPlan',
    planGauge: true,
    about: 'Stripping ratio: overburden removed ÷ coal mined. Today {srToday} bcm/t · plan {srPlan} bcm/t · last hour {srLive} bcm/t',
    roles: OPS,
  }),
  kpi('feed', 'Plant feed', 'plantFeedTph', 't/h', { sub: 'CR-01 {crusherAmps} A', warnWhen: 'crusherAmps > 240', roles: OPS }),
  kpi('clean', 'Clean coal', 'cleanTph', 't/h', { sub: 'Yield {yieldPct}%', alarmWhen: 'cleanTph < 100', roles: OPS }),
  kpi('barge', 'Barge {bargeId}', 'bargePct', '%', { decimals: 1, sub: '{bargedToday} t barged', roles: OPS }),
  kpi('port', 'To port', 'chrTph', 't/h', { sub: '{hauledToPortToday} t trucked', about: 'Clean coal hauled from the CPP to the port stockyard by the contractor tipper fleet', roles: ['operator', 'hse', 'manager'] }),
  kpi('fleet', 'Fleet active', 'fleetActive', '', {
    valueExpr: 'concat(fleetActive + coalActive, "/", fleetTotal + coalTotal)',
    sub: 'HT {fleetTotal} · DT {coalTotal}',
    about: 'HT: mine haul trucks (pit → ROM). DT: coal tippers (CPP → port).',
    roles: ['operator', 'hse', 'manager'],
  }),
  kpi('heat', 'Stockpile max', 'maxStockpileC', '°C', { decimals: 1, thresholds: { warn: 55, alarm: 65 }, sub: 'Self-heat limit 65°C', roles: ['hse', 'manager'] }),
];

// ───────────────────────── operations ─────────────────────────

const site$ = (property: string, label?: string) => ({ objectId: 'SITE', property, ...(label ? { label } : {}) });
const zoneIs = (type: string, matches: string) => ({ type, where: { property: 'zone', matches } });

/**
 * Pit to port, in the order coal moves. Haul trucks belong to the pit or the
 * haul road by where they are now; stockpiles and conveyors by their area.
 */
const operations: OperationsDef = {
  stages: [
    {
      id: 'pit',
      label: 'Open pit',
      description: 'Coal and overburden are dug by excavators and loaded onto haul trucks. A radar watches the highwall; pumps keep the pit dry.',
      members: [{ type: 'excavator' }, zoneIs('haul-truck', 'pit'), { type: 'slope-radar' }, { type: 'sump' }],
      figures: [site$('tonnesToday'), site$('obToday'), site$('srToday')],
    },
    {
      id: 'haul',
      label: 'Haul road HR-1',
      description: 'Loaded trucks climb the ramp, cross the weighbridge and tip at the plant hopper, then return empty.',
      members: [zoneIs('haul-truck', 'haul'), { type: 'weighbridge' }, { type: 'fuel-station' }],
      figures: [site$('fleetActive'), site$('fleetAvailability')],
    },
    {
      id: 'plant',
      label: 'Coal preparation plant',
      description: 'ROM coal is crushed, screened and washed. Clean coal goes up the conveyors to the product stockpile.',
      members: [{ type: 'hopper' }, { type: 'crusher' }, { type: 'screen' }, { type: 'cyclone' }, { type: 'thickener' }, zoneIs('conveyor', 'CPP'), zoneIs('stockpile', '^CPP')],
      figures: [site$('plantFeedTph'), site$('yieldPct'), site$('crusherAmps')],
    },
    {
      id: 'chr',
      label: 'Coal haul road CHR-1',
      description: 'A wheel loader fills contractor tippers at the plant; they drive the coal haul road past the checkpoints to the port.',
      members: [{ type: 'wheel-loader' }, { type: 'coal-tipper' }, { type: 'checkpoint' }, zoneIs('stockpile', 'CHR')],
      figures: [site$('coalActive'), site$('hauledToPortToday')],
    },
    {
      id: 'port',
      label: 'Port',
      description: 'Coal is stockpiled at the port, conveyed along the jetty and loaded into barges; a tug moves the barges.',
      members: [zoneIs('stockpile', 'port'), { type: 'transfer-tower' }, zoneIs('conveyor', 'jetty'), { type: 'jetty' }, { type: 'shiploader' }, { type: 'barge' }, { type: 'tug' }],
      figures: [site$('bargeId'), site$('bargePct'), site$('bargedToday')],
    },
  ],
  flows: [
    { from: 'pit', to: 'haul', label: 'ROM coal', total: site$('tonnesToday', 'Mined today'), carriedBy: ['haul-truck'] },
    { from: 'haul', to: 'plant', label: 'ROM coal', rate: site$('romTph', 'Into the hopper'), carriedBy: ['haul-truck'] },
    { from: 'plant', to: 'chr', label: 'Clean coal', rate: site$('cleanTph', 'Clean coal out') },
    { from: 'chr', to: 'port', label: 'Clean coal', rate: site$('chrTph', 'Trucked to port'), total: site$('hauledToPortToday', 'Today'), carriedBy: ['coal-tipper'] },
    { from: 'port', label: 'Barged coal', total: site$('bargedToday', 'Barged today'), carriedBy: ['barge'] },
  ],
};

/** Top folders of the data browser. */
const CATEGORY: Record<string, string> = {
  site: 'Site',
  'haul-truck': 'Vehicles',
  'coal-tipper': 'Vehicles',
  excavator: 'Vehicles',
  'wheel-loader': 'Vehicles',
  crusher: 'Plant',
  hopper: 'Plant',
  screen: 'Plant',
  cyclone: 'Plant',
  thickener: 'Plant',
  conveyor: 'Plant',
  'transfer-tower': 'Plant',
  stockpile: 'Storage',
  barge: 'Port',
  shiploader: 'Port',
  jetty: 'Port',
  tug: 'Port',
  'slope-radar': 'Site services',
  sump: 'Site services',
  weighbridge: 'Site services',
  'fuel-station': 'Site services',
  checkpoint: 'Site services',
  camera: 'Cameras',
};

/**
 * Folders inside the simulated trucks: what their on-board fleet system
 * measures, by device. Kits (a GPS tracker, driver monitoring) add theirs
 * after these, and a truck that has a kit's device files those values there.
 */
const DATA_PACKAGES: DataPackageDef[] = [
  { id: 'gps', label: 'GPS', description: 'On-board fleet management GNSS', appliesTo: ['vehicle'], folders: [{ folder: 'Location', properties: ['position', 'lat', 'lon', 'elevationRL'] }, { folder: '', properties: ['speedKmh', 'speed', 'heading', 'direction', 'overspeed'] }] },
  { id: 'engine', label: 'Engine', description: 'Engine control unit', appliesTo: ['haul-truck', 'coal-tipper', 'wheel-loader'], folders: [{ folder: '', properties: ['engineTemp', 'fuel'] }] },
  { id: 'payload', label: 'Payload system', description: 'Strut-pressure payload monitor and body sensor', appliesTo: ['haul-truck', 'coal-tipper'], folders: [{ folder: '', properties: ['payload', 'loaded', 'bedTilt'] }] },
  { id: 'fatigue', label: 'Fatigue monitor', appliesTo: ['haul-truck', 'coal-tipper'], folders: [{ folder: '', properties: ['fatigue'] }] },
];

export const coalMining: PackageDef = {
  id: 'coal-mining',
  name: 'Coal Mining',
  version: PACKAGE_VERSION,
  description: 'Open-pit coal: pit, haul road, coal preparation plant, road haulage and barge port. Equipment hierarchy and material flow follow ISA-95.',
  interfaces: [
    { id: 'equipment', label: 'Equipment', description: 'Any monitored asset with a health score.', properties: ['health'] },
    { id: 'vehicle', label: 'Vehicle', description: 'A moving asset with a position, speed and heading from GNSS.', properties: ['position', 'speedKmh', 'heading', 'lat', 'lon'], formerly: [['position', 'direction', 'speedKmh', 'lat', 'lon', 'heading']] },
    ...NET_INTERFACES,
  ],
  objectTypes: [...objectTypes.map((t) => ({ ...t, category: CATEGORY[t.id] ?? t.category })), ...NET_OBJECT_TYPES, ...PART_TYPES],
  kits: KITS,
  dataPackages: [...DATA_PACKAGES, ...NET_DATA_PACKAGES],
  linkTypes: [
    { id: 'truck-loaded-by', label: 'Loaded by', from: 'haul-truck', to: 'excavator', cardinality: 'many-to-one', resolve: { by: 'property', property: 'loader' } },
    { id: 'tipper-loaded-by', label: 'Loaded by', from: 'coal-tipper', to: 'wheel-loader', cardinality: 'many-to-one', resolve: { by: 'property', property: 'loader' } },
    { id: 'barge-loaded-by', label: 'Loaded by', from: 'barge', to: 'shiploader', cardinality: 'many-to-one', resolve: { by: 'property', property: 'loader' } },
    { id: 'alert-about', label: 'About', from: 'alert', to: 'equipment', cardinality: 'many-to-one', resolve: { by: 'property', property: 'entityId' } },
    ...NET_LINK_TYPES,
  ],
  actionTypes: [
    {
      id: 'acknowledge-alert',
      label: 'Acknowledge alert',
      description: 'An operator confirms they have seen and handled the alert. It closes and stays in the history.',
      objectType: 'alert',
      params: [{ id: 'target', label: 'Alert', type: 'object', objectType: 'alert', required: true }],
      when: { property: 'status', equals: 'open' },
      effects: [{ set: { status: { const: 'closed' }, closedBy: { const: 'operator' }, closedAt: { now: true }, closedByUser: { actor: true } } }],
      roles: ['operator', 'hse'],
    },
  ],
  rules: NET_RULES,
  kpis,
  sources: [...demoSources, edgeAiSource],
  mappings,
  cameras,
  vaEngines,
  site,
  operations,
};
