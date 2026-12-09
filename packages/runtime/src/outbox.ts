import type { ErpRequest, ErpResponse, ErpSystemDef, OutboxItem, PackageDef, SourceDef } from '@platform/contracts';
import { steadyInterval } from './timer';

/**
 * The outbox: every request the twin sends to an ERP goes through it. An item
 * waits for approval when its action asks for one, is sent with its own id as
 * the idempotency key, retries on server errors (30 s, 2 min, 10 min), and
 * ends sent (with the ERP's number), failed, rejected, or unknown. Unknown
 * means the request may or may not have arrived (the connection broke while
 * sending, and the system has no idempotency key): a person checks the ERP and
 * either marks it sent or sends it again. Every step is audited.
 *
 * In the browser demo the items are kept in localStorage, so every Console tab
 * and the Studio see the same outbox; only the primary Console sends.
 */

export type ErpSender = (sys: ErpSystemDef, req: ErpRequest) => Promise<ErpResponse>;

export interface OutboxStorage {
  load(): OutboxItem[];
  save(items: OutboxItem[]): void;
  /** Changes made elsewhere (another tab). */
  subscribe?(fn: () => void): () => void;
}

export class MemoryOutboxStorage implements OutboxStorage {
  private items: OutboxItem[] = [];
  load() {
    return this.items.map((x) => ({ ...x }));
  }
  save(items: OutboxItem[]) {
    this.items = items.map((x) => ({ ...x }));
  }
}

export class BrowserOutboxStorage implements OutboxStorage {
  constructor(private workspace: string) {}
  private get key() {
    return `platform.outbox.${this.workspace}`;
  }
  load(): OutboxItem[] {
    try {
      return JSON.parse(localStorage.getItem(this.key) ?? '[]') as OutboxItem[];
    } catch {
      return [];
    }
  }
  save(items: OutboxItem[]) {
    localStorage.setItem(this.key, JSON.stringify(items));
  }
  subscribe(fn: () => void) {
    const on = (e: StorageEvent) => e.key === this.key && fn();
    addEventListener('storage', on);
    return () => removeEventListener('storage', on);
  }
}

export const OUTBOX_STATE_LABELS: Record<OutboxItem['state'], string> = {
  'awaiting-approval': 'Awaiting approval',
  queued: 'Queued',
  sending: 'Sending',
  sent: 'Sent',
  failed: 'Failed',
  unknown: 'Check in ERP',
  rejected: 'Rejected',
};

const RETRY_MS = [30_000, 120_000, 600_000];
const KEEP = 300;
const TIMEOUT_MS = 30_000;

export interface OutboxHooks {
  system(id: string): ErpSystemDef | undefined;
  /** The ERP's number from a reply. */
  resultOf(item: OutboxItem, body: unknown): string | undefined;
  /** Writes an audit entry. */
  audit(action: string, item: OutboxItem, actor: string, ok: boolean, message?: string): void;
}

export type OutboxResult = { ok: true; item: OutboxItem } | { ok: false; message: string };

export class Outbox {
  private listeners = new Set<(items: OutboxItem[]) => void>();
  private inFlight = new Set<string>();
  private stopTimer: (() => void) | null = null;
  private send: ErpSender | null = null;

  constructor(
    private store: OutboxStorage,
    private hooks: OutboxHooks,
  ) {
    store.subscribe?.(() => this.emit());
  }

  get items(): OutboxItem[] {
    return this.store.load();
  }

  get(id: string) {
    return this.items.find((x) => x.id === id);
  }

  subscribe(fn: (items: OutboxItem[]) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private emit() {
    const items = this.items;
    for (const l of this.listeners) l(items);
  }

  /** Read, change one item, write back (a short critical section; tabs rarely change the same item at once). */
  private change(id: string, fn: (it: OutboxItem) => OutboxItem | string): OutboxResult {
    const items = this.store.load();
    const i = items.findIndex((x) => x.id === id);
    if (i < 0) return { ok: false, message: `Outbox item ${id} not found` };
    const r = fn(items[i]);
    if (typeof r === 'string') return { ok: false, message: r };
    items[i] = r;
    this.store.save(items);
    this.emit();
    return { ok: true, item: r };
  }

  add(item: OutboxItem) {
    const items = this.store.load();
    items.push(item);
    // Old finished items go first when the outbox is full.
    while (items.length > KEEP) {
      const j = items.findIndex((x) => x.state === 'sent' || x.state === 'rejected');
      items.splice(j >= 0 ? j : 0, 1);
    }
    this.store.save(items);
    this.hooks.audit('outbox.created', item, item.requestedBy, true, item.state === 'awaiting-approval' ? `Waiting for approval (${item.approval === 'two-person' ? 'two people' : 'one approver'})` : 'Queued to send');
    this.emit();
    if (item.state === 'queued') void this.process();
  }

  approve(id: string, actor: string, roles: string[]): OutboxResult {
    let it0: OutboxItem | undefined;
    const r = this.change(id, (it) => {
      it0 = it;
      if (it.state !== 'awaiting-approval') return `It is ${OUTBOX_STATE_LABELS[it.state].toLowerCase()}, not waiting for approval.`;
      if (it.approverRoles?.length && !roles.some((x) => it.approverRoles!.includes(x))) return `Only ${it.approverRoles.join(' or ')} may approve this.`;
      if (it.approval === 'two-person' && actor === it.requestedBy) return 'This needs a second person: someone other than who asked must approve it.';
      return { ...it, state: 'queued', approvedBy: actor, approvedAt: Date.now(), nextAttemptAt: Date.now() };
    });
    if (it0) this.hooks.audit('outbox.approve', it0, actor, r.ok, r.ok ? 'Approved' : r.message);
    if (r.ok) void this.process();
    return r;
  }

  reject(id: string, actor: string, note?: string): OutboxResult {
    const r = this.change(id, (it) => (['awaiting-approval', 'failed', 'unknown', 'queued'].includes(it.state) ? { ...it, state: 'rejected', rejectedBy: actor, note: note || it.note } : `It is ${OUTBOX_STATE_LABELS[it.state].toLowerCase()}; it cannot be rejected now.`));
    if (r.ok) this.hooks.audit('outbox.reject', r.item, actor, true, note ? `Rejected: ${note}` : 'Rejected');
    return r;
  }

  /** Send again: after a failure, or after a person checked the ERP and found nothing arrived. */
  retry(id: string, actor: string): OutboxResult {
    const r = this.change(id, (it) => (it.state === 'failed' || it.state === 'unknown' ? { ...it, state: 'queued', nextAttemptAt: Date.now(), lastError: undefined } : 'Only failed or unchecked requests can be sent again.'));
    if (r.ok) {
      this.hooks.audit('outbox.retry', r.item, actor, true, 'Sent again by a person');
      void this.process();
    }
    return r;
  }

  /** A person found the request in the ERP (after an unknown outcome): record its number. */
  markSent(id: string, actor: string, erpId: string): OutboxResult {
    const r = this.change(id, (it) => (it.state === 'unknown' || it.state === 'failed' ? { ...it, state: 'sent', erpId: erpId.trim() || undefined, sentAt: Date.now(), note: `Confirmed in the ERP by ${actor}` } : 'Only unchecked or failed requests can be marked as sent.'));
    if (r.ok) this.hooks.audit('outbox.mark-sent', r.item, actor, true, `Found in the ERP${erpId ? `: ${erpId}` : ''}`);
    return r;
  }

  /** Begin sending (only one runtime per workspace does this). */
  start(send: ErpSender) {
    this.send = send;
    // A request that was being sent when this runtime stopped may or may not have arrived.
    const items = this.store.load();
    let changed = false;
    for (const it of items)
      if (it.state === 'sending') {
        it.state = 'unknown';
        it.lastError = 'The runtime stopped while sending: check the ERP, then mark it sent or send it again.';
        changed = true;
      }
    if (changed) {
      this.store.save(items);
      this.emit();
    }
    this.stopTimer?.();
    this.stopTimer = steadyInterval(() => void this.process(), 2000);
    void this.process();
  }

  stop() {
    this.stopTimer?.();
    this.stopTimer = null;
    this.send = null;
  }

  get sending() {
    return !!this.send;
  }

  /** Send what is due. */
  async process() {
    if (!this.send) return;
    const now = Date.now();
    for (const it of this.store.load()) {
      if (it.state !== 'queued' || (it.nextAttemptAt ?? 0) > now || this.inFlight.has(it.id)) continue;
      void this.deliver(it.id);
    }
  }

  private async deliver(id: string) {
    const send = this.send;
    if (!send) return;
    this.inFlight.add(id);
    try {
      const start = this.change(id, (it) => (it.state === 'queued' ? { ...it, state: 'sending', attempts: it.attempts + 1 } : 'not queued'));
      if (!start.ok) return;
      const item = start.item;
      const sys = this.hooks.system(item.system);
      if (!sys || !sys.enabled) {
        const r = this.change(id, (it) => ({ ...it, state: 'failed', lastError: sys ? `${sys.label} is switched off.` : `ERP system ${item.system} is not defined.`, nextAttemptAt: undefined }));
        if (r.ok) this.hooks.audit('outbox.failed', r.item, 'outbox', false, r.item.lastError);
        return;
      }
      let res: ErpResponse;
      let timedOut = false;
      try {
        res = await Promise.race([
          send(sys, item.request),
          new Promise<never>((_, rej) =>
            setTimeout(() => {
              timedOut = true;
              rej(new Error(`No answer in ${TIMEOUT_MS / 1000} s`));
            }, TIMEOUT_MS),
          ),
        ]);
      } catch (e) {
        res = { status: 0, ok: false, body: null, ms: 0, error: e instanceof Error ? e.message : String(e) };
      }
      const brief: ErpResponse = { status: res.status, ok: res.ok, body: res.body, ms: res.ms };
      if (res.ok) {
        const erpId = this.hooks.resultOf(item, res.body);
        const r = this.change(id, (it) => ({ ...it, state: 'sent', response: brief, erpId, sentAt: Date.now(), lastError: undefined, nextAttemptAt: undefined }));
        if (r.ok) this.hooks.audit('outbox.sent', r.item, 'outbox', true, `${sys.label} answered ${res.status}${erpId ? `: ${erpId}` : ''}`);
        return;
      }
      // Status 0: no answer. Without an idempotency key (SAP) a second send could make a duplicate.
      const idempotent = sys.kind !== 'sap-s4' && !(sys.kind === 'sandbox' && /\/sap\//.test(item.request.path));
      const noAnswer = res.status === 0 || timedOut;
      const retryable = noAnswer ? idempotent : res.status >= 500 || res.status === 408 || res.status === 429;
      const r = this.change(id, (it) => {
        if (noAnswer && !idempotent) return { ...it, state: 'unknown', lastError: res.error ?? 'No answer', response: brief, nextAttemptAt: undefined };
        const wait = RETRY_MS[it.attempts - 1];
        return retryable && wait !== undefined ? { ...it, state: 'queued', lastError: res.error, response: brief, nextAttemptAt: Date.now() + wait } : { ...it, state: 'failed', lastError: res.error, response: brief, nextAttemptAt: undefined };
      });
      if (r.ok) this.hooks.audit(r.item.state === 'queued' ? 'outbox.retrying' : `outbox.${r.item.state}`, r.item, 'outbox', false, r.item.state === 'queued' ? `${res.error}; trying again in ${Math.round(((r.item.nextAttemptAt ?? 0) - Date.now()) / 1000)} s` : res.error);
    } finally {
      this.inFlight.delete(id);
    }
  }
}

/** Sources of the erp connector carry their system (address, sign-in) in settings.erpSystem. */
export function resolveErpSources(def: Pick<PackageDef, 'sources' | 'integrations'>): SourceDef[] {
  const systems = def.integrations?.erpSystems ?? [];
  return def.sources.map((s) => (s.connector === 'erp' ? withErpSystem(s, systems) : s));
}

export function withErpSystem(s: SourceDef, systems: ErpSystemDef[]): SourceDef {
  const sys = systems.find((x) => x.id === s.settings.systemId);
  return sys ? { ...s, settings: { ...s.settings, erpSystem: sys } } : s;
}
