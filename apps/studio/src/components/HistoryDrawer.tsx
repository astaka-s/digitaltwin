import { useState } from 'react';
import { Icon } from '@platform/ui';
import { diff } from '../lib/model';
import { useStudio } from '../state/studio';
import { Button, Chip, when } from './common';

/** Every published version, newest first, with what changed and a rollback. */
export function HistoryDrawer({ onClose }: { onClose: () => void }) {
  const history = useStudio((s) => s.history);
  const rollback = useStudio((s) => s.rollback);
  const live = history[history.length - 1];
  const [confirm, setConfirm] = useState<number | null>(null);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-ink-950/50" onClick={onClose}>
      <aside role="dialog" aria-label="Version history" className="panel flex h-full w-[420px] flex-col" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-2 border-b border-ink-700 px-4 py-3">
          <Icon name="history" className="h-4 w-4 text-ink-300" />
          <h2 className="text-[14px] font-semibold">Version history</h2>
          <button onClick={onClose} className="ml-auto text-ink-400 hover:text-ink-100" aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <ol className="flex-1 space-y-2 overflow-y-auto p-3 scroll-thin">
          {[...history].reverse().map((v, i, arr) => {
            const prev = arr[i + 1];
            const n = prev ? diff(prev.definition, v.definition).length : 0;
            return (
              <li key={v.version} className={`rounded-lg border px-3 py-2.5 ${v === live ? 'border-ok/40 bg-ok/5' : 'border-ink-700 bg-ink-900/60'}`}>
                <div className="flex items-center gap-2">
                  <span className="tabular text-[13px] font-semibold">v{v.version}</span>
                  {v === live && <Chip tone="ok">live</Chip>}
                  <span className="ml-auto text-[11px] text-ink-400">{when(v.publishedAt)}</span>
                </div>
                <div className="mt-1 text-[12.5px] text-ink-200">{v.note}</div>
                <div className="mt-1 flex items-center gap-2 text-[11px] text-ink-400">
                  <span>by {v.publishedBy}</span>
                  {prev && <span>· {n} change{n === 1 ? '' : 's'}</span>}
                  {v !== live &&
                    (confirm === v.version ? (
                      <span className="ml-auto flex items-center gap-1">
                        <Button kind="danger" onClick={() => (rollback(v.version), setConfirm(null))}>
                          Make live
                        </Button>
                        <Button onClick={() => setConfirm(null)}>Cancel</Button>
                      </span>
                    ) : (
                      <span className="ml-auto">
                        <Button kind="outline" icon="reset" onClick={() => setConfirm(v.version)}>
                          Roll back
                        </Button>
                      </span>
                    ))}
                </div>
              </li>
            );
          })}
        </ol>
        <p className="border-t border-ink-700 px-4 py-3 text-[11.5px] leading-relaxed text-ink-400">
          Rolling back publishes the old definitions again as a new version, so nothing is lost and you can roll forward the same way.
        </p>
      </aside>
    </div>
  );
}
