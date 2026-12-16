import { Fragment, useMemo, useState } from 'react';
import { Icon } from '@platform/ui';
import type { RuntimeReport } from '@platform/runtime';
import { isLive, useStudio, useWorking } from '../state/studio';
import { LANES, type LaneId, type StepData, type Tone } from './graph';
import { flowRows, rowsCsv, type FlowRow, type Link } from './rows';
import { SettingsPanel } from './SettingsPanel';

/**
 * The flow canvas as a table: one row per step, everything open, with what
 * feeds it and what it feeds. Same graph as the canvas, so they always agree.
 */

const TONE_DOT: Record<Tone, string> = { ok: 'bg-ok', warn: 'bg-warn', alarm: 'bg-alarm', off: 'bg-ink-500', idle: 'bg-ink-400' };
const SETTINGS = new Set<StepData['kind']>(['pipeline', 'rule', 'source', 'type', 'historian', 'webhook']);
const TONE_RANK: Record<string, number> = { alarm: 0, warn: 1, ok: 2, idle: 3, off: 4 };

type SortKey = 'stage' | 'kind' | 'name' | 'status' | 'activity';
const num = (s?: string) => {
  const m = s?.replace(/,/g, '').match(/[\d.]+/);
  return m ? parseFloat(m[0]) : -1;
};

export function FlowTable({ rates, onCanvas, onShow }: { rates: Record<string, number>; onCanvas: () => void; onShow: (id: string, openKey?: string) => void }) {
  const def = useWorking();
  const report: RuntimeReport | null = useStudio((s) => s.report);
  const select = useStudio((s) => s.select);
  const setTab = useStudio((s) => s.setTab);
  const live = isLive(report);
  const rows = useMemo(() => flowRows(def, report, live, rates), [def, report, live, rates]);
  const [q, setQ] = useState('');
  const [lanes, setLanes] = useState<Set<LaneId>>(new Set());
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'stage', desc: false });
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [settings, setSettings] = useState<string | null>(null);

  const counts = useMemo(() => {
    const c = new Map<LaneId, number>();
    for (const r of rows) c.set(r.lane, (c.get(r.lane) ?? 0) + 1);
    return c;
  }, [rows]);

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const text = (r: FlowRow) =>
      [r.title, r.sub, r.kindLabel, r.stage, r.status, r.badge, ...r.from.map((l) => l.title), ...r.to.map((l) => l.title), ...r.details.flat()].join(' ').toLowerCase();
    const out = rows.filter((r) => (!lanes.size || lanes.has(r.lane)) && words.every((w) => text(r).includes(w)));
    const cmp: Record<SortKey, (a: FlowRow, b: FlowRow) => number> = {
      stage: (a, b) => a.order - b.order,
      kind: (a, b) => a.kindLabel.localeCompare(b.kindLabel) || a.order - b.order,
      name: (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }),
      status: (a, b) => (TONE_RANK[a.tone ?? ''] ?? 9) - (TONE_RANK[b.tone ?? ''] ?? 9) || a.order - b.order,
      activity: (a, b) => num(a.badge) - num(b.badge) || a.order - b.order,
    };
    out.sort(cmp[sort.key]);
    if (sort.desc) out.reverse();
    return out;
  }, [rows, q, lanes, sort]);

  const goTo = (id: string) => {
    const r = rows.find((x) => x.id === id);
    if (!r) return;
    if (!shown.some((x) => x.id === id)) {
      setQ('');
      setLanes(new Set());
    }
    setOpenRow(id);
    setFlash(id);
    setTimeout(() => setFlash((f) => (f === id ? null : f)), 1400);
    requestAnimationFrame(() => document.getElementById(`flow-row-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  };

  const openPage = (d: StepData) => (d.open?.sel ? select(d.open.sel, d.open.tab) : d.open?.tab ? setTab(d.open.tab) : undefined);

  const exportCsv = () => {
    const blob = new Blob([rowsCsv(shown)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `twin-flow-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const th = (key: SortKey, label: string, cls = '') => (
    <th className={`sticky top-0 z-[1] border-b border-ink-700 bg-ink-900 px-3 py-2 text-left font-medium ${cls}`}>
      <button
        onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : false }))}
        className="inline-flex items-center gap-1 text-[10.5px] uppercase tracking-[0.1em] text-ink-400 hover:text-ink-100"
        aria-label={`Sort by ${label}`}
      >
        {label}
        {sort.key === key && <span aria-hidden>{sort.desc ? '↓' : '↑'}</span>}
      </button>
    </th>
  );

  const chips = (ls: Link[]) =>
    ls.length ? (
      <div className="flex flex-wrap gap-1">
        {ls.slice(0, 4).map((l) => (
          <button
            key={`${l.id}|${l.label ?? ''}`}
            onClick={(e) => {
              e.stopPropagation();
              goTo(l.id);
            }}
            title={`Go to ${l.title}${l.label ? ` (${l.label})` : ''}`}
            className={`max-w-[180px] truncate rounded border px-1.5 py-px text-[11px] hover:border-ink-400 hover:text-ink-100 ${l.live ? 'border-ok/50 text-ink-100' : 'border-ink-700 text-ink-300'}`}
          >
            {l.live && <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-ok align-middle" />}
            {l.title}
            {l.label && <span className="text-ink-400"> · {l.label}</span>}
          </button>
        ))}
        {ls.length > 4 && <span className="px-1 text-[11px] text-ink-400">+{ls.length - 4} more</span>}
      </div>
    ) : (
      <span className="text-ink-500">–</span>
    );

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-800 px-4 py-2.5">
        <ViewSwitch view="table" onCanvas={onCanvas} />
        <label className="relative">
          <Icon name="search" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter steps…"
            aria-label="Filter the flow table"
            className="field w-[260px] !pl-8"
          />
        </label>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Stages">
          {LANES.filter((l) => counts.get(l.id)).map((l) => {
            const on = lanes.has(l.id);
            return (
              <button
                key={l.id}
                aria-pressed={on}
                onClick={() =>
                  setLanes((s) => {
                    const n = new Set(s);
                    if (on) n.delete(l.id);
                    else n.add(l.id);
                    return n;
                  })
                }
                title={l.about}
                className={`rounded-full border px-2.5 py-0.5 text-[11.5px] ${on ? 'border-amber bg-amber/15 text-ink-100' : 'border-ink-700 text-ink-300 hover:border-ink-500'}`}
              >
                {l.title} <span className="text-ink-400">{counts.get(l.id)}</span>
              </button>
            );
          })}
        </div>
        <span className="ml-auto text-[11.5px] text-ink-400">
          {shown.length === rows.length ? `${rows.length} steps` : `${shown.length} of ${rows.length} steps`}
          {live ? ' · live' : ' · open Vision to see data move'}
        </span>
        <button onClick={exportCsv} className="flex items-center gap-1.5 rounded-md border border-ink-700 px-2.5 py-1 text-[12px] text-ink-200 hover:bg-ink-800">
          <Icon name="download" className="h-3.5 w-3.5" /> CSV
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto scroll-thin">
        <table className="w-full border-separate border-spacing-0 text-[12.5px]" aria-label="Flow table">
          <thead>
            <tr>
              {th('stage', 'Stage', 'w-[120px]')}
              {th('kind', 'Kind', 'w-[120px]')}
              {th('name', 'Name')}
              {th('status', 'Status', 'w-[120px]')}
              {th('activity', 'Activity', 'w-[110px]')}
              <th className="sticky top-0 z-[1] border-b border-ink-700 bg-ink-900 px-3 py-2 text-left text-[10.5px] font-medium uppercase tracking-[0.1em] text-ink-400">Fed by</th>
              <th className="sticky top-0 z-[1] border-b border-ink-700 bg-ink-900 px-3 py-2 text-left text-[10.5px] font-medium uppercase tracking-[0.1em] text-ink-400">Feeds</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => {
              const open = openRow === r.id;
              const newStage = sort.key === 'stage' && !sort.desc && (i === 0 || shown[i - 1].lane !== r.lane);
              return (
                <Fragment key={r.id}>
                  <tr
                    id={`flow-row-${r.id}`}
                    onClick={() => setOpenRow(open ? null : r.id)}
                    aria-expanded={open}
                    className={`cursor-pointer align-top transition-colors ${flash === r.id ? 'bg-amber/20' : open ? 'bg-ink-850' : 'hover:bg-ink-850'}`}
                  >
                    <td className={`border-b border-ink-800 px-3 py-2 ${newStage ? 'font-medium text-ink-100' : 'text-ink-400'}`}>{r.stage}</td>
                    <td className="border-b border-ink-800 px-3 py-2 text-ink-300">{r.kindLabel}</td>
                    <td className="border-b border-ink-800 px-3 py-2">
                      <div className={`flex items-center gap-1.5 text-ink-100 ${r.openKey ? 'pl-3' : ''}`}>
                        <Icon name={r.data.icon} className="h-3.5 w-3.5 shrink-0 text-amber" />
                        <span className="font-medium">{r.title}</span>
                      </div>
                      {r.sub && <div className={`mt-0.5 max-w-[360px] truncate text-[11.5px] text-ink-400 ${r.openKey ? 'pl-3' : ''}`}>{r.sub}</div>}
                    </td>
                    <td className="border-b border-ink-800 px-3 py-2">
                      {r.tone ? (
                        <span className="inline-flex items-center gap-1.5 text-ink-200">
                          <span className={`h-2 w-2 rounded-full ${TONE_DOT[r.tone]}`} />
                          {r.status}
                        </span>
                      ) : (
                        <span className="text-ink-500">–</span>
                      )}
                    </td>
                    <td className="border-b border-ink-800 px-3 py-2 font-mono text-[12px] text-ink-200 tabular-nums">{r.badge ?? <span className="text-ink-500">–</span>}</td>
                    <td className="border-b border-ink-800 px-3 py-2">{chips(r.from)}</td>
                    <td className="border-b border-ink-800 px-3 py-2">{chips(r.to)}</td>
                  </tr>
                  {open && (
                    <tr className="bg-ink-850">
                      <td colSpan={7} className="border-b border-ink-700 px-3 pb-3 pt-1">
                        <div className="flex flex-wrap items-start gap-6 pl-[240px]">
                          {r.details.length > 0 && (
                            <dl className="grid min-w-[280px] max-w-[520px] grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[12px]">
                              {r.details.map(([k, v]) => (
                                <Fragment key={k}>
                                  <dt className="text-ink-400">{k}</dt>
                                  <dd className="break-words text-ink-100">{v}</dd>
                                </Fragment>
                              ))}
                            </dl>
                          )}
                          {(r.from.length > 4 || r.to.length > 4) && (
                            <div className="max-w-[420px] text-[12px] text-ink-300">
                              {r.from.length > 4 && <p>Fed by: {r.from.map((l) => l.title).join(', ')}</p>}
                              {r.to.length > 4 && <p className="mt-1">Feeds: {r.to.map((l) => l.title).join(', ')}</p>}
                            </div>
                          )}
                          <div className="flex flex-wrap gap-2">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                onShow(r.id, r.openKey);
                              }}
                              className="flex items-center gap-1.5 rounded-md border border-ink-700 px-3 py-1.5 text-[12px] text-ink-200 hover:bg-ink-800"
                            >
                              <Icon name="flow" className="h-3.5 w-3.5" /> Show in diagram
                            </button>
                            {SETTINGS.has(r.kind) && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSettings(r.id);
                                }}
                                className="flex items-center gap-1.5 rounded-md bg-amber px-3 py-1.5 text-[12px] font-medium text-ink-950 hover:bg-amber/90"
                              >
                                <Icon name="edit" className="h-3.5 w-3.5" /> Settings
                              </button>
                            )}
                            {r.data.open &&
                              (r.data.open.href ? (
                                <a href={r.data.open.href} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-md border border-ink-700 px-3 py-1.5 text-[12px] text-ink-200 hover:bg-ink-800">
                                  {r.data.open.label} <Icon name="external" className="h-3.5 w-3.5" />
                                </a>
                              ) : (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openPage(r.data);
                                  }}
                                  className="flex items-center gap-1.5 rounded-md border border-ink-700 px-3 py-1.5 text-[12px] text-ink-200 hover:bg-ink-800"
                                >
                                  {r.data.open.label} <Icon name="arrow" className="h-3.5 w-3.5" />
                                </button>
                              ))}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {!shown.length && <p className="px-4 py-10 text-center text-[12.5px] text-ink-400">Nothing matches. Clear the filter or the stage chips.</p>}
      </div>

      {settings && (
        <SettingsPanel
          node={settings}
          onClose={() => setSettings(null)}
          onOpenPage={(() => {
            const d = rows.find((r) => r.id === settings)?.data;
            return d?.open && !d.open.href ? () => openPage(d) : undefined;
          })()}
        />
      )}
    </div>
  );
}

/** Diagram | Table, the same switch in both views ("Canvas" is already the page's name). */
export function ViewSwitch({ view, onCanvas, onTable }: { view: 'canvas' | 'table'; onCanvas?: () => void; onTable?: () => void }) {
  const b = (on: boolean) => `flex items-center gap-1.5 rounded px-2 py-0.5 text-[12px] ${on ? 'bg-ink-700 text-ink-100' : 'text-ink-300 hover:text-ink-100'}`;
  return (
    <div role="group" aria-label="View" className="flex items-center rounded-md border border-ink-700 p-0.5">
      <button aria-pressed={view === 'canvas'} onClick={onCanvas} className={b(view === 'canvas')}>
        <Icon name="flow" className="h-3.5 w-3.5" /> Diagram
      </button>
      <button aria-pressed={view === 'table'} onClick={onTable} className={b(view === 'table')}>
        <Icon name="table" className="h-3.5 w-3.5" /> Table
      </button>
    </div>
  );
}
