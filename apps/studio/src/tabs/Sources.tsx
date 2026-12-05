import { useState } from 'react';
import { Icon } from '@platform/ui';
import { ago, Card, Chip, Dot, Empty, sampleText } from '../components/common';
import { typesOfStream } from '../lib/model';
import { isLive, useStudio, useWorking } from '../state/studio';

/**
 * Sources (phase 1: read-only). Each connected system, its health from the
 * running runtime, its streams and a live sample record. Adding sources
 * through connector forms arrives in phase 2.
 */
export function SourcesTab() {
  const def = useWorking();
  const sel = useStudio((s) => s.sel);
  const select = useStudio((s) => s.select);
  const report = useStudio((s) => s.report);
  const live = isLive(report);
  const srcId = sel?.kind === 'source' ? sel.id : sel?.kind === 'stream' ? sel.source : def.sources[0]?.id;
  const src = def.sources.find((s) => s.id === srcId);
  const status = report?.sources.find((s) => s.sourceId === srcId);
  const streamId = sel?.kind === 'stream' ? sel.id : src?.streams[0]?.id;
  const stream = src?.streams.find((s) => s.id === streamId);
  const sample = streamId ? status?.samples[streamId] : undefined;
  const [showAll, setShowAll] = useState(false);

  return (
    <div className="grid h-full min-h-0 grid-cols-[280px_1fr]">
      <aside className="flex min-h-0 flex-col border-r border-ink-800">
        <ul className="flex-1 space-y-1 overflow-y-auto p-2 scroll-thin">
          {def.sources.map((s) => {
            const st = report?.sources.find((x) => x.sourceId === s.id);
            const tone = !live || !st ? 'off' : st.state === 'ok' ? 'ok' : st.state === 'degraded' ? 'warn' : st.state === 'down' ? 'alarm' : 'off';
            return (
              <li key={s.id}>
                <button
                  onClick={() => select({ kind: 'source', id: s.id })}
                  className={`w-full rounded-lg border px-3 py-2 text-left transition ${s.id === srcId ? 'border-ink-500 bg-ink-800' : 'border-ink-800 hover:border-ink-700 hover:bg-ink-850'}`}
                >
                  <div className="flex items-center gap-2 text-[12.5px]">
                    <Dot tone={tone} />
                    <span className="truncate font-medium">{s.label}</span>
                  </div>
                  <div className="mt-0.5 flex gap-2 text-[11px] text-ink-400">
                    <span>{s.connector}</span>
                    <span>· {s.streams.length} streams</span>
                    {st && live && <span className="tabular">· {Math.round(st.rate).toLocaleString()}/s</span>}
                  </div>
                </button>
              </li>
            );
          })}
          <li className="rounded-lg border border-dashed border-ink-700 px-3 py-3 text-[11.5px] leading-relaxed text-ink-400">
            <div className="mb-1 flex items-center gap-1.5 text-ink-300">
              <Icon name="plug" className="h-3.5 w-3.5" /> Add a source
            </div>
            GPS / fleet, sensors (MQTT, OPC UA), databases, REST APIs, files, cameras and video analytics. Connector setup forms come in the next phase.
          </li>
        </ul>
      </aside>
      {src ? (
        <div className="min-h-0 overflow-y-auto p-4 scroll-thin">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <h2 className="text-[18px] font-semibold">{src.label}</h2>
            <Chip>{src.connector}</Chip>
            <Chip>runs on {src.runsOn ?? 'cloud'}</Chip>
            {!live ? <Chip>no runtime open</Chip> : status ? <Chip tone={status.state === 'ok' ? 'ok' : status.state === 'degraded' ? 'warn' : 'alarm'}>{status.state}</Chip> : null}
          </div>
          {!live && (
            <div className="mb-4 rounded-lg border border-ink-700 bg-ink-850 px-3.5 py-2.5 text-[12px] text-ink-300">
              Health and samples come from a running runtime. Open the Console in another tab to see this source live.{' '}
              <a className="text-cctv hover:underline" href="../" target="_blank" rel="noreferrer">
                Open Console
              </a>
            </div>
          )}
          <div className="mb-4 grid grid-cols-4 gap-3">
            <Info label="Records / s" value={live && status ? Math.round(status.rate).toLocaleString() : '—'} />
            <Info label="Last record" value={live && status ? ago(status.lastSeen) : '—'} />
            <Info label="Errors" value={live && status ? String(status.errors) : '—'} />
            <Info label="Owner" value={src.owner ?? '—'} />
          </div>
          <div className="grid grid-cols-[minmax(260px,340px)_1fr] gap-4">
            <Card title="Streams" icon="wave">
              <ul className="max-h-[56vh] overflow-y-auto p-1.5 scroll-thin">
                {src.streams.map((s) => {
                  const types = typesOfStream(def, src.id, s.id);
                  return (
                    <li key={s.id}>
                      <button
                        onClick={() => select({ kind: 'stream', source: src.id, id: s.id })}
                        className={`w-full rounded-md px-2.5 py-1.5 text-left transition ${s.id === streamId ? 'bg-ink-700/70' : 'hover:bg-ink-800'}`}
                      >
                        <div className="flex items-center gap-2 text-[12px]">
                          <span className="truncate">{s.label}</span>
                          <span className="ml-auto font-mono text-[10.5px] text-ink-400">{s.id}</span>
                        </div>
                        <div className="text-[11px] text-ink-400">{types.length ? `→ ${types.join(', ')}` : 'not mapped'}</div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>
            {stream && (
              <Card title={stream.label} icon="database" right={<span className="font-mono text-[11px] text-ink-400">{stream.id}</span>}>
                {stream.description && <p className="border-b border-ink-800 px-3.5 py-2 text-[12px] text-ink-300">{stream.description}</p>}
                <table className="w-full text-[12px]">
                  <thead>
                    <tr className="border-b border-ink-700/70 text-left text-[10.5px] uppercase tracking-[0.1em] text-ink-400">
                      <th className="py-2 pl-3.5 font-medium">Field</th>
                      <th className="px-2 font-medium">Type</th>
                      <th className="px-2 font-medium">Unit</th>
                      <th className="pr-3.5 text-right font-medium">Latest {sample?.subject ? `(${sample.subject})` : ''}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stream.fields.slice(0, showAll ? undefined : 18).map((f) => (
                      <tr key={f.path} className="border-b border-ink-800/80 last:border-0">
                        <td className="py-1.5 pl-3.5 font-mono text-[11.5px]">{f.path}</td>
                        <td className="px-2 text-ink-300">{f.type}</td>
                        <td className="px-2 text-ink-300">{f.unit ?? '—'}</td>
                        <td className="tabular pr-3.5 text-right font-mono text-[11px]">{live && sample ? sampleText(pick(sample.data, f.path)) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {stream.fields.length > 18 && (
                  <button onClick={() => setShowAll((x) => !x)} className="w-full border-t border-ink-800 py-1.5 text-[11.5px] text-cctv hover:bg-ink-800">
                    {showAll ? 'Show fewer' : `Show all ${stream.fields.length} fields`}
                  </button>
                )}
              </Card>
            )}
          </div>
        </div>
      ) : (
        <Empty icon="database" title="No sources yet">
          Connect a source to start feeding objects. Even one source is enough: the Console shows what it has.
        </Empty>
      )}
    </div>
  );
}

function pick(data: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), data);
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-ink-700/70 bg-ink-900/60 px-3 py-2">
      <div className="text-[10.5px] uppercase tracking-[0.12em] text-ink-400">{label}</div>
      <div className="tabular mt-0.5 truncate text-[14px]">{value}</div>
    </div>
  );
}
