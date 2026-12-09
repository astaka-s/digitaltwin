import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import type { ActionTypeDef, ObjectRecord, OutboxItem } from '@platform/contracts';
import { OUTBOX_STATE_LABELS } from '@platform/runtime';
import { twin } from '../../twin/platform';
import { ROLES, useWorkspace } from '../../store/useWorkspace';
import { Icon, timeAgo } from './ui';

/**
 * ERP and maintenance in the Console: work orders on the object card, actions
 * that ask the ERP for maintenance (with a preview of what is sent), and the
 * requests panel where approvers approve or reject them.
 *
 * The demo has no sign-in: the role comes from the Settings menu and the name
 * is typed here, per browser tab, so two tabs can be two people (needed for
 * two-person approval).
 */

const NAME_KEY = 'console.actor-name';

interface ErpUi {
  name: string;
  setName(n: string): void;
  open: boolean;
  setOpen(o: boolean): void;
}

export const useErpUi = create<ErpUi>((set) => ({
  name: sessionStorage.getItem(NAME_KEY) ?? '',
  setName: (name) => {
    sessionStorage.setItem(NAME_KEY, name);
    set({ name });
  },
  open: false,
  setOpen: (open) => set({ open }),
}));

/** Who is acting: the typed name, else the role. */
export function useActor() {
  const role = useWorkspace((w) => w.role);
  const name = useErpUi((s) => s.name);
  const roleLabel = ROLES.find((r) => r.id === role)!.label;
  return { role, actor: name.trim() || roleLabel, roleLabel };
}

export function useOutbox() {
  const [items, setItems] = useState<OutboxItem[]>(() => twin.outbox.items);
  useEffect(() => twin.outbox.subscribe(setItems), []);
  return items;
}

/** Write-back actions this role may run on this object. */
function actionsFor(o: ObjectRecord | undefined, role: string): ActionTypeDef[] {
  if (!o) return [];
  return twin.definition.actionTypes.filter((a) => a.writeBack && twin.is(o, a.objectType) && (!a.roles?.length || a.roles.includes(role)));
}

const STATE_TONE: Record<OutboxItem['state'], string> = {
  'awaiting-approval': 'text-warn',
  queued: 'text-cctv',
  sending: 'text-cctv',
  sent: 'text-ok',
  failed: 'text-alarm',
  unknown: 'text-alarm',
  rejected: 'text-ink-400',
};

/** Buttons for the object's ERP actions, each opening a small form. */
export function ErpActions({ objectId, compact }: { objectId: string; compact?: boolean }) {
  const { role } = useActor();
  const [open, setOpen] = useState<string | null>(null);
  const o = twin.get(objectId);
  const actions = actionsFor(o, role);
  if (!actions.length) return null;
  return (
    <div className={compact ? 'mt-1.5 pl-4' : 'mx-3.5 mb-2'}>
      <div className="flex flex-wrap gap-1.5">
        {actions.map((a) => (
          <button
            key={a.id}
            onClick={() => setOpen((x) => (x === a.id ? null : a.id))}
            aria-expanded={open === a.id}
            className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] ${open === a.id ? 'bg-amber/20 text-amber' : 'bg-ink-700 text-ink-100 hover:bg-ink-600'}`}
          >
            <Icon name="wrench" className="h-3.5 w-3.5" /> {a.label}
          </button>
        ))}
      </div>
      {open && <WriteBackForm key={open} action={actions.find((a) => a.id === open)!} objectId={objectId} onDone={() => setOpen(null)} />}
    </div>
  );
}

function WriteBackForm({ action, objectId, onDone }: { action: ActionTypeDef; objectId: string; onDone: () => void }) {
  const { actor } = useActor();
  const o = twin.get(objectId)!;
  const fields = action.params.filter((p) => p.id !== 'target');
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((p) => [p.id, p.id === 'priority' ? (o.props.severity === 'critical' ? '1' : o.props.severity === 'warning' ? '2' : '3') : p.id === 'text' ? String(o.props.title ?? '').slice(0, 40) : ''])),
  );
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [preview, setPreview] = useState(false);
  const params = useMemo(() => ({ target: objectId, ...Object.fromEntries(fields.map((p) => [p.id, p.type === 'number' ? (values[p.id] === '' ? undefined : Number(values[p.id])) : values[p.id]])) }), [values, objectId, fields]);
  const req = preview ? twin.writeBackRequest(action, params, actor, o) : null;
  const wb = action.writeBack!;
  const sys = twin.definition.integrations?.erpSystems?.find((x) => x.id === wb.system);
  const submit = () => {
    const r = twin.apply(action.id, params, actor);
    setResult({ ok: r.ok, message: r.ok ? r.message ?? 'Done' : r.message ?? 'Failed' });
    if (r.ok) setTimeout(onDone, 2500);
  };
  return (
    <div className="mt-2 rounded-lg border border-ink-700 bg-ink-900/70 p-2.5 text-[11.5px]">
      <div className="mb-1.5 text-ink-300">
        To <span className="text-ink-100">{sys?.label ?? wb.system}</span>
        {sys?.kind === 'sandbox' && <span className="ml-1 rounded bg-warn/15 px-1 text-[10px] text-warn">demo sandbox</span>}
        {' · '}
        {wb.approval === 'none' ? 'sent at once' : wb.approval === 'two-person' ? `a second person (${(wb.approverRoles ?? []).join(' or ') || 'any'}) approves first` : `${(wb.approverRoles ?? []).join(' or ') || 'an approver'} approves first`}
      </div>
      {fields.map((p) => (
        <label key={p.id} className="mb-1.5 block">
          <span className="mb-0.5 block text-[10.5px] text-ink-400">{p.label}</span>
          {p.id === 'priority' ? (
            <select value={values[p.id]} onChange={(e) => setValues((v) => ({ ...v, [p.id]: e.target.value }))} className="w-full rounded-md border border-ink-700 bg-ink-850 px-2 py-1 text-ink-100">
              <option value="1">1 · Very high</option>
              <option value="2">2 · High</option>
              <option value="3">3 · Medium</option>
              <option value="4">4 · Low</option>
            </select>
          ) : (
            <input
              type={p.type === 'number' ? 'number' : 'text'}
              value={values[p.id]}
              maxLength={p.id === 'text' ? 40 : undefined}
              onChange={(e) => setValues((v) => ({ ...v, [p.id]: e.target.value }))}
              className="w-full rounded-md border border-ink-700 bg-ink-850 px-2 py-1 text-ink-100"
            />
          )}
        </label>
      ))}
      <button onClick={() => setPreview((x) => !x)} className="mb-1.5 text-[10.5px] text-cctv hover:underline">
        {preview ? 'Hide' : 'Show'} what is sent
      </button>
      {req && (
        <pre className="mb-1.5 max-h-40 overflow-auto rounded bg-ink-950 p-2 font-mono text-[10px] leading-snug text-ink-200">
          {'error' in req ? req.error : `${req.request.method} ${req.request.path}\n${JSON.stringify(req.request.body, null, 2)}`}
        </pre>
      )}
      <div className="flex items-center gap-2">
        <button onClick={submit} disabled={result?.ok} className="rounded-md bg-amber px-2.5 py-1 text-[11px] font-medium text-ink-950 hover:brightness-110 disabled:opacity-50">
          {wb.approval === 'none' ? 'Send' : 'Ask for approval'}
        </button>
        <button onClick={onDone} className="rounded-md px-2 py-1 text-[11px] text-ink-300 hover:bg-ink-700">
          Cancel
        </button>
        <span className="text-[10.5px] text-ink-400">as {actor}</span>
      </div>
      {result && <div className={`mt-1.5 ${result.ok ? 'text-ok' : 'text-alarm'}`}>{result.message}</div>}
    </div>
  );
}

/** The latest ERP request about this object, from the properties its actions write. */
export function ErpRequestStatus({ objectId }: { objectId: string }) {
  const items = useOutbox();
  const it = [...items].reverse().find((x) => x.target === objectId);
  if (!it) return null;
  return (
    <div className="mt-1 pl-4 font-mono text-[10px] text-ink-400">
      ERP: <span className={STATE_TONE[it.state]}>{OUTBOX_STATE_LABELS[it.state]}</span>
      {it.erpId && <span className="text-ink-200"> · no. {it.erpId}</span>}
    </div>
  );
}

const STAGE: Record<string, { label: string; tone: string }> = {
  requested: { label: 'Awaiting approval', tone: 'text-warn' },
  planned: { label: 'Planned', tone: 'text-ink-200' },
  'in-progress': { label: 'In progress', tone: 'text-cctv' },
  done: { label: 'Done', tone: 'text-ok' },
};

/** Work orders the ERP holds for this equipment, newest open first. */
export function WorkOrders({ objectId }: { objectId: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 2000);
    return () => clearInterval(id);
  }, []);
  const list = twin
    .list('work-order')
    .filter((w) => w.props.equipmentId === objectId)
    .sort((a, b) => Number(a.props.stage === 'done') - Number(b.props.stage === 'done') || String(b.props.changedAt ?? '').localeCompare(String(a.props.changedAt ?? '')));
  if (!list.length) return null;
  const systems = twin.definition.integrations?.erpSystems ?? [];
  return (
    <div className="mx-3.5 mb-2 rounded-lg border border-ink-700/70 bg-ink-800/40">
      <div className="flex items-center gap-1.5 px-2.5 pt-2 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-ink-300">
        <Icon name="wrench" className="h-3.5 w-3.5" /> Work orders · {list.filter((w) => w.props.stage !== 'done').length} open
      </div>
      <ul className="divide-y divide-ink-700/50">
        {list.slice(0, 4).map((w) => {
          const st = STAGE[String(w.props.stage)] ?? { label: String(w.props.stage ?? '—'), tone: 'text-ink-300' };
          const sys = systems.find((s) => s.label === w.props.system);
          const link = sys?.openUrl && w.props.erpId ? sys.openUrl.replace('{id}', encodeURIComponent(String(w.props.erpId))) : null;
          return (
            <li key={w.id} className="px-2.5 py-1.5">
              <div className="flex items-baseline gap-2">
                <span className="flex-1 truncate text-[11.5px] text-ink-100" title={String(w.props.title ?? '')}>
                  {String(w.props.title ?? w.id)}
                </span>
                <span className={`shrink-0 text-[10.5px] ${st.tone}`}>{st.label}</span>
              </div>
              <div className="flex gap-2 font-mono text-[10px] text-ink-400">
                <span>
                  {String(w.props.orderType ?? '')} {String(w.props.erpId ?? '')}
                </span>
                <span>{String(w.props.erpStatus ?? '')}</span>
                {link ? (
                  <a href={link} target="_blank" rel="noreferrer" className="ml-auto text-cctv hover:underline">
                    Open in ERP
                  </a>
                ) : sys?.kind === 'sandbox' ? (
                  <span className="ml-auto">demo sandbox</span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Opens the requests panel; shows how many wait for approval. Hidden when no action writes back. */
export function ErpRequestsButton() {
  const items = useOutbox();
  const open = useErpUi((s) => s.open);
  const setOpen = useErpUi((s) => s.setOpen);
  const any = twin.definition.actionTypes.some((a) => a.writeBack) || items.length > 0;
  if (!any) return null;
  const waiting = items.filter((x) => x.state === 'awaiting-approval').length;
  const trouble = items.filter((x) => x.state === 'failed' || x.state === 'unknown').length;
  return (
    <button
      onClick={() => setOpen(!open)}
      aria-expanded={open}
      className="panel pointer-events-auto flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] text-ink-100 hover:brightness-125"
    >
      <Icon name="inbox" className="h-3.5 w-3.5 text-amber" /> ERP requests
      {waiting > 0 && <span className="rounded bg-warn px-1 text-[10px] font-semibold text-ink-950">{waiting} to approve</span>}
      {trouble > 0 && <span className="rounded bg-alarm px-1 text-[10px] font-semibold text-white">{trouble} need a look</span>}
    </button>
  );
}

/** Requests to the ERP: approve or reject, send again, or record what a person found in the ERP. */
export function ErpRequestsPanel() {
  const open = useErpUi((s) => s.open);
  const setOpen = useErpUi((s) => s.setOpen);
  const name = useErpUi((s) => s.name);
  const setName = useErpUi((s) => s.setName);
  const { role, actor, roleLabel } = useActor();
  const items = useOutbox();
  const [msg, setMsg] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 3000);
    return () => clearInterval(id);
  }, []);
  if (!open) return null;
  const waiting = items.filter((x) => x.state === 'awaiting-approval').reverse();
  const recent = items.filter((x) => x.state !== 'awaiting-approval').reverse().slice(0, 15);
  const run = (r: { ok: boolean; message?: string }) => setMsg(r.ok ? null : r.message ?? 'Not possible');
  const systemOf = (id: string) => twin.definition.integrations?.erpSystems?.find((s) => s.id === id);
  return (
    <div role="dialog" aria-label="ERP requests" className="panel pointer-events-auto absolute right-0 top-9 z-30 flex max-h-[70vh] w-[400px] flex-col rounded-xl shadow-2xl shadow-black/60">
      <div className="flex items-center gap-2 border-b border-ink-700/60 px-3.5 py-2.5">
        <Icon name="inbox" className="h-4 w-4 text-amber" />
        <span className="flex-1 text-[13px] font-semibold">ERP requests</span>
        <button onClick={() => setOpen(false)} aria-label="Close" className="text-ink-400 hover:text-ink-100">
          <Icon name="close" className="h-4 w-4" />
        </button>
      </div>
      <div className="flex items-center gap-2 border-b border-ink-700/60 px-3.5 py-2 text-[11px] text-ink-300">
        Acting as
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={roleLabel} className="w-36 rounded border border-ink-700 bg-ink-850 px-1.5 py-0.5 text-ink-100" aria-label="Your name" />
        <span className="text-ink-400">role: {roleLabel}</span>
      </div>
      {msg && <div className="border-b border-alarm/30 bg-alarm/10 px-3.5 py-1.5 text-[11px] text-alarm">{msg}</div>}
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        <Section title={`Waiting for approval · ${waiting.length}`}>
          {waiting.length === 0 && <p className="px-3.5 py-2 text-[11px] text-ink-400">Nothing waiting.</p>}
          {waiting.map((it) => {
            const allowed = !it.approverRoles?.length || it.approverRoles.includes(role);
            const self = it.approval === 'two-person' && it.requestedBy === actor;
            return (
              <Row key={it.id} it={it} now={now} sys={systemOf(it.system)?.label}>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <button
                    disabled={!allowed || self}
                    onClick={() => run(twin.outbox.approve(it.id, actor, [role]))}
                    className="rounded-md bg-ok/20 px-2 py-0.5 text-[11px] text-ok hover:bg-ok/30 disabled:opacity-40"
                  >
                    Approve
                  </button>
                  <button disabled={!allowed} onClick={() => run(twin.outbox.reject(it.id, actor, prompt('Why? (optional)') ?? undefined))} className="rounded-md px-2 py-0.5 text-[11px] text-ink-300 hover:bg-ink-700 disabled:opacity-40">
                    Reject
                  </button>
                  <span className="text-[10.5px] text-ink-400">{!allowed ? `Only ${it.approverRoles!.join(' or ')} can approve` : self ? 'Needs a second person: change "Acting as"' : it.approval === 'two-person' ? 'Two-person rule' : ''}</span>
                </div>
              </Row>
            );
          })}
        </Section>
        <Section title="Recent">
          {recent.length === 0 && <p className="px-3.5 py-2 text-[11px] text-ink-400">No requests yet. Raise one from an alert or a machine card.</p>}
          {recent.map((it) => (
            <Row key={it.id} it={it} now={now} sys={systemOf(it.system)?.label}>
              {(it.state === 'failed' || it.state === 'unknown') && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <button onClick={() => run(twin.outbox.retry(it.id, actor))} className="rounded-md bg-ink-700 px-2 py-0.5 text-[11px] text-ink-100 hover:bg-ink-600">
                    Send again
                  </button>
                  {it.state === 'unknown' && (
                    <button onClick={() => run(twin.outbox.markSent(it.id, actor, prompt('Number in the ERP (if found)') ?? ''))} className="rounded-md bg-ink-700 px-2 py-0.5 text-[11px] text-ink-100 hover:bg-ink-600">
                      Found in ERP
                    </button>
                  )}
                  <button onClick={() => run(twin.outbox.reject(it.id, actor, 'Dropped'))} className="rounded-md px-2 py-0.5 text-[11px] text-ink-300 hover:bg-ink-700">
                    Drop
                  </button>
                </div>
              )}
            </Row>
          ))}
        </Section>
      </div>
      {!twin.outbox.sending && <div className="border-t border-ink-700/60 px-3.5 py-1.5 text-[10.5px] text-ink-400">Another Console tab sends the requests; this one shows and approves them.</div>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="px-3.5 pb-1 pt-2.5 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-ink-400">{title}</div>
      <ul className="divide-y divide-ink-700/50">{children}</ul>
    </div>
  );
}

function Row({ it, now, sys, children }: { it: OutboxItem; now: number; sys?: string; children?: React.ReactNode }) {
  return (
    <li className="px-3.5 py-2">
      <div className="flex items-baseline gap-2">
        <span className="flex-1 text-[11.5px] leading-snug text-ink-100">{it.summary}</span>
        <span className={`shrink-0 text-[10.5px] ${STATE_TONE[it.state]}`}>{OUTBOX_STATE_LABELS[it.state]}</span>
      </div>
      <div className="mt-0.5 flex flex-wrap gap-x-2 font-mono text-[10px] text-ink-400">
        <span>{timeAgo(it.requestedAt, now)}</span>
        <span>by {it.requestedBy}</span>
        {it.approvedBy && <span>approved by {it.approvedBy}</span>}
        {it.rejectedBy && <span>rejected by {it.rejectedBy}</span>}
        {it.erpId && <span className="text-ok">no. {it.erpId}</span>}
        {it.attempts > 1 && <span>{it.attempts} tries</span>}
        {sys && <span>{sys}</span>}
      </div>
      {it.lastError && it.state !== 'sent' && <div className="mt-0.5 text-[10.5px] leading-snug text-alarm">{it.lastError}</div>}
      {it.note && <div className="mt-0.5 text-[10.5px] text-ink-400">{it.note}</div>}
      {children}
    </li>
  );
}
