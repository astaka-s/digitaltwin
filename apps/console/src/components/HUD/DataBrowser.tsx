import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { NodeInfo, TreeNode } from '@platform/runtime';
import { useTwinStore } from '../../store/useTwinStore';
import { twin } from '../../twin/platform';
import { twinApi } from '../../scene/twinApi';
import { kindOf } from '../../scene/SceneManager';
import { Icon, timeAgo, toneBg, toneText } from './ui';
import { DataTable } from './DataTable';

/**
 * The twin as folders, like Finder's column view: Vehicles › Coal tippers ›
 * DT-21 › GPS Tracker › Location › Position. Every node, folders included, has
 * its own properties, shown in the pane on the right. Read-only for now.
 */

const KIND_ICON: Record<TreeNode['kind'], string> = {
  root: 'folder',
  category: 'folder',
  type: 'layers',
  object: 'cube',
  device: 'chip',
  package: 'folder',
  folder: 'folder',
  point: 'file',
};

const KIND_LABEL: Record<TreeNode['kind'], string> = {
  root: 'Twins',
  category: 'Domain',
  type: 'Twin type',
  object: 'Twin',
  device: 'Device',
  package: 'Data package',
  folder: 'Folder',
  point: 'Value',
};

const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');
const prefixes = (path: string) => {
  const seg = path ? path.split('/') : [];
  return ['', ...seg.map((_, i) => seg.slice(0, i + 1).join('/'))];
};

function iconOf(n: TreeNode) {
  if (n.kind === 'device' && /gps/i.test(n.label + n.path)) return 'gps';
  return n.icon && (n.kind === 'object' || n.kind === 'type') ? n.icon : KIND_ICON[n.kind];
}

/** Re-reads the tree every second while open, so values stay live. */
function useTick(on: boolean) {
  const [n, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [on]);
  return n;
}

export function DataBrowser() {
  const path = useTwinStore((s) => s.browsing);
  const setPath = useTwinStore((s) => s.setBrowsing);
  const table = useTwinStore((s) => s.browseTable);
  const openTable = useTwinStore((s) => s.openTable);
  const open = path !== null;
  // Table of the type being looked at, else the first type with objects.
  const tableTypeFor = () => {
    const id = path ? twin.tree.info(path)?.node.objectId : undefined;
    return (id && twin.get(id)?.type) || twin.definition.objectTypes.find((t) => t.id !== 'alert' && twin.objects.count(t.id) > 0)?.id || null;
  };
  const tick = useTick(open);
  const [query, setQuery] = useState('');
  const cols = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  // Columns: the top, then the inside of every folder on the way to the selection.
  const columns = useMemo(() => {
    if (path === null) return [];
    const out: { parent: string; nodes: TreeNode[] }[] = [];
    for (const p of prefixes(path)) {
      const nodes = twin.tree.children(p);
      if (!nodes.length) break;
      out.push({ parent: p, nodes });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, tick]);

  const info: NodeInfo | null = useMemo(() => (path ? twin.tree.info(path) : null), [path, tick]);
  const results = useMemo(() => (query.trim() ? twin.tree.search(query, 60) : []), [query, tick]);

  // Keep the newest column in view.
  useEffect(() => {
    const el = cols.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [columns.length]);

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (query) setQuery('');
        else setPath(null);
        return;
      }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || table) return;
      const here = path ?? '';
      const sibs = here ? twin.tree.children(parentOf(here)) : [];
      const i = sibs.findIndex((n) => n.path === here);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!here) {
          const first = twin.tree.children('')[0];
          if (first) setPath(first.path);
          return;
        }
        const next = sibs[Math.max(0, Math.min(sibs.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
        if (next) setPath(next.path);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const first = twin.tree.children(here)[0];
        if (first) setPath(first.path);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (here) setPath(parentOf(here));
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open, path, query, setPath, table]);

  if (path === null) return null;

  // Breadcrumbs, with each segment's label.
  const crumbs = prefixes(path)
    .slice(1)
    .map((p) => ({ path: p, label: twin.tree.children(parentOf(p)).find((n) => n.path === p)?.label ?? decodeURIComponent(p.split('/').pop()!) }));

  const showInTwin = (objectId: string) => {
    const o = twin.get(objectId);
    if (!o) return;
    // A device has no model of its own: show what it is installed in.
    const target = o.type === 'gps-tracker' && typeof o.props.installedIn === 'string' ? o.props.installedIn : objectId;
    useTwinStore.getState().setView('twin');
    useTwinStore.getState().select({ id: target, kind: kindOf(target) });
    twinApi.get()?.flyToEntity(target);
    setPath(null);
  };

  return createPortal(
    <div className="fixed inset-0 z-[280] grid place-items-center bg-ink-950/55 backdrop-blur-[2px]" onPointerDown={(e) => e.target === e.currentTarget && setPath(null)}>
      <div role="dialog" aria-label="Browse data" className="panel flex h-[min(620px,88vh)] w-[min(1120px,95vw)] flex-col overflow-hidden rounded-xl shadow-2xl shadow-black/60">
        {/* Title, path and search */}
        <div className="flex items-center gap-2 border-b border-ink-700/70 px-3 py-2">
          <Icon name="folder" className="h-4 w-4 shrink-0 text-amber" />
          <div role="group" aria-label="View" className="flex shrink-0 rounded-md border border-ink-700 p-0.5 text-[11.5px]">
            <button aria-pressed={!table} onClick={() => openTable(null)} className={`rounded px-2 py-0.5 ${!table ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-100'}`}>
              Folders
            </button>
            <button aria-pressed={!!table} onClick={() => openTable(table ?? tableTypeFor())} className={`rounded px-2 py-0.5 ${table ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-100'}`}>
              Table
            </button>
          </div>
          {table ? (
            <span className="flex-1 text-[12px] font-semibold text-ink-100">Objects table</span>
          ) : (
            <>
          <nav aria-label="Path" className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto text-[12px] whitespace-nowrap">
            <button onClick={() => setPath('')} className={`rounded px-1.5 py-0.5 hover:bg-ink-700 ${path ? 'text-ink-300' : 'font-semibold text-ink-100'}`}>
              Twins
            </button>
            {crumbs.map((c, i) => (
              <span key={c.path} className="flex items-center gap-0.5">
                <Icon name="chevron" className="h-3 w-3 text-ink-500" />
                <button onClick={() => setPath(c.path)} className={`rounded px-1.5 py-0.5 hover:bg-ink-700 ${i === crumbs.length - 1 ? 'font-semibold text-ink-100' : 'text-ink-300'}`}>
                  {c.label}
                </button>
              </span>
            ))}
          </nav>
          <label className="flex w-60 items-center gap-1.5 rounded-md border border-ink-700 bg-ink-900/70 px-2 py-1 focus-within:border-amber/60">
            <Icon name="search" className="h-3.5 w-3.5 text-ink-400" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find, e.g. DT-21 rpm" aria-label="Find a value" className="w-full bg-transparent text-[12px] text-ink-100 outline-none placeholder:text-ink-500" />
          </label>
            </>
          )}
          <button onClick={() => setPath(null)} aria-label="Close" className="grid h-7 w-7 place-items-center rounded-md text-ink-400 hover:bg-ink-700 hover:text-ink-100">
            <Icon name="close" className="h-3.5 w-3.5" />
          </button>
        </div>

        {table ? (
          <DataTable type={table} setType={(t) => openTable(t)} onShow={showInTwin} />
        ) : (
        <div className="flex min-h-0 flex-1">
          {/* Columns, or search results */}
          {query.trim() ? (
            <div className="min-w-0 flex-1 overflow-y-auto p-1.5" aria-label="Results">
              {results.length === 0 && <p className="p-4 text-[12px] text-ink-400">Nothing matches “{query}”.</p>}
              {results.map((n) => (
                <button
                  key={n.path}
                  onClick={() => (setPath(n.path), setQuery(''))}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-ink-700/60"
                >
                  <Icon name={iconOf(n)} className="h-4 w-4 shrink-0 text-ink-300" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] text-ink-100">{n.label}</span>
                    <span className="block truncate text-[10px] text-ink-500">{n.trail}</span>
                  </span>
                  {n.value !== undefined && <Value n={n} />}
                </button>
              ))}
            </div>
          ) : (
            <div ref={cols} className="flex min-w-0 flex-1 overflow-x-auto">
              {columns.map((c, ci) => (
                <ul key={c.parent || 'top'} role="listbox" aria-label={c.parent ? crumbs[ci - 1]?.label : 'Twins'} className="w-[230px] shrink-0 overflow-y-auto border-r border-ink-700/60 p-1">
                  {c.nodes.map((n) => {
                    const on = path === n.path || path.startsWith(n.path + '/');
                    return (
                      <li key={n.path}>
                        <button
                          role="option"
                          aria-selected={on}
                          onClick={() => setPath(n.path)}
                          onDoubleClick={() => n.objectId && (n.kind === 'object' || n.kind === 'device') && showInTwin(n.objectId)}
                          className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left ${on ? (path === n.path ? 'bg-amber/20' : 'bg-ink-700/70') : 'hover:bg-ink-700/40'}`}
                        >
                          <span className="relative shrink-0">
                            <Icon name={iconOf(n)} className={`h-4 w-4 ${n.kind === 'point' ? 'text-ink-400' : 'text-amber/80'}`} />
                            {n.level && n.level !== 'ok' && <span className={`absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full ${toneBg[n.level]}`} />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12px] text-ink-100">{n.label}</span>
                            {n.kind !== 'point' && n.sub && <span className="block truncate text-[10px] text-ink-500">{n.sub}</span>}
                          </span>
                          {n.kind === 'point' ? <Value n={n} /> : n.hasChildren && <Icon name="chevron" className="h-3 w-3 shrink-0 text-ink-500" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ))}
            </div>
          )}

          {/* Get Info: the selected node's own properties */}
          <aside aria-label="Info" className="w-[300px] shrink-0 overflow-y-auto border-l border-ink-700/70 bg-ink-900/40 p-3">
            {info ? <Info info={info} onShow={showInTwin} /> : <TopInfo />}
          </aside>
        </div>
        )}
        <div className="border-t border-ink-700/70 px-3 py-1.5 text-[10px] text-ink-500">
          {table ? 'Click a column to sort · click an object to show it in the twin · values update every second · Esc closes' : 'Arrow keys move · double-click an object to show it in the twin · Esc closes · read-only for now'}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Value({ n }: { n: TreeNode }) {
  return (
    <span className={`shrink-0 font-mono text-[11px] tabular-nums ${n.level && n.level !== 'ok' ? toneText[n.level] : 'text-ink-300'}`}>
      {n.value ?? '—'}
      {n.unit && n.value !== undefined && <span className="ml-0.5 text-ink-500">{n.unit}</span>}
    </span>
  );
}

function TopInfo() {
  const cats = twin.tree.children('');
  const n = cats.reduce((a, c) => a + (c.count ?? 0), 0);
  return (
    <div>
      <h3 className="text-[14px] font-semibold text-ink-100">Twins</h3>
      <p className="mt-1 text-[11px] text-ink-400">Every twin on the site, filed by domain. Folders are twins too: pick one to see its own properties.</p>
      <dl className="mt-3 space-y-1 text-[12px]">
        <Row label="Domains" value={String(cats.length)} />
        <Row label="Twins" value={String(n)} />
      </dl>
    </div>
  );
}

function Info({ info, onShow }: { info: NodeInfo; onShow: (id: string) => void }) {
  const n = info.node;
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [n.path]);
  const now = Date.now();
  return (
    <div>
      <div className="flex items-start gap-2">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-amber/12 text-amber">
          <Icon name={iconOf(n)} className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[14px] font-semibold text-ink-100">{n.label}</h3>
          <div className="text-[11px] text-ink-400">
            {KIND_LABEL[n.kind]}
            {n.sub && n.kind !== 'point' ? ` · ${n.sub}` : ''}
          </div>
        </div>
      </div>
      {info.description && <p className="mt-2 text-[11px] leading-snug text-ink-300">{info.description}</p>}
      <dl className="mt-3 space-y-1 text-[12px]">
        {info.fields.map((f) => (
          <Row key={f.label} label={f.label} value={f.value} unit={f.unit} level={f.level} />
        ))}
        {info.updatedAt && <Row label="Updated" value={timeAgo(info.updatedAt, now)} />}
      </dl>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {n.objectId && (n.kind === 'object' || n.kind === 'device') && (
          <button onClick={() => onShow(n.objectId!)} className="flex items-center gap-1 rounded-md bg-amber/15 px-2 py-1 text-[11px] text-amber hover:bg-amber/25">
            <Icon name="target" className="h-3.5 w-3.5" /> Show in twin
          </button>
        )}
        <button
          onClick={() => void navigator.clipboard?.writeText(decodeURIComponent(n.path)).then(() => setCopied(true))}
          className="flex items-center gap-1 rounded-md bg-ink-700/60 px-2 py-1 text-[11px] text-ink-200 hover:bg-ink-700"
        >
          <Icon name="copy" className="h-3.5 w-3.5" /> {copied ? 'Copied' : 'Copy path'}
        </button>
      </div>
      <p className="mt-2 break-all font-mono text-[10px] text-ink-500">{decodeURIComponent(n.path)}</p>
    </div>
  );
}

function Row({ label, value, unit, level }: { label: string; value: string; unit?: string; level?: 'ok' | 'warn' | 'alarm' }) {
  return (
    <div className="flex gap-2 border-b border-ink-800/80 pb-1">
      <dt className="w-24 shrink-0 text-ink-400">{label}</dt>
      <dd className={`min-w-0 flex-1 break-words ${level && level !== 'ok' ? toneText[level] : 'text-ink-100'}`}>
        {value}
        {unit && <span className="ml-1 text-ink-500">{unit}</span>}
      </dd>
    </div>
  );
}
