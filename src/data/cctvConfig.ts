import * as THREE from 'three';
import { LAYOUT, LOAD_POSE, DUMP_POSE } from './siteLayout';
import { PORT_SHIFT } from '../scene/terrain/heightfield';

export type AnalyticsProfile =
  | 'ppe'
  | 'chute'
  | 'barge-trim'
  | 'haul-speed'
  | 'highwall'
  | 'excavator'
  | 'stockpile-thermal';

export interface CctvDef {
  id: string;
  name: string;
  zone: 'pit' | 'haul' | 'plant' | 'port';
  /** Pole base (x,z); y snapped to terrain. */
  base: THREE.Vector3;
  mastHeight: number;
  /** Look-at target in world space (y resolved by caller if `targetY` absent). */
  target: THREE.Vector3;
  fov: number;
  range: number;
  ptz: boolean;
  profile: AnalyticsProfile;
  profileLabel: string;
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export const CCTV: CctvDef[] = [
  {
    id: 'CAM-01',
    name: 'Pit Loading Face PTZ',
    zone: 'pit',
    base: v(-262, 0, 30),
    mastHeight: 9,
    target: v(LOAD_POSE.pos.x, LOAD_POSE.pos.y + 3, LOAD_POSE.pos.z),
    fov: 44,
    range: 95,
    ptz: true,
    profile: 'excavator',
    profileLabel: 'Excavator Swing Zone & Truck Spotting',
  },
  {
    id: 'CAM-02',
    name: 'Highwall Slope Monitor',
    zone: 'pit',
    base: v(-284, 0, 126),
    mastHeight: 10,
    target: v(-300, -26, -80),
    fov: 50,
    range: 210,
    ptz: false,
    profile: 'highwall',
    profileLabel: 'Highwall Crest Deformation Watch',
  },
  {
    id: 'CAM-03',
    name: 'Ramp Exit / Haul Road',
    zone: 'haul',
    base: v(-128, 0, -18),
    mastHeight: 8,
    target: v(-175, -8, 0),
    fov: 46,
    range: 85,
    ptz: true,
    profile: 'haul-speed',
    profileLabel: 'Truck Speed & Driver Fatigue Analytics',
  },
  {
    id: 'CAM-04',
    name: 'Weighbridge WB-01',
    zone: 'haul',
    base: v(-12, 0, 74),
    mastHeight: 7,
    target: v(LAYOUT.weighbridge.x, 1.5, LAYOUT.weighbridge.z),
    fov: 52,
    range: 55,
    ptz: false,
    profile: 'haul-speed',
    profileLabel: 'ANPR & Payload Verification',
  },
  {
    id: 'CAM-05',
    name: 'ROM Hopper Dump Station',
    zone: 'plant',
    base: v(DUMP_POSE.pos.x - 24, 0, DUMP_POSE.pos.z + 26),
    mastHeight: 10,
    target: v(LAYOUT.hopper.x, 5, LAYOUT.hopper.z),
    fov: 48,
    range: 60,
    ptz: true,
    profile: 'ppe',
    profileLabel: 'PPE Check · Hard Hat / Hi-Vis',
  },
  {
    id: 'CAM-06',
    name: 'CV-02 Transfer Chute',
    zone: 'plant',
    base: v(178, 0, 22),
    mastHeight: 12,
    target: v(LAYOUT.chuteCV02.x, 13, LAYOUT.chuteCV02.z),
    fov: 40,
    range: 55,
    ptz: false,
    profile: 'chute',
    profileLabel: 'Chute Blockage Monitor',
  },
  {
    id: 'CAM-07',
    name: 'Clean Coal Stockpile IR',
    zone: 'plant',
    base: v(238, 0, 30),
    mastHeight: 12,
    target: v(LAYOUT.cleanStockpile.x, 6, LAYOUT.cleanStockpile.z),
    fov: 50,
    range: 75,
    ptz: false,
    profile: 'stockpile-thermal',
    profileLabel: 'Radiometric Thermal · Self-Heating',
  },
  {
    id: 'CAM-08',
    name: 'Jetty Shiploader',
    zone: 'port',
    base: v(426 + PORT_SHIFT, 0, 34),
    mastHeight: 12,
    target: v(LAYOUT.bargeA.x, 0, LAYOUT.bargeA.z),
    fov: 50,
    range: 105,
    ptz: true,
    profile: 'barge-trim',
    profileLabel: 'Barge Trim Alignment & Spillage',
  },
];
