import { useEffect, useMemo, useState } from 'react';
import type { VaDetection } from '@platform/contracts';
import { thresholdFor } from '@platform/runtime';
import { Button, Card, Chip, Empty } from '../../components/common';
import { enginesOf, reviews, suggestThreshold, useConsoleImage, useReviews, type Review } from '../../lib/cameras';
import { isLive, useStudio, useWorking } from '../../state/studio';

/**
 * People check a sample of what the engines detected: correct or wrong. From
 * those answers the Studio shows how often each class is right and which
 * threshold would remove most false alarms, and what that would cost.
 */
export function ReviewSection({ openCamera }: { openCamera: (id: string) => void }) {
  const report = useStudio((s) => s.report);
  const rs = useReviews();
  const done = useMemo(() => new Set(rs.map((r) => r.id)), [rs]);
  // Keep detections around after they leave the report, so the queue does not jump.
  const [seen, setSeen] = useState<(VaDetection & { still?: boolean })[]>([]);
  useEffect(() => {
    const fresh = (report?.video?.recent ?? []).filter((d) => d.still);
    if (!fresh.length) return;
    setSeen((s) => {
      const m = new Map(s.map((d) => [d.id, d]));
      for (const d of fresh) m.set(d.id, d);
      return [...m.values()].sort((a, b) => b.at - a.at).slice(0, 80);
    });
  }, [report]);
  const queue = seen.filter((d) => !done.has(d.id));

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-[12.5px] leading-relaxed text-ink-300">
        Check what the engines saw. Each answer is kept, and the Studio works out how often each kind of detection is right and which threshold would remove most false alarms. Use <kbd className="rounded bg-ink-800 px-1">Y</kbd>{' '}
        and <kbd className="rounded bg-ink-800 px-1">N</kbd> for the first picture.
      </p>
      <Accuracy rs={rs} openCamera={openCamera} />
      <Card title="To review" icon="cctv" right={<span className="text-[11.5px] text-ink-400">{queue.length} waiting · {rs.length} reviewed</span>}>
        {queue.length ? (
          <div className="grid gap-3 p-3.5 sm:grid-cols-2 xl:grid-cols-3">
            {queue.slice(0, 9).map((d, i) => (
              <ReviewCard key={d.id} d={d} first={i === 0} />
            ))}
          </div>
        ) : (
          <Empty icon="check" title={isLive(report) ? 'Nothing waiting' : 'The Console is not running'}>
            {isLive(report) ? 'New detections with a picture appear here as the engines send them.' : 'Open the Console in another tab: its cameras and engines produce the detections.'}
          </Empty>
        )}
      </Card>
    </div>
  );
}

function ReviewCard({ d, first }: { d: VaDetection; first: boolean }) {
  const pic = useConsoleImage({ op: 'detection', id: d.id });
  const cam = useWorking().cameras?.find((c) => c.id === d.camera);
  const answer = (correct: boolean) => reviews.add({ id: d.id, engine: d.engine, camera: d.camera, class: d.class, confidence: d.confidence, correct, at: Date.now() });

  useEffect(() => {
    if (!first) return;
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === 'y') answer(true);
      if (e.key === 'n') answer(false);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  return (
    <div className={`overflow-hidden rounded-lg border ${first ? 'border-amber/50' : 'border-ink-700'}`} aria-label={`Detection ${d.label} on ${d.camera}`}>
      <div className="relative aspect-video bg-black">
        {pic.image ? <img src={pic.image} alt="" className="absolute inset-0 h-full w-full object-cover" /> : <div className="absolute inset-0 grid place-items-center text-[11px] text-white/60">{pic.loading ? 'Loading…' : 'Picture no longer kept'}</div>}
        {d.box && (
          <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1 1" preserveAspectRatio="none">
            <rect x={d.box[0]} y={d.box[1]} width={d.box[2]} height={d.box[3]} fill="none" stroke={d.output === 'alert' ? '#ff453a' : '#33d1ff'} strokeWidth={2} vectorEffect="non-scaling-stroke" />
          </svg>
        )}
        <span className="absolute left-1.5 top-1.5 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] text-white">
          {d.camera} · {new Date(d.at).toLocaleTimeString()}
        </span>
      </div>
      <div className="flex items-center gap-1.5 px-2.5 py-2 text-[12px]">
        <span className="font-medium">{d.label}</span>
        <span className="font-mono text-[11px] text-ink-300">{Math.round(d.confidence * 100)}%</span>
        {d.output === 'alert' && <Chip tone="alarm">alert</Chip>}
        <span className="truncate text-[11px] text-ink-400">{cam?.label}</span>
      </div>
      <div className="grid grid-cols-2 gap-1.5 px-2.5 pb-2.5">
        <Button kind="outline" icon="check" onClick={() => answer(true)}>
          Correct
        </Button>
        <Button kind="danger" icon="close" onClick={() => answer(false)}>
          Wrong
        </Button>
      </div>
    </div>
  );
}

function Accuracy({ rs, openCamera }: { rs: Review[]; openCamera: (id: string) => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const rows = useMemo(() => {
    const out: { engine: string; cls: string; label: string; current: number; rs: Review[] }[] = [];
    for (const e of def.vaEngines ?? [])
      for (const r of e.classes) {
        const mine = rs.filter((x) => x.engine === e.id && x.class === r.class);
        if (mine.length) out.push({ engine: e.id, cls: r.class, label: r.label, current: r.minConfidence, rs: mine });
      }
    return out;
  }, [rs, def]);
  if (!rows.length) return null;
  return (
    <Card title="How accurate is each class?" icon="graph" right={<Button kind="ghost" onClick={() => confirm('Forget every review answer in this browser?') && reviews.clear()}>Reset</Button>}>
      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-left text-[10.5px] uppercase tracking-[0.08em] text-ink-400">
            <th className="px-3.5 py-2 font-normal">Class</th>
            <th className="px-2 py-2 font-normal">Reviewed</th>
            <th className="px-2 py-2 font-normal">Correct</th>
            <th className="px-2 py-2 font-normal">Threshold</th>
            <th className="px-2 py-2 font-normal">Suggestion</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-800">
          {rows.map((row) => {
            const right = row.rs.filter((r) => r.correct).length;
            const pct = Math.round((right / row.rs.length) * 100);
            const s = suggestThreshold(row.rs, row.current);
            // Where do the wrong ones come from?
            const wrongBy = new Map<string, number>();
            for (const r of row.rs) if (!r.correct) wrongBy.set(r.camera, (wrongBy.get(r.camera) ?? 0) + 1);
            const [worstCam, worstN] = [...wrongBy].sort((a, b) => b[1] - a[1])[0] ?? [];
            const wrong = row.rs.length - right;
            const oneSpot = worstCam && wrong >= 3 && worstN / wrong >= 0.7;
            const engine = (def.vaEngines ?? []).find((e) => e.id === row.engine);
            const rule = engine?.classes.find((c) => c.class === row.cls);
            return (
              <tr key={`${row.engine}/${row.cls}`}>
                <td className="px-3.5 py-2">{row.label}</td>
                <td className="px-2 py-2 tabular">{row.rs.length}</td>
                <td className="px-2 py-2">
                  <span className={`tabular ${pct >= 90 ? 'text-ok' : pct >= 70 ? 'text-warn' : 'text-alarm'}`}>{pct}%</span>
                </td>
                <td className="px-2 py-2 font-mono tabular">{Math.round(row.current * 100)}%{engine && rule && worstCam && thresholdFor(engine, rule, worstCam) !== row.current ? ` (${worstCam}: ${Math.round(thresholdFor(engine, rule, worstCam) * 100)}%)` : ''}</td>
                <td className="px-2 py-2 text-ink-300">
                  {oneSpot ? (
                    <span>
                      {worstN} of {wrong} wrong ones are on {worstCam}.{' '}
                      <button className="text-cctv hover:underline" onClick={() => openCamera(worstCam)}>
                        Draw a mask there
                      </button>
                    </span>
                  ) : s && !s.separable ? (
                    <span>The wrong ones are as confident as the right ones: a threshold would not help. Check the camera's view, or mask the spot.</span>
                  ) : s ? (
                    <span className="flex flex-wrap items-center gap-2">
                      Raise to {Math.round(s.threshold * 100)}%: removes {s.removesWrong} of {s.wrong} false alarms, loses {s.losesRight} of {s.right} real ones.{!s.enough && ' The rest need a mask or a closer look.'}
                      <Button
                        kind="outline"
                        onClick={() =>
                          edit((d) => {
                            const r = enginesOf(d).find((e) => e.id === row.engine)?.classes.find((c) => c.class === row.cls);
                            if (r) r.minConfidence = s.threshold;
                          })
                        }
                      >
                        Use {Math.round(s.threshold * 100)}%
                      </Button>
                    </span>
                  ) : row.rs.length < 5 ? (
                    <span className="text-ink-500">Review a few more.</span>
                  ) : (
                    <span className="text-ink-500">Looks right.</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}
