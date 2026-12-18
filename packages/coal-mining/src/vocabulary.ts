import type { AddRecipe, IndustryVocabulary, RecipeConnect } from '@platform/contracts';

/**
 * The words of coal mining, for Studio: search synonyms and examples, the
 * Add recipes for mining machines, and the named places of this site.
 * Studio itself stays general; another industry ships its own vocabulary.
 */

const tracker = (product: string): RecipeConnect => ({
  kind: 'device',
  ask: { label: 'Its IMEI', placeholder: '15 digits, on the tracker’s label', hint: 'The tracker sends it with every message; that is how we know which truck is which.' },
  settings: [
    ['Server', 'gw.oculus-twin.app'],
    ['Port', '5027 (TCP)'],
    ['Protocol', product],
  ],
  where: 'In the tracker’s setup app (Teltonika Configurator, or by SMS), under GPRS › Server settings.',
});

const recipes: AddRecipe[] = [
  {
    id: 'dump-truck', group: 'Vehicles', label: 'Dump truck', icon: 'truck', about: 'Position, speed, payload, fuel and engine faults from its GPS tracker.', keywords: ['dump', 'tipper', 'truck', 'dt', 'coal', 'hauler'], prefix: 'DT', moves: true,
    connect: tracker('Teltonika (Codec 8)'),
    values: [{ label: 'Speed', unit: 'km/h', base: 28, jitter: 8 }, { label: 'Payload', unit: 't', base: 27.5, jitter: 2, decimals: 1 }, { label: 'Fuel', unit: '%', base: 64, jitter: 1, warn: 15 }, { label: 'Engine hours', unit: 'h', base: 8412, jitter: 0 }],
    alerts: ['Speeding in a zone', 'Low fuel', 'Engine fault code', 'Tracker silent for 10 min'],
    look: 'A dump truck that drives on the 3D map', makes: ['Source: GPS trackers (shared by all trucks)', 'Twin type: Dump truck (12 values)', 'Mapping: tracker fields → Dump truck', '4 alert rules'],
    trouble: 'The tracker has not reported yet. Most often the server address or port was typed with a space; check them in its setup app, and that the SIM has data.',
  },
  {
    id: 'haul-truck', group: 'Vehicles', label: 'Haul truck', icon: 'truck', about: 'Large mining truck: position, speed, payload, tyre and engine health.', keywords: ['haul', 'truck', 'ht', 'cat', 'komatsu'], prefix: 'HT', moves: true,
    connect: tracker('Teltonika (Codec 8)'),
    values: [{ label: 'Speed', unit: 'km/h', base: 24, jitter: 6 }, { label: 'Payload', unit: 't', base: 91, jitter: 4 }, { label: 'Fuel', unit: '%', base: 58, jitter: 1, warn: 15 }, { label: 'Tyre temp', unit: '°C', base: 61, jitter: 3, warn: 85 }],
    alerts: ['Overspeed on ramp', 'Overload', 'Hot tyre', 'Tracker silent'],
    look: 'A haul truck that drives on the 3D map', makes: ['Source: GPS trackers', 'Twin type: Haul truck', 'Mapping', '4 alert rules'],
    trouble: 'The tracker has not reported yet: check the server address and port in its setup app, and that the SIM has data.',
  },
  {
    id: 'excavator', group: 'Vehicles', label: 'Excavator', icon: 'truck', about: 'Where it digs, hours, fuel and swing count.', keywords: ['excavator', 'digger', 'ex', 'shovel', 'loader'], prefix: 'EX', moves: true,
    connect: tracker('Teltonika (Codec 8)'),
    values: [{ label: 'Engine', unit: '', base: 1, jitter: 0 }, { label: 'Fuel', unit: '%', base: 71, jitter: 1, warn: 15 }, { label: 'Swings / h', base: 118, jitter: 10 }, { label: 'Engine hours', unit: 'h', base: 12004, jitter: 0 }],
    alerts: ['Idle for 20 min', 'Low fuel', 'Tracker silent'],
    look: 'An excavator on the 3D map', makes: ['Source: GPS trackers', 'Twin type: Excavator', 'Mapping', '3 alert rules'],
    trouble: 'The tracker has not reported yet: check the server address and port in its setup app.',
  },
  {
    id: 'crusher', group: 'Equipment', label: 'Crusher', icon: 'plant', about: 'Throughput, motor current, bearing temperature and chokes.', keywords: ['crusher', 'cr', 'sizer'], prefix: 'CR', moves: false,
    connect: { kind: 'read', ask: { label: 'Address of the plant PLC', placeholder: 'e.g. 10.0.4.21', hint: 'The PLC that runs the crusher.' }, found: 'Found an OPC UA server · 16 tags for this crusher' },
    values: [{ label: 'Throughput', unit: 't/h', base: 1450, jitter: 50 }, { label: 'Motor current', unit: 'A', base: 207, jitter: 6, warn: 250 }, { label: 'Bearing temp', unit: '°C', base: 68, jitter: 2, warn: 85 }],
    alerts: ['Choke', 'Bearing hot', 'Not answering'],
    look: 'Its crusher lights up on the site', makes: ['Source: OPC UA', 'Twin type: Crusher', 'Mapping', '3 alert rules'],
    trouble: 'The site gateway cannot reach the PLC: check the address and that OPC UA is on.',
  },
];

export const coalMiningVocabulary: IndustryVocabulary = {
  industry: 'Coal mining',
  productName: 'OculusMining',
  synonyms: [
    ['dump truck', 'dump trucks', 'haul truck', 'hauler', 'rigid truck', 'rigid dump', 'dumper', 'tipper', 'coal tipper', 'truck', 'trucks', 'haul trucks', 'dump'],
    ['excavator', 'excavators', 'shovel', 'digger'],
    ['stockpile', 'stockpiles', 'pile'],
    ['pump', 'pumps', 'dewatering', 'sump', 'sumps'],
    ['payload', 'load', 'tonnes', 'tons'],
  ],
  examples: ['excavator heading', 'where is HT-04', 'integrate a dump truck OBD', 'where does truck speed come from', 'how is the crusher defined'],
  searchHint: 'integrate a dump truck OBD',
  thingsExample: 'trucks, crushers, barges',
  recipes,
  landmarks: [
    { label: 'In the pit', x: 0, z: -200 },
    { label: 'Next to the CPP', x: 2500, z: 1580 },
    { label: 'At Pos Martani', x: 3146, z: 1630 },
    { label: 'At Simpang Telkom', x: 2200, z: 7462 },
    { label: 'At the north stockpile', x: 2274, z: 11491 },
    { label: 'At Bunati port', x: 2641, z: 14116 },
  ],
  areas: [
    { id: 'pit', label: 'Open pit' },
    { id: 'haul', label: 'Haul road' },
    { id: 'plant', label: 'CPP' },
    { id: 'port', label: 'Port' },
  ],
  drivenTypes: ['excavator', 'wheel-loader', 'dozer', 'grader'],
  cycleTargets: { 'haul-truck': 29 },
  idPrefixes: { 'haul-truck': 'HT', 'coal-tipper': 'DT', excavator: 'EX', 'wheel-loader': 'WL' },
  obdTypes: ['coal-tipper'],
};
