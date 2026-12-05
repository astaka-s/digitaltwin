import { useEffect, useState } from 'react';
import { useTwinStore } from '../../store/useTwinStore';
import { twinApi } from '../../scene/twinApi';
import { Icon, SectionTitle, severityTone, timeAgo, toneBg, toneText } from './ui';

const ZONE_NAME = { pit: 'Open Pit', haul: 'Haul Road', plant: 'CPP', port: 'Jetty' } as const;

export function AlertFeed() {
  const alerts = useTwinStore((s) => s.alerts);
  const open = useTwinStore((s) => s.feedOpen);
  const setOpen = useTwinStore((s) => s.setFeedOpen);
  const ack = useTwinStore((s) => s.acknowledge);
  const clear = useTwinStore((s) => s.clearAcknowledged);
  const select = useTwinStore((s) => s.select);
  const [filter, setFilter] = useState<'all' | 'open' | 'critical' | 'closed'>('all');
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);

  const unacked = alerts.filter((a) => !a.acknowledged).length;
  const list = alerts.filter((a) =>
    filter === 'critical' ? a.severity === 'critical' : filter === 'open' ? !a.acknowledged : filter === 'closed' ? a.acknowledged : true,
  );

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="panel pointer-events-auto flex items-center gap-2 self-end rounded-xl px-3 py-2 text-[12px] text-ink-200 hover:text-ink-100"
      >
        <Icon name="bell" />
        AI Surveillance Feed
        {unacked > 0 && <span className="rounded bg-alarm px-1.5 font-mono text-[10px] text-white">{unacked}</span>}
      </button>
    );
  }

  return (
    <aside className="panel pointer-events-auto flex min-h-0 w-[360px] flex-col rounded-xl slide-in">
      <SectionTitle
        right={
          <button onClick={() => setOpen(false)} aria-label="Collapse feed" className="text-ink-400 hover:text-ink-100">
            <Icon name="close" className="w-3.5 h-3.5" />
          </button>
        }
      >
        Live AI surveillance &amp; alerts
      </SectionTitle>
      <div className="flex items-center gap-1 px-3 pb-2">
        {(['all', 'open', 'critical', 'closed'] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded-md px-2 py-1 text-[11px] capitalize ${filter === f ? 'bg-ink-600 text-ink-100' : 'text-ink-400 hover:text-ink-200'}`}
          >
            {f}
          </button>
        ))}
        <span className="flex-1" />
        <button onClick={clear} className="text-[11px] text-ink-400 hover:text-ink-200">
          Hide closed
        </button>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {list.length === 0 && alerts.length > 0 && (
          <div className="px-3 py-8 text-center text-[12px] text-ink-400">No {filter === 'all' ? '' : filter} alerts.</div>
        )}
        {alerts.length === 0 && (
          <div className="px-3 py-8 text-center text-[12px] text-ink-400">
            No events yet. The vision models are watching 8 cameras; use <span className="text-ink-200">Fault injection</span> to raise one.
          </div>
        )}
        <ul className="flex flex-col gap-1.5">
          {list.map((a) => {
            const tone = severityTone(a.severity);
            return (
              <li
                key={a.id}
                className={`rise rounded-lg border px-2.5 py-2 ${a.acknowledged ? 'border-ink-700/50 opacity-75' : a.severity === 'critical' ? 'border-alarm/40 bg-alarm/[0.06]' : 'border-ink-700/70 bg-ink-800/40'}`}
              >
                <div className="flex items-start gap-2">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${toneBg[tone]} ${!a.acknowledged && a.severity === 'critical' ? 'pulse-alarm' : ''}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className="flex-1 text-[12.5px] font-medium leading-snug text-ink-100">{a.title}</span>
                      <span className="shrink-0 font-mono text-[10px] text-ink-400">{timeAgo(a.ts, now)}</span>
                    </div>
                    <p className="mt-0.5 text-[11px] leading-snug text-ink-300">{a.detail}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[10px] font-mono text-ink-400">
                      <span className={toneText[tone]}>{a.severity.toUpperCase()}</span>
                      <span>{ZONE_NAME[a.zone]}</span>
                      <span>conf {(a.confidence * 100).toFixed(0)}%</span>
                      <span className="truncate">{a.source}</span>
                    </div>
                    {a.acknowledged ? (
                      <div className="mt-1.5 flex items-start gap-1.5 rounded-md bg-ink-800/80 px-2 py-1 text-[10.5px] leading-snug">
                        <Icon name="check" className="mt-px w-3.5 h-3.5 shrink-0 text-ok" />
                        <span className="text-ink-200">
                          {a.closedBy === 'auto' ? 'Cleared automatically' : 'Acknowledged by operator'}
                          {a.closedAt && <span className="text-ink-400"> · {timeAgo(a.closedAt, now)}</span>}
                          {a.closeNote && <span className="block text-ink-400">{a.closeNote}</span>}
                        </span>
                      </div>
                    ) : (
                      a.autoClear && <div className="mt-1 font-mono text-[10px] text-ink-400">Auto-clears when the condition ends</div>
                    )}
                    <div className="mt-2 flex gap-1.5">
                      <button
                        onClick={() => twinApi.get()?.flyToAlert(a.id)}
                        className="flex items-center gap-1 rounded-md bg-amber px-2 py-1 text-[11px] font-semibold text-ink-950 hover:brightness-110"
                      >
                        <Icon name="target" className="w-3.5 h-3.5" /> Fly to Alert
                      </button>
                      {a.cameraId && (
                        <button
                          onClick={() => select({ id: a.cameraId!, kind: 'camera' })}
                          className="flex items-center gap-1 rounded-md bg-ink-700 px-2 py-1 text-[11px] text-ink-100 hover:bg-ink-600"
                        >
                          <Icon name="cctv" className="w-3.5 h-3.5 text-cctv" /> {a.cameraId}
                        </button>
                      )}
                      {!a.acknowledged && (
                        <button
                          onClick={() => ack(a.id)}
                          className="ml-auto flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-ink-300 hover:bg-ink-700 hover:text-ink-100"
                        >
                          <Icon name="check" className="w-3.5 h-3.5" /> Ack
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </aside>
  );
}
