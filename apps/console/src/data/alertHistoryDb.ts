import { create } from 'zustand';
import { useTwinStore, type TwinAlert } from '../store/useTwinStore';

/**
 * Alert history in Supabase (table `alert_events`, see supabase/migrations).
 *
 * Every alert the twin raises is recorded, and its closure (operator
 * acknowledge or auto-clear) is written to the same row, so the history
 * survives reloads and is shared by everyone opening the site. Talks to the
 * PostgREST API with the public anon key; row-level security limits what that
 * key can do. Writes go through a queue kept in localStorage, so alerts raised
 * while offline are sent when the connection returns.
 */

const URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, '');
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const historyConfigured = !!(URL && KEY);

const QUEUE_KEY = 'twin.alertHistoryQueue';
const SESSION = crypto.randomUUID();

export interface AlertRecord {
  id: string;
  alert_id: string;
  session_id: string;
  kind: string;
  title: string;
  detail: string;
  severity: 'critical' | 'warning' | 'info';
  /** The area's id (the industry vocabulary names it). */
  zone: string;
  entity_id: string | null;
  camera_id: string | null;
  source: string;
  confidence: number | null;
  pos_x: number | null;
  pos_z: number | null;
  auto_clear: boolean;
  raised_at: string;
  closed_by: 'operator' | 'auto' | null;
  closed_at: string | null;
  close_note: string | null;
  active_s: number | null;
}

type Op =
  | { op: 'insert'; row: Omit<AlertRecord, 'closed_by' | 'closed_at' | 'close_note' | 'active_s'> }
  | { op: 'close'; id: string; patch: Pick<AlertRecord, 'closed_by' | 'closed_at' | 'close_note' | 'active_s'> };

export type SyncStatus = 'off' | 'ok' | 'syncing' | 'offline';

export const useAlertHistory = create<{ status: SyncStatus; pending: number; lastError: string | null; written: number }>(() => ({
  status: historyConfigured ? 'ok' : 'off',
  pending: 0,
  lastError: null,
  written: 0,
}));

function headers(extra?: Record<string, string>) {
  // Legacy anon keys are JWTs and also go in Authorization; new publishable keys (sb_publishable_…) only in apikey.
  const auth: Record<string, string> = KEY!.startsWith('eyJ') ? { Authorization: `Bearer ${KEY}` } : {};
  return { apikey: KEY!, ...auth, 'Content-Type': 'application/json', ...extra };
}

// ───────────────────────── write queue ─────────────────────────

let queue: Op[] = (() => {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]') as Op[];
  } catch {
    return [];
  }
})();
let flushing = false;
let retryMs = 2000;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function save() {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-500)));
  } catch {
    /* storage full or blocked: the in-memory queue still flushes */
  }
  useAlertHistory.setState({ pending: queue.length });
}

function enqueue(op: Op) {
  queue.push(op);
  save();
  void flush();
}

async function send(op: Op) {
  if (op.op === 'insert') {
    // Duplicate (same session + alert id, e.g. a replayed queue) is ignored, not an error.
    const r = await fetch(`${URL}/rest/v1/alert_events?on_conflict=session_id,alert_id`, {
      method: 'POST',
      headers: headers({ Prefer: 'return=minimal,resolution=ignore-duplicates' }),
      body: JSON.stringify(op.row),
    });
    return r;
  }
  return fetch(`${URL}/rest/v1/alert_events?id=eq.${op.id}&closed_at=is.null`, {
    method: 'PATCH',
    headers: headers({ Prefer: 'return=minimal' }),
    body: JSON.stringify(op.patch),
  });
}

async function flush() {
  if (!historyConfigured || flushing || !queue.length) return;
  flushing = true;
  useAlertHistory.setState({ status: 'syncing' });
  try {
    while (queue.length) {
      const op = queue[0];
      let r: Response;
      try {
        r = await send(op);
      } catch (e) {
        throw new Error(`Network: ${(e as Error).message}`);
      }
      if (!r.ok) {
        const msg = `${r.status} ${await r.text().catch(() => '')}`.slice(0, 300);
        // 4xx other than rate limits will never succeed: drop the op instead of blocking the queue.
        if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) {
          console.warn('[alert history] dropped', op.op, msg);
          useAlertHistory.setState({ lastError: msg });
          queue.shift();
          save();
          continue;
        }
        throw new Error(msg);
      }
      queue.shift();
      save();
      useAlertHistory.setState((s) => ({ written: s.written + 1 }));
    }
    retryMs = 2000;
    useAlertHistory.setState({ status: 'ok', lastError: null });
  } catch (e) {
    useAlertHistory.setState({ status: 'offline', lastError: (e as Error).message });
    retryTimer ??= setTimeout(() => {
      retryTimer = null;
      void flush();
    }, retryMs);
    retryMs = Math.min(retryMs * 2, 60_000);
  } finally {
    flushing = false;
  }
}

// ───────────────────────── live bridge ─────────────────────────

/** alert id (EVT-…) → row id, for this session. */
const rowIds = new Map<string, string>();
const closedSent = new Set<string>();

function record(a: TwinAlert) {
  const id = crypto.randomUUID();
  rowIds.set(a.id, id);
  enqueue({
    op: 'insert',
    row: {
      id,
      alert_id: a.id,
      session_id: SESSION,
      kind: a.kind,
      title: a.title,
      detail: a.detail,
      severity: a.severity,
      zone: a.zone,
      entity_id: a.entityId ?? null,
      camera_id: a.cameraId,
      source: a.source,
      confidence: a.confidence,
      pos_x: Math.round(a.position[0] * 10) / 10,
      pos_z: Math.round(a.position[2] * 10) / 10,
      auto_clear: !!a.autoClear,
      raised_at: new Date(a.ts).toISOString(),
    },
  });
}

function close(a: TwinAlert) {
  const id = rowIds.get(a.id);
  if (!id || closedSent.has(a.id) || !a.closedBy || !a.closedAt) return;
  closedSent.add(a.id);
  enqueue({
    op: 'close',
    id,
    patch: {
      closed_by: a.closedBy,
      closed_at: new Date(a.closedAt).toISOString(),
      close_note: a.closeNote?.slice(0, 300) ?? null,
      active_s: Math.max(0, Math.round((a.closedAt - a.ts) / 1000)),
    },
  });
}

if (historyConfigured) {
  useTwinStore.subscribe((s, prev) => {
    if (s.alerts === prev.alerts) return;
    for (const a of s.alerts) {
      if (!rowIds.has(a.id)) record(a);
      if (a.acknowledged) close(a);
    }
  });
  window.addEventListener('online', () => void flush());
  void flush();
}

// ───────────────────────── reads ─────────────────────────

export interface HistoryQuery {
  status?: 'all' | 'open' | 'closed';
  severity?: AlertRecord['severity'] | 'all';
  /** Only rows raised before this ISO time (paging). */
  before?: string;
  limit?: number;
}

export async function fetchHistory(q: HistoryQuery = {}): Promise<AlertRecord[]> {
  if (!historyConfigured) return [];
  const p = new URLSearchParams({ select: '*', order: 'raised_at.desc', limit: String(q.limit ?? 50) });
  if (q.status === 'open') p.append('closed_at', 'is.null');
  if (q.status === 'closed') p.append('closed_at', 'not.is.null');
  if (q.severity && q.severity !== 'all') p.append('severity', `eq.${q.severity}`);
  if (q.before) p.append('raised_at', `lt.${q.before}`);
  const r = await fetch(`${URL}/rest/v1/alert_events?${p}`, { headers: headers() });
  if (!r.ok) throw new Error(`${r.status} ${await r.text().catch(() => '')}`.slice(0, 300));
  return r.json();
}

/** Row counts for the header: total, open, auto-cleared, acknowledged. */
export async function fetchCounts() {
  if (!historyConfigured) return null;
  const count = async (filter: string) => {
    const r = await fetch(`${URL}/rest/v1/alert_events?select=id${filter}`, { method: 'HEAD', headers: headers({ Prefer: 'count=exact' }) });
    const range = r.headers.get('content-range');
    return range ? Number(range.split('/')[1]) || 0 : 0;
  };
  const [total, open, auto, operator] = await Promise.all([
    count(''),
    count('&closed_at=is.null'),
    count('&closed_by=eq.auto'),
    count('&closed_by=eq.operator'),
  ]);
  return { total, open, auto, operator };
}

export const historySession = SESSION;
