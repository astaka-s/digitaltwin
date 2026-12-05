import type * as THREE from 'three';
import type { MockTelemetryStream } from '../../data/mockTelemetryStream';

export interface ZoneContext {
  stream: MockTelemetryStream;
  /** Simulation time in seconds (stops when paused). */
  t: number;
  /** Wall-clock seconds, for UI pulses that run even while paused. */
  wall: number;
}

/** Contract every site zone module implements. */
export interface Zone {
  readonly name: string;
  readonly root: THREE.Group;
  update(dt: number, ctx: ZoneContext): void;
  /** Exploded-view factor 0..1 (only the CPP uses it). */
  setExploded?(f: number): void;
  setThermal?(on: boolean): void;
  /** Live world position of an entity owned by this zone, for fly-to and beacons. */
  entityPosition?(id: string, out: THREE.Vector3): boolean;
}
