import { useEffect, useMemo, useRef, useState } from 'react';
import type { ObjectTypeDef, PackageDef, PropertyDef } from '@platform/contracts';
import { boundProperties, calculatedState, Relations, telemetryState, watchObjects, type WatchedObject } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { Button, Chip, Dot, Empty } from '../components/common';
import { consoleUrl } from '../components/Journey';
import { PartsTree, RelationsTable } from '../components/ObjectTables';
import { assetAreas, describeAsset, GROUP_ABOUT, GROUP_LABEL, valueMatches, type AssetInfo, type Origin, type ValueGroup, type ValueInfo } from '../lib/asset';
import { usesOf } from '../lib/model';
import { ago, listObjects, STATE_ABOUT, STATE_LABEL, type ObjectRow, type ObjectState } from '../lib/objects';
import { flatParts, partTree, registered, type PartNode } from '../lib/register';
import { isLive, useStudio, useWorking, WORKSPACE } from '../state/studio';

/**
 * Atlas › Assets: one page per kind of asset and per object. Everything about
 * it in one place: what it knows (each value with where it comes from and
 * what uses it), what it is connected to, and what watches it. The left tree
 * holds every type by area, each with its objects.
 */

const TONE: Record<ObjectState, 'ok' | 'warn' | 'alarm' | 'off'> = { live: 'ok', quiet: 'warn', waiting: 'off', draft: 'off', unknown: 'off', removed: 'alarm' };
const GROUPS: ValueGroup[] = ['readings', 'calculated', 'details'];

/** A value as people read it: its own decimals and unit; positions as x, y, z. */
export function fmt(p: PropertyDef, v: unknown): string {
  if (v === undefined || v === null || v === '') return '—';
  if (Array.isArray(v) && v.every((x) => typeof x === 'number')) return `${v.map((x) => (Math.round(x * 10) / 10).toLocaleString()).join(', ')}${p.unit ? ` ${p.unit}` : ''}`;
  if (typeof v === 'number') {
    const x = p.displayScale ? v * p.displayScale : v;
    const d = p.decimals ?? (Number.isInteger(x) ? 0 : Math.abs(x) < 10 ? 2 : Math.abs(x) < 1000 ? 1 : 0);
    return `${x.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d })}${p.unit ? ` ${p.unit}` : ''}`;
  }
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'object') return JSON.stringify(v).slice(0, 80);
  const e = p.enum?.find((x) => x.value === v);
  return `${e?.label ?? String(v)}${p.unit && typeof v !== 'string' ? ` ${p.unit}` : ''}`;
}

export function AssetsTab() {
  const def = useWorking();
  const published = useStudio((s) => s.published.definition);
  const report = useStudio((s) => s.report);
  const asset = useStudio((s) => s.asset);
  const openAsset = useStudio((s) => s.openAsset);
  const live = isLive(report);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);
  const rows = useMemo(() => listObjects(def, published, report, live, now), [def, published, report, live, now]);
  const typeId = asset && def.objectTypes.some((t) => t.id === asset.type) ? asset.type : (def.objectTypes.find((t) => t.id !== 'site')?.id ?? def.objectTypes[0]?.id);
  const objectRow = asset?.object ? rows.find((r) => r.id === asset.object && r.type === typeId) : undefined;

  return (
    <div className="grid h-full min-h-0 grid-cols-[270px_minmax(0,1fr)]">
      <AssetTree def={def} rows={rows} typeId={typeId} objectId={asset?.object} report={report} open={openAsset} />
      <main className="min-h-0 overflow-y-auto scroll-thin" key={`${typeId}/${asset?.object ?? ''}`}>
        {!typeId ? (
          <div className="p-6">
            <Empty title="No assets yet">Add a source, or a new object at the top.</Empty>
          </div>
        ) : asset?.object ? (
          <ObjectPage typeId={typeId} id={asset.object} row={objectRow} rows={rows} now={now} />
        ) : (
          <TypePage typeId={typeId} rows={rows.filter((r) => r.type === typeId)} now={now} />
        )}
      </main>
    </div>
  );
}

// ───────────────────────── the tree ─────────────────────────

function AssetTree({ def, rows, typeId, objectId, report, open }: { def: PackageDef; rows: ObjectRow[]; typeId?: string; objectId?: string; report: ReturnType<typeof useStudio.getState>['report']; open: (t: string, o?: string) => void }) {
  const [q, setQ] = useState('');
  const [opened, setOpened] = useState<Set<string>>(() => new Set(typeId ? [typeId] : []));
  const areas = useMemo(() => assetAreas(def), [def]);
  // Parts installed in an object (a GPS tracker in a truck) hang under it.
  const rel = useMemo(() => new Relations(def), [def]);
  const query = q.toLowerCase().trim();
  const byType = useMemo(() => {
    const m = new Map<string, ObjectRow[]>();
    for (const r of rows) m.set(r.type, [...(m.get(r.type) ?? []), r]);
    return m;
  }, [rows]);
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (typeId) setOpened((s) => (s.has(typeId) ? s : new Set([...s, typeId])));
  }, [typeId]);
  useEffect(() => {
    active.current?.scrollIntoView({ block: 'nearest' });
  }, [typeId, objectId]);
  const toggle = (id: string) => setOpened((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));

  // A search matches a type by name, by a value it has ("heading") or by one of its objects ("HT-04").
  const match = (t: ObjectTypeDef) => {
    if (!query) return { show: true, objects: byType.get(t.id) ?? [], hint: '' };
    const objs = (byType.get(t.id) ?? []).filter((r) => r.id.toLowerCase().includes(query));
    const named = `${t.label} ${t.plural} ${t.id}`.toLowerCase().includes(query);
    const vals = t.properties.filter((p) => `${p.label} ${p.id}`.toLowerCase().includes(query));
    return { show: named || objs.length > 0 || vals.length > 0, objects: named ? (byType.get(t.id) ?? []) : objs, hint: !named && vals.length ? vals.slice(0, 3).map((p) => p.label).join(', ') : '' };
  };

  return (
    <aside className="flex min-h-0 flex-col border-r border-ink-800">
      <div className="p-2.5">
        <div className="relative">
          <Icon name="search" className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-500" />
          <input className="field !pl-7" placeholder="Find an asset, an object or a value" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find an asset, an object or a value" />
        </div>
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3 scroll-thin" aria-label="Assets">
        {areas.map(({ area, types }) => {
          const shown = types.map((t) => ({ t, m: match(t) })).filter((x) => x.m.show);
          if (!shown.length) return null;
          return (
            <div key={area} className="mt-2 first:mt-0">
              <div className="px-2 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-500">{area}</div>
              {shown.map(({ t, m }) => {
                const objs = m.objects;
                const isOpen = (opened.has(t.id) || (!!query && objs.length > 0 && objs.length < 12)) && objs.length > 0;
                const liveN = report?.counts[t.id] ?? 0;
                const here = t.id === typeId && !objectId;
                return (
                  <div key={t.id}>
                    <div className={`flex items-center rounded-md ${here ? 'bg-ink-700/80' : 'hover:bg-ink-800'}`}>
                      <button className="grid h-7 w-5 shrink-0 place-items-center text-ink-500 hover:text-ink-200 disabled:opacity-0" disabled={!objs.length} onClick={() => toggle(t.id)} aria-label={`${isOpen ? 'Hide' : 'Show'} ${t.plural}`} aria-expanded={isOpen}>
                        <Icon name="chevron" className={`h-3 w-3 transition ${isOpen ? 'rotate-90' : ''}`} />
                      </button>
                      <button ref={here ? active : undefined} onClick={() => open(t.id)} className="flex min-w-0 flex-1 items-center gap-2 py-1.5 pr-2 text-left text-[12.5px]" aria-current={here ? 'page' : undefined}>
                        <Icon name={t.icon ?? 'cube'} className="h-3.5 w-3.5 shrink-0 text-ink-400" />
                        <span className="min-w-0 flex-1 truncate">
                          {t.label}
                          {m.hint && <span className="block truncate text-[10.5px] text-amber/80">has {m.hint}</span>}
                        </span>
                        <span className={`tabular text-[11px] ${liveN ? 'text-ink-300' : 'text-ink-500'}`} title={liveN ? `${liveN} live in Vision` : 'None live (or Vision is not open)'}>
                          {(byType.get(t.id)?.length ?? 0) || '—'}
                        </span>
                      </button>
                    </div>
                    {isOpen && (
                      <ul className="mb-1 ml-5 border-l border-ink-800 pl-1.5">
                        {objs.slice(0, 60).map((r) => {
                          const sel = r.type === typeId && r.id === objectId;
                          return (
                            <li key={r.id}>
                              <button ref={sel ? active : undefined} onClick={() => open(t.id, r.id)} title={STATE_LABEL[r.state]} className={`flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-[12px] ${sel ? 'bg-ink-700/80 text-ink-100' : 'text-ink-300 hover:bg-ink-800'}`} aria-current={sel ? 'page' : undefined}>
                                <Dot tone={TONE[r.state]} />
                                <span className="truncate font-mono text-[11.5px]">{r.id}</span>
                                {rel.hostOf(r.id) && <span className="ml-auto truncate text-[10.5px] text-ink-500">in {rel.hostOf(r.id)}</span>}
                              </button>
                              <TreeParts nodes={partTree(rel, r.id)} def={def} rows={rows} typeId={typeId} objectId={objectId} open={open} active={active} />
                            </li>
                          );
                        })}
                        {objs.length > 60 && <li className="px-2 py-1 text-[11px] text-ink-500">+{objs.length - 60} more: search for one</li>}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </nav>
      <p className="border-t border-ink-800 px-3 py-2 text-[11px] text-ink-400">Numbers are the objects of each kind. A green dot: its data arrived in the last 2 minutes.</p>
    </aside>
  );
}

/** An object's parts under it in the tree, each opening its own page. */
function TreeParts({ nodes, def, rows, typeId, objectId, open, active }: { nodes: PartNode[]; def: PackageDef; rows: ObjectRow[]; typeId?: string; objectId?: string; open: (t: string, o?: string) => void; active: React.RefObject<HTMLButtonElement | null> }) {
  if (!nodes.length) return null;
  return (
    <ul className="ml-3 border-l border-ink-800 pl-1.5">
      {nodes.map((n) => {
        const t = def.objectTypes.find((x) => x.id === n.type);
        const r = rows.find((x) => x.id === n.id);
        const sel = n.type === typeId && n.id === objectId;
        return (
          <li key={n.id}>
            <button
              ref={sel ? active : undefined}
              onClick={() => open(n.type, n.id)}
              title={`${t?.label ?? n.type}, ${n.how === 'runs-on' ? 'runs on' : 'installed in'} its parent${r ? ` · ${STATE_LABEL[r.state]}` : ''}`}
              className={`flex w-full items-center gap-1.5 rounded px-2 py-0.5 text-left text-[11.5px] ${sel ? 'bg-ink-700/80 text-ink-100' : 'text-ink-400 hover:bg-ink-800 hover:text-ink-200'}`}
              aria-current={sel ? 'page' : undefined}
            >
              <Icon name={t?.icon ?? 'chip'} className="h-3 w-3 shrink-0" />
              <span className="truncate font-mono">{n.id}</span>
              <span className="ml-auto truncate text-[10.5px] text-ink-500">{t?.label}</span>
            </button>
            <TreeParts nodes={n.children} def={def} rows={rows} typeId={typeId} objectId={objectId} open={open} active={active} />
          </li>
        );
      })}
    </ul>
  );
}

// ───────────────────────── a kind of asset ─────────────────────────

function TypePage({ typeId, rows, now }: { typeId: string; rows: ObjectRow[]; now: number }) {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const openAsset = useStudio((s) => s.openAsset);
  const select = useStudio((s) => s.select);
  const openDisplay = useStudio((s) => s.openDisplay);
  const a = useMemo(() => describeAsset(def, typeId), [def, typeId]);
  if (!a) return null;
  const t = a.type;
  const live = isLive(report);
  const sample = live ? report?.samples[t.id] : undefined;
  const liveN = rows.filter((r) => r.state === 'live').length;

  return (
    <div className="mx-auto max-w-[1180px] p-5">
      <Header
        icon={t.icon}
        title={t.plural || t.label}
        sub={
          <>
            {a.area} · {rows.length} {rows.length === 1 ? 'object' : 'objects'}
            {live ? ` · ${liveN} live` : ' · open Vision to see them live'}
          </>
        }
        description={t.description}
        chips={
          <>
            {a.shared.map((s) => (
              <Chip key={s.id} tone="amber" title={`Shared set: ${def.interfaces.find((i) => i.id === s.id)?.properties.join(', ')}`}>
                {s.label}
              </Chip>
            ))}
            {a.kits.map((k) => (
              <Chip key={k.id} tone="info" title={`Kit: ${k.parts.map((p) => p.label).join(', ')}`}>
                Kit · {k.label}
              </Chip>
            ))}
          </>
        }
        actions={
          <>
            <Button kind="outline" icon="edit" onClick={() => select({ kind: 'type', id: t.id }, 'ontology')} title="Add, rename or remove values; card and status setup">
              Edit this kind
            </Button>
            <Button kind="outline" icon="eye" onClick={() => openDisplay(t.id)} title="Its look on the 3D site">
              Look in Vision
            </Button>
          </>
        }
      />

      {rows.length > 0 && (
        <Section title={`Its objects (${rows.length})`}>
          <div className="flex flex-wrap gap-1.5">
            {rows.slice(0, 80).map((r) => (
              <button key={r.id} onClick={() => openAsset(t.id, r.id)} title={`${STATE_LABEL[r.state]}${r.seen ? ` · data ${ago(r.seen, now)}` : ''}`} className="flex items-center gap-1.5 rounded-md border border-ink-700 px-2 py-1 font-mono text-[11.5px] text-ink-200 hover:border-ink-500">
                <Dot tone={TONE[r.state]} />
                {r.id}
              </button>
            ))}
            {rows.length > 80 && <span className="self-center text-[11.5px] text-ink-400">+{rows.length - 80} more in the tree</span>}
          </div>
        </Section>
      )}

      <Values a={a} mode={{ kind: 'type', sample }} now={now} />
      <Connections a={a} />
      <Watched a={a} uses={usesOf(def, t)} />
      <Sources a={a} />
    </div>
  );
}

// ───────────────────────── one object ─────────────────────────

function ObjectPage({ typeId, id, row, rows, now }: { typeId: string; id: string; row?: ObjectRow; rows: ObjectRow[]; now: number }) {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const openAsset = useStudio((s) => s.openAsset);
  const openObject = useStudio((s) => s.openObject);
  const a = useMemo(() => describeAsset(def, typeId), [def, typeId]);
  const rel = useMemo(() => new Relations(def), [def]);
  const live = isLive(report);
  // Ask the running twin for this object in full, with its parts, host and links.
  const watch = useMemo(() => [id, ...flatParts(partTree(rel, id)).map((n) => n.id), ...(rel.hostOf(id) ? [rel.hostOf(id)!] : []), ...rel.links(id).map((l) => l.to)], [id, rel]);
  const watchKey = watch.join('|');
  useEffect(() => {
    const ids = watchKey.split('|');
    watchObjects(WORKSPACE, ids);
    const t = setInterval(() => watchObjects(WORKSPACE, ids), 120_000);
    return () => clearInterval(t);
  }, [watchKey]);
  if (!a) return null;
  const t = a.type;
  const w = live ? report?.objects?.[id] : undefined;
  const reg = registered(def, id);
  const name = reg?.name ?? (w?.props.name as string | undefined);
  const typeLabel = (x: string) => def.objectTypes.find((y) => y.id === x)?.label ?? x;

  return (
    <div className="mx-auto max-w-[1180px] p-5">
      <Header
        icon={t.icon}
        title={name ? `${name}` : id}
        sub={
          <>
            {name ? <span className="font-mono">{id}</span> : null}
            {name ? ' · ' : ''}
            <button className="text-amber hover:underline" onClick={() => openAsset(t.id)}>
              {t.label}
            </button>
            {rel.hostOf(id) && (
              <>
                {' · part of '}
                <button className="font-mono text-amber hover:underline" onClick={() => openAsset(rows.find((r) => r.id === rel.hostOf(id))?.type ?? t.id, rel.hostOf(id)!)}>
                  {rel.hostOf(id)}
                </button>
              </>
            )}
          </>
        }
        chips={
          row ? (
            <span className="flex items-center gap-1.5 text-[12px]" title={STATE_ABOUT[row.state]}>
              <Dot tone={TONE[row.state]} />
              {STATE_LABEL[row.state]}
              {row.seen ? <span className="text-ink-400">· data {ago(row.seen, now)}</span> : null}
            </span>
          ) : (
            <Chip tone="muted">{live ? 'Not in the running twin' : 'Vision not open'}</Chip>
          )
        }
        actions={
          <>
            <a href={consoleUrl(id)} target="twin-console" className="inline-flex items-center gap-1.5 rounded-md bg-amber px-2.5 py-1 text-[12px] font-semibold text-ink-950 hover:bg-amber/90">
              <Icon name="external" className="h-3.5 w-3.5" />
              Open in Vision
            </a>
            <Button kind="outline" icon="edit" onClick={() => openObject(id)} title="Register it, set its details, fit a kit, or remove it">
              Edit object
            </Button>
          </>
        }
      />
      {!live && <p className="mb-2 rounded-lg border border-ink-700 px-3 py-2 text-[12px] text-ink-300">Open Vision to see this object's values live. Below is what it knows and where each value comes from.</p>}

      <Values a={a} mode={{ kind: 'object', id, w, values: reg ? { ...(reg.attributes ?? {}), ...(reg.name ? { name: reg.name } : {}) } : {} }} now={now} />
      <Section title="Connected to">
        <PartsTree rel={rel} id={id} objects={live ? report?.objects : undefined} live={live} typeLabel={typeLabel} />
        <RelationsTable def={def} id={id} rel={rel} known={rows.map((r) => r.id)} editable={!!reg} objects={live ? report?.objects : undefined} />
      </Section>
      <Watched a={a} uses={usesOf(def, t)} />
      <Sources a={a} />
    </div>
  );
}

// ───────────────────────── shared parts ─────────────────────────

function Header({ icon, title, sub, description, chips, actions }: { icon?: string; title: React.ReactNode; sub: React.ReactNode; description?: string; chips?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-start gap-3">
      <div className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-ink-700 bg-ink-800">
        <Icon name={icon ?? 'cube'} className="h-5 w-5 text-amber" />
      </div>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[19px] font-semibold leading-tight">{title}</h2>
        <div className="mt-0.5 text-[12.5px] text-ink-400">{sub}</div>
        {description && <p className="mt-1 max-w-[760px] text-[12.5px] text-ink-300">{description}</p>}
        {chips && <div className="mt-2 flex flex-wrap items-center gap-1.5">{chips}</div>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-1.5">{actions}</div>}
    </header>
  );
}

function Section({ title, about, right, children }: { title: string; about?: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mb-6">
      <div className="mb-2 flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-[13px] font-semibold text-ink-100">{title}</h3>
          {about && <p className="text-[11.5px] text-ink-400">{about}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

type Mode = { kind: 'type'; sample?: { id: string; props: Record<string, unknown>; calc?: Record<string, unknown> } } | { kind: 'object'; id: string; w?: WatchedObject; values: Record<string, unknown> };

/** What it knows: every value by group, with where it comes from and what uses it. */
function Values({ a, mode, now }: { a: AssetInfo; mode: Mode; now: number }) {
  const def = useWorking();
  const [q, setQ] = useState('');
  const [openRow, setOpenRow] = useState<string | null>(null);
  const bound = useMemo(() => boundProperties(def, a.type), [def, a.type]);
  const query = q.toLowerCase().trim();
  const total = GROUPS.reduce((n, g) => n + a.values[g].length, 0);

  return (
    <Section
      title={`What it knows (${total} values)`}
      about={mode.kind === 'type' ? (mode.sample ? `Example values from ${mode.sample.id}, live.` : 'Open Vision to see example values live.') : undefined}
      right={
        <div className="relative w-[220px]">
          <Icon name="search" className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-500" />
          <input className="field !pl-7" placeholder="Find a value, e.g. speed" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a value" />
        </div>
      }
    >
      {GROUPS.map((g) => {
        const vals = a.values[g].filter((v) => !query || valueMatches(v, query));
        if (!vals.length) return null;
        return (
          <div key={g} className="mb-3 overflow-hidden rounded-lg border border-ink-700">
            <div className="flex items-baseline gap-2 border-b border-ink-700 bg-ink-850 px-3 py-1.5">
              <span className="text-[12px] font-semibold">{GROUP_LABEL[g]}</span>
              <span className="tabular text-[11px] text-ink-500">{vals.length}</span>
              <span className="truncate text-[11px] text-ink-400">{GROUP_ABOUT[g]}</span>
            </div>
            <table className="w-full table-fixed text-[12.5px]">
              <colgroup>
                <col className="w-[22%]" />
                <col className="w-[20%]" />
                <col />
                <col className="w-[20%]" />
              </colgroup>
              <thead className="text-left text-[10.5px] uppercase tracking-wider text-ink-500">
                <tr>
                  <th className="px-3 py-1 font-medium">Value</th>
                  <th className="px-2 py-1 font-medium">{mode.kind === 'type' ? 'Example now' : 'Now'}</th>
                  <th className="px-2 py-1 font-medium">Comes from</th>
                  <th className="px-3 py-1 font-medium">Used by</th>
                </tr>
              </thead>
              <tbody>
                {vals.map((v) => (
                  <ValueRow key={v.prop.id} v={v} a={a} mode={mode} now={now} bound={bound.has(v.prop.id)} open={openRow === v.prop.id} toggle={() => setOpenRow(openRow === v.prop.id ? null : v.prop.id)} jump={(id) => setOpenRow(id)} />
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
      {query && GROUPS.every((g) => !a.values[g].some((v) => valueMatches(v, query))) && <p className="text-[12px] text-ink-400">No value matches “{q}”.</p>}
    </Section>
  );
}

function ValueRow({ v, a, mode, now, bound, open, toggle, jump }: { v: ValueInfo; a: AssetInfo; mode: Mode; now: number; bound: boolean; open: boolean; toggle: () => void; jump: (id: string) => void }) {
  const select = useStudio((s) => s.select);
  const openAsset = useStudio((s) => s.openAsset);
  const report = useStudio((s) => s.report);
  const p = v.prop;
  const ref = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [open]);

  // The value now: a live example for a kind, the object's own value (and how fresh) for an object.
  let now_: React.ReactNode;
  if (mode.kind === 'type') {
    const s = mode.sample;
    now_ = <span className="tabular text-ink-200">{fmt(p, s ? (v.group === 'calculated' ? (s.calc?.[p.id] ?? s.props[p.id]) : s.props[p.id]) : undefined)}</span>;
  } else {
    const w = mode.w;
    const val = v.group === 'calculated' ? (w?.calc[p.id] ?? w?.props[p.id]) : (w?.props[p.id] ?? mode.values[p.id]);
    const at = w?.propsAt[p.id];
    const st = v.group === 'readings' ? telemetryState(p, at, bound, now) : v.group === 'calculated' && w ? calculatedState(w.calc[p.id] ?? w.props[p.id], w.calcErrors?.[p.id]) : null;
    const tone = !w ? 'off' : st === 'live' || st === 'ok' ? 'ok' : st === 'stale' || st === 'waiting' ? 'warn' : st === 'error' ? 'alarm' : 'off';
    now_ = (
      <span className="flex min-w-0 items-center gap-1.5">
        {st && <Dot tone={tone} />}
        <span className="tabular truncate text-ink-200">{fmt(p, val)}</span>
        {at ? <span className="shrink-0 text-[10.5px] text-ink-500">{ago(at, now)}</span> : null}
      </span>
    );
    if (w?.calcErrors?.[p.id]) now_ = <span className="text-[11.5px] text-alarm">{w.calcErrors[p.id]}</span>;
  }

  const uses: React.ReactNode[] = [];
  if (v.relation)
    uses.push(
      <button key="rel" onClick={(e) => (e.stopPropagation(), openAsset(v.relation!.to))} className="text-amber hover:underline" title={`${v.relation.link.label}: it names the ${v.relation.toLabel.toLowerCase()}`}>
        → {v.relation.toLabel}
      </button>,
    );
  if (v.onCard) uses.push(<Chip key="card">card</Chip>);
  if (v.rules.length) uses.push(<Chip key="rules" tone="warn">{v.rules.length === 1 ? 'a rule' : `${v.rules.length} rules`}</Chip>);
  if (v.kpis.length) uses.push(<Chip key="kpi" tone="ok">{v.kpis.length === 1 ? 'KPI' : `${v.kpis.length} KPIs`}</Chip>);
  if (v.feeds.length) uses.push(<span key="feeds" className="text-ink-400">→ {v.feeds.map((x) => x.label).join(', ')}</span>);

  const stats = (o: Origin) => (o.mapping ? report?.pipelines?.[o.mapping] : undefined);
  return (
    <>
      <tr ref={ref} onClick={toggle} className={`cursor-pointer border-t border-ink-800/70 align-top ${open ? 'bg-ink-800/70' : 'hover:bg-ink-800/40'}`} aria-expanded={open}>
        <td className="px-3 py-1.5">
          <div className="flex items-center gap-1.5">
            <Icon name="chevron" className={`h-2.5 w-2.5 shrink-0 text-ink-500 transition ${open ? 'rotate-90' : ''}`} />
            <span className="truncate text-ink-100">{p.label}</span>
            {v.identifier && <Chip tone="info" title="Identifier: incoming data naming this value lands on this object">ID</Chip>}
          </div>
        </td>
        <td className="px-2 py-1.5">{now_}</td>
        <td className="px-2 py-1.5">
          {v.origins.map((o, i) =>
            o.kind === 'stream' ? (
              <div key={i} className="min-w-0" title={`${o.text}${o.rate ? ` · ${o.rate}` : ''}`}>
                <div className="truncate text-ink-200">
                  {o.streamLabel}
                  {o.rate && <span className="text-ink-500"> · {o.rate}</span>}
                </div>
                <div className="truncate text-[11px] text-ink-500">{o.sourceLabel}</div>
              </div>
            ) : (
              <div key={i} className={`truncate ${o.kind === 'none' ? 'text-ink-500' : 'text-ink-300'}`} title={o.text}>
                {o.text}
              </div>
            ),
          )}
        </td>
        <td className="px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-1 text-[11.5px]">{uses.length ? uses : <span className="text-ink-600">—</span>}</div>
        </td>
      </tr>
      {open && (
        <tr className="bg-ink-800/40">
          <td colSpan={4} className="px-3 pb-3 pt-1 text-[12px]">
            <div className="grid gap-3 pl-4 md:grid-cols-2">
              <div>
                <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-500">Where it comes from</div>
                {v.origins.map((o, i) => (
                  <div key={i} className="mb-1.5 rounded-md border border-ink-700 bg-ink-900/60 px-2.5 py-1.5">
                    <div className="text-ink-100">{o.text}</div>
                    {o.kind === 'stream' && (
                      <>
                        <div className="text-[11.5px] text-ink-400">
                          read from <span className="font-mono text-ink-200">{o.from}</span>
                          {o.rate ? ` · ${o.rate}` : ''}
                          {stats(o) ? ` · ${stats(o)!.written.toLocaleString()} records written` : ''}
                        </div>
                        <div className="mt-1 flex gap-3 text-[11.5px]">
                          <button className="text-amber hover:underline" onClick={() => select({ kind: 'stream', source: o.source!, id: o.stream! }, 'sources')}>
                            Open the source
                          </button>
                          <button className="text-amber hover:underline" onClick={() => select({ kind: 'pipeline', id: o.mapping! }, 'pipelines')}>
                            How it is read
                          </button>
                        </div>
                      </>
                    )}
                    {o.kind === 'calculated' && p.derive && <div className="text-[11.5px] text-ink-400">by <span className="font-mono">{p.derive}</span></div>}
                  </div>
                ))}
                {v.inputs.length > 0 && (
                  <div className="mt-1 flex flex-wrap items-center gap-1 text-[11.5px] text-ink-400">
                    Inputs:
                    {v.inputs.map((x) => (
                      <button key={x.id} className="rounded border border-ink-700 px-1.5 text-ink-200 hover:border-ink-500" onClick={() => jump(x.id)}>
                        {x.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-500">What uses it</div>
                <ul className="space-y-1 text-ink-300">
                  {v.onCard && <li>Its card in Vision</li>}
                  {v.relation && (
                    <li>
                      {v.relation.link.label}: names the{' '}
                      <button className="text-amber hover:underline" onClick={() => openAsset(v.relation!.to)}>
                        {v.relation.toLabel.toLowerCase()}
                      </button>
                    </li>
                  )}
                  {v.feeds.map((x) => (
                    <li key={x.id}>
                      Worked into{' '}
                      <button className="text-amber hover:underline" onClick={() => jump(x.id)}>
                        {x.label}
                      </button>
                    </li>
                  ))}
                  {v.rules.map((r) => (
                    <li key={r.id}>
                      Rule “{r.label}” <span className="font-mono text-[11px] text-ink-400">{r.when}</span>
                    </li>
                  ))}
                  {v.kpis.map((k) => (
                    <li key={k.id}>KPI “{k.label}” in Vision's top bar</li>
                  ))}
                  {!v.onCard && !v.relation && !v.feeds.length && !v.rules.length && !v.kpis.length && <li className="text-ink-500">Nothing on screen yet: readable in the data browser and the API.</li>}
                </ul>
                <button className="mt-2 text-[11.5px] text-amber hover:underline" onClick={() => select({ kind: 'property', type: a.type.id, id: p.id }, 'ontology')}>
                  Edit this value (unit, limits, colours)
                </button>
                {p.description && <p className="mt-1 text-[11.5px] text-ink-400">{p.description}</p>}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function Connections({ a }: { a: AssetInfo }) {
  const def = useWorking();
  const openAsset = useStudio((s) => s.openAsset);
  const go = (id: string) => (def.objectTypes.some((t) => t.id === id) ? openAsset(id) : undefined);
  if (!a.connections.length && !a.kits.length && !a.partOf.length) return null;
  return (
    <Section title="Connected to" about="How this kind of asset relates to others on the site.">
      <div className="grid gap-2 md:grid-cols-2">
        {a.connections.map((c) => (
          <button key={`${c.dir}:${c.link.id}`} onClick={() => go(c.other)} className="flex items-center gap-2 rounded-lg border border-ink-700 px-3 py-2 text-left text-[12.5px] hover:border-ink-500">
            <Icon name={def.objectTypes.find((t) => t.id === c.other)?.icon ?? 'link'} className="h-4 w-4 shrink-0 text-ink-400" />
            <span className="min-w-0 flex-1">
              <span className="text-ink-100">{c.text}</span>
              <span className="block text-[11px] text-ink-400">
                {c.link.cardinality.replace(/-/g, ' ')}
                {c.link.resolve.by === 'property' ? ` · through “${c.link.resolve.property}”` : ''}
              </span>
            </span>
          </button>
        ))}
        {a.kits.map((k) => (
          <div key={k.id} className="rounded-lg border border-ink-700 px-3 py-2 text-[12.5px]">
            <div className="text-ink-100">Kit · {k.label}</div>
            <div className="mt-1 flex flex-wrap gap-1">
              {k.parts.map((p) => (
                <button key={p.slot} onClick={() => go(p.type)} className="rounded border border-ink-700 px-1.5 text-[11.5px] text-ink-200 hover:border-ink-500">
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        ))}
        {a.partOf.map((p) => (
          <div key={`${p.kit.id}:${p.slot}`} className="rounded-lg border border-ink-700 px-3 py-2 text-[12.5px]">
            <span className="text-ink-100">Part of the {p.kit.label} kit</span>
            <span className="block text-[11px] text-ink-400">
              as {p.slot}, fitted to {p.hosts.join(', ')}
            </span>
          </div>
        ))}
      </div>
    </Section>
  );
}

function Watched({ a, uses }: { a: AssetInfo; uses: { where: string; detail: string }[] }) {
  const select = useStudio((s) => s.select);
  const shown = uses.filter((u) => u.where !== 'Link' && u.where !== 'KPI' && u.where !== 'Action');
  if (!a.rules.length && !a.kpis.length && !a.actions.length && !shown.length) return null;
  return (
    <Section title="Watched by and shown in" about="Rules that raise alerts on it, KPIs read from it, what people can do with it, and where Vision shows it.">
      <div className="grid gap-2 md:grid-cols-2">
        {a.rules.map((r) => (
          <button key={r.id} onClick={() => select(null, 'rules')} className="rounded-lg border border-ink-700 px-3 py-2 text-left text-[12.5px] hover:border-ink-500">
            <div className="flex items-center gap-1.5">
              <Icon name="bell" className="h-3.5 w-3.5 text-warn" />
              <span className="text-ink-100">{r.label}</span>
              <Chip tone={r.severity === 'critical' ? 'alarm' : r.severity === 'warning' ? 'warn' : 'info'}>{r.severity}</Chip>
              {!r.enabled && <Chip>off</Chip>}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-ink-400">
              when {r.when}
              {r.forSeconds ? ` for ${r.forSeconds} s` : ''}
            </div>
          </button>
        ))}
        {a.kpis.map((k) => (
          <div key={k.id} className="rounded-lg border border-ink-700 px-3 py-2 text-[12.5px]">
            <div className="flex items-center gap-1.5">
              <Icon name="gauge" className="h-3.5 w-3.5 text-ok" />
              <span className="text-ink-100">KPI · {k.label}</span>
            </div>
            <div className="mt-0.5 text-[11px] text-ink-400">
              {k.objectId} · {k.valueExpr ?? k.property}
            </div>
          </div>
        ))}
        {a.actions.map((x) => (
          <div key={x.id} className="rounded-lg border border-ink-700 px-3 py-2 text-[12.5px]">
            <div className="text-ink-100">Action · {x.label}</div>
            {x.description && <div className="mt-0.5 text-[11px] text-ink-400">{x.description}</div>}
          </div>
        ))}
        {shown.map((u, i) => (
          <div key={i} className="rounded-lg border border-ink-700 px-3 py-2 text-[12.5px]">
            <div className="text-ink-100">{u.where}</div>
            <div className="mt-0.5 text-[11px] text-ink-400">{u.detail}</div>
          </div>
        ))}
      </div>
    </Section>
  );
}

function Sources({ a }: { a: AssetInfo }) {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const select = useStudio((s) => s.select);
  if (!a.sources.length) return null;
  return (
    <Section title="Its systems" about="The sources that send its data, and their streams.">
      <div className="grid gap-2 md:grid-cols-2">
        {a.sources.map((s) => {
          const st = report?.sources.find((x) => x.sourceId === s.id);
          const tone = !st || !isLive(report) ? 'off' : st.state === 'ok' ? 'ok' : st.state === 'degraded' ? 'warn' : st.state === 'down' ? 'alarm' : 'off';
          const src = def.sources.find((x) => x.id === s.id);
          return (
            <button key={s.id} onClick={() => select({ kind: 'source', id: s.id }, 'sources')} className="rounded-lg border border-ink-700 px-3 py-2 text-left text-[12.5px] hover:border-ink-500">
              <div className="flex items-center gap-1.5">
                <Dot tone={tone} />
                <span className="text-ink-100">{s.label}</span>
                {st && isLive(report) && <span className="text-[11px] text-ink-400">{st.state}</span>}
              </div>
              {src?.owner && <div className="text-[11px] text-ink-500">{[src.owner, src.location].filter(Boolean).join(' · ')}</div>}
              <div className="mt-1 flex flex-wrap gap-1">
                {s.streams.map((x) => (
                  <Chip key={x.id}>
                    {x.label}
                    {x.rate ? ` · ${x.rate}` : ''}
                  </Chip>
                ))}
              </div>
            </button>
          );
        })}
      </div>
    </Section>
  );
}
