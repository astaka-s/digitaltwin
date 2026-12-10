import { useMemo, useState } from 'react';
import type { ConnectionTest, ConnectorManifest, Discovery, SourceDef } from '@platform/contracts';
import { catalog, CATEGORY_LABELS } from '@platform/connectors';
import { Icon } from '@platform/ui';
import { Button, Chip } from '../../components/common';
import { SchemaForm } from '../../components/SchemaForm';
import { canTest, defaults, discoverSource, missingSettings, newSourceId, testSource } from '../../lib/sources';
import { RunsOnPicker, defaultPlace, type Place } from './RunsOnPicker';
import { useStudio, useWorking } from '../../state/studio';
import { DiscoveryView } from './DiscoveryView';

/**
 * Add a source in three steps: pick a connector, fill in its form (generated
 * from the connector's schema) and test it, then look at what it found. The
 * source goes into the draft; nothing reaches the Console before Publish.
 */
export function AddSourceDialog({ onClose }: { onClose: () => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const select = useStudio((s) => s.select);
  const setDiscovery = useStudio((s) => s.setDiscovery);
  const openMapper = useStudio((s) => s.openMapper);
  const notify = useStudio((s) => s.notify);
  const [m, setM] = useState<ConnectorManifest | null>(null);
  const [label, setLabel] = useState('');
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [test, setTest] = useState<ConnectionTest | null>(null);
  const [found, setFound] = useState<Discovery | null>(null);
  const [busy, setBusy] = useState<'test' | 'discover' | null>(null);
  const [err, setErr] = useState('');
  const id = useMemo(() => newSourceId(label || m?.label || 'source', def.sources), [label, m, def.sources]);
  const missing = m ? missingSettings(m, settings) : [];
  const [place, setPlace] = useState<Place>({ runsOn: 'browser' });
  const agentId = place.runsOn === 'agent' ? place.agentId : undefined;
  const browser = m ? canTest(m.id, place.runsOn, agentId) : false;

  const pick = (x: ConnectorManifest) => {
    setM(x);
    setPlace(defaultPlace(x, def.agents ?? []));
    setLabel('');
    setSettings(defaults(x));
    setTest(null);
    setFound(null);
    setErr('');
  };

  const runTest = async () => {
    setBusy('test');
    setTest(await testSource(m!.id, settings, agentId));
    setBusy(null);
  };
  const runDiscover = async () => {
    setBusy('discover');
    setErr('');
    try {
      setFound(await discoverSource(m!.id, settings, agentId));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
    setBusy(null);
  };

  const save = () => {
    const src: SourceDef = {
      id,
      label: label.trim() || m!.label,
      connector: m!.id,
      settings,
      streams: found?.streams ?? [],
      runsOn: place.runsOn,
      ...(agentId ? { agentId } : {}),
      owner: 'Client',
      enabled: true,
    };
    edit((d) => d.sources.push(src));
    if (found) setDiscovery(id, found);
    select({ kind: 'source', id }, 'sources');
    if (found?.streams[0]) openMapper({ source: id, stream: found.streams[0].id });
    notify(`${src.label} added to the draft. Map its data to objects, then publish.`);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink-950/70 pt-[5vh] backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label="Add a source" className="panel flex max-h-[88vh] w-[920px] flex-col rounded-xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-2 border-b border-ink-700 px-4 py-3">
          {m && (
            <button onClick={() => setM(null)} className="text-ink-400 hover:text-ink-100" aria-label="Back to connectors">
              <Icon name="chevron" className="h-4 w-4 rotate-90" />
            </button>
          )}
          <h2 className="text-[14px] font-semibold">{m ? `Connect: ${m.label}` : 'Add a source'}</h2>
          <span className="text-[12px] text-ink-400">{m ? m.protocol : 'Pick how the data reaches us'}</span>
          <button onClick={onClose} className="ml-auto text-ink-400 hover:text-ink-100" aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        {!m ? (
          <Catalog onPick={pick} />
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-[360px_minmax(0,1fr)]">
            <div className="min-h-0 overflow-y-auto border-r border-ink-800 p-4 scroll-thin">
              <label className="mb-3 block">
                <span className="mb-1 block text-[11.5px] text-ink-200">Name</span>
                <input className="field" placeholder={`e.g. ${m.category === 'api' ? 'Fleet system positions' : m.category === 'files' ? 'Asset register' : m.label}`} value={label} onChange={(e) => setLabel(e.target.value)} />
                <span className="mt-1 block font-mono text-[10.5px] text-ink-500">id: {id}</span>
              </label>
              <RunsOnPicker manifest={m} value={place} agents={def.agents ?? []} onChange={(p) => (setPlace(p), setTest(null), setFound(null))} />
              <SchemaForm manifest={m} value={settings} onChange={(v) => (setSettings(v), setTest(null))} secretPrefix={id} onAgent={place.runsOn === 'agent'} />
            </div>
            <div className="flex min-h-0 min-w-0 flex-col">
              <div className="flex items-center gap-2 border-b border-ink-800 px-4 py-2.5">
                {browser ? (
                  <>
                    <Button kind="outline" icon="bolt" disabled={!!missing.length || !!busy} onClick={runTest}>
                      {busy === 'test' ? 'Testing…' : 'Test connection'}
                    </Button>
                    <Button kind="outline" icon="search" disabled={!!missing.length || !!busy} onClick={runDiscover}>
                      {busy === 'discover' ? 'Looking…' : 'Find streams and preview'}
                    </Button>
                  </>
                ) : (
                  <span className="text-[12px] text-ink-300">
                    <Icon name="server" className="mr-1 inline h-3.5 w-3.5" />
                    {place.runsOn === 'agent' ? 'Choose the on-site agent to test and preview through it.' : 'Runs on the server runtime: tested and previewed there once it is connected.'}
                  </span>
                )}
                {missing.length > 0 && <span className="ml-auto text-[11px] text-ink-400">Fill in: {missing.join(', ')}</span>}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
                {test && (
                  <div className={`mb-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-[12px] ${test.ok ? 'border-ok/30 bg-ok/5 text-ok' : 'border-alarm/35 bg-alarm/5 text-alarm'}`}>
                    <Icon name={test.ok ? 'check' : 'warning'} className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="text-ink-100">{test.message}</span>
                  </div>
                )}
                {err && <div className="mb-3 rounded-lg border border-alarm/35 bg-alarm/5 px-3 py-2 text-[12px] text-ink-100">{err}</div>}
                {found ? (
                  <DiscoveryView d={found} />
                ) : (
                  <div className="py-10 text-center text-[12px] leading-relaxed text-ink-400">
                    {browser ? `Fill in the form, then find streams to see the fields and a few real records before saving.${agentId ? ' The agent runs the test on the site network (the Console must be open: it holds the link).' : ''}` : 'You can save this source now. It starts when its runtime is connected (Data in › Site agents).'}
                    <div className="mt-3 text-[11px]">Passwords, tokens and keys are kept apart from the definitions: publishing or exporting never includes them.</div>
                  </div>
                )}
              </div>
              <footer className="flex items-center gap-2 border-t border-ink-700 px-4 py-3">
                <span className="text-[11.5px] text-ink-400">{found ? `${found.streams.length} stream(s) found. Next: map them to objects.` : browser ? 'Saving without a preview is fine; streams can be found later.' : ''}</span>
                <span className="ml-auto" />
                <Button onClick={onClose}>Cancel</Button>
                <Button kind="primary" icon="plus" disabled={!!missing.length} onClick={save}>
                  Add to draft
                </Button>
              </footer>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Catalog({ onPick }: { onPick: (m: ConnectorManifest) => void }) {
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const hits = catalog.filter((m) => m.category !== 'demo' && `${m.label} ${m.description} ${m.protocol ?? ''} ${m.category}`.toLowerCase().includes(q.toLowerCase()));
    const by = new Map<string, ConnectorManifest[]>();
    for (const m of hits) by.set(m.category, [...(by.get(m.category) ?? []), m]);
    return [...by.entries()];
  }, [q]);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
      <input autoFocus className="field mb-4 max-w-sm" placeholder="Search connectors (MQTT, SQL, CSV…)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search connectors" />
      {groups.map(([cat, ms]) => (
        <section key={cat} className="mb-4">
          <h3 className="mb-2 text-[10.5px] uppercase tracking-[0.12em] text-ink-400">{CATEGORY_LABELS[cat as ConnectorManifest['category']]}</h3>
          <div className="grid grid-cols-3 gap-2">
            {ms.map((m) => {
              const here = m.runsOn.includes('browser');
              return (
                <button key={m.id} onClick={() => onPick(m)} className="flex flex-col items-start gap-1 rounded-lg border border-ink-700 bg-ink-850 p-3 text-left transition hover:border-ink-500">
                  <span className="flex w-full items-center gap-2">
                    <Icon name={m.icon ?? 'plug'} className="h-4 w-4 text-amber" />
                    <span className="text-[13px] font-medium">{m.label}</span>
                    <span className="ml-auto">{here ? <Chip tone="ok">ready</Chip> : <Chip>{m.runsOn.includes('cloud') ? 'server' : 'agent'}</Chip>}</span>
                  </span>
                  {m.protocol && <span className="text-[10.5px] text-ink-400">{m.protocol}</span>}
                  <span className="text-[11.5px] leading-snug text-ink-300">{m.description}</span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
      <p className="text-[11px] text-ink-400">
        “Ready” connectors run here and can be tested now. “Agent” connectors run on an on-site agent inside the mine network and are tested through it (Data in › Site agents). “Server” connectors start once the server runtime is connected.
      </p>
    </div>
  );
}
