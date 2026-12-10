/**
 * Expressions for pipelines: filters, computed fields and checks, e.g.
 *   speed_kmh > 0 && status != "parked"
 *   payload / obj(id, "capacity") * 100
 *   round(distance(lat, lon, -3.71, 115.63) / 1000, 1)
 *
 * A small, safe language (no eval, no access to the page): numbers, strings,
 * fields of the record by name (dots for nested fields), arithmetic,
 * comparisons, && || !, cond ? a : b, and the functions below. Compiled once
 * per published version to plain closures.
 */

export interface ExprScope {
  /** The record's fields (after earlier computed fields). */
  data: Record<string, unknown>;
  /** Extra names: value (in checks), id, time. */
  vars?: Record<string, unknown>;
  /** Another object's property (enrichment / join). */
  obj?: (id: string, prop: string) => unknown;
  /** This object's current stored property (before this record). */
  self?: (prop: string) => unknown;
  /** The id of the object whose property has this value (e.g. the truck with ERP equipment number 10000003). */
  find?: (prop: string, value: unknown) => string | undefined;
  /** GPS to site metres [east, up, south], with the site's coordinate settings. */
  site?: (lat: number, lon: number, alt?: number) => number[] | undefined;
}

export type Compiled = (s: ExprScope) => unknown;

export class ExprError extends Error {
  constructor(
    message: string,
    public at: number,
  ) {
    super(message);
  }
}

type Tok = { t: 'num'; v: number; at: number } | { t: 'str'; v: string; at: number } | { t: 'id'; v: string; at: number } | { t: 'op'; v: string; at: number } | { t: 'end'; at: number };

const OPS = ['&&', '||', '==', '!=', '<=', '>=', '+', '-', '*', '/', '%', '<', '>', '!', '(', ')', ',', '?', ':', '.', '[', ']'];

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i))!;
      out.push({ t: 'num', v: Number(m[0]), at: i });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) j++;
        s += src[j++];
      }
      if (j >= src.length) throw new ExprError('A text value is missing its closing quote', i);
      out.push({ t: 'str', v: s, at: i });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i))!;
      const w = m[0];
      out.push(w === 'and' ? { t: 'op', v: '&&', at: i } : w === 'or' ? { t: 'op', v: '||', at: i } : w === 'not' ? { t: 'op', v: '!', at: i } : { t: 'id', v: w, at: i });
      i += w.length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i)) ?? (src[i] === '=' ? '==' : undefined);
    if (!op) throw new ExprError(`Unexpected "${c}"`, i);
    out.push({ t: 'op', v: op, at: i });
    i += src.startsWith(op, i) ? op.length : 1;
  }
  out.push({ t: 'end', at: src.length });
  return out;
}

const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : typeof v === 'boolean' ? Number(v) : NaN);
const str = (v: unknown): string => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const truthy = (v: unknown) => !!v && !(typeof v === 'number' && Number.isNaN(v));
const eq = (a: unknown, b: unknown) => (typeof a === 'number' || typeof b === 'number' ? num(a) === num(b) : str(a) === str(b));

/** Functions, with a one-line description each (shown in the Studio). */
export const EXPR_FUNCTIONS: Record<string, { args: string; doc: string; fn: (...a: unknown[]) => unknown }> = {
  abs: { args: 'x', doc: 'Absolute value', fn: (x) => Math.abs(num(x)) },
  round: { args: 'x, decimals', doc: 'Round to decimals (default 0)', fn: (x, d) => {
    const k = 10 ** (num(d) || 0);
    return Math.round(num(x) * k) / k;
  } },
  floor: { args: 'x', doc: 'Round down', fn: (x) => Math.floor(num(x)) },
  ceil: { args: 'x', doc: 'Round up', fn: (x) => Math.ceil(num(x)) },
  min: { args: 'a, b, …', doc: 'Smallest', fn: (...a) => Math.min(...a.map(num)) },
  max: { args: 'a, b, …', doc: 'Largest', fn: (...a) => Math.max(...a.map(num)) },
  clamp: { args: 'x, lo, hi', doc: 'Keep x between lo and hi', fn: (x, lo, hi) => Math.min(num(hi), Math.max(num(lo), num(x))) },
  sqrt: { args: 'x', doc: 'Square root', fn: (x) => Math.sqrt(num(x)) },
  pow: { args: 'x, y', doc: 'x to the power y', fn: (x, y) => num(x) ** num(y) },
  number: { args: 'x', doc: 'As a number ("12.5" → 12.5)', fn: (x) => num(x) },
  text: { args: 'x', doc: 'As text', fn: (x) => str(x) },
  lower: { args: 's', doc: 'Lower case', fn: (s) => str(s).toLowerCase() },
  upper: { args: 's', doc: 'Upper case', fn: (s) => str(s).toUpperCase() },
  trim: { args: 's', doc: 'Without surrounding spaces', fn: (s) => str(s).trim() },
  concat: { args: 'a, b, …', doc: 'Join as text', fn: (...a) => a.map(str).join('') },
  contains: { args: 's, part', doc: 'Text contains part', fn: (s, p) => str(s).includes(str(p)) },
  startsWith: { args: 's, part', doc: 'Text starts with part', fn: (s, p) => str(s).startsWith(str(p)) },
  join: { args: 'list, separator', doc: 'A list as text, e.g. fault codes "P0217, P0087"', fn: (l, sep) => (Array.isArray(l) ? l.map(str).join(sep === undefined ? ', ' : str(sep)) : str(l)) },
  len: { args: 'x', doc: 'Length of text or list', fn: (x) => (Array.isArray(x) ? x.length : str(x).length) },
  coalesce: { args: 'a, b, …', doc: 'First value that is not empty', fn: (...a) => a.find((x) => x !== undefined && x !== null && x !== '') },
  if: { args: 'cond, a, b', doc: 'a when cond is true, else b', fn: (c, a, b) => (truthy(c) ? a : b) },
  isEmpty: { args: 'x', doc: 'No value', fn: (x) => x === undefined || x === null || x === '' },
  now: { args: '', doc: 'Current time (ms)', fn: () => Date.now() },
  time: { args: 'x', doc: 'Date/time text or seconds → ms', fn: (x) => (typeof x === 'number' ? (x < 1e12 ? x * 1000 : x) : Date.parse(str(x))) },
  ageSeconds: { args: 'x', doc: 'Seconds since a time', fn: (x) => (Date.now() - (typeof x === 'number' ? (x < 1e12 ? x * 1000 : x) : Date.parse(str(x)))) / 1000 },
  headingDir: { args: 'degrees', doc: 'Compass heading → direction of travel [east, 0, south] (for the 3D model)', fn: (h) => {
    const r = (num(h) * Math.PI) / 180;
    return [Math.round(Math.sin(r) * 1e4) / 1e4, 0, Math.round(-Math.cos(r) * 1e4) / 1e4];
  } },
  distance: { args: 'lat1, lon1, lat2, lon2', doc: 'Metres between two GPS points', fn: (a, b, c, d) => {
    const r = Math.PI / 180;
    const [la1, lo1, la2, lo2] = [a, b, c, d].map(num);
    const h = Math.sin(((la2 - la1) * r) / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(((lo2 - lo1) * r) / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(h));
  } },
};
const SCOPE_FNS = { obj: 'id, property — a property of another object (join)', self: 'property — this object\'s current value (before this record)', find: 'property, value — the id of the object whose property has that value (e.g. an ERP number)', site: 'lat, lon, altitude? — a GPS fix as a site position [east, up, south] in metres' };
export const EXPR_SCOPE_FUNCTIONS = SCOPE_FNS;

class Parser {
  private i = 0;
  constructor(private toks: Tok[]) {}
  private peek() {
    return this.toks[this.i];
  }
  private next() {
    return this.toks[this.i++];
  }
  private isOp(v: string) {
    const t = this.peek();
    return t.t === 'op' && t.v === v;
  }
  private expect(v: string) {
    const t = this.next();
    if (t.t !== 'op' || t.v !== v) throw new ExprError(`Expected "${v}"`, t.at);
  }
  parse(): Compiled {
    const e = this.ternary();
    const t = this.peek();
    if (t.t !== 'end') throw new ExprError('Unexpected text after the expression', t.at);
    return e;
  }
  private ternary(): Compiled {
    const c = this.or();
    if (!this.isOp('?')) return c;
    this.next();
    const a = this.ternary();
    this.expect(':');
    const b = this.ternary();
    return (s) => (truthy(c(s)) ? a(s) : b(s));
  }
  private or(): Compiled {
    let l = this.and();
    while (this.isOp('||')) {
      this.next();
      const a = l;
      const b = this.and();
      l = (s) => {
        const v = a(s);
        return truthy(v) ? v : b(s);
      };
    }
    return l;
  }
  private and(): Compiled {
    let l = this.cmp();
    while (this.isOp('&&')) {
      this.next();
      const a = l;
      const b = this.cmp();
      l = (s) => truthy(a(s)) && truthy(b(s));
    }
    return l;
  }
  private cmp(): Compiled {
    const l = this.add();
    const t = this.peek();
    if (t.t === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(t.v)) {
      this.next();
      const r = this.add();
      switch (t.v) {
        case '==':
          return (s) => eq(l(s), r(s));
        case '!=':
          return (s) => !eq(l(s), r(s));
        case '<':
          return (s) => num(l(s)) < num(r(s));
        case '<=':
          return (s) => num(l(s)) <= num(r(s));
        case '>':
          return (s) => num(l(s)) > num(r(s));
        default:
          return (s) => num(l(s)) >= num(r(s));
      }
    }
    return l;
  }
  private add(): Compiled {
    let l = this.mul();
    for (;;) {
      const t = this.peek();
      if (t.t !== 'op' || (t.v !== '+' && t.v !== '-')) return l;
      this.next();
      const a = l;
      const b = this.mul();
      l =
        t.v === '+'
          ? (s) => {
              const x = a(s);
              const y = b(s);
              return typeof x === 'string' && Number.isNaN(num(x)) ? x + str(y) : typeof y === 'string' && Number.isNaN(num(y)) ? str(x) + y : num(x) + num(y);
            }
          : (s) => num(a(s)) - num(b(s));
    }
  }
  private mul(): Compiled {
    let l = this.unary();
    for (;;) {
      const t = this.peek();
      if (t.t !== 'op' || !['*', '/', '%'].includes(t.v)) return l;
      this.next();
      const a = l;
      const b = this.unary();
      l = t.v === '*' ? (s) => num(a(s)) * num(b(s)) : t.v === '/' ? (s) => num(a(s)) / num(b(s)) : (s) => num(a(s)) % num(b(s));
    }
  }
  private unary(): Compiled {
    if (this.isOp('!')) {
      this.next();
      const e = this.unary();
      return (s) => !truthy(e(s));
    }
    if (this.isOp('-')) {
      this.next();
      const e = this.unary();
      return (s) => -num(e(s));
    }
    return this.postfix(this.primary());
  }
  private postfix(e: Compiled): Compiled {
    for (;;) {
      if (this.isOp('.')) {
        this.next();
        const t = this.next();
        if (t.t !== 'id' && t.t !== 'num') throw new ExprError('Expected a field name after "."', t.at);
        const k = String(t.v);
        const o = e;
        e = (s) => {
          const v = o(s);
          return v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined;
        };
      } else if (this.isOp('[')) {
        this.next();
        const k = this.ternary();
        this.expect(']');
        const o = e;
        e = (s) => {
          const v = o(s);
          return v && typeof v === 'object' ? (v as Record<string, unknown>)[str(k(s))] : undefined;
        };
      } else return e;
    }
  }
  private primary(): Compiled {
    const t = this.next();
    if (t.t === 'num' || t.t === 'str') {
      const v = t.v;
      return () => v;
    }
    if (t.t === 'op' && t.v === '(') {
      const e = this.ternary();
      this.expect(')');
      return e;
    }
    if (t.t === 'id') {
      const name = t.v;
      if (this.isOp('(')) {
        this.next();
        const args: Compiled[] = [];
        if (!this.isOp(')')) {
          do args.push(this.ternary());
          while (this.isOp(',') && this.next());
        }
        this.expect(')');
        if (name === 'obj') {
          if (args.length !== 2) throw new ExprError('obj(id, property) needs two values', t.at);
          return (s) => s.obj?.(str(args[0](s)), str(args[1](s)));
        }
        if (name === 'find') {
          if (args.length !== 2) throw new ExprError('find(property, value) needs two values', t.at);
          return (s) => s.find?.(str(args[0](s)), args[1](s));
        }
        if (name === 'site') {
          if (args.length < 2 || args.length > 3) throw new ExprError('site(lat, lon) needs two values (altitude optional)', t.at);
          return (s) => s.site?.(num(args[0](s)), num(args[1](s)), args[2] ? num(args[2](s)) : undefined);
        }
        if (name === 'self') {
          if (args.length !== 1) throw new ExprError('self(property) needs one value', t.at);
          return (s) => s.self?.(str(args[0](s)));
        }
        const f = EXPR_FUNCTIONS[name];
        if (!f) throw new ExprError(`Unknown function "${name}"`, t.at);
        if (name === 'if' && args.length === 3) return (s) => (truthy(args[0](s)) ? args[1](s) : args[2](s));
        return (s) => f.fn(...args.map((a) => a(s)));
      }
      if (name === 'true') return () => true;
      if (name === 'false') return () => false;
      if (name === 'null') return () => null;
      if (name === 'data') return (s) => s.data;
      return (s) => (s.vars && name in s.vars ? s.vars[name] : s.data[name]);
    }
    throw new ExprError(t.t === 'end' ? 'The expression ends too early' : `Unexpected "${(t as { v?: unknown }).v}"`, t.at);
  }
}

const cache = new Map<string, Compiled>();

/** Compile an expression (cached). Throws ExprError with the position on mistakes. */
export function compileExpr(src: string): Compiled {
  let c = cache.get(src);
  if (!c) {
    c = new Parser(lex(src)).parse();
    if (cache.size > 2000) cache.clear();
    cache.set(src, c);
  }
  return c;
}

/** A readable problem with an expression, or null when it is fine. */
export function exprProblem(src: string): string | null {
  if (!src.trim()) return 'Empty expression';
  try {
    compileExpr(src);
    return null;
  } catch (e) {
    return e instanceof ExprError ? `${e.message} (at character ${e.at + 1})` : String(e);
  }
}

export const isTruthy = truthy;
