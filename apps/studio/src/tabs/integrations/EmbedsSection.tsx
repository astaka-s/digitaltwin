import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card } from '../../components/common';
import { Select } from '../../components/fields';
import { exampleType } from '../../lib/industry';
import { useStudio, useWorking } from '../../state/studio';

type Kind = 'card' | 'kpis' | 'table';

/** Live widgets from the twin for intranet pages, SharePoint, Power BI web parts or another app. */
export function EmbedsSection() {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const notify = useStudio((s) => s.notify);
  const [kind, setKind] = useState<Kind>('card');
  const [type, setType] = useState(() => exampleType(def)?.id ?? '');
  const t = def.objectTypes.find((x) => x.id === type);
  const [id, setId] = useState(report?.samples[type]?.id ?? `${type.slice(0, 2).toUpperCase()}-01`);
  const [fields, setFields] = useState<string[]>([]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(240);

  const base = useMemo(() => new URL('../', location.href).href, []);
  const query = kind === 'card' ? `embed=card&id=${encodeURIComponent(id)}` : kind === 'kpis' ? 'embed=kpis' : `embed=table&type=${type}${fields.length ? `&fields=${fields.join(',')}` : ''}`;
  const src = `${base}?${query}`;

  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source === frame.current?.contentWindow && e.data?.type === 'twin-embed-size') setHeight(Math.min(900, Math.max(80, e.data.height)));
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);

  const snippet = `<iframe src="${src}" style="width:100%;border:0" height="${height}" title="Live twin"></iframe>
<script>
  // Fit the frame to its content as it changes.
  addEventListener('message', (e) => {
    if (e.data && e.data.type === 'twin-embed-size')
      for (const f of document.querySelectorAll('iframe[src^="${base}"]'))
        if (f.contentWindow === e.source) f.height = e.data.height;
  });
</script>`;

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-[12.5px] leading-relaxed text-ink-300">
        Put a live piece of the twin on another page: one machine's card on the maintenance intranet, the site KPIs on a lobby screen, a table of all pumps in a report. The widget updates itself and needs no code beyond the
        snippet.
      </p>
      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <Card title="Widget" icon="layers">
          <div className="space-y-3 p-3.5 text-[12px]">
            <div className="flex gap-1">
              {(['card', 'kpis', 'table'] as Kind[]).map((k) => (
                <button key={k} onClick={() => setKind(k)} className={`flex-1 rounded-md border px-2 py-1.5 ${kind === k ? 'border-amber/60 bg-amber/10 text-ink-100' : 'border-ink-700 text-ink-300 hover:border-ink-500'}`}>
                  {k === 'card' ? 'Object card' : k === 'kpis' ? 'Site KPIs' : 'Table'}
                </button>
              ))}
            </div>
            {kind !== 'kpis' && (
              <label className="block">
                <span className="mb-1 block text-ink-200">Twin type</span>
                <Select
                  label="Embed twin type"
                  value={type}
                  onChange={(v) => {
                    setType(v);
                    setFields([]);
                    setId(report?.samples[v]?.id ?? '');
                  }}
                  options={def.objectTypes.filter((x) => x.id !== 'site').map((x) => ({ value: x.id, label: x.label }))}
                />
              </label>
            )}
            {kind === 'card' && (
              <label className="block">
                <span className="mb-1 block text-ink-200">Object id</span>
                <input aria-label="Embed object id" className="field font-mono" value={id} onChange={(e) => setId(e.target.value.trim())} />
              </label>
            )}
            {kind === 'table' && t && (
              <div>
                <span className="mb-1 block text-ink-200">Columns (none: the card's top properties)</span>
                <div className="flex max-h-[180px] flex-wrap gap-1 overflow-y-auto scroll-thin">
                  {t.properties.map((p) => {
                    const on = fields.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        onClick={() => setFields(on ? fields.filter((f) => f !== p.id) : [...fields, p.id])}
                        className={`rounded border px-1.5 py-0.5 text-[11px] ${on ? 'border-cctv/60 bg-cctv/10 text-ink-100' : 'border-ink-700 text-ink-300'}`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="border-t border-ink-800 pt-3">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-ink-200">Snippet</span>
                <Button
                  kind="outline"
                  icon="check"
                  onClick={() => {
                    void navigator.clipboard.writeText(snippet);
                    notify('Snippet copied');
                  }}
                >
                  Copy
                </Button>
              </div>
              <pre aria-label="Embed snippet" className="max-h-[200px] overflow-auto whitespace-pre-wrap break-all rounded-md bg-ink-950 p-2 font-mono text-[10.5px] text-ink-300 scroll-thin">
                {snippet}
              </pre>
            </div>
            <p className="text-[11px] leading-relaxed text-ink-400">
              The widget shows the published model, read-only. On this demo it runs its own simulation in the viewer's browser; with the server runtime it shows the site's live data and can be limited to signed-in users.
            </p>
          </div>
        </Card>
        <Card title="Preview" icon="play" right={<a className="text-[11.5px] text-cctv hover:underline" href={src} target="_blank" rel="noreferrer">Open on its own</a>}>
          <div className="bg-[repeating-conic-gradient(#ffffff06_0_25%,transparent_0_50%)] bg-[length:16px_16px] p-4">
            <iframe ref={frame} key={src} src={src} title="Embed preview" className="w-full rounded-lg border border-ink-700" style={{ height }} />
          </div>
        </Card>
      </div>
    </div>
  );
}
