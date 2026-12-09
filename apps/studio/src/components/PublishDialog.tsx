import { check } from '../lib/check';
import { useMemo, useState } from 'react';
import { Icon } from '@platform/ui';
import { diff } from '../lib/model';
import { isLive, useStudio } from '../state/studio';
import { sampleObject } from '../lib/journey';
import { consoleUrl, StagePills } from './Journey';
import { Button, Chip } from './common';

/** Review the draft against the live version: what changes, what is wrong, then publish with a note. */
export function PublishDialog({ onClose }: { onClose: () => void }) {
  const draft = useStudio((s) => s.draft);
  const published = useStudio((s) => s.published);
  const publish = useStudio((s) => s.publish);
  const discard = useStudio((s) => s.discard);
  const notify = useStudio((s) => s.notify);
  const select = useStudio((s) => s.select);
  const [note, setNote] = useState('');
  const [done, setDone] = useState<{ version: number; types: string[]; sources: string[] } | null>(null);

  const changes = useMemo(() => (draft ? diff(published.definition, draft) : []), [draft, published]);
  const issues = useMemo(() => (draft ? check(draft) : []), [draft]);
  const errors = issues.filter((i) => i.level === 'error');

  if (done) return <Published {...done} onClose={onClose} />;
  if (!draft) return null;
  const go = () => {
    // What this version changes, to show it working right after.
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const changedMaps = draft.mappings.filter((m) => !same(m, published.definition.mappings.find((x) => x.id === m.id)));
    const sources = draft.sources.filter((x) => !same(x, published.definition.sources.find((y) => y.id === x.id))).map((x) => x.id);
    const types = [...new Set(changedMaps.map((m) => m.objectType)), ...draft.mappings.filter((m) => sources.includes(m.source)).map((m) => m.objectType)];
    const v = publish(note.trim());
    notify(`Version ${v.version} is live. Open Consoles update within a second.`);
    setDone({ version: v.version, types: [...new Set(types)], sources: [...new Set([...sources, ...changedMaps.map((m) => m.source)])] });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink-950/70 pt-[8vh] backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label="Publish changes" className="panel flex max-h-[80vh] w-[680px] flex-col rounded-xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-2 border-b border-ink-700 px-4 py-3">
          <h2 className="text-[14px] font-semibold">Publish changes</h2>
          <span className="text-[12px] text-ink-400">
            version {published.version} → {published.version + 1}
          </span>
          <button onClick={onClose} className="ml-auto text-ink-400 hover:text-ink-100" aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3 scroll-thin">
          <section>
            <h3 className="mb-1.5 text-[11px] uppercase tracking-[0.12em] text-ink-400">Checks</h3>
            {issues.length === 0 ? (
              <div className="flex items-center gap-2 text-[12.5px] text-ok">
                <Icon name="check" className="h-4 w-4" /> No problems found.
              </div>
            ) : (
              <ul className="space-y-1">
                {issues.map((i, n) => (
                  <li key={n} className="flex items-start gap-2 rounded-md bg-ink-900/70 px-2.5 py-1.5 text-[12px]">
                    <Icon name="warning" className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${i.level === 'error' ? 'text-alarm' : 'text-warn'}`} />
                    <div className="min-w-0 flex-1">
                      <span className="text-ink-300">{i.where}: </span>
                      {i.message}
                    </div>
                    {i.target && (
                      <button
                        className="shrink-0 text-[11px] text-cctv hover:underline"
                        onClick={() => {
                          select(i.target!.prop ? { kind: 'property', type: i.target!.type, id: i.target!.prop } : { kind: 'type', id: i.target!.type }, 'ontology');
                          onClose();
                        }}
                      >
                        Fix
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h3 className="mb-1.5 text-[11px] uppercase tracking-[0.12em] text-ink-400">Changes ({changes.length})</h3>
            {changes.length === 0 ? (
              <p className="text-[12px] text-ink-400">The draft is the same as the live version.</p>
            ) : (
              <ul className="divide-y divide-ink-800 rounded-md border border-ink-700">
                {changes.map((c, n) => (
                  <li key={n} className="flex items-start gap-2 px-2.5 py-1.5 text-[12px]">
                    <Chip tone={c.kind === 'added' ? 'ok' : c.kind === 'removed' ? 'alarm' : 'info'}>{c.kind}</Chip>
                    <div className="min-w-0">
                      <div>
                        <span className="text-ink-400">{c.area} · </span>
                        {c.label}
                      </div>
                      {c.detail && <div className="mt-0.5 break-words font-mono text-[11px] text-ink-400">{c.detail}</div>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <label className="block">
            <span className="mb-1 block text-[11px] uppercase tracking-[0.12em] text-ink-400">Note</span>
            <input className="field" placeholder="What changed and why, e.g. Renamed payload for the client's reports" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
        <footer className="flex items-center gap-2 border-t border-ink-700 px-4 py-3">
          <Button
            kind="danger"
            icon="trash"
            onClick={() => {
              discard();
              notify('Draft discarded');
              onClose();
            }}
          >
            Discard draft
          </Button>
          <span className="ml-auto text-[11.5px] text-ink-400">{errors.length ? `Fix ${errors.length} problem${errors.length > 1 ? 's' : ''} to publish` : 'Every open Console picks this up live'}</span>
          <Button kind="primary" icon="check" disabled={errors.length > 0 || changes.length === 0} onClick={go}>
            Publish
          </Button>
        </footer>
      </div>
    </div>
  );
}

/** After publishing: is it running, and a way straight to it in the Console. */
function Published({ version, types, sources, onClose }: { version: number; types: string[]; sources: string[]; onClose: () => void }) {
  const report = useStudio((s) => s.report);
  const def = useStudio((s) => s.published.definition);
  const live = isLive(report);
  const running = live && report!.definitionVersion >= version;
  const types2 = types.length ? types : [...new Set(def.mappings.map((m) => m.objectType))];
  const object = sampleObject(report, types2);
  const label = (t: string) => def.objectTypes.find((x) => x.id === t)?.label ?? def.interfaces.find((x) => x.id === t)?.label ?? t;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink-950/70 pt-[10vh] backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label="Published" className="panel w-[560px] rounded-xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-2 border-b border-ink-700 px-4 py-3">
          <Icon name="check" className="h-4 w-4 text-ok" />
          <h2 className="text-[14px] font-semibold">Version {version} is published</h2>
          <button onClick={onClose} className="ml-auto text-ink-400 hover:text-ink-100" aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="space-y-3 px-4 py-3 text-[12.5px]">
          <p className={running ? 'text-ok' : 'text-ink-300'}>
            {running ? `The Console is running v${report!.definitionVersion}.` : live ? `The Console is loading v${version}…` : 'No Console is open. Sources start when one opens.'}
          </p>
          {sources.map((id) => {
            const src = def.sources.find((x) => x.id === id);
            return src ? (
              <div key={id}>
                <div className="mb-1 text-[11px] text-ink-400">{src.label}</div>
                <StagePills src={src} />
              </div>
            ) : null;
          })}
          {types.length > 0 && <p className="text-[11.5px] text-ink-400">Changed: {types.map(label).join(', ')}.</p>}
        </div>
        <footer className="flex items-center gap-2 border-t border-ink-700 px-4 py-3">
          <Button onClick={onClose}>Close</Button>
          <a href={consoleUrl(object)} target="twin-console" className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-amber px-3 py-1.5 text-[12px] font-medium text-ink-950 hover:bg-amber/90">
            {object ? `See ${object} in the Console` : 'Open the Console'}
            <Icon name="external" className="h-3.5 w-3.5" />
          </a>
        </footer>
      </div>
    </div>
  );
}
