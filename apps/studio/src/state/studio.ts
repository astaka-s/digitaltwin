import { create } from 'zustand';
import type { Discovery, Envelope, PackageDef, PublishedVersion } from '@platform/contracts';
import { BrowserRegistryStorage, onRuntimeReport, readRuntimeReport, Registry, type RuntimeReport } from '@platform/runtime';
import { INDUSTRY_FUNCTIONS, INDUSTRY_PACKAGE } from '../lib/industry';

/**
 * Studio state: the workspace registry (published versions + one draft that
 * spans every tab), what is selected (drives the flow strip), and the latest
 * report from a running runtime (live samples and health).
 */

export const WORKSPACE = 'block-a';
export const WORKSPACE_LABEL = 'Block A · Pit-to-Port';
export const registry = new Registry(new BrowserRegistryStorage(WORKSPACE), INDUSTRY_PACKAGE);
/** Function ids the installed packages provide (for derived properties and status levels). */
export const FUNCTION_IDS = Object.keys(INDUSTRY_FUNCTIONS).sort();

export type TabId = 'flow' | 'overview' | 'sources' | 'agents' | 'cameras' | 'operations' | 'assets' | 'pipelines' | 'ontology' | 'map' | 'objects' | 'site3d' | 'rules' | 'integrations';

export type Selection =
  | { kind: 'source'; id: string }
  | { kind: 'stream'; source: string; id: string }
  | { kind: 'type'; id: string }
  | { kind: 'property'; type: string; id: string }
  | { kind: 'kpi'; id: string }
  | { kind: 'pipeline'; id: string }
  | null;

export interface AssetFocus {
  type: string;
  object?: string;
  /** A value to open on the page (#assets/<type>/<object>/<value>; the object may be empty). */
  value?: string;
}

export interface DialogSeed {
  name?: string;
  option?: string;
  objectType?: string;
}

interface StudioState {
  tab: TabId;
  sel: Selection;
  published: PublishedVersion;
  history: readonly PublishedVersion[];
  draft: PackageDef | null;
  report: RuntimeReport | null;
  toast: string | null;
  /** Streams and samples found by the last discover, per source (this session only). */
  discoveries: Record<string, Discovery>;
  /** Recent live records per "source/stream", gathered from runtime reports (for previews). */
  liveSamples: Record<string, Envelope[]>;
  /** The stream whose mapping is being edited, if any. */
  mapping: { source: string; stream: string; objectType?: string } | null;
  /** The open dialog of the frame (publish review, history, search, add a source, a system kit). */
  dialog: 'publish' | 'history' | 'search' | 'add-source' | 'kit' | 'tracker' | 'maker-cloud' | 'router-health' | 'pole-power' | 'new-object' | 'add-preview' | null;
  openDialog: (d: StudioState['dialog'], seed?: DialogSeed) => void;
  /** The object picked on the Objects page (#objects/<id>). */
  objectFocus: string | null;
  openObject: (id: string | null) => void;
  /** The asset page shown (#assets/<type>[/<object>]). */
  asset: AssetFocus | null;
  openAsset: (type: string, object?: string, value?: string) => void;
  /** What a dialog opened from search starts with (a name, a kind, a vehicle type); read once. */
  seed: DialogSeed | null;
  /** The twin type whose look in Vision is being edited, if any. */
  displayType: string | null;
  openDisplay: (typeId: string | null) => void;
  /** Simple: only the pages most people need (kept in this browser). */
  simple: boolean;
  setSimple: (v: boolean) => void;
  setDiscovery: (source: string, d: Discovery) => void;
  openMapper: (m: { source: string; stream: string; objectType?: string } | null) => void;
  setTab: (t: TabId) => void;
  /** Atlas › Map: the model (types and how they connect) or the data flow (the canvas). */
  mapView: MapView;
  setMapView: (v: MapView) => void;
  select: (s: Selection, tab?: TabId) => void;
  /** Edit the draft (created from the published version on first edit). */
  edit: (fn: (d: PackageDef) => void) => void;
  /** Earlier drafts, for undo (newest last), and undone ones, for redo. */
  undoStack: (PackageDef | null)[];
  redoStack: (PackageDef | null)[];
  undo: () => boolean;
  redo: () => boolean;
  discard: () => void;
  publish: (note: string) => PublishedVersion;
  rollback: (version: number) => void;
  notify: (msg: string) => void;
}

const TABS: TabId[] = ['flow', 'overview', 'sources', 'agents', 'cameras', 'operations', 'assets', 'pipelines', 'ontology', 'map', 'objects', 'site3d', 'rules', 'integrations'];

/** Deep links: #ontology/<type>/<property>, #sources/<source>/<stream>, #pipelines/<mapping id>. */
export type MapView = 'model' | 'data';

const fromHash = (): { tab: TabId; sel: Selection; object: string | null; asset: AssetFocus | null; mapView?: MapView } => {
  const [t0, a, b, c] = location.hash.replace('#', '').split('/').map(decodeURIComponent);
  // The Diagram became Atlas › Map (its model view); old #diagram links land there.
  const t = t0 === 'diagram' ? 'map' : t0;
  if (t0 === 'diagram') history.replaceState(null, '', '#map');
  if (t === 'map') return { tab: 'map', sel: null, object: null, asset: null, mapView: a === 'data' ? 'data' : 'model' };
  // Alert rules used to sit inside Pipelines; old links still land on them.
  if (t === 'pipelines' && a === 'rules') return { tab: 'rules', sel: null, object: null, asset: null };
  const tab = TABS.includes(t as TabId) ? (t as TabId) : 'flow';
  let sel: Selection = null;
  if (tab === 'ontology' && a) sel = b ? { kind: 'property', type: a, id: b } : { kind: 'type', id: a };
  if (tab === 'sources' && a) sel = b ? { kind: 'stream', source: a, id: b } : { kind: 'source', id: a };
  if (tab === 'pipelines' && a) sel = { kind: 'pipeline', id: a };
  return { tab, sel, object: tab === 'objects' && a ? a : null, asset: tab === 'assets' && a ? { type: a, ...(b ? { object: b } : {}), ...(c ? { value: c } : {}) } : null };
};

const UNDO_MAX = 60;
let lastEditAt = 0;

export const useStudio = create<StudioState>((set, get) => ({
  tab: fromHash().tab,
  sel: fromHash().sel,
  published: registry.current,
  history: registry.history(),
  draft: registry.draft,
  report: readRuntimeReport(WORKSPACE),
  toast: null,
  discoveries: {},
  liveSamples: {},
  mapping: null,
  dialog: location.hash === '#new' ? 'new-object' : location.hash === '#add' ? 'add-preview' : null,
  openDialog: (dialog, seed) => set({ dialog, seed: seed ?? null }),
  seed: null,
  objectFocus: fromHash().object,
  asset: fromHash().asset,
  openAsset: (type, object, value) => {
    set({ asset: { type, ...(object ? { object } : {}), ...(value ? { value } : {}) }, tab: 'assets' });
    const e = encodeURIComponent;
    history.replaceState(null, '', `#assets/${e(type)}${object || value ? `/${object ? e(object) : ''}` : ''}${value ? `/${e(value)}` : ''}`);
  },

  openObject: (objectFocus) => {
    set({ objectFocus });
    get().setTab('objects');
    history.replaceState(null, '', `#objects${objectFocus ? `/${encodeURIComponent(objectFocus)}` : ''}`);
  },
  displayType: null,
  openDisplay: (displayType) => set({ displayType }),
  simple: localStorage.getItem('studio.simple') !== '0',
  setSimple: (simple) => {
    localStorage.setItem('studio.simple', simple ? '1' : '0');
    set({ simple });
  },
  setDiscovery: (source, d) => set((s) => ({ discoveries: { ...s.discoveries, [source]: d } })),
  openMapper: (mapping) => set({ mapping }),
  setTab: (tab) => {
    history.replaceState(null, '', tab === 'map' && get().mapView === 'data' ? '#map/data' : `#${tab}`);
    set({ tab });
  },
  mapView: fromHash().mapView ?? 'model',
  setMapView: (mapView) => {
    history.replaceState(null, '', mapView === 'data' ? '#map/data' : '#map');
    set({ mapView, tab: 'map' });
  },
  select: (sel, tab) => {
    if (tab) get().setTab(tab);
    set({ sel });
  },
  edit: (fn) => {
    const before = get().draft;
    const base = structuredClone(before ?? get().published.definition);
    fn(base);
    // Typing makes many edits: a burst counts as one step to undo.
    const now = Date.now();
    if (now - lastEditAt > 800) set((s) => ({ undoStack: [...s.undoStack, before].slice(-UNDO_MAX), redoStack: [] }));
    else if (get().redoStack.length) set({ redoStack: [] });
    lastEditAt = now;
    registry.setDraft(base);
  },
  undoStack: [],
  redoStack: [],
  undo: () => {
    const u = get().undoStack;
    if (!u.length) return false;
    const prev = u[u.length - 1];
    set((s) => ({ undoStack: u.slice(0, -1), redoStack: [...s.redoStack, s.draft] }));
    lastEditAt = 0;
    registry.setDraft(prev ? structuredClone(prev) : null);
    return true;
  },
  redo: () => {
    const r = get().redoStack;
    if (!r.length) return false;
    const next = r[r.length - 1];
    set((s) => ({ redoStack: r.slice(0, -1), undoStack: [...s.undoStack, s.draft] }));
    lastEditAt = 0;
    registry.setDraft(next ? structuredClone(next) : null);
    return true;
  },
  discard: () => {
    set({ undoStack: [], redoStack: [] });
    registry.setDraft(null);
  },
  publish: (note) => {
    set({ undoStack: [], redoStack: [] });
    return registry.publish(get().draft!, note || 'Published from Studio', 'studio admin');
  },
  rollback: (v) => {
    registry.rollback(v, 'studio admin');
    get().notify(`Rolled back: version ${v} is live again as version ${registry.current.version}`);
  },
  notify: (toast) => {
    set({ toast });
    setTimeout(() => get().toast === toast && set({ toast: null }), 4200);
  },
}));

registry.subscribe(() => useStudio.setState({ published: registry.current, history: registry.history(), draft: registry.draft }));
const keepSamples = (report: RuntimeReport | null) => {
  if (!report) return {};
  const next = { ...useStudio.getState()?.liveSamples };
  for (const st of report.sources)
    for (const [stream, e] of Object.entries(st.samples)) {
      const k = `${st.sourceId}/${stream}`;
      const list = next[k] ?? [];
      if (list.some((x) => x.time === e.time && x.subject === e.subject)) continue;
      // One sample per subject, newest first, so previews show several objects.
      next[k] = [e, ...list.filter((x) => x.subject !== e.subject || !e.subject)].slice(0, 12);
    }
  return next;
};
useStudio.setState({ liveSamples: keepSamples(useStudio.getState().report) });
onRuntimeReport(WORKSPACE, (report) => useStudio.setState({ report, liveSamples: keepSamples(report) }));

/** The definition being looked at: the draft if there is one, else the published version. */
export const useWorking = () => useStudio((s) => s.draft ?? s.published.definition);

/** A runtime is "live" when it reported in the last 8 seconds. */
export const isLive = (r: RuntimeReport | null) => !!r && Date.now() - r.at < 8000;

// Links like studio/#sources (and the browser's back button) switch tabs.
window.addEventListener('hashchange', () => {
  if (location.hash === '#new') return useStudio.setState({ dialog: 'new-object' });
  if (location.hash === '#add') return useStudio.setState({ dialog: 'add-preview' });
  const { object, asset, mapView, ...h } = fromHash();
  useStudio.setState(h.sel ? h : h.tab === 'objects' ? { tab: h.tab, objectFocus: object } : h.tab === 'assets' ? { tab: h.tab, asset } : h.tab === 'map' ? { tab: h.tab, mapView } : { tab: h.tab });
});

