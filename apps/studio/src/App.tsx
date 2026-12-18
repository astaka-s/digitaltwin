import { check } from './lib/check';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon, ThemeToggle } from '@platform/ui';
import { Button, Dot } from './components/common';
import { FlowStrip } from './components/FlowStrip';
import { HistoryDrawer } from './components/HistoryDrawer';
import { PublishDialog } from './components/PublishDialog';
import { SearchPalette } from './components/SearchPalette';
import { VOCABULARY } from './lib/industry';
import { diff } from './lib/model';
import { isLive, useStudio, WORKSPACE_LABEL, type TabId } from './state/studio';
import { OntologyTab } from './tabs/Ontology';
import { AssetsTab } from './tabs/Assets';
import { OperationsTab } from './tabs/Operations';
import { MapTab } from './tabs/Map';
import { ObjectsTab } from './tabs/Objects';
import { OverviewTab } from './tabs/Overview';
import { FlowTab } from './flow/FlowCanvas';
import { CamerasTab } from './tabs/Cameras';
import { IntegrationsTab } from './tabs/Integrations';
import { PipelinesTab } from './tabs/Pipelines';
import { AgentsTab } from './tabs/Agents';
import { SourcesTab } from './tabs/Sources';
import { MapperDialog } from './tabs/sources/MapperDialog';
import { AddSourceDialog } from './tabs/sources/AddSourceDialog';
import { DmsKitDialog } from './kits/DmsKitDialog';
import { AddPreview } from './preview/AddPreview';
import { RulesEditor } from './tabs/pipelines/RulesEditor';
import { TrackerWizard } from './kits/TrackerWizard';
import { PartSourceDialog } from './kits/PartSourceDialog';
import { NewObjectWizard } from './wizard/NewObjectWizard';
import { DisplayDialog } from './wizard/DisplayDialog';
import { GuideLauncher } from './components/GuideLauncher';
import { JourneyProgress } from './components/Journey';

// Three.js, model optimisation and GeoTIFF reading load only when the tab opens.
const SiteTab = lazy(() => import('./tabs/Site').then((m) => ({ default: m.SiteTab })));

/**
 * The Studio follows the data in four steps: bring it in, say what it means,
 * place it on the site, and decide what the twin does with it. Each step holds
 * one or more pages (the former tabs; their #links still work).
 */
type Step = { id: string; label: string; n?: number; icon: string; about: string; pages: { id: TabId; label: string; advanced?: boolean }[] };
const STEPS: Step[] = [
  {
    id: 'home',
    label: 'Overview',
    icon: 'flow',
    about: 'The whole twin on one canvas, from the systems it reads to what it shows and shares; and a checklist of what to do next.',
    pages: [
      { id: 'flow', label: 'Canvas' },
      { id: 'overview', label: 'Checklist' },
    ],
  },
  {
    id: 'data',
    label: 'Source',
    n: 1,
    icon: 'database',
    about: 'The systems the twin reads, and the site agents and cameras that reach them.',
    pages: [
      { id: 'sources', label: 'Sources' },
      { id: 'agents', label: 'Site agents', advanced: true },
      { id: 'cameras', label: 'Cameras & AI', advanced: true },
    ],
  },
  {
    id: 'meaning',
    label: 'Atlas',
    n: 2,
    icon: 'graph',
    about: 'What the site is: how it operates, every asset with what it knows and where each value comes from, and a map of how it all connects.',
    pages: [
      { id: 'operations', label: 'Operations' },
      { id: 'assets', label: 'Assets' },
      { id: 'map', label: 'Map' },
      // The editors behind the asset pages ("Edit this kind", "Edit object", "How it is read").
      { id: 'ontology', label: 'Twin types', advanced: true },
      { id: 'objects', label: 'Objects', advanced: true },
      { id: 'pipelines', label: 'Mappings', advanced: true },
    ],
  },
  { id: 'site', label: 'Site', n: 3, icon: 'cube', about: 'Where things are: 3D models, placed assets, imagery, geofences and coordinates.', pages: [{ id: 'site3d', label: '3D site' }] },
  {
    id: 'intelligence',
    label: 'Intelligence',
    n: 4,
    icon: 'bell',
    about: 'What the twin watches for: rules that raise alerts and clear them when the condition ends.',
    pages: [{ id: 'rules', label: 'Alert rules' }],
  },
  {
    id: 'outputs',
    label: 'Outputs',
    n: 5,
    icon: 'link',
    about: 'Share the twin with other systems: the API, the ERP, webhooks and embeds.',
    pages: [{ id: 'integrations', label: 'API, ERP & sharing' }],
  },
];
const stepOf = (tab: TabId) => STEPS.find((s) => s.pages.some((p) => p.id === tab)) ?? STEPS[0];
/** The open step's pages; simple: only the main ones (an editor opened by a link still shows). */
const pagesOf = (tab: TabId, simple: boolean) => stepOf(tab).pages.filter((p) => !simple || !p.advanced || p.id === tab);

export function App() {
  const tab = useStudio((s) => s.tab);
  const setTab = useStudio((s) => s.setTab);
  const draft = useStudio((s) => s.draft);
  const published = useStudio((s) => s.published);
  const report = useStudio((s) => s.report);
  const toast = useStudio((s) => s.toast);
  const mapping = useStudio((s) => s.mapping);
  const dialog = useStudio((s) => s.dialog);
  const displayType = useStudio((s) => s.displayType);
  const simple = useStudio((s) => s.simple);
  const setDialog = useStudio((s) => s.openDialog);
  const [, tick] = useState(0);
  // Where the open step starts in the top row (px), so its pages line up under it.
  const [anchor, setAnchor] = useState(0);

  // Re-render every few seconds so "live" and "x s ago" stay true without new reports.
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 3000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setDialog(useStudio.getState().dialog === 'search' ? null : 'search');
      }
      if (e.key === 'Escape') setDialog(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const changes = useMemo(() => (draft ? diff(published.definition, draft).length : 0), [draft, published]);
  const errors = useMemo(() => (draft ? check(draft).filter((i) => i.level === 'error').length : 0), [draft]);
  const live = isLive(report);

  return (
    <div className="flex h-full flex-col bg-ink-950 text-ink-100">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-ink-800 bg-ink-900 px-4">
        <div className="flex items-center gap-2">
          <div className="grid h-7 w-7 place-items-center rounded-md bg-amber/15 text-amber">
            <Icon name="layers" className="h-4 w-4" />
          </div>
          <div className="leading-tight">
            <div className="text-[13px] font-semibold">Studio</div>
            <div className="text-[10.5px] text-ink-400">{WORKSPACE_LABEL}</div>
          </div>
        </div>
        <AddButton onFull={() => setDialog('new-object')} onSimple={() => setDialog('add-preview')} />
        <button
          onClick={() => setDialog('search')}
          title={`Search or ask, for example: ${VOCABULARY.searchHint}`}
          className="flex h-8 w-[240px] items-center gap-2 rounded-md border border-ink-700 bg-ink-850 px-2.5 text-[12px] text-ink-400 hover:border-ink-600"
        >
          <Icon name="search" className="h-3.5 w-3.5" />
          <span className="truncate">Search or ask…</span>
          <kbd className="ml-auto rounded border border-ink-600 px-1 text-[10px]">⌘K</kbd>
        </button>
        <div className="ml-auto flex items-center gap-2">
          <span className="flex items-center gap-1.5 text-[11.5px] text-ink-300" title={report ? `Last report ${new Date(report.at).toLocaleTimeString()}` : 'No runtime has reported'}>
            <Dot tone={live ? 'ok' : 'off'} />
            {live ? `Vision live · v${report!.definitionVersion}` : 'Vision not open'}
          </span>
          <a href="../" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] text-ink-200 hover:bg-ink-700/70">
            <Icon name="external" className="h-3.5 w-3.5" />
            Open Vision
          </a>
          {!simple && (
            <Button icon="history" onClick={() => setDialog('history')}>
              v{published.version}
            </Button>
          )}
          <Button kind={draft ? 'primary' : 'outline'} icon="check" disabled={!draft} onClick={() => setDialog('publish')} title={draft ? 'Review and publish the draft' : 'No unpublished changes'}>
            {draft ? (changes ? `Publish ${changes} change${changes === 1 ? '' : 's'}` : 'Publish the draft') : 'Published'}
            {draft && errors > 0 && <span className="ml-1 rounded bg-alarm px-1 text-[10px] text-white">{errors}</span>}
          </Button>
          <ThemeToggle />
        </div>
      </header>
      <StepNav tab={tab} setTab={setTab} onAnchor={setAnchor} />
      <FlowStrip lead={pagesOf(tab, simple).length > 1 ? <StepPages tab={tab} setTab={setTab} anchor={anchor} /> : undefined} />
      <main className="min-h-0 flex-1">
        {tab === 'flow' && <FlowTab />}
        {tab === 'overview' && <OverviewTab />}
        {tab === 'sources' && <SourcesTab />}
        {tab === 'pipelines' && <PipelinesTab />}
        {tab === 'ontology' && <OntologyTab />}
        {tab === 'operations' && <OperationsTab />}
        {tab === 'assets' && <AssetsTab />}
        {tab === 'map' && <MapTab />}
        {tab === 'objects' && <ObjectsTab />}
        {tab === 'integrations' && <IntegrationsTab />}
        {tab === 'cameras' && <CamerasTab />}
        {tab === 'site3d' && (
          <Suspense fallback={<div className="p-6 text-[12px] text-ink-400">Loading the 3D tools…</div>}>
            <SiteTab />
          </Suspense>
        )}
        {tab === 'agents' && <AgentsTab />}
        {tab === 'rules' && (
          <div className="h-full min-h-0 overflow-hidden">
            <RulesEditor />
          </div>
        )}
      </main>
      {draft && (
        <div className="flex h-8 shrink-0 items-center gap-2 border-t border-warn/30 bg-warn/[0.07] px-4 text-[11.5px] text-ink-200">
          <Icon name="edit" className="h-3.5 w-3.5 text-warn" />
          Draft: {changes} unpublished change{changes === 1 ? '' : 's'} across all tabs. Vision keeps running v{published.version} until you publish.
        </div>
      )}
      {dialog === 'publish' && <PublishDialog onClose={() => setDialog(null)} />}
      {dialog === 'history' && <HistoryDrawer onClose={() => setDialog(null)} />}
      {dialog === 'search' && <SearchPalette onClose={() => setDialog(null)} />}
      {dialog === 'add-source' && <AddSourceDialog onClose={() => setDialog(null)} />}
      {dialog === 'kit' && <DmsKitDialog onClose={() => setDialog(null)} />}
      {dialog === 'tracker' && <TrackerWizard onClose={() => setDialog(null)} />}
      {dialog === 'maker-cloud' && <PartSourceDialog kind="maker-cloud" onClose={() => setDialog(null)} />}
      {dialog === 'router-health' && <PartSourceDialog kind="router-health" onClose={() => setDialog(null)} />}
      {dialog === 'pole-power' && <PartSourceDialog kind="pole-power" onClose={() => setDialog(null)} />}
      {dialog === 'add-preview' && (
        <AddPreview
          onClose={() => {
            setDialog(null);
            if (location.hash === '#add') history.replaceState(null, '', location.pathname + location.search);
          }}
        />
      )}
      {dialog === 'new-object' && <NewObjectWizard onClose={() => (setDialog(null), location.hash === '#new' && history.replaceState(null, '', `#${tab}`))} />}
      {displayType && <DisplayDialog key={displayType} typeId={displayType} onClose={() => useStudio.getState().openDisplay(null)} />}
      <GuideLauncher />
      {mapping && <MapperDialog key={`${mapping.source}/${mapping.stream}`} />}
      {toast && (
        <div role="status" className="panel fixed bottom-12 left-1/2 z-50 -translate-x-1/2 rounded-lg px-4 py-2 text-[12.5px]">
          {toast}
        </div>
      )}
    </div>
  );
}

/**
 * One Add button: the click opens the full New object wizard; the arrow
 * offers the simpler Add, still a preview.
 */
function AddButton({ onFull, onSimple }: { onFull: () => void; onSimple: () => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <div className="relative ml-3 flex h-8 items-stretch rounded-md border border-amber/50 text-ink-100" onPointerDown={(e) => e.stopPropagation()}>
      <button
        onClick={onFull}
        className="inline-flex items-center gap-1.5 rounded-l-md pl-2.5 pr-3 text-[12.5px] font-medium hover:bg-amber/10"
        title="Add a sensor, device, system or list: say what it is, how to reach it, and what it becomes"
      >
        <Icon name="plus" className="h-3.5 w-3.5 text-amber" />
        New object
      </button>
      <button
        onClick={() => setOpen((x) => !x)}
        aria-label="More ways to add"
        aria-expanded={open}
        title="More ways to add"
        className="grid w-7 place-items-center rounded-r-md border-l border-amber/30 text-ink-300 hover:bg-amber/10 hover:text-ink-100"
      >
        <Icon name="chevron" className="h-3 w-3 rotate-90" />
      </button>
      {open && (
        <div role="menu" className="panel absolute left-0 top-full z-40 mt-1 w-[280px] rounded-lg p-1 text-[12px]">
          <button role="menuitem" onClick={() => (setOpen(false), onFull())} className="block w-full rounded-md px-2.5 py-2 text-left hover:bg-ink-700/70">
            <div className="font-medium text-ink-100">New object</div>
            <div className="text-[11px] text-ink-400">The full wizard: kind, connection, twin type and display.</div>
          </button>
          <button role="menuitem" onClick={() => (setOpen(false), onSimple())} className="block w-full rounded-md px-2.5 py-2 text-left hover:bg-ink-700/70">
            <div className="flex items-center gap-1.5 font-medium text-ink-100">
              Simpler Add
              <span className="rounded bg-amber/15 px-1 text-[9.5px] font-semibold uppercase tracking-[0.06em] text-amber">preview</span>
            </div>
            <div className="text-[11px] text-ink-400">What, where, connect, live. A mock-up: nothing is saved.</div>
          </button>
        </div>
      )}
    </div>
  );
}

/** The steps, with how far the twin is on the right. Reports where the open step starts, so its pages line up under it. */
function StepNav({ tab, setTab, onAnchor }: { tab: TabId; setTab: (t: TabId) => void; onAnchor: (x: number) => void }) {
  const current = stepOf(tab);
  const simple = useStudio((s) => s.simple);
  // Coming back to a step opens the page last used in it.
  const [last, setLast] = useState<Record<string, TabId>>({});
  useEffect(() => setLast((l) => (l[current.id] === tab ? l : { ...l, [current.id]: tab })), [tab, current.id]);
  const active = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const place = () => active.current && onAnchor(active.current.offsetLeft);
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [current.id]);
  return (
    <nav className="flex h-11 shrink-0 items-end gap-1 border-b border-ink-800 bg-ink-900 px-3" aria-label="Studio steps">
      {STEPS.map((s, i) => {
        const on = s.id === current.id;
        return (
          <span key={s.id} className="flex items-end">
            {i === 1 && <span aria-hidden className="mx-2 mb-3 h-4 w-px bg-ink-700" />}
            {i > 1 && <Icon name="chevron" className="mb-3.5 h-3 w-3 text-ink-600" />}
            <button
              ref={on ? active : undefined}
              onClick={() => setTab((simple && s.pages.find((p) => p.id === last[s.id])?.advanced ? undefined : last[s.id]) ?? s.pages[0].id)}
              aria-current={on ? 'step' : undefined}
              title={s.about}
              className={`flex items-center gap-2 border-b-2 px-3 pb-2.5 pt-2 text-[13px] transition ${on ? 'border-amber text-ink-100' : 'border-transparent text-ink-300 hover:text-ink-100'}`}
            >
              {s.n ? (
                <span className={`grid h-[18px] w-[18px] place-items-center rounded-full text-[10.5px] font-semibold ${on ? 'bg-amber text-ink-950' : 'bg-ink-700 text-ink-200'}`}>{s.n}</span>
              ) : (
                <Icon name={s.icon} className="h-3.5 w-3.5" />
              )}
              {s.label}
            </button>
          </span>
        );
      })}
      <div className="mb-2.5 ml-auto pl-3">
        <JourneyProgress />
      </div>
    </nav>
  );
}

/** The open step's pages, for the start of the row under the steps. Null when the step has one page. */
function StepPages({ tab, setTab, anchor }: { tab: TabId; setTab: (t: TabId) => void; anchor: number }) {
  const current = stepOf(tab);
  const simple = useStudio((s) => s.simple);
  const pages = pagesOf(tab, simple);
  return (
    // The row is padded 16px: start the pages where the step's tab starts.
    <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-ink-850 p-0.5" style={{ marginLeft: Math.max(0, anchor - 16) }} role="group" aria-label={`${current.label} pages`} title={current.about}>
      {pages.map((p, i) => (
        <span key={p.id} className="flex items-center">
          {p.advanced && i > 0 && !pages[i - 1].advanced && <span aria-hidden className="mx-1 h-4 w-px bg-ink-600" title="Editors" />}
          <button
            onClick={() => setTab(p.id)}
            aria-current={tab === p.id ? 'page' : undefined}
            className={`rounded-md px-2.5 py-1 text-[12px] transition ${tab === p.id ? 'bg-ink-600 text-ink-100' : 'text-ink-300 hover:bg-ink-800 hover:text-ink-100'}`}
          >
            {p.label}
          </button>
        </span>
      ))}
    </div>
  );
}
