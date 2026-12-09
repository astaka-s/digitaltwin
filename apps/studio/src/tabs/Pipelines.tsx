import { useMemo, useState } from 'react';
import type { Envelope, MappingDef, ObjectRecord, PipelineStats } from '@platform/contracts';
import { previewPipeline } from '@platform/runtime';
import { ago, Button, Card, Chip, Dot, Empty, sampleText } from '../components/common';
import { isLive, useStudio, useWorking } from '../state/studio';
import { vaEngineOf } from '../lib/model';
import { RulesEditor } from './pipelines/RulesEditor';
import { Icon } from '@platform/ui';
import { ChecksEditor, ComputedEditor, FieldsEditor, FilterEditor, type EditMapping } from './pipelines/editors';

/**
 * Pipelines: how each stream becomes objects. Every pipeline runs the same
 * steps in the same order (filter, calculated fields, checks, field mapping),
 * so it reads left to right like the data flows. Each step shows live
 * counters from the runtime; the preview runs the draft on recent records.
 */
type Step = 'source' | 'filter' | 'computed' | 'checks' | 'fields' | 'object';

const pipelineName = (m: MappingDef, typeLabel: string) => m.label || `${m.stream} → ${typeLabel}`;

export function PipelinesTab() {
  const def = useWorking();
  const sel = useStudio((s) => s.sel);
  const select = useStudio((s) => s.select);
  const report = useStudio((s) => s.report);
  const openMapper = useStudio((s) => s.openMapper);
  const [q, setQ] = useState('');
  const [picking, setPicking] = useState(false);
  const [rules, setRules] = useState(location.hash === '#pipelines/rules');
  const live = isLive(report);
  const typeLabel = (id: string) => def.objectTypes.find((t) => t.id === id)?.label ?? id;
  const current = def.mappings.find((m) => m.id === (sel?.kind === 'pipeline' ? sel.id : '')) ?? def.mappings.find((m) => !m.source.startsWith('demo')) ?? def.mappings[0];
  const unmapped = report?.unmapped.filter(([k, n]) => n > 0 && !vaEngineOf(def, k.split('/')[0], k.split('/')[1])) ?? [];

  const groups = useMemo(() => {
    const out = new Map<string, MappingDef[]>();
    for (const m of def.mappings) {
      const tl = def.objectTypes.find((t) => t.id === m.objectType)?.label ?? m.objectType;
      if (q && !`${m.label ?? ''} ${m.stream} ${m.objectType} ${tl}`.toLowerCase().includes(q.toLowerCase())) continue;
      out.set(m.source, [...(out.get(m.source) ?? []), m]);
    }
    // The client's own sources first; the demo simulator's many pipelines last.
    const demo = (id: string) => def.sources.find((x) => x.id === id)?.connector === 'simulator';
    return [...out.entries()].sort((a, b) => Number(demo(a[0])) - Number(demo(b[0])));
  }, [def, q]);

  return (
    <div className="grid h-full min-h-0 grid-cols-[290px_1fr]">
      <aside className="flex min-h-0 flex-col border-r border-ink-800">
        <div className="space-y-2 p-2.5">
          <Button kind="outline" icon="plus" onClick={() => setPicking((x) => !x)}>
            New pipeline
          </Button>
          {picking && (
            <select
              autoFocus
              aria-label="Stream for the new pipeline"
              className="field"
              value=""
              onChange={(e) => {
                const [source, stream] = e.target.value.split('|');
                if (source) openMapper({ source, stream });
                setPicking(false);
              }}
            >
              <option value="">Pick a stream to map…</option>
              {def.sources
                .filter((s) => s.connector !== 'simulator')
                .flatMap((s) =>
                  s.streams.map((st) => (
                    <option key={`${s.id}|${st.id}`} value={`${s.id}|${st.id}`}>
                      {s.label} · {st.label}
                    </option>
                  )),
                )}
            </select>
          )}
          <input className="field" placeholder="Filter pipelines" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter pipelines" />
        </div>
        <div className="flex-1 overflow-y-auto px-1.5 pb-2 scroll-thin">
          {groups.map(([src, ms]) => (
            <div key={src} className="mb-2">
              <div className="px-2 py-1 text-[10.5px] uppercase tracking-[0.12em] text-ink-400">{def.sources.find((s) => s.id === src)?.label ?? src}</div>
              {ms.map((m) => {
                const st = live ? report?.pipelines?.[m.id] : undefined;
                const bad = st && (st.errors || st.dropped || st.conflicts || Object.values(st.checks).some((c) => c.failed));
                const steps = (m.filter ? 1 : 0) + (m.computed?.length ? 1 : 0) + (m.checks?.length ? 1 : 0);
                return (
                  <button
                    key={m.id}
                    onClick={() => (setRules(false), select({ kind: 'pipeline', id: m.id }))}
                    className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] transition ${m.id === current?.id && !rules ? 'bg-ink-700/80' : 'hover:bg-ink-800'}`}
                  >
                    <Dot tone={!st ? 'off' : st.errors ? 'alarm' : bad ? 'warn' : 'ok'} />
                    <span className="min-w-0 flex-1 truncate">{pipelineName(m, typeLabel(m.objectType))}</span>
                    {steps > 0 && <span className="text-[10px] text-amber">{steps} step{steps > 1 ? 's' : ''}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <button
          onClick={() => setRules(true)}
          className={`mx-1.5 mb-1.5 flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-[12px] ${rules ? 'border-ink-500 bg-ink-700/80' : 'border-ink-800 hover:bg-ink-800'}`}
        >
          <Icon name="bell" className="h-3.5 w-3.5 text-amber" />
          <span className="flex-1">Rules → alerts</span>
          <span className="text-[10.5px] text-ink-400">{def.rules.filter((r) => r.enabled).length} on</span>
        </button>
        {unmapped.length > 0 && <div className="border-t border-ink-800 px-3 py-2 text-[11px] text-warn">Arriving but not mapped: {unmapped.map(([k]) => k.split('/')[1]).join(', ')}</div>}
      </aside>
      {rules ? (
        <RulesEditor />
      ) : current ? (
        <Builder key={current.id} m={current} />
      ) : (
        <Empty icon="plug" title="No pipelines yet">
          Add a source and map one of its streams to objects.
        </Empty>
      )}
    </div>
  );
}

function Builder({ m }: { m: MappingDef }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const select = useStudio((s) => s.select);
  const openMapper = useStudio((s) => s.openMapper);
  const report = useStudio((s) => s.report);
  const published = useStudio((s) => s.published);
  const discoveries = useStudio((s) => s.discoveries);
  const liveSamples = useStudio((s) => s.liveSamples);
  const [step, setStep] = useState<Step>(m.checks?.length ? 'checks' : m.computed?.length ? 'computed' : m.filter ? 'filter' : 'fields');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const live = isLive(report);
  const type = def.objectTypes.find((t) => t.id === m.objectType);
  const src = def.sources.find((s) => s.id === m.source);
  const stream = src?.streams.find((s) => s.id === m.stream);
  const pubM = published.definition.mappings.find((x) => x.id === m.id);
  const changed = !pubM || JSON.stringify(pubM) !== JSON.stringify(m);
  const stats: PipelineStats | undefined = live && report?.definitionVersion === published.version ? report.pipelines?.[m.id] : undefined;
  const demo = src?.connector === 'simulator';

  const editM: EditMapping = (fn) =>
    edit((d) => {
      const x = d.mappings.find((y) => y.id === m.id);
      if (x) fn(x);
    });
  // Fields a step can use: the stream's fields plus calculated ones.
  const fields = useMemo(() => [...new Set([...(stream?.fields.map((f) => f.path) ?? []), ...(m.computed ?? []).map((c) => c.path)])], [stream, m.computed]);

  // Records for the preview: what "Find streams" saw, else recent live records.
  const records: Envelope[] = useMemo(() => {
    const d = discoveries[m.source]?.samples.filter((e) => e.type === m.stream) ?? [];
    return (d.length ? d : (liveSamples[`${m.source}/${m.stream}`] ?? [])).slice(0, 12);
  }, [discoveries, liveSamples, m.source, m.stream]);
  const lookup = useMemo(() => {
    const byId = new Map<string, ObjectRecord>();
    for (const [t, s] of Object.entries(report?.samples ?? {})) byId.set(s.id, { id: s.id, type: t, props: s.props, updatedAt: 0, version: 0 });
    return (id: string) => byId.get(id);
  }, [report]);
  const preview = useMemo(() => previewPipeline(m, type, records, lookup), [m, type, records, lookup]);

  const failedChecks = stats ? Object.values(stats.checks).reduce((n, c) => n + c.failed, 0) : 0;
  const badId = stats ? stats.noId + stats.conflicts : 0;
  const nodes: { id: Step; title: string; sub: string; count?: string; tone?: 'warn' | 'alarm'; off?: boolean }[] = [
    { id: 'source', title: src?.label ?? m.source, sub: `stream ${m.stream}`, count: stats ? `${stats.in.toLocaleString()} in` : undefined },
    { id: 'filter', title: 'Filter', sub: m.filter ? m.filter : 'keep all', count: stats && m.filter ? `${stats.filtered.toLocaleString()} left out` : undefined, off: !m.filter },
    { id: 'computed', title: 'Calculate', sub: m.computed?.length ? m.computed.map((c) => c.path).join(', ') : 'none', off: !m.computed?.length },
    {
      id: 'checks',
      title: 'Check quality',
      sub: m.checks?.length ? `${m.checks.length} rule${m.checks.length > 1 ? 's' : ''}` : 'none',
      count: stats && m.checks?.length ? `${failedChecks.toLocaleString()} failed${stats.dropped ? ` · ${stats.dropped.toLocaleString()} dropped` : ''}` : undefined,
      tone: failedChecks ? 'warn' : undefined,
      off: !m.checks?.length,
    },
    { id: 'fields', title: 'Map fields', sub: `${m.fields.length} propert${m.fields.length === 1 ? 'y' : 'ies'}`, count: badId ? `${badId.toLocaleString()} without a valid id` : undefined, tone: badId ? 'warn' : undefined },
    { id: 'object', title: type?.label ?? m.objectType, sub: m.mode === 'patch' ? 'update existing' : 'create or update', count: stats ? `${stats.written.toLocaleString()} written` : undefined, tone: stats?.errors ? 'alarm' : undefined },
  ];

  return (
    <div className="min-h-0 overflow-y-auto p-4 scroll-thin">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          aria-label="Pipeline name"
          className="min-w-[280px] rounded bg-transparent text-[17px] font-semibold outline-none placeholder:text-ink-100 hover:bg-ink-800/60 focus:bg-ink-800 focus:placeholder:text-ink-500"
          value={m.label ?? ''}
          placeholder={pipelineName(m, type?.label ?? m.objectType)}
          onChange={(e) => editM((x) => (x.label = e.target.value || undefined))}
        />
        {changed && <Chip tone="warn">{pubM ? 'edited in draft' : 'new in draft'}</Chip>}
        {demo && <Chip>demo source</Chip>}
        <span className="ml-auto flex items-center gap-1.5">
          {!demo && (
            <Button kind="outline" icon="edit" onClick={() => openMapper({ source: m.source, stream: m.stream })}>
              Quick mapper
            </Button>
          )}
          {confirmDelete ? (
            <>
              <Button
                kind="danger"
                onClick={() => {
                  edit((d) => (d.mappings = d.mappings.filter((x) => x.id !== m.id)));
                  select(null);
                }}
              >
                Delete pipeline
              </Button>
              <Button onClick={() => setConfirmDelete(false)}>Cancel</Button>
            </>
          ) : (
            <Button kind="ghost" icon="trash" title="Delete pipeline" onClick={() => setConfirmDelete(true)} />
          )}
        </span>
      </div>

      {/* One node per step, in the order the runtime runs them. */}
      <div className="mb-4 flex items-stretch overflow-x-auto pb-1 scroll-thin" role="tablist" aria-label="Pipeline steps">
        {nodes.map((n, i) => (
          <div key={n.id} className="flex items-stretch">
            {i > 0 && (
              <div className="flex w-5 items-center">
                <svg viewBox="0 0 20 8" className="h-2 w-5" aria-hidden>
                  <path d="M0 4H17M14 1l3 3-3 3" fill="none" strokeWidth={1.2} className={live && stats?.in ? 'stroke-cctv' : 'stroke-ink-500'} />
                </svg>
              </div>
            )}
            <button
              role="tab"
              aria-selected={step === n.id}
              onClick={() => (n.id === 'source' ? select({ kind: 'stream', source: m.source, id: m.stream }, 'sources') : n.id === 'object' ? select({ kind: 'type', id: m.objectType }, 'ontology') : setStep(n.id))}
              className={`flex w-[164px] shrink-0 flex-col rounded-lg border px-3 py-2 text-left transition ${
                step === n.id ? 'border-amber/60 bg-amber/[0.06]' : n.off ? 'border-dashed border-ink-700 bg-ink-900/40 hover:border-ink-500' : 'border-ink-700 bg-ink-850 hover:border-ink-500'
              }`}
            >
              <span className="text-[10px] uppercase tracking-[0.12em] text-ink-400">{i === 0 ? 'Source' : i === nodes.length - 1 ? 'Object' : `Step ${i}`}</span>
              <span className={`truncate text-[12.5px] font-medium ${n.off ? 'text-ink-400' : ''}`}>{n.title}</span>
              <span className="truncate font-mono text-[10.5px] text-ink-400">{n.sub}</span>
              {n.count && <span className={`tabular mt-1 text-[11px] ${n.tone === 'alarm' ? 'text-alarm' : n.tone === 'warn' ? 'text-warn' : 'text-cctv'}`}>{n.count}</span>}
            </button>
          </div>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <Card title={step === 'source' || step === 'object' ? 'Map fields' : (nodes.find((n) => n.id === step)?.title ?? '')} icon="edit">
          <div className="p-3.5">
            {step === 'filter' && <FilterEditor m={m} edit={editM} />}
            {step === 'computed' && <ComputedEditor m={m} edit={editM} />}
            {step === 'checks' && <ChecksEditor m={m} edit={editM} fields={fields} stats={stats} />}
            {(step === 'fields' || step === 'source' || step === 'object') && <FieldsEditor m={m} edit={editM} type={type} fields={fields} />}
            {demo && <p className="mt-3 text-[11px] text-ink-400">This pipeline belongs to the demo simulator. Edits work, but the simulator is not a real source.</p>}
          </div>
        </Card>
        <div className="space-y-4">
          <Card title="Preview" icon="play" right={<span className="text-[11px] text-ink-400">{records.length ? `draft, on ${records.length} recent record${records.length > 1 ? 's' : ''}` : ''}</span>}>
            <PreviewTable results={preview.results} error={preview.error} hasRecords={records.length > 0} typeLabel={type?.label ?? m.objectType} />
          </Card>
          <Card title="Runs" icon="history" right={<span className="text-[11px] text-ink-400">{stats && report?.pipelinesSince ? `since v${published.version} went live, ${ago(report.pipelinesSince)}` : ''}</span>}>
            {stats ? (
              <dl className="grid grid-cols-3 gap-x-4 gap-y-2 px-3.5 py-3 text-[12px]">
                {(
                  [
                    ['Records in', stats.in, false],
                    ['Written', stats.written, false],
                    ['Left out by filter', stats.filtered, false],
                    ['Dropped by checks', stats.dropped, true],
                    ['No object id', stats.noId, true],
                    ['Id of another type', stats.conflicts, true],
                  ] as const
                ).map(([k, v, warn]) => (
                  <div key={k}>
                    <dt className="text-[10.5px] uppercase tracking-[0.1em] text-ink-400">{k}</dt>
                    <dd className={`tabular text-[15px] ${v && warn ? 'text-warn' : ''}`}>{v.toLocaleString()}</dd>
                  </div>
                ))}
                <div className="col-span-3 text-[11px] text-ink-400">
                  Last record {ago(stats.lastAt)}
                  {stats.lastError && <span className="text-alarm"> · {stats.lastError}</span>}
                </div>
              </dl>
            ) : (
              <p className="px-3.5 py-3 text-[12px] text-ink-400">{!live ? 'Open the Console to see this pipeline run.' : changed ? 'Publish to run this version.' : 'No records yet.'}</p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

const SKIP_LABEL = { filtered: 'left out', dropped: 'dropped', 'no-id': 'no id', conflict: 'other type', error: 'error' } as const;

function PreviewTable({ results, error, hasRecords, typeLabel }: { results: ReturnType<typeof previewPipeline>['results']; error?: string; hasRecords: boolean; typeLabel: string }) {
  if (error) return <p className="px-3.5 py-3 text-[12px] text-alarm">This pipeline cannot run: {error}</p>;
  if (!hasRecords) return <p className="px-3.5 py-3 text-[12px] text-ink-400">No records to preview yet. Use “Find streams” on the source, or open the Console so recent records arrive.</p>;
  const ok = results.filter((r) => !r.skip).length;
  return (
    <div>
      <div className="border-b border-ink-800 px-3.5 py-1.5 text-[11.5px] text-ink-300">
        {ok} of {results.length} would update a {typeLabel}
      </div>
      <ul className="max-h-[340px] divide-y divide-ink-800 overflow-y-auto scroll-thin">
        {results.map((r, i) => (
          <li key={i} className="px-3.5 py-1.5 text-[11.5px]">
            <div className="flex items-center gap-2">
              <span className="font-mono text-ink-100">{r.id ?? '—'}</span>
              {r.skip ? <Chip tone={r.skip === 'filtered' ? 'muted' : r.skip === 'dropped' || r.skip === 'error' ? 'alarm' : 'warn'}>{SKIP_LABEL[r.skip]}</Chip> : <Chip tone="ok">writes {Object.keys(r.props).length}</Chip>}
              {r.failed.length > 0 && <Chip tone="warn">{r.failed.length} check{r.failed.length > 1 ? 's' : ''} failed</Chip>}
              {r.reason && <span className="truncate text-ink-400">{r.reason}</span>}
            </div>
            {!r.skip && (
              <div className="mt-0.5 flex flex-wrap gap-x-3 font-mono text-[10.5px] text-ink-400">
                {Object.entries(r.props)
                  .slice(0, 8)
                  .map(([k, v]) => (
                    <span key={k}>
                      {k}=<span className="text-ink-200">{sampleText(v)}</span>
                    </span>
                  ))}
                {Object.keys(r.props).length > 8 && <span>…</span>}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
