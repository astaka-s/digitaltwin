import type { HistorianDef, PackageDef } from '@platform/contracts';
import type { ObjectStore } from './objectStore';

/**
 * The historian: past values of twins' numbers (speeds, temperatures, levels),
 * for trends and the API. It keeps the twin types the definition names, at
 * most one value per property every `everySeconds`, for `keepHours`. Values
 * live in memory and are saved to storage every minute, so they survive a
 * reload. The demo stores them in this browser; a server runtime would keep
 * them in a time-series database.
 */

export interface Series {
  /** Times, ms since epoch, oldest first. */
  t: number[];
  v: number[];
}

export interface HistorianSnapshot {
  savedAt: number;
  /** "<object id>|<property>" → values. */
  series: Record<string, Series>;
}

export interface HistorianStorage {
  load(): Promise<HistorianSnapshot | null>;
  save(s: HistorianSnapshot): Promise<void>;
}

export interface HistorianStats {
  enabled: boolean;
  /** Properties with history, over all twins. */
  series: number;
  points: number;
  /** Twins with history. */
  objects: number;
  /** Oldest value kept. */
  oldest: number | null;
  savedAt: number | null;
  error?: string;
}

const NUMERIC = new Set(['number', 'integer']);
const SAVE_MS = 60_000;
/** At most this many values per property, whatever the settings (a browser has limited room). */
export const MAX_PER_SERIES = 10_000;

export class Historian {
  private def: HistorianDef | undefined;
  private props = new Map<string, string[]>();
  private data = new Map<string, Series & { last: number }>();
  private storage?: HistorianStorage;
  private savedAt: number | null = null;
  private dirty = false;
  private error?: string;
  private timer: ReturnType<typeof setInterval> | null = null;
  private off: () => void;

  constructor(private objects: ObjectStore) {
    this.off = objects.subscribe((c) => {
      if (!this.def) return;
      for (const id of c.created) this.take(id);
      for (const id of c.updated) this.take(id);
    });
  }

  /** Keeps values in storage: loads what was saved, then saves every minute. */
  async persist(storage: HistorianStorage) {
    this.storage = storage;
    try {
      const s = await storage.load();
      if (s) {
        for (const [k, v] of Object.entries(s.series)) {
          const cur = this.data.get(k);
          // Saved values come before whatever arrived since start-up.
          const first = cur?.t[0] ?? Infinity;
          const keep = v.t.findIndex((t) => t >= first);
          const t = keep < 0 ? v.t : v.t.slice(0, keep);
          const vals = keep < 0 ? v.v : v.v.slice(0, keep);
          this.data.set(k, { t: [...t, ...(cur?.t ?? [])], v: [...vals, ...(cur?.v ?? [])], last: cur?.last ?? t[t.length - 1] ?? 0 });
        }
        this.savedAt = s.savedAt;
        this.prune(Date.now());
      }
    } catch (e) {
      this.error = `Could not read saved history: ${e instanceof Error ? e.message : String(e)}`;
    }
    this.timer ??= setInterval(() => void this.save(), SAVE_MS);
  }

  async save() {
    if (!this.storage || !this.dirty) return;
    this.dirty = false;
    const series: Record<string, Series> = {};
    for (const [k, s] of this.data) series[k] = { t: s.t, v: s.v };
    try {
      const at = Date.now();
      await this.storage.save({ savedAt: at, series });
      this.savedAt = at;
      this.error = undefined;
    } catch (e) {
      this.error = `Could not save history: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  load(pkg: PackageDef) {
    const h = pkg.historian;
    this.def = h?.enabled && h.objectTypes.length ? h : undefined;
    this.props.clear();
    if (!this.def) return;
    for (const t of pkg.objectTypes)
      if (this.def.objectTypes.includes(t.id))
        this.props.set(
          t.id,
          t.properties.filter((p) => NUMERIC.has(p.type)).map((p) => p.id),
        );
    // What is kept now: types taken out lose their history at the next prune.
    for (const t of this.props.keys()) for (const o of this.objects.list(t)) this.take(o.id);
    this.prune(Date.now());
  }

  stop() {
    this.off();
    if (this.timer) clearInterval(this.timer);
  }

  private take(id: string) {
    const o = this.objects.get(id);
    const props = o && this.props.get(o.type);
    if (!o || !props) return;
    const now = Date.now();
    const every = Math.max(1, this.def!.everySeconds) * 1000;
    for (const p of props) {
      const v = o.props[p];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      const k = `${id}|${p}`;
      let s = this.data.get(k);
      if (!s) this.data.set(k, (s = { t: [], v: [], last: 0 }));
      if (now - s.last < every) continue;
      s.t.push(now);
      s.v.push(v);
      s.last = now;
      this.dirty = true;
      // Drop the oldest values once in a while, not on every write.
      if (s.t.length > 16 && now - s.t[0] > this.keepMs() + every * 16) this.trim(s, now);
      if (s.t.length > MAX_PER_SERIES + 100) {
        s.t.splice(0, s.t.length - MAX_PER_SERIES);
        s.v.splice(0, s.v.length - MAX_PER_SERIES);
      }
    }
  }

  private keepMs() {
    return Math.max(0.05, this.def?.keepHours ?? 24) * 3_600_000;
  }

  private trim(s: Series, now: number) {
    const from = now - this.keepMs();
    let i = 0;
    while (i < s.t.length && s.t[i] < from) i++;
    if (i) {
      s.t.splice(0, i);
      s.v.splice(0, i);
    }
  }

  private prune(now: number) {
    for (const [k, s] of this.data) {
      const id = k.slice(0, k.indexOf('|'));
      const o = this.objects.get(id);
      // History of twins that are not here yet (still loading) is kept; of types no longer kept, dropped.
      if (!this.def || (o && !this.props.has(o.type))) {
        this.data.delete(k);
        this.dirty = true;
        continue;
      }
      this.trim(s, now);
      if (!s.t.length) this.data.delete(k);
    }
  }

  /** A twin's values of one property, oldest first (since a time, when given). */
  series(id: string, prop: string, since = 0): Series {
    const s = this.data.get(`${id}|${prop}`);
    if (!s) return { t: [], v: [] };
    let i = 0;
    while (i < s.t.length && s.t[i] < since) i++;
    return { t: s.t.slice(i), v: s.v.slice(i) };
  }

  /** Whether a property of a type is kept. */
  keeps(type: string, prop: string) {
    return !!this.props.get(type)?.includes(prop);
  }

  stats(): HistorianStats {
    let points = 0;
    let oldest: number | null = null;
    const objects = new Set<string>();
    for (const [k, s] of this.data) {
      points += s.t.length;
      if (s.t.length && (oldest === null || s.t[0] < oldest)) oldest = s.t[0];
      objects.add(k.slice(0, k.indexOf('|')));
    }
    return { enabled: !!this.def, series: this.data.size, points, objects: objects.size, oldest, savedAt: this.savedAt, error: this.error };
  }
}

/** History kept in this browser (IndexedDB), one snapshot per workspace. */
export class BrowserHistorianStorage implements HistorianStorage {
  constructor(private workspace: string) {}

  private open() {
    return new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(`platform.history.${this.workspace}`, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('snapshots');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }

  async load() {
    const db = await this.open();
    return new Promise<HistorianSnapshot | null>((resolve, reject) => {
      const req = db.transaction('snapshots').objectStore('snapshots').get('latest');
      req.onsuccess = () => resolve((req.result as HistorianSnapshot | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  async save(s: HistorianSnapshot) {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction('snapshots', 'readwrite');
      t.objectStore('snapshots').put(s, 'latest');
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error ?? new Error('Storage refused the history (quota?)'));
    });
  }
}
