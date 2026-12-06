import type { Connector } from '@platform/runtime';
import { edgeAiManifest } from '@platform/connectors';
import { twinApi } from '../scene/twinApi';

/**
 * Demo video-analytics engine. It looks through every simulated site camera
 * once a second and reports what it sees the way an edge AI box would: one
 * record per sighting (camera, class, confidence, box), repeated while the
 * object stays in view. Like real engines it also makes mistakes: low-confidence
 * people that are signs or shadows, dust read as smoke, the odd animal. Those
 * are what thresholds, masks and review in the Studio are for.
 */

const REPEAT_S = 20;

/** Fixed spots per camera where the engine keeps seeing things that are not there. */
const GHOSTS: Record<string, { cls: string; box: [number, number, number, number]; conf: [number, number] }[]> = {
  'CAM-01': [{ cls: 'person', box: [0.83, 0.52, 0.035, 0.11], conf: [0.32, 0.62] }],
  'CAM-03': [{ cls: 'animal', box: [0.08, 0.66, 0.06, 0.06], conf: [0.4, 0.7] }],
  'CAM-04': [{ cls: 'no-hivis', box: [0.62, 0.38, 0.04, 0.12], conf: [0.35, 0.66] }],
  // Dust from the dump pocket: an obvious place for a mask.
  'CAM-05': [{ cls: 'smoke', box: [0.66, 0.08, 0.22, 0.2], conf: [0.55, 0.88] }],
  'CAM-07': [{ cls: 'smoke', box: [0.2, 0.18, 0.16, 0.15], conf: [0.45, 0.8] }],
  'CAM-08': [
    { cls: 'smoke', box: [0.4, 0.12, 0.2, 0.16], conf: [0.6, 0.9] },
    { cls: 'spillage', box: [0.55, 0.7, 0.14, 0.1], conf: [0.4, 0.75] },
  ],
};

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const jitter = (b: [number, number, number, number]): [number, number, number, number] => [b[0] + rnd(-0.01, 0.01), b[1] + rnd(-0.01, 0.01), b[2] * rnd(0.9, 1.1), b[3] * rnd(0.9, 1.1)];

export const edgeAiConnector: Connector = {
  manifest: edgeAiManifest,
  start(ctx) {
    const perMin = Math.max(0, Number(ctx.settings.falseAlarms ?? 2));
    const seen = new Map<string, number>();
    let acc = 0;
    let wall = 0;
    const send = (data: Record<string, unknown>, subject: string) => ctx.emit({ source: ctx.source.id, type: 'detections', subject, time: Date.now(), data });
    return {
      tick(dt) {
        if (dt <= 0) return;
        acc += dt;
        wall += dt;
        if (acc < 1) return;
        const step = acc;
        acc = 0;
        const scene = twinApi.get();
        if (!scene) return;
        const now = Date.now();
        const visible = new Set<string>();
        for (const d of scene.allDetections()) {
          const k = `${d.camera}|${d.track}|${d.cls}`;
          visible.add(k);
          const last = seen.get(k);
          if (last !== undefined && wall - last < REPEAT_S) continue;
          seen.set(k, wall);
          send(
            { camera: d.camera, class: d.cls, confidence: +d.conf.toFixed(3), box: [d.x, d.y, d.w, d.h].map((v) => +v.toFixed(4)), track: d.track, position: d.pos, ts: now },
            d.camera,
          );
        }
        // Forget objects that left the picture, so they count again when they come back.
        for (const k of seen.keys()) if (!visible.has(k) && wall - seen.get(k)! > 3) seen.delete(k);
        // False alarms, about `perMin` per camera per minute where the camera has a trouble spot.
        for (const [camera, spots] of Object.entries(GHOSTS)) {
          if (Math.random() > (perMin / 60) * step) continue;
          const g = spots[Math.floor(Math.random() * spots.length)];
          send({ camera, class: g.cls, confidence: +rnd(...g.conf).toFixed(3), box: jitter(g.box).map((v) => +v.toFixed(4)), track: `${camera}-${g.cls}-spot`, ts: now }, camera);
        }
      },
      stop() {
        seen.clear();
      },
    };
  },
};
