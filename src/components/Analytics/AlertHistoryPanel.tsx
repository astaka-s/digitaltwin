import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchCounts, fetchHistory, historyConfigured, useAlertHistory, type AlertRecord, type HistoryQuery } from '../../data/alertHistoryDb';
import { Icon, severityTone, toneBg, toneText } from '../HUD/ui';

const ZONE_LABEL = { pit: 'Open pit', haul: 'Haul road', plant: 'CPP', port: 'Barge port' } as const;
const PAGE = 40;
/** An alert still open this long after it was raised most likely belongs to a tab that was closed. */
const STALE_MS = 2 * 3600_000;

const fmtTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Makassar', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });

function fmtDuration(s: number | null) {
  if (s == null) return '—';
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
}

/** Connection state of the history database, for a card header. */
export function SyncChip() {
  const { status, pending, lastError } = useAlertHistory();
  const label =
    status === 'off' ? 'Not connected' : status === 'offline' ? `Offline · ${pending} queued` : status === 'syncing' ? 'Saving…' : 'Supabase · saved';
  const dot = status === 'ok' ? 'bg-ok' : status === 'syncing' ? 'bg-cctv animate-pulse' : status === 'offline' ? 'bg-warn' : 'bg-ink-500';
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-ink-300" title={lastError ?? undefined}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

function Filter<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-lg border border-ink-700 bg-ink-900 p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`rounded-md px-2.5 py-1 text-[11.5px] transition ${value === o.id ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-200'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function StatusCell({ r }: { r: AlertRecord }) {
  if (!r.closed_by) {
    const stale = Date.now() - Date.parse(r.raised_at) > STALE_MS;
    return stale ? (
      <span className="text-ink-400" title="Still open in the database; the browser tab that raised it was probably closed before it cleared.">
        Unresolved · session ended
      </span>
    ) : (
      <span className="font-medium text-ink-100">Open</span>
    );
  }
  return (
    <span className="flex items-start gap-1.5">
      <Icon name="check" className="mt-px h-3.5 w-3.5 shrink-0 text-ok" />
      <span>
        <span className="text-ink-100">{r.closed_by === 'auto' ? 'Auto-cleared' : 'Acknowledged'}</span>
        {r.close_note && <span className="block text-ink-400">{r.close_note}</span>}
      </span>
    </span>
  );
}

/** Alert history read from the database: every alert from every session, with how it closed. */
export function AlertHistoryBody() {
  const written = useAlertHistory((s) => s.written);
  const [status, setStatus] = useState<NonNullable<HistoryQuery['status']>>('all');
  const [severity, setSeverity] = useState<NonNullable<HistoryQuery['severity']>>('all');
  const [rows, setRows] = useState<AlertRecord[]>([]);
  const [counts, setCounts] = useState<Awaited<ReturnType<typeof fetchCounts>>>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const req = useRef(0);

  const load = useCallback(
    async (append = false) => {
      const n = ++req.current;
      setLoading(true);
      try {
        const before = append ? rows[rows.length - 1]?.raised_at : undefined;
        const [page, c] = await Promise.all([fetchHistory({ status, severity, before, limit: PAGE }), append ? Promise.resolve(counts) : fetchCounts()]);
        if (n !== req.current) return;
        setRows((prev) => (append ? [...prev, ...page] : page));
        setCounts(c);
        setMore(page.length === PAGE);
        setError(null);
      } catch (e) {
        if (n === req.current) setError((e as Error).message);
      } finally {
        if (n === req.current) setLoading(false);
      }
    },
    [status, severity, rows, counts],
  );

  // Reload on filter change, after this tab writes, and every 20 s for other sessions' alerts.
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    void loadRef.current(false);
  }, [status, severity]);
  useEffect(() => {
    if (!written) return;
    const id = setTimeout(() => void loadRef.current(false), 600);
    return () => clearTimeout(id);
  }, [written]);
  useEffect(() => {
    const id = setInterval(() => void loadRef.current(false), 20_000);
    return () => clearInterval(id);
  }, []);

  if (!historyConfigured) {
    return (
      <p className="py-6 text-center text-[12px] text-ink-400">
        The alert history database is not connected in this build, so alerts are kept only until the page reloads.
      </p>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {counts && (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ['Recorded', counts.total, 'text-ink-100'],
            ['Open', counts.open, counts.open ? 'text-warn' : 'text-ink-100'],
            ['Auto-cleared', counts.auto, 'text-ink-100'],
            ['Acknowledged', counts.operator, 'text-ink-100'],
          ].map(([label, value, tone]) => (
            <div key={label as string} className="rounded-lg bg-ink-800/60 px-3 py-2">
              <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-400">{label}</dt>
              <dd className={`font-mono text-[18px] tabular ${tone}`}>{(value as number).toLocaleString('en-US')}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Filter
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { id: 'all', label: 'All' },
            { id: 'open', label: 'Open' },
            { id: 'closed', label: 'Closed' },
          ]}
        />
        <Filter
          label="Severity"
          value={severity}
          onChange={setSeverity}
          options={[
            { id: 'all', label: 'Any severity' },
            { id: 'critical', label: 'Critical' },
            { id: 'warning', label: 'Warning' },
            { id: 'info', label: 'Info' },
          ]}
        />
        <span className="flex-1" />
        <button
          onClick={() => void load(false)}
          disabled={loading}
          className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] text-ink-300 hover:bg-ink-800 hover:text-ink-100 disabled:opacity-50"
        >
          <Icon name="reset" className="h-3.5 w-3.5" /> {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>

      {error && <p className="rounded-md bg-alarm/10 px-3 py-2 text-[11.5px] text-alarm">Could not read the history: {error}</p>}

      <div className="scroll-thin max-h-[480px] overflow-auto rounded-lg border border-ink-800">
        <table className="w-full min-w-[860px] border-collapse text-left text-[11.5px]">
          <thead className="sticky top-0 bg-ink-900 text-[10px] uppercase tracking-[0.1em] text-ink-400">
            <tr>
              <th className="px-3 py-2 font-medium">Raised (WITA)</th>
              <th className="px-3 py-2 font-medium">Alert</th>
              <th className="px-3 py-2 font-medium">Severity</th>
              <th className="px-3 py-2 font-medium">Where</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 text-right font-medium">Active for</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const tone = severityTone(r.severity);
              return (
                <tr key={r.id} className="border-t border-ink-800 align-top">
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-ink-300">{fmtTime.format(new Date(r.raised_at))}</td>
                  <td className="max-w-[320px] px-3 py-2">
                    <div className="text-ink-100">{r.title}</div>
                    <div className="truncate text-ink-400" title={r.detail}>
                      {r.detail}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <span className={`flex items-center gap-1.5 ${toneText[tone]}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${toneBg[tone]}`} />
                      <span className="capitalize">{r.severity}</span>
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-ink-300">
                    {ZONE_LABEL[r.zone]}
                    {r.entity_id && <span className="text-ink-400"> · {r.entity_id}</span>}
                    {r.camera_id && <span className="block font-mono text-[10.5px] text-ink-400">{r.camera_id}</span>}
                  </td>
                  <td className="max-w-[260px] px-3 py-2">
                    <StatusCell r={r} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-ink-300">{fmtDuration(r.active_s)}</td>
                </tr>
              );
            })}
            {!rows.length && !loading && (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-ink-400">
                  No alerts recorded{status !== 'all' || severity !== 'all' ? ' for these filters' : ' yet'}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {more && (
        <button
          onClick={() => void load(true)}
          disabled={loading}
          className="self-center rounded-md bg-ink-800 px-3 py-1.5 text-[11.5px] text-ink-200 hover:bg-ink-700 disabled:opacity-50"
        >
          Load older alerts
        </button>
      )}
    </div>
  );
}
