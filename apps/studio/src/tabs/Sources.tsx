import { useState } from 'react';
import type { ConnectionTest, SourceDef } from '@platform/contracts';
import { Icon } from '@platform/ui';
import { ago, Button, Card, Chip, Dot, Empty, sampleText } from '../components/common';
import { SchemaForm } from '../components/SchemaForm';
import { typesOfStream, vaEngineOf } from '../lib/model';
import { canTest, discoverSource, manifestOf, missingSettings, testSource } from '../lib/sources';
import { RunsOnPicker } from './sources/RunsOnPicker';
import { StagePills } from '../components/Journey';
import { isLive, useStudio, useWorking } from '../state/studio';
import { getPath } from '@platform/runtime';

/**
 * Sources: every system that feeds the twin. Add one from the connector
 * catalogue, test it, see what it sends, and map its streams to objects.
 * Health and samples come from the running runtime.
 */
export function SourcesTab() {
  const def = useWorking();
  const sel = useStudio((s) => s.sel);
  const select = useStudio((s) => s.select);
  const report = useStudio((s) => s.report);
  const published = useStudio((s) => s.published.definition);
  const openDialog = useStudio((s) => s.openDialog);
  const live = isLive(report);
  const srcId = sel?.kind === 'source' ? sel.id : sel?.kind === 'stream' ? sel.source : def.sources[0]?.id;
  const src = def.sources.find((s) => s.id === srcId);

  return (
    <div className="grid h-full min-h-0 grid-cols-[280px_1fr]">
      <aside className="flex min-h-0 flex-col border-r border-ink-800">
        <div className="p-2">
          <div className="flex gap-1.5">
            <Button kind="outline" icon="plus" onClick={() => openDialog('add-source')} title="Pick a connector directly. For most things, use New object at the top.">
              Add a source
            </Button>
            <Button kind="ghost" icon="layers" onClick={() => openDialog('kit')} title="A source with its twin types, pipelines and rules, ready made">
              Add a system
            </Button>
          </div>
        </div>
        <ul className="flex-1 space-y-1 overflow-y-auto px-2 pb-2 scroll-thin">
          {def.sources.map((s) => {
            const st = report?.sources.find((x) => x.sourceId === s.id);
            const isNew = !published.sources.some((x) => x.id === s.id);
            const tone = !s.enabled ? 'off' : !live || !st ? 'off' : st.state === 'ok' ? 'ok' : st.state === 'degraded' ? 'warn' : st.state === 'down' ? 'alarm' : 'off';
            const mapped = def.mappings.filter((m) => m.source === s.id).length;
            return (
              <li key={s.id}>
                <button
                  onClick={() => select({ kind: 'source', id: s.id })}
                  className={`w-full rounded-lg border px-3 py-2 text-left transition ${s.id === srcId ? 'border-ink-500 bg-ink-800' : 'border-ink-800 hover:border-ink-700 hover:bg-ink-850'}`}
                >
                  <div className="flex items-center gap-2 text-[12.5px]">
                    <Dot tone={tone} />
                    <span className="truncate font-medium">{s.label}</span>
                    <span className="ml-auto flex items-center gap-1.5">
                      {isNew && <Chip tone="warn">draft</Chip>}
                      <StagePills src={s} compact />
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-ink-400">
                    <span>{manifestOf(s.connector)?.label ?? s.connector}</span>
                    <span>· {s.streams.length} stream{s.streams.length === 1 ? '' : 's'}</span>
                    {!mapped && (vaEngineOf(def, s.id) ? <span>· read by AI engine</span> : <span className="text-warn">· not mapped</span>)}
                    {st && live && s.enabled && <span className="tabular">· {Math.round(st.rate).toLocaleString()}/s</span>}
                    {!s.enabled && <span>· paused</span>}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="border-t border-ink-800 px-3 py-2 text-[11px] leading-relaxed text-ink-400">One source is enough to start. Vision shows whatever is connected and leaves the rest empty.</p>
      </aside>
      {src ? (
        <SourceDetail key={src.id} src={src} />
      ) : (
        <Empty icon="database" title="No sources yet">
          Add a source to start feeding objects: a fleet API, an MQTT broker, or a CSV export.
        </Empty>
      )}
    </div>
  );
}

function SourceDetail({ src }: { src: SourceDef }) {
  const def = useWorking();
  const sel = useStudio((s) => s.sel);
  const select = useStudio((s) => s.select);
  const report = useStudio((s) => s.report);
  const edit = useStudio((s) => s.edit);
  const notify = useStudio((s) => s.notify);
  const openMapper = useStudio((s) => s.openMapper);
  const setDiscovery = useStudio((s) => s.setDiscovery);
  const discovery = useStudio((s) => s.discoveries[src.id]);
  const live = isLive(report);
  const m = manifestOf(src.connector);
  const status = report?.sources.find((s) => s.sourceId === src.id);
  const streamId = sel?.kind === 'stream' && sel.source === src.id ? sel.id : src.streams[0]?.id;
  const stream = src.streams.find((s) => s.id === streamId);
  const sample = streamId ? (status?.samples[streamId] ?? discovery?.samples.find((e) => e.type === streamId)) : undefined;
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState(false);
  const [test, setTest] = useState<ConnectionTest | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const agentId = src.runsOn === 'agent' ? src.agentId : undefined;
  const browser = canTest(src.connector, src.runsOn ?? 'cloud', agentId);
  const missing = missingSettings(m, src.settings);
  const demo = src.connector === 'simulator';

  const editSrc = (fn: (s: SourceDef) => void) => edit((d) => fn(d.sources.find((x) => x.id === src.id)!));

  const runTest = async () => {
    setBusy('test');
    setTest(await testSource(src.connector, src.settings, agentId));
    setBusy(null);
  };
  const rediscover = async () => {
    setBusy('discover');
    try {
      const d = await discoverSource(src.connector, src.settings, agentId);
      setDiscovery(src.id, d);
      editSrc((s) => {
        for (const ns of d.streams) {
          const i = s.streams.findIndex((x) => x.id === ns.id);
          if (i >= 0) s.streams[i] = { ...s.streams[i], fields: ns.fields, description: ns.description ?? s.streams[i].description };
          else s.streams.push(ns);
        }
      });
      notify(`Found ${d.streams.length} stream(s), ${d.streams.reduce((n, s) => n + s.fields.length, 0)} fields`);
    } catch (e) {
      setTest({ ok: false, message: e instanceof Error ? e.message : String(e) });
    }
    setBusy(null);
  };

  return (
    <div className="min-h-0 overflow-y-auto p-4 scroll-thin">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Icon name={m?.icon ?? 'database'} className="h-5 w-5 text-amber" />
        <input
          aria-label="Source name"
          className="min-w-0 rounded bg-transparent text-[18px] font-semibold outline-none hover:bg-ink-800/60 focus:bg-ink-800"
          value={src.label}
          onChange={(e) => editSrc((s) => (s.label = e.target.value))}
        />
        <Chip>{m?.label ?? src.connector}</Chip>
        <Chip>{src.runsOn === 'agent' ? `on agent ${src.agentId ? (def.agents ?? []).find((a) => a.id === src.agentId)?.label ?? src.agentId : '(none chosen)'}` : `runs on ${src.runsOn ?? 'cloud'}`}</Chip>
        {!src.enabled ? <Chip>paused</Chip> : !live ? <Chip>no runtime open</Chip> : status ? <Chip tone={status.state === 'ok' ? 'ok' : status.state === 'degraded' ? 'warn' : 'alarm'}>{status.state}</Chip> : <Chip tone="warn">publish to start</Chip>}
        <span className="ml-auto flex items-center gap-1.5">
          {browser && (
            <>
              <Button kind="outline" icon="bolt" onClick={runTest} disabled={!!busy || !!missing.length}>
                {busy === 'test' ? 'Testing…' : 'Test'}
              </Button>
              <Button kind="outline" icon="search" onClick={rediscover} disabled={!!busy || !!missing.length}>
                {busy === 'discover' ? 'Looking…' : 'Find streams'}
              </Button>
            </>
          )}
          <Button kind="outline" icon={src.enabled ? 'pause' : 'play'} onClick={() => editSrc((s) => (s.enabled = !s.enabled))}>
            {src.enabled ? 'Pause' : 'Resume'}
          </Button>
          {!demo &&
            (confirmRemove ? (
              <>
                <Button
                  kind="danger"
                  onClick={() => {
                    edit((d) => {
                      d.sources = d.sources.filter((x) => x.id !== src.id);
                      d.mappings = d.mappings.filter((x) => x.source !== src.id);
                    });
                    select(null);
                  }}
                >
                  Remove with its mappings
                </Button>
                <Button onClick={() => setConfirmRemove(false)}>Cancel</Button>
              </>
            ) : (
              <Button kind="ghost" icon="trash" onClick={() => setConfirmRemove(true)} title="Remove source" />
            ))}
        </span>
      </div>
      <div className="mb-3">
        <StagePills src={src} />
      </div>
      {test && (
        <div className={`mb-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-[12px] ${test.ok ? 'border-ok/30 bg-ok/5' : 'border-alarm/35 bg-alarm/5'}`}>
          <Icon name={test.ok ? 'check' : 'warning'} className={`mt-0.5 h-4 w-4 shrink-0 ${test.ok ? 'text-ok' : 'text-alarm'}`} />
          {test.message}
        </div>
      )}
      {status?.lastError && live && (
        <div className="mb-3 flex items-start gap-2 rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-[12px]">
          <Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
          <span>
            <b className="font-medium">From the runtime:</b> {status.lastError}
          </span>
        </div>
      )}
      {live &&
        (report?.conflicts ?? [])
          .filter(([mid]) => def.mappings.some((x) => x.id === mid && x.source === src.id))
          .map(([mid, c]) => {
            const mp = def.mappings.find((x) => x.id === mid)!;
            const tl = (t: string) => def.objectTypes.find((x) => x.id === t)?.label ?? t;
            return (
              <div key={mid} className="mb-3 flex items-start gap-2 rounded-lg border border-alarm/35 bg-alarm/5 px-3 py-2 text-[12px]">
                <Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0 text-alarm" />
                <span>
                  {c.count.toLocaleString()} record(s) skipped: id <b className="font-mono">{c.example}</b> is already a {tl(c.otherType)}, so it cannot also be a {tl(mp.objectType)}. Map these records to {tl(c.otherType)} (update existing), or use a different
                  id field.
                </span>
              </div>
            );
          })}
      <div className="mb-4 grid grid-cols-4 gap-3">
        <Info label="Records / s" value={live && status ? Math.round(status.rate).toLocaleString() : '—'} />
        <Info label="Last record" value={live && status ? ago(status.lastSeen) : '—'} />
        <Info label="Errors" value={live && status ? String(status.errors) : '—'} />
        <Info label="Objects fed" value={String(new Set(def.mappings.filter((x) => x.source === src.id).map((x) => x.objectType)).size) + ' type(s)'} />
      </div>
      {m && !demo && (
        <Card
          title="Connection"
          icon="plug"
          className="mb-4"
          right={
            <button onClick={() => setEditing((x) => !x)} className="text-[11.5px] text-cctv hover:underline">
              {editing ? 'Done' : 'Edit settings'}
            </button>
          }
        >
          {editing ? (
            <div className="max-w-xl p-3.5">
              <RunsOnPicker
                manifest={m}
                value={{ runsOn: src.runsOn ?? 'cloud', agentId: src.agentId }}
                agents={def.agents ?? []}
                onChange={(p) =>
                  editSrc((s) => {
                    s.runsOn = p.runsOn;
                    if (p.agentId) s.agentId = p.agentId;
                    else delete s.agentId;
                  })
                }
              />
              <SchemaForm manifest={m} value={src.settings} onChange={(v) => editSrc((s) => (s.settings = v))} secretPrefix={src.id} onAgent={src.runsOn === 'agent'} />
            </div>
          ) : (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 px-3.5 py-2.5 text-[12px]">
              {Object.entries((m.settingsSchema.properties ?? {}) as Record<string, { title?: string; format?: string; enum?: string[]; 'x-labels'?: string[] }>)
                .filter(([k]) => src.settings[k] !== undefined && src.settings[k] !== '')
                .map(([k, f]) => (
                  <div key={k} className="flex gap-2">
                    <dt className="w-[130px] shrink-0 text-ink-400">{f.title ?? k}</dt>
                    <dd className="truncate font-mono text-[11.5px]">{f.format === 'secret' ? '•••••• (kept apart)' : f.format === 'file' ? 'uploaded file' : (f['x-labels']?.[f.enum?.indexOf(String(src.settings[k])) ?? -1] ?? String(src.settings[k]))}</dd>
                  </div>
                ))}
              {missing.length > 0 && <div className="col-span-2 text-warn">Missing: {missing.join(', ')}</div>}
            </dl>
          )}
        </Card>
      )}
      <div className="grid grid-cols-[minmax(260px,340px)_1fr] gap-4">
        <Card title="Streams" icon="wave">
          <ul className="max-h-[56vh] overflow-y-auto p-1.5 scroll-thin">
            {src.streams.map((s) => {
              const types = typesOfStream(def, src.id, s.id);
              return (
                <li key={s.id}>
                  <button
                    onClick={() => select({ kind: 'stream', source: src.id, id: s.id })}
                    className={`w-full rounded-md px-2.5 py-1.5 text-left transition ${s.id === streamId ? 'bg-ink-700/70' : 'hover:bg-ink-800'}`}
                  >
                    <div className="flex items-center gap-2 text-[12px]">
                      <span className="truncate">{s.label}</span>
                      <span className="ml-auto font-mono text-[10.5px] text-ink-400">{s.id}</span>
                    </div>
                    <div className={`text-[11px] ${types.length ? 'text-ink-400' : 'text-warn'}`}>{types.length ? `→ ${types.map((t) => def.objectTypes.find((x) => x.id === t)?.label ?? t).join(', ')}` : 'not mapped yet'}</div>
                  </button>
                </li>
              );
            })}
            {!src.streams.length && <li className="px-2.5 py-3 text-[12px] text-ink-400">{browser ? 'Use “Find streams” to look at what this source sends.' : 'Streams appear when the runtime connects.'}</li>}
          </ul>
        </Card>
        {stream && (
          <Card
            title={stream.label}
            icon="database"
            right={
              <>
                <span className="font-mono text-[11px] text-ink-400">{stream.id}</span>
                {!demo && (
                  <Button kind={typesOfStream(def, src.id, stream.id).length ? 'outline' : 'primary'} icon="plug" onClick={() => openMapper({ source: src.id, stream: stream.id })}>
                    {typesOfStream(def, src.id, stream.id).length ? 'Edit mapping' : 'Map to objects'}
                  </Button>
                )}
              </>
            }
          >
            {stream.description && <p className="border-b border-ink-800 px-3.5 py-2 text-[12px] text-ink-300">{stream.description}</p>}
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-ink-700/70 text-left text-[10.5px] uppercase tracking-[0.1em] text-ink-400">
                  <th className="py-2 pl-3.5 font-medium">Field</th>
                  <th className="px-2 font-medium">Type</th>
                  <th className="px-2 font-medium">Unit</th>
                  <th className="pr-3.5 text-right font-medium">Latest {sample?.subject ? `(${sample.subject})` : ''}</th>
                </tr>
              </thead>
              <tbody>
                {keyRow(def, src.id, stream.id, sample?.subject)}
                {stream.fields.slice(0, showAll ? undefined : 18).map((f) => (
                  <tr key={f.path} className="border-b border-ink-800/80 last:border-0">
                    <td className="py-1.5 pl-3.5 font-mono text-[11.5px]">{f.path}</td>
                    <td className="px-2 text-ink-300">{f.type}</td>
                    <td className="px-2 text-ink-300">{f.unit ?? '—'}</td>
                    <td className="tabular pr-3.5 text-right font-mono text-[11px]">{sample ? sampleText(getPath(sample.data, f.path)) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {stream.fields.length > 18 && (
              <button onClick={() => setShowAll((x) => !x)} className="w-full border-t border-ink-800 py-1.5 text-[11.5px] text-cctv hover:bg-ink-800">
                {showAll ? 'Show fewer' : `Show all ${stream.fields.length} fields`}
              </button>
            )}
          </Card>
        )}
      </div>
      <SourceObjects src={src} />
    </div>
  );
}

/** How a stream's records name their object: the record id (subject) or an id field. */
function keyRow(def: ReturnType<typeof useWorking>, source: string, stream: string, subject: string | undefined) {
  const mp = def.mappings.find((x) => x.source === source && x.stream === stream && x.mode !== 'patch') ?? def.mappings.find((x) => x.source === source && x.stream === stream);
  if (!mp || mp.key.from !== 'subject') return null;
  return (
    <tr className="border-b border-ink-800/80 bg-ink-850/60" title="Each record carries the id of the object it is about. The pipeline uses it as the object id.">
      <td className="py-1.5 pl-3.5 font-mono text-[11.5px]">id</td>
      <td className="px-2 text-ink-300" colSpan={2}>
        record id → object id
      </td>
      <td className="tabular pr-3.5 text-right font-mono text-[11px]">{subject ?? '—'}</td>
    </tr>
  );
}

/**
 * The objects a source feeds, by twin type: their ids and when each last
 * changed, from the running twin. Click one to open it in Atlas › Objects.
 */
function SourceObjects({ src }: { src: SourceDef }) {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const openObject = useStudio((s) => s.openObject);
  const live = isLive(report);
  const types = [...new Set(def.mappings.filter((x) => x.source === src.id && x.objectType !== 'alert').map((x) => x.objectType))];
  if (!types.length) return null;
  const now = Date.now();
  return (
    <Card title="Objects it feeds" icon="layers" className="mt-4" right={<span className="text-[11px] text-ink-400">Click an id to open it in Atlas › Objects</span>}>
      {!live ? (
        <p className="px-3.5 py-3 text-[12px] text-ink-400">Open Vision to see the ids of the objects this source feeds.</p>
      ) : (
        <div className="divide-y divide-ink-800">
          {types.map((t) => {
            const type = def.objectTypes.find((x) => x.id === t);
            const ids = [...(report?.ids?.[t] ?? [])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
            const count = report?.counts[t] ?? ids.length;
            const seen = report?.seen?.[t] ?? {};
            return (
              <div key={t} className="flex gap-3 px-3.5 py-2.5">
                <div className="w-[170px] shrink-0 text-[12px]">
                  <div className="font-medium">{type?.plural ?? type?.label ?? t}</div>
                  <div className="text-[11px] text-ink-400">{count.toLocaleString()} object{count === 1 ? '' : 's'}</div>
                </div>
                <div className="flex min-w-0 flex-wrap gap-1.5">
                  {ids.map((id) => {
                    const at = seen[id];
                    const fresh = at !== undefined && now - at < 60_000;
                    return (
                      <button
                        key={id}
                        onClick={() => openObject(id)}
                        title={at ? `Last changed ${ago(at)}` : undefined}
                        className="flex items-center gap-1.5 rounded border border-ink-700 px-2 py-0.5 font-mono text-[11.5px] hover:border-ink-500 hover:bg-ink-800"
                      >
                        <Dot tone={fresh ? 'ok' : 'off'} />
                        {id}
                      </button>
                    );
                  })}
                  {!ids.length && <span className="text-[11.5px] text-ink-400">{count ? 'Too many to list here; see Atlas › Objects.' : 'None yet.'}</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-ink-700/70 bg-ink-900/60 px-3 py-2">
      <div className="text-[10.5px] uppercase tracking-[0.12em] text-ink-400">{label}</div>
      <div className="tabular mt-0.5 truncate text-[14px]">{value}</div>
    </div>
  );
}
