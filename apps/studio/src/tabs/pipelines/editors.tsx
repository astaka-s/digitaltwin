import { useState } from 'react';
import type { FieldMapping, MappingDef, ObjectTypeDef, PipelineStats, QualityCheck, Transform } from '@platform/contracts';
import { describeCheck, EXPR_FUNCTIONS, EXPR_SCOPE_FUNCTIONS, exprProblem } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { Button, Chip, sampleText } from '../../components/common';
import { NumIn } from '../../components/fields';

export type EditMapping = (fn: (m: MappingDef) => void) => void;

/** An expression box that says what is wrong while you type. */
export function ExprInput({ value, onChange, placeholder, label, rows = 1 }: { value: string; onChange: (v: string) => void; placeholder?: string; label: string; rows?: number }) {
  const problem = value.trim() ? exprProblem(value) : null;
  return (
    <div className="min-w-0 flex-1">
      <textarea
        aria-label={label}
        rows={rows}
        spellCheck={false}
        className={`field resize-y font-mono ${problem ? '!border-alarm/60' : ''}`}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      {problem && <div className="mt-0.5 text-[11px] text-alarm">{problem}</div>}
    </div>
  );
}

export function FunctionHelp() {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3 text-[11.5px]">
      <button onClick={() => setOpen((x) => !x)} className="flex items-center gap-1 text-ink-300 hover:text-ink-100">
        <Icon name="chevron" className={`h-3 w-3 transition ${open ? '' : '-rotate-90'}`} /> How to write expressions
      </button>
      {open && (
        <div className="mt-2 rounded-lg border border-ink-700 bg-ink-900/70 p-3 text-ink-300">
          <p className="mb-2">
            Use field names as they arrive (<span className="font-mono text-ink-100">speed_kmh</span>, <span className="font-mono text-ink-100">engine.temp</span>), numbers, text in quotes, <span className="font-mono">+ − × ÷ %</span>, comparisons
            (<span className="font-mono">== != &lt; &lt;= &gt; &gt;=</span>), <span className="font-mono">and or not</span> and <span className="font-mono">cond ? a : b</span>. Also <span className="font-mono">id</span> (the object id), <span className="font-mono">time</span>{' '}
            and, in checks, <span className="font-mono">value</span>.
          </p>
          <div className="grid grid-cols-2 gap-x-6 gap-y-0.5">
            {Object.entries(EXPR_SCOPE_FUNCTIONS).map(([k, d]) => (
              <div key={k}>
                <span className="font-mono text-amber">{k}</span>
                <span className="text-ink-400">({d.split(' — ')[0]})</span> <span>{d.split(' — ')[1] ?? ''}</span>
              </div>
            ))}
            {Object.entries(EXPR_FUNCTIONS).map(([k, f]) => (
              <div key={k}>
                <span className="font-mono text-ink-100">{k}</span>
                <span className="text-ink-400">({f.args})</span> {f.doc}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function FilterEditor({ m, edit }: { m: MappingDef; edit: EditMapping }) {
  return (
    <div>
      <p className="mb-2 text-[12px] text-ink-300">Keep only records where this is true. Empty: keep every record.</p>
      <ExprInput label="Filter" rows={2} value={m.filter ?? ''} placeholder='e.g. speed_kmh >= 0 and status != "test"' onChange={(v) => edit((x) => (x.filter = v.trim() ? v : undefined))} />
      <FunctionHelp />
    </div>
  );
}

export function ComputedEditor({ m, edit }: { m: MappingDef; edit: EditMapping }) {
  const list = m.computed ?? [];
  return (
    <div>
      <p className="mb-2 text-[12px] text-ink-300">New fields calculated from the record, and from other objects with obj(id, "property"). They can then be checked and mapped like any field.</p>
      <div className="space-y-2">
        {list.map((c, i) => (
          <div key={i} className="flex items-start gap-2">
            <input
              aria-label={`Calculated field ${i + 1} name`}
              className="field w-[170px] shrink-0 font-mono"
              value={c.path}
              placeholder="name"
              onChange={(e) => edit((x) => (x.computed![i].path = e.target.value.replace(/[^\w.]/g, '_')))}
            />
            <span className="pt-1 text-ink-400">=</span>
            <ExprInput label={`Calculated field ${i + 1} expression`} value={c.expr} placeholder='e.g. round(payload / obj(id, "capacity") * 100, 1)' onChange={(v) => edit((x) => (x.computed![i].expr = v))} />
            <button className="pt-1 text-ink-400 hover:text-alarm" aria-label="Remove calculated field" onClick={() => edit((x) => (x.computed = x.computed!.filter((_, j) => j !== i)))}>
              <Icon name="trash" className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
      <div className="mt-2">
        <Button kind="outline" icon="plus" onClick={() => edit((x) => (x.computed = [...(x.computed ?? []), { path: `calc${(x.computed?.length ?? 0) + 1}`, expr: '' }]))}>
          Add calculated field
        </Button>
      </div>
      <FunctionHelp />
    </div>
  );
}

const KINDS: { value: QualityCheck['kind']; label: string }[] = [
  { value: 'required', label: 'must be present' },
  { value: 'range', label: 'within a range' },
  { value: 'allowed', label: 'one of a list' },
  { value: 'pattern', label: 'matches a pattern' },
  { value: 'expr', label: 'expression is true' },
];
const ON_FAIL: { value: QualityCheck['onFail']; label: string }[] = [
  { value: 'flag', label: 'count it, keep the record' },
  { value: 'skip-field', label: "don't write it (or values calculated from it)" },
  { value: 'drop', label: 'drop the record' },
];

export function ChecksEditor({ m, edit, fields, stats }: { m: MappingDef; edit: EditMapping; fields: string[]; stats?: PipelineStats }) {
  const list = m.checks ?? [];
  const add = () =>
    edit((x) => {
      const n = (x.checks?.length ?? 0) + 1;
      let id = `check-${n}`;
      while (x.checks?.some((c) => c.id === id)) id += 'b';
      x.checks = [...(x.checks ?? []), { id, path: fields[0] ?? '', kind: 'range', min: 0, onFail: 'flag' }];
    });
  return (
    <div>
      <p className="mb-2 text-[12px] text-ink-300">Rules each record must pass. Failures are counted per check, with the latest example, so bad data is visible instead of silently on the dashboard.</p>
      <div className="space-y-2">
        {list.map((c, i) => {
          const s = stats?.checks[c.id];
          const set = (fn: (q: QualityCheck) => void) => edit((x) => fn(x.checks![i]));
          return (
            <div key={c.id} className="rounded-lg border border-ink-700 bg-ink-900/60 p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <input aria-label="Check name" className="field field-sm w-[160px]" value={c.label ?? ''} placeholder={c.id} onChange={(e) => set((q) => (q.label = e.target.value || undefined))} />
                <select aria-label="Check field" className="field field-sm w-[150px]" value={c.path} onChange={(e) => set((q) => (q.path = e.target.value))}>
                  {!fields.includes(c.path) && <option value={c.path}>{c.path || '—'}</option>}
                  {fields.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
                <select aria-label="Check rule" className="field field-sm w-[150px]" value={c.kind} onChange={(e) => set((q) => (q.kind = e.target.value as QualityCheck['kind']))}>
                  {KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
                {c.kind === 'range' && (
                  <>
                    <NumIn label="Minimum" className="!w-[70px] shrink-0" value={c.min} placeholder="min" onChange={(v) => set((q) => (q.min = v))} />
                    <span className="text-ink-400">to</span>
                    <NumIn label="Maximum" className="!w-[70px] shrink-0" value={c.max} placeholder="max" onChange={(v) => set((q) => (q.max = v))} />
                  </>
                )}
                {c.kind === 'allowed' && (
                  <input
                    aria-label="Allowed values"
                    className="field field-sm w-[220px]"
                    value={(c.values ?? []).join(', ')}
                    placeholder="a, b, c"
                    onChange={(e) =>
                      set(
                        (q) =>
                          (q.values = e.target.value
                            .split(',')
                            .map((v) => v.trim())
                            .filter(Boolean)),
                      )
                    }
                  />
                )}
                {c.kind === 'pattern' && <input aria-label="Pattern" className="field field-sm w-[220px] font-mono" value={c.pattern ?? ''} placeholder="^HT-\d+$" onChange={(e) => set((q) => (q.pattern = e.target.value))} />}
                <span className="text-ink-400">if not:</span>
                <select aria-label="On failure" className="field field-sm w-[190px]" value={c.onFail} onChange={(e) => set((q) => (q.onFail = e.target.value as QualityCheck['onFail']))}>
                  {ON_FAIL.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
                <button className="ml-auto text-ink-400 hover:text-alarm" aria-label="Remove check" onClick={() => edit((x) => (x.checks = x.checks!.filter((_, j) => j !== i)))}>
                  <Icon name="trash" className="h-3.5 w-3.5" />
                </button>
              </div>
              {c.kind === 'expr' && (
                <div className="mt-2">
                  <ExprInput label="Check expression" value={c.expr ?? ''} placeholder="e.g. value <= obj(id, 'capacity') * 1.1" onChange={(v) => set((q) => (q.expr = v))} />
                </div>
              )}
              <div className="mt-1.5 flex items-center gap-2 text-[11px] text-ink-400">
                <span className="font-mono">{describeCheck(c)}</span>
                {s ? (
                  <span className={s.failed ? 'text-warn' : ''}>
                    · {s.failed.toLocaleString()} failed{s.example ? ` · latest ${s.example.id ?? ''} = ${sampleText(s.example.value)}` : ''}
                  </span>
                ) : (
                  stats && <span className="text-ok">· passing</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-2">
        <Button kind="outline" icon="plus" onClick={add}>
          Add check
        </Button>
      </div>
    </div>
  );
}

export function FieldsEditor({ m, edit, type, fields }: { m: MappingDef; edit: EditMapping; type?: ObjectTypeDef; fields: string[] }) {
  const set = (i: number, fn: (f: FieldMapping) => void) => edit((x) => fn(x.fields[i]));
  const unused = (type?.properties ?? []).filter((p) => !m.fields.some((f) => f.property === p.id) && !p.derive);
  return (
    <div>
      <p className="mb-2 text-[12px] text-ink-300">Which field goes into which property of {type?.label ?? m.objectType}, with optional unit conversion.</p>
      <table className="w-full text-[12px]">
        <thead>
          <tr className="border-b border-ink-700 text-left text-[10.5px] uppercase tracking-[0.1em] text-ink-400">
            <th className="py-1.5 font-medium">Property</th>
            <th className="font-medium">From field</th>
            <th className="font-medium" title="value × factor + offset">Convert</th>
            <th className="font-medium">Round</th>
            <th className="font-medium" title="Keep a value another system or a person set">Only if empty</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {m.fields.map((f, i) => {
            const p = type?.properties.find((x) => x.id === f.property);
            const scale = f.transform?.find((t) => t.kind === 'scale') as Extract<Transform, { kind: 'scale' }> | undefined;
            const round = f.transform?.find((t) => t.kind === 'round') as Extract<Transform, { kind: 'round' }> | undefined;
            const lookup = f.transform?.some((t) => t.kind === 'lookup');
            const setT = (kind: Transform['kind'], t: Transform | undefined) =>
              set(i, (x) => {
                const rest = (x.transform ?? []).filter((y) => y.kind !== kind);
                const next = t ? (kind === 'scale' ? [t, ...rest] : [...rest, t]) : rest;
                x.transform = next.length ? next : undefined;
              });
            return (
              <tr key={i} className="border-b border-ink-800">
                <td className="py-1 pr-2">
                  {p?.label ?? <span className="text-alarm">{f.property} (missing)</span>}
                  <span className="ml-1.5 font-mono text-[10px] text-ink-500">
                    {f.property}
                    {p?.unit ? ` · ${p.unit}` : ''}
                  </span>
                </td>
                <td className="pr-2">
                  {f.path !== undefined ? (
                    <select aria-label={`Field for ${f.property}`} className="field field-sm min-w-[150px]" value={f.path} onChange={(e) => set(i, (x) => (x.path = e.target.value))}>
                      {!fields.includes(f.path) && <option value={f.path}>{f.path}</option>}
                      {fields.map((x) => (
                        <option key={x} value={x}>
                          {x}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="font-mono text-[11px]">= {JSON.stringify(f.const)}</span>
                  )}
                </td>
                <td className="pr-2">
                  <span className="flex items-center gap-1">
                    <span className="text-ink-400">×</span>
                    <NumIn label={`Factor for ${f.property}`} className="!w-[64px] shrink-0" value={scale?.factor} placeholder="1" onChange={(v) => setT('scale', v === undefined && !scale?.offset ? undefined : { kind: 'scale', factor: v ?? 1, offset: scale?.offset })} />
                    <span className="text-ink-400">+</span>
                    <NumIn label={`Offset for ${f.property}`} className="!w-[56px] shrink-0" value={scale?.offset} placeholder="0" onChange={(v) => setT('scale', v === undefined && scale?.factor === undefined ? undefined : { kind: 'scale', factor: scale?.factor ?? 1, offset: v })} />
                  </span>
                  {lookup && <Chip>lookup table</Chip>}
                </td>
                <td className="pr-2">
                  <NumIn label={`Decimals for ${f.property}`} className="!w-[52px] shrink-0" value={round?.decimals} placeholder="—" onChange={(v) => setT('round', v === undefined ? undefined : { kind: 'round', decimals: v })} />
                </td>
                <td>
                  <input aria-label={`Only if empty for ${f.property}`} type="checkbox" checked={f.write === 'if-empty'} onChange={(e) => set(i, (x) => (x.write = e.target.checked ? 'if-empty' : undefined))} />
                </td>
                <td className="text-right">
                  <button className="text-ink-400 hover:text-alarm" aria-label={`Stop writing ${f.property}`} onClick={() => edit((x) => (x.fields = x.fields.filter((_, j) => j !== i)))}>
                    <Icon name="trash" className="h-3.5 w-3.5" />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {unused.length > 0 && (
        <div className="mt-2 flex items-center gap-2">
          <select
            aria-label="Add a property"
            className="field field-sm w-[260px]"
            value=""
            onChange={(e) => {
              const pid = e.target.value;
              if (pid) edit((x) => x.fields.push({ property: pid, path: fields[0] ?? '' }));
            }}
          >
            <option value="">+ Also write a property…</option>
            {unused.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
