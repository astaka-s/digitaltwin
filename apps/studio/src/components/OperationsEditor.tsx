import { useMemo, useState } from 'react';
import type { ObjectTypeDef, OperationFigure, OperationFlowDef, OperationsDef, OperationStageDef, PackageDef } from '@platform/contracts';
import type { RuntimeReport } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { addFigure, addMember, addStage, figureObjects, figureValues, moveStage, removeFigure, removeMember, removeStage, setFlow, setMemberArea, typeOfObject, updateStage } from '../lib/operationsEdit';

/**
 * Editing the chain on Atlas › Operations, in place: each stage becomes a
 * card of fields (name, what it does, its figures, what works there), each
 * gap between stages says what moves on. Every change goes to the draft.
 */

export type Change = (fn: (o: OperationsDef) => OperationsDef) => void;

const small = 'rounded-md px-1.5 py-0.5 text-[11px] text-ink-300 hover:bg-ink-800 hover:text-ink-100 disabled:opacity-30 disabled:hover:bg-transparent';
const heading = 'px-0.5 pb-1 text-[10.5px] uppercase tracking-[0.12em] text-ink-500';

/** Types grouped by their area, for choosing what works in a stage or carries a flow. */
function TypeSelect({ def, value, onChange, exclude = [], placeholder }: { def: PackageDef; value: string; onChange: (id: string) => void; exclude?: string[]; placeholder: string }) {
  const groups = useMemo(() => {
    const m = new Map<string, ObjectTypeDef[]>();
    for (const t of def.objectTypes) {
      if (t.id === 'site' || t.id === 'alert' || exclude.includes(t.id)) continue;
      const a = t.category ?? 'Other';
      m.set(a, [...(m.get(a) ?? []), t]);
    }
    return [...m].sort((a, b) => a[0].localeCompare(b[0]));
  }, [def.objectTypes, exclude]);
  return (
    <select className="field field-sm" value={value} onChange={(e) => onChange(e.target.value)} aria-label={placeholder}>
      <option value="">{placeholder}</option>
      {groups.map(([area, ts]) => (
        <optgroup key={area} label={area}>
          {ts.map((t) => (
            <option key={t.id} value={t.id}>
              {t.plural}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/** Choose a value of one object to show as a figure: the object (the site by default), then which value. */
export function FigurePicker({ def, report, onPick, onCancel, what }: { def: PackageDef; report: RuntimeReport | null; onPick: (f: OperationFigure) => void; onCancel: () => void; what: string }) {
  const objects = useMemo(() => figureObjects(def, report), [def, report]);
  const [objectId, setObjectId] = useState(objects[0]?.id ?? '');
  const [property, setProperty] = useState('');
  const [label, setLabel] = useState('');
  const type = typeOfObject(def, report, objectId);
  const values = figureValues(type);
  const listId = `fig-objects-${what.replace(/\W/g, '')}`;
  return (
    <form
      className="mt-1 space-y-1.5 rounded-md border border-ink-700 bg-ink-900 p-2"
      aria-label={what}
      onSubmit={(e) => {
        e.preventDefault();
        if (objectId && property) onPick({ objectId, property, ...(label.trim() ? { label: label.trim() } : {}) });
      }}
    >
      <label className="block text-[10.5px] text-ink-400">
        From
        <input className="field field-sm mt-0.5" list={listId} value={objectId} onChange={(e) => (setObjectId(e.target.value), setProperty(''))} placeholder="SITE or an object id" />
        <datalist id={listId}>
          {objects.slice(0, 400).map((o) => (
            <option key={o.id} value={o.id}>
              {def.objectTypes.find((t) => t.id === o.type)?.label ?? o.type}
            </option>
          ))}
        </datalist>
      </label>
      <label className="block text-[10.5px] text-ink-400">
        Value
        <select className="field field-sm mt-0.5" value={property} onChange={(e) => setProperty(e.target.value)} disabled={!type}>
          <option value="">{type ? `A value of ${type.label}` : 'Unknown object'}</option>
          {values.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
              {p.unit ? ` (${p.unit})` : ''}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-[10.5px] text-ink-400">
        Shown as <span className="text-ink-500">(optional)</span>
        <input className="field field-sm mt-0.5" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={type?.properties.find((p) => p.id === property)?.label ?? 'its own name'} />
      </label>
      <div className="flex justify-end gap-1">
        <button type="button" className={small} onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" disabled={!objectId || !property} className="rounded-md bg-amber px-2 py-0.5 text-[11px] font-medium text-ink-950 hover:bg-amber/90 disabled:opacity-40">
          Add
        </button>
      </div>
    </form>
  );
}

function figureName(def: PackageDef, report: RuntimeReport | null, f: OperationFigure) {
  const p = typeOfObject(def, report, f.objectId)?.properties.find((x) => x.id === f.property);
  return { label: f.label ?? p?.label ?? f.property, from: `${f.objectId === 'SITE' ? 'Site' : f.objectId} · ${p?.label ?? f.property}` };
}

export function StageEditor({ stage: s, n, count, def, report, change }: { stage: OperationStageDef; n: number; count: number; def: PackageDef; report: RuntimeReport | null; change: Change }) {
  const [confirm, setConfirm] = useState(false);
  const [picking, setPicking] = useState(false);
  const [type, setType] = useState('');
  const [area, setArea] = useState('');
  const flowOn = def.operations?.flows.some((f) => f.from === s.id);
  const types = new Map(def.objectTypes.map((t) => [t.id, t]));

  return (
    <section className="flex min-w-[230px] flex-1 basis-0 flex-col rounded-xl border border-dashed border-amber/50 bg-ink-850/80" aria-label={`Stage ${n}: ${s.label}`}>
      <header className="space-y-1.5 border-b border-ink-700/70 px-3 py-2.5">
        <div className="flex items-center gap-1.5">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-ink-600 text-[10.5px] tabular-nums text-ink-300">{n}</span>
          <input className="field field-sm min-w-0 flex-1 font-semibold" value={s.label} onChange={(e) => change((o) => updateStage(o, s.id, { label: e.target.value }))} aria-label="Stage name" />
        </div>
        <textarea
          className="field field-sm min-h-[52px] resize-y leading-snug"
          value={s.description ?? ''}
          placeholder="What happens here, in a sentence or two"
          onChange={(e) => change((o) => updateStage(o, s.id, { description: e.target.value }))}
          aria-label="What happens here"
        />
        <div className="flex items-center gap-0.5">
          <button className={small} disabled={n === 1} onClick={() => change((o) => moveStage(o, s.id, -1))} title="Move this stage earlier in the chain">
            ← Earlier
          </button>
          <button className={small} disabled={n === count} onClick={() => change((o) => moveStage(o, s.id, 1))} title="Move this stage later in the chain">
            Later →
          </button>
          <button className={`${small} ml-auto hover:!text-alarm`} onClick={() => setConfirm(true)} title="Remove this stage">
            <Icon name="trash" className="inline h-3 w-3" /> Remove
          </button>
        </div>
        {confirm && (
          <div className="rounded-md border border-alarm/40 bg-alarm/[0.06] p-2" role="alertdialog" aria-label="Confirm removal">
            <div className="text-[11.5px] text-ink-100">Remove the stage {s.label}?</div>
            <div className="mt-0.5 text-[11px] text-ink-400">
              {flowOn ? 'What moves on from it goes too; ' : ''}the objects stay, they are just not shown in this stage. Undo brings it back.
            </div>
            <div className="mt-1.5 flex justify-end gap-1">
              <button className={small} onClick={() => setConfirm(false)}>
                Keep
              </button>
              <button className="rounded-md border border-alarm/50 px-2 py-0.5 text-[11px] text-alarm hover:bg-alarm/10" onClick={() => change((o) => removeStage(o, s.id))}>
                Remove
              </button>
            </div>
          </div>
        )}
      </header>

      <div className="border-b border-ink-700/70 px-3 py-2">
        <div className={heading}>Figures</div>
        {(s.figures ?? []).map((f, i) => {
          const nm = figureName(def, report, f);
          return (
            <div key={`${f.objectId}.${f.property}`} className="group flex items-center gap-1.5 py-0.5" title={nm.from}>
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-200">{nm.label}</span>
              <span className="truncate text-[10.5px] text-ink-500">{f.objectId === 'SITE' ? '' : f.objectId}</span>
              <button className="rounded p-0.5 text-ink-500 hover:text-alarm" onClick={() => change((o) => removeFigure(o, s.id, i))} aria-label={`Remove the figure ${nm.label}`}>
                <Icon name="close" className="h-3 w-3" />
              </button>
            </div>
          );
        })}
        {picking ? (
          <FigurePicker def={def} report={report} what={`New figure for ${s.label}`} onCancel={() => setPicking(false)} onPick={(f) => (change((o) => addFigure(o, s.id, f)), setPicking(false))} />
        ) : (
          <button className={`${small} mt-0.5`} onClick={() => setPicking(true)}>
            <Icon name="plus" className="inline h-3 w-3" /> Figure
          </button>
        )}
      </div>

      <div className="flex-1 px-3 py-2">
        <div className={heading}>What works here</div>
        {s.members.map((m, i) => {
          const t = types.get(m.type);
          return (
            <div key={`${m.type}.${i}`} className="py-1">
              <div className="flex items-center gap-1.5">
                <Icon name={t?.icon ?? 'cube'} className="h-3.5 w-3.5 shrink-0 text-ink-400" />
                <span className={`min-w-0 flex-1 truncate text-[12px] ${t ? 'text-ink-200' : 'text-warn'}`}>{t?.plural ?? `${m.type} (not a twin type)`}</span>
                <button className="rounded p-0.5 text-ink-500 hover:text-alarm" onClick={() => change((o) => removeMember(o, s.id, i))} aria-label={`Remove ${t?.plural ?? m.type} from ${s.label}`}>
                  <Icon name="close" className="h-3 w-3" />
                </button>
              </div>
              <label className="ml-5 mt-0.5 flex items-center gap-1 text-[10.5px] text-ink-500" title="Leave empty for all of them. Otherwise only those whose Area contains this text (e.g. pit) count here.">
                only where area has
                <input className="field field-sm !w-auto min-w-0 flex-1 !py-0 !text-[10.5px]" value={m.where?.matches ?? ''} placeholder="anywhere" onChange={(e) => change((o) => setMemberArea(o, s.id, i, e.target.value))} aria-label={`Area for ${t?.plural ?? m.type}`} />
              </label>
            </div>
          );
        })}
        <form
          className="mt-1.5 space-y-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (!type) return;
            change((o) => addMember(o, s.id, type, area));
            setType('');
            setArea('');
          }}
          aria-label={`Add to ${s.label}`}
        >
          <TypeSelect def={def} value={type} onChange={setType} placeholder="+ Add what works here" />
          {type && (
            <div className="flex items-center gap-1">
              <input className="field field-sm min-w-0 flex-1" value={area} onChange={(e) => setArea(e.target.value)} placeholder="only where area has… (optional)" />
              <button type="submit" className="rounded-md bg-amber px-2 py-0.5 text-[11px] font-medium text-ink-950 hover:bg-amber/90">
                Add
              </button>
            </div>
          )}
        </form>
      </div>
    </section>
  );
}

function FigureSlot({ def, report, figure, name, onSet }: { def: PackageDef; report: RuntimeReport | null; figure?: OperationFigure; name: string; onSet: (f: OperationFigure | undefined) => void }) {
  const [picking, setPicking] = useState(false);
  if (picking) return <FigurePicker def={def} report={report} what={name} onCancel={() => setPicking(false)} onPick={(f) => (onSet(f), setPicking(false))} />;
  if (!figure)
    return (
      <button className={small} onClick={() => setPicking(true)}>
        <Icon name="plus" className="inline h-3 w-3" /> {name}
      </button>
    );
  const nm = figureName(def, report, figure);
  return (
    <div className="flex w-full items-center gap-1 text-left" title={nm.from}>
      <span className="text-[10px] uppercase tracking-wider text-ink-500">{name}</span>
      <span className="min-w-0 flex-1 truncate text-[11px] text-ink-200">{nm.label}</span>
      <button className="rounded p-0.5 text-ink-500 hover:text-alarm" onClick={() => onSet(undefined)} aria-label={`Remove the ${name.toLowerCase()}`}>
        <Icon name="close" className="h-3 w-3" />
      </button>
    </div>
  );
}

/** What moves on from a stage (to the next, or off the site after the last). */
export function FlowEditor({ from, flow, last, def, report, change }: { from: OperationStageDef; flow?: OperationFlowDef; last: boolean; def: PackageDef; report: RuntimeReport | null; change: Change }) {
  const [carrier, setCarrier] = useState('');
  const put = (patch: Partial<OperationFlowDef>) => change((o) => setFlow(o, from.id, { label: flow?.label ?? '', rate: flow?.rate, total: flow?.total, carriedBy: flow?.carriedBy, ...patch }));
  if (!flow)
    return (
      <div className="flex w-[150px] shrink-0 flex-col items-center justify-center px-2 text-center">
        <button className="rounded-md border border-dashed border-ink-600 px-2 py-1.5 text-[11px] text-ink-300 hover:border-amber/60 hover:text-ink-100" onClick={() => put({ label: 'Material' })}>
          <Icon name="plus" className="inline h-3 w-3" /> {last ? 'What leaves the site' : 'What moves on'}
        </button>
      </div>
    );
  return (
    <div className="flex w-[170px] shrink-0 flex-col justify-center gap-1.5 px-2" aria-label={`What moves on from ${from.label}`}>
      <input className="field field-sm text-center" value={flow.label} onChange={(e) => put({ label: e.target.value })} placeholder="What moves, e.g. ROM coal" aria-label="What moves" />
      <div className="flex items-center" aria-hidden>
        <span className="h-px flex-1 bg-amber/60" />
        <Icon name="chevron" className="-ml-1.5 h-3 w-3 text-amber" />
      </div>
      <FigureSlot def={def} report={report} figure={flow.rate} name="Rate" onSet={(rate) => put({ rate })} />
      <FigureSlot def={def} report={report} figure={flow.total} name="Total" onSet={(total) => put({ total })} />
      <div className="flex flex-wrap gap-1">
        {(flow.carriedBy ?? []).map((c) => {
          const t = def.objectTypes.find((x) => x.id === c);
          return (
            <span key={c} className="inline-flex items-center gap-1 rounded-full border border-ink-700 py-0.5 pl-2 pr-1 text-[10.5px] text-ink-300">
              {t?.plural.toLowerCase() ?? c}
              <button className="text-ink-500 hover:text-alarm" onClick={() => put({ carriedBy: flow.carriedBy?.filter((x) => x !== c) })} aria-label={`Not carried by ${t?.plural ?? c}`}>
                <Icon name="close" className="h-2.5 w-2.5" />
              </button>
            </span>
          );
        })}
      </div>
      <TypeSelect
        def={def}
        value={carrier}
        exclude={flow.carriedBy}
        placeholder="+ Carried by"
        onChange={(id) => {
          if (id) put({ carriedBy: [...(flow.carriedBy ?? []), id] });
          setCarrier('');
        }}
      />
      {last && <div className="text-center text-[10.5px] text-ink-500">leaves the site</div>}
      <button className={`${small} self-center hover:!text-alarm`} onClick={() => change((o) => setFlow(o, from.id, null))}>
        Remove what moves
      </button>
    </div>
  );
}

/** A new stage at the end of the chain. */
export function AddStage({ ops, change, onError, first }: { ops: OperationsDef | undefined; change: Change; onError: (msg: string) => void; first?: boolean }) {
  const [label, setLabel] = useState('');
  return (
    <form
      className="ml-3 flex w-[210px] shrink-0 flex-col justify-center gap-1.5 rounded-xl border border-dashed border-ink-600 p-3"
      aria-label="Add a stage"
      onSubmit={(e) => {
        e.preventDefault();
        const r = addStage(ops, label);
        if ('error' in r) return onError(r.error);
        change(() => r.ops);
        setLabel('');
      }}
    >
      <div className="text-[12px] font-medium text-ink-100">{first ? 'First stage' : 'Add a stage'}</div>
      <input className="field field-sm" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={first ? 'e.g. Open pit' : 'e.g. Rail loadout'} aria-label="New stage name" />
      <button type="submit" disabled={!label.trim()} className="self-end rounded-md bg-amber px-2 py-0.5 text-[11px] font-medium text-ink-950 hover:bg-amber/90 disabled:opacity-40">
        Add
      </button>
      <p className="text-[10.5px] leading-snug text-ink-500">It goes at the end; move it with Earlier / Later.</p>
    </form>
  );
}
