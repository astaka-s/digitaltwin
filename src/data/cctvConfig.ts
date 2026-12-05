import * as THREE from 'three';
import { LAYOUT, LOAD_POSE, DUMP_POSE, JETTY } from './siteLayout';
import { heightAt, PIT } from '../scene/terrain/heightfield';

export type AnalyticsProfile = 'ppe' | 'chute' | 'barge-trim' | 'haul-speed' | 'highwall' | 'excavator' | 'stockpile-thermal';

export interface CctvDef {
  id: string;
  name: string;
  zone: 'pit' | 'haul' | 'plant' | 'port';
  /** Pole base (x,z); y snapped to terrain unless `deckY` is set. */
  base: THREE.Vector3;
  /** Mount level when the mast stands on a structure (e.g. the jetty deck). */
  deckY?: number;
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

const ground = (x: number, z: number, up = 0) => v(x, heightAt(x, z) + up, z);
const lp = LOAD_POSE.pos;
const right = new THREE.Vector3(-LOAD_POSE.dir.z, 0, LOAD_POSE.dir.x).normalize();
const W = LAYOUT.wall;
const wallMid = W.crest.clone().addScaledVector(W.inward, PIT.pitch * PIT.benches * 0.5);
const rampDown = LAYOUT.rampTop.clone().addScaledVector(W.along, 110).addScaledVector(W.inward, 26);
const wb = LAYOUT.weighbridge;
const o = LAYOUT.plantOrigin;
const deck = JETTY.toScene(-14, 7);

export const CCTV: CctvDef[] = [
  {
    id: 'CAM-01',
    name: 'Pit Loading Face PTZ',
    zone: 'pit',
    base: v(lp.x + right.x * 32 + LOAD_POSE.dir.x * 46, 0, lp.z + right.z * 32 + LOAD_POSE.dir.z * 46),
    mastHeight: 9,
    target: v(lp.x, lp.y + 3, lp.z),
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
    base: v(LAYOUT.radar.x + 24, 0, LAYOUT.radar.z + 6),
    mastHeight: 10,
    target: ground(wallMid.x, wallMid.z),
    fov: 50,
    range: Math.hypot(wallMid.x - LAYOUT.radar.x, wallMid.z - LAYOUT.radar.z) + 80,
    ptz: false,
    profile: 'highwall',
    profileLabel: 'Highwall Crest Deformation Watch',
  },
  {
    id: 'CAM-03',
    name: 'Ramp Exit / Haul Road',
    zone: 'haul',
    base: v(LAYOUT.rampTop.x - W.inward.x * 22 + W.along.x * 10, 0, LAYOUT.rampTop.z - W.inward.z * 22 + W.along.z * 10),
    mastHeight: 8,
    target: ground(rampDown.x, rampDown.z),
    fov: 46,
    range: 130,
    ptz: true,
    profile: 'haul-speed',
    profileLabel: 'Truck Speed & Driver Fatigue Analytics',
  },
  {
    id: 'CAM-04',
    name: 'Weighbridge WB-01',
    zone: 'haul',
    base: v(wb.x + 16, 0, wb.z + 20),
    mastHeight: 7,
    target: ground(wb.x, wb.z, 1.5),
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
    target: ground(LAYOUT.hopper.x, LAYOUT.hopper.z, 5),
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
    base: v(o.x + 178, 0, o.z + 22),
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
    base: v(o.x + 238, 0, o.z + 30),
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
    base: deck,
    deckY: JETTY.deckY,
    mastHeight: 12,
    target: v(LAYOUT.bargeA.x, JETTY.waterY + 2, LAYOUT.bargeA.z),
    fov: 50,
    range: 105,
    ptz: true,
    profile: 'barge-trim',
    profileLabel: 'Barge Trim Alignment & Spillage',
  },
];
