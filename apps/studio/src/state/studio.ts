import { create } from 'zustand';
import type { Discovery, PackageDef, PublishedVersion } from '@platform/contracts';
import { BrowserRegistryStorage, onRuntimeReport, readRuntimeReport, Registry, type RuntimeReport } from '@platform/runtime';
import { coalMining, functions } from '@platform/coal-mining';

/**
 * Studio state: the workspace registry (published versions + one draft that
 * spans every tab), what is selected (drives the flow strip), and the latest
 * report from a running runtime (live samples and health).
 */

export const WORKSPACE = 'block-a';
export const WORKSPACE_LABEL = 'Block A · Pit-to-Port';
export const registry = new Registry(new BrowserRegistryStorage(WORKSPACE), coalMining);
/** Function ids the installed packages provide (for derived properties and status levels). */
export const FUNCTION_IDS = Object.keys(functions).sort();

export type TabId = 'overview' | 'sources' | 'agents' | 'cameras' | 'pipelines' | 'ontology' | 'site3d' | 'integrations';

export type Selection =
  | { kind: 'source'; id: string }
  | { kind: 'stream'; source: string; id: string }
  | { kind: 'type'; id: string }
  | { kind: 'property'; type: string; id: string }
  | { kind: 'kpi'; id: string }
  | null;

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
  /** The stream whose mapping is being edited, if any. */
  mapping: { source: string; stream: string } | null;
  setDiscovery: (source: string, d: Discovery) => void;
  openMapper: (m: { source: string; stream: string } | null) => void;
  setTab: (t: TabId) => void;
  select: (s: Selection, tab?: TabId) => void;
  /** Edit the draft (created from the published version on first edit). */
  edit: (fn: (d: PackageDef) => void) => void;
  discard: () => void;
  publish: (note: string) => PublishedVersion;
  rollback: (version: number) => void;
  notify: (msg: string) => void;
}

const fromHash = (): TabId => {
  const h = location.hash.replace('#', '') as TabId;
  return ['overview', 'sources', 'agents', 'cameras', 'pipelines', 'ontology', 'site3d', 'integrations'].includes(h) ? h : 'overview';
};

export const useStudio = create<StudioState>((set, get) => ({
  tab: fromHash(),
  sel: null,
  published: registry.current,
  history: registry.history(),
  draft: registry.draft,
  report: readRuntimeReport(WORKSPACE),
  toast: null,
  discoveries: {},
  mapping: null,
  setDiscovery: (source, d) => set((s) => ({ discoveries: { ...s.discoveries, [source]: d } })),
  openMapper: (mapping) => set({ mapping }),
  setTab: (tab) => {
    history.replaceState(null, '', `#${tab}`);
    set({ tab });
  },
  select: (sel, tab) => {
    if (tab) get().setTab(tab);
    set({ sel });
  },
  edit: (fn) => {
    const base = structuredClone(get().draft ?? get().published.definition);
    fn(base);
    registry.setDraft(base);
  },
  discard: () => registry.setDraft(null),
  publish: (note) => registry.publish(get().draft!, note || 'Published from Studio', 'studio admin'),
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
onRuntimeReport(WORKSPACE, (report) => useStudio.setState({ report }));

/** The definition being looked at: the draft if there is one, else the published version. */
export const useWorking = () => useStudio((s) => s.draft ?? s.published.definition);

/** A runtime is "live" when it reported in the last 8 seconds. */
export const isLive = (r: RuntimeReport | null) => !!r && Date.now() - r.at < 8000;

// Links like studio/#sources (and the browser's back button) switch tabs.
window.addEventListener('hashchange', () => useStudio.setState({ tab: fromHash() }));

