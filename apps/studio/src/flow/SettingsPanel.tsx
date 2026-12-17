import { useMemo, useState, type ReactNode } from 'react';
import type { Envelope, EventType, MappingDef, ObjectRecord, RuleDef, WebhookDef } from '@platform/contracts';
import { compileExpr, EVENT_TYPES, exprProblem, fillMessage, isTruthy, previewPipeline } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { Chip, sampleText } from '../components/common';
import { isLive, useStudio, useWorking } from '../state/studio';
import { canTest, discoverSource, testSource } from '../lib/sources';
import { ChecksEditor, ComputedEditor, ExprInput, FieldsEditor, FilterEditor, type EditMapping } from '../tabs/pipelines/editors';
import { PreviewTable } from '../tabs/Pipelines';

/**
 * A node's settings in three columns: what comes in, the settings, and what
 * comes out with them. Edits go to the draft and the output follows at once.
 */
export function SettingsPanel({ node, onClose, onOpenPage }: { node: string; onClose: () => void; onOpenPage?: () => void }) {
  const kind = node.split(':')[0];
  const id = node.slice(node.indexOf(':') + 1);
  const def = useWorking();
  const body =
    kind === 'pipe' && def.mappings.some((m) => m.id === id) ? (
      <PipelineSettings m={def.mappings.find((m) => m.id === id)!} />
    ) : kind === 'rule' && def.rules.some((r) => r.id === id) ? (
      <RuleSettings r={def.rules.find((r) => r.id === id)!} />
    ) : kind === 'src' && def.sources.some((s) => s.id === id) ? (
      <SourceSettings id={id} />
    ) : kind === 'type' && def.objectTypes.some((t) => t.id === id) ? (
      <TypeSettings id={id} />
    ) : kind === 'historian' ? (
      <HistorianSettings />
    ) : kind === 'hook' && def.integrations?.webhooks.some((w) => w.id === id) ? (
      <WebhookSettings w={def.integrations!.webhooks.find((w) => w.id === id)!} />
    ) : null;
  const title =
    kind === 'pipe'
      ? 'Pipeline'
      : kind === 'rule'
        ? 'Alert rule'
        : kind === 'src'
          ? 'Source'
          : kind === 'type'
            ? 'Twin type'
            : kind === 'historian'
              ? 'Historian'
              : kind === 'hook'
                ? 'Webhook'
                : 'Settings';
  return (
    <div className="absolute inset-0 z-20 flex bg-black/55 p-5 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label={`${title} settings`} className="flex min-h-0 w-full flex-col overflow-hidden rounded-xl border border-ink-700 bg-ink-900 shadow-2xl">
        <div className="flex items-center gap-2 border-b border-ink-800 px-4 py-2.5">
          <span className="text-[10.5px] uppercase tracking-[0.12em] text-ink-400">{title}</span>
          <span className="ml-auto flex items-center gap-1.5">
            {onOpenPage && (
              <button onClick={onOpenPage} className="rounded-md px-2.5 py-1 text-[12px] text-ink-300 hover:bg-ink-800 hover:text-ink-100">
                Open its page
              </button>
            )}
            <button onClick={onClose} aria-label="Close settings" className="grid h-7 w-7 place-items-center rounded-md text-ink-400 hover:bg-ink-800 hover:text-ink-100">
              <Icon name="close" className="h-3.5 w-3.5" />
            </button>
          </span>
        </div>
        {body ?? <p className="p-6 text-[12.5px] text-ink-400">This node has no settings here. Open its page instead.</p>}
      </div>
    </div>
  );
}

function Columns({ input, settings, output }: { input: ReactNode; settings: ReactNode; output: ReactNode }) {
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_minmax(0,1fr)] divide-x divide-ink-800">
      {input}
      {settings}
      {output}
    </div>
  );
}

function Col({ label, right, children, tone }: { label: string; right?: ReactNode; children: ReactNode; tone?: 'mid' }) {
  return (
    <section aria-label={label} className={`flex min-h-0 flex-col ${tone === 'mid' ? 'bg-ink-850' : 'bg-ink-900'}`}>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-ink-800 px-3.5">
        <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-ink-300">{label}</span>
        <span className="ml-auto text-[11px] text-ink-400">{right}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto scroll-thin">{children}</div>
    </section>
  );
}

function Json({ value }: { value: unknown }) {
  return <pre className="whitespace-pre-wrap break-all px-3.5 py-2.5 font-mono text-[11px] leading-relaxed text-ink-200">{JSON.stringify(value, null, 2)}</pre>;
}

function Props({ props }: { props: Record<string, unknown> }) {
  const rows = Object.entries(props);
  if (!rows.length) return <p className="px-3.5 py-3 text-[12px] text-ink-400">No values.</p>;
  return (
    <dl className="divide-y divide-ink-800 text-[11.5px]">
      {rows.map(([k, v]) => (
        <div key={k} className="flex gap-2 px-3.5 py-1">
          <dt className="w-36 shrink-0 truncate font-mono text-ink-400">{k}</dt>
          <dd className="min-w-0 flex-1 truncate font-mono text-ink-100">{sampleText(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

type Step = 'filter' | 'computed' | 'checks' | 'fields';

function PipelineSettings({ m }: { m: MappingDef }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const report = useStudio((s) => s.report);
  const discoveries = useStudio((s) => s.discoveries);
  const liveSamples = useStudio((s) => s.liveSamples);
  const [step, setStep] = useState<Step>('fields');
  const [pick, setPick] = useState(0);
  const type = def.objectTypes.find((t) => t.id === m.objectType);
  const src = def.sources.find((s) => s.id === m.source);
  const stream = src?.streams.find((s) => s.id === m.stream);
  const editM: EditMapping = (fn) =>
    edit((d) => {
      const x = d.mappings.find((y) => y.id === m.id);
      if (x) fn(x);
    });
  const fields = useMemo(() => [...new Set([...(stream?.fields.map((f) => f.path) ?? []), ...(m.computed ?? []).map((c) => c.path)])], [stream, m.computed]);
  const records: Envelope[] = useMemo(() => {
    const d = discoveries[m.source]?.samples.filter((e) => e.type === m.stream) ?? [];
    const l = d.length ? d : (liveSamples[`${m.source}/${m.stream}`] ?? []);
    if (l.length) return l.slice(0, 12);
    const one = report?.sources.find((s) => s.sourceId === m.source)?.samples[m.stream];
    return one ? [one] : [];
  }, [discoveries, liveSamples, report, m.source, m.stream]);
  const lookup = useMemo(() => {
    const byId = new Map<string, ObjectRecord>();
    for (const [t, s] of Object.entries(report?.samples ?? {})) byId.set(s.id, { id: s.id, type: t, props: s.props, updatedAt: 0, version: 0 });
    return (id: string) => byId.get(id);
  }, [report]);
  const preview = useMemo(() => previewPipeline(m, type, records, lookup, def.site?.crs), [m, type, records, lookup, def.site?.crs]);
  const rec = records[Math.min(pick, records.length - 1)];
  const STEPS: { id: Step; label: string; on: boolean }[] = [
    { id: 'filter', label: 'Filter', on: !!m.filter },
    { id: 'computed', label: 'Calculate', on: !!m.computed?.length },
    { id: 'checks', label: 'Check quality', on: !!m.checks?.length },
    { id: 'fields', label: 'Map fields', on: true },
  ];
  return (
    <>
      <div className="flex items-center gap-2 border-b border-ink-800 px-4 py-2">
        <Icon name="flow" className="h-4 w-4 text-amber" />
        <input
          aria-label="Pipeline name"
          className="min-w-[260px] flex-1 rounded bg-transparent text-[14px] font-semibold outline-none placeholder:text-ink-100 hover:bg-ink-800/60 focus:bg-ink-800"
          value={m.label ?? ''}
          placeholder={`${stream?.label ?? m.stream} → ${type?.label ?? m.objectType}`}
          onChange={(e) => editM((x) => (x.label = e.target.value || undefined))}
        />
        <span className="text-[11.5px] text-ink-400">
          {src?.label} › {stream?.label ?? m.stream} → {type?.label ?? m.objectType}
        </span>
        {src && <TestBar sourceId={src.id} />}
      </div>
      <Columns
        input={
          <Col label="Input" right={records.length ? `${records.length} recent record${records.length > 1 ? 's' : ''}` : 'no records yet'}>
            {records.length > 1 && (
              <div className="flex flex-wrap gap-1 border-b border-ink-800 px-3.5 py-2">
                {records.map((r, i) => (
                  <button key={i} onClick={() => setPick(i)} className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] ${i === pick ? 'bg-amber/15 text-amber' : 'text-ink-400 hover:bg-ink-800'}`}>
                    {r.subject ?? `#${i + 1}`}
                  </button>
                ))}
              </div>
            )}
            {rec ? <Json value={rec.data} /> : <p className="px-3.5 py-3 text-[12px] text-ink-400">No records to show yet. Open Vision so records arrive, or use “Find streams” on the source.</p>}
          </Col>
        }
        settings={
          <Col label="Settings" tone="mid">
            <div role="tablist" aria-label="Pipeline steps" className="flex gap-1 border-b border-ink-800 px-3 py-2">
              {STEPS.map((s, i) => (
                <button key={s.id} role="tab" aria-selected={step === s.id} onClick={() => setStep(s.id)} className={`rounded-md px-2.5 py-1 text-[12px] ${step === s.id ? 'bg-ink-700 text-ink-100' : s.on ? 'text-ink-200 hover:bg-ink-800' : 'text-ink-500 hover:bg-ink-800'}`}>
                  <span className="mr-1 text-ink-500">{i + 1}</span>
                  {s.label}
                </button>
              ))}
            </div>
            <div className="p-3.5">
              {step === 'filter' && <FilterEditor m={m} edit={editM} />}
              {step === 'computed' && <ComputedEditor m={m} edit={editM} />}
              {step === 'checks' && <ChecksEditor m={m} edit={editM} fields={fields} />}
              {step === 'fields' && <FieldsEditor m={m} edit={editM} type={type} fields={fields} />}
            </div>
          </Col>
        }
        output={
          <Col label="Output" right="with these settings">
            <PreviewTable results={preview.results} error={preview.error} hasRecords={records.length > 0} typeLabel={type?.label ?? m.objectType} />
          </Col>
        }
      />
    </>
  );
}

function RuleSettings({ r }: { r: RuleDef }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const report = useStudio((s) => s.report);
  const live = isLive(report);
  const put = (fn: (x: RuleDef) => void) => edit((d) => fn(d.rules.find((x) => x.id === r.id)!));
  const types = def.objectTypes.filter((t) => t.id === r.objectType || t.interfaces?.includes(r.objectType));
  const twins = types.flatMap((t) => (report?.samples[t.id] ? [{ type: t, ...report.samples[t.id] }] : []));
  const [pick, setPick] = useState(0);
  const twin = twins[Math.min(pick, twins.length - 1)];
  const problem = exprProblem(r.when);
  let result: { holds: boolean; error?: string } | null = null;
  if (twin && !problem) {
    try {
      result = { holds: isTruthy(compileExpr(r.when)({ data: { ...twin.props, id: twin.id }, vars: { id: twin.id } })) };
    } catch (e) {
      result = { holds: false, error: (e as Error).message };
    }
  }
  const st = live ? report?.rules?.[r.id] : undefined;
  const target = def.objectTypes.find((t) => t.id === r.objectType)?.label ?? def.interfaces.find((i) => i.id === r.objectType)?.label ?? r.objectType;
  const lbl = 'mb-1 block text-[10.5px] uppercase tracking-[0.1em] text-ink-400';
  return (
    <>
      <div className="flex items-center gap-2 border-b border-ink-800 px-4 py-2">
        <Icon name="bell" className="h-4 w-4 text-amber" />
        <input aria-label="Rule name" value={r.label} onChange={(e) => put((x) => (x.label = e.target.value))} className="min-w-[260px] flex-1 rounded bg-transparent text-[14px] font-semibold outline-none hover:bg-ink-800/60 focus:bg-ink-800" />
        <label className="flex items-center gap-1.5 text-[12px] text-ink-200">
          <input type="checkbox" checked={r.enabled} onChange={(e) => put((x) => (x.enabled = e.target.checked))} className="accent-amber" />
          On
        </label>
      </div>
      <Columns
        input={
          <Col label="Input" right={`a ${target} twin`}>
            {twins.length > 1 && (
              <div className="flex flex-wrap gap-1 border-b border-ink-800 px-3.5 py-2">
                {twins.map((t, i) => (
                  <button key={t.id} onClick={() => setPick(i)} className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] ${i === pick ? 'bg-amber/15 text-amber' : 'text-ink-400 hover:bg-ink-800'}`}>
                    {t.id}
                  </button>
                ))}
              </div>
            )}
            {twin ? (
              <>
                <div className="px-3.5 pt-2.5 text-[11.5px] text-ink-300">
                  <span className="font-mono text-ink-100">{twin.id}</span> · {twin.type.label}, latest values
                </div>
                <Props props={twin.props} />
              </>
            ) : (
              <p className="px-3.5 py-3 text-[12px] text-ink-400">{live ? `No ${target} twin has values yet.` : 'Open Vision to test the rule on a live twin.'}</p>
            )}
          </Col>
        }
        settings={
          <Col label="Settings" tone="mid">
            <div className="space-y-3.5 p-3.5">
              <div>
                <span className={lbl}>Watches</span>
                <div className="text-[12.5px] text-ink-100">{target}</div>
                <p className="text-[11px] text-ink-500">To watch another twin type, draw a line from it to this rule.</p>
              </div>
              <div>
                <span className={lbl}>Opens an alert when</span>
                <ExprInput label="Condition" value={r.when} onChange={(v) => put((x) => (x.when = v))} rows={2} placeholder="speedKmh > 40" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label>
                  <span className={lbl}>For at least (seconds)</span>
                  <input type="number" min={0} className="field" value={r.forSeconds} onChange={(e) => put((x) => (x.forSeconds = Math.max(0, Number(e.target.value) || 0)))} />
                </label>
                <label>
                  <span className={lbl}>Severity</span>
                  <select className="field" value={r.severity} onChange={(e) => put((x) => (x.severity = e.target.value as RuleDef['severity']))}>
                    {['critical', 'warning', 'info'].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block">
                <span className={lbl}>Message</span>
                <input className="field font-mono" value={r.message} onChange={(e) => put((x) => (x.message = e.target.value))} aria-label="Message" />
                <span className="text-[11px] text-ink-500">{'{id}'} and {'{property}'} are filled with the twin’s values.</span>
              </label>
              <label className="flex items-center gap-2 text-[12px] text-ink-200">
                <input type="checkbox" checked={r.autoClear} onChange={(e) => put((x) => (x.autoClear = e.target.checked))} className="accent-amber" />
                Close the alert by itself when the condition ends
              </label>
            </div>
          </Col>
        }
        output={
          <Col label="Output" right={twin ? `on ${twin.id}` : undefined}>
            <div className="space-y-3 p-3.5 text-[12px]">
              {problem ? (
                <p className="text-alarm">The condition cannot run: {problem}</p>
              ) : result ? (
                result.error ? (
                  <p className="text-alarm">{result.error}</p>
                ) : (
                  <div className={`rounded-lg border p-3 ${result.holds ? 'border-warn/50 bg-warn/[0.07]' : 'border-ink-700'}`}>
                    <div className="flex items-center gap-2">
                      <Chip tone={result.holds ? 'warn' : 'ok'}>{result.holds ? 'condition holds' : 'condition does not hold'}</Chip>
                    </div>
                    <p className="mt-2 text-ink-200">
                      {result.holds
                        ? `If it still holds after ${r.forSeconds} s, a ${r.severity} alert opens:`
                        : 'No alert now. When it holds, the alert reads:'}
                    </p>
                    <p className="mt-1 font-medium text-ink-100">{fillMessage(r.message, { id: twin!.id, type: twin!.type.id, props: twin!.props, updatedAt: 0, version: 0 })}</p>
                  </div>
                )
              ) : (
                <p className="text-ink-400">The result shows here once a twin has values.</p>
              )}
              {!r.enabled && <p className="text-[11.5px] text-ink-400">The rule is off: turn it on (top right) and publish for it to open alerts in Vision.</p>}
              {st && (
                <div className="border-t border-ink-800 pt-3 text-[11.5px] text-ink-300">
                  In Vision now: watching {st.watching}, {st.active} active, {st.opened} opened since it went live.
                </div>
              )}
            </div>
          </Col>
        }
      />
    </>
  );
}

function SourceSettings({ id }: { id: string }) {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const s = def.sources.find((x) => x.id === id)!;
  const st = report?.sources.find((x) => x.sourceId === id);
  const [stream, setStream] = useState(s.streams[0]?.id);
  const cur = s.streams.find((x) => x.id === stream);
  const fetched = useStudio((x) => x.discoveries[id]);
  const sample = (stream && fetched?.samples.find((e) => e.type === stream)) || (stream ? st?.samples[stream] : undefined);
  const settings = Object.entries(s.settings).filter(([k]) => !/secret|password|token|key/i.test(k));
  return (
    <>
      <div className="flex items-center gap-2 border-b border-ink-800 px-4 py-2">
        <Icon name="database" className="h-4 w-4 text-amber" />
        <span className="text-[14px] font-semibold">{s.label}</span>
        <span className="text-[11.5px] text-ink-400">
          {s.connector} · {s.runsOn === 'agent' ? 'runs on a site agent' : s.runsOn === 'browser' ? 'runs in Vision' : 'runs in the cloud'}
        </span>
        <TestBar sourceId={s.id} />
      </div>
      <Columns
        input={
          <Col label="How it is read">
            <Props props={Object.fromEntries(settings)} />
            <p className="px-3.5 py-2 text-[11px] text-ink-500">Change these on the source’s page.</p>
          </Col>
        }
        settings={
          <Col label="Streams" tone="mid" right={`${s.streams.length}`}>
            <ul className="divide-y divide-ink-800">
              {s.streams.map((x) => {
                const n = def.mappings.filter((m) => m.source === id && m.stream === x.id).length;
                return (
                  <li key={x.id}>
                    <button onClick={() => setStream(x.id)} className={`flex w-full items-center gap-2 px-3.5 py-2 text-left text-[12px] ${x.id === stream ? 'bg-ink-800' : 'hover:bg-ink-800/50'}`}>
                      <span className="min-w-0 flex-1 truncate text-ink-100">{x.label}</span>
                      <span className="text-[11px] text-ink-400">{x.fields.length} fields</span>
                      <Chip tone={n ? 'ok' : 'muted'}>{n ? `${n} pipeline${n > 1 ? 's' : ''}` : 'not mapped'}</Chip>
                    </button>
                  </li>
                );
              })}
            </ul>
            {cur && (
              <div className="border-t border-ink-800 px-3.5 py-2.5">
                <div className="mb-1 text-[10.5px] uppercase tracking-[0.1em] text-ink-400">Fields of {cur.label}</div>
                <ul className="space-y-0.5 font-mono text-[11px]">
                  {cur.fields.map((f) => (
                    <li key={f.path} className="flex gap-2">
                      <span className="text-ink-100">{f.path}</span>
                      <span className="text-ink-500">
                        {f.type}
                        {f.unit ? ` · ${f.unit}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Col>
        }
        output={
          <Col label="Latest record" right={st ? `${st.state} · ${st.rate.toFixed(1)}/s` : 'not running'}>
            {sample ? <Json value={sample.data} /> : <p className="px-3.5 py-3 text-[12px] text-ink-400">{st ? 'No record from this stream yet.' : 'Open Vision to see records arrive.'}</p>}
          </Col>
        }
      />
    </>
  );
}

function TypeSettings({ id }: { id: string }) {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const t = def.objectTypes.find((x) => x.id === id)!;
  const ins = def.mappings.filter((m) => m.objectType === id);
  const rules = def.rules.filter((r) => r.objectType === id || t.interfaces?.includes(r.objectType));
  const sample = report?.samples[id];
  return (
    <>
      <div className="flex items-center gap-2 border-b border-ink-800 px-4 py-2">
        <Icon name="cube" className="h-4 w-4 text-amber" />
        <span className="text-[14px] font-semibold">{t.label}</span>
        <span className="text-[11.5px] text-ink-400">{t.category ?? 'Other'}</span>
      </div>
      <Columns
        input={
          <Col label="Filled by" right={`${ins.length} pipeline${ins.length === 1 ? '' : 's'}`}>
            <ul className="divide-y divide-ink-800 text-[12px]">
              {ins.map((m) => (
                <li key={m.id} className="px-3.5 py-2">
                  <div className="text-ink-100">{m.label ?? `${def.sources.find((s) => s.id === m.source)?.label ?? m.source} › ${m.stream}`}</div>
                  <div className="text-[11px] text-ink-400">{m.fields.map((f) => f.property).join(', ')}</div>
                </li>
              ))}
            </ul>
            {!ins.length && <p className="px-3.5 py-3 text-[12px] text-ink-400">Nothing yet. Draw a line from a source to this twin type.</p>}
          </Col>
        }
        settings={
          <Col label="Properties" tone="mid" right={`${t.properties.length}`}>
            <ul className="divide-y divide-ink-800 text-[12px]">
              {t.properties.map((p) => (
                <li key={p.id} className="flex items-center gap-2 px-3.5 py-1.5">
                  <span className="min-w-0 flex-1 truncate text-ink-100">{p.label}</span>
                  <span className="font-mono text-[10.5px] text-ink-500">
                    {p.id} · {p.type}
                    {p.unit ? ` · ${p.unit}` : ''}
                  </span>
                </li>
              ))}
            </ul>
            <p className="px-3.5 py-2 text-[11px] text-ink-500">Add or change properties on the twin type’s page.</p>
          </Col>
        }
        output={
          <Col label="A twin now" right={sample ? sample.id : undefined}>
            {sample ? <Props props={sample.props} /> : <p className="px-3.5 py-3 text-[12px] text-ink-400">No twin has values yet.</p>}
            {rules.length > 0 && (
              <div className="border-t border-ink-800 px-3.5 py-2.5 text-[11.5px] text-ink-300">
                Watched by {rules.map((r) => `“${r.label}”`).join(', ')}
              </div>
            )}
          </Col>
        }
      />
    </>
  );
}

const lblCls = 'mb-1 block text-[10.5px] uppercase tracking-[0.1em] text-ink-400';
const EVERY = [1, 5, 10, 30, 60];
const KEEP = [1, 6, 24, 72, 168];
/** The runtime keeps at most this many values per property (historian.ts). */
const MAX_PER_PROP = 10_000;

function HistorianSettings() {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const report = useStudio((s) => s.report);
  const h = def.historian ?? { enabled: false, objectTypes: [], everySeconds: 10, keepHours: 6 };
  const put = (fn: (x: NonNullable<typeof def.historian>) => void) =>
    edit((d) => {
      const x = (d.historian ??= { enabled: true, objectTypes: [], everySeconds: 10, keepHours: 6 });
      fn(x);
    });
  const nums = (t: (typeof def.objectTypes)[number]) => t.properties.filter((p) => p.type === 'number' || p.type === 'integer').length;
  const types = def.objectTypes.filter((t) => t.id !== 'alert' && nums(t) > 0);
  const kept = types.filter((t) => h.objectTypes.includes(t.id));
  // What it costs: twins × number values × values kept per property.
  const perProp = Math.min(MAX_PER_PROP, Math.floor((h.keepHours * 3600) / Math.max(1, h.everySeconds)));
  const twins = kept.reduce((n, t) => n + (report?.counts[t.id] ?? 0), 0);
  const points = kept.reduce((n, t) => n + (report?.counts[t.id] ?? 0) * nums(t), 0) * perProp;
  const st = report?.historian;
  const domains = [...new Set(types.map((t) => t.category ?? 'Other'))];
  return (
    <>
      <div className="flex items-center gap-2 border-b border-ink-800 px-4 py-2">
        <Icon name="history" className="h-4 w-4 text-amber" />
        <span className="text-[14px] font-semibold">Historian</span>
        <span className="text-[11.5px] text-ink-400">past values of twins’ numbers, for trends and the API</span>
        <label className="ml-auto flex items-center gap-1.5 text-[12px] text-ink-200">
          <input type="checkbox" checked={h.enabled} onChange={(e) => put((x) => (x.enabled = e.target.checked))} className="accent-amber" />
          On
        </label>
      </div>
      <Columns
        input={
          <Col label="Twin types kept" right={`${kept.length} of ${types.length}`}>
            {domains.map((dom) => (
              <div key={dom} className="border-b border-ink-800 px-3.5 py-2">
                <div className="mb-1 text-[10.5px] uppercase tracking-[0.1em] text-ink-500">{dom}</div>
                {types
                  .filter((t) => (t.category ?? 'Other') === dom)
                  .map((t) => (
                    <label key={t.id} className="flex items-center gap-2 py-0.5 text-[12px] text-ink-100">
                      <input
                        type="checkbox"
                        className="accent-amber"
                        checked={h.objectTypes.includes(t.id)}
                        onChange={(e) => put((x) => (x.objectTypes = e.target.checked ? [...x.objectTypes, t.id] : x.objectTypes.filter((y) => y !== t.id)))}
                      />
                      <span className="flex-1">{t.label}</span>
                      <span className="text-[11px] text-ink-500">
                        {nums(t)} numbers{report?.counts[t.id] ? ` · ${report.counts[t.id]} twins` : ''}
                      </span>
                    </label>
                  ))}
              </div>
            ))}
          </Col>
        }
        settings={
          <Col label="Settings" tone="mid">
            <div className="space-y-3.5 p-3.5">
              <label className="block">
                <span className={lblCls}>Keep one value per property every</span>
                <select className="field" value={h.everySeconds} onChange={(e) => put((x) => (x.everySeconds = Number(e.target.value)))}>
                  {EVERY.map((n) => (
                    <option key={n} value={n}>
                      {n} s
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className={lblCls}>For</span>
                <select className="field" value={h.keepHours} onChange={(e) => put((x) => (x.keepHours = Number(e.target.value)))}>
                  {KEEP.map((n) => (
                    <option key={n} value={n}>
                      {n < 24 ? `${n} hour${n > 1 ? 's' : ''}` : `${n / 24} day${n > 24 ? 's' : ''}`}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-[11.5px] leading-relaxed text-ink-400">
                Every number value of the twin types ticked on the left is kept (speeds, temperatures, levels, fuel…). Text, positions and yes/no values are not. Vision shows the trend when you click a value on a twin’s card; the API serves <span className="font-mono text-ink-300">/v1/objects/&lt;type&gt;/&lt;id&gt;/history/&lt;property&gt;</span>.
              </p>
              <p className="text-[11.5px] leading-relaxed text-ink-500">In this demo the values are kept in the browser that runs Vision and saved every minute, so they survive a reload of that browser, not another computer. A server runtime would keep them in a time-series database.</p>
            </div>
          </Col>
        }
        output={
          <Col label="What it keeps" right={st?.enabled ? 'running in Vision' : 'not running'}>
            <dl className="space-y-1.5 p-3.5 text-[12px]">
              <div className="flex gap-2">
                <dt className="w-36 shrink-0 text-ink-400">With these settings</dt>
                <dd className="text-ink-100">{kept.length ? `${twins} twins, up to ${points.toLocaleString()} values (~${Math.max(1, Math.round((points * 16) / 1e6))} MB)` : 'nothing: tick twin types'}</dd>
              </div>
              {st && (
                <>
                  <div className="flex gap-2">
                    <dt className="w-36 shrink-0 text-ink-400">Kept now</dt>
                    <dd className="text-ink-100">
                      {st.points.toLocaleString()} values of {st.objects} twins
                      {st.oldest ? `, since ${new Date(st.oldest).toLocaleTimeString()}` : ''}
                    </dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="w-36 shrink-0 text-ink-400">Saved</dt>
                    <dd className="text-ink-100">{st.savedAt ? new Date(st.savedAt).toLocaleTimeString() : 'not yet (every minute)'}</dd>
                  </div>
                  {st.error && <p className="text-alarm">{st.error}</p>}
                </>
              )}
              {perProp === MAX_PER_PROP && <p className="text-warn">At most {MAX_PER_PROP.toLocaleString()} values are kept per property: with these settings that covers {Math.round((MAX_PER_PROP * h.everySeconds) / 360) / 10} h, not {h.keepHours} h.</p>}
              {points > 2_000_000 && <p className="text-warn">That is a lot for one browser: keep fewer types, a longer interval or a shorter time.</p>}
              <p className="pt-2 text-[11.5px] text-ink-400">Changes take effect in Vision when you publish.</p>
            </dl>
          </Col>
        }
      />
    </>
  );
}

function WebhookSettings({ w }: { w: WebhookDef }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const report = useStudio((s) => s.report);
  const put = (fn: (x: WebhookDef) => void) => edit((d) => fn(d.integrations!.webhooks.find((x) => x.id === w.id)!));
  const sample = report?.samples.alert;
  const rules = (w.rules ?? []).map((r) => def.rules.find((x) => x.id === r)?.label ?? r);
  const first = w.events[0] ?? 'alert.opened';
  const ruleOne = def.rules.find((r) => r.id === w.rules?.[0]);
  const example = {
    specversion: '1.0',
    id: 'evt-…',
    type: first,
    source: `/workspaces/block-a/objects/${first.startsWith('alert') ? 'alert' : (w.objectTypes?.[0] ?? '<type>')}/…`,
    subject: first.startsWith('alert') ? (ruleOne ? 'RL-…' : (sample?.id ?? 'RL-…')) : '<twin id>',
    time: new Date().toISOString(),
    objectType: first.startsWith('alert') ? 'alert' : w.objectTypes?.[0],
    data: !first.startsWith('alert')
      ? { '…': 'the event’s values' }
      : ruleOne
        ? { alertId: 'RL-…', kind: `rule:${ruleOne.id}`, title: `${ruleOne.label} · <twin>`, detail: ruleOne.message, severity: ruleOne.severity, zone: '…', entityId: '<twin id>', raisedAt: Date.now(), source: `Rule · ${ruleOne.label}`, autoClear: ruleOne.autoClear, status: 'open' }
        : sample
          ? { alertId: sample.id, ...sample.props }
          : { '…': 'the alert’s values' },
  };
  const deliveries = (report?.webhooks?.deliveries ?? []).filter((d) => d.webhookId === w.id).slice(-8).reverse();
  const urlOk = /^https?:\/\/\S+$/.test(w.url);
  return (
    <>
      <div className="flex items-center gap-2 border-b border-ink-800 px-4 py-2">
        <Icon name="link" className="h-4 w-4 text-amber" />
        <input aria-label="Webhook name" value={w.label} onChange={(e) => put((x) => (x.label = e.target.value))} className="min-w-[260px] flex-1 rounded bg-transparent text-[14px] font-semibold outline-none hover:bg-ink-800/60 focus:bg-ink-800" />
        <label className="flex items-center gap-1.5 text-[12px] text-ink-200" title={urlOk ? '' : 'Add a URL first'}>
          <input type="checkbox" disabled={!urlOk} checked={w.enabled} onChange={(e) => put((x) => (x.enabled = e.target.checked))} className="accent-amber" />
          On
        </label>
      </div>
      <Columns
        input={
          <Col label="Sends when">
            <div className="space-y-0.5 p-3.5">
              {EVENT_TYPES.map((e) => (
                <label key={e.type} className="flex items-start gap-2 py-0.5 text-[12px] text-ink-100" title={e.doc}>
                  <input
                    type="checkbox"
                    className="mt-0.5 accent-amber"
                    checked={w.events.includes(e.type as EventType)}
                    onChange={(x) => put((y) => (y.events = x.target.checked ? [...y.events, e.type as EventType] : y.events.filter((z) => z !== e.type)))}
                  />
                  <span>
                    {e.label}
                    <span className="block text-[10.5px] text-ink-500">{e.type}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="border-t border-ink-800 px-3.5 py-2.5 text-[11.5px] text-ink-300">
              <div>Twin types: {(w.objectTypes ?? []).map((t) => def.objectTypes.find((x) => x.id === t)?.label ?? t).join(', ') || 'all'}</div>
              <div>Alerts from: {rules.join(', ') || 'anything (rules, AI, geofences)'}</div>
              <p className="mt-1 text-[11px] text-ink-500">Draw lines from twin types or rules to change these.</p>
            </div>
          </Col>
        }
        settings={
          <Col label="Settings" tone="mid">
            <div className="space-y-3.5 p-3.5">
              <label className="block">
                <span className={lblCls}>URL</span>
                <input className={`field font-mono ${w.url && !urlOk ? '!border-alarm/60' : ''}`} value={w.url} placeholder="https://hooks.example.com/site-alerts" onChange={(e) => put((x) => ((x.url = e.target.value.trim()), !/^https?:\/\/\S+$/.test(x.url) && (x.enabled = false)))} aria-label="URL" />
                {!w.url && <span className="text-[11px] text-ink-500">It stays off until it has a URL.</span>}
                {w.url && !urlOk && <span className="text-[11px] text-alarm">Starts with https:// (or http://)</span>}
              </label>
              <label className="block">
                <span className={lblCls}>At most one event per twin every (seconds)</span>
                <input type="number" min={0} className="field" value={w.throttleSeconds ?? 0} onChange={(e) => put((x) => (x.throttleSeconds = Math.max(0, Number(e.target.value) || 0)))} />
                <span className="text-[11px] text-ink-500">Only “twin changed” events are held back; alerts and level changes always go.</span>
              </label>
              <label className="block">
                <span className={lblCls}>Only when (optional)</span>
                <ExprInput label="Condition" value={w.condition ?? ''} onChange={(v) => put((x) => (x.condition = v || undefined))} placeholder='severity == "critical"' />
              </label>
              <p className="text-[11px] text-ink-500">Signing secret, tests and the delivery log are on the webhook’s page.</p>
            </div>
          </Col>
        }
        output={
          <Col label="What it sends" right={first}>
            <Json value={example} />
            <div className="border-t border-ink-800 px-3.5 py-2.5">
              <div className="mb-1 text-[10.5px] uppercase tracking-[0.1em] text-ink-400">Recent deliveries</div>
              {deliveries.length ? (
                <ul className="space-y-0.5 font-mono text-[10.5px]">
                  {deliveries.map((d, i) => (
                    <li key={i} className={d.ok ? 'text-ink-300' : 'text-alarm'}>
                      {new Date(d.at).toLocaleTimeString()} {d.eventType} {d.subject ?? ''} → {d.ok ? (d.status ?? 'sent') : (d.error ?? d.status)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11.5px] text-ink-400">{w.enabled ? 'None yet.' : 'None: it is off.'}</p>
              )}
            </div>
          </Col>
        }
      />
    </>
  );
}

/**
 * Test a source from here: check the connection, and fetch records now (the
 * pipeline preview runs on them). Sources that only run elsewhere (the demo
 * simulator in Vision, an agent that is not chosen) say so.
 */
function TestBar({ sourceId }: { sourceId: string }) {
  const def = useWorking();
  const setDiscovery = useStudio((x) => x.setDiscovery);
  const fetched = useStudio((x) => x.discoveries[sourceId]);
  const s = def.sources.find((x) => x.id === sourceId)!;
  const agentId = s.runsOn === 'agent' ? s.agentId : undefined;
  const [busy, setBusy] = useState<'test' | 'fetch' | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!canTest(s.connector, s.runsOn, agentId))
    return <span className="ml-auto text-[11px] text-ink-500" title="This source runs where it is installed (the demo simulator runs inside Vision). The records shown are the latest from there.">Tested where it runs · showing Vision’s latest records</span>;
  const go = async (what: 'test' | 'fetch') => {
    setBusy(what);
    setMsg(null);
    try {
      if (what === 'test') {
        const r = await testSource(s.connector, s.settings, agentId);
        setMsg({ ok: r.ok, text: r.message ?? (r.ok ? 'Connected' : 'Failed') });
      } else {
        const d = await discoverSource(s.connector, s.settings, agentId);
        setDiscovery(s.id, d);
        setMsg({ ok: true, text: `Fetched ${d.samples.length} record${d.samples.length === 1 ? '' : 's'} from ${d.streams.length} stream${d.streams.length === 1 ? '' : 's'}` });
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
    setBusy(null);
  };
  return (
    <span className="ml-auto flex items-center gap-1.5">
      {msg && (
        <span className={`max-w-[320px] truncate text-[11.5px] ${msg.ok ? 'text-ok' : 'text-alarm'}`} title={msg.text} role="status">
          {msg.text}
        </span>
      )}
      {!msg && fetched && <span className="text-[11px] text-ink-400">using {fetched.samples.length} fetched records</span>}
      <button disabled={!!busy} onClick={() => go('test')} className="rounded-md border border-ink-700 px-2.5 py-1 text-[12px] text-ink-200 hover:bg-ink-800 disabled:opacity-50">
        {busy === 'test' ? 'Testing…' : 'Test connection'}
      </button>
      <button disabled={!!busy} onClick={() => go('fetch')} className="flex items-center gap-1 rounded-md bg-amber px-2.5 py-1 text-[12px] font-medium text-ink-950 hover:bg-amber/90 disabled:opacity-50">
        <Icon name="play" className="h-3 w-3" /> {busy === 'fetch' ? 'Fetching…' : 'Fetch records'}
      </button>
    </span>
  );
}
