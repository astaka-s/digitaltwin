import { useState } from 'react';
import type { VaClassRule, VaEngineDef } from '@platform/contracts';
import type { VaCounters } from '@platform/runtime';
import { Button, Card, Chip, Dot, Empty } from '../../components/common';
import { NumIn, Select, TextIn } from '../../components/fields';
import { enginesOf } from '../../lib/cameras';
import { useStudio, useWorking } from '../../state/studio';

const OUTPUTS = [
  { value: 'alert', label: 'Open an alert' },
  { value: 'record', label: 'Record only' },
  { value: 'ignore', label: 'Ignore' },
] as const;
const SEVERITIES = [
  { value: 'critical', label: 'Critical' },
  { value: 'warning', label: 'Warning' },
  { value: 'info', label: 'Info' },
] as const;

/**
 * Video-analytics engines: which source stream carries their detections, and
 * what each detection class becomes (alert, record, ignored), above which
 * confidence and how often. The counters show what the rules did to live data.
 */
export function EnginesSection() {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const engines = def.vaEngines ?? [];
  const [selId, setSelId] = useState(engines[0]?.id ?? null);
  const e = engines.find((x) => x.id === selId) ?? engines[0];

  const add = () => {
    const src = def.sources.find((s) => !def.vaEngines?.some((x) => x.source === s.id) && s.streams.length) ?? def.sources[0];
    let id = 'ai-engine';
    while (engines.some((x) => x.id === id)) id += '-2';
    edit((d) =>
      enginesOf(d).push({
        id,
        label: 'New AI engine',
        source: src?.id ?? '',
        stream: src?.streams[0]?.id ?? '',
        fields: { camera: 'camera', class: 'class', confidence: 'confidence', box: 'box', time: 'ts' },
        classes: [],
        enabled: true,
      }),
    );
    setSelId(id);
  };

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-[12.5px] leading-relaxed text-ink-300">
        An AI engine (on an edge box, a video management system or a cloud service) sends a record for each thing it sees. Here you decide what each kind of detection becomes, and how sure the engine must be. Raise a threshold
        when a class gives false alarms; use masks on a camera for one troublesome spot.
      </p>
      <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <Card title="Engines" icon="cctv" right={<Button kind="ghost" icon="plus" title="New AI engine" onClick={add} />}>
          <ul className="p-1.5">
            {engines.map((x) => (
              <li key={x.id}>
                <button onClick={() => setSelId(x.id)} className={`w-full rounded-md px-2.5 py-1.5 text-left text-[12px] ${x.id === e?.id ? 'bg-ink-700/80' : 'hover:bg-ink-800'}`}>
                  <div className="flex items-center gap-2">
                    <Dot tone={x.enabled ? 'ok' : 'off'} />
                    {x.label}
                  </div>
                  <div className="pl-3.5 text-[10.5px] text-ink-400">{x.classes.length} classes · {def.sources.find((s) => s.id === x.source)?.label ?? x.source}</div>
                </button>
              </li>
            ))}
          </ul>
        </Card>
        {e ? <EngineEditor key={e.id} e={e} /> : <Empty icon="cctv" title="No AI engine yet" />}
      </div>
    </div>
  );
}

function EngineEditor({ e }: { e: VaEngineDef }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const report = useStudio((s) => s.report);
  const set = (fn: (x: VaEngineDef) => void) => edit((d) => fn(enginesOf(d).find((x) => x.id === e.id)!));
  const setRule = (i: number, fn: (r: VaClassRule) => void) => set((x) => fn(x.classes[i]));
  const src = def.sources.find((s) => s.id === e.source);
  const stream = src?.streams.find((s) => s.id === e.stream);
  const fieldOpts = (stream?.fields ?? []).map((f) => ({ value: f.path, label: f.path }));
  const st = report?.video?.stats[e.id];
  const cams = def.cameras ?? [];
  const unknown = Object.entries(st?.byClass ?? {}).filter(([c, k]) => k.unknownClass > 0 && !e.classes.some((r) => r.class === c));

  return (
    <div className="min-w-0 space-y-4">
      <Card
        title={<input aria-label="Engine name" className="rounded bg-transparent outline-none hover:bg-ink-800 focus:bg-ink-800" value={e.label} onChange={(x) => set((y) => (y.label = x.target.value))} />}
        icon="cctv"
        right={
          <span className="flex items-center gap-1.5">
            <label className="flex items-center gap-1 text-[11.5px] text-ink-300">
              <input type="checkbox" checked={e.enabled} onChange={(x) => set((y) => (y.enabled = x.target.checked))} /> on
            </label>
            <Button kind="ghost" icon="trash" title="Delete engine" onClick={() => edit((d) => (d.vaEngines = enginesOf(d).filter((x) => x.id !== e.id)))} />
          </span>
        }
      >
        <div className="grid gap-3 p-3.5 text-[12px] md:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-ink-200">Detections arrive from</span>
            <div className="flex gap-1.5">
              <Select label="Engine source" value={e.source} options={def.sources.map((s) => ({ value: s.id, label: s.label }))} onChange={(v) => set((x) => ((x.source = v), (x.stream = def.sources.find((s) => s.id === v)?.streams[0]?.id ?? '')))} />
              <Select label="Engine stream" value={e.stream} options={(src?.streams ?? []).map((s) => ({ value: s.id, label: s.label }))} onChange={(v) => set((x) => (x.stream = v))} />
            </div>
          </label>
          <div>
            <span className="mb-1 block text-ink-200">Fields in each record</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(['camera', 'class', 'confidence', 'box', 'time', 'track'] as const).map((k) => (
                <label key={k} className="block">
                  <span className="block text-[10.5px] text-ink-400">{k === 'box' ? 'box (x, y, w, h)' : k}</span>
                  {fieldOpts.length ? (
                    <Select label={`Field for ${k}`} value={e.fields[k]} options={fieldOpts} onChange={(v) => set((x) => (x.fields[k] = v))} />
                  ) : (
                    <TextIn label={`Field for ${k}`} mono value={e.fields[k]} onChange={(v) => set((x) => (x.fields[k] = v))} />
                  )}
                </label>
              ))}
            </div>
          </div>
        </div>
        {st && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-ink-800 px-3.5 py-2 text-[11.5px] text-ink-300">
            <span>Since {new Date(st.since).toLocaleTimeString()}:</span>
            <span>{st.total.received} received</span>
            <span className="text-alarm">{st.total.alerts} alerts</span>
            <span className="text-cctv">{st.total.records} recorded</span>
            <span>{st.total.belowThreshold} below threshold</span>
            <span>{st.total.masked} masked</span>
            <span>{st.total.cooldown} in cooldown</span>
            {st.total.unknownCamera > 0 && <span className="text-warn">{st.total.unknownCamera} from unknown cameras</span>}
          </div>
        )}
      </Card>

      <Card title="Detection classes" icon="layers" right={<Button kind="outline" icon="plus" onClick={() => set((x) => x.classes.push({ class: 'new-class', label: 'New class', output: 'record', severity: 'info', minConfidence: 0.6 }))}>Add class</Button>}>
        {unknown.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-ink-800 bg-warn/[0.06] px-3.5 py-2 text-[12px]">
            <span className="text-warn">The engine sends classes with no rule (dropped):</span>
            {unknown.map(([c, k]) => (
              <button
                key={c}
                className="rounded border border-warn/40 px-1.5 py-0.5 text-[11px] hover:bg-warn/10"
                onClick={() => set((x) => x.classes.push({ class: c, label: c.replace(/[-_]/g, ' ').replace(/^./, (m) => m.toUpperCase()), output: 'record', severity: 'info', minConfidence: 0.6 }))}
              >
                + {c} ({k.unknownClass})
              </button>
            ))}
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="text-left text-[10.5px] uppercase tracking-[0.08em] text-ink-400">
                <th className="px-3 py-2 font-normal">Class</th>
                <th className="px-2 py-2 font-normal">Shown as</th>
                <th className="px-2 py-2 font-normal">Becomes</th>
                <th className="px-2 py-2 font-normal">Severity</th>
                <th className="px-2 py-2 font-normal">Min confidence</th>
                <th className="px-2 py-2 font-normal">Cooldown</th>
                <th className="px-2 py-2 font-normal">Live: in → kept</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-800">
              {e.classes.map((r, i) => {
                const k = st?.byClass[r.class];
                return (
                  <tr key={i}>
                    <td className="px-3 py-1.5">
                      <TextIn label="Class id" mono className="!w-[120px]" value={r.class} onChange={(v) => setRule(i, (x) => (x.class = v.trim()))} />
                    </td>
                    <td className="px-2 py-1.5">
                      <TextIn label="Class label" className="!w-[160px]" value={r.label} onChange={(v) => setRule(i, (x) => (x.label = v))} />
                    </td>
                    <td className="px-2 py-1.5">
                      <Select label={`${r.class} becomes`} value={r.output} options={OUTPUTS} onChange={(v) => setRule(i, (x) => (x.output = v))} />
                    </td>
                    <td className="px-2 py-1.5">{r.output === 'alert' ? <Select label={`${r.class} severity`} value={r.severity} options={SEVERITIES} onChange={(v) => setRule(i, (x) => (x.severity = v))} /> : <span className="text-ink-500">—</span>}</td>
                    <td className="px-2 py-1.5">
                      <div className="flex items-center gap-1.5">
                        <input
                          aria-label={`${r.class} minimum confidence`}
                          type="range"
                          min={0}
                          max={1}
                          step={0.01}
                          value={r.minConfidence}
                          disabled={r.output === 'ignore'}
                          onChange={(x) => setRule(i, (y) => (y.minConfidence = Number(x.target.value)))}
                          className="w-[90px] accent-amber"
                        />
                        <span className="w-[34px] font-mono tabular">{Math.round(r.minConfidence * 100)}%</span>
                      </div>
                    </td>
                    <td className="px-2 py-1.5">
                      {r.output === 'alert' ? (
                        <div className="flex items-center gap-1">
                          <NumIn label={`${r.class} cooldown`} className="!w-[60px]" value={r.cooldownSeconds} placeholder="0" onChange={(v) => setRule(i, (x) => (x.cooldownSeconds = v))} />
                          <span className="text-ink-400">s</span>
                        </div>
                      ) : (
                        <span className="text-ink-500">—</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 font-mono text-[11px] text-ink-300">{k ? <Counts k={k} /> : '—'}</td>
                    <td className="px-2 py-1.5">
                      <Button kind="ghost" icon="trash" title="Remove class" onClick={() => set((x) => x.classes.splice(i, 1))} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Per-camera thresholds" icon="cctv" right={<Button kind="outline" icon="plus" disabled={!cams.length} onClick={() => set((x) => (x.overrides ??= []).push({ camera: cams[0].id, minConfidence: 0.8 }))}>Add</Button>}>
        <div className="p-3.5 text-[12px]">
          <p className="mb-2 text-ink-400">For a camera that sees more glare, dust or distance than the others. Applies instead of the class threshold.</p>
          {(e.overrides ?? []).map((o, i) => (
            <div key={i} className="mb-1.5 flex flex-wrap items-center gap-1.5">
              <Select label="Override camera" className="!w-[260px]" value={o.camera} options={cams.map((c) => ({ value: c.id, label: `${c.id} · ${c.label}` }))} onChange={(v) => set((x) => (x.overrides![i].camera = v))} />
              <Select
                label="Override class"
                className="!w-[200px]"
                value={o.class ?? '*'}
                options={[{ value: '*', label: 'every class' }, ...e.classes.map((r) => ({ value: r.class, label: r.label }))]}
                onChange={(v) => set((x) => (x.overrides![i].class = v === '*' ? undefined : v))}
              />
              <span className="text-ink-400">needs at least</span>
              <NumIn label="Override minimum confidence" className="!w-[64px]" value={o.minConfidence} onChange={(v) => v !== undefined && set((x) => (x.overrides![i].minConfidence = Math.min(1, Math.max(0, v))))} />
              <Button kind="ghost" icon="trash" title="Remove threshold" onClick={() => set((x) => x.overrides!.splice(i, 1))} />
            </div>
          ))}
          {!e.overrides?.length && <p className="text-ink-500">None.</p>}
        </div>
      </Card>
    </div>
  );
}

function Counts({ k }: { k: VaCounters }) {
  const kept = k.alerts + k.records;
  const lost = [k.belowThreshold && `${k.belowThreshold} low`, k.masked && `${k.masked} masked`, k.ignored && `${k.ignored} ignored`].filter(Boolean).join(' · ');
  return (
    <span title={lost}>
      {k.received} → {kept}
      {k.alerts > 0 && (
        <span className="ml-1">
          <Chip tone="alarm">{k.alerts} alerts</Chip>
        </span>
      )}
      {lost && <span className="ml-1 text-ink-500">({lost})</span>}
    </span>
  );
}
