import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@platform/ui';
import { watchMore } from '@platform/runtime';
import { isLive, useStudio, useWorking, WORKSPACE } from '../state/studio';
import { listObjects, STATE_LABEL } from '../lib/objects';
import { EXAMPLES, search, type Result, type Run } from '../lib/search';
import { VOCABULARY } from '../lib/industry';
import { consoleUrl } from './Journey';

/**
 * ⌘K: search or ask. "integrate a vehicle tracker" offers the way to do it;
 * "where does vehicle speed come from" answers from the model; a name finds
 * the type, source, stream, rule, pipeline or live object.
 */
export function SearchPalette({ onClose }: { onClose: () => void }) {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => input.current?.focus(), []);

  const published = useStudio((s) => s.published.definition);
  // Objects named in the definitions count too, so an asset just added is found before its data arrives.
  const objects = useMemo(() => listObjects(def, published, report, isLive(report)), [def, published, report]);
  const out = useMemo(() => {
    const ids: Record<string, string[]> = {};
    const states: Record<string, string> = {};
    for (const o of objects) {
      (ids[o.type] ??= []).push(o.id);
      states[`${o.type}/${o.id}`] = STATE_LABEL[o.state];
    }
    return search(def, q, { ids, states, report: isLive(report) ? report : null });
  }, [def, q, objects, report]);
  // An object named in the question ("EX-01 heading"): ask the running twin for its values.
  const asked = out.objects.join(',');
  useEffect(() => {
    if (asked) watchMore(WORKSPACE, asked.split(','));
  }, [asked]);
  const sections: { title: string; items: Result[] }[] = [
    { title: 'Do it', items: out.do },
    { title: 'Answers', items: out.answers },
    { title: 'Found', items: out.found },
    { title: 'Guides', items: out.guides },
  ].filter((s) => s.items.length);
  const flat = sections.flatMap((s) => s.items);
  const active = flat[Math.min(i, flat.length - 1)];

  useEffect(() => {
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [i]);

  const run = (r: Run) => {
    onClose();
    const st = useStudio.getState();
    switch (r.kind) {
      case 'wizard':
        return st.openDialog('new-object', { name: r.name, option: r.option });
      case 'dialog':
        return st.openDialog(r.dialog, { objectType: r.objectType });
      case 'select':
        return st.select(r.sel, r.tab);
      case 'tab':
        return st.setTab(r.tab);
      case 'display':
        return st.openDisplay(r.type);
      case 'console':
        window.open(consoleUrl(r.object), 'twin-console');
        return;
      case 'object':
        return st.openObject(r.id);
      case 'asset':
        return st.openAsset(r.type, r.object, r.value);
    }
  };
  const primary = (r: Result): Run => (r.kind === 'answer' ? r.links[0].run : r.run);

  let n = -1;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink-950/60 pt-[10vh] backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label="Search" className="panel w-[min(760px,94vw)] overflow-hidden rounded-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-ink-700 px-3.5">
          <Icon name="search" className="h-4 w-4 text-ink-400" />
          <input
            ref={input}
            value={q}
            onChange={(e) => (setQ(e.target.value), setI(0))}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') (e.preventDefault(), setI((x) => Math.min(x + 1, flat.length - 1)));
              if (e.key === 'ArrowUp') (e.preventDefault(), setI((x) => Math.max(x - 1, 0)));
              if (e.key === 'Enter' && active) run(primary(active));
              if (e.key === 'Escape') onClose();
            }}
            placeholder={`Search or ask: ${VOCABULARY.searchHint}, excavator heading, where is a truck…`}
            aria-label="Search or ask"
            className="h-12 flex-1 bg-transparent text-[14px] outline-none placeholder:text-ink-500"
          />
          <kbd className="rounded border border-ink-600 px-1 text-[10px] text-ink-400">esc</kbd>
        </div>

        {q.trim() && out.understood.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-ink-800 px-3.5 py-1.5 text-[11px] text-ink-400">
            Understood:
            {out.understood.map((w, k) => (
              <span key={k} className={`rounded px-1.5 py-px ${k === 0 && out.intent ? 'bg-amber/15 text-amber' : 'bg-ink-800 text-ink-200'}`}>
                {w}
              </span>
            ))}
          </div>
        )}

        <div ref={list} className="max-h-[62vh] overflow-y-auto pb-2 scroll-thin">
          {!q.trim() && (
            <div className="px-3.5 py-3">
              <div className="mb-2 text-[12px] text-ink-300">Type what you want in your own words: to add something, to find it, to see a value now and where it comes from (“excavator heading”, “EX-01 heading”), or where something is (“where is HT-04”).</div>
              <div className="flex flex-wrap gap-1.5">
                {EXAMPLES.map((x) => (
                  <button key={x} onClick={() => (setQ(x), setI(0), input.current?.focus())} className="rounded-full border border-ink-600 px-2.5 py-1 text-[11.5px] text-ink-200 hover:border-amber/60 hover:text-amber">
                    {x}
                  </button>
                ))}
              </div>
            </div>
          )}

          {sections.map((s) => (
            <section key={s.title} aria-label={s.title}>
              <h3 className="px-3.5 pb-1 pt-2.5 text-[10.5px] font-semibold uppercase tracking-wider text-ink-500">{s.title}</h3>
              <ul>
                {s.items.map((r) => {
                  n++;
                  const me = n;
                  const on = active === r;
                  return (
                    <li key={r.id} data-active={on} onMouseMove={() => i !== me && setI(me)}>
                      {r.kind === 'answer' ? (
                        <div className={`mx-2 my-1 rounded-lg border px-3 py-2 ${on ? 'border-amber/50 bg-ink-800/70' : 'border-ink-700'}`}>
                          <div className="mb-1 flex items-center gap-2 text-[13px] font-medium">
                            <Icon name={r.icon} className="h-3.5 w-3.5 text-amber" />
                            {r.title}
                          </div>
                          <dl className="grid grid-cols-[88px_1fr] gap-x-2 gap-y-0.5 text-[11.5px]">
                            {r.lines.map((l) => (
                              <div key={l.label} className="contents">
                                <dt className="text-ink-400">{l.label}</dt>
                                <dd className="text-ink-200">{l.text}</dd>
                              </div>
                            ))}
                          </dl>
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {r.links.map((l) => (
                              <button key={l.label} onClick={() => run(l.run)} className="rounded-md border border-ink-600 px-2 py-0.5 text-[11px] text-ink-200 hover:border-amber/60 hover:text-amber">
                                {l.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : r.kind === 'guide' ? (
                        <button onClick={() => run(r.run)} className={`block w-full px-3.5 py-1.5 text-left ${on ? 'bg-ink-700/60' : ''}`}>
                          <div className="flex items-center gap-2.5 text-[12.5px]">
                            <Icon name={r.icon} className="h-3.5 w-3.5 text-ink-400" />
                            {r.title}
                          </div>
                          {on && (
                            <ol className="ml-6 mt-1 list-decimal pl-3 text-[11.5px] text-ink-300">
                              {r.steps.map((x) => (
                                <li key={x}>{x}</li>
                              ))}
                            </ol>
                          )}
                        </button>
                      ) : (
                        <button onClick={() => run(r.run)} className={`flex w-full items-center gap-2.5 px-3.5 py-1.5 text-left ${on ? 'bg-ink-700/60' : ''}`}>
                          <Icon name={r.icon} className={`h-3.5 w-3.5 ${r.kind === 'do' ? 'text-amber' : 'text-ink-400'}`} />
                          <span className="min-w-0">
                            <span className={`block truncate text-[12.5px] ${r.kind === 'do' ? 'font-medium' : ''}`}>{r.title}</span>
                            <span className="block truncate text-[11px] text-ink-400">{r.sub}</span>
                          </span>
                          {r.kind === 'found' && <span className="ml-auto shrink-0 text-[10.5px] text-ink-500">{r.what}</span>}
                          {on && r.kind === 'do' && <kbd className="ml-auto shrink-0 rounded border border-ink-600 px-1 text-[10px] text-ink-400">↵</kbd>}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

          {q.trim() && !flat.length && (
            <div className="px-3.5 py-4 text-[12px] text-ink-400">
              Nothing matches “{q}”.{' '}
              <button onClick={() => run({ kind: 'wizard', name: q.trim() })} className="text-amber hover:underline">
                Add “{q.trim()}” as a new object
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
