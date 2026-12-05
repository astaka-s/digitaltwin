import type { Envelope, FieldMapping, MappingDef, ObjectRecord, ObjectTypeDef, PipelineStats, PropertyType, QualityCheck, Transform } from '@platform/contracts';
import type { ObjectStore } from './objectStore';
import { compileExpr, isTruthy, type Compiled as CompiledExpr, type ExprScope } from './expr';

type Getter = (data: Record<string, unknown>) => unknown;

function getter(path: string): Getter {
  const parts = path.split('.');
  if (parts.length === 1) return (d) => d[path];
  return (d) => {
    let v: unknown = d;
    for (const p of parts) {
      if (v == null || typeof v !== 'object') return undefined;
      v = (v as Record<string, unknown>)[p];
    }
    return v;
  };
}

export function applyTransforms(v: unknown, ts: Transform[] | undefined): unknown {
  if (!ts || v === undefined) return v;
  for (const t of ts) {
    if (t.kind === 'scale' && typeof v === 'number') v = v * t.factor + (t.offset ?? 0);
    else if (t.kind === 'round' && typeof v === 'number') {
      const k = 10 ** t.decimals;
      v = Math.round(v * k) / k;
    } else if (t.kind === 'lookup') v = String(v) in t.table ? t.table[String(v)] : (t.fallback ?? v);
  }
  return v;
}

/** Bring a value to the property's type: "42.5" → 42.5, "true" → true, 17 → "17". */
export function coerce(v: unknown, t: PropertyType | undefined): unknown {
  if (v === undefined || v === null || !t) return v;
  if ((t === 'number' || t === 'integer') && typeof v === 'string') {
    const n = Number(v.trim());
    return v.trim() === '' || !Number.isFinite(n) ? undefined : t === 'integer' ? Math.round(n) : n;
  }
  if (t === 'boolean' && typeof v !== 'boolean') {
    const s = String(v).trim().toLowerCase();
    return ['true', '1', 'yes', 'y', 'on'].includes(s) ? true : ['false', '0', 'no', 'n', 'off', ''].includes(s) ? false : undefined;
  }
  if ((t === 'string' || t === 'enum') && typeof v !== 'string') return typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (t === 'timestamp' && typeof v === 'string') {
    const ms = Date.parse(v);
    return Number.isFinite(ms) ? ms : v;
  }
  return v;
}

interface CompiledField {
  property: string;
  path?: string;
  type?: PropertyType;
  get: Getter | null;
  constant: unknown;
  transform?: Transform[];
  ifEmpty: boolean;
}

interface CompiledCheck {
  def: QualityCheck;
  get: Getter;
  test: (value: unknown, scope: ExprScope) => boolean;
}

export interface CompiledPipeline {
  def: MappingDef;
  key: (e: Envelope, data: Record<string, unknown>) => string | undefined;
  filter?: CompiledExpr;
  computed: { path: string; fn: CompiledExpr; uses: (path: string) => boolean }[];
  checks: CompiledCheck[];
  fields: CompiledField[];
  /** Set when a step could not be compiled: the pipeline does not run. */
  error?: string;
}

const compileField = (f: FieldMapping, t?: ObjectTypeDef): CompiledField => ({
  property: f.property,
  path: f.path,
  type: t?.properties.find((p) => p.id === f.property)?.type,
  get: f.path ? getter(f.path) : null,
  constant: f.const,
  transform: f.transform,
  ifEmpty: f.write === 'if-empty',
});

const empty = (v: unknown) => v === undefined || v === null || v === '';
const asNum = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);

function compileCheck(c: QualityCheck): CompiledCheck {
  const get = getter(c.path);
  let test: CompiledCheck['test'];
  switch (c.kind) {
    case 'required':
      test = (v) => !empty(v);
      break;
    case 'range':
      test = (v) => {
        if (empty(v)) return true;
        const n = asNum(v);
        return Number.isFinite(n) && (c.min === undefined || n >= c.min) && (c.max === undefined || n <= c.max);
      };
      break;
    case 'allowed': {
      const ok = new Set((c.values ?? []).map(String));
      test = (v) => empty(v) || ok.has(String(v));
      break;
    }
    case 'pattern': {
      const re = new RegExp(c.pattern ?? '');
      test = (v) => empty(v) || re.test(String(v));
      break;
    }
    default: {
      const fn = compileExpr(c.expr ?? 'true');
      test = (v, s) => isTruthy(fn({ ...s, vars: { ...s.vars, value: v } }));
    }
  }
  return { def: c, get, test };
}

/** Whether an expression reads a field (by name, outside text in quotes). */
export function referencesField(expr: string, path: string): boolean {
  const code = expr.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""');
  const esc = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\w.$])${esc}(?![\\w$])`).test(code);
}

function setPath(o: Record<string, unknown>, path: string, v: unknown) {
  const parts = path.split('.');
  let cur = o;
  for (let i = 0; i < parts.length - 1; i++) {
    const n = cur[parts[i]];
    cur = cur[parts[i]] = n && typeof n === 'object' ? { ...(n as Record<string, unknown>) } : {};
  }
  cur[parts[parts.length - 1]] = v;
}

/** Compile one mapping into a pipeline. Never throws: a broken step is reported on `error`. */
export function compilePipeline(m: MappingDef, t?: ObjectTypeDef): CompiledPipeline {
  const keyGet = m.key.from === 'field' ? getter(m.key.path) : null;
  const c: CompiledPipeline = {
    def: m,
    key: keyGet
      ? (_e, data) => {
          const v = keyGet(data);
          return empty(v) ? undefined : String(v);
        }
      : (e) => e.subject,
    computed: [],
    checks: [],
    fields: m.fields.map((f) => compileField(f, t)),
  };
  try {
    if (m.filter?.trim()) c.filter = compileExpr(m.filter);
    c.computed = (m.computed ?? []).map((x) => ({ path: x.path, fn: compileExpr(x.expr), uses: (p: string) => referencesField(x.expr, p) }));
    c.checks = (m.checks ?? []).map(compileCheck);
  } catch (err) {
    c.error = err instanceof Error ? err.message : String(err);
  }
  return c;
}

export type Skip = 'filtered' | 'dropped' | 'no-id' | 'conflict' | 'error';

export interface PipelineResult {
  id?: string;
  skip?: Skip;
  reason?: string;
  /** The record after computed fields. */
  data: Record<string, unknown>;
  /** What would be written to the object. */
  props: Record<string, unknown>;
  failed: { check: string; value: unknown; onFail: QualityCheck['onFail'] }[];
}

/**
 * Run one record through a pipeline without writing anything: the runtime
 * writes `props`, the Studio shows them as a preview. `get` reads objects
 * (for obj(), self(), if-empty and id conflicts).
 */
export function runPipeline(c: CompiledPipeline, e: Envelope, get: (id: string) => ObjectRecord | undefined): PipelineResult {
  const res: PipelineResult = { data: e.data, props: {}, failed: [] };
  if (c.error) return { ...res, skip: 'error', reason: c.error };
  let data = e.data;
  let id = c.key(e, data);
  const steps = !!c.filter || c.computed.length > 0 || c.checks.length > 0;
  // Plain mappings (most telemetry) need no expression scope.
  const scope: ExprScope = steps
    ? {
        data,
        vars: { id, time: e.time, subject: e.subject },
        obj: (oid, prop) => get(oid)?.props[prop],
        self: (prop) => (id ? get(id)?.props[prop] : undefined),
      }
    : (undefined as unknown as ExprScope);
  try {
    if (c.filter && !isTruthy(c.filter(scope))) return { ...res, id, skip: 'filtered', reason: 'Filter is false' };
    if (c.computed.length) {
      data = { ...data };
      scope.data = data;
      for (const x of c.computed) setPath(data, x.path, x.fn(scope));
      res.data = data;
      id = c.key(e, data);
      scope.vars!.id = id;
    }
    let skipPaths: Set<string> | undefined;
    for (const k of c.checks) {
      const v = k.get(data);
      if (k.test(v, scope)) continue;
      res.failed.push({ check: k.def.id, value: v, onFail: k.def.onFail });
      if (k.def.onFail === 'drop') return { ...res, id, skip: 'dropped', reason: `${k.def.label ?? k.def.id} failed (${String(v)})` };
      if (k.def.onFail === 'skip-field') (skipPaths ??= new Set()).add(k.def.path);
    }
    // A value that failed its check must not reach the object through a calculation either.
    if (skipPaths) for (const x of c.computed) if ([...skipPaths].some((p) => x.uses(p))) skipPaths.add(x.path);
    res.id = id;
    if (!id) return { ...res, skip: 'no-id', reason: 'No object id in the record' };
    const rec = get(id);
    if (rec && rec.type !== c.def.objectType) return { ...res, skip: 'conflict', reason: `${id} is already a ${rec.type}` };
    for (const f of c.fields) {
      if (skipPaths && f.path && skipPaths.has(f.path)) continue;
      if (f.ifEmpty && rec && rec.props[f.property] != null) continue;
      const v = applyTransforms(coerce(f.get ? f.get(data) : f.constant, f.type === 'string' || f.type === 'enum' ? undefined : f.type), f.transform);
      if (v !== undefined && !(typeof v === 'number' && Number.isNaN(v))) res.props[f.property] = v;
    }
  } catch (err) {
    return { ...res, id, skip: 'error', reason: err instanceof Error ? err.message : String(err) };
  }
  return res;
}

const newStats = (): PipelineStats => ({ in: 0, written: 0, filtered: 0, dropped: 0, noId: 0, conflicts: 0, errors: 0, lastAt: null, checks: {} });

/**
 * Turns source records into object updates, following the published
 * mappings (pipelines). Compiled once per definition version; counters per
 * pipeline are shown in the Studio as its runs.
 */
export class MappingEngine {
  private routes = new Map<string, CompiledPipeline[]>();
  /** Records that matched no mapping, per source/stream (shown as "unmapped" in the Studio). */
  unmapped = new Map<string, number>();
  /**
   * Records skipped because their id belongs to an object of another type
   * (e.g. a sensor feed using SUMP-01 while SUMP-01 is the plant's sump).
   * Writing anyway would corrupt that object; the Studio shows these instead.
   */
  conflicts = new Map<string, { count: number; example: string; otherType: string }>();
  stats = new Map<string, PipelineStats>();
  /** When the counters started (they restart with each published version). */
  since = Date.now();
  private getObj: (id: string) => ObjectRecord | undefined;

  constructor(private store: ObjectStore) {
    this.getObj = (id) => store.get(id);
  }

  load(mappings: MappingDef[], types: ObjectTypeDef[] = []) {
    this.routes.clear();
    this.unmapped.clear();
    this.conflicts.clear();
    this.stats.clear();
    this.since = Date.now();
    for (const m of mappings) {
      const c = compilePipeline(m, types.find((x) => x.id === m.objectType));
      const st = newStats();
      if (c.error) st.lastError = c.error;
      this.stats.set(m.id, st);
      const k = `${m.source}/${m.stream}`;
      const list = this.routes.get(k);
      if (list) list.push(c);
      else this.routes.set(k, [c]);
    }
  }

  apply(e: Envelope) {
    const list = this.routes.get(`${e.source}/${e.type}`);
    if (!list) {
      const k = `${e.source}/${e.type}`;
      this.unmapped.set(k, (this.unmapped.get(k) ?? 0) + 1);
      return;
    }
    for (const c of list) {
      const st = this.stats.get(c.def.id)!;
      st.in++;
      st.lastAt = e.time;
      const r = runPipeline(c, e, this.getObj);
      for (const f of r.failed) {
        const cs = (st.checks[f.check] ??= { failed: 0 });
        cs.failed++;
        cs.example = { id: r.id, value: typeof f.value === 'object' ? JSON.stringify(f.value) : f.value, at: e.time };
      }
      switch (r.skip) {
        case 'filtered':
          st.filtered++;
          continue;
        case 'dropped':
          st.dropped++;
          continue;
        case 'no-id':
          st.noId++;
          continue;
        case 'error':
          st.errors++;
          st.lastError = r.reason;
          continue;
        case 'conflict': {
          st.conflicts++;
          const k = this.conflicts.get(c.def.id);
          if (k) k.count++;
          else this.conflicts.set(c.def.id, { count: 1, example: r.id!, otherType: this.store.get(r.id!)!.type });
          continue;
        }
      }
      st.written++;
      if (c.def.mode === 'patch') this.store.patch(r.id!, r.props, e.time);
      else this.store.upsert(c.def.objectType, r.id!, r.props, e.time);
    }
  }
}

/** Run sample records through a mapping as it would run live (for previews). */
export function previewPipeline(m: MappingDef, t: ObjectTypeDef | undefined, records: Envelope[], get: (id: string) => ObjectRecord | undefined = () => undefined) {
  const c = compilePipeline(m, t);
  return { error: c.error, results: records.map((e) => runPipeline(c, e, get)) };
}
