/** Tiny event bus carrying AI detection boxes for the CCTV picture-in-picture feed. */
export interface Detection {
  /** Normalised 0..1 box in PiP space (origin top-left). */
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  conf: number;
  tone: 'ok' | 'warn' | 'alarm' | 'info';
  /** Detection class for the analytics engine (person, no-hardhat, vehicle, …). */
  cls?: string;
  /** What was detected (object id), so the engine reports it once per sighting. */
  track?: string;
  /** Where it is on site. */
  pos?: [number, number, number];
}

type Cb = (cameraId: string, d: Detection[]) => void;
const subs = new Set<Cb>();

export const pipBus = {
  emit(cameraId: string, d: Detection[]) {
    for (const s of subs) s(cameraId, d);
  },
  subscribe(cb: Cb) {
    subs.add(cb);
    return () => {
      subs.delete(cb);
    };
  },
};

/**
 * Camera wall: transparent tile elements keyed by camera id, plus the grid
 * element behind them. The scene renders each camera into a texture and draws
 * it onto the WebGL canvas exactly under its tile.
 */
export const thumbRegistry = new Map<string, HTMLElement>();
export const wallRegistry: { grid: HTMLElement | null } = { grid: null };
