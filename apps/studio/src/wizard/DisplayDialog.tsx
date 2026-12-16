import { useMemo, useState } from 'react';
import { Icon } from '@platform/ui';
import { Button } from '../components/common';
import { applyDisplay, displayNote, displayProblem, draftFrom, objectsOf } from '../lib/display';
import { isLive, useStudio, useWorking } from '../state/studio';
import { DisplayEditor } from './DisplayEditor';

/** Show in Vision, for a twin type that exists: the wizard's step 6 on its own. Goes into the draft. */
export function DisplayDialog({ typeId, onClose }: { typeId: string; onClose: () => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const notify = useStudio((s) => s.notify);
  const report = useStudio((s) => s.report);
  const type = def.objectTypes.find((t) => t.id === typeId);
  // Objects: those the definition names, and those the running twin has.
  const objects = useMemo(() => [...new Set([...objectsOf(def, typeId), ...(isLive(report) ? (report?.ids?.[typeId] ?? []) : []), ...(def.site?.pins ?? []).filter((p) => p.type === typeId).map((p) => p.objectId)])], [def, typeId, report]);
  const [draft, setDraft] = useState(() => (type ? draftFrom(def, type) : null));
  if (!type || !draft) return null;
  const problem = displayProblem(type, draft, objects);
  const save = () => {
    let changes: string[] = [];
    edit((d) => {
      changes = applyDisplay(d, typeId, draft);
    });
    notify(`${type.label}: ${changes.join(' · ')}. Publish to show it in Vision.`);
    onClose();
  };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink-950/70 pt-[4vh] backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label="Show in Vision" className="panel flex max-h-[90vh] w-[1000px] max-w-[96vw] flex-col rounded-xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-2 border-b border-ink-700 px-4 py-3">
          <Icon name="eye" className="h-4 w-4 text-amber" />
          <h2 className="text-[14px] font-semibold">Show in Vision</h2>
          <span className="text-[12px] text-ink-400">{type.label}</span>
          <button onClick={onClose} className="ml-auto text-ink-400 hover:text-ink-100" aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
          {type.render3d?.kind === 'builtin' && <p className="mb-3 rounded-lg border border-ink-700 bg-ink-850 px-3 py-2 text-[12px] text-ink-300">This type has a built-in 3D model drawn by its zone. Choosing a look here draws a marker or model for each of its objects instead.</p>}
          <DisplayEditor def={def} type={type} objects={objects} values={{}} value={draft} onChange={setDraft} />
        </div>
        <footer className="flex items-center gap-2 border-t border-ink-700 px-4 py-3">
          <span className="text-[11.5px] text-ink-400">{problem ?? displayNote(draft, objects) ?? `${objects.length} object${objects.length === 1 ? '' : 's'}, all placed.`}</span>
          <span className="ml-auto" />
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" icon="check" disabled={!!problem} onClick={save}>
            Save to draft
          </Button>
        </footer>
      </div>
    </div>
  );
}
