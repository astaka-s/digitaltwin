import { Card, Chip } from '../components/common';
import { useStudio, useWorking } from '../state/studio';

/** Pipelines: every mapping that runs. Quick mapping lives on Sources; the visual builder arrives in phase 3. */
export function PipelinesTab() {
  const def = useWorking();
  const select = useStudio((s) => s.select);
  const openMapper = useStudio((s) => s.openMapper);
  const report = useStudio((s) => s.report);
  const unmapped = report?.unmapped.filter(([, n]) => n > 0) ?? [];
  return (
    <div className="h-full overflow-y-auto p-4 scroll-thin">
      <p className="mb-3 max-w-3xl text-[12.5px] leading-relaxed text-ink-300">
        Mappings turn records from a source into objects: which stream, which object it is about, and which field goes into which property (with unit conversions). Map a new stream from its source in the Sources tab;
        the visual builder with joins, calculations and quality checks arrives in the next phase.
      </p>
      {unmapped.length > 0 && (
        <div className="mb-3 rounded-lg border border-warn/30 bg-warn/5 px-3.5 py-2.5 text-[12px] text-ink-200">
          <b className="text-warn">Arriving but not mapped:</b> {unmapped.map(([k, n]) => `${k} (${n.toLocaleString()})`).join(', ')}
        </div>
      )}
      <Card>
        <table className="w-full text-[12px]">
          <thead>
            <tr className="border-b border-ink-700/70 text-left text-[10.5px] uppercase tracking-[0.1em] text-ink-400">
              <th className="py-2 pl-3.5 font-medium">Stream</th>
              <th className="px-2 font-medium">Object type</th>
              <th className="px-2 font-medium">Object id from</th>
              <th className="px-2 font-medium">Mode</th>
              <th className="font-medium">Fields</th>
              <th className="pr-3.5" />
            </tr>
          </thead>
          <tbody>
            {def.mappings.map((m) => (
              <tr key={m.id} className="border-b border-ink-800/80 align-top last:border-0">
                <td className="py-1.5 pl-3.5">
                  <button className="font-mono text-cctv hover:underline" onClick={() => select({ kind: 'stream', source: m.source, id: m.stream }, 'sources')}>
                    {m.stream}
                  </button>
                </td>
                <td className="px-2">
                  <button className="hover:underline" onClick={() => select({ kind: 'type', id: m.objectType }, 'ontology')}>
                    {def.objectTypes.find((t) => t.id === m.objectType)?.label ?? m.objectType}
                  </button>
                </td>
                <td className="px-2 font-mono text-[11px] text-ink-300">{m.key.from === 'subject' ? 'subject' : m.key.path}</td>
                <td className="px-2">
                  <Chip>{m.mode}</Chip>
                </td>
                <td className="py-1.5 pr-3.5">
                  <div className="flex flex-wrap gap-1">
                    {m.fields.map((f) => (
                      <span key={f.property} className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-[10.5px] text-ink-300" title={`${f.path ?? JSON.stringify(f.const)} → ${f.property}`}>
                        {f.property}
                        {f.transform ? '*' : ''}
                        {f.write === 'if-empty' ? '°' : ''}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="pr-3.5 text-right">
                  {m.source !== 'demo-simulator' && (
                    <button className="text-[11.5px] text-cctv hover:underline" onClick={() => openMapper({ source: m.source, stream: m.stream })}>
                      Edit
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <p className="mt-2 text-[11px] text-ink-400">* converted (unit or rounding) · ° only written if empty, so a person's or another system's value is kept</p>
    </div>
  );
}
