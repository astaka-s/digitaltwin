import { useState } from 'react';
import type { ObjectLink, ObjectTypeDef, PackageDef, PropertyDef, RelationKind } from '@platform/contracts';
import { attributeState, boundProperties, calculatedState, KIND_LABELS, propertyKind, telemetryState, type Relations, type WatchedObject } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { Button, Chip, Dot, sampleText } from './common';
import { ago } from '../lib/objects';
import { objectValues, partTree, RELATION, RELATION_KINDS, sinceText, type PartNode, type Ready } from '../lib/register';
export { readyLine } from '../lib/register';
import { useStudio } from '../state/studio';

/**
 * One object as four tables: its attributes (fixed details, set here when
 * it is in the register), its telemetry (live or not, from which device),
 * its calculated values, and its relations; with its parts as a tree and
 * one line that says whether it is complete and live.
 */

type Tone = Ready['tone'];
const HEALTH_TONE: Record<string, Tone> = { up: 'ok', down: 'alarm', unknown: 'off' };
const HEALTH_TEXT: Record<string, string> = { up: 'up', down: 'down', unknown: 'no data' };

const valueText = (p: PropertyDef, v: unknown) => (v === undefined || v === null || v === '' ? '—' : `${sampleText(p.displayScale && typeof v === 'number' ? v * p.displayScale : v)}${p.unit ? ` ${p.unit}` : ''}`);

export function ReadyBox({ ready }: { ready: Ready }) {
  return (
    <div className="rounded-lg border border-ink-700 p-2.5 text-[12px]" aria-label="Readiness">
      <div className="flex items-center gap-1.5">
        <Dot tone={ready.tone} />
        <span>{ready.text}</span>
      </div>
      {ready.parts && (
        <div className="mt-1 flex items-center gap-1.5">
          <Dot tone={ready.parts.tone} />
          <span>{ready.parts.text}</span>
        </div>
      )}
    </div>
  );
}

function Table({ title, count, children, empty }: { title: string; count?: string; children: React.ReactNode; empty?: string }) {
  return (
    <section className="mt-4">
      <h4 className="mb-1 flex items-baseline gap-2 text-[10.5px] font-semibold uppercase tracking-wider text-ink-500">
        {title}
        {count && <span className="font-normal normal-case tracking-normal text-ink-400">{count}</span>}
      </h4>
      {empty ? (
        <p className="text-[12px] text-ink-500">{empty}</p>
      ) : (
        <table className="w-full text-[12px]" aria-label={title}>
          <tbody>{children}</tbody>
        </table>
      )}
    </section>
  );
}

const Cell = ({ children, className = '' }: { children?: React.ReactNode; className?: string }) => <td className={`border-t border-ink-800/70 px-1.5 py-1 align-top first:pl-0 last:pr-0 ${className}`}>{children}</td>;

function State({ tone, children, title }: { tone: Tone; children: React.ReactNode; title?: string }) {
  return (
    <span className="flex items-center justify-end gap-1.5 whitespace-nowrap text-ink-300" title={title}>
      <Dot tone={tone} />
      {children}
    </span>
  );
}

/** Attributes, telemetry and calculated values of one object. */
export function KindTables({ def, t, id, w, live, now, editable }: { def: PackageDef; t: ObjectTypeDef; id: string; w?: WatchedObject; live: boolean; now: number; editable: boolean }) {
  const edit = useStudio((s) => s.edit);
  const openObject = useStudio((s) => s.openObject);
  const values = objectValues(def, id, w);
  const bound = boundProperties(def, t);
  const by = (k: 'attribute' | 'telemetry' | 'calculated') => t.properties.filter((p) => propertyKind(p) === k);
  const attrs = by('attribute');
  const tels = by('telemetry');
  const calcs = by('calculated');
  const setAttr = (p: PropertyDef, raw: string) =>
    edit((d) => {
      const o = (d.objects ?? []).find((x) => x.id === id);
      if (!o) return;
      if (p.id === 'name') {
        o.name = raw || undefined;
        return;
      }
      const v = raw === '' ? undefined : p.type === 'number' || p.type === 'integer' ? (Number.isFinite(Number(raw)) ? Number(raw) : raw) : p.type === 'boolean' ? raw === 'true' : raw;
      const a = { ...(o.attributes ?? {}) };
      if (v === undefined) delete a[p.id];
      else a[p.id] = v;
      o.attributes = Object.keys(a).length ? a : undefined;
    });
  const required = attrs.filter((p) => !p.optional);
  const setCount = required.filter((p) => attributeState(p, values[p.id]) === 'set').length;
  const liveCount = tels.filter((p) => bound.has(p.id) && telemetryState(p, w?.propsAt[p.id], true, now) === 'live').length;

  return (
    <>
      <Table title={KIND_LABELS.attribute} count={`${setCount}/${required.length} required set`} empty={attrs.length ? undefined : 'This type has no attributes. Add some on its twin type.'}>
        {attrs.map((p) => {
          const st = attributeState(p, values[p.id]);
          return (
            <tr key={p.id}>
              <Cell className="w-[38%] text-ink-300">
                {p.label}
                {p.identifier && (
                  <span className="ml-1" title="Identifier: data naming this value lands on this object">
                    <Chip tone="info">ID</Chip>
                  </span>
                )}
              </Cell>
              <Cell>
                {editable ? (
                  <input
                    aria-label={p.label}
                    className="w-full rounded bg-transparent px-1 py-0.5 outline-none placeholder:text-ink-600 hover:bg-ink-800 focus:bg-ink-800"
                    value={values[p.id] === undefined || values[p.id] === null ? '' : String(values[p.id])}
                    placeholder={p.optional ? 'optional' : 'required'}
                    onChange={(e) => setAttr(p, e.target.value)}
                  />
                ) : (
                  <span className="tabular">{valueText(p, values[p.id])}</span>
                )}
              </Cell>
              <Cell className="w-[78px]">
                <State tone={st === 'set' ? 'ok' : st === 'missing' ? 'warn' : 'off'}>{st === 'set' ? 'set' : st === 'missing' ? 'missing' : 'optional'}</State>
              </Cell>
            </tr>
          );
        })}
      </Table>

      <Table title={KIND_LABELS.telemetry} count={live && w ? `${liveCount}/${tels.filter((p) => bound.has(p.id)).length} live` : live ? 'not in the running twin yet' : 'open Vision to see them live'} empty={tels.length ? undefined : 'This type has no telemetry.'}>
        {tels.map((p) => {
          const at = w?.propsAt[p.id];
          const st = telemetryState(p, at, bound.has(p.id), now);
          const via = w?.propsVia?.[p.id];
          const tone: Tone = !live || !w ? 'off' : st === 'live' ? 'ok' : st === 'stale' ? 'warn' : 'off';
          const text = st === 'unbound' ? 'not fed' : !live || !w ? '—' : st === 'live' ? 'live' : st === 'stale' ? 'stale' : 'no data yet';
          return (
            <tr key={p.id}>
              <Cell className="w-[38%] text-ink-300">{p.label}</Cell>
              <Cell>
                <span className="tabular">{valueText(p, w?.props[p.id])}</span>
                {via && (
                  <button className="block text-[10.5px] text-ink-500 hover:text-amber" onClick={() => openObject(via)} title="The device that measured it">
                    from {via}
                  </button>
                )}
              </Cell>
              <Cell className="tabular w-[64px] text-right text-[11px] text-ink-500">{at ? ago(at, now) : ''}</Cell>
              <Cell className="w-[86px]">
                <State tone={tone} title={st === 'unbound' ? 'No pipeline writes it yet' : st === 'stale' ? 'Older than three times its expected interval' : undefined}>
                  {text}
                </State>
              </Cell>
            </tr>
          );
        })}
      </Table>

      {calcs.length > 0 && (
        <Table title={KIND_LABELS.calculated} count={live && w ? `${calcs.filter((p) => calculatedState(w.calc[p.id], w.calcErrors?.[p.id]) === 'ok').length}/${calcs.length} working` : undefined}>
          {calcs.map((p) => {
            const st = w ? calculatedState(w.calc[p.id] ?? w.props[p.id], w.calcErrors?.[p.id]) : null;
            return (
              <tr key={p.id}>
                <Cell className="w-[38%] text-ink-300">{p.label}</Cell>
                <Cell>
                  <span className="tabular">{valueText(p, w?.calc[p.id] ?? w?.props[p.id])}</span>
                  {w?.calcErrors?.[p.id] && <span className="block text-[10.5px] text-alarm">{w.calcErrors[p.id]}</span>}
                </Cell>
                <Cell className="w-[86px]">
                  <State tone={!st ? 'off' : st === 'ok' ? 'ok' : st === 'error' ? 'alarm' : 'warn'}>{!st ? '—' : st === 'ok' ? 'working' : st === 'error' ? 'error' : 'waiting'}</State>
                </Cell>
              </tr>
            );
          })}
        </Table>
      )}
    </>
  );
}

/** Its relations, both ways, with add and remove when it is in the register. */
export function RelationsTable({ def, id, rel, known, editable, objects }: { def: PackageDef; id: string; rel: Relations; known: string[]; editable: boolean; objects?: Record<string, WatchedObject> }) {
  const edit = useStudio((s) => s.edit);
  const openObject = useStudio((s) => s.openObject);
  const [adding, setAdding] = useState(false);
  const out = rel.links(id);
  // Parts and software on it show in the parts tree.
  const into = rel.linksTo(id).filter((l) => l.kind !== 'installed-in' && l.kind !== 'runs-on');
  const partsCount = rel.linksTo(id).length - into.length;
  const name = (x: string) => rel.objects.get(x)?.name ?? x;
  const health = (x: string) => objects?.[x]?.health;
  const drop = (l: ObjectLink) =>
    edit((d) => {
      const o = (d.objects ?? []).find((x) => x.id === id);
      if (o) o.links = (o.links ?? []).filter((x) => !(x.kind === l.kind && x.to === l.to));
    });
  const rows: { key: string; label: string; other: string; how: string; since?: string; mine?: ObjectLink }[] = [
    ...out.map((l) => ({ key: `o-${l.kind}-${l.to}`, label: RELATION[l.kind].out, other: l.to, how: [l.medium, l.via].filter(Boolean).join(', '), since: l.since, mine: l })),
    ...into.map((l) => ({ key: `i-${l.kind}-${l.from}`, label: RELATION[l.kind].in, other: l.from, how: [l.medium, l.via].filter(Boolean).join(', '), since: l.since })),
  ];
  return (
    <section className="mt-4">
      <h4 className="mb-1 flex items-baseline gap-2 text-[10.5px] font-semibold uppercase tracking-wider text-ink-500">
        Relations <span className="font-normal normal-case tracking-normal text-ink-400">{rows.length || 'none'}{partsCount ? ` · and ${partsCount} part(s) above` : ''}</span>
      </h4>
      {rows.length > 0 && (
        <table className="w-full text-[12px]" aria-label="Relations">
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <Cell className="w-[30%] text-ink-300">{r.label}</Cell>
                <Cell>
                  <button className="flex items-center gap-1.5 text-left hover:text-amber" onClick={() => openObject(r.other)}>
                    {health(r.other) && <Dot tone={HEALTH_TONE[health(r.other)!]} />}
                    {name(r.other)}
                    {name(r.other) !== r.other && <span className="text-[10.5px] text-ink-500">{r.other}</span>}
                  </button>
                  {r.how && <span className="block text-[10.5px] text-ink-500">{r.how}</span>}
                </Cell>
                <Cell className="w-[92px] whitespace-nowrap text-right text-[10.5px] text-ink-500">{r.since ? `since ${sinceText(r.since)}` : ''}</Cell>
                <Cell className="w-[22px] text-right">
                  {editable && r.mine && (
                    <button aria-label={`Remove relation ${r.label} ${r.other}`} title="Remove this relation" className="text-ink-500 hover:text-alarm" onClick={() => drop(r.mine!)}>
                      <Icon name="close" className="h-3 w-3" />
                    </button>
                  )}
                </Cell>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editable &&
        (adding ? (
          <AddRelation
            id={id}
            known={known.filter((x) => x !== id)}
            onDone={(l) => {
              if (l)
                edit((d) => {
                  const o = (d.objects ?? []).find((x) => x.id === id);
                  if (o) o.links = [...(o.links ?? []), l];
                });
              setAdding(false);
            }}
            def={def}
          />
        ) : (
          <button className="mt-1.5 flex items-center gap-1 text-[12px] text-amber hover:underline" onClick={() => setAdding(true)}>
            <Icon name="plus" className="h-3 w-3" /> Add a relation
          </button>
        ))}
    </section>
  );
}

function AddRelation({ id, known, def, onDone }: { id: string; known: string[]; def: PackageDef; onDone: (l: ObjectLink | null) => void }) {
  const [kind, setKind] = useState<RelationKind>('installed-in');
  const [to, setTo] = useState('');
  const [medium, setMedium] = useState<'data' | 'power'>('data');
  const [via, setVia] = useState('');
  const list = `rel-targets-${id}`;
  const okTo = to.trim() && to.trim() !== id;
  return (
    <div className="mt-2 space-y-1.5 rounded-lg border border-ink-700 p-2.5 text-[12px]" role="group" aria-label="New relation">
      <div className="flex gap-1.5">
        <span className="w-[130px] shrink-0">
          <select className="field field-sm" aria-label="Relation" value={kind} onChange={(e) => setKind(e.target.value as RelationKind)}>
            {RELATION_KINDS.map((k) => (
              <option key={k} value={k}>
                {RELATION[k].out}
              </option>
            ))}
          </select>
        </span>
        <input className="field field-sm" aria-label="Other object" list={list} placeholder="Object id, e.g. HT-01" value={to} onChange={(e) => setTo(e.target.value)} />
        <datalist id={list}>
          {known.slice(0, 400).map((k) => (
            <option key={k} value={k}>
              {(def.objects ?? []).find((o) => o.id === k)?.name ?? ''}
            </option>
          ))}
        </datalist>
      </div>
      {kind === 'depends-on' && (
        <div className="flex gap-1.5">
          <span className="w-[130px] shrink-0">
            <select className="field field-sm" aria-label="By" value={medium} onChange={(e) => setMedium(e.target.value as 'data' | 'power')}>
              <option value="data">by data</option>
              <option value="power">by power</option>
            </select>
          </span>
          <input className="field field-sm" aria-label="How" placeholder={medium === 'data' ? 'wifi, cellular, ethernet' : '12 V DC, 230 V AC'} value={via} onChange={(e) => setVia(e.target.value)} />
        </div>
      )}
      <p className="text-[11px] text-ink-400">{RELATION[kind].about}</p>
      <div className="flex gap-1.5">
        <Button
          kind="primary"
          icon="check"
          disabled={!okTo}
          onClick={() => onDone({ kind, to: to.trim(), ...(kind === 'depends-on' ? { medium, ...(via.trim() ? { via: via.trim() } : {}) } : {}), since: new Date().toISOString() })}
        >
          Add
        </Button>
        <Button kind="outline" onClick={() => onDone(null)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** Parts of a host: what is installed in it, and software on those. */
export function PartsTree({ rel, id, objects, live, typeLabel }: { rel: Relations; id: string; objects?: Record<string, WatchedObject>; live: boolean; typeLabel: (t: string) => string }) {
  const openObject = useStudio((s) => s.openObject);
  const tree = partTree(rel, id);
  const host = rel.hostOf(id);
  if (!tree.length && !host) return null;
  const Node = ({ n, depth }: { n: PartNode; depth: number }) => {
    const w = objects?.[n.id];
    const h = live ? (w?.health ?? 'unknown') : null;
    const cause = w?.cause?.[0];
    return (
      <>
        <li>
          <button className="flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-ink-800" style={{ paddingLeft: 4 + depth * 14 }} onClick={() => openObject(n.id)}>
            <span className="text-ink-600">{n.how === 'runs-on' ? '⌁' : '└'}</span>
            {h ? <Dot tone={HEALTH_TONE[h]} /> : <Dot tone="off" />}
            <span className="truncate">{rel.objects.get(n.id)?.name ?? n.id}</span>
            <span className="truncate text-[10.5px] text-ink-500">{typeLabel(n.type)}</span>
            <span className="ml-auto shrink-0 text-[10.5px] text-ink-400">{h ? `${HEALTH_TEXT[h]}${cause ? ` · ${rel.objects.get(cause)?.name ?? cause}` : ''}` : ''}</span>
          </button>
        </li>
        {n.children.map((c) => (
          <Node key={c.id} n={c} depth={depth + 1} />
        ))}
      </>
    );
  };
  return (
    <section className="mt-4">
      <h4 className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-500">{tree.length ? 'Parts' : 'Part of'}</h4>
      {host && (
        <button className="mb-1 text-[11.5px] text-ink-400 hover:text-amber" onClick={() => openObject(host)}>
          {tree.length ? 'Part of ' : ''}
          {rel.objects.get(host)?.name ?? host} ›
        </button>
      )}
      <ul className="text-[12px]" aria-label="Parts">
        {tree.map((n) => (
          <Node key={n.id} n={n} depth={0} />
        ))}
      </ul>
    </section>
  );
}
