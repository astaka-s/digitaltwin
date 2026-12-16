import type { PlatformEvent, WebhookDef, WebhookDelivery } from '@platform/contracts';
import type { ConnectorEnv } from './connectors';
import { compileExpr, isTruthy } from './expr';
import type { EventHub } from './events';

/**
 * Sends platform events to webhooks: filter by event type, twin type and a
 * condition, throttle chatty events, sign the body, retry failures with
 * back-off, keep a delivery log. On a server runtime it runs the same way;
 * in the browser demo the receiver must accept cross-origin requests, or the
 * delivery is sent "blind" (it arrives, but its answer cannot be read).
 */
export interface WebhookStats {
  sent: number;
  failed: number;
  dropped: number;
  throttled: number;
  lastAt: number | null;
}

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

export async function hmacSha256(secret: string, body: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
}

export async function sha256Hex(s: string) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
}

export function eventMatches(w: WebhookDef, e: PlatformEvent): boolean {
  if (!w.enabled || !w.events.includes(e.type)) return false;
  // A webhook tied to rules sends their alerts, whatever twin types it also follows.
  const ruleAlert = !!w.rules?.length && e.type.startsWith('alert.');
  if (ruleAlert && !w.rules!.some((r) => e.data.kind === `rule:${r}`)) return false;
  if (!ruleAlert && w.objectTypes?.length && (!e.objectType || !w.objectTypes.includes(e.objectType))) return false;
  if (w.condition?.trim()) {
    try {
      const obj = (e.data.object as { props?: Record<string, unknown> } | undefined)?.props ?? {};
      return isTruthy(compileExpr(w.condition)({ data: { ...obj, ...e.data, type: e.type, objectType: e.objectType, id: e.subject } }));
    } catch {
      return false;
    }
  }
  return true;
}

/** Deliver one event to one webhook (one attempt). */
export async function deliver(w: WebhookDef, e: PlatformEvent, env: ConnectorEnv, attempt = 1): Promise<WebhookDelivery> {
  const body = JSON.stringify(e);
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Event-Type': e.type, 'X-Event-Id': e.id };
  const secret = w.secret ? env.secret(w.secret.secret) : undefined;
  if (secret) headers['X-Signature'] = `sha256=${await hmacSha256(secret, body)}`;
  const base: WebhookDelivery = { webhookId: w.id, eventId: e.id, eventType: e.type, subject: e.subject, at: Date.now(), attempt, ok: false };
  const t0 = performance.now();
  try {
    const res = await fetch(w.url, { method: 'POST', headers, body, signal: AbortSignal.timeout(10_000) });
    return { ...base, ok: res.ok, status: res.status, ms: Math.round(performance.now() - t0), error: res.ok ? undefined : `${res.status} ${res.statusText}` };
  } catch (err) {
    // Usually the receiver does not allow cross-origin requests. Send it as a
    // "simple" request instead: it arrives, but the answer cannot be read.
    try {
      await fetch(w.url, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' }, body });
      return { ...base, ok: true, opaque: true, ms: Math.round(performance.now() - t0) };
    } catch {
      return { ...base, error: err instanceof Error ? err.message : String(err), ms: Math.round(performance.now() - t0) };
    }
  }
}

export class WebhookDispatcher {
  deliveries: WebhookDelivery[] = [];
  stats = new Map<string, WebhookStats>();
  private hooks: WebhookDef[] = [];
  private lastSent = new Map<string, number>();
  private queue: { w: WebhookDef; e: PlatformEvent; attempt: number; due: number }[] = [];
  private inFlight = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private unsub: (() => void) | undefined;
  /** Only one runtime per site delivers (the others would send duplicates). */
  private active = true;
  private defs: WebhookDef[] = [];

  constructor(
    private hub: EventHub,
    private env: ConnectorEnv,
  ) {}

  /** Apply the published webhooks (called on every new version). */
  load(hooks: WebhookDef[]) {
    this.defs = hooks;
    this.hooks = this.active ? hooks.filter((h) => h.enabled && h.url) : [];
    for (const h of this.hooks) if (!this.stats.has(h.id)) this.stats.set(h.id, { sent: 0, failed: 0, dropped: 0, throttled: 0, lastAt: null });
    if (this.hooks.length && !this.unsub) {
      this.unsub = this.hub.subscribe((e) => this.onEvent(e));
      this.timer = setInterval(() => this.pump(), 250);
    } else if (!this.hooks.length && this.unsub) {
      this.unsub();
      this.unsub = undefined;
      clearInterval(this.timer);
    }
  }

  setActive(active: boolean) {
    this.active = active;
    this.load(this.defs);
  }

  get isActive() {
    return this.active;
  }

  private onEvent(e: PlatformEvent) {
    for (const w of this.hooks) {
      if (!eventMatches(w, e)) continue;
      const st = this.stats.get(w.id)!;
      if (w.throttleSeconds && e.type === 'object.changed') {
        const k = `${w.id}|${e.subject}`;
        const t = Date.now();
        if (t - (this.lastSent.get(k) ?? 0) < w.throttleSeconds * 1000) {
          st.throttled++;
          continue;
        }
        this.lastSent.set(k, t);
      }
      if (this.queue.length >= 500) {
        this.queue.shift();
        st.dropped++;
      }
      this.queue.push({ w, e, attempt: 1, due: 0 });
    }
  }

  private pump() {
    const now = Date.now();
    while (this.inFlight < 6) {
      const i = this.queue.findIndex((q) => q.due <= now);
      if (i < 0) return;
      const job = this.queue.splice(i, 1)[0];
      this.inFlight++;
      void deliver(job.w, job.e, this.env, job.attempt).then((d) => {
        this.inFlight--;
        this.log(d);
        const st = this.stats.get(job.w.id);
        if (!st) return;
        st.lastAt = d.at;
        if (d.ok) st.sent++;
        else if (job.attempt < 3 && (!d.status || d.status >= 500 || d.status === 429)) {
          // Back off: 5 s, then 30 s.
          this.queue.push({ ...job, attempt: job.attempt + 1, due: Date.now() + (job.attempt === 1 ? 5000 : 30_000) });
        } else st.failed++;
      });
    }
  }

  private log(d: WebhookDelivery) {
    this.deliveries.push(d);
    if (this.deliveries.length > 60) this.deliveries.shift();
  }

  stop() {
    this.unsub?.();
    clearInterval(this.timer);
  }
}
