import { create } from 'zustand';
import { alertFromObject, type AlertEvent, type FaultKind } from '../twin/views';
import { triggerDemoFault, twin } from '../twin/platform';
import { CCTV } from '../data/cctvConfig';
import { useWorkspace } from './useWorkspace';

export type PresetId = 'overview' | 'pit' | 'haul' | 'plant' | 'coal' | 'port';

export interface Selection {
  id: string;
  kind: 'vehicle' | 'machine' | 'barge' | 'stockpile' | 'camera';
}

/** What a right-click opened a menu on: an object, or a place label (an area). */
export interface ContextMenuState {
  x: number;
  y: number;
  target: Selection | null;
  /** The label's text as drawn, for a place label. */
  label?: string;
  preset?: PresetId;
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
  /** Satellite ground, trees and the land beyond the site; off leaves the site model (roads, pads, assets). */
  environment: boolean;
  /** Floating ID / speed / status tags above vehicles and machines. */
  tags: boolean;
  /** Routers, switches, radios and links, coloured by status. */
  network: boolean;
}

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
  /** Layers of Studio-added objects switched off in the View menu. */
  hiddenLayers: string[];
  toggleLayer: (layer: string) => void;
  selection: Selection | null;
  hovered: string | null;
  alerts: TwinAlert[];
  feedOpen: boolean;
  paused: boolean;
  timeScale: number;
  activePreset: PresetId | null;
  /** Bumped when an object a KPI card reads changes, so the cards redraw. */
  kpiTick: number;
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
  context: ContextMenuState | null;
  openContext: (c: ContextMenuState | null) => void;
  /** The object whose edit dialog is open. */
  editing: string | null;
  setEditing: (id: string | null) => void;
  /** The area whose rename dialog is open ('' = choose one). */
  renaming: string | null;
  setRenaming: (area: string | null) => void;
  /** The data browser's path while it is open ('' = the top; null = closed). */
  browsing: string | null;
  setBrowsing: (path: string | null) => void;
  /** The data browser as a table of this twin type (null: folders). */
  browseTable: string | null;
  openTable: (type: string | null) => void;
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
  viewModes: { xray: false, exploded: false, thermal: false, fov: true, focus: true, environment: true, tags: true, network: true },
  selection: null,
  hovered: null,
  alerts: [],
  feedOpen: true,
  paused: false,
  timeScale: 1,
  activePreset: 'overview',
  kpiTick: 0,
  setReady: () => set({ ready: true }),
  setPerf: (fps, drawCalls) => set({ fps, drawCalls }),
  hiddenLayers: [],
  toggleLayer: (l) => set((s) => ({ hiddenLayers: s.hiddenLayers.includes(l) ? s.hiddenLayers.filter((x) => x !== l) : [...s.hiddenLayers, l] })),
  toggleView: (k) => set((s) => ({ viewModes: { ...s.viewModes, [k]: !s.viewModes[k] } })),
  setStandard: () => set((s) => ({ viewModes: { ...s.viewModes, xray: false, thermal: false } })),
  select: (selection) => set({ selection }),
  setHovered: (hovered) => (get().hovered === hovered ? undefined : set({ hovered })),
  setFeedOpen: (feedOpen) => {
    // Opening the feed also brings its panel back if it was minimised or closed.
    if (feedOpen) useWorkspace.getState().reveal('alerts');
    set({ feedOpen });
  },
  // An action on the Alert object: validated, applied and audited by the platform; the feed follows the object.
  acknowledge: (id) => void twin.apply('acknowledge-alert', { target: id }),
  clearAcknowledged: () => set((s) => ({ alerts: s.alerts.filter((a) => !a.acknowledged) })),
  setPaused: (paused) => set({ paused }),
  setTimeScale: (timeScale) => set({ timeScale }),
  setActivePreset: (activePreset) => set({ activePreset }),
  context: null,
  openContext: (context) => set({ context }),
  editing: null,
  setEditing: (editing) => set({ editing, context: null }),
  renaming: null,
  setRenaming: (renaming) => set({ renaming, context: null }),
  browsing: null,
  setBrowsing: (browsing) => set(browsing === null ? { browsing, browseTable: null, context: null } : { browsing, context: null }),
  browseTable: null,
  openTable: (browseTable) => set((s) => ({ browseTable, browsing: s.browsing ?? '', context: null })),
  trigger: (k) => {
    triggerDemoFault(k);
    useWorkspace.getState().reveal('alerts');
    set({ feedOpen: true });
  },
}));

// Mirror alerts into UI state, and redraw KPI cards when the objects they read change.
let kpiCache: { def: unknown; ids: Set<string> } = { def: null, ids: new Set() };
function kpiObjects() {
  const def = twin.definition;
  if (kpiCache.def !== def) kpiCache = { def, ids: new Set(def.kpis.map((k) => k.objectId)) };
  return kpiCache.ids;
}
function alertState(id: string): Partial<TwinAlert> {
  const p = twin.get(id)?.props ?? {};
  return p.status === 'closed'
    ? { acknowledged: true, closedBy: p.closedBy as TwinAlert['closedBy'], closedAt: p.closedAt as number, closeNote: p.closeNote as string | undefined }
    : { acknowledged: false };
}

twin.objects.subscribe((c) => {
  const created = c.created.map((id) => twin.get(id)!).filter((o) => o.type === 'alert');
  const updated = new Set(c.updated.filter((id) => twin.get(id)?.type === 'alert'));
  if (created.length || updated.size) {
    useTwinStore.setState((s) => {
      const fresh = created.reverse().map((o): TwinAlert => {
        const ev = alertFromObject(o);
        return { ...ev, cameraId: nearestCamera(ev.position), acknowledged: false, ...alertState(o.id) };
      });
      const alerts = updated.size ? s.alerts.map((a) => (updated.has(a.id) ? { ...a, ...alertState(a.id) } : a)) : s.alerts;
      return { alerts: [...fresh, ...alerts].slice(0, 200) };
    });
  }
  const read = kpiObjects();
  if (c.updated.some((id) => read.has(id)) || c.created.some((id) => read.has(id))) useTwinStore.setState((s) => ({ kpiTick: s.kpiTick + 1 }));
});
