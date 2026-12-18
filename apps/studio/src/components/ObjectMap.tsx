import { useState } from 'react';
import { Icon } from '@platform/ui';
import type { GIn, GNode, GPart, ObjectGraph } from '../lib/objectGraph';

/**
 * One object and what is around it: what it sits in (above), its parts
 * (below), what it points to (left) and what points at it (right), with
 * alerts and, when down, the cause. Every box opens that object's page.
 */

const RING: Record<string, string> = { alarm: 'border-alarm/60', warn: 'border-warn/55', ok: 'border-ink-600' };
const DOT: Record<string, string> = { alarm: 'bg-alarm', warn: 'bg-warn', ok: 'bg-ok' };

function Box({ n, open, big }: { n: GNode; open: (type: string, id: string) => void; big?: boolean }) {
  return (
    <button
      onClick={() => open(n.type, n.id)}
      title={[`${n.typeLabel} ${n.id}`, n.status, n.alerts ? `${n.alerts} open alert${n.alerts > 1 ? 's' : ''}` : '', n.live ? '' : 'Not in the running twin'].filter(Boolean).join(' · ')}
      className={`flex min-w-0 items-center gap-2 rounded-lg border bg-ink-900 text-left transition hover:border-amber/60 ${RING[n.level ?? 'ok']} ${big ? 'w-full px-3.5 py-2.5' : 'px-2.5 py-1.5'}`}
    >
      <Icon name={n.icon} className={`shrink-0 text-ink-300 ${big ? 'h-5 w-5' : 'h-3.5 w-3.5'}`} />
      <span className="min-w-0">
        <span className={`block truncate font-mono ${big ? 'text-[14px] font-semibold text-ink-50' : 'text-[11.5px] text-ink-100'}`}>{n.id}</span>
        <span className="block truncate text-[10.5px] text-ink-400">{n.status ?? n.typeLabel}</span>
      </span>
      {(n.level || n.alerts > 0) && (
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {n.alerts > 0 && <Icon name="bell" className={`h-3 w-3 ${n.level === 'alarm' ? 'text-alarm' : 'text-warn'}`} />}
          {n.level && <span className={`h-1.5 w-1.5 rounded-full ${DOT[n.level]}`} />}
        </span>
      )}
    </button>
  );
}

function Parts({ parts, open }: { parts: GPart[]; open: (type: string, id: string) => void }) {
  return (
    <ul className="space-y-1.5">
      {parts.map((p) => (
        <li key={p.node.id}>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] text-ink-500">{p.how === 'runs-on' ? 'runs on it' : 'in it'}</span>
            <Box n={p.node} open={open} />
          </div>
          {p.children.length > 0 && (
            <div className="ml-6 mt-1.5 border-l border-ink-700 pl-2">
              <Parts parts={p.children} open={open} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function InGroup({ g, open }: { g: GIn; open: (type: string, id: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? g.nodes : g.nodes.slice(0, 6);
  const bad = g.nodes.filter((n) => n.level === 'alarm' || n.level === 'warn').length;
  return (
    <div>
      <div className="mb-1 flex items-baseline gap-1.5 text-[11px] text-ink-400">
        <Icon name="arrow" className="h-3 w-3 rotate-180 text-ink-500" />
        <span>
          <span className="text-ink-200">{g.nodes.length}</span> {g.typeLabel.toLowerCase()} · {g.label.toLowerCase()} it
        </span>
        {bad > 0 && <span className="text-warn">{bad} need attention</span>}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {shown.map((n) => (
          <Box key={n.id} n={n} open={open} />
        ))}
      </div>
      {g.nodes.length > shown.length && (
        <button className="mt-1 text-[11px] text-cctv hover:underline" onClick={() => setAll(true)}>
          Show all {g.nodes.length}
        </button>
      )}
    </div>
  );
}

export function ObjectMap({ g, live, open }: { g: ObjectGraph; live: boolean; open: (type: string, id: string) => void }) {
  const nothing = !g.hosts.length && !g.parts.length && !g.out.length && !g.in.length;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(220px,260px)_minmax(0,1fr)] items-start gap-4" aria-label="Around this object">
      {/* left: what it points to */}
      <div className="space-y-1.5 pt-10">
        <div className="text-[10.5px] uppercase tracking-[0.12em] text-ink-500">It points to</div>
        {g.out.map((o) => (
          <div key={`${o.label}/${o.node.id}`} className="flex items-center gap-2">
            <span className="w-[92px] shrink-0 truncate text-right text-[11px] text-ink-400" title={o.from === 'value' ? 'Read from its value' : 'Set in the register'}>
              {o.label}
            </span>
            <Icon name="arrow" className="h-3 w-3 shrink-0 rotate-180 text-amber" />
            <Box n={o.node} open={open} />
          </div>
        ))}
        {!g.out.length && <div className="text-[11.5px] text-ink-500">Nothing{live ? '' : ' known yet: open Vision to read its values'}.</div>}
      </div>

      {/* centre: hosts, the object, alerts and cause, parts */}
      <div className="flex flex-col items-stretch gap-2">
        {g.hosts.length > 0 && (
          <div className="space-y-1">
            <div className="text-center text-[10.5px] uppercase tracking-[0.12em] text-ink-500">It sits in</div>
            {[...g.hosts].reverse().map((h) => (
              <Box key={h.id} n={h} open={open} />
            ))}
            <div className="text-center text-ink-600">│</div>
          </div>
        )}
        <div className={`rounded-xl border-2 p-0.5 ${g.down || g.center.level === 'alarm' ? 'border-alarm/60' : g.center.level === 'warn' ? 'border-warn/50' : 'border-amber/50'}`}>
          <Box n={g.center} open={open} big />
        </div>
        {g.down && (
          <div className="rounded-md border border-alarm/40 bg-alarm/[0.07] px-2.5 py-1.5 text-[11.5px]">
            <div className="font-medium text-alarm">Down</div>
            {g.cause.length ? (
              <div className="mt-1 space-y-1">
                <div className="text-ink-300">Because of:</div>
                {g.cause.map((c) => (
                  <Box key={c.id} n={c} open={open} />
                ))}
              </div>
            ) : (
              <div className="text-ink-300">Its own data stopped arriving.</div>
            )}
          </div>
        )}
        {g.alerts.map((a, i) => (
          <div key={i} className={`flex items-start gap-1.5 rounded-md border px-2.5 py-1.5 text-[11.5px] ${a.level === 'alarm' ? 'border-alarm/40 text-alarm' : 'border-warn/40 text-warn'}`}>
            <Icon name="bell" className="mt-0.5 h-3 w-3 shrink-0" />
            <span className="text-ink-200">{a.title}</span>
          </div>
        ))}
        {g.parts.length > 0 && (
          <div>
            <div className="text-center text-ink-600">│</div>
            <div className="mb-1 text-center text-[10.5px] uppercase tracking-[0.12em] text-ink-500">Its parts</div>
            <Parts parts={g.parts} open={open} />
          </div>
        )}
        {nothing && <p className="text-center text-[11.5px] text-ink-500">No relations or parts {live ? 'yet' : 'known yet'}.</p>}
      </div>

      {/* right: what points at it */}
      <div className="space-y-3 pt-10">
        <div className="text-[10.5px] uppercase tracking-[0.12em] text-ink-500">Points at it</div>
        {g.in.map((x) => (
          <InGroup key={`${x.label}/${x.typeLabel}`} g={x} open={open} />
        ))}
        {!g.in.length && <div className="text-[11.5px] text-ink-500">{g.inKnown ? 'Nothing.' : 'Open Vision: the running twin tells which objects point here.'}</div>}
      </div>
    </div>
  );
}
