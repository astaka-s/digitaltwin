import { Fragment, useEffect, useMemo, useState } from 'react';
import type { Level, OperationsDef } from '@platform/contracts';
import { watchObjects } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { Button, Chip, Dot, Empty } from '../components/common';
import { consoleUrl } from '../components/Journey';
import { describeOperations, type FigureView, type FlowView, type StageView } from '../lib/operations';
import { isLive, useStudio, useWorking, WORKSPACE } from '../state/studio';
import { fmt } from '../lib/asset';
import { AddStage, FlowEditor, StageEditor, type Change } from '../components/OperationsEditor';
import { EMPTY } from '../lib/operationsEdit';

/**
 * Atlas › Operations: how the site works, stage by stage in the order the
 * material moves. Each stage shows what works there (live counts, what needs
 * attention) and its figures; between stages, what moves and how fast.
 * Everything opens its asset page. "Edit the chain" turns the stages into
 * fields (components/OperationsEditor) and changes go to the draft.
 */

const TONE: Record<Level, 'ok' | 'warn' | 'alarm'> = { ok: 'ok', warn: 'warn', alarm: 'alarm' };

const figureText = (f: FigureView | undefined) => (f ? (f.prop ? fmt(f.prop, f.value) : f.value === undefined ? '—' : String(f.value)) : '—');

export function OperationsTab() {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const openAsset = useStudio((s) => s.openAsset);
  const edit = useStudio((s) => s.edit);
  const notify = useStudio((s) => s.notify);
  const [editing, setEditing] = useState(false);
  const change: Change = (fn) =>
    edit((d) => {
      const next = fn(d.operations ?? EMPTY);
      if (next.stages.length || next.flows.length) d.operations = next;
      else delete d.operations;
    });
  const live = isLive(report);
  const view = useMemo(() => describeOperations(def, live ? report : null), [def, report, live]);

  const watch = view?.figureObjects.join(',') ?? '';
  useEffect(() => {
    if (!watch) return;
    const ids = watch.split(',');
    watchObjects(WORKSPACE, ids);
    const t = setInterval(() => watchObjects(WORKSPACE, ids), 120_000);
    return () => clearInterval(t);
  }, [watch]);

  if (!view && !editing)
    return (
      <div className="p-6">
        <Empty icon="flow" title="No operation described yet">
          Describe how the site works, stage by stage in the order the material moves (for a mine: pit, haul road, plant, port). This page then shows each stage live.
        </Empty>
        <div className="flex justify-center">
          <Button kind="primary" icon="plus" onClick={() => setEditing(true)}>
            Describe the operation
          </Button>
        </div>
      </div>
    );
  const ops = def.operations;

  if (editing) return <ChainEditor def={def} ops={ops} live={live} report={live ? report : null} change={change} notify={notify} done={() => setEditing(false)} />;
  if (!view) return null;

  const attention = view.stages.reduce((n, s) => n + s.attention.length, 0);
  const objects = view.stages.reduce((n, s) => n + (s.objects ?? 0), 0);
  const flowAfter = (id: string) => view.flows.find((f) => f.from === id);

  return (
    <div className="h-full min-h-0 overflow-y-auto scroll-thin">
      <header className="flex flex-wrap items-start gap-3 border-b border-ink-700/70 px-6 py-4">
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-[0.14em] text-ink-400">How the site operates</div>
          <h1 className="mt-0.5 text-[18px] font-semibold text-ink-50">{def.site?.name ?? def.name}</h1>
          <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-ink-300">
            Each stage in the order the material moves, what works there and what moves on to the next. Click anything to open its asset page.
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {live ? (
            <>
              <Chip tone="ok">
                <Dot tone="ok" /> Live
              </Chip>
              <Chip tone="muted">{objects.toLocaleString()} objects in the chain</Chip>
              <Chip tone={attention ? 'warn' : 'ok'}>{attention ? `${attention} need attention` : 'Nothing needs attention'}</Chip>
            </>
          ) : (
            <Chip tone="muted" title="Counts, levels and figures come from the running twin">
              Vision not open: showing the structure only
            </Chip>
          )}
          <Button icon="external" onClick={() => window.open(consoleUrl(), 'vision')}>
            Open Vision
          </Button>
          <Button kind="outline" icon="edit" onClick={() => setEditing(true)} title="Change the stages, what works in each, their figures and what moves between them">
            Edit the chain
          </Button>
        </div>
      </header>

      <div className="overflow-x-auto scroll-thin px-6 py-5">
        <div className="flex items-stretch" style={{ minWidth: view.stages.length * 296 }}>
          {view.stages.map((s, i) => {
            const f = flowAfter(s.id);
            return (
              <Fragment key={s.id}>
                <Stage stage={s} n={i + 1} live={live} open={openAsset} />
                {f && <Flow flow={f} live={live} out={!f.to} open={openAsset} />}
              </Fragment>
            );
          })}
        </div>
      </div>

      {view.elsewhere.length > 0 && (
        <section className="px-6 pb-8">
          <h2 className="text-[12px] font-semibold tracking-wide text-ink-100">Also on the site</h2>
          <p className="mt-0.5 text-[12px] text-ink-400">Things that serve every stage rather than one: cameras, the network, shared services.</p>
          <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3">
            {view.elsewhere.map((a) => (
              <div key={a.area} className="rounded-xl border border-ink-700/80 bg-ink-850/80 p-3">
                <div className="mb-1.5 text-[11px] uppercase tracking-[0.12em] text-ink-400">{a.area}</div>
                {a.types.map(({ type, count }) => (
                  <button key={type.id} onClick={() => openAsset(type.id)} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12.5px] text-ink-200 hover:bg-ink-800">
                    <Icon name={type.icon ?? 'cube'} className="h-3.5 w-3.5 text-ink-400" />
                    <span className="min-w-0 flex-1 truncate">{type.plural}</span>
                    <span className="tabular-nums text-ink-400">{count ?? ''}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/** The chain as fields: stages in order, what moves between them, a stage to add at the end. */
function ChainEditor({ def, ops, live, report, change, notify, done }: { def: ReturnType<typeof useWorking>; ops: OperationsDef | undefined; live: boolean; report: ReturnType<typeof useStudio.getState>['report'] | null; change: Change; notify: (m: string) => void; done: () => void }) {
  const stages = ops?.stages ?? [];
  return (
    <div className="h-full min-h-0 overflow-y-auto scroll-thin">
      <header className="flex flex-wrap items-start gap-3 border-b border-ink-700/70 px-6 py-4">
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-[0.14em] text-amber">Editing the chain</div>
          <h1 className="mt-0.5 text-[18px] font-semibold text-ink-50">{def.site?.name ?? def.name}</h1>
          <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-ink-300">
            Stages go left to right in the order the material moves. Between two stages, say what moves on, how fast and what carries it. Changes go into the draft: check and publish them to make them live.
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {!live && <Chip tone="muted">Open Vision to pick figures from live objects</Chip>}
          <Button kind="primary" icon="check" onClick={done}>
            Done
          </Button>
        </div>
      </header>
      <div className="overflow-x-auto scroll-thin px-6 py-5">
        <div className="flex items-stretch" style={{ minWidth: stages.length * 400 + 240 }}>
          {stages.map((s, i) => (
            <Fragment key={s.id}>
              <StageEditor stage={s} n={i + 1} count={stages.length} def={def} report={report} change={change} />
              <FlowEditor from={s} flow={ops?.flows.find((f) => f.from === s.id)} last={i === stages.length - 1} def={def} report={report} change={change} />
            </Fragment>
          ))}
          <AddStage ops={ops} change={change} onError={notify} first={!stages.length} />
        </div>
      </div>
    </div>
  );
}

function Stage({ stage: s, n, live, open }: { stage: StageView; n: number; live: boolean; open: (type: string, object?: string) => void }) {
  const border = s.level === 'alarm' ? 'border-alarm/50' : s.level === 'warn' ? 'border-warn/45' : 'border-ink-700/80';
  return (
    <section className={`flex min-w-[200px] flex-1 basis-0 flex-col rounded-xl border bg-ink-850/80 ${border}`}>
      <header className="border-b border-ink-700/70 px-3.5 py-3">
        <div className="flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-full border border-ink-600 text-[10.5px] tabular-nums text-ink-300">{n}</span>
          <h2 className="min-w-0 flex-1 text-[13.5px] font-semibold leading-snug text-ink-50">{s.label}</h2>
          {live && s.level && <Dot tone={TONE[s.level]} />}
        </div>
        {s.description && <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-400">{s.description}</p>}
      </header>

      {s.figures.length > 0 && (
        <div className="grid grid-cols-1 gap-1.5 border-b border-ink-700/70 px-3.5 py-3">
          {s.figures.map((f) => (
            <div key={`${f.objectId}.${f.property}`} className="flex items-baseline gap-2" title={`${f.objectId} · ${f.property}`}>
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-400">{f.label}</span>
              <span className="tabular-nums text-[13px] font-medium text-ink-100">{live ? figureText(f) : '—'}</span>
            </div>
          ))}
        </div>
      )}

      <div className="flex-1 px-2 py-2">
        <div className="px-1.5 pb-1 text-[10.5px] uppercase tracking-[0.12em] text-ink-500">What works here</div>
        {s.members.map((m) => (
          <button
            key={`${m.type.id}.${m.where ?? ''}`}
            onClick={() => open(m.type.id)}
            title={m.where ? `${m.type.plural} here now (${m.where})` : m.type.plural}
            className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12.5px] text-ink-200 hover:bg-ink-800"
          >
            <Icon name={m.type.icon ?? 'cube'} className="h-3.5 w-3.5 shrink-0 text-ink-400" />
            <span className="min-w-0 flex-1 truncate">{m.type.plural}</span>
            {m.levels.alarm > 0 && (
              <span className="tabular-nums text-[11px] text-alarm" title={`${m.levels.alarm} in alarm`}>
                {m.levels.alarm}
              </span>
            )}
            {m.levels.warn > 0 && (
              <span className="tabular-nums text-[11px] text-warn" title={`${m.levels.warn} need attention`}>
                {m.levels.warn}
              </span>
            )}
            <span className="w-6 text-right tabular-nums text-ink-300">{m.ids ? m.ids.length : ''}</span>
          </button>
        ))}
      </div>

      {live && (
        <div className="border-t border-ink-700/70 px-2 py-2">
          {s.attention.length === 0 ? (
            <div className="flex items-center gap-2 px-1.5 py-1 text-[11.5px] text-ink-400">
              <Icon name="check" className="h-3.5 w-3.5 text-ok" /> Nothing needs attention
            </div>
          ) : (
            <>
              <div className="px-1.5 pb-1 text-[10.5px] uppercase tracking-[0.12em] text-ink-500">Needs attention</div>
              {s.attention.slice(0, 5).map((a) => (
                <button key={a.id} onClick={() => open(a.type, a.id)} className="flex w-full items-start gap-2 rounded-md px-1.5 py-1 text-left hover:bg-ink-800">
                  <Icon name="warning" className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${a.level === 'alarm' ? 'text-alarm' : 'text-warn'}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12px] font-medium text-ink-100">{a.id}</span>
                    <span className="block truncate text-[11px] text-ink-400">{a.why}</span>
                  </span>
                </button>
              ))}
              {s.attention.length > 5 && <div className="px-1.5 pt-0.5 text-[11px] text-ink-500">and {s.attention.length - 5} more</div>}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function Flow({ flow: f, live, out, open }: { flow: FlowView; live: boolean; out: boolean; open: (type: string) => void }) {
  return (
    <div className={`flex shrink-0 flex-col items-center justify-center px-2 text-center ${out ? 'w-[112px]' : 'w-[104px]'}`}>
      <div className="text-[11.5px] font-medium text-ink-200">{f.label}</div>
      {f.rate && (
        <div className="mt-1" title={f.rate.label}>
          <div className="text-[15px] font-semibold tabular-nums text-amber">{live ? figureText(f.rate) : '—'}</div>
          <div className="text-[10.5px] text-ink-500">{f.rate.label}</div>
        </div>
      )}
      <div className="my-2 flex w-full items-center" aria-hidden>
        <span className="h-px flex-1 bg-amber/60" />
        <Icon name="chevron" className="-ml-1.5 h-3 w-3 text-amber" />
      </div>
      {f.total && (
        <div title={f.total.label}>
          <div className="text-[12.5px] tabular-nums text-ink-200">{live ? figureText(f.total) : '—'}</div>
          <div className="text-[10.5px] text-ink-500">{f.total.label}</div>
        </div>
      )}
      {f.carriedBy.map((c) => (
        <button key={c.type.id} onClick={() => open(c.type.id)} className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-ink-700 px-2 py-0.5 text-[10.5px] text-ink-300 hover:border-ink-500 hover:text-ink-100">
          <Icon name={c.type.icon ?? 'truck'} className="h-3 w-3" />
          {live && c.moving !== null ? `${c.moving} ` : ''}
          {c.moving === 1 ? c.type.label.toLowerCase() : c.type.plural.toLowerCase()}
        </button>
      ))}
      {out && <div className="mt-2 text-[10.5px] text-ink-500">leaves the site</div>}
    </div>
  );
}
