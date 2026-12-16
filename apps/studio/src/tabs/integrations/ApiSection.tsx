import { useMemo, useState } from 'react';
import type { ApiClientDef, IntegrationsDef, PackageDef } from '@platform/contracts';
import { callBrowserApi, graphqlSdl, odataMetadata, openApi, sha256Hex, typescriptClient, type ApiResponse } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { Button, Card, Chip, when } from '../../components/common';
import { exampleType } from '../../lib/industry';
import { isLive, useStudio, useWorking, WORKSPACE } from '../../state/studio';

export const integrationsOf = (d: PackageDef): IntegrationsDef => (d.integrations ??= { apiClients: [], webhooks: [] });

/** The key is shown once; only its hash goes into the definitions. */
function newKey() {
  const a = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const r = crypto.getRandomValues(new Uint8Array(32));
  return `tw_live_${[...r].map((x) => a[x % a.length]).join('')}`;
}

/** The key made in this session, so "Try it" works without pasting (never stored). */
let sessionKey = '';

export function ApiSection() {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const published = useStudio((s) => s.published.definition);
  const report = useStudio((s) => s.report);
  const [creating, setCreating] = useState(false);
  const [shown, setShown] = useState<{ label: string; key: string } | null>(null);
  const clients = def.integrations?.apiClients ?? [];
  const live = new Set(published.integrations?.apiClients.map((c) => c.id) ?? []);

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-[12.5px] leading-relaxed text-ink-300">
        Other systems (BI tools, ERP middleware, mobile apps, the client's own software) read the twin and run actions through one API, described by the Atlas. Each system gets its own key and only the permissions it needs.
      </p>
      {shown && (
        <div className="rounded-xl border border-ok/40 bg-ok/[0.06] p-3.5">
          <div className="mb-1 flex items-center gap-2 text-[12.5px] font-medium">
            <Icon name="check" className="h-4 w-4 text-ok" /> Key for {shown.label}: copy it now, it is shown only once
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 select-all break-all rounded-md bg-ink-950 px-2.5 py-1.5 font-mono text-[12px]">{shown.key}</code>
            <Button kind="outline" onClick={() => void navigator.clipboard?.writeText(shown.key)}>
              Copy
            </Button>
            <Button onClick={() => setShown(null)}>Done</Button>
          </div>
          <p className="mt-1.5 text-[11px] text-ink-400">Only a fingerprint of the key is saved. If it is lost, make a new one and revoke this.</p>
        </div>
      )}
      <Card
        title="API clients"
        icon="link"
        right={
          <Button kind="outline" icon="plus" onClick={() => setCreating(true)}>
            New API client
          </Button>
        }
      >
        {creating && (
          <NewClient
            onDone={(c, key) => {
              setCreating(false);
              if (!c) return;
              edit((d) => integrationsOf(d).apiClients.push(c));
              sessionKey = key;
              setShown({ label: c.label, key });
            }}
          />
        )}
        {clients.length ? (
          <table className="w-full text-[12px]">
            <thead>
              <tr className="border-b border-ink-700/70 text-left text-[10.5px] uppercase tracking-[0.1em] text-ink-400">
                <th className="py-2 pl-3.5 font-medium">Client</th>
                <th className="font-medium">Permissions</th>
                <th className="font-medium">Key</th>
                <th className="font-medium">Created</th>
                <th className="pr-3.5" />
              </tr>
            </thead>
            <tbody>
              {clients.map((c, i) => (
                <tr key={c.id} className="border-b border-ink-800 last:border-0">
                  <td className="py-2 pl-3.5">
                    <div className="flex items-center gap-1.5">
                      {c.label}
                      {!live.has(c.id) && <Chip tone="warn">publish to activate</Chip>}
                      {!c.enabled && <Chip>disabled</Chip>}
                    </div>
                    {c.owner && <div className="text-[11px] text-ink-400">{c.owner}</div>}
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-1">
                      {c.scopes.map((s) => (
                        <Chip key={s} tone="info">
                          {s}
                        </Chip>
                      ))}
                    </div>
                  </td>
                  <td className="font-mono text-[11px] text-ink-300">{c.keyPrefix}…</td>
                  <td className="text-[11px] text-ink-400">{when(c.createdAt)}</td>
                  <td className="pr-3.5 text-right">
                    <span className="inline-flex gap-1">
                      <Button kind="ghost" onClick={() => edit((d) => (integrationsOf(d).apiClients[i].enabled = !c.enabled))}>
                        {c.enabled ? 'Disable' : 'Enable'}
                      </Button>
                      <Button kind="ghost" icon="trash" title="Revoke (delete) this client" onClick={() => edit((d) => (integrationsOf(d).apiClients = integrationsOf(d).apiClients.filter((x) => x.id !== c.id)))} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          !creating && <p className="px-3.5 py-3 text-[12px] text-ink-400">No API clients yet. Make one for each system that should read the twin.</p>
        )}
      </Card>
      <div className="grid gap-4 xl:grid-cols-2">
        <TryIt />
        <Specs />
      </div>
      <Card title="Recent API calls" icon="history">
        {report?.api?.length ? (
          <table className="w-full text-[11.5px]">
            <tbody>
              {[...report.api].reverse().slice(0, 15).map((a, i) => (
                <tr key={i} className="border-b border-ink-800 last:border-0">
                  <td className="py-1 pl-3.5 text-ink-400">{new Date(a.at).toLocaleTimeString()}</td>
                  <td>{a.client}</td>
                  <td className="font-mono">
                    {a.method} {a.path}
                  </td>
                  <td>
                    <Chip tone={a.status < 300 ? 'ok' : a.status < 500 ? 'warn' : 'alarm'}>{a.status}</Chip>
                  </td>
                  <td className="pr-3.5 text-right text-ink-400">{a.ms} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="px-3.5 py-3 text-[12px] text-ink-400">{isLive(report) ? 'No calls yet.' : 'Open Vision to serve the API.'}</p>
        )}
      </Card>
    </div>
  );
}

function NewClient({ onDone }: { onDone: (c: ApiClientDef | null, key: string) => void }) {
  const def = useWorking();
  const [label, setLabel] = useState('');
  const [owner, setOwner] = useState('');
  const [all, setAll] = useState(true);
  const [types, setTypes] = useState<string[]>([]);
  const [act, setAct] = useState(false);
  const [lineage, setLineage] = useState(true);
  const scopes = [...(all ? ['read:*'] : types.map((t) => `read:${t}`)), ...(act ? def.actionTypes.map((a) => `act:${a.id}`) : []), ...(lineage ? ['lineage'] : [])];
  const make = async () => {
    const key = newKey();
    let id = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'client';
    while (def.integrations?.apiClients.some((c) => c.id === id)) id += '-2';
    onDone({ id, label: label.trim(), owner: owner.trim() || undefined, scopes, keyPrefix: key.slice(0, 12), keyHash: await sha256Hex(key), createdAt: Date.now(), enabled: true }, key);
  };
  return (
    <div className="space-y-3 border-b border-ink-700/70 bg-ink-900/40 p-3.5">
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1 block text-[11.5px] text-ink-200">Name</span>
          <input className="field" autoFocus placeholder="e.g. Power BI, SAP middleware, Driver app" value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-1 block text-[11.5px] text-ink-200">Owner (optional)</span>
          <input className="field" placeholder="Team or person responsible" value={owner} onChange={(e) => setOwner(e.target.value)} />
        </label>
      </div>
      <div>
        <span className="mb-1 block text-[11.5px] text-ink-200">May read</span>
        <label className="mr-4 inline-flex items-center gap-1.5 text-[12px]">
          <input type="radio" checked={all} onChange={() => setAll(true)} /> every twin type
        </label>
        <label className="inline-flex items-center gap-1.5 text-[12px]">
          <input type="radio" checked={!all} onChange={() => setAll(false)} /> only these:
        </label>
        {!all && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {def.objectTypes.map((t) => (
              <button key={t.id} onClick={() => setTypes((x) => (x.includes(t.id) ? x.filter((y) => y !== t.id) : [...x, t.id]))}>
                <Chip tone={types.includes(t.id) ? 'info' : 'muted'}>{t.label}</Chip>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-4 text-[12px]">
        <label className="inline-flex items-center gap-1.5">
          <input type="checkbox" checked={act} onChange={(e) => setAct(e.target.checked)} /> may run actions ({def.actionTypes.map((a) => a.label).join(', ')})
        </label>
        <label className="inline-flex items-center gap-1.5">
          <input type="checkbox" checked={lineage} onChange={(e) => setLineage(e.target.checked)} /> may see where values come from
        </label>
      </div>
      <div className="flex gap-2">
        <Button kind="primary" icon="check" disabled={!label.trim() || !scopes.some((s) => s.startsWith('read:') || s.startsWith('act:'))} onClick={() => void make()}>
          Create and show key
        </Button>
        <Button onClick={() => onDone(null, '')}>Cancel</Button>
      </div>
    </div>
  );
}

/** Example calls, on a type of this definition and a live object of it when Vision runs. */
function presets(def: PackageDef, sampleId?: string): { label: string; method: 'GET' | 'POST'; path: string }[] {
  const t = exampleType(def);
  if (!t) return [{ label: 'Twin types', method: 'GET', path: '/v1/types' }];
  const nums = t.properties.filter((p) => p.type === 'number' || p.type === 'integer');
  const n = nums.find((p) => p.thresholds) ?? nums[0];
  const id = sampleId ?? `${t.id.slice(0, 2).toUpperCase()}-01`;
  const plural = t.plural.charAt(0).toUpperCase() + t.plural.slice(1);
  return [
    n
      ? { label: `${plural} by ${n.label.toLowerCase()}`, method: 'GET', path: `/v1/objects/${t.id}?filter=${n.id} < ${n.thresholds?.warn ?? 40}&fields=${nums.slice(0, 3).map((p) => p.id).join(',')}` }
      : { label: plural, method: 'GET', path: `/v1/objects/${t.id}` },
    { label: `One ${t.label.toLowerCase()}`, method: 'GET', path: `/v1/objects/${t.id}/${id}` },
    { label: 'Site KPIs', method: 'GET', path: '/v1/kpis' },
    ...(n ? [{ label: 'Where a value comes from', method: 'GET' as const, path: `/v1/objects/${t.id}/${id}/lineage/${n.id}` }] : []),
    { label: 'Open alerts', method: 'GET', path: '/v1/objects/alert?filter=status == "open"&fields=title,severity,entityId' },
    { label: 'Twin types', method: 'GET', path: '/v1/types' },
  ];
}

function TryIt() {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const PRESETS = useMemo(() => presets(def, report?.samples[exampleType(def)?.id ?? '']?.id), [def, report]);
  const [key, setKey] = useState(sessionKey);
  const [method, setMethod] = useState<'GET' | 'POST'>('GET');
  const [path, setPath] = useState<string>(PRESETS[0].path);
  const [body, setBody] = useState('{ "params": { "target": "EVT-1001" } }');
  const [res, setRes] = useState<(ApiResponse & { ms: number }) | null>(null);
  const [err, setErr] = useState('');
  const send = async () => {
    setErr('');
    setRes(null);
    const t0 = performance.now();
    try {
      const r = await callBrowserApi(WORKSPACE, { method, path, headers: { authorization: `Bearer ${key}` }, body: method === 'POST' ? JSON.parse(body || '{}') : undefined });
      setRes({ ...r, ms: Math.round(performance.now() - t0) });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  const base = `https://api.example.com`;
  return (
    <Card title="Try it" icon="play" right={<span className="text-[11px] text-ink-400">served by Vision</span>}>
      <div className="space-y-2 p-3.5">
        <div className="flex flex-wrap gap-1">
          {PRESETS.map((p) => (
            <button key={p.label} onClick={() => (setMethod(p.method), setPath(p.path))} className="rounded-md border border-ink-700 px-2 py-0.5 text-[11px] text-ink-300 hover:border-ink-500 hover:text-ink-100">
              {p.label}
            </button>
          ))}
          <button onClick={() => (setMethod('POST'), setPath('/v1/actions/acknowledge-alert'))} className="rounded-md border border-ink-700 px-2 py-0.5 text-[11px] text-ink-300 hover:border-ink-500 hover:text-ink-100">
            Acknowledge an alert
          </button>
        </div>
        <input aria-label="API key" type="password" className="field font-mono" placeholder="API key (tw_live_…)" value={key} onChange={(e) => setKey(e.target.value)} />
        <div className="flex gap-2">
          <select aria-label="Method" className="field w-[90px]" value={method} onChange={(e) => setMethod(e.target.value as 'GET' | 'POST')}>
            <option>GET</option>
            <option>POST</option>
          </select>
          <input aria-label="Path" className="field font-mono" value={path} onChange={(e) => setPath(e.target.value)} />
          <Button kind="primary" icon="play" onClick={() => void send()} disabled={!key}>
            Send
          </Button>
        </div>
        {method === 'POST' && <textarea aria-label="Body" rows={2} className="field font-mono" value={body} onChange={(e) => setBody(e.target.value)} />}
        {err && <p className="text-[12px] text-alarm">{err}</p>}
        {res && (
          <div>
            <div className="mb-1 flex items-center gap-2 text-[11.5px]">
              <Chip tone={res.status < 300 ? 'ok' : res.status < 500 ? 'warn' : 'alarm'}>{res.status}</Chip>
              <span className="text-ink-400">{res.ms} ms</span>
            </div>
            <pre className="max-h-[260px] overflow-auto rounded-md bg-ink-950 p-2.5 font-mono text-[11px] leading-relaxed text-ink-200 scroll-thin">{JSON.stringify(res.body, null, 2)}</pre>
          </div>
        )}
        <details className="text-[11px] text-ink-400">
          <summary className="cursor-pointer">Same call from another system (server runtime)</summary>
          <pre className="mt-1 overflow-x-auto rounded-md bg-ink-950 p-2 font-mono text-ink-300">{`curl ${method === 'POST' ? `-X POST -H "Content-Type: application/json" -d '${body}' ` : ''}-H "Authorization: Bearer $TWIN_KEY" \\\n  "${base}${encodeURI(path)}"`}</pre>
        </details>
      </div>
    </Card>
  );
}

type SpecKind = 'openapi' | 'graphql' | 'odata' | 'ts';
const SPECS: { id: SpecKind; label: string; file: string; mime: string; doc: string }[] = [
  { id: 'openapi', label: 'OpenAPI (REST)', file: 'twin-openapi.json', mime: 'application/json', doc: 'Import into Postman, API gateways, or generate clients in any language.' },
  { id: 'graphql', label: 'GraphQL', file: 'twin-schema.graphql', mime: 'text/plain', doc: 'For web and mobile apps that pick exactly the fields they need.' },
  { id: 'odata', label: 'OData', file: 'twin-metadata.xml', mime: 'application/xml', doc: 'For Excel, Power BI and SAP: connect as an OData feed.' },
  { id: 'ts', label: 'TypeScript SDK', file: 'twin-client.ts', mime: 'text/plain', doc: 'Typed client with every twin type, for the client’s developers.' },
];

function Specs() {
  const published = useStudio((s) => s.published);
  const [kind, setKind] = useState<SpecKind>('openapi');
  const text = useMemo(() => {
    const d = published.definition;
    return kind === 'openapi' ? JSON.stringify(openApi(d), null, 2) : kind === 'graphql' ? graphqlSdl(d) : kind === 'odata' ? odataMetadata(d) : typescriptClient(d);
  }, [kind, published]);
  const spec = SPECS.find((s) => s.id === kind)!;
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: spec.mime }));
    const a = Object.assign(document.createElement('a'), { href: url, download: spec.file });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <Card title="API descriptions" icon="layers" right={<span className="text-[11px] text-ink-400">from published v{published.version}</span>}>
      <div className="p-3.5">
        <div className="mb-2 flex flex-wrap gap-1">
          {SPECS.map((s) => (
            <button key={s.id} onClick={() => setKind(s.id)} className={`rounded-md px-2.5 py-1 text-[12px] ${kind === s.id ? 'bg-ink-700 text-ink-100' : 'text-ink-300 hover:bg-ink-800'}`}>
              {s.label}
            </button>
          ))}
        </div>
        <div className="mb-2 flex items-center gap-2 text-[11.5px] text-ink-300">
          {spec.doc}
          <span className="ml-auto">
            <Button kind="outline" icon="arrow" onClick={download}>
              Download {spec.file}
            </Button>
          </span>
        </div>
        <pre className="max-h-[300px] overflow-auto rounded-md bg-ink-950 p-2.5 font-mono text-[10.5px] leading-relaxed text-ink-300 scroll-thin">{text.slice(0, 6000)}{text.length > 6000 ? '\n…' : ''}</pre>
        <p className="mt-2 text-[11px] text-ink-400">Generated from the Atlas, so a property added in the Studio appears here after publishing. REST runs in this demo; GraphQL and OData are served by the server runtime.</p>
      </div>
    </Card>
  );
}
