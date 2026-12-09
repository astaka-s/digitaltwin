import { useMemo, useState } from 'react';
import type { ActionTypeDef, ErpKind, ErpResponse, ErpSystemDef, PackageDef, WriteBackDef } from '@platform/contracts';
import { isSecretRef } from '@platform/contracts';
import { applyRecipe, ERP_RECIPES, erpFetch, recipeBlocked, sandboxFor } from '@platform/connectors';
import { callBrowserAgent, ERP_OPERATIONS, flavourOf, operationsFor, OUTBOX_STATE_LABELS, renderTemplate, sendBrowserOp, TEMPLATE_HELP } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { ago, Button, Card, Chip, Dot, Empty } from '../../components/common';
import { Row, Select, TextIn } from '../../components/fields';
import { agentSecretVar } from '../../components/SchemaForm';
import { env, secrets } from '../../lib/sources';
import { useStudio, useWorking, WORKSPACE } from '../../state/studio';
import { integrationsOf } from './ApiSection';

/**
 * ERP & maintenance: the systems the twin reads work from and writes requests
 * to (SAP S/4HANA, Maximo, any REST API or the site's middleware), ready-made
 * recipes, write-back actions with approval rules, the request log, and values
 * held back because another system owns them.
 */

const KINDS: { value: ErpKind; label: string }[] = [
  { value: 'sap-s4', label: 'SAP S/4HANA (OData)' },
  { value: 'maximo', label: 'IBM Maximo (OSLC REST)' },
  { value: 'rest', label: 'REST API or middleware' },
  { value: 'sandbox', label: 'Demo sandbox (in this browser)' },
];
const ROLES = ['operator', 'hse', 'manager'];

export const erpSystemsOf = (d: PackageDef) => (integrationsOf(d).erpSystems ??= []);

/** A cheap read that proves the address and sign-in work. */
const TEST_PATH: Record<string, string> = {
  sap: '/sap/opu/odata/sap/API_EQUIPMENT/Equipment?$top=1',
  maximo: '/oslc/os/mxapiasset?lean=1&pageSize=1&oslc.select=assetnum',
  rest: '/',
};

export async function callErp(sys: ErpSystemDef, path: string): Promise<ErpResponse> {
  const request = { method: 'GET' as const, path };
  if (sys.via === 'agent') {
    if (!sys.agentId) return { status: 0, ok: false, body: null, ms: 0, error: 'Choose the agent that reaches this system.' };
    try {
      return await callBrowserAgent<ErpResponse>(WORKSPACE, { agentId: sys.agentId, call: { op: 'erp', system: sys, request } }, 40_000);
    } catch (e) {
      return { status: 0, ok: false, body: null, ms: 0, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return erpFetch(sys, request, (n) => env.secret(n));
}

export function ErpSection() {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const systems = def.integrations?.erpSystems ?? [];
  const [selId, setSelId] = useState<string | null>(systems[0]?.id ?? null);
  const sys = systems.find((s) => s.id === selId) ?? systems[0];

  const add = (kind: ErpKind, flavour?: 'sap' | 'maximo') => {
    const base = kind === 'sandbox' ? `sandbox-${flavour}` : kind;
    let id = base;
    for (let i = 2; systems.some((s) => s.id === id); i++) id = `${base}-${i}`;
    const s: ErpSystemDef =
      kind === 'sandbox'
        ? { id, label: flavour === 'maximo' ? 'Maximo (demo sandbox)' : 'SAP S/4HANA (demo sandbox)', kind, baseUrl: flavour === 'maximo' ? 'sandbox://maximo' : 'sandbox://sap', auth: { kind: 'none' }, via: 'platform', enabled: true }
        : { id, label: KINDS.find((k) => k.value === kind)!.label.split(' (')[0], kind, baseUrl: '', auth: { kind: 'basic' }, via: 'platform', enabled: true, ...(kind === 'sap-s4' ? { sapClient: '100' } : {}) };
    edit((d) => erpSystemsOf(d).push(s));
    setSelId(id);
  };

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-[12.5px] leading-relaxed text-ink-300">
        Read equipment master data and work orders from the ERP, and send it maintenance requests from alerts and machines. The ERP stays the system of record for what it owns: the twin shows those values but does not change
        them. Requests can wait for a supervisor's approval and are logged end to end.
      </p>
      <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
        <Card title="Systems" icon="briefcase">
          <ul className="p-1.5">
            {systems.map((s) => (
              <li key={s.id}>
                <button onClick={() => setSelId(s.id)} className={`w-full rounded-md px-2.5 py-1.5 text-left text-[12px] ${s.id === sys?.id ? 'bg-ink-700/80' : 'hover:bg-ink-800'}`}>
                  <div className="flex items-center gap-2">
                    <Dot tone={s.enabled ? 'ok' : 'off'} />
                    <span className="truncate">{s.label}</span>
                  </div>
                  <div className="truncate pl-3.5 font-mono text-[10.5px] text-ink-400">{s.baseUrl || 'no address yet'}</div>
                </button>
              </li>
            ))}
            {!systems.length && <li className="px-2.5 py-2 text-[12px] text-ink-400">None yet.</li>}
          </ul>
          <div className="space-y-1 border-t border-ink-800 p-2">
            <div className="px-1 text-[10.5px] uppercase tracking-[0.12em] text-ink-500">Add</div>
            <Button icon="plus" onClick={() => add('sap-s4')}>
              SAP S/4HANA
            </Button>
            <Button icon="plus" onClick={() => add('maximo')}>
              Maximo
            </Button>
            <Button icon="plus" onClick={() => add('rest')}>
              REST / middleware
            </Button>
            <div className="px-1 pt-1 text-[10.5px] text-ink-500">Try it without an ERP:</div>
            <Button icon="plus" onClick={() => add('sandbox', 'sap')}>
              SAP demo sandbox
            </Button>
            <Button icon="plus" onClick={() => add('sandbox', 'maximo')}>
              Maximo demo sandbox
            </Button>
          </div>
        </Card>
        {sys ? (
          <div className="min-w-0 space-y-4">
            <SystemEditor key={sys.id} sys={sys} />
            <Recipes sys={sys} />
          </div>
        ) : (
          <Empty icon="briefcase" title="No ERP system yet">
            Add your SAP or Maximo, or a demo sandbox to try the whole loop: master data in, alerts out as notifications, work orders back.
          </Empty>
        )}
      </div>
      <WriteBackActions />
      <Requests />
      <HeldValues />
    </div>
  );
}

function SystemEditor({ sys }: { sys: ErpSystemDef }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const [test, setTest] = useState<ErpResponse | null>(null);
  const [testing, setTesting] = useState(false);
  const set = (fn: (s: ErpSystemDef) => void) => edit((d) => fn(erpSystemsOf(d).find((x) => x.id === sys.id)!));
  const flavour = flavourOf(sys);
  const agents = def.agents ?? [];
  const usedBy = [...def.sources.filter((s) => s.settings.systemId === sys.id).map((s) => s.label), ...def.actionTypes.filter((a) => a.writeBack?.system === sys.id).map((a) => a.label)];

  const secretField = (field: 'password' | 'token' | 'apiKey' | 'clientSecret', label: string) => {
    const name = `erp.${sys.id}.${field}`;
    const v = sys.auth[field];
    if (sys.via === 'agent')
      return (
        <Row label={label}>
          <p className="text-[11.5px] leading-relaxed text-ink-400">
            Set on the agent, never here: <span className="font-mono text-ink-200">"{name}"</span> in /data/secrets.json or <span className="font-mono text-ink-200">{agentSecretVar(name)}</span>.
          </p>
        </Row>
      );
    const stored = isSecretRef(v) && secrets.get(v.secret) !== undefined;
    return (
      <Row label={label}>
        <input
          aria-label={label}
          type="password"
          autoComplete="new-password"
          className="field field-sm"
          placeholder={stored ? '•••••••• saved in this browser' : 'Kept in this browser, not in the definitions'}
          onChange={(e) => {
            if (e.target.value) {
              secrets.set(name, e.target.value);
              set((s) => (s.auth[field] = { secret: name }));
            }
          }}
        />
      </Row>
    );
  };

  const run = async () => {
    setTesting(true);
    setTest(await callErp(sys, TEST_PATH[flavour]));
    setTesting(false);
  };

  return (
    <Card
      title={<input aria-label="System name" className="rounded bg-transparent outline-none hover:bg-ink-800 focus:bg-ink-800" value={sys.label} onChange={(e) => set((s) => (s.label = e.target.value))} />}
      icon="briefcase"
      right={
        <span className="flex items-center gap-1.5">
          <label className="flex items-center gap-1 text-[11.5px] text-ink-300">
            <input type="checkbox" checked={sys.enabled} onChange={(e) => set((s) => (s.enabled = e.target.checked))} /> on
          </label>
          <Button
            kind="ghost"
            icon="trash"
            title={usedBy.length ? `Used by ${usedBy.join(', ')}` : 'Delete system'}
            disabled={usedBy.length > 0}
            onClick={() => edit((d) => (integrationsOf(d).erpSystems = erpSystemsOf(d).filter((x) => x.id !== sys.id)))}
          />
        </span>
      }
    >
      <div className="grid gap-x-6 p-3.5 xl:grid-cols-2">
        <div>
          <Row label="Kind">
            <Select label="Kind" value={sys.kind} options={KINDS} onChange={(v) => set((s) => (s.kind = v))} />
          </Row>
          <Row label="Address" hint="Base URL; paths are added to it">
            <TextIn label="Address" mono value={sys.baseUrl} placeholder={sys.kind === 'sap-s4' ? 'https://s4.example.com' : sys.kind === 'maximo' ? 'https://maximo.example.com/maximo' : 'https://middleware.example.com/api'} onChange={(v) => set((s) => (s.baseUrl = v.trim()))} />
          </Row>
          {sys.kind === 'sap-s4' && (
            <Row label="SAP client">
              <TextIn label="SAP client" value={sys.sapClient} placeholder="100" onChange={(v) => set((s) => (s.sapClient = v || undefined))} />
            </Row>
          )}
          <Row label="Reached from" hint="Where the calls are made">
            <Select
              label="Reached from"
              value={sys.via}
              options={[
                { value: 'platform', label: 'The platform (internet / VPN)' },
                { value: 'agent', label: 'An on-site agent (site network)' },
              ]}
              onChange={(v) => set((s) => (s.via = v))}
            />
          </Row>
          {sys.via === 'agent' && (
            <Row label="Agent">
              <Select label="Agent" value={sys.agentId} options={agents.map((a) => ({ value: a.id, label: a.label }))} onChange={(v) => set((s) => (s.agentId = v))} />
            </Row>
          )}
          <Row label="Open in ERP" hint="Link for a work order; {id} is its number">
            <TextIn label="Open in ERP link" mono value={sys.openUrl} placeholder={sys.kind === 'sap-s4' ? 'https://fiori.example.com/…#MaintenanceOrder-display?MaintenanceOrder={id}' : 'https://…/{id}'} onChange={(v) => set((s) => (s.openUrl = v || undefined))} />
          </Row>
        </div>
        <div>
          {sys.kind === 'sandbox' ? (
            <p className="mb-2 rounded-md border border-warn/30 bg-warn/[0.06] px-2.5 py-2 text-[11.5px] leading-relaxed text-ink-300">
              A stand-in that runs in this browser and answers like {flavour === 'sap' ? 'SAP PM (API_EQUIPMENT, API_MAINTNOTIFICATION, API_MAINTENANCEORDER)' : 'Maximo (mxapiasset, mxapiwodetail, mxapisr)'}. Its planner turns
              requests into work orders after about 45 s. Field names follow the public APIs; a real system has more and often custom ones.{' '}
              <button className="text-cctv hover:underline" onClick={() => sandboxFor().reset()}>
                Reset the sandbox
              </button>
            </p>
          ) : (
            <>
              <Row label="Sign-in">
                <Select
                  label="Sign-in"
                  value={sys.auth.kind}
                  options={[
                    { value: 'none', label: 'None' },
                    { value: 'basic', label: 'User and password' },
                    { value: 'bearer', label: 'Bearer token' },
                    { value: 'api-key', label: 'API key header' },
                    { value: 'oauth2', label: 'OAuth2 client credentials' },
                  ]}
                  onChange={(v) => set((s) => (s.auth = { kind: v }))}
                />
              </Row>
              {sys.auth.kind === 'basic' && (
                <>
                  <Row label="User">
                    <TextIn label="User" value={sys.auth.username} placeholder={sys.kind === 'sap-s4' ? 'Communication user' : 'Integration user'} onChange={(v) => set((s) => (s.auth.username = v))} />
                  </Row>
                  {secretField('password', 'Password')}
                </>
              )}
              {sys.auth.kind === 'bearer' && secretField('token', 'Token')}
              {sys.auth.kind === 'api-key' && (
                <>
                  <Row label="Header">
                    <TextIn label="Header" value={sys.auth.apiKeyHeader} placeholder={sys.kind === 'maximo' ? 'apikey' : 'X-API-Key'} onChange={(v) => set((s) => (s.auth.apiKeyHeader = v))} />
                  </Row>
                  {secretField('apiKey', 'API key')}
                </>
              )}
              {sys.auth.kind === 'oauth2' && (
                <>
                  <Row label="Token URL">
                    <TextIn label="Token URL" mono value={sys.auth.tokenUrl} onChange={(v) => set((s) => (s.auth.tokenUrl = v))} />
                  </Row>
                  <Row label="Client id">
                    <TextIn label="Client id" value={sys.auth.clientId} onChange={(v) => set((s) => (s.auth.clientId = v))} />
                  </Row>
                  {secretField('clientSecret', 'Client secret')}
                  <Row label="Scope">
                    <TextIn label="Scope" value={sys.auth.scope} onChange={(v) => set((s) => (s.auth.scope = v || undefined))} />
                  </Row>
                </>
              )}
              {sys.via === 'platform' && <p className="mt-1 text-[11px] leading-relaxed text-ink-400">From a browser the ERP must allow cross-origin requests from this site. Most do not: reach it through an on-site agent or the middleware instead.</p>}
            </>
          )}
          <div className="mt-2 flex items-center gap-2">
            <Button kind="outline" icon="bolt" disabled={testing || !sys.baseUrl} onClick={run}>
              {testing ? 'Testing…' : 'Test connection'}
            </Button>
            <span className="truncate font-mono text-[10.5px] text-ink-500">GET {TEST_PATH[flavour]}</span>
          </div>
          {test && (
            <div className={`mt-2 rounded-md px-2.5 py-1.5 text-[11.5px] ${test.ok ? 'bg-ok/10 text-ok' : 'bg-alarm/10 text-alarm'}`}>
              {test.ok ? `Connected: ${test.status} in ${test.ms} ms` : test.error}
            </div>
          )}
          {usedBy.length > 0 && <p className="mt-2 text-[11px] text-ink-400">Used by {usedBy.join(', ')}.</p>}
        </div>
      </div>
    </Card>
  );
}

function Recipes({ sys }: { sys: ErpSystemDef }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const notify = useStudio((s) => s.notify);
  const [done, setDone] = useState<{ id: string; changes: string[] } | null>(null);
  const apply = (id: string) => {
    try {
      let changes: string[] = [];
      edit((d) => {
        const r = applyRecipe(structuredClone(d), id, sys);
        changes = r.changes;
        Object.assign(d, r.def);
      });
      setDone({ id, changes });
      notify(`Recipe added to the draft (${changes.length} change${changes.length === 1 ? '' : 's'}). Publish to run it.`);
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <Card title="Recipes" icon="flow" right={<span className="text-[11px] text-ink-400">Each adds editable definitions to the draft</span>}>
      <ul className="divide-y divide-ink-800">
        {ERP_RECIPES.map((r) => {
          const why = recipeBlocked(r, def, sys);
          const present = r.direction === 'in' ? def.sources.some((s) => s.id.startsWith(`erp-${r.id === 'equipment-master' ? 'equipment' : 'work-orders'}-${sys.id}`)) : def.actionTypes.some((a) => a.id === `${r.id}-${sys.id}`);
          return (
            <li key={r.id} className="flex items-start gap-3 px-3.5 py-2.5">
              <Chip tone={r.direction === 'in' ? 'info' : 'warn'}>{r.direction === 'in' ? 'ERP → twin' : 'twin → ERP'}</Chip>
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px]">{r.label}</span>
                <span className="block text-[11.5px] leading-snug text-ink-400">{r.description}</span>
                {why && <span className="mt-0.5 block text-[11px] text-ink-500">{why}</span>}
                {done?.id === r.id && <span className="mt-1 block text-[11px] text-ok">{done.changes.join(' · ')}</span>}
              </span>
              <Button kind={present ? 'ghost' : 'outline'} disabled={!!why} onClick={() => apply(r.id)}>
                {present ? 'Apply again' : 'Apply'}
              </Button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function WriteBackActions() {
  const def = useWorking();
  const actions = def.actionTypes.filter((a) => a.writeBack);
  const [selId, setSelId] = useState<string | null>(null);
  const a = actions.find((x) => x.id === selId) ?? actions[0];
  return (
    <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
      <Card title="Write-back actions" icon="arrow">
        <ul className="p-1.5">
          {actions.map((x) => (
            <li key={x.id}>
              <button onClick={() => setSelId(x.id)} className={`w-full rounded-md px-2.5 py-1.5 text-left text-[12px] ${x.id === a?.id ? 'bg-ink-700/80' : 'hover:bg-ink-800'}`}>
                <div className="truncate">{x.label}</div>
                <div className="truncate text-[10.5px] text-ink-400">
                  on {x.objectType} · {x.writeBack!.approval === 'none' ? 'no approval' : x.writeBack!.approval === 'two-person' ? 'two people' : 'one approver'}
                </div>
              </button>
            </li>
          ))}
          {!actions.length && <li className="px-2.5 py-2 text-[12px] text-ink-400">None yet. Apply a "twin → ERP" recipe above to add one.</li>}
        </ul>
      </Card>
      {a ? <WriteBackEditor key={a.id} a={a} /> : <Empty icon="arrow" title="No write-back action" />}
    </div>
  );
}

function WriteBackEditor({ a }: { a: ActionTypeDef }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const report = useStudio((s) => s.report);
  const wb = a.writeBack!;
  const set = (fn: (w: WriteBackDef) => void) => edit((d) => fn(d.actionTypes.find((x) => x.id === a.id)!.writeBack!));
  const systems = def.integrations?.erpSystems ?? [];
  const sys = systems.find((s) => s.id === wb.system);
  const ops = operationsFor(sys);
  const op = ERP_OPERATIONS[wb.operation];
  const types = def.objectTypes.filter((t) => t.id === a.objectType || t.interfaces?.includes(a.objectType));
  const props = [...new Set(types.flatMap((t) => t.properties.filter((p) => p.type === 'string').map((p) => p.id)))];

  // The body filled in with a live object of the type (and what it links to), as it would be sent now.
  const preview = useMemo(() => {
    const sample = types.map((t) => report?.samples[t.id]).find(Boolean);
    const target = sample ? { id: sample.id, ...sample.props } : { id: `${types[0]?.id ?? 'object'}-1` };
    const linkType = def.linkTypes.find((l) => l.resolve.by === 'property' && types.some((t) => t.id === l.from || t.interfaces?.includes(l.from)));
    const linkTo = linkType && linkType.resolve.by === 'property' ? String((target as Record<string, unknown>)[linkType.resolve.property] ?? '') : '';
    const linkSample = linkTo ? Object.values(report?.samples ?? {}).find((s) => s.id === linkTo) : undefined;
    const link = linkType ? (linkSample ? { id: linkSample.id, ...linkSample.props } : linkTo ? { id: linkTo } : undefined) : undefined;
    const param = Object.fromEntries(a.params.filter((p) => p.id !== 'target').map((p) => [p.id, p.type === 'number' ? 1250 : p.id === 'priority' ? '2' : `example ${p.label.toLowerCase()}`]));
    return { ...renderTemplate(wb.body, { param, target, link, actor: 'A. Supervisor', now: Date.now() }), from: sample ? sample.id : null };
  }, [wb.body, types, report, def.linkTypes, a.params]);

  return (
    <Card title={a.label} icon="arrow" right={<span className="text-[11px] text-ink-400">on {a.objectType} · who can ask: {(a.roles ?? []).join(', ') || 'anyone'}</span>}>
      <div className="grid gap-x-6 p-3.5 xl:grid-cols-2">
        <div>
          <Row label="System">
            <Select label="System" value={wb.system} options={systems.map((s) => ({ value: s.id, label: s.label }))} onChange={(v) => set((w) => (w.system = v))} />
          </Row>
          <Row label="Request">
            <Select
              label="Request"
              value={wb.operation}
              options={ops.map((o) => ({ value: o.id, label: o.label }))}
              onChange={(v) =>
                set((w) => {
                  w.operation = v;
                  w.body = ERP_OPERATIONS[v].body;
                })
              }
            />
          </Row>
          <p className="mb-1 pl-[118px] text-[11px] leading-snug text-ink-400">{op.describe}</p>
          <Row label="Path">
            <TextIn label="Path" mono value={wb.path} placeholder={op.path} onChange={(v) => set((w) => (w.path = v || undefined))} />
          </Row>
          {wb.operation === 'rest' && (
            <Row label="Number at" hint="Reply field holding the new record's number">
              <TextIn label="Reply number field" mono value={wb.resultPath} placeholder={op.resultPath} onChange={(v) => set((w) => (w.resultPath = v || undefined))} />
            </Row>
          )}
          <Row label="Approval">
            <Select
              label="Approval"
              value={wb.approval}
              options={[
                { value: 'none', label: 'None: send at once' },
                { value: 'one', label: 'One approver' },
                { value: 'two-person', label: 'Two people (approver ≠ requester)' },
              ]}
              onChange={(v) => set((w) => (w.approval = v))}
            />
          </Row>
          {wb.approval !== 'none' && (
            <Row label="Approvers">
              <div className="flex gap-1">
                {ROLES.map((r) => {
                  const on = wb.approverRoles?.includes(r);
                  return (
                    <button key={r} onClick={() => set((w) => (w.approverRoles = on ? w.approverRoles!.filter((x) => x !== r) : [...(w.approverRoles ?? []), r]))}>
                      <Chip tone={on ? 'info' : 'muted'}>{r}</Chip>
                    </button>
                  );
                })}
              </div>
            </Row>
          )}
          <Row label="ERP number to" hint="Property of the object that gets the ERP's number">
            <Select label="ERP number property" value={wb.resultProperty} options={props} onChange={(v) => set((w) => (w.resultProperty = v))} />
          </Row>
          <Row label="Progress to" hint="Property that shows awaiting approval / sent / failed">
            <Select label="Progress property" value={wb.statusProperty} options={props} onChange={(v) => set((w) => (w.statusProperty = v))} />
          </Row>
        </div>
        <div>
          <span className="mb-1 block text-[11.5px] text-ink-200">Body</span>
          <textarea aria-label="Request body" spellCheck={false} className="field h-40 font-mono text-[11px]" value={wb.body} onChange={(e) => set((w) => (w.body = e.target.value))} />
          <div className="mt-1 text-[10.5px] leading-relaxed text-ink-500">Placeholders: {TEMPLATE_HELP.join('  ')}. "link" is the object this one links to (an alert's equipment).</div>
          <div className="mt-2 text-[11.5px] text-ink-200">
            Would send now{preview.from ? <span className="text-ink-400"> (with live object {preview.from})</span> : <span className="text-ink-400"> (no live object: open the Console)</span>}
          </div>
          <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-ink-950 p-2.5 font-mono text-[10.5px] text-ink-300 scroll-thin">
            {preview.error ?? `${wb.method ?? op.method} ${wb.path || op.path}\n${JSON.stringify(preview.body, null, 2)}`}
          </pre>
          {preview.missing.length > 0 && <div className="mt-1 text-[11px] text-warn">No value yet for {preview.missing.join(', ')}: the request would be refused until it has one.</div>}
        </div>
      </div>
    </Card>
  );
}

const TONE: Record<string, 'ok' | 'warn' | 'alarm' | 'info' | 'muted'> = { 'awaiting-approval': 'warn', queued: 'info', sending: 'info', sent: 'ok', failed: 'alarm', unknown: 'alarm', rejected: 'muted' };

function Requests() {
  const report = useStudio((s) => s.report);
  const items = [...(report?.outbox ?? [])].reverse();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Card title="Requests to the ERP" icon="inbox" right={<span className="text-[11px] text-ink-400">{report ? `from the Console · ${ago(report.at)}` : 'open the Console to see them'} · approve and resend there</span>}>
      {items.length === 0 ? (
        <p className="px-3.5 py-3 text-[12px] text-ink-400">No requests yet.</p>
      ) : (
        <ul className="divide-y divide-ink-800">
          {items.slice(0, 30).map((it) => (
            <li key={it.id} className="px-3.5 py-2">
              <button className="flex w-full items-baseline gap-2 text-left" onClick={() => setOpen((x) => (x === it.id ? null : it.id))} aria-expanded={open === it.id}>
                <Chip tone={TONE[it.state]}>{OUTBOX_STATE_LABELS[it.state]}</Chip>
                <span className="min-w-0 flex-1 truncate text-[12px]">{it.summary}</span>
                <span className="shrink-0 font-mono text-[10.5px] text-ink-400">
                  {it.erpId ? `no. ${it.erpId} · ` : ''}
                  {ago(it.requestedAt)}
                </span>
              </button>
              {open === it.id && (
                <div className="mt-1.5 grid gap-2 text-[11px] text-ink-300 lg:grid-cols-2">
                  <div className="space-y-0.5">
                    <div>
                      Asked by {it.requestedBy}
                      {it.approvedBy && ` · approved by ${it.approvedBy}`}
                      {it.rejectedBy && ` · rejected by ${it.rejectedBy}`}
                    </div>
                    <div>
                      {it.attempts} attempt{it.attempts === 1 ? '' : 's'} · idempotency key <span className="font-mono">{it.id}</span>
                    </div>
                    {it.lastError && <div className="text-alarm">{it.lastError}</div>}
                    {it.response && <div className="font-mono text-[10.5px] text-ink-400">reply {it.response.status}: {String(it.response.body).slice(0, 300)}</div>}
                  </div>
                  <pre className="max-h-40 overflow-auto rounded bg-ink-950 p-2 font-mono text-[10.5px] scroll-thin">{`${it.request.method} ${it.request.path}\n${JSON.stringify(it.request.body, null, 2)}`}</pre>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Values another source tried to write over the owner's, held for a person (policy "review"). */
function HeldValues() {
  const report = useStudio((s) => s.report);
  const reviews = report?.reviews ?? [];
  const held = Object.values(report?.pipelines ?? {}).reduce((n, p) => n + (p.ownerHeld ?? 0), 0);
  return (
    <Card title="Values held for the owner" icon="warning" right={<span className="text-[11px] text-ink-400">{held.toLocaleString()} write(s) kept out since publish</span>}>
      <p className="px-3.5 pt-2.5 text-[11.5px] leading-relaxed text-ink-400">
        When a property belongs to one system (say the ERP) and another source also writes it, the owner's value is kept. Properties set to "review" queue the other value here. Set the rule per property in the Ontology.
      </p>
      {reviews.length === 0 ? (
        <p className="px-3.5 py-2.5 text-[12px] text-ink-400">Nothing to review.</p>
      ) : (
        <ul className="divide-y divide-ink-800">
          {[...reviews].reverse().map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-3.5 py-2 text-[12px]">
              <span className="min-w-0 flex-1">
                <span className="font-mono">{c.objectId}</span>.{c.property}: {c.owner} has <b>{String(c.ownerValue)}</b>, {c.source} sent <b>{String(c.value)}</b>
                <span className="ml-2 text-[10.5px] text-ink-400">{ago(c.at)}</span>
              </span>
              <Button kind="outline" onClick={() => sendBrowserOp(WORKSPACE, { op: 'review', id: c.id, take: true, actor: 'Studio' })}>
                Take new value
              </Button>
              <Button onClick={() => sendBrowserOp(WORKSPACE, { op: 'review', id: c.id, take: false, actor: 'Studio' })}>Keep {c.owner}'s</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-1.5 border-t border-ink-800 px-3.5 py-2 text-[11px] text-ink-400">
        <Icon name="check" className="h-3.5 w-3.5" /> Actions cannot change ERP- or sensor-owned values either: those change at their source.
      </div>
    </Card>
  );
}
