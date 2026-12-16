import { useState } from 'react';
import type { EventType, PackageDef, PlatformEvent, WebhookDef, WebhookDelivery } from '@platform/contracts';
import { isSecretRef } from '@platform/contracts';
import { deliver, EVENT_TYPES, eventMatches, type RuntimeReport } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { ago, Button, Card, Chip, Dot, Empty } from '../../components/common';
import { NumIn } from '../../components/fields';
import { exampleType } from '../../lib/industry';
import { env, secrets } from '../../lib/sources';
import { useStudio, useWorking, WORKSPACE } from '../../state/studio';
import { ExprInput } from '../pipelines/editors';
import { integrationsOf } from './ApiSection';

/** A realistic event of a type, from the latest live twins, for tests and the catalogue. */
export function sampleEvent(type: EventType, def: PackageDef, report: RuntimeReport | null, objectType?: string): PlatformEvent {
  const pick = (t: string) => report?.samples[t];
  const alert = pick('alert');
  const tt = objectType ?? (type.startsWith('alert') ? 'alert' : (exampleType(def)?.id ?? 'alert'));
  const s = pick(tt) ?? { id: `${tt.toUpperCase().slice(0, 2)}-01`, props: {} };
  const t = def.objectTypes.find((x) => x.id === tt);
  const leveled = t?.properties.find((p) => p.thresholds);
  const data: Record<string, unknown> =
    type === 'level.changed'
      ? { property: leveled?.id ?? 'engineTemp', label: leveled?.label ?? 'Engine coolant', unit: leveled?.unit, value: leveled?.thresholds?.alarm ?? 106, from: 'warn', to: 'alarm', object: { id: s.id, type: tt, props: s.props } }
      : type === 'alert.opened' || type === 'alert.closed'
        ? { alertId: alert?.id ?? 'EVT-1001', ...(alert?.props ?? { title: 'Overspeed', severity: 'warning', status: type === 'alert.closed' ? 'closed' : 'open' }) }
        : type === 'action.executed'
          ? { action: 'acknowledge-alert', actor: 'operator', ok: true, objectIds: [alert?.id ?? 'EVT-1001'], params: { target: alert?.id ?? 'EVT-1001' } }
          : type === 'object.changed'
            ? { changes: { speedKmh: { from: 31.2, to: 33.8 } }, object: { id: s.id, type: tt, props: s.props } }
            : { object: { id: s.id, type: tt, props: s.props } };
  const subject = type.startsWith('alert') ? (alert?.id ?? 'EVT-1001') : s.id;
  return { specversion: '1.0', id: `evt_test_${Date.now().toString(36)}`, type, source: `/workspaces/${WORKSPACE}/objects/${tt}/${subject}`, subject, time: new Date().toISOString(), objectType: type.startsWith('alert') ? 'alert' : tt, data };
}

export function WebhooksSection() {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const report = useStudio((s) => s.report);
  const published = useStudio((s) => s.published.definition);
  const hooks = def.integrations?.webhooks ?? [];
  const [selId, setSelId] = useState<string | null>(hooks[0]?.id ?? null);
  const w = hooks.find((h) => h.id === selId) ?? hooks[0];

  const add = () => {
    let id = `webhook-${hooks.length + 1}`;
    while (hooks.some((h) => h.id === id)) id += 'b';
    edit((d) => integrationsOf(d).webhooks.push({ id, label: 'New webhook', url: '', events: ['alert.opened'], enabled: true }));
    setSelId(id);
  };

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-[12.5px] leading-relaxed text-ink-300">
        Tell other systems the moment something happens: an alert opens, a value crosses its alarm level, someone acknowledges. Use it to create work orders in the maintenance system, post to Teams or Slack, or start an
        automation. Each delivery is signed so the receiver can check it came from the twin.
      </p>
      <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
        <Card title="Webhooks" icon="bolt" right={<Button kind="ghost" icon="plus" onClick={add} title="New webhook" />}>
          <ul className="p-1.5">
            {hooks.map((h) => {
              const st = report?.webhooks?.stats[h.id];
              const isLiveHook = published.integrations?.webhooks.some((x) => x.id === h.id);
              return (
                <li key={h.id}>
                  <button onClick={() => setSelId(h.id)} className={`w-full rounded-md px-2.5 py-1.5 text-left text-[12px] ${h.id === w?.id ? 'bg-ink-700/80' : 'hover:bg-ink-800'}`}>
                    <div className="flex items-center gap-2">
                      <Dot tone={!h.enabled ? 'off' : st?.failed ? 'warn' : st?.sent ? 'ok' : 'off'} />
                      <span className="truncate">{h.label}</span>
                      {!isLiveHook && <span className="ml-auto text-[10px] text-warn">draft</span>}
                    </div>
                    <div className="truncate pl-3.5 text-[10.5px] text-ink-400">{h.events.join(', ')}</div>
                  </button>
                </li>
              );
            })}
            {!hooks.length && (
              <li className="px-2.5 py-3 text-[12px] text-ink-400">
                None yet.{' '}
                <button className="text-cctv hover:underline" onClick={add}>
                  Add one
                </button>
              </li>
            )}
          </ul>
        </Card>
        {w ? <HookEditor key={w.id} w={w} /> : <Empty icon="bolt" title="No webhook selected" />}
      </div>
    </div>
  );
}

function HookEditor({ w }: { w: WebhookDef }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const report = useStudio((s) => s.report);
  const [test, setTest] = useState<WebhookDelivery | null>(null);
  const [testing, setTesting] = useState(false);
  const [secretText, setSecretText] = useState('');
  const set = (fn: (h: WebhookDef) => void) => edit((d) => fn(integrationsOf(d).webhooks.find((x) => x.id === w.id)!));
  const st = report?.webhooks?.stats[w.id];
  const log = (report?.webhooks?.deliveries ?? []).filter((d) => d.webhookId === w.id).reverse();
  const hasSecret = isSecretRef(w.secret) && secrets.get(w.secret.secret) !== undefined;

  const sendTest = async () => {
    setTesting(true);
    const e = sampleEvent(w.events[0] ?? 'alert.opened', def, report, w.objectTypes?.[0]);
    setTest(await deliver({ ...w, enabled: true }, e, env));
    setTesting(false);
  };
  // Would the condition let a typical event through?
  const sample = sampleEvent(w.events[0] ?? 'alert.opened', def, report, w.objectTypes?.[0]);
  const passes = eventMatches({ ...w, enabled: true }, sample);

  return (
    <Card
      title={
        <input
          aria-label="Webhook name"
          className="rounded bg-transparent outline-none hover:bg-ink-800 focus:bg-ink-800"
          value={w.label}
          onChange={(e) => set((h) => (h.label = e.target.value))}
        />
      }
      icon="bolt"
      right={
        <span className="flex items-center gap-1.5">
          <label className="flex items-center gap-1 text-[11.5px] text-ink-300">
            <input type="checkbox" checked={w.enabled} onChange={(e) => set((h) => (h.enabled = e.target.checked))} /> on
          </label>
          <Button kind="ghost" icon="trash" title="Delete webhook" onClick={() => edit((d) => (integrationsOf(d).webhooks = integrationsOf(d).webhooks.filter((x) => x.id !== w.id)))} />
        </span>
      }
    >
      <div className="space-y-3 p-3.5">
        <label className="block">
          <span className="mb-1 block text-[11.5px] text-ink-200">Send to</span>
          <input aria-label="Webhook URL" className="field font-mono" placeholder="https://hooks.example.com/twin" value={w.url} onChange={(e) => set((h) => (h.url = e.target.value.trim()))} />
        </label>
        <div>
          <span className="mb-1 block text-[11.5px] text-ink-200">When</span>
          <div className="grid grid-cols-2 gap-1">
            {EVENT_TYPES.map((e) => (
              <label key={e.type} className="flex items-start gap-1.5 rounded-md px-1.5 py-1 text-[12px] hover:bg-ink-800/60" title={e.doc}>
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={w.events.includes(e.type)}
                  onChange={(x) => set((h) => (h.events = x.target.checked ? [...h.events, e.type] : h.events.filter((y) => y !== e.type)))}
                />
                <span>
                  {e.label} <span className="font-mono text-[10px] text-ink-500">{e.type}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
        <div>
          <span className="mb-1 block text-[11.5px] text-ink-200">For twin types (none selected: all)</span>
          <div className="flex flex-wrap gap-1">
            {def.objectTypes.map((t) => {
              const on = w.objectTypes?.includes(t.id);
              return (
                <button key={t.id} onClick={() => set((h) => (h.objectTypes = on ? h.objectTypes!.filter((x) => x !== t.id) : [...(h.objectTypes ?? []), t.id]))}>
                  <Chip tone={on ? 'info' : 'muted'}>{t.label}</Chip>
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <span className="mb-1 block text-[11.5px] text-ink-200">Only if (optional)</span>
          <ExprInput label="Webhook condition" value={w.condition ?? ''} placeholder='e.g. severity == "critical"  ·  to == "alarm"  ·  fuel < 15' onChange={(v) => set((h) => (h.condition = v.trim() ? v : undefined))} />
          {w.condition?.trim() && <div className="mt-1 text-[11px] text-ink-400">A typical {sample.type} event {passes ? <span className="text-ok">passes</span> : <span className="text-warn">would be skipped</span>}.</div>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-[11.5px] text-ink-200">Signing secret</span>
            <input
              aria-label="Signing secret"
              type="password"
              autoComplete="new-password"
              className="field"
              placeholder={hasSecret ? '•••••••• saved in this browser' : 'Shared with the receiver'}
              value={secretText}
              onChange={(e) => {
                setSecretText(e.target.value);
                const name = `webhook.${w.id}`;
                if (e.target.value) {
                  secrets.set(name, e.target.value);
                  if (!w.secret) set((h) => (h.secret = { secret: name }));
                }
              }}
            />
            <span className="mt-1 block text-[11px] text-ink-400">Header X-Signature: sha256=HMAC of the body.</span>
          </label>
          <label className="block">
            <span className="mb-1 block text-[11.5px] text-ink-200">At most one “changed” event per object every</span>
            <div className="flex items-center gap-1.5">
              <NumIn label="Throttle seconds" className="!w-[80px]" value={w.throttleSeconds} placeholder="0" onChange={(v) => set((h) => (h.throttleSeconds = v))} />
              <span className="text-[12px] text-ink-400">seconds</span>
            </div>
          </label>
        </div>
        <div className="flex items-center gap-2 border-t border-ink-800 pt-3">
          <Button kind="outline" icon="bolt" disabled={!w.url || testing} onClick={() => void sendTest()}>
            {testing ? 'Sending…' : 'Send a test event'}
          </Button>
          {test && (
            <span className={`text-[12px] ${test.ok ? 'text-ok' : 'text-alarm'}`}>
              {test.ok ? (test.opaque ? `Sent in ${test.ms} ms (the receiver's answer is not readable from the browser)` : `Delivered: ${test.status} in ${test.ms} ms`) : `Failed: ${test.error}`}
            </span>
          )}
        </div>
        <div>
          <div className="mb-1 flex items-center gap-3 text-[11px] uppercase tracking-[0.1em] text-ink-400">
            Deliveries
            {st && (
              <span className="normal-case tracking-normal">
                {st.sent} sent · {st.failed} failed · {st.throttled} throttled{st.dropped ? ` · ${st.dropped} dropped` : ''}
              </span>
            )}
          </div>
          {log.length ? (
            <ul className="max-h-[220px] divide-y divide-ink-800 overflow-y-auto rounded-md border border-ink-800 scroll-thin">
              {log.map((d, i) => (
                <li key={i} className="flex items-center gap-2 px-2.5 py-1 text-[11.5px]">
                  <Icon name={d.ok ? 'check' : 'warning'} className={`h-3.5 w-3.5 ${d.ok ? 'text-ok' : 'text-alarm'}`} />
                  <span className="font-mono">{d.eventType}</span>
                  <span className="text-ink-300">{d.subject}</span>
                  {d.attempt > 1 && <Chip tone="warn">try {d.attempt}</Chip>}
                  <span className="ml-auto text-ink-400">
                    {d.status ?? (d.opaque ? 'sent' : d.error)} · {ago(d.at)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[12px] text-ink-400">No deliveries yet. Publish, keep Vision open, and they appear here.</p>
          )}
        </div>
      </div>
    </Card>
  );
}
