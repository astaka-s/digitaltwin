import { check } from './lib/check';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Icon } from '@platform/ui';
import { Button, Dot } from './components/common';
import { FlowStrip } from './components/FlowStrip';
import { HistoryDrawer } from './components/HistoryDrawer';
import { PublishDialog } from './components/PublishDialog';
import { SearchPalette } from './components/SearchPalette';
import { diff } from './lib/model';
import { isLive, useStudio, WORKSPACE_LABEL, type TabId } from './state/studio';
import { OntologyTab } from './tabs/Ontology';
import { OverviewTab } from './tabs/Overview';
import { CamerasTab } from './tabs/Cameras';
import { IntegrationsTab } from './tabs/Integrations';
import { PipelinesTab } from './tabs/Pipelines';
import { AgentsTab } from './tabs/Agents';
import { SourcesTab } from './tabs/Sources';
import { MapperDialog } from './tabs/sources/MapperDialog';
import { AddSourceDialog } from './tabs/sources/AddSourceDialog';
import { DmsKitDialog } from './kits/DmsKitDialog';

// Three.js, model optimisation and GeoTIFF reading load only when the tab opens.
const SiteTab = lazy(() => import('./tabs/Site').then((m) => ({ default: m.SiteTab })));

/** Tabs follow the data: where it comes from, how it is shaped, where it is shown and shared. */
const TABS: { id: TabId; label: string; icon: string; later?: boolean }[] = [
  { id: 'overview', label: 'Overview', icon: 'flow' },
  { id: 'sources', label: 'Sources', icon: 'database' },
  { id: 'agents', label: 'Agents', icon: 'server' },
  { id: 'cameras', label: 'Cameras & AI', icon: 'cctv' },
  { id: 'pipelines', label: 'Pipelines', icon: 'plug' },
  { id: 'ontology', label: 'Ontology', icon: 'graph' },
  { id: 'site3d', label: 'Site & 3D', icon: 'cube' },
  { id: 'integrations', label: 'Integrations', icon: 'link' },
];

export function App() {
  const tab = useStudio((s) => s.tab);
  const setTab = useStudio((s) => s.setTab);
  const draft = useStudio((s) => s.draft);
  const published = useStudio((s) => s.published);
  const report = useStudio((s) => s.report);
  const toast = useStudio((s) => s.toast);
  const mapping = useStudio((s) => s.mapping);
  const dialog = useStudio((s) => s.dialog);
  const setDialog = useStudio((s) => s.openDialog);
  const [, tick] = useState(0);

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
        <button
          onClick={() => setDialog('search')}
          className="ml-4 flex h-8 w-[320px] items-center gap-2 rounded-md border border-ink-700 bg-ink-850 px-2.5 text-[12px] text-ink-400 hover:border-ink-600"
        >
          <Icon name="search" className="h-3.5 w-3.5" />
          Search types, properties, sources…
          <kbd className="ml-auto rounded border border-ink-600 px-1 text-[10px]">⌘K</kbd>
        </button>
        <div className="ml-auto flex items-center gap-2">
          <span className="flex items-center gap-1.5 text-[11.5px] text-ink-300" title={report ? `Last report ${new Date(report.at).toLocaleTimeString()}` : 'No runtime has reported'}>
            <Dot tone={live ? 'ok' : 'off'} />
            {live ? `Console live · v${report!.definitionVersion}` : 'Console not open'}
          </span>
          <a href="../" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] text-ink-200 hover:bg-ink-700/70">
            <Icon name="external" className="h-3.5 w-3.5" />
            Open Console
          </a>
          <Button icon="history" onClick={() => setDialog('history')}>
            v{published.version}
          </Button>
          <Button kind={draft ? 'primary' : 'outline'} icon="check" disabled={!draft} onClick={() => setDialog('publish')} title={draft ? 'Review and publish the draft' : 'No unpublished changes'}>
            {draft ? `Publish ${changes} change${changes === 1 ? '' : 's'}` : 'Published'}
            {draft && errors > 0 && <span className="ml-1 rounded bg-alarm px-1 text-[10px] text-white">{errors}</span>}
          </Button>
        </div>
      </header>
      <nav className="flex h-10 shrink-0 items-end gap-0.5 border-b border-ink-800 bg-ink-900 px-3" aria-label="Studio sections">
        {TABS.map((t) => (
          <span key={t.id} className="flex items-end">
            <button
              onClick={() => setTab(t.id)}
              aria-current={tab === t.id ? 'page' : undefined}
              className={`flex items-center gap-1.5 border-b-2 px-2.5 pb-2 pt-1.5 text-[12.5px] transition ${
                tab === t.id ? 'border-amber text-ink-100' : 'border-transparent text-ink-300 hover:text-ink-100'
              } ${t.later ? 'opacity-60' : ''}`}
            >
              <Icon name={t.icon} className="h-3.5 w-3.5" />
              {t.label}
            </button>
          </span>
        ))}
      </nav>
      <FlowStrip />
      <main className="min-h-0 flex-1">
        {tab === 'overview' && <OverviewTab />}
        {tab === 'sources' && <SourcesTab />}
        {tab === 'pipelines' && <PipelinesTab />}
        {tab === 'ontology' && <OntologyTab />}
        {tab === 'integrations' && <IntegrationsTab />}
        {tab === 'cameras' && <CamerasTab />}
        {tab === 'site3d' && (
          <Suspense fallback={<div className="p-6 text-[12px] text-ink-400">Loading the 3D tools…</div>}>
            <SiteTab />
          </Suspense>
        )}
        {tab === 'agents' && <AgentsTab />}
      </main>
      {draft && (
        <div className="flex h-8 shrink-0 items-center gap-2 border-t border-warn/30 bg-warn/[0.07] px-4 text-[11.5px] text-ink-200">
          <Icon name="edit" className="h-3.5 w-3.5 text-warn" />
          Draft: {changes} unpublished change{changes === 1 ? '' : 's'} across all tabs. The Console keeps running v{published.version} until you publish.
        </div>
      )}
      {dialog === 'publish' && <PublishDialog onClose={() => setDialog(null)} />}
      {dialog === 'history' && <HistoryDrawer onClose={() => setDialog(null)} />}
      {dialog === 'search' && <SearchPalette onClose={() => setDialog(null)} />}
      {dialog === 'add-source' && <AddSourceDialog onClose={() => setDialog(null)} />}
      {dialog === 'kit' && <DmsKitDialog onClose={() => setDialog(null)} />}
      {mapping && <MapperDialog key={`${mapping.source}/${mapping.stream}`} />}
      {toast && (
        <div role="status" className="panel fixed bottom-12 left-1/2 z-50 -translate-x-1/2 rounded-lg px-4 py-2 text-[12.5px]">
          {toast}
        </div>
      )}
    </div>
  );
}
