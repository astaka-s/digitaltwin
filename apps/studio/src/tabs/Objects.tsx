import { useEffect, useMemo, useState } from 'react';
import { Relations, watchObjects } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { Button, Chip, Dot, Empty } from '../components/common';
import { consoleUrl } from '../components/Journey';
import { exampleType } from '../lib/industry';
import { feedsOf } from '../lib/model';
import { ago, listObjects, removalPlan, STATE_ABOUT, STATE_LABEL, type ObjectRow, type ObjectState } from '../lib/objects';
import { flatParts, kitsFor, partTree, registered } from '../lib/register';
import { isLive, useStudio, useWorking, WORKSPACE } from '../state/studio';
import { KindTables, PartsTree, readyLine, ReadyBox, RelationsTable } from '../components/ObjectTables';
import { RegisterPanel } from '../components/RegisterPanel';

/**
 * Objects: every vehicle, pump, PLC or camera the twin knows, one row each.
 * The ones added in Studio show at once (in the draft, then waiting for
 * their first data); the ones Vision holds show with when their data last
 * changed.
 */

const TONE: Record<ObjectState, 'ok' | 'warn' | 'alarm' | 'off'> = { live: 'ok', quiet: 'warn', waiting: 'off', draft: 'off', unknown: 'off', removed: 'alarm' };
const STATES: ObjectState[] = ['live', 'quiet', 'waiting', 'unknown', 'draft', 'removed'];

export function ObjectsTab() {
  const def = useWorking();
  const published = useStudio((s) => s.published.definition);
  const report = useStudio((s) => s.report);
  const focus = useStudio((s) => s.objectFocus);
  const openObject = useStudio((s) => s.openObject);
  const live = isLive(report);
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [state, setState] = useState<ObjectState | ''>('');
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);

  const rows = useMemo(() => listObjects(def, published, report, live, now), [def, published, report, live, now]);
  const typeLabel = (id: string) => def.objectTypes.find((t) => t.id === id)?.label ?? id;
  const shown = rows.filter((r) => (!type || r.type === type) && (!state || r.state === state) && (!q || `${r.id} ${typeLabel(r.type)}`.toLowerCase().includes(q.toLowerCase().trim())));
  const counts = Object.fromEntries(STATES.map((s) => [s, rows.filter((r) => (!type || r.type === type) && r.state === s).length])) as Record<ObjectState, number>;
  const types = [...new Set(rows.map((r) => r.type))].sort((a, b) => typeLabel(a).localeCompare(typeLabel(b)));
  const picked = rows.find((r) => r.id === focus) ?? null;
  const rel = useMemo(() => new Relations(def), [def]);
  const [registering, setRegistering] = useState(false);
  // Ask the running twin for the shown object in full: it, its parts, its host and what it needs.
  const watch = useMemo(() => (picked ? [picked.id, ...flatParts(partTree(rel, picked.id)).map((n) => n.id), ...(rel.hostOf(picked.id) ? [rel.hostOf(picked.id)!] : []), ...rel.links(picked.id).map((l) => l.to)] : []), [picked, rel]);
  const watchKey = watch.join('|');
  useEffect(() => {
    if (!watchKey) return;
    const ids = watchKey.split('|');
    watchObjects(WORKSPACE, ids);
    const t = setInterval(() => watchObjects(WORKSPACE, ids), 120_000);
    return () => clearInterval(t);
  }, [watchKey]);

  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_460px]">
      <div className="flex min-h-0 flex-col">
        <div className="shrink-0 border-b border-ink-800 px-4 py-3">
          <h2 className="text-[15px] font-semibold">Objects</h2>
          <p className="mt-0.5 max-w-[760px] text-[12px] text-ink-400">
            Every object the twin knows. What you add shows here at once, before its data arrives. The objects Vision runs show with the time their data last changed.
            {!live && ' Vision is not open, so only the objects named in the definitions are listed.'}
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <div className="relative w-[240px] shrink-0">
              <Icon name="search" className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-500" />
              <input className="field !pl-7" placeholder="Find an object, e.g. DT-05" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find an object" />
            </div>
            <div className="w-[210px] shrink-0">
            <select className="field" value={type} onChange={(e) => setType(e.target.value)} aria-label="Twin type">
              <option value="">All types ({rows.length})</option>
              {types.map((t) => (
                <option key={t} value={t}>
                  {typeLabel(t)} ({rows.filter((r) => r.type === t).length})
                </option>
              ))}
            </select>
            </div>
            <Button kind="outline" icon="plus" onClick={() => setRegistering(true)} title="Name an object and its fixed details, alone or with a kit of parts">
              Register object
            </Button>
            <a
              href={`../?table=${encodeURIComponent(type || picked?.type || exampleType(def)?.id || '')}`}
              target="twin-console"
              title="Every object of a type with all its values, live, in Vision's data browser"
              className="order-last ml-auto inline-flex items-center gap-1.5 rounded-md border border-ink-600 px-2.5 py-1 text-[12px] text-ink-200 hover:border-ink-500"
            >
              <Icon name="layers" className="h-3.5 w-3.5" />
              Values as a table (Vision)
              <Icon name="external" className="h-3 w-3 text-ink-400" />
            </a>
            <div className="flex flex-wrap gap-1" role="group" aria-label="State">
              {STATES.filter((s) => counts[s] || state === s).map((s) => (
                <button
                  key={s}
                  onClick={() => setState(state === s ? '' : s)}
                  aria-pressed={state === s}
                  title={STATE_ABOUT[s]}
                  className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] ${state === s ? 'border-amber/60 bg-amber/10 text-amber' : 'border-ink-700 text-ink-300 hover:border-ink-500'}`}
                >
                  <Dot tone={TONE[s]} />
                  {STATE_LABEL[s]} <span className="tabular text-ink-500">{counts[s]}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
          {shown.length ? (
            <table className="w-full text-[12.5px]">
              <thead className="sticky top-0 bg-ink-900 text-left text-[10.5px] uppercase tracking-wider text-ink-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Object</th>
                  <th className="px-2 py-2 font-medium">Type</th>
                  <th className="px-2 py-2 font-medium">State</th>
                  <th className="px-2 py-2 font-medium">Part of</th>
                  <th className="px-2 py-2 font-medium">Named by</th>
                  <th className="px-4 py-2 text-right font-medium">Last data</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr
                    key={`${r.type}/${r.id}`}
                    onClick={() => openObject(r.id)}
                    aria-selected={picked === r}
                    className={`cursor-pointer border-t border-ink-800/70 ${picked === r ? 'bg-ink-700/60' : 'hover:bg-ink-800/60'}`}
                  >
                    <td className="px-4 py-1.5 font-medium">{r.id}</td>
                    <td className="px-2 py-1.5 text-ink-300">{typeLabel(r.type)}</td>
                    <td className="px-2 py-1.5">
                      <span className="flex items-center gap-1.5" title={STATE_ABOUT[r.state]}>
                        <Dot tone={TONE[r.state]} />
                        <span className={r.state === 'live' ? 'text-ink-200' : 'text-ink-400'}>{STATE_LABEL[r.state]}</span>
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-ink-400">{rel.hostOf(r.id) ?? ''}</td>
                    <td className="max-w-[300px] truncate px-2 py-1.5 text-ink-400">{r.origins[0]?.text ?? 'Its own records'}</td>
                    <td className="tabular px-4 py-1.5 text-right text-ink-400">{r.seen ? ago(r.seen, now) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="p-6">
              <Empty icon="cube" title={rows.length ? 'No object matches' : 'No objects yet'}>
                {rows.length ? 'Change the filters above.' : 'Add one with New object at the top, or open Vision to see the running twin.'}
              </Empty>
            </div>
          )}
        </div>
      </div>
      <aside className="min-h-0 overflow-y-auto border-l border-ink-800 scroll-thin">
        {registering ? (
          <RegisterPanel initialType={type || undefined} onClose={() => setRegistering(false)} />
        ) : picked ? (
          <Detail key={`${picked.type}/${picked.id}`} row={picked} now={now} rel={rel} known={rows.map((r) => r.id)} />
        ) : (
          <p className="p-4 text-[12px] text-ink-400">Pick an object to see its attributes, telemetry, calculated values and relations, and whether it is complete and live. Or register a new one.</p>
        )}
      </aside>
    </div>
  );
}

function Detail({ row, now, rel, known }: { row: ObjectRow; now: number; rel: Relations; known: string[] }) {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const select = useStudio((s) => s.select);
  const openDialog = useStudio((s) => s.openDialog);
  const openDisplay = useStudio((s) => s.openDisplay);
  const edit = useStudio((s) => s.edit);
  const undo = useStudio((s) => s.undo);
  const notify = useStudio((s) => s.notify);
  const [confirm, setConfirm] = useState(false);
  const [fitting, setFitting] = useState(false);
  const live = isLive(report);
  const reg = registered(def, row.id);
  const w = live ? report?.objects?.[row.id] : undefined;
  const objects = live ? report?.objects : undefined;
  const typeLabel = (id: string) => def.objectTypes.find((x) => x.id === id)?.label ?? id;
  const kits = kitsFor(def, row.type);
  const hasParts = partTree(rel, row.id).length > 0;
  const plan = useMemo(() => (confirm ? removalPlan(def, row.type, row.id) : null), [confirm, def, row.type, row.id]);
  const t = def.objectTypes.find((x) => x.id === row.type);
  const feeds = feedsOf(def, row.type);
  const own = row.origins.filter((o) => o.mapping);
  // Pipelines that name this object come first; the type's other feeds may update it too.
  const via = own.length ? feeds.filter((f) => own.some((o) => o.mapping === f.mapping.id)) : feeds;
  const card = (t?.properties ?? []).filter((p) => p.cardOrder !== undefined).sort((a, b) => a.cardOrder! - b.cardOrder!);
  const look = t?.display ? 'Shown in 3D (set in Show in Vision)' : t?.render3d?.kind === 'builtin' ? `Shown in 3D as “${t.render3d.ref}”` : t?.render3d ? 'Shown in 3D' : 'Card and data browser only';

  if (fitting) return <RegisterPanel fixed={{ id: row.id, type: row.type }} onClose={() => setFitting(false)} />;
  const ready = t ? readyLine(def, t, row.id, objects, rel, live, now) : null;

  return (
    <div className="p-4">
      <div className="flex items-start gap-2">
        <Icon name={t?.icon ?? 'cube'} className="mt-0.5 h-4 w-4 text-amber" />
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-semibold">{reg?.name ? `${reg.name}` : row.id}</h3>
          <div className="text-[12px] text-ink-400">
            {reg?.name ? `${row.id} · ` : ''}
            {t?.label ?? row.type}
            {reg ? ' · in the register' : ''}
          </div>
        </div>
      </div>
      <div className="mt-3 rounded-lg border border-ink-700 p-2.5 text-[12px]">
        <div className="flex items-center gap-1.5 font-medium">
          <Dot tone={TONE[row.state]} />
          {STATE_LABEL[row.state]}
          {row.seen && <span className="font-normal text-ink-400">· data {ago(row.seen, now)}</span>}
        </div>
        <p className="mt-1 text-ink-400">{STATE_ABOUT[row.state]}</p>
      </div>
      {ready && (
        <div className="mt-2">
          <ReadyBox ready={ready} />
        </div>
      )}
      {!reg && row.state !== 'removed' && (
        <div className="mt-2 rounded-lg border border-ink-700 p-2.5 text-[12px] text-ink-300">
          Not in the register: its attributes and relations come only from its data.
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Button kind="outline" icon="plus" onClick={() => edit((d) => void (d.objects = [...(d.objects ?? []), { id: row.id, type: row.type }]))}>
              Add to the register
            </Button>
            {kits.length > 0 && (
              <Button kind="outline" icon="layers" onClick={() => setFitting(true)}>
                Fit a kit…
              </Button>
            )}
          </div>
        </div>
      )}
      {reg && kits.length > 0 && !hasParts && (
        <div className="mt-2">
          <Button kind="outline" icon="layers" onClick={() => setFitting(true)}>
            Fit a kit ({kits.map((k) => k.label).join(', ')})…
          </Button>
        </div>
      )}

      {t && <KindTables def={def} t={t} id={row.id} w={w} live={live} now={now} editable={!!reg} />}
      <PartsTree rel={rel} id={row.id} objects={objects} live={live} typeLabel={typeLabel} />
      <RelationsTable def={def} id={row.id} rel={rel} known={known} editable={!!reg} objects={objects} />

      <Section title="How it is named">
        {row.origins.length ? (
          row.origins.map((o, i) => (
            <div key={i} className="flex items-start justify-between gap-2">
              <span>{o.text}</span>
              {o.mapping && (
                <button className="shrink-0 text-amber hover:underline" onClick={() => select({ kind: 'pipeline', id: o.mapping! }, 'pipelines')}>
                  Pipeline
                </button>
              )}
            </div>
          ))
        ) : (
          <span className="text-ink-400">By its own records: the twin made it when its first record arrived, with the id the record carries.</span>
        )}
      </Section>

      <Section title="Data from">
        {via.length ? (
          via.map((f) => {
            const src = def.sources.find((s) => s.id === f.mapping.source);
            return (
              <div key={f.mapping.id} className="flex items-start justify-between gap-2">
                <span>
                  {src?.label ?? f.mapping.source} › {src?.streams.find((s) => s.id === f.mapping.stream)?.label ?? f.mapping.stream} <span className="text-ink-500">({f.mapping.fields.length} values)</span>
                </span>
                <button className="shrink-0 text-amber hover:underline" onClick={() => select({ kind: 'source', id: f.mapping.source }, 'sources')}>
                  Source
                </button>
              </div>
            );
          })
        ) : (
          <span className="text-ink-400">No pipeline feeds this type yet.</span>
        )}
      </Section>

      <Section title="In Vision">
        <div>{look}</div>
        <div className="text-ink-400">Card: {card.length ? card.slice(0, 5).map((p) => p.label).join(', ') : 'no values chosen'}</div>
      </Section>

      <div className="mt-4 flex flex-wrap gap-1.5">
        {row.state === 'draft' ? (
          <Button kind="primary" icon="check" onClick={() => openDialog('publish')}>
            Publish to make it live
          </Button>
        ) : (
          <a href={consoleUrl(row.id)} target="twin-console" className="inline-flex items-center gap-1.5 rounded-md bg-amber px-2.5 py-1 text-[12px] font-semibold text-ink-950 hover:bg-amber/90">
            <Icon name="external" className="h-3.5 w-3.5" />
            Open in Vision
          </a>
        )}
        <Button kind="outline" icon="cube" onClick={() => useStudio.getState().openAsset(row.type, row.id)} title="Everything about it on one page: each value with where it comes from and what uses it">
          Asset page
        </Button>
        <Button kind="outline" icon="eye" onClick={() => openDisplay(row.type)} title="How objects of this type look and where they stand in Vision">
          Its look in Vision
        </Button>
      </div>
      {row.state === 'removed' ? (
        <div className="mt-4 rounded-lg border border-alarm/30 bg-alarm/5 p-2.5 text-[12px]">
          Removed in the draft. Publish to make it final, or bring it back.
          <div className="mt-2 flex gap-1.5">
            <Button kind="primary" icon="check" onClick={() => openDialog('publish')}>
              Publish
            </Button>
            <Button kind="outline" icon="undo" onClick={() => undo()}>
              Undo
            </Button>
          </div>
        </div>
      ) : !confirm ? (
        <div className="mt-4 border-t border-ink-800 pt-3">
          <Button kind="danger" icon="trash" onClick={() => setConfirm(true)}>
            Remove {row.id}…
          </Button>
        </div>
      ) : (
        plan && (
          <div className="mt-4 rounded-lg border border-alarm/40 p-2.5 text-[12px]" role="alertdialog" aria-label={`Remove ${row.id}`}>
            {plan.blocked ? (
              <>
                <div className="font-medium">{row.id} cannot be removed here</div>
                <p className="mt-1 text-ink-300">{plan.blocked}</p>
                <div className="mt-2">
                  <Button kind="outline" onClick={() => setConfirm(false)}>
                    OK
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="font-medium">Remove {row.id}? This changes:</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-ink-300">
                  {plan.changes.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
                <div className="mt-2 flex gap-1.5">
                  <Button
                    kind="danger"
                    icon="trash"
                    onClick={() => {
                      edit(plan.apply);
                      setConfirm(false);
                      notify(`${row.id} removed in the draft: publish to make it final.`);
                    }}
                  >
                    Remove
                  </Button>
                  <Button kind="outline" onClick={() => setConfirm(false)}>
                    Cancel
                  </Button>
                </div>
              </>
            )}
          </div>
        )
      )}
      {row.state === 'waiting' && (
        <p className="mt-3 text-[11.5px] text-ink-400">
          <Chip tone="muted">Tip</Chip> Nothing arrived yet. Check the source on the Sources page: its state and last error say whether the device is reachable.
        </p>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-4">
      <h4 className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-500">{title}</h4>
      <div className="space-y-1 text-[12px]">{children}</div>
    </section>
  );
}
