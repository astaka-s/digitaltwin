import type { ReactNode } from 'react';
import { Icon } from '@platform/ui';
import type { SourceDef } from '@platform/contracts';
import { JOURNEY_STAGES, nextStep, sourceStages, type JourneyAction, type SourceStage } from '../lib/journey';
import { isLive, useStudio, useWorking } from '../state/studio';

/** Vision, opened at an object when one is given. */
export const consoleUrl = (object?: string) => (object ? `../?object=${encodeURIComponent(object)}` : '../');

/** Runs a journey step's action: the tab, dialog or page that does it. */
export function useJourneyAction() {
  const select = useStudio((s) => s.select);
  const openDialog = useStudio((s) => s.openDialog);
  const openMapper = useStudio((s) => s.openMapper);
  return (a: JourneyAction) => {
    if (a.kind === 'add-source') openDialog('new-object');
    else if (a.kind === 'kit') openDialog('kit');
    else if (a.kind === 'publish') openDialog('publish');
    else if (a.kind === 'source') select({ kind: 'source', id: a.id }, 'sources');
    else if (a.kind === 'pipeline') select({ kind: 'pipeline', id: a.id }, 'pipelines');
    else if (a.kind === 'mapper') {
      select({ kind: 'stream', source: a.source, id: a.stream }, 'sources');
      openMapper({ source: a.source, stream: a.stream });
    } else if (a.kind === 'console') window.open(consoleUrl(a.object), 'twin-console');
  };
}

const DOT: Record<SourceStage['state'], string> = {
  done: 'bg-ok',
  todo: 'border border-ink-500 bg-transparent',
  problem: 'bg-alarm',
  unknown: 'border border-dashed border-ink-500 bg-transparent',
};

/** Connected › Mapped › Published › Live for one source, with why each is not done. */
export function StagePills({ src, compact }: { src: SourceDef; compact?: boolean }) {
  const def = useWorking();
  const published = useStudio((s) => s.published);
  const report = useStudio((s) => s.report);
  const stages = sourceStages(src, def, published, report, isLive(report));
  if (compact)
    return (
      <span className="flex items-center gap-1" aria-label={stages.map((s) => `${s.label}: ${s.state === 'done' ? 'yes' : s.note}`).join('; ')} title={stages.map((s) => `${s.label}: ${s.state === 'done' ? '✓ ' : ''}${s.note}`).join('\n')}>
        {stages.map((s, i) => (
          <span key={s.id} className="flex items-center gap-1">
            {i > 0 && <span className="h-px w-1.5 bg-ink-600" />}
            <span className={`h-1.5 w-1.5 rounded-full ${DOT[s.state]}`} />
          </span>
        ))}
      </span>
    );
  return (
    <ol className="flex flex-wrap items-stretch gap-1 text-[11px]" aria-label="Where this source is">
      {stages.map((s, i) => (
        <li key={s.id} className="flex items-center gap-1">
          {i > 0 && <Icon name="chevron" className="h-3 w-3 -rotate-90 text-ink-500" />}
          <span
            className={`flex items-center gap-1.5 rounded-md border px-2 py-1 ${s.state === 'done' ? 'border-ok/30 bg-ok/[0.06]' : s.state === 'problem' ? 'border-alarm/40 bg-alarm/[0.06]' : 'border-ink-700 bg-ink-850'}`}
            title={s.note}
          >
            <span className={`h-2 w-2 shrink-0 rounded-full ${DOT[s.state]}`} />
            <span className="font-medium text-ink-100">{s.label}</span>
            <span className="max-w-[240px] truncate text-ink-400">{s.note}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Source › Atlas › Check › Publish › Live: how far the twin is (top row, right). */
export function JourneyProgress() {
  const def = useWorking();
  const draft = useStudio((s) => s.draft);
  const published = useStudio((s) => s.published);
  const report = useStudio((s) => s.report);
  const n = nextStep(def, draft, published, report, isLive(report));
  return (
    <ol className="flex shrink-0 items-center gap-1" aria-label="Progress">
      {JOURNEY_STAGES.map((label, i) => (
        <li key={label} className="flex items-center gap-1">
          {i > 0 && <span className="h-px w-2 bg-ink-600" />}
          <span
            className={`flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10.5px] ${i === n.stage && n.tone !== 'ok' ? 'bg-amber/15 text-amber' : n.done[i] ? 'text-ok' : 'text-ink-400'}`}
            title={n.done[i] ? `${label}: done` : label}
          >
            {n.done[i] ? <Icon name="check" className="h-3 w-3" /> : <span className="h-1.5 w-1.5 rounded-full border border-current" />}
            {label}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** With nothing selected, the strip under the tabs: the step's pages first, then what to do next and a button that does it. */
export function NextStepBar({ lead }: { lead?: ReactNode }) {
  const def = useWorking();
  const draft = useStudio((s) => s.draft);
  const published = useStudio((s) => s.published);
  const report = useStudio((s) => s.report);
  const run = useJourneyAction();
  const n = nextStep(def, draft, published, report, isLive(report));
  const tone = n.tone === 'problem' ? 'text-alarm' : n.tone === 'ok' ? 'text-ok' : n.tone === 'wait' ? 'text-ink-300' : 'text-amber';
  return (
    <div className="flex h-10 shrink-0 items-center gap-3 overflow-x-auto border-b border-ink-700/70 bg-ink-900/70 px-4 text-[12px] scroll-thin" aria-label="Next step" data-testid="next-step">
      {lead}
      {lead && <span className="h-4 w-px shrink-0 bg-ink-700" />}
      <span className={`shrink-0 text-[10px] font-semibold uppercase tracking-[0.14em] ${tone}`}>{n.tone === 'ok' ? 'All live' : n.tone === 'problem' ? 'Needs you' : n.tone === 'wait' ? 'Waiting' : 'Next step'}</span>
      <span className="min-w-0 truncate">
        <span className="font-medium text-ink-100">{n.title}</span>
        {n.detail && <span className="ml-2 text-ink-400">{n.detail}</span>}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        {n.also && (
          <button onClick={() => run(n.also!.do)} className="rounded-md px-2.5 py-1 text-[11.5px] text-cctv hover:bg-ink-800">
            {n.also.label}
          </button>
        )}
        {n.action && (
          <button
            onClick={() => run(n.action!.do)}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-medium ${n.tone === 'ok' ? 'border border-ink-600 text-ink-100 hover:bg-ink-800' : 'bg-amber text-ink-950 hover:bg-amber/90'}`}
          >
            {n.action.label}
            <Icon name={n.action.do.kind === 'console' ? 'external' : 'arrow'} className="h-3.5 w-3.5" />
          </button>
        )}
      </span>
    </div>
  );
}
