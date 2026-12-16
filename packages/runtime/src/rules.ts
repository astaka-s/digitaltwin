import type { ObjectRecord, PackageDef, RuleDef } from '@platform/contracts';
import { compileExpr, isTruthy, type Compiled } from './expr';
import type { ObjectStore } from './objectStore';

/**
 * Rules: conditions on objects that open alerts. A rule names a twin type
 * (or an interface, for every type that has it) and an expression over the
 * object's properties, e.g. `driverState == "sleeping"` or
 * `coolantTemp >= 105`. When it has been true for `forSeconds` an Alert
 * object opens about that object; rules that clear automatically close it when
 * the condition ends. A condition that stays true opens one alert, even if a
 * person closes it, until it ends.
 */

export interface RuleStats {
  /** Objects the rule looks at now. */
  watching: number;
  /** True now (alert open or waiting for forSeconds). */
  active: number;
  opened: number;
  cleared: number;
  lastOpenedAt: number | null;
  /** The expression does not compile, or fails on a value. */
  error?: string;
  /** Its next steps (actions on the alerts it opened): how many ran, failed, and the last refusal. */
  steps?: { ran: number; failed: number; lastError?: string; lastAt?: number };
}

interface Compiled1 {
  def: RuleDef;
  fn: Compiled | null;
  types: Set<string>;
}

interface State {
  since: number;
  fired: boolean;
  alertId?: string;
}

/** Shortest time between two alerts of the same rule about the same object (a flapping condition). */
const REFIRE_MS = 30_000;

export class RulesEngine {
  private rules: Compiled1[] = [];
  private state = new Map<string, State>();
  private lastFired = new Map<string, number>();
  readonly stats = new Map<string, RuleStats>();
  private seq = 0;
  private off: () => void;
  private openedFns = new Set<(rule: RuleDef, alert: ObjectRecord, about: ObjectRecord) => void>();
  /** The id people see (a shown id edited in Vision), for titles. */
  shownId: (o: ObjectRecord) => string = (o) => (typeof o.props.displayId === 'string' && o.props.displayId ? o.props.displayId : o.id);

  constructor(private objects: ObjectStore) {
    this.off = objects.subscribe((c) => {
      if (!this.rules.length) return;
      for (const id of c.created) this.check(id);
      for (const id of c.updated) this.check(id);
    });
  }

  load(def: PackageDef) {
    const prev = new Map(this.rules.map((r) => [r.def.id, JSON.stringify(r.def)]));
    this.rules = (def.rules ?? [])
      .filter((r) => r.enabled)
      .map((r) => {
        let fn: Compiled | null = null;
        let error: string | undefined;
        try {
          fn = compileExpr(r.when);
        } catch (e) {
          error = e instanceof Error ? e.message : String(e);
        }
        const types = new Set(def.objectTypes.filter((t) => t.id === r.objectType || t.interfaces?.includes(r.objectType)).map((t) => t.id));
        const st = this.stats.get(r.id);
        // A changed rule starts again; an unchanged one keeps its counters and open alerts.
        if (!st || prev.get(r.id) !== JSON.stringify(r)) {
          this.stats.set(r.id, { watching: 0, active: 0, opened: st?.opened ?? 0, cleared: st?.cleared ?? 0, lastOpenedAt: st?.lastOpenedAt ?? null, error });
          for (const k of [...this.state.keys()]) if (k.startsWith(`${r.id}|`) && prev.get(r.id) !== JSON.stringify(r)) this.state.delete(k);
        }
        return { def: r, fn, types };
      });
    const ids = new Set(this.rules.map((r) => r.def.id));
    for (const k of [...this.stats.keys()]) if (!ids.has(k)) this.stats.delete(k);
    for (const k of [...this.state.keys()]) if (!ids.has(k.split('|')[0])) this.state.delete(k);
    for (const r of this.rules) {
      const st = this.stats.get(r.def.id)!;
      st.watching = [...r.types].reduce((n, t) => n + this.objects.list(t).length, 0);
    }
    for (const r of this.rules) for (const t of r.types) for (const o of this.objects.list(t)) this.check(o.id);
  }

  stop() {
    this.off();
  }

  /** Called for each alert a rule opens (after it is in the store). */
  onOpened(fn: (rule: RuleDef, alert: ObjectRecord, about: ObjectRecord) => void) {
    this.openedFns.add(fn);
    return () => this.openedFns.delete(fn);
  }

  /** Counts a next step's result on its rule. */
  stepDone(ruleId: string, ok: boolean, error?: string) {
    const st = this.stats.get(ruleId);
    if (!st) return;
    const s = (st.steps ??= { ran: 0, failed: 0 });
    s.lastAt = Date.now();
    if (ok) s.ran++;
    else {
      s.failed++;
      s.lastError = error;
    }
  }

  /** Conditions waiting for their forSeconds are looked at again (objects that stopped updating still fire). */
  tick() {
    const now = Date.now();
    for (const [k, s] of this.state) if (!s.fired && now - s.since > 0) this.check(k.slice(k.indexOf('|') + 1));
    for (const r of this.rules) {
      const st = this.stats.get(r.def.id)!;
      st.watching = [...r.types].reduce((n, t) => n + this.objects.list(t).length, 0);
      let active = 0;
      for (const k of this.state.keys()) if (k.startsWith(`${r.def.id}|`)) active++;
      st.active = active;
    }
  }

  /** Whether a rule holds for an object now (for previews). */
  test(rule: RuleDef, o: ObjectRecord): boolean | string {
    try {
      return isTruthy(compileExpr(rule.when)({ data: { ...o.props, id: o.id }, vars: { id: o.id } }));
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }

  private check(id: string) {
    const o = this.objects.get(id);
    if (!o || o.type === 'alert') return;
    const now = Date.now();
    for (const r of this.rules) {
      if (!r.fn || !r.types.has(o.type)) continue;
      const key = `${r.def.id}|${id}`;
      let on = false;
      try {
        on = isTruthy(r.fn({ data: { ...o.props, id: o.id }, vars: { id: o.id } }));
      } catch (e) {
        this.stats.get(r.def.id)!.error = e instanceof Error ? e.message : String(e);
      }
      const s = this.state.get(key);
      if (on) {
        if (!s) {
          this.state.set(key, { since: now, fired: false });
          if (!r.def.forSeconds) this.fire(r.def, o, key);
        } else if (!s.fired && now - s.since >= (r.def.forSeconds ?? 0) * 1000) this.fire(r.def, o, key);
      } else if (s) {
        this.state.delete(key);
        if (s.alertId && r.def.autoClear) this.clear(r.def, o, s);
      }
    }
  }

  private fire(r: RuleDef, o: ObjectRecord, key: string) {
    const s = this.state.get(key)!;
    s.fired = true;
    const now = Date.now();
    if (now - (this.lastFired.get(key) ?? 0) < REFIRE_MS) return;
    this.lastFired.set(key, now);
    const id = `RL-${now.toString(36).toUpperCase()}${(++this.seq % 36).toString(36).toUpperCase()}`;
    const pos = o.props.position;
    const shown = this.shownId(o);
    // A person or a named thing reads better by name ("Budi Santoso"); a truck by its id.
    const name = typeof o.props.name === 'string' && o.props.name && !o.props.name.includes(shown) ? o.props.name : shown;
    this.objects.upsert(
      'alert',
      id,
      {
        kind: `rule:${r.id}`,
        title: `${r.label} · ${name}`,
        detail: fillMessage(r.message, o, shown),
        severity: r.severity,
        zone: typeof o.props.zone === 'string' ? o.props.zone : '',
        ...(Array.isArray(pos) && pos.length === 3 ? { position: pos } : {}),
        entityId: o.id,
        raisedAt: now,
        source: `Rule · ${r.label}`,
        autoClear: r.autoClear,
        status: 'open',
      },
      now,
    );
    s.alertId = id;
    const st = this.stats.get(r.id)!;
    st.opened++;
    st.lastOpenedAt = now;
    const alert = this.objects.get(id);
    if (alert) for (const fn of this.openedFns) fn(r, alert, o);
  }

  private clear(r: RuleDef, o: ObjectRecord, s: State) {
    const a = this.objects.get(s.alertId!);
    if (!a || a.props.status !== 'open') return;
    const now = Date.now();
    this.objects.patch(a.id, { status: 'closed', closedBy: 'auto', closedAt: now, closeNote: `${this.shownId(o)}: ${r.label.toLowerCase()} ended`, activeS: Math.round((now - s.since) / 1000) }, now);
    this.stats.get(r.id)!.cleared++;
  }
}

/** "{driverName} asleep in {id} at {speedKmh} km/h" with the object's values. */
export function fillMessage(template: string, o: ObjectRecord, shownId = o.id): string {
  return template.replace(/\{([\w.]+)\}/g, (_, k: string) => {
    if (k === 'id') return shownId;
    const v = o.props[k];
    if (v === undefined || v === null || v === '') return '—';
    if (typeof v === 'number') return String(Math.round(v * 10) / 10);
    return Array.isArray(v) ? v.join(', ') : String(v);
  });
}
