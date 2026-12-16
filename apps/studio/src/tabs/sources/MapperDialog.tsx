import { useMemo, useState } from 'react';
import type { Envelope, MappingDef, ObjectTypeDef } from '@platform/contracts';
import { getPath, toLabel } from '@platform/runtime';
import { applyMapping, keyDef, keyOf, NEW_TYPE, suggestTargets as suggest, type Target } from '../../lib/mapping';
import { Icon } from '@platform/ui';
import { Button, Chip, sampleText } from '../../components/common';
import { useStudio, useWorking } from '../../state/studio';

/**
 * Quick mapping: which object a stream's records are about and which field
 * goes into which property. Fields can become new properties in one click.
 * The full visual pipeline builder (joins, calculations, checks) is the
 * Pipelines tab in the next phase; this covers most sources.
 */

export function MapperDialog() {
  const def = useWorking();
  const mapping = useStudio((s) => s.mapping)!;
  const openMapper = useStudio((s) => s.openMapper);
  const discoveries = useStudio((s) => s.discoveries);
  const report = useStudio((s) => s.report);
  const edit = useStudio((s) => s.edit);
  const select = useStudio((s) => s.select);
  const notify = useStudio((s) => s.notify);
  const close = () => openMapper(null);

  const src = def.sources.find((s) => s.id === mapping.source)!;
  const stream = src.streams.find((s) => s.id === mapping.stream)!;
  const existing = mapping.objectType
    ? def.mappings.find((m) => m.source === src.id && m.stream === stream.id && m.objectType === mapping.objectType)
    : def.mappings.find((m) => m.source === src.id && m.stream === stream.id);

  // Sample records: from the last discover, else from Vision.
  const samples: Envelope[] = useMemo(() => {
    const d = discoveries[src.id]?.samples.filter((e) => e.type === stream.id) ?? [];
    if (d.length) return d.slice(0, 3);
    const live = report?.sources.find((s) => s.sourceId === src.id)?.samples[stream.id];
    return live ? [live] : [];
  }, [discoveries, report, src.id, stream.id]);

  const [typeId, setTypeId] = useState<string>(existing?.objectType ?? (mapping.objectType && def.objectTypes.some((t) => t.id === mapping.objectType) ? mapping.objectType : NEW_TYPE));
  const [newType, setNewType] = useState(toLabel(stream.label === 'Records' || stream.label === 'Rows' ? src.label : stream.label));
  const [key, setKey] = useState<string>(existing ? keyOf(existing.key) : samples[0]?.subject ? '__subject' : (stream.fields[0]?.path ?? '__subject'));
  const [fixedId, setFixedId] = useState(existing?.key.from === 'fixed' ? existing.key.id : '');
  const [mode, setMode] = useState<MappingDef['mode']>(existing?.mode ?? 'upsert');
  const type = def.objectTypes.find((t) => t.id === typeId);
  const idField = typeof src.settings.subjectField === 'string' ? src.settings.subjectField : '';
  const [targets, setTargets] = useState<Record<string, Target>>(() => suggest(stream.fields, type, existing, key, idField));

  const changeType = (id: string) => {
    setTypeId(id);
    const t = def.objectTypes.find((x) => x.id === id);
    if (t) setMode('patch');
    else setMode('upsert');
    setTargets(suggest(stream.fields, t, existing?.objectType === id ? existing : undefined, key, idField));
  };

  const mapped = Object.values(targets).filter((t) => t !== '__skip').length;
  const keyLabel = key === '__subject' ? 'the object id field set on the source' : key === '__fixed' ? 'source (always the same object)' : key;

  const save = () => {
    let res = { typeId };
    edit((d) => {
      res = applyMapping(d, { source: src.id, stream: stream.id, fields: stream.fields, typeId, newType, key: keyDef(key, fixedId), mode, targets, existing });
    });
    notify(`Mapped ${mapped} field(s) into ${type?.label ?? newType}. Publish to start it in Vision.`);
    select({ kind: 'type', id: res.typeId });
    close();
  };

  const propsOf = (t?: ObjectTypeDef) => t?.properties ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink-950/70 pt-[5vh] backdrop-blur-sm" onClick={close}>
      <div role="dialog" aria-label="Map a stream to objects" className="panel flex max-h-[88vh] w-[880px] flex-col rounded-xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-2 border-b border-ink-700 px-4 py-3">
          <Icon name="plug" className="h-4 w-4 text-ink-300" />
          <h2 className="text-[14px] font-semibold">Map to objects</h2>
          <span className="text-[12px] text-ink-400">
            {src.label} · <span className="font-mono">{stream.id}</span>
          </span>
          <button onClick={close} className="ml-auto text-ink-400 hover:text-ink-100" aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="grid grid-cols-3 gap-4 border-b border-ink-800 px-4 py-3">
          <label className="block">
            <span className="mb-1 block text-[11.5px] text-ink-200">Records are about</span>
            <select className="field" value={typeId} onChange={(e) => changeType(e.target.value)} aria-label="Twin type">
              <option value={NEW_TYPE}>A new kind of object…</option>
              {def.objectTypes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
            {typeId === NEW_TYPE && <input className="field mt-1.5" value={newType} onChange={(e) => setNewType(e.target.value)} placeholder="Name, e.g. Light vehicle" aria-label="New twin type name" />}
          </label>
          <label className="block">
            <span className="mb-1 block text-[11.5px] text-ink-200">Which one: object id from</span>
            <select className="field" value={key} onChange={(e) => setKey(e.target.value)} aria-label="Object id from">
              <option value="__subject">Object id field of the source{samples[0]?.subject ? ` (e.g. ${samples[0].subject})` : ''}</option>
              <option value="__fixed">Always one object (the source describes a single thing)</option>
              {key.startsWith('__identity') && <option value={key}>A registered identifier{key.includes(':') ? ` in ${key.split(':')[1]}` : ''}</option>}
              {stream.fields.map((f) => (
                <option key={f.path} value={f.path}>
                  {f.path}
                </option>
              ))}
            </select>
            {key === '__fixed' && <input className="field mt-1.5" value={fixedId} onChange={(e) => setFixedId(e.target.value)} placeholder="Object id, e.g. WX-01" aria-label="Fixed object id" />}
            {key === '__subject' && !samples[0]?.subject && <span className="mt-1 block text-[11px] text-warn">The source has no object id field set; pick a field here.</span>}
          </label>
          <label className="block">
            <span className="mb-1 block text-[11.5px] text-ink-200">When the object is new</span>
            <select className="field" value={mode} onChange={(e) => setMode(e.target.value as MappingDef['mode'])} aria-label="Mode">
              <option value="upsert">Create it</option>
              <option value="patch">Ignore it (only update existing objects)</option>
            </select>
            <span className="mt-1 block text-[11px] text-ink-400">{mode === 'patch' ? 'Use to add data to objects another source creates.' : 'Each new id becomes a new object.'}</span>
          </label>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 bg-ink-900">
              <tr className="border-b border-ink-700 text-left text-[10.5px] uppercase tracking-[0.1em] text-ink-400">
                <th className="py-2 pl-4 font-medium">Field</th>
                <th className="px-2 text-right font-medium">Sample</th>
                <th className="px-2 font-medium" />
                <th className="pr-4 font-medium">Goes into</th>
              </tr>
            </thead>
            <tbody>
              {stream.fields.map((f) => {
                const tg = targets[f.path] ?? '__skip';
                const isKey = key === f.path || (key === '__subject' && f.path === idField);
                return (
                  <tr key={f.path} className={`border-b border-ink-800 ${tg === '__skip' ? 'opacity-60' : ''}`}>
                    <td className="py-1.5 pl-4">
                      <span className="font-mono">{f.path}</span>
                      <span className="ml-2 text-[10.5px] text-ink-500">
                        {f.type}
                        {f.unit ? ` · ${f.unit}` : ''}
                      </span>
                      {isKey && (
                        <span className="ml-2">
                          <Chip tone="amber">object id</Chip>
                        </span>
                      )}
                    </td>
                    <td className="tabular px-2 text-right font-mono text-[11px] text-ink-300">{samples.length ? sampleText(getPath(samples[0].data, f.path)) : '—'}</td>
                    <td className="px-2 text-ink-500">
                      <Icon name="arrow" className="h-3.5 w-3.5" />
                    </td>
                    <td className="py-1 pr-4">
                      <select
                        aria-label={`Target for ${f.path}`}
                        className="field field-sm"
                        value={tg}
                        onChange={(e) => setTargets((x) => ({ ...x, [f.path]: e.target.value }))}
                      >
                        <option value="__skip">Don't use</option>
                        <option value="__new">New property “{toLabel(f.path)}”</option>
                        {propsOf(type).map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label} ({p.id})
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!stream.fields.length && <p className="px-4 py-6 text-[12px] text-ink-400">This stream has no known fields yet. Use “Find streams” on the source to look at real records first.</p>}
        </div>
        <footer className="flex items-center gap-2 border-t border-ink-700 px-4 py-3">
          <span className="text-[11.5px] text-ink-400">
            {mapped} field(s) into {type?.label ?? (newType || 'a new type')}, one object per {keyLabel}.
          </span>
          <span className="ml-auto" />
          <Button onClick={close}>Cancel</Button>
          <Button kind="primary" icon="check" disabled={!mapped || (typeId === NEW_TYPE && !newType.trim()) || (key === '__fixed' && !fixedId.trim())} onClick={save}>
            Save mapping
          </Button>
        </footer>
      </div>
    </div>
  );
}
