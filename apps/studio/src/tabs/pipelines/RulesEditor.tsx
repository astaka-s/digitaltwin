import type { RuleDef } from '@platform/contracts';
import { Icon } from '@platform/ui';
import { exprProblem } from '@platform/runtime';
import { ago, Button, Chip } from '../../components/common';
import { isLive, useStudio, useWorking } from '../../state/studio';

/**
 * Rules: conditions on objects that open alerts in Vision. Each names an
 * twin type or interface and an expression over its properties; live
 * counters come from Vision.
 */
export function RulesEditor() {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const report = useStudio((s) => s.report);
  const live = isLive(report);
  const targets = [...def.objectTypes.map((t) => ({ id: t.id, label: t.label })), ...def.interfaces.map((i) => ({ id: i.id, label: `${i.label} (every type that has it)` }))];
  const put = (id: string, fn: (r: RuleDef) => void) => edit((d) => fn(d.rules.find((x) => x.id === id)!));
  const add = () =>
    edit((d) => {
      let n = d.rules.length + 1;
      while (d.rules.some((r) => r.id === `rule-${n}`)) n++;
      d.rules.push({ id: `rule-${n}`, label: 'New rule', objectType: d.objectTypes.find((t) => t.interfaces?.includes('vehicle'))?.interfaces?.includes('vehicle') ? 'vehicle' : d.objectTypes[0].id, when: 'speedKmh > 40', forSeconds: 5, severity: 'warning', autoClear: true, enabled: false, message: '{id}: speed {speedKmh} km/h' });
    });

  return (
    <div className="h-full min-h-0 overflow-y-auto p-4 pb-16 scroll-thin">
      <div className="mx-auto max-w-[1100px]">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Icon name="bell" className="h-5 w-5 text-amber" />
        <h2 className="text-[18px] font-semibold">Rules → alerts</h2>
        <span className="ml-2 min-w-0 flex-1 text-[12px] text-ink-400">An alert opens about the object when the condition has held for the time given; auto-clearing rules close it when it ends.</span>
        <span className="ml-auto shrink-0">
          <Button kind="outline" icon="plus" onClick={add}>
            New rule
          </Button>
        </span>
      </div>
      {!def.rules.length && <p className="text-[12.5px] text-ink-400">No rules yet. Kits add theirs (Source › Sources › Add a system), or add one here.</p>}
      <ul className="space-y-2">
        {def.rules.map((r) => {
          const st = live ? report?.rules?.[r.id] : undefined;
          const problem = exprProblem(r.when);
          return (
            <li key={r.id} className={`rounded-lg border p-3 ${r.enabled ? 'border-ink-700' : 'border-ink-800 opacity-70'}`}>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <input type="checkbox" checked={r.enabled} onChange={(e) => put(r.id, (x) => (x.enabled = e.target.checked))} className="accent-amber" aria-label={`Rule ${r.label} on`} />
                <input value={r.label} onChange={(e) => put(r.id, (x) => (x.label = e.target.value))} className="min-w-0 flex-1 rounded bg-transparent text-[13px] font-medium outline-none hover:bg-ink-800/60 focus:bg-ink-800" aria-label="Rule name" />
                <span className="w-[104px] shrink-0">
                  <select value={r.severity} onChange={(e) => put(r.id, (x) => (x.severity = e.target.value as RuleDef['severity']))} className="field py-0.5 text-[11.5px]" aria-label="Severity">
                    {['critical', 'warning', 'info'].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </span>
                {st && (
                  <span className="flex items-center gap-1.5 text-[11px]">
                    <Chip tone={st.error ? 'alarm' : st.active ? 'warn' : 'ok'}>{st.error ? 'error' : `${st.active} active now`}</Chip>
                    <span className="text-ink-400">
                      watching {st.watching} · {st.opened} opened{st.lastOpenedAt ? `, last ${ago(st.lastOpenedAt)}` : ''}
                    </span>
                  </span>
                )}
                <button
                  onClick={() => edit((d) => (d.rules = d.rules.filter((x) => x.id !== r.id)))}
                  className="text-ink-400 hover:text-alarm"
                  aria-label={`Remove rule ${r.label}`}
                  title="Remove"
                >
                  <Icon name="trash" className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-[1fr_2fr_90px_110px] gap-2 text-[11.5px]">
                <label>
                  <span className="mb-0.5 block text-ink-400">On</span>
                  <select value={r.objectType} onChange={(e) => put(r.id, (x) => (x.objectType = e.target.value))} className="field py-1">
                    {targets.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="mb-0.5 block text-ink-400">When</span>
                  <input value={r.when} onChange={(e) => put(r.id, (x) => (x.when = e.target.value))} className={`field py-1 font-mono ${problem ? 'border-alarm/60' : ''}`} spellCheck={false} />
                  {problem && <span className="text-alarm">{problem}</span>}
                </label>
                <label>
                  <span className="mb-0.5 block text-ink-400">Lasting (s)</span>
                  <input type="number" min={0} value={r.forSeconds ?? 0} onChange={(e) => put(r.id, (x) => (x.forSeconds = Number(e.target.value) || 0))} className="field py-1 text-right" />
                </label>
                <label className="flex items-end gap-1.5 pb-1.5">
                  <input type="checkbox" checked={r.autoClear} onChange={(e) => put(r.id, (x) => (x.autoClear = e.target.checked))} className="accent-amber" />
                  Clears itself
                </label>
                <label className="col-span-4">
                  <span className="mb-0.5 block text-ink-400">Message ({'{id}'} and {'{property}'} are filled in)</span>
                  <input value={r.message} onChange={(e) => put(r.id, (x) => (x.message = e.target.value))} className="field py-1" />
                </label>
              </div>
            </li>
          );
        })}
      </ul>
      </div>
    </div>
  );
}
