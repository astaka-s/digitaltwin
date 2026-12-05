import { useState } from 'react';
import type { Discovery } from '@platform/contracts';
import { getPath } from '@platform/runtime';
import { sampleText } from '../../components/common';

/** Streams a connector found, with their fields and real sample values. */
export function DiscoveryView({ d }: { d: Discovery }) {
  const [i, setI] = useState(0);
  const st = d.streams[i];
  if (!st) return <p className="text-[12px] text-ink-400">No streams found.</p>;
  const samples = d.samples.filter((e) => e.type === st.id).slice(0, 4);
  return (
    <div>
      {d.streams.length > 1 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {d.streams.map((s, n) => (
            <button key={s.id} onClick={() => setI(n)} className={`rounded-md px-2 py-0.5 text-[11.5px] ${n === i ? 'bg-ink-700 text-ink-100' : 'text-ink-300 hover:bg-ink-800'}`}>
              {s.label}
            </button>
          ))}
        </div>
      )}
      <div className="mb-2 text-[11.5px] text-ink-400">
        Stream <span className="font-mono text-ink-200">{st.id}</span> · {st.fields.length} fields{st.description ? ` · ${st.description}` : ''}
        {samples[0]?.subject && (
          <>
            {' '}
            · object ids like <span className="font-mono text-ink-200">{samples.map((s) => s.subject).filter(Boolean).slice(0, 3).join(', ')}</span>
          </>
        )}
      </div>
      <div className="overflow-x-auto rounded-lg border border-ink-700">
        <table className="w-full text-[11.5px]">
          <thead>
            <tr className="border-b border-ink-700 text-left text-[10px] uppercase tracking-[0.1em] text-ink-400">
              <th className="py-1.5 pl-3 font-medium">Field</th>
              <th className="px-2 font-medium">Type</th>
              {samples.map((s, n) => (
                <th key={n} className="px-2 text-right font-medium">
                  {s.subject ?? `#${n + 1}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {st.fields.map((f) => (
              <tr key={f.path} className="border-b border-ink-800 last:border-0">
                <td className="py-1 pl-3 font-mono">{f.path}</td>
                <td className="px-2 text-ink-400">
                  {f.type}
                  {f.unit ? ` · ${f.unit}` : ''}
                </td>
                {samples.map((s, n) => (
                  <td key={n} className="tabular px-2 text-right font-mono text-ink-200">
                    {sampleText(getPath(s.data, f.path))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
