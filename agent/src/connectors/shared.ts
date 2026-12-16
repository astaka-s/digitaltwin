import { catalog } from '@platform/connectors';
import type { ConnectorManifest } from '@platform/contracts';

export const manifest = (id: string): ConnectorManifest => {
  const m = catalog.find((c) => c.id === id);
  if (!m) throw new Error(`No manifest for ${id}`);
  return m;
};

export const str = (v: unknown, d = '') => (typeof v === 'string' ? v : v === undefined || v === null ? d : String(v));
export const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** "field = value" lines, ignoring blanks and # comments. */
export function lines(text: string): { field: string; spec: string; line: number }[] {
  const out: { field: string; spec: string; line: number }[] = [];
  text.split('\n').forEach((raw, i) => {
    const l = raw.replace(/#.*$/, '').trim();
    if (!l) return;
    const eq = l.indexOf('=');
    if (eq < 1) throw new Error(`Line ${i + 1}: write field = …`);
    out.push({ field: l.slice(0, eq).trim(), spec: l.slice(eq + 1).trim(), line: i + 1 });
  });
  return out;
}

/**
 * The health of a device the agent reads (a PLC over OPC UA or Modbus): is it
 * answering, how fast, how many reads failed, and when it last answered well.
 * Sent as its own "health" stream, also while the device is down, so the twin
 * can show it offline and raise an alert.
 */
export class DeviceHealth {
  online = false;
  responseMs: number | null = null;
  errors = 0;
  consecutiveFailures = 0;
  lastError = '';
  lastGoodAt: number | null = null;
  private onlineSince: number | null = null;
  private lastSent = 0;
  private sentOnline: boolean | null = null;

  ok(ms: number) {
    if (!this.online) this.onlineSince = Date.now();
    this.online = true;
    this.responseMs = ms;
    this.consecutiveFailures = 0;
    this.lastGoodAt = Date.now();
  }

  fail(e: unknown) {
    this.online = false;
    this.onlineSince = null;
    this.errors++;
    this.consecutiveFailures++;
    this.lastError = errMsg(e);
  }

  /** The record to send now, or null when the last one is recent and nothing changed state. */
  due(everyMs: number, now = Date.now()): boolean {
    if (this.sentOnline === this.online && now - this.lastSent < everyMs) return false;
    this.lastSent = now;
    this.sentOnline = this.online;
    return true;
  }

  record(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      online: this.online,
      responseMs: this.responseMs,
      errors: this.errors,
      consecutiveFailures: this.consecutiveFailures,
      lastError: this.lastError,
      lastGoodAt: this.lastGoodAt ? new Date(this.lastGoodAt).toISOString() : null,
      onlineForS: this.onlineSince ? Math.round((Date.now() - this.onlineSince) / 1000) : 0,
      ...extra,
    };
  }
}

/** Health on unless switched off; at most one record every healthSeconds (default 10), at once when it goes up or down. */
export const healthOn = (s: Record<string, unknown>) => s.health !== false;
export const healthEvery = (s: Record<string, unknown>) => Math.max(1, num(s.healthSeconds, 10)) * 1000;
