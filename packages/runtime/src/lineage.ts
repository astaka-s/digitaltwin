import { referencesField } from './mapping';
import type { MappingDef, PackageDef, PipelineStats, PropertyDef, SourceStatus } from '@platform/contracts';

/** Where one property's value comes from: every pipeline that writes it, with its steps and live counters. */
export interface Feed {
  mappingId: string;
  label?: string;
  source: { id: string; label: string; connector: string; status?: SourceStatus };
  stream: { id: string; label: string };
  /** The record field, or "= constant". */
  from: string;
  /** When the field is calculated in the pipeline. */
  expr?: string;
  filter?: string;
  transforms: string[];
  ifEmpty: boolean;
  mode: MappingDef['mode'];
  checks: { label: string; rule: string; onFail: string; failed: number }[];
  stats?: PipelineStats;
}

export interface Lineage {
  type: string;
  typeLabel: string;
  property: PropertyDef;
  derived?: string;
  feeds: Feed[];
}

export function describeTransform(t: NonNullable<MappingDef['fields'][number]['transform']>[number]): string {
  if (t.kind === 'scale') return `× ${t.factor}${t.offset ? ` ${t.offset > 0 ? '+' : '−'} ${Math.abs(t.offset)}` : ''}`;
  if (t.kind === 'round') return `round to ${t.decimals} decimals`;
  return `look up (${Object.keys(t.table).length} values)`;
}

export function describeCheck(c: NonNullable<MappingDef['checks']>[number]): string {
  switch (c.kind) {
    case 'required':
      return `${c.path} is present`;
    case 'range':
      return `${c.path} between ${c.min ?? '−∞'} and ${c.max ?? '∞'}`;
    case 'allowed':
      return `${c.path} is one of ${(c.values ?? []).join(', ')}`;
    case 'pattern':
      return `${c.path} matches /${c.pattern}/`;
    default:
      return c.expr ?? '';
  }
}

export function lineageOf(
  def: PackageDef,
  typeId: string,
  propId: string,
  live?: { sources?: SourceStatus[]; pipelines?: Record<string, PipelineStats> },
): Lineage | null {
  const t = def.objectTypes.find((x) => x.id === typeId);
  const p = t?.properties.find((x) => x.id === propId);
  if (!t || !p) return null;
  const feeds: Feed[] = [];
  for (const m of def.mappings) {
    // A mapping may target an interface the type implements.
    if (m.objectType !== typeId && !t.interfaces?.includes(m.objectType)) continue;
    const f = m.fields.find((x) => x.property === propId);
    if (!f) continue;
    const src = def.sources.find((s) => s.id === m.source);
    const st = src?.streams.find((s) => s.id === m.stream);
    const stats = live?.pipelines?.[m.id];
    const expr = f.path ? m.computed?.find((c) => c.path === f.path)?.expr : undefined;
    feeds.push({
      mappingId: m.id,
      label: m.label,
      source: { id: m.source, label: src?.label ?? m.source, connector: src?.connector ?? '?', status: live?.sources?.find((s) => s.sourceId === m.source) },
      stream: { id: m.stream, label: st?.label ?? m.stream },
      from: f.path ?? `= ${JSON.stringify(f.const)}`,
      expr,
      filter: m.filter?.trim() || undefined,
      transforms: (f.transform ?? []).map(describeTransform),
      ifEmpty: f.write === 'if-empty',
      mode: m.mode,
      checks: (m.checks ?? [])
        .filter((c) => !f.path || c.path === f.path || (expr !== undefined && referencesField(expr, c.path)) || c.kind === 'expr' || c.onFail === 'drop')
        .map((c) => ({ label: c.label ?? c.id, rule: describeCheck(c), onFail: c.onFail, failed: stats?.checks[c.id]?.failed ?? 0 })),
      stats,
    });
  }
  return { type: t.id, typeLabel: t.label, property: p, derived: p.derive, feeds };
}
