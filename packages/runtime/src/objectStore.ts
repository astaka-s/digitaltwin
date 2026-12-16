import type { ObjectRecord } from '@platform/contracts';

export interface ChangeSet {
  created: string[];
  updated: string[];
  /** Objects taken out (a new version no longer names them). */
  removed?: string[];
}

/**
 * Live twins by id and type. Writes merge into the existing record (records
 * keep their identity, `version` increases), and change notifications are
 * batched: listeners hear one ChangeSet per flush, not one per write, so a
 * source sending thousands of records a second stays cheap for the UI.
 */
export class ObjectStore {
  private byId = new Map<string, ObjectRecord>();
  private byType = new Map<string, ObjectRecord[]>();
  private created = new Set<string>();
  private updated = new Set<string>();
  private removed = new Set<string>();
  private listeners = new Set<(c: ChangeSet) => void>();
  private flushQueued = false;
  /** When true, flush waits for an explicit flush() (the runtime batches per tick). */
  holdFlush = false;
  /** Increases on every flush with changes. */
  version = 0;

  /** `via`: the device that measured these values, when it is not the object itself. */
  upsert(type: string, id: string, props: Record<string, unknown>, time = Date.now(), via?: string): ObjectRecord {
    let rec = this.byId.get(id);
    const at: Record<string, number> = {};
    for (const k in props) at[k] = time;
    if (!rec) {
      rec = { id, type, props: { ...props }, updatedAt: time, version: 1, propsAt: at };
      if (via) rec.propsVia = Object.fromEntries(Object.keys(props).map((k) => [k, via]));
      this.byId.set(id, rec);
      const list = this.byType.get(type);
      if (list) list.push(rec);
      else this.byType.set(type, [rec]);
      this.created.add(id);
    } else {
      Object.assign(rec.props, props);
      rec.propsAt = Object.assign(rec.propsAt ?? {}, at);
      if (via) {
        const v = (rec.propsVia ??= {});
        for (const k in props) v[k] = via;
      } else if (rec.propsVia) for (const k in props) delete rec.propsVia[k];
      rec.updatedAt = time;
      rec.version++;
      if (!this.created.has(id)) this.updated.add(id);
    }
    this.queue();
    return rec;
  }

  /** Update an existing object; ignored (returns null) when it does not exist. */
  patch(id: string, props: Record<string, unknown>, time = Date.now(), via?: string): ObjectRecord | null {
    const rec = this.byId.get(id);
    if (!rec) return null;
    return this.upsert(rec.type, id, props, time, via);
  }

  /** Take an object out. Returns whether it was there. */
  remove(id: string): boolean {
    const rec = this.byId.get(id);
    if (!rec) return false;
    this.byId.delete(id);
    const list = this.byType.get(rec.type);
    const i = list?.indexOf(rec) ?? -1;
    if (list && i >= 0) list.splice(i, 1);
    this.created.delete(id);
    this.updated.delete(id);
    this.removed.add(id);
    this.queue();
    return true;
  }

  get(id: string): ObjectRecord | undefined {
    return this.byId.get(id);
  }

  /** Objects of a type, in creation order. The array is live: do not mutate it. */
  list(type: string): readonly ObjectRecord[] {
    return this.byType.get(type) ?? [];
  }

  types(): string[] {
    return [...this.byType.keys()];
  }

  count(type?: string) {
    return type ? this.list(type).length : this.byId.size;
  }

  subscribe(fn: (c: ChangeSet) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  flush() {
    this.flushQueued = false;
    if (!this.created.size && !this.updated.size && !this.removed.size) return;
    const c: ChangeSet = { created: [...this.created], updated: [...this.updated], ...(this.removed.size ? { removed: [...this.removed] } : {}) };
    this.created.clear();
    this.updated.clear();
    this.removed.clear();
    this.version++;
    for (const l of this.listeners) l(c);
  }

  private queue() {
    if (this.holdFlush || this.flushQueued) return;
    this.flushQueued = true;
    queueMicrotask(() => this.flush());
  }
}
