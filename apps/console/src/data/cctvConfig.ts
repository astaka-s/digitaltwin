import * as THREE from 'three';
import type { CameraDef, CameraMaskDef, CameraStreamDef } from '@platform/contracts';
import { heightAt } from '../scene/terrain/heightfield';

/**
 * The site cameras as the 3D scene needs them, built from the published
 * camera definitions (Studio → Cameras & AI). The list is replaced in place
 * when a new version is published; `onCctvChange` tells the scene to rebuild.
 */
export interface CctvDef {
  id: string;
  name: string;
  zone: 'pit' | 'haul' | 'plant' | 'port';
  /** Pole base (x,z); y snapped to terrain unless `deckY` is set. */
  base: THREE.Vector3;
  /** Mount level when the mast stands on a structure (e.g. the jetty deck). */
  deckY?: number;
  mastHeight: number;
  /** The point the camera watches (PTZ home position). */
  target: THREE.Vector3;
  fov: number;
  range: number;
  ptz: boolean;
  profile: string;
  profileLabel: string;
  stream?: CameraStreamDef;
  masks?: CameraMaskDef[];
  vmsUrl?: string;
}

export function cctvFromCamera(c: CameraDef): CctvDef {
  const ground = c.mountY ?? heightAt(c.x, c.z);
  const eye = new THREE.Vector3(c.x, ground + c.mastHeight, c.z);
  const h = THREE.MathUtils.degToRad(c.heading);
  const t = THREE.MathUtils.degToRad(c.tilt);
  // Scene axes: +x east, +z south; heading is a compass bearing, tilt is down from the horizon.
  const dir = new THREE.Vector3(Math.sin(h) * Math.cos(t), -Math.sin(t), -Math.cos(h) * Math.cos(t));
  return {
    id: c.id,
    name: c.label,
    zone: (['pit', 'haul', 'plant', 'port'].includes(c.zone ?? '') ? c.zone : 'haul') as CctvDef['zone'],
    base: new THREE.Vector3(c.x, 0, c.z),
    deckY: c.mountY,
    mastHeight: c.mastHeight,
    target: eye.addScaledVector(dir, c.focus ?? c.range * 0.6),
    fov: c.fov,
    range: c.range,
    ptz: c.ptz,
    profile: c.profile ?? '',
    profileLabel: c.profileLabel ?? c.profile ?? 'Camera',
    stream: c.stream,
    masks: c.masks,
    vmsUrl: c.vmsUrl,
  };
}

/** Cameras that are turned on, in definition order. */
export const CCTV: CctvDef[] = [];

const listeners = new Set<() => void>();
let lastJson = '';
let version = 0;
/** Changes whenever the camera list does (for React's useSyncExternalStore). */
export const cctvVersion = () => version;

/** Replace the camera list; listeners run only when something changed. */
export function syncCctv(cameras: CameraDef[]) {
  const json = JSON.stringify(cameras);
  if (json === lastJson) return;
  lastJson = json;
  CCTV.splice(0, CCTV.length, ...cameras.filter((c) => c.enabled).map(cctvFromCamera));
  version++;
  for (const l of listeners) l();
}

export function onCctvChange(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
