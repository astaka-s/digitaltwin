import { check } from '../lib/check';
import { useMemo, useState } from 'react';
import type { ObjectFamily, ObjectTypeDef, PackageDef, PropertyDef, PropertyKind, PropertyType, SystemOfRecord } from '@platform/contracts';
import { KIND_LABELS, propertyKind } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { Button, Card, Chip, Empty, sampleText } from '../components/common';
import { NumIn, Row, Select, TextIn } from '../components/fields';
import { feedsOf, unfed, usesOf } from '../lib/model';
import { FAMILY_LABEL, kitsFor } from '../lib/register';
import { useStudio, useWorking } from '../state/studio';

/**
 * Ontology: the business objects the twin knows (vehicles, machines, tanks,
 * sensors…), their properties and how they show, plus links, actions, KPIs and
 * interfaces. Edits go into the draft; Publish makes them live.
 */

type View = 'types' | 'links' | 'kits' | 'actions' | 'kpis' | 'interfaces';

const KINDS: PropertyKind[] = ['attribute', 'telemetry', 'calculated'];
const KIND_ABOUT: Record<PropertyKind, string> = {
  attribute: 'Fixed details: name, serial, model, capacity. Set once in the register or by a business system.',
  telemetry: 'Readings that change: position, speed, temperature, status. A source feeds them.',
  calculated: 'Worked out by the twin from other values.',
};

const PROP_TYPES: PropertyType[] = ['string', 'number', 'integer', 'boolean', 'enum', 'timestamp', 'vec3', 'geopoint', 'json'];
const SOR: { value: SystemOfRecord; label: string }[] = [
  { value: 'sensor', label: 'Sensor' },
  { value: 'platform', label: 'Platform' },
  { value: 'erp', label: 'ERP / business system' },
  { value: 'person', label: 'Person (forms, actions)' },
  { value: 'derived', label: 'Calculated' },
  { value: 'static', label: 'Static (set once)' },
];

/** Edit one property of one type in the draft. */
function useEditProp(typeId: string, propId: string) {
  const edit = useStudio((s) => s.edit);
  return (fn: (p: PropertyDef, t: ObjectTypeDef, d: PackageDef) => void) =>
    edit((d) => {
      const t = d.objectTypes.find((x) => x.id === typeId)!;
      const p = t.properties.find((x) => x.id === propId)!;
      fn(p, t, d);
    });
}

function useEditType(typeId: string) {
  const edit = useStudio((s) => s.edit);
  return (fn: (t: ObjectTypeDef, d: PackageDef) => void) => edit((d) => fn(d.objectTypes.find((x) => x.id === typeId)!, d));
}

export function OntologyTab() {
  const def = useWorking();
  const sel = useStudio((s) => s.sel);
  const select = useStudio((s) => s.select);
  const report = useStudio((s) => s.report);
  const [view, setView] = useState<View>('types');
  const [q, setQ] = useState('');

  const typeId = sel?.kind === 'type' ? sel.id : sel?.kind === 'property' ? sel.type : def.objectTypes[0]?.id;
  const type = def.objectTypes.find((t) => t.id === typeId);
  const issues = useMemo(() => check(def), [def]);
  const issuesByType = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of issues) if (i.target && i.level === 'error') m.set(i.target.type, (m.get(i.target.type) ?? 0) + 1);
    return m;
  }, [issues]);

  const VIEWS: [View, string, number][] = [
    ['types', 'Twin types', def.objectTypes.length],
    ['links', 'Links', def.linkTypes.length],
    ['kits', 'Kits', def.kits?.length ?? 0],
    ['actions', 'Actions', def.actionTypes.length],
    ['kpis', 'KPIs', def.kpis.length],
    ['interfaces', 'Interfaces', def.interfaces.length],
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <nav className="flex shrink-0 items-center gap-1 border-b border-ink-800 px-4 py-2" aria-label="Ontology sections">
        {VIEWS.map(([v, label, n]) => (
          <button
            key={v}
            onClick={() => setView(v)}
            className={`rounded-md px-2.5 py-1 text-[12px] transition ${view === v ? 'bg-ink-700 text-ink-100' : 'text-ink-300 hover:bg-ink-800 hover:text-ink-100'}`}
          >
            {label} <span className="tabular text-ink-400">{n}</span>
          </button>
        ))}
      </nav>
      {view === 'types' ? (
        <div className="grid min-h-0 flex-1 grid-cols-[250px_1fr]">
          <aside className="flex min-h-0 flex-col border-r border-ink-800">
            <div className="p-2.5">
              <input className="field" placeholder="Filter twin types" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter twin types" />
            </div>
            <ul className="flex-1 overflow-y-auto px-1.5 pb-2 scroll-thin">
              {def.objectTypes
                .filter((t) => `${t.label} ${t.id}`.toLowerCase().includes(q.toLowerCase()))
                .map((t) => {
                  const n = report?.counts[t.id] ?? 0;
                  const errs = issuesByType.get(t.id);
                  return (
                    <li key={t.id}>
                      <button
                        onClick={() => select({ kind: 'type', id: t.id })}
                        className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] transition ${
                          t.id === typeId ? 'bg-ink-700/80 text-ink-100' : 'text-ink-200 hover:bg-ink-800'
                        }`}
                      >
                        <Icon name={t.icon ?? 'cube'} className="h-3.5 w-3.5 shrink-0 text-ink-400" />
                        <span className="truncate">{t.label}</span>
                        {errs ? <Icon name="warning" className="h-3.5 w-3.5 text-alarm" /> : null}
                        <span className={`tabular ml-auto text-[11px] ${n ? 'text-ink-300' : 'text-ink-500'}`}>{n || '—'}</span>
                      </button>
                    </li>
                  );
                })}
            </ul>
            <p className="border-t border-ink-800 px-3 py-2 text-[11px] text-ink-400">Numbers are live twins from Vision.</p>
          </aside>
          {type ? <TypeEditor key={type.id} type={type} /> : <Empty title="No twin types" />}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-4 scroll-thin">
          {view === 'links' && <LinksView />}
          {view === 'kits' && <KitsView />}
          {view === 'actions' && <ActionsView />}
          {view === 'kpis' && <KpisView />}
          {view === 'interfaces' && <InterfacesView />}
        </div>
      )}
    </div>
  );
}

// ───────────────────────── one twin type ─────────────────────────

function TypeEditor({ type }: { type: ObjectTypeDef }) {
  const def = useWorking();
  const sel = useStudio((s) => s.sel);
  const report = useStudio((s) => s.report);
  const editType = useEditType(type.id);
  const published = useStudio((s) => s.published.definition.objectTypes.find((t) => t.id === type.id));
  const propId = sel?.kind === 'property' && sel.type === type.id ? sel.id : null;
  const sample = report?.samples[type.id];
  const feeds = feedsOf(def, type.id);
  const notFed = new Set(unfed(def, type).map((p) => p.id));
  return (
    <div className="grid min-h-0 grid-cols-[1fr_340px]">
      <div className="min-h-0 overflow-y-auto p-4 scroll-thin">
        <div className="mb-4 flex items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-ink-700 bg-ink-800">
            <Icon name={type.icon ?? 'cube'} className="h-5 w-5 text-amber" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <input
                aria-label="Twin type name"
                className="min-w-0 flex-1 rounded bg-transparent text-[18px] font-semibold outline-none hover:bg-ink-800/60 focus:bg-ink-800"
                value={type.label}
                onChange={(e) => editType((t) => (t.label = e.target.value))}
              />
              <span className="font-mono text-[11px] text-ink-400">{type.id}</span>
            </div>
            <input
              aria-label="Description"
              className="mt-0.5 w-full rounded bg-transparent text-[12.5px] text-ink-300 outline-none placeholder:text-ink-500 hover:bg-ink-800/60 focus:bg-ink-800"
              placeholder="Add a description people will see when they hover this type"
              value={type.description ?? ''}
              onChange={(e) => editType((t) => (t.description = e.target.value || undefined))}
            />
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="w-[120px]">
                <Select
                  label="Family"
                  value={type.family ?? 'asset'}
                  options={(Object.keys(FAMILY_LABEL) as ObjectFamily[]).map((f) => ({ value: f, label: FAMILY_LABEL[f] }))}
                  onChange={(v) => editType((t) => (t.family = v === 'asset' ? undefined : v))}
                />
              </span>
              <Chip tone={report?.counts[type.id] ? 'ok' : 'muted'}>{(report?.counts[type.id] ?? 0).toLocaleString()} live</Chip>
              <Chip tone={feeds.length ? 'info' : 'muted'}>
                {feeds.length ? `fed by ${[...new Set(feeds.map((f) => f.mapping.stream))].length} stream(s)` : 'no data source yet'}
              </Chip>
              {type.render3d && type.render3d.kind !== 'none' && <Chip>3D: {type.render3d.kind === 'builtin' ? type.render3d.ref : type.render3d.kind}</Chip>}
              {(type.interfaces ?? []).map((i) => (
                <Chip key={i} tone="amber">
                  {def.interfaces.find((x) => x.id === i)?.label ?? i}
                </Chip>
              ))}
              {published && JSON.stringify(published) !== JSON.stringify(type) && <Chip tone="warn">edited in draft</Chip>}
              {!published && <Chip tone="ok">new in draft</Chip>}
            </div>
          </div>
        </div>

        <Card
          title="Card setup"
          icon="layers"
          className="mb-4"
          right={
            <span className="flex gap-1.5">
              <Button kind="outline" icon="cube" onClick={() => useStudio.getState().openAsset(type.id)} title="Everything about this kind on one page: its objects, each value with where it comes from and what uses it">
                Asset page
              </Button>
              <Button kind="outline" icon="eye" onClick={() => useStudio.getState().openDisplay(type.id)} title="Its look on the 3D site, where its objects are, its tag, layer and card">
                Show in Vision
              </Button>
            </span>
          }
        >
          <div className="grid grid-cols-2 gap-x-6 px-3.5 py-2">
            <Row label="Title" hint="Use {id} or {propertyId}">
              <TextIn label="Title template" mono value={type.titleTemplate} onChange={(v) => editType((t) => (t.titleTemplate = v))} />
            </Row>
            <Row label="Plural">
              <TextIn label="Plural" value={type.plural} onChange={(v) => editType((t) => (t.plural = v))} />
            </Row>
            {(
              [
                ['statusProperty', 'Status line'],
                ['healthProperty', 'Health bar'],
                ['kindProperty', 'Model / kind'],
                ['zoneProperty', 'Area'],
              ] as const
            ).map(([k, label]) => (
              <Row key={k} label={label}>
                <Select
                  label={label}
                  value={type[k] ?? '__none'}
                  options={[{ value: '__none', label: 'none' }, ...type.properties.map((p) => ({ value: p.id, label: p.label }))]}
                  onChange={(v) => editType((t) => (t[k] = v === '__none' ? undefined : v))}
                />
              </Row>
            ))}
          </div>
        </Card>

        {KINDS.map((k) => (
          <KindCard key={k} type={type} kind={k} propId={propId} notFed={notFed} sample={sample?.props} />
        ))}
      </div>
      <aside className="min-h-0 overflow-y-auto border-l border-ink-800 bg-ink-900/40 scroll-thin">
        {propId && type.properties.some((p) => p.id === propId) ? (
          <PropertyPanel key={propId} type={type} propId={propId} />
        ) : (
          <TypeLineage type={type} />
        )}
      </aside>
    </div>
  );
}

/** One kind's properties as a table: attributes, telemetry or calculated. */
function KindCard({ type, kind, propId, notFed, sample }: { type: ObjectTypeDef; kind: PropertyKind; propId: string | null; notFed: Set<string>; sample?: Record<string, unknown> }) {
  const select = useStudio((s) => s.select);
  const editType = useEditType(type.id);
  const [adding, setAdding] = useState('');
  const props = type.properties.filter((p) => propertyKind(p) === kind);
  const add = () => {
    const label = adding.trim();
    if (!label) return;
    let id = label.replace(/[^a-zA-Z0-9]+(.)?/g, (_, c: string | undefined) => (c ? c.toUpperCase() : '')).replace(/^./, (c) => c.toLowerCase());
    while (type.properties.some((p) => p.id === id)) id += '2';
    const p: PropertyDef =
      kind === 'attribute'
        ? { id, label, type: 'string', kind, systemOfRecord: 'static' }
        : kind === 'telemetry'
          ? // New readings go on the card (last); clear the position to hide one.
            { id, label, type: 'number', kind, systemOfRecord: 'sensor', cardOrder: Math.max(0, ...type.properties.map((x) => x.cardOrder ?? 0)) + 1 }
          : { id, label, type: 'number', kind, systemOfRecord: 'derived' };
    editType((t) => t.properties.push(p));
    setAdding('');
    select({ kind: 'property', type: type.id, id });
  };
  const head =
    kind === 'attribute' ? ['Label', 'Type', 'Unit', 'Required', 'Identifier', 'Set by'] : kind === 'telemetry' ? ['Label', 'Type', 'Unit', 'Card', 'Expected every', 'Fed by', 'Live sample'] : ['Label', 'Type', 'Unit', 'Card', 'Worked out by', 'Live sample'];
  return (
    <Card
      title={`${KIND_LABELS[kind]} (${props.length})`}
      icon={kind === 'attribute' ? 'file' : kind === 'telemetry' ? 'wave' : 'graph'}
      className="mb-4"
      right={<span className="max-w-[420px] text-right text-[11px] text-ink-400">{KIND_ABOUT[kind]}</span>}
    >
      <table className="w-full text-[12px]" aria-label={KIND_LABELS[kind]}>
        <thead>
          <tr className="border-b border-ink-700/70 text-left text-[10.5px] uppercase tracking-[0.1em] text-ink-400">
            {head.map((h, i) => (
              <th key={h} className={`py-2 font-medium ${i === 0 ? 'pl-3.5' : i === head.length - 1 ? 'pr-3.5' : 'px-2'} ${h === 'Live sample' ? 'text-right' : ''}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.map((p) => (
            <PropRow key={p.id} type={type} p={p} kind={kind} active={p.id === propId} notFed={notFed.has(p.id)} sample={sample?.[p.id]} />
          ))}
          {!props.length && (
            <tr>
              <td colSpan={head.length} className="px-3.5 py-2 text-ink-500">
                None yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="flex items-center gap-2 border-t border-ink-700/70 px-3.5 py-2">
        <input
          aria-label={`New ${kind}`}
          className="field field-sm max-w-[260px]"
          placeholder={kind === 'attribute' ? 'New attribute, e.g. Serial number' : kind === 'telemetry' ? 'New reading, e.g. Tyre pressure' : 'New calculated value'}
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
        <Button kind="outline" icon="plus" onClick={add} disabled={!adding.trim()}>
          Add
        </Button>
        {kind === 'telemetry' && <span className="text-[11px] text-ink-400">It shows as “not fed” until a source is mapped to it.</span>}
      </div>
    </Card>
  );
}

function PropRow({ type, p, kind, active, notFed, sample }: { type: ObjectTypeDef; p: PropertyDef; kind: PropertyKind; active: boolean; notFed: boolean; sample: unknown }) {
  const select = useStudio((s) => s.select);
  const editProp = useEditProp(type.id, p.id);
  const pick = () => select({ kind: 'property', type: type.id, id: p.id });
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const live = <td className="tabular pr-3.5 text-right font-mono text-[11px] text-ink-200">{sampleText(p.displayScale && typeof sample === 'number' ? sample * p.displayScale : sample)}</td>;
  return (
    <tr onClick={pick} aria-selected={active} className={`cursor-pointer border-b border-ink-800/80 last:border-0 ${active ? 'bg-cctv/[0.07]' : 'hover:bg-ink-800/50'}`}>
      <td className="py-1 pl-3.5" onClick={stop}>
        <input
          aria-label={`Label of ${p.id}`}
          onFocus={pick}
          className="w-full rounded bg-transparent px-1 py-0.5 outline-none hover:bg-ink-800 focus:bg-ink-800"
          value={p.label}
          onChange={(e) => editProp((x) => (x.label = e.target.value))}
        />
        <div className="px-1 font-mono text-[10px] text-ink-500">{p.id}</div>
      </td>
      <td className="px-2 text-ink-300">{p.type}</td>
      <td className="w-[72px] px-2" onClick={stop}>
        <input
          aria-label={`Unit of ${p.id}`}
          onFocus={pick}
          className="w-full rounded bg-transparent px-1 py-0.5 outline-none hover:bg-ink-800 focus:bg-ink-800"
          value={p.unit ?? ''}
          placeholder="—"
          onChange={(e) => editProp((x) => (x.unit = e.target.value || undefined))}
        />
      </td>
      {kind === 'attribute' ? (
        <>
          <td className="px-2" onClick={stop}>
            <input type="checkbox" aria-label={`${p.label} is required`} checked={!p.optional} onChange={(e) => editProp((x) => (x.optional = e.target.checked ? undefined : true))} />
          </td>
          <td className="px-2" onClick={stop} title="A value that names this object in incoming data: IMEI, serial, MAC, IP">
            <input type="checkbox" aria-label={`${p.label} is an identifier`} checked={!!p.identifier} onChange={(e) => editProp((x) => (x.identifier = e.target.checked || undefined))} />
          </td>
          <td className="pr-3.5">
            <Chip tone={p.systemOfRecord === 'erp' ? 'info' : 'muted'}>{SOR.find((o) => o.value === (p.systemOfRecord ?? 'static'))?.label ?? p.systemOfRecord}</Chip>
          </td>
        </>
      ) : (
        <>
          <td className="w-[60px] px-2" onClick={stop}>
            <NumIn label={`Card position of ${p.id}`} value={p.cardOrder} placeholder="—" className="w-[48px]" onChange={(v) => editProp((x) => (x.cardOrder = v))} />
          </td>
          {kind === 'telemetry' ? (
            <>
              <td className="w-[96px] px-2" onClick={stop} title="How often a reading should arrive. Late by three times this and it counts as stale (default: 2 min).">
                <NumIn label={`Expected every (s) for ${p.id}`} value={p.expectEverySec} placeholder="2 min" className="w-[64px]" onChange={(v) => editProp((x) => (x.expectEverySec = v))} />
              </td>
              <td className="px-2">{notFed ? <Chip>not fed</Chip> : <Chip tone="info">{p.systemOfRecord ?? 'sensor'}</Chip>}</td>
              {live}
            </>
          ) : (
            <>
              <td className="px-2">{p.derive ? <span className="font-mono text-[11px] text-amber">{p.derive}</span> : <Chip tone={notFed ? 'muted' : 'info'}>{notFed ? 'not set up' : 'a pipeline'}</Chip>}</td>
              {live}
            </>
          )}
        </>
      )}
    </tr>
  );
}

// ───────────────────────── side panels ─────────────────────────

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-ink-800 px-4 py-3">
      <h4 className="mb-2 text-[10.5px] uppercase tracking-[0.12em] text-ink-400">{title}</h4>
      {children}
    </section>
  );
}

function TypeLineage({ type }: { type: ObjectTypeDef }) {
  const def = useWorking();
  const select = useStudio((s) => s.select);
  const feeds = feedsOf(def, type.id);
  const uses = usesOf(def, type);
  const missing = unfed(def, type);
  return (
    <>
      <Section title="Where the data comes from">
        {feeds.length ? (
          <ul className="space-y-1.5">
            {feeds.map((f) => (
              <li key={f.mapping.id}>
                <button onClick={() => select({ kind: 'stream', source: f.mapping.source, id: f.mapping.stream }, 'sources')} className="w-full rounded-md border border-ink-700 bg-ink-850 px-2.5 py-1.5 text-left text-[12px] hover:border-ink-500">
                  <div className="flex items-center gap-1.5">
                    <Icon name="wave" className="h-3.5 w-3.5 text-cctv" />
                    <span className="font-mono">{f.mapping.stream}</span>
                    <span className="ml-auto text-[10.5px] text-ink-400">{f.mapping.fields.length} fields</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-ink-400">{def.sources.find((s) => s.id === f.mapping.source)?.label ?? f.mapping.source}</div>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12px] leading-relaxed text-ink-400">No source feeds this type yet. Vision still runs; twins of this type appear once a source is mapped in Pipelines.</p>
        )}
      </Section>
      <TypeKits type={type} />
      <Section title="Where it shows">
        <ul className="space-y-1">
          {uses.map((u, i) => (
            <li key={i} className="text-[12px]">
              <span className="text-ink-100">{u.where}</span> <span className="text-ink-400">· {u.detail}</span>
            </li>
          ))}
          {!uses.length && <li className="text-[12px] text-ink-400">Nothing uses this type yet.</li>}
        </ul>
      </Section>
      {missing.length > 0 && (
        <Section title={`Not fed (${missing.length})`}>
          <p className="mb-1.5 text-[11.5px] text-ink-400">Defined but no source writes them. Cards skip them until data arrives.</p>
          <div className="flex flex-wrap gap-1">
            {missing.map((p) => (
              <button key={p.id} onClick={() => select({ kind: 'property', type: type.id, id: p.id })}>
                <Chip>{p.label}</Chip>
              </button>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}

function PropertyPanel({ type, propId }: { type: ObjectTypeDef; propId: string }) {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const select = useStudio((s) => s.select);
  const editProp = useEditProp(type.id, propId);
  const editType = useEditType(type.id);
  const p = type.properties.find((x) => x.id === propId)!;
  const feeds = feedsOf(def, type.id, propId);
  const uses = usesOf(def, type, propId);
  const sample = report?.samples[type.id];
  const numeric = p.type === 'number' || p.type === 'integer';
  const writers = def.mappings.filter((m) => m.objectType === type.id && m.fields.some((f) => f.property === propId)).length;

  return (
    <>
      <div className="border-b border-ink-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <h3 className="truncate text-[14px] font-semibold">{p.label || p.id}</h3>
          <span className="font-mono text-[10.5px] text-ink-400">{p.id}</span>
          <button onClick={() => select({ kind: 'type', id: type.id })} className="ml-auto text-ink-400 hover:text-ink-100" aria-label="Close property">
            <Icon name="close" className="h-3.5 w-3.5" />
          </button>
        </div>
        {sample && (
          <div className="mt-2 rounded-md bg-ink-850 px-2.5 py-1.5 text-[11.5px]">
            <span className="text-ink-400">Live on {sample.id}: </span>
            <span className="font-mono text-ink-100">{p.derive ? 'calculated in the runtime' : sampleText(sample.props[propId])}</span>
          </div>
        )}
      </div>
      <Section title="Definition">
        <Row label="Label">
          <TextIn label="Label" value={p.label} onChange={(v) => editProp((x) => (x.label = v))} />
        </Row>
        <Row label="Description">
          <TextIn label="Description" value={p.description} placeholder="Optional" onChange={(v) => editProp((x) => (x.description = v || undefined))} />
        </Row>
        <Row label="Type">
          <Select label="Type" value={p.type} options={PROP_TYPES} onChange={(v) => editProp((x) => (x.type = v))} />
        </Row>
        <Row label="Kind" hint="Attribute: fixed detail. Telemetry: a reading that changes. Calculated: worked out by the twin.">
          <Select label="Kind" value={propertyKind(p)} options={KINDS.map((k) => ({ value: k, label: KIND_LABELS[k] }))} onChange={(v) => editProp((x) => (x.kind = v))} />
        </Row>
        {propertyKind(p) === 'attribute' && (
          <Row label="Rules">
            <div className="flex flex-col gap-1 text-[11.5px] text-ink-300">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={!p.optional} onChange={(e) => editProp((x) => (x.optional = e.target.checked ? undefined : true))} /> Required: the object is not complete without it
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={!!p.identifier} onChange={(e) => editProp((x) => (x.identifier = e.target.checked || undefined))} /> Identifier: data naming this value lands on this object
              </label>
            </div>
          </Row>
        )}
        {propertyKind(p) === 'telemetry' && (
          <Row label="Expected every" hint="Seconds between readings. Late by 3× and it counts as stale (default 2 min).">
            <NumIn label="Expected every" value={p.expectEverySec} placeholder="2 min" onChange={(v) => editProp((x) => (x.expectEverySec = v))} />
          </Row>
        )}
        <Row label="Owned by" hint="Which system is allowed to set this value">
          <Select label="Owned by" value={p.systemOfRecord ?? 'sensor'} options={SOR} onChange={(v) => editProp((x) => (x.systemOfRecord = v))} />
        </Row>
        <Row label="If others write" hint="When a source that is not the owner writes this value while the owner feeds it too">
          <Select
            label="If others write"
            value={p.onConflict ?? 'keep-owner'}
            options={[
              { value: 'keep-owner', label: "Keep the owner's value" },
              { value: 'review', label: 'Hold for review (Outputs › API, ERP & sharing)' },
              { value: 'last-write', label: 'Latest write wins' },
            ]}
            onChange={(v) => editProp((x) => (x.onConflict = v === 'keep-owner' ? undefined : v))}
          />
        </Row>
        {p.type === 'enum' && (
          <Row label="Values">
            <div className="space-y-1">
              {(p.enum ?? []).map((e, i) => (
                <div key={i} className="flex items-center gap-1">
                  <span className="w-[80px] truncate font-mono text-[11px] text-ink-400">{e.value}</span>
                  <TextIn label={`Label for ${e.value}`} value={e.label} onChange={(v) => editProp((x) => (x.enum![i].label = v))} />
                </div>
              ))}
            </div>
          </Row>
        )}
      </Section>
      {numeric && (
        <Section title="Display">
          <Row label="Unit">
            <TextIn label="Unit" value={p.unit} placeholder="e.g. km/h" onChange={(v) => editProp((x) => (x.unit = v || undefined))} />
          </Row>
          <Row label="Decimals">
            <NumIn label="Decimals" value={p.decimals} placeholder="auto" onChange={(v) => editProp((x) => (x.decimals = v))} />
          </Row>
          <Row label="Multiply by" hint="e.g. 100 to show a 0–1 fraction as %">
            <NumIn label="Display multiplier" value={p.displayScale} placeholder="1" onChange={(v) => editProp((x) => (x.displayScale = v))} />
          </Row>
          <Row label="Bar">
            <div className="flex items-center gap-1.5">
              <label className="flex items-center gap-1 text-[11.5px] text-ink-300">
                <input type="checkbox" checked={!!p.bar} onChange={(e) => editProp((x) => (x.bar = e.target.checked ? { max: 100 } : undefined))} /> show
              </label>
              {p.bar && (
                <Select
                  label="Bar maximum"
                  className="flex-1"
                  value={typeof p.bar.max === 'string' ? p.bar.max : '__num'}
                  options={[{ value: '__num', label: 'fixed number' }, ...type.properties.filter((x) => x.id !== p.id && (x.type === 'number' || x.type === 'integer')).map((x) => ({ value: x.id, label: `of ${x.label}` }))]}
                  onChange={(v) => editProp((x) => (x.bar = { max: v === '__num' ? 100 : v }))}
                />
              )}
              {p.bar && typeof p.bar.max === 'number' && <NumIn label="Bar maximum value" className="w-[70px]" value={p.bar.max} onChange={(v) => editProp((x) => (x.bar = { max: v ?? 100 }))} />}
            </div>
          </Row>
          <Row label="Card position" hint="Empty = not shown on the card">
            <NumIn label="Card position" value={p.cardOrder} placeholder="not on card" onChange={(v) => editProp((x) => (x.cardOrder = v))} />
          </Row>
        </Section>
      )}
      {numeric && (
        <Section title="Status colours">
          {p.levelFn ? (
            <p className="text-[12px] text-ink-300">
              Set by the function <span className="font-mono text-amber">{p.levelFn}</span> (e.g. against the speed limit of the zone the vehicle is in).
            </p>
          ) : p.thresholds ? (
            <>
              <Row label="Bad when">
                <Select
                  label="Bad when"
                  value={p.thresholds.direction ?? 'above'}
                  options={[
                    { value: 'above', label: 'high (above levels)' },
                    { value: 'below', label: 'low (below levels)' },
                  ]}
                  onChange={(v) => editProp((x) => (x.thresholds!.direction = v))}
                />
              </Row>
              <Row label="Warning at">
                <NumIn label="Warning level" value={p.thresholds.warn} onChange={(v) => v !== undefined && editProp((x) => (x.thresholds!.warn = v))} />
              </Row>
              <Row label="Alarm at">
                <NumIn label="Alarm level" value={p.thresholds.alarm} onChange={(v) => v !== undefined && editProp((x) => (x.thresholds!.alarm = v))} />
              </Row>
              <Button kind="ghost" icon="trash" onClick={() => editProp((x) => (x.thresholds = undefined))}>
                Remove status colours
              </Button>
            </>
          ) : (
            <Button kind="outline" icon="plus" onClick={() => editProp((x) => (x.thresholds = { warn: 80, alarm: 95, direction: 'above' }))}>
              Add warning and alarm levels
            </Button>
          )}
        </Section>
      )}
      <Section title="Fed by">
        {p.derive ? (
          <p className="text-[12px] text-ink-300">
            Calculated by <span className="font-mono text-amber">{p.derive}</span> from other properties.
          </p>
        ) : feeds.length ? (
          <ul className="space-y-1">
            {feeds.map((f, i) => (
              <li key={i} className="rounded-md bg-ink-850 px-2.5 py-1.5 text-[11.5px]">
                <span className="font-mono text-cctv">{f.mapping.stream}</span>
                <span className="text-ink-400"> · </span>
                <span className="font-mono">{f.from}</span>
                {f.transform && <span className="text-ink-400"> ({f.transform})</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12px] text-ink-400">Not fed by any source yet.</p>
        )}
      </Section>
      <Section title="Used in">
        <ul className="space-y-1">
          {uses.map((u, i) => (
            <li key={i} className="text-[12px]">
              {u.where} <span className="text-ink-400">· {u.detail}</span>
            </li>
          ))}
          {!uses.length && <li className="text-[12px] text-ink-400">Readable through the API and in analyses; not shown in Vision.</li>}
        </ul>
      </Section>
      <div className="px-4 py-3">
        <Button
          kind="danger"
          icon="trash"
          onClick={() => {
            editType((t) => (t.properties = t.properties.filter((x) => x.id !== propId)));
            select({ kind: 'type', id: type.id });
          }}
        >
          Delete property
        </Button>
        {writers > 0 && <p className="mt-1.5 text-[11px] text-ink-400">{writers} mapping(s) write it: the publish check will ask you to remove those too.</p>}
      </div>
    </>
  );
}

// ───────────────────────── read-only collections ─────────────────────────

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <Card>
      <table className="w-full text-[12px]">
        <thead>
          <tr className="border-b border-ink-700/70 text-left text-[10.5px] uppercase tracking-[0.1em] text-ink-400">
            {head.map((h) => (
              <th key={h} className="px-3.5 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-ink-800/80 last:border-0">
              {r.map((c, j) => (
                <td key={j} className="px-3.5 py-2 align-top">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

const typeLabel = (def: PackageDef, id: string) => def.objectTypes.find((t) => t.id === id)?.label ?? id;
const Note = ({ children }: { children: React.ReactNode }) => <p className="mb-3 max-w-3xl text-[12.5px] leading-relaxed text-ink-300">{children}</p>;

function LinksView() {
  const def = useWorking();
  return (
    <>
      <Note>How twins relate: which machine feeds which, which vehicle a tracker is in. Vision and analyses follow these links. Editing arrives with the Pipelines phase.</Note>
      <Table
        head={['Link', 'From', 'To', 'Cardinality', 'Found by']}
        rows={def.linkTypes.map((l) => [l.label, typeLabel(def, l.from), typeLabel(def, l.to), l.cardinality, l.resolve.by === 'property' ? <span className="font-mono text-[11px]">{l.resolve.property}</span> : <span className="font-mono text-[11px]">fn {l.resolve.fn}</span>])}
      />
    </>
  );
}

function ActionsView() {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  return (
    <>
      <Note>What people (and later, agents and rules) are allowed to do to objects. Every action is checked and recorded in the audit log below.</Note>
      <Table
        head={['Action', 'On', 'Allowed when', 'Sets']}
        rows={def.actionTypes.map((a) => [
          <div>
            <div>{a.label}</div>
            {a.description && <div className="text-[11px] text-ink-400">{a.description}</div>}
          </div>,
          typeLabel(def, a.objectType),
          a.when ? <span className="font-mono text-[11px]">{`${a.when.property} = ${JSON.stringify(a.when.equals)}`}</span> : 'always',
          <span className="font-mono text-[11px]">{a.effects.flatMap((e) => Object.keys(e.set)).join(', ')}</span>,
        ])}
      />
      <h3 className="mb-2 mt-5 text-[11px] uppercase tracking-[0.12em] text-ink-400">Recent actions (audit)</h3>
      {report?.audit.length ? (
        <Table
          head={['When', 'Action', 'Objects', 'By', 'Result']}
          rows={[...report.audit].reverse().map((a) => [
            new Date(a.ts).toLocaleTimeString(),
            a.action,
            <span className="font-mono text-[11px]">{a.objectIds.join(', ')}</span>,
            a.actor,
            a.ok ? <Chip tone="ok">done</Chip> : <Chip tone="alarm">{a.message ?? 'refused'}</Chip>,
          ])}
        />
      ) : (
        <p className="text-[12px] text-ink-400">No actions yet. Acknowledge an alert in Vision and it appears here.</p>
      )}
    </>
  );
}

function KpisView() {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const select = useStudio((s) => s.select);
  const edit = useStudio((s) => s.edit);
  const site = report?.samples.site?.props;
  return (
    <>
      <Note>The numbers in Vision's top bar. Each reads one property of the site object, with an optional plan to compare against.</Note>
      <Table
        head={['KPI', 'Reads', 'Unit', 'Decimals', 'Plan', 'Live']}
        rows={def.kpis.map((k, i) => [
          <input
            aria-label={`KPI label ${k.id}`}
            className="w-full rounded bg-transparent px-1 py-0.5 outline-none hover:bg-ink-800 focus:bg-ink-800"
            value={k.label}
            onFocus={() => select({ kind: 'kpi', id: k.id })}
            onChange={(e) => edit((d) => (d.kpis[i].label = e.target.value))}
          />,
          <span className="font-mono text-[11px]">
            {k.objectId}.{k.property}
          </span>,
          <input
            aria-label={`KPI unit ${k.id}`}
            className="w-[70px] rounded bg-transparent px-1 py-0.5 outline-none hover:bg-ink-800 focus:bg-ink-800"
            value={k.unit ?? ''}
            placeholder="—"
            onChange={(e) => edit((d) => (d.kpis[i].unit = e.target.value || undefined))}
          />,
          <NumIn label={`KPI decimals ${k.id}`} className="w-[56px]" value={k.decimals} placeholder="auto" onChange={(v) => edit((d) => (d.kpis[i].decimals = v))} />,
          k.plan === undefined ? '—' : <span className="font-mono text-[11px]">{String(k.plan)}</span>,
          <span className="tabular font-mono text-[11px]">{sampleText(site?.[k.property])}</span>,
        ])}
      />
    </>
  );
}

function InterfacesView() {
  const def = useWorking();
  return (
    <>
      <Note>
        Shared shapes, so one screen or rule works for every type that has them. A rule written for “Located” works for every type that has a position, and for any vehicle type a client adds later.
      </Note>
      <Table
        head={['Interface', 'Requires', 'Implemented by']}
        rows={def.interfaces.map((i) => [
          <div>
            <div>{i.label}</div>
            {i.description && <div className="text-[11px] text-ink-400">{i.description}</div>}
          </div>,
          <span className="font-mono text-[11px]">{i.properties.join(', ')}</span>,
          def.objectTypes
            .filter((t) => t.interfaces?.includes(i.id))
            .map((t) => t.label)
            .join(', ') || '—',
        ])}
      />
    </>
  );
}

function TypeKits({ type }: { type: ObjectTypeDef }) {
  const def = useWorking();
  const kits = kitsFor(def, type.id);
  const inKits = (def.kits ?? []).filter((k) => k.parts.some((p) => p.type === type.id));
  if (!kits.length && !inKits.length) return null;
  return (
    <Section title="Kits">
      <ul className="space-y-1.5 text-[12px]">
        {kits.map((k) => (
          <li key={k.id}>
            <span className="text-ink-100">{k.label}</span>
            <span className="text-ink-400"> · {k.parts.map((p) => p.label).join(', ')}</span>
          </li>
        ))}
        {inKits.map((k) => (
          <li key={`in-${k.id}`} className="text-ink-400">
            A part of the {k.label.toLowerCase()}
          </li>
        ))}
      </ul>
      {kits.length > 0 && <p className="mt-1.5 text-[11px] text-ink-400">Register an object of this type with a kit on Atlas › Objects: its parts and their relations come with it.</p>}
    </Section>
  );
}

function KitsView() {
  const def = useWorking();
  const label = (id: string) => def.objectTypes.find((t) => t.id === id)?.label ?? def.interfaces.find((i) => i.id === id)?.label ?? id;
  const slot = (k: { parts: { slot: string; label: string }[] }, s: string) => (s === 'host' ? 'the host' : (k.parts.find((p) => p.slot === s)?.label ?? s));
  return (
    <>
      <Note>Templates of parts with their relations already set. Registering an object with a kit adds its parts in one go; each part only needs its id. Kits fit types or interfaces, so every vehicle shares one.</Note>
      {(def.kits ?? []).map((k) => (
        <div key={k.id} className="mb-4">
          <h3 className="mb-1 text-[13px] font-semibold">
            {k.label} <span className="font-normal text-ink-400">· for {k.appliesTo.map(label).join(', ')}</span>
          </h3>
          {k.description && <p className="mb-2 text-[12px] text-ink-400">{k.description}</p>}
          <Table
            head={['Part', 'Twin type', 'Required', 'Relations']}
            rows={k.parts.map((p) => [
              p.label,
              label(p.type),
              p.required ? 'yes' : '—',
              <span className="text-[11.5px] text-ink-300">
                {['Installed in the host', ...(p.links ?? []).map((l) => `${l.kind === 'depends-on' ? `Needs ${slot(k, l.to)}` : l.kind === 'runs-on' ? `Runs on ${slot(k, l.to)}` : `${l.kind} ${slot(k, l.to)}`}${l.medium || l.via ? ` (${[l.medium, l.via].filter(Boolean).join(', ')})` : ''}`)]
                  .filter((_, i) => i > 0 || !(p.links ?? []).some((l) => l.kind === 'runs-on' || l.kind === 'installed-in'))
                  .join(' · ')}
              </span>,
            ])}
          />
        </div>
      ))}
      {!def.kits?.length && <p className="text-[12px] text-ink-400">No kits in these definitions.</p>}
    </>
  );
}
