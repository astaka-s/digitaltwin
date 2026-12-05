import { create } from 'zustand';
import type { AlertCleared, AlertEvent, FaultKind } from '../data/mockTelemetryStream';
import { telemetry } from '../data/mockTelemetryStream';
import { CCTV } from '../data/cctvConfig';
import { useWorkspace } from './useWorkspace';

export type PresetId = 'overview' | 'pit' | 'haul' | 'plant' | 'coal' | 'port';

export interface Selection {
  id: string;
  kind: 'truck' | 'machine' | 'barge' | 'stockpile' | 'camera';
}

export interface TwinAlert extends AlertEvent {
  cameraId: string | null;
  /** Closed: by an operator, or automatically when its condition ended. Closed alerts stay in the log. */
  acknowledged: boolean;
  closedBy?: 'operator' | 'auto';
  closedAt?: number;
  /** Why it closed, e.g. "HT-04 back under the speed limit". */
  closeNote?: string;
}

export interface ViewModes {
  xray: boolean;
  exploded: boolean;
  thermal: boolean;
  fov: boolean;
  /** Muted environment, monitored assets emphasised. */
  focus: boolean;
  /** Satellite ground, trees and the land beyond the site; off leaves the site model (pit, roads, pads, assets). */
  environment: boolean;
  /** Floating ID / speed / status tags above trucks and heavy machines. */
  tags: boolean;
}

type Kpi = ReturnType<typeof telemetry.kpiSnapshot>;

export type AppView = 'twin' | 'analytics';
export type GraphicsQuality = 'balanced' | 'high' | 'ultra';

const savedQuality = (() => {
  try {
    const q = localStorage.getItem('twin.quality');
    return q === 'balanced' || q === 'high' || q === 'ultra' ? q : 'high';
  } catch {
    return 'high';
  }
})() as GraphicsQuality;

interface TwinState {
  view: AppView;
  setView: (v: AppView) => void;
  quality: GraphicsQuality;
  setQuality: (q: GraphicsQuality) => void;
  ready: boolean;
  fps: number;
  drawCalls: number;
  viewModes: ViewModes;
  selection: Selection | null;
  hovered: string | null;
  alerts: TwinAlert[];
  feedOpen: boolean;
  paused: boolean;
  timeScale: number;
  activePreset: PresetId | null;
  kpi: Kpi;
  setReady: () => void;
  setPerf: (fps: number, drawCalls: number) => void;
  toggleView: (k: keyof ViewModes) => void;
  setStandard: () => void;
  select: (s: Selection | null) => void;
  setHovered: (id: string | null) => void;
  setFeedOpen: (v: boolean) => void;
  acknowledge: (id: string) => void;
  clearAcknowledged: () => void;
  setPaused: (v: boolean) => void;
  setTimeScale: (v: number) => void;
  setActivePreset: (p: PresetId | null) => void;
  trigger: (k: FaultKind) => void;
}

function nearestCamera(pos: [number, number, number]) {
  let best: string | null = null;
  let bd = Infinity;
  for (const c of CCTV) {
    const d = Math.hypot(c.target.x - pos[0], c.target.z - pos[2]) * 0.6 + Math.hypot(c.base.x - pos[0], c.base.z - pos[2]) * 0.4;
    if (d < bd) {
      bd = d;
      best = c.id;
    }
  }
  return best;
}

export const useTwinStore = create<TwinState>((set, get) => ({
  view: 'twin',
  setView: (view) => set({ view }),
  quality: savedQuality,
  setQuality: (quality) => {
    try {
      localStorage.setItem('twin.quality', quality);
    } catch {
      /* storage unavailable: setting lasts for the session */
    }
    set({ quality });
  },
  ready: false,
  fps: 0,
  drawCalls: 0,
  viewModes: { xray: false, exploded: false, thermal: false, fov: true, focus: true, environment: true, tags: true },
  selection: null,
  hovered: null,
  alerts: [],
  feedOpen: true,
  paused: false,
  timeScale: 1,
  activePreset: 'overview',
  kpi: telemetry.kpiSnapshot(),
  setReady: () => set({ ready: true }),
  setPerf: (fps, drawCalls) => set({ fps, drawCalls }),
  toggleView: (k) => set((s) => ({ viewModes: { ...s.viewModes, [k]: !s.viewModes[k] } })),
  setStandard: () => set((s) => ({ viewModes: { ...s.viewModes, xray: false, thermal: false } })),
  select: (selection) => set({ selection }),
  setHovered: (hovered) => (get().hovered === hovered ? undefined : set({ hovered })),
  setFeedOpen: (feedOpen) => {
    // Opening the feed also brings its panel back if it was minimised or closed.
    if (feedOpen) useWorkspace.getState().reveal('alerts');
    set({ feedOpen });
  },
  acknowledge: (id) =>
    set((s) => ({
      alerts: s.alerts.map((a) => (a.id === id && !a.acknowledged ? { ...a, acknowledged: true, closedBy: 'operator', closedAt: Date.now() } : a)),
    })),
  clearAcknowledged: () => set((s) => ({ alerts: s.alerts.filter((a) => !a.acknowledged) })),
  setPaused: (paused) => set({ paused }),
  setTimeScale: (timeScale) => set({ timeScale }),
  setActivePreset: (activePreset) => set({ activePreset }),
  trigger: (k) => {
    telemetry.triggerFault(k);
    useWorkspace.getState().reveal('alerts');
    set({ feedOpen: true });
  },
}));

// Bridge the telemetry broker into UI state.
telemetry.subscribe('site/alerts/#', (msg) => {
  const ev = msg.payload as AlertEvent;
  const alert: TwinAlert = { ...ev, cameraId: nearestCamera(ev.position), acknowledged: false };
  useTwinStore.setState((s) => ({ alerts: [alert, ...s.alerts].slice(0, 200) }));
});
telemetry.subscribe('site/alert-status/cleared', (msg) => {
  const c = msg.payload as AlertCleared;
  useTwinStore.setState((s) => ({
    alerts: s.alerts.map((a) =>
      a.id !== c.id ? a : a.acknowledged ? { ...a, closeNote: c.note } : { ...a, acknowledged: true, closedBy: 'auto', closedAt: c.ts, closeNote: c.note },
    ),
  }));
});
telemetry.subscribe('site/kpi/summary', (msg) => {
  useTwinStore.setState({ kpi: msg.payload as Kpi });
});
