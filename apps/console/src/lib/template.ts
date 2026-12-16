import { compileExpr, type ExprScope } from '@platform/runtime';

/**
 * Text with {expressions} over an object's values, as KPI cards and labels
 * use it: "{planPct}% of day plan", "Line {lineId}". Numbers are shown
 * with thousands separators; an expression that fails shows "—".
 */
const cache = new Map<string, ReturnType<typeof compileExpr> | null>();

export function evalExpr(expr: string, data: Record<string, unknown>): unknown {
  let fn = cache.get(expr);
  if (fn === undefined) {
    try {
      fn = compileExpr(expr);
    } catch {
      fn = null;
    }
    cache.set(expr, fn);
  }
  if (!fn) return undefined;
  try {
    return fn({ data } satisfies ExprScope);
  } catch {
    return undefined;
  }
}

export const showValue = (v: unknown, decimals?: number) =>
  typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('en-US', { maximumFractionDigits: decimals ?? 2 }) : v === undefined || v === null || v === '' ? '—' : String(v);

export const fill = (text: string, data: Record<string, unknown>) => text.replace(/\{([^{}]+)\}/g, (_, e: string) => showValue(evalExpr(e.trim(), data)));
