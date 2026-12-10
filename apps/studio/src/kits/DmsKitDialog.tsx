import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ConnectionTest, Discovery, RuleDef } from '@platform/contracts';
import { Icon } from '@platform/ui';
import { applyDmsKit, dmsKitBlocked, dmsSource, DMS_EXAMPLES, DMS_PROPERTIES, DMS_RULES, DMS_STREAMS, OPERATOR_TYPE_DEF, type DmsFeedKind, type DmsKitOptions } from '@platform/connectors';
import { Button, Chip, sampleText } from '../components/common';
import { SchemaForm } from '../components/SchemaForm';
import { consoleUrl, StagePills } from '../components/Journey';
import { check } from '../lib/check';
import { discoverSource, manifestOf, testSource } from '../lib/sources';
import { isLive, useStudio, useWorking } from '../state/studio';

/**
 * Driver behaviour monitoring, set up in one pass: where the data comes from,
 * what it adds to the ontology, how records become object values, which rules
 * raise alerts, then publish and watch it arrive. Each step says what it will
 * add; nothing changes until "Add to draft".
 */

const STEPS = ['Source', 'Ontology', 'Pipeline', 'Rules', 'Review', 'Live'] as const;
type Step = (typeof STEPS)[number];

const FEEDS: { id: DmsFeedKind; label: string; sub: string; note?: string }[] = [
  { id: 'demo', label: 'Demo feed', sub: 'Simulated in-cab units on the twin’s fleet, with realistic events, faults and false alarms. Same messages as the real gateway.' },
  { id: 'mqtt', label: 'MQTT gateway', sub: 'The in-cab units (or the vendor’s broker) publish JSON to topics on a broker the site runs.' },
  { id: 'webhook', label: 'Vendor cloud webhook', sub: 'The vendor’s cloud posts each message to the platform.', note: 'Runs on the platform server; in this browser demo it shows as not available.' },
];

const SEVERITY: RuleDef['severity'][] = ['critical', 'warning', 'info'];

export function DmsKitDialog({ onClose }: { onClose: () => void }) {
  const working = useWorking();
  const edit = useStudio((s) => s.edit);
  const publish = useStudio((s) => s.publish);
  const notify = useStudio((s) => s.notify);
  const select = useStudio((s) => s.select);
  const existing = working.sources.find((s) => s.id.startsWith('driver-monitoring'));
  const [step, setStep] = useState<Step>(existing ? 'Live' : 'Source');
  const [published, setPublished] = useState<number | null>(null);
  const vehicleTypes = working.objectTypes.filter((t) => t.interfaces?.includes('vehicle') || ['excavator', 'wheel-loader', 'dozer', 'grader'].includes(t.id));
  const [opts, setOpts] = useState<DmsKitOptions>({
    feed: 'demo',
    settings: {},
    objectTypes: vehicleTypes.map((t) => t.id),
    minConfidence: 0.6,
    rules: Object.fromEntries(DMS_RULES.map((r) => [r.id, { enabled: r.enabled, severity: r.severity }])),
  });
  const set = (p: Partial<DmsKitOptions>) => setOpts((o) => ({ ...o, ...p }));

  const preview = useMemo(() => applyDmsKit(working, opts), [working, opts]);
  const blocked = dmsKitBlocked(working, opts);
  const problems = useMemo(() => check(preview.def).filter((i) => i.level === 'error'), [preview]);
  const i = STEPS.indexOf(step);

  const addToDraft = (andPublish: boolean) => {
    edit((d) => Object.assign(d, applyDmsKit(d, opts).def));
    if (andPublish) {
      const v = publish('Driver behaviour monitoring: in-cab cameras and engine data');
      setPublished(v.version);
      notify(`Version ${v.version} is live: driver monitoring starts in open Consoles.`);
      setStep('Live');
    } else {
      notify('Driver monitoring added to the draft. Review and publish when ready.');
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink-950/70 pt-[4vh] backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label="Add driver monitoring" className="panel flex h-[88vh] w-[980px] max-w-[96vw] flex-col rounded-xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-3 border-b border-ink-700 px-4 py-3">
          <div className="grid h-8 w-8 place-items-center rounded-md bg-amber/15 text-amber">
            <Icon name="eye" className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-[14px] font-semibold">Driver behaviour monitoring</h2>
            <p className="text-[11.5px] text-ink-400">In-cab cameras (drowsiness, microsleep, phone, smoking, seatbelt) and engine data (OBD-II / J1939) for trucks and machines, with operators and alerts.</p>
          </div>
          <button onClick={onClose} className="ml-auto self-start text-ink-400 hover:text-ink-100" aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="grid min-h-0 flex-1 grid-cols-[190px_1fr]">
          <nav className="border-r border-ink-800 p-2" aria-label="Steps">
            <ol className="space-y-0.5">
              {STEPS.map((s, n) => {
                const reachable = published !== null ? s === 'Live' : n <= i || (!blocked && n < 5) || (s === 'Live' && !!existing);
                return (
                  <li key={s}>
                    <button
                      onClick={() => reachable && setStep(s)}
                      disabled={!reachable}
                      aria-current={s === step ? 'step' : undefined}
                      className={`flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[12.5px] transition ${s === step ? 'bg-ink-800 text-ink-100' : 'text-ink-300 hover:bg-ink-850 disabled:opacity-40'}`}
                    >
                      <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[10.5px] ${n < i || (published !== null && s !== 'Live') ? 'border-ok/50 bg-ok/15 text-ok' : s === step ? 'border-amber text-amber' : 'border-ink-600 text-ink-500'}`}>
                        {n < i || (published !== null && s !== 'Live') ? <Icon name="check" className="h-3 w-3" /> : n + 1}
                      </span>
                      {s === 'Review' ? 'Review & publish' : s}
                    </button>
                  </li>
                );
              })}
            </ol>
            <p className="mt-3 px-2.5 text-[11px] leading-relaxed text-ink-400">Each step shows what it adds. Nothing changes until you add it to the draft; everything stays editable in its own tab after.</p>
          </nav>
          <div className="min-h-0 overflow-y-auto p-4 scroll-thin">
            {step === 'Source' && <SourceStep opts={opts} set={set} />}
            {step === 'Ontology' && <OntologyStep opts={opts} set={set} types={vehicleTypes} />}
            {step === 'Pipeline' && <PipelineStep opts={opts} set={set} />}
            {step === 'Rules' && <RulesStep opts={opts} set={set} />}
            {step === 'Review' && (
              <section>
                <H title="What will be added" sub="As one set of changes to the draft. Publish to start it in the Console." />
                <ul className="mb-4 space-y-1.5">
                  {preview.changes.map((c) => (
                    <li key={c} className="flex items-start gap-2 text-[12.5px]">
                      <Icon name="plus" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok" />
                      {c}
                    </li>
                  ))}
                </ul>
                {blocked && <Note tone="alarm">{blocked}</Note>}
                {problems.length > 0 && (
                  <Note tone="alarm">
                    {problems.length} problem{problems.length === 1 ? '' : 's'} in the draft would stop publishing: {problems.slice(0, 3).map((p) => p.message).join(' · ')}
                  </Note>
                )}
                {opts.feed === 'mqtt' && !String(opts.settings?.url ?? '') && <Note tone="warn">No broker address yet: the source is added, and shows as not connected until you enter one under Sources.</Note>}
                {existing && <Note tone="info">Driver monitoring is already set up; this updates it to the choices above.</Note>}
              </section>
            )}
            {step === 'Live' && <LiveStep version={published} onDone={onClose} openSource={() => (onClose(), select({ kind: 'source', id: existing?.id ?? preview.sourceId }, 'sources'))} />}
          </div>
        </div>
        <footer className="flex items-center gap-2 border-t border-ink-700 px-4 py-3">
          {step !== 'Live' && i > 0 && (
            <Button kind="outline" onClick={() => setStep(STEPS[i - 1])}>
              Back
            </Button>
          )}
          <span className="ml-auto text-[11.5px] text-ink-400">{step === 'Live' ? '' : blocked ?? `Step ${i + 1} of 6`}</span>
          {step === 'Review' ? (
            <>
              <Button kind="outline" disabled={!!blocked} onClick={() => addToDraft(false)}>
                Add to draft
              </Button>
              <Button kind="primary" icon="check" disabled={!!blocked || problems.length > 0} onClick={() => addToDraft(true)}>
                Add and publish
              </Button>
            </>
          ) : step === 'Live' ? (
            <Button kind="primary" onClick={onClose}>
              Done
            </Button>
          ) : (
            <Button kind="primary" disabled={!!blocked && i >= 1} onClick={() => setStep(STEPS[i + 1])}>
              Next: {STEPS[i + 1] === 'Review' ? 'Review' : STEPS[i + 1]}
            </Button>
          )}
        </footer>
      </div>
    </div>
  );
}

function H({ title, sub }: { title: string; sub?: ReactNode }) {
  return (
    <div className="mb-3">
      <h3 className="text-[14px] font-semibold">{title}</h3>
      {sub && <p className="mt-0.5 text-[12px] text-ink-400">{sub}</p>}
    </div>
  );
}

function Note({ tone, children }: { tone: 'alarm' | 'warn' | 'info'; children: ReactNode }) {
  const c = tone === 'alarm' ? 'border-alarm/35 bg-alarm/5' : tone === 'warn' ? 'border-warn/35 bg-warn/5' : 'border-cctv/30 bg-cctv/5';
  return <div className={`mb-3 rounded-lg border px-3 py-2 text-[12px] ${c}`}>{children}</div>;
}

type StepProps = { opts: DmsKitOptions; set: (p: Partial<DmsKitOptions>) => void };

function SourceStep({ opts, set }: StepProps) {
  const src = dmsSource('driver-monitoring', opts);
  const m = manifestOf(src.connector);
  const [test, setTest] = useState<ConnectionTest | null>(null);
  const [found, setFound] = useState<Discovery | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<string>('dms-state');
  useEffect(() => {
    setTest(null);
    setFound(null);
  }, [opts.feed]);
  const run = async () => {
    setBusy(true);
    const t = await testSource(src.connector, src.settings);
    setTest(t);
    if (t.ok && src.connector !== 'mqtt') setFound(await discoverSource(src.connector, src.settings).catch(() => null));
    setBusy(false);
  };
  const sample = found?.samples.find((e) => e.type === shown);
  return (
    <section>
      <H title="Where the data comes from" sub="One source with four streams: driver state, events, engine data and the roster." />
      <div className="mb-4 grid grid-cols-3 gap-2">
        {FEEDS.map((f) => (
          <button
            key={f.id}
            onClick={() => set({ feed: f.id, settings: {} })}
            aria-pressed={opts.feed === f.id}
            className={`rounded-lg border px-3 py-2.5 text-left transition ${opts.feed === f.id ? 'border-amber/60 bg-amber/[0.07]' : 'border-ink-700 hover:border-ink-500'}`}
          >
            <div className="text-[12.5px] font-medium">{f.label}</div>
            <div className="mt-0.5 text-[11.5px] leading-snug text-ink-400">{f.sub}</div>
            {f.note && <div className="mt-1 text-[11px] text-warn">{f.note}</div>}
          </button>
        ))}
      </div>
      {opts.feed === 'mqtt' && m && (
        <div className="mb-3 max-w-xl">
          <SchemaForm manifest={m} value={{ ...src.settings }} onChange={(v) => set({ settings: v })} secretPrefix="driver-monitoring" />
          <p className="mt-1 text-[11px] text-ink-400">Keep the four topics so each becomes the stream the mappings read, or rename the streams after. The vehicle id comes from the vehicleId field of each message.</p>
        </div>
      )}
      <div className="mb-3 flex items-center gap-2">
        <Button kind="outline" icon="bolt" onClick={run} disabled={busy || opts.feed === 'webhook'}>
          {busy ? 'Testing…' : opts.feed === 'demo' ? 'Test and preview' : 'Test connection'}
        </Button>
        {test && (
          <span className={`text-[12px] ${test.ok ? 'text-ok' : 'text-alarm'}`}>
            <Icon name={test.ok ? 'check' : 'warning'} className="mr-1 inline h-3.5 w-3.5" />
            {test.message}
          </span>
        )}
      </div>
      <div className="rounded-lg border border-ink-700">
        <div className="flex gap-0.5 border-b border-ink-700 px-2 pt-1.5">
          {DMS_STREAMS.map((s) => (
            <button key={s.id} onClick={() => setShown(s.id)} className={`border-b-2 px-2 pb-1.5 text-[11.5px] ${shown === s.id ? 'border-amber text-ink-100' : 'border-transparent text-ink-400 hover:text-ink-200'}`}>
              {s.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-[1fr_1fr] gap-3 p-3">
          <div>
            <div className="mb-1 text-[10.5px] uppercase tracking-[0.12em] text-ink-400">Fields</div>
            <p className="mb-1.5 text-[11.5px] text-ink-300">{DMS_STREAMS.find((s) => s.id === shown)!.description}</p>
            <table className="w-full text-[11.5px]">
              <tbody>
                {DMS_STREAMS.find((s) => s.id === shown)!.fields.map((f) => (
                  <tr key={f.path} className="border-b border-ink-800/80 last:border-0">
                    <td className="py-1 font-mono">{f.path}</td>
                    <td className="px-2 text-ink-400">
                      {f.type}
                      {f.unit ? ` · ${f.unit}` : ''}
                    </td>
                    <td className="tabular text-right font-mono text-[11px] text-ink-200">{sample ? sampleText((sample.data as Record<string, unknown>)[f.path]) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <div className="mb-1 text-[10.5px] uppercase tracking-[0.12em] text-ink-400">{sample ? 'Preview from the feed' : 'What a gateway sends'}</div>
            <pre className="max-h-[300px] overflow-auto rounded-md bg-ink-950/70 p-2 font-mono text-[11px] leading-relaxed text-ink-200 scroll-thin">{JSON.stringify(sample?.data ?? DMS_EXAMPLES[shown], null, 2)}</pre>
          </div>
        </div>
      </div>
    </section>
  );
}

function OntologyStep({ opts, set, types }: StepProps & { types: { id: string; label: string; plural: string }[] }) {
  return (
    <section>
      <H title="What it adds to the ontology" sub="The in-cab properties go on the vehicle types you choose, through the “In-cab monitoring” interface. Drivers become Operator objects linked to their vehicle." />
      <div className="mb-4">
        <div className="mb-1.5 text-[11px] text-ink-400">Vehicles and machines with an in-cab unit</div>
        <div className="flex flex-wrap gap-1.5">
          {types.map((t) => {
            const on = opts.objectTypes.includes(t.id);
            return (
              <label key={t.id} className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] ${on ? 'border-amber/50 bg-amber/[0.07]' : 'border-ink-700'}`}>
                <input type="checkbox" checked={on} onChange={(e) => set({ objectTypes: e.target.checked ? [...opts.objectTypes, t.id] : opts.objectTypes.filter((x) => x !== t.id) })} className="accent-amber" />
                {t.plural}
              </label>
            );
          })}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {DMS_PROPERTIES.map((g) => (
          <div key={g.group} className="rounded-lg border border-ink-700 p-3">
            <div className="mb-2 text-[12px] font-medium">{g.group}</div>
            <ul className="space-y-1 text-[11.5px]">
              {g.props.map((p) => (
                <li key={p.id} className="flex items-center gap-2">
                  <span className="flex-1">{p.label}</span>
                  <span className="text-ink-400">{p.unit ?? p.type}</span>
                  {p.thresholds && <Chip tone="warn">{`${p.thresholds.direction === 'below' ? '<' : '≥'} ${p.thresholds.alarm}`}</Chip>}
                  {p.cardOrder !== undefined && <Chip tone="info">on card</Chip>}
                </li>
              ))}
            </ul>
          </div>
        ))}
        <div className="col-span-2 rounded-lg border border-ink-700 p-3">
          <div className="mb-1 flex items-center gap-2 text-[12px] font-medium">
            <Icon name="user" className="h-3.5 w-3.5 text-amber" /> New object type: {OPERATOR_TYPE_DEF.label}
            <Chip>vehicle → Driven by → operator</Chip>
          </div>
          <p className="mb-2 text-[11.5px] text-ink-400">{OPERATOR_TYPE_DEF.description}</p>
          <div className="flex flex-wrap gap-1">
            {OPERATOR_TYPE_DEF.properties.filter((p) => p.id !== 'crewLabel').map((p) => (
              <Chip key={p.id}>{p.label}</Chip>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function PipelineStep({ opts, set }: StepProps) {
  const def = applyDmsKit(useWorking(), opts).def;
  const maps = def.mappings.filter((m) => m.source.startsWith('driver-monitoring'));
  const label = (t: string) => def.objectTypes.find((x) => x.id === t)?.label ?? def.interfaces.find((x) => x.id === t)?.label ?? t;
  return (
    <section>
      <H title="How records become values" sub="Four pipelines. Messages about a vehicle update that vehicle (matched by vehicleId); roster messages create and update operators." />
      <div className="mb-4 flex items-center gap-3 rounded-lg border border-ink-700 px-3 py-2.5 text-[12px]">
        <span className="w-[220px]">Drop camera events under</span>
        <input type="range" min={0.3} max={0.95} step={0.05} value={opts.minConfidence ?? 0.6} onChange={(e) => set({ minConfidence: Number(e.target.value) })} className="flex-1 accent-amber" aria-label="Minimum confidence" />
        <span className="tabular w-12 text-right font-mono">{Math.round((opts.minConfidence ?? 0.6) * 100)}%</span>
        <span className="w-[260px] text-[11px] text-ink-400">Lower keeps more events and more false alarms.</span>
      </div>
      <ul className="space-y-2">
        {maps.map((m) => (
          <li key={m.id} className="rounded-lg border border-ink-700 p-3">
            <div className="mb-1.5 flex items-center gap-2 text-[12.5px]">
              <span className="w-[170px] shrink-0 font-medium">{m.label}</span>
              <span className="font-mono text-[11.5px] text-ink-400">{m.stream}</span>
              <Icon name="arrow" className="h-3.5 w-3.5 text-ink-500" />
              <span className="font-medium">{label(m.objectType)}</span>
              <Chip>{m.mode === 'patch' ? `updates, by ${('path' in m.key && m.key.path) || 'subject'}` : `creates, by ${('path' in m.key && m.key.path) || 'subject'}`}</Chip>
            </div>
            <div className="flex flex-wrap gap-1 text-[11px]">
              {m.fields.map((f) => (
                <span key={f.property} className="rounded bg-ink-800 px-1.5 py-0.5">
                  <span className="font-mono text-ink-400">{f.path}</span> → {f.property}
                </span>
              ))}
            </div>
            {(m.computed?.length || m.checks?.length) && (
              <div className="mt-1.5 space-y-0.5 text-[11px] text-ink-300">
                {m.computed?.map((c) => (
                  <div key={c.path}>
                    Calculated <span className="font-mono">{c.path}</span> = <span className="font-mono text-ink-400">{c.expr}</span>
                  </div>
                ))}
                {m.checks?.map((c) => (
                  <div key={c.id}>
                    Check: {c.label} → <span className="text-warn">{c.onFail === 'drop' ? 'drop the record' : c.onFail === 'skip-field' ? 'skip the value' : 'flag it'}</span>
                  </div>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function RulesStep({ opts, set }: StepProps) {
  const rules = opts.rules ?? {};
  const put = (id: string, p: Partial<{ enabled: boolean; severity: RuleDef['severity'] }>) => set({ rules: { ...rules, [id]: { ...rules[id], ...p } as { enabled: boolean; severity: RuleDef['severity'] } } });
  return (
    <section>
      <H title="When to raise an alert" sub="Each rule watches every in-cab vehicle (or operator). It opens an alert in the Console’s feed when its condition holds, and clears it when the condition ends." />
      <table className="w-full text-[12px]">
        <thead>
          <tr className="border-b border-ink-700 text-left text-[10.5px] uppercase tracking-[0.1em] text-ink-400">
            <th className="w-8 py-1.5" />
            <th className="font-medium">Rule</th>
            <th className="font-medium">When</th>
            <th className="w-[60px] font-medium">Lasting</th>
            <th className="w-[110px] font-medium">Severity</th>
          </tr>
        </thead>
        <tbody>
          {DMS_RULES.map((r) => {
            const st = rules[r.id] ?? { enabled: r.enabled, severity: r.severity };
            return (
              <tr key={r.id} className={`border-b border-ink-800 ${st.enabled ? '' : 'opacity-50'}`}>
                <td className="py-1.5">
                  <input type="checkbox" checked={st.enabled} onChange={(e) => put(r.id, { enabled: e.target.checked })} className="accent-amber" aria-label={`Use rule ${r.label}`} />
                </td>
                <td className="pr-2">{r.label}</td>
                <td className="pr-2 font-mono text-[11px] text-ink-300">{r.when}</td>
                <td className="text-ink-300">{r.forSeconds ? `${r.forSeconds} s` : 'at once'}</td>
                <td>
                  <select value={st.severity} onChange={(e) => put(r.id, { severity: e.target.value as RuleDef['severity'] })} className="field py-0.5 text-[11.5px]" aria-label={`Severity of ${r.label}`}>
                    {SEVERITY.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-[11.5px] text-ink-400">Rules stay editable under Outputs › Alert rules. A condition that lasts opens one alert, even if someone closes it, until it ends.</p>
    </section>
  );
}

function LiveStep({ version, openSource }: { version: number | null; onDone: () => void; openSource: () => void }) {
  const report = useStudio((s) => s.report);
  const pub = useStudio((s) => s.published);
  const def = pub.definition;
  const live = isLive(report);
  const src = def.sources.find((s) => s.id.startsWith('driver-monitoring'));
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  if (!src)
    return (
      <section>
        <H title="Not published yet" sub="Driver monitoring is in the draft. Publish it to start it." />
      </section>
    );
  const running = live && report!.definitionVersion === pub.version;
  const maps = def.mappings.filter((m) => m.source === src.id);
  const stat = (id: string) => report?.pipelines?.[id];
  const ruleStats = Object.entries(report?.rules ?? {}).filter(([id]) => DMS_RULES.some((r) => r.id === id));
  const opened = ruleStats.reduce((n, [, s]) => n + s.opened, 0);
  const vehicle = (['haul-truck', 'coal-tipper', 'excavator'] as const).map((t) => report?.samples[t]).find((s) => s && s.props.driverState !== undefined);
  const checks: { ok: boolean; label: string; note: string }[] = [
    { ok: running, label: 'The Console runs this version', note: running ? `v${pub.version}` : live ? `loading v${pub.version}…` : 'Open the Console: the feed starts there' },
    ...maps.map((m) => {
      const s = stat(m.id);
      return {
        ok: !!s && s.written > 0,
        label: m.label ?? m.stream,
        note: s ? `${s.in.toLocaleString()} in · ${s.written.toLocaleString()} written${s.dropped ? ` · ${s.dropped} dropped by checks` : ''}${Object.values(s.checks).some((c) => c.failed) ? ` · ${Object.values(s.checks).reduce((n, c) => n + c.failed, 0)} failed a check` : ''}` : 'no records yet',
      };
    }),
    { ok: (report?.counts.operator ?? 0) > 0, label: 'Operators', note: `${report?.counts.operator ?? 0} on shift` },
    { ok: opened > 0, label: 'Rules', note: opened ? ruleStats.filter(([, s]) => s.opened).map(([id, s]) => `${DMS_RULES.find((r) => r.id === id)!.label} ${s.opened}`).join(' · ') : `${ruleStats.length} watching; no alert yet` },
  ];
  return (
    <section>
      <H title={version ? `Version ${version} is published` : 'Driver monitoring'} sub="Checked against what the running Console reports, every second." />
      <div className="mb-4">
        <StagePills src={src} />
      </div>
      <ul className="mb-4 divide-y divide-ink-800 rounded-lg border border-ink-700">
        {checks.map((c) => (
          <li key={c.label} className="flex items-center gap-3 px-3 py-2 text-[12.5px]">
            <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${c.ok ? 'border-ok/50 bg-ok/15 text-ok' : 'border-ink-600 text-ink-500'}`}>{c.ok ? <Icon name="check" className="h-3 w-3" /> : <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink-500" />}</span>
            <span className="w-[220px] shrink-0">{c.label}</span>
            <span className="min-w-0 truncate text-[11.5px] text-ink-400">{c.note}</span>
          </li>
        ))}
      </ul>
      {vehicle && (
        <div className="mb-4 rounded-lg border border-ink-700 p-3 text-[12px]">
          <div className="mb-1 text-[11px] text-ink-400">Latest vehicle with in-cab data</div>
          <span className="font-mono">{vehicle.id}</span> · {String(vehicle.props.driverName ?? '')} · {String(vehicle.props.driverState ?? '')} · coolant {String(vehicle.props.coolantTemp ?? '—')} °C · {String(vehicle.props.dtcCodes ?? '')}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <a href={consoleUrl(vehicle?.id)} target="twin-console" className="inline-flex items-center gap-1.5 rounded-md bg-amber px-3 py-1.5 text-[12px] font-medium text-ink-950 hover:bg-amber/90">
          {vehicle ? `See ${vehicle.id} in the Console` : 'Open the Console'} <Icon name="external" className="h-3.5 w-3.5" />
        </a>
        <a href="../?panel=drivers" target="twin-console" className="inline-flex items-center gap-1.5 rounded-md border border-ink-600 px-3 py-1.5 text-[12px] text-ink-100 hover:bg-ink-800">
          Open the Drivers panel <Icon name="external" className="h-3.5 w-3.5" />
        </a>
        <Button kind="ghost" onClick={openSource}>
          Open the source in Studio
        </Button>
      </div>
    </section>
  );
}
