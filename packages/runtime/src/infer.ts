import type { FieldDef, PropertyType } from '@platform/contracts';

/** Read a dot path ("engine.temp", "pos.0") from a record. */
export function getPath(data: unknown, path: string): unknown {
  if (!path) return data;
  let o: unknown = data;
  for (const k of path.split('.')) {
    if (o === null || o === undefined || typeof o !== 'object') return undefined;
    o = (o as Record<string, unknown>)[k];
  }
  return o;
}

const UNIT_HINTS: [RegExp, string][] = [
  [/(^|_|[a-z])(kmh|km_h|kph)$/i, 'km/h'],
  [/(temp|temperature)(_?c)?$/i, '°C'],
  [/(psi)$/i, 'psi'],
  [/(kpa)$/i, 'kPa'],
  [/(pct|percent|_pc)$/i, '%'],
  [/(tph|t_h)$/i, 't/h'],
  [/(tonnes|tons|_t)$/i, 't'],
  [/(amps?|current_a)$/i, 'A'],
  [/(kw)$/i, 'kW'],
  [/(_m|meters|metres)$/i, 'm'],
];

function typeOf(v: unknown, key: string): PropertyType {
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'number') return Number.isInteger(v) && !/(lat|lon|lng|temp|speed|level|pct|psi)/i.test(key) ? 'integer' : 'number';
  if (Array.isArray(v)) return v.length === 3 && v.every((x) => typeof x === 'number') ? 'vec3' : 'json';
  if (typeof v === 'string') {
    if (/^(true|false|yes|no)$/i.test(v.trim())) return 'boolean';
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) || /(time|_at|date|timestamp)$/i.test(key)) return 'timestamp';
    if (v.trim() !== '' && Number.isFinite(Number(v))) return 'number';
    return 'string';
  }
  if (v && typeof v === 'object') return 'json';
  return 'string';
}

/**
 * Fields from sample records: nested objects become dot paths, numbers in
 * strings (CSV) become numbers, obvious units are guessed from names.
 */
export function inferFields(records: unknown[], maxDepth = 3): FieldDef[] {
  const seen = new Map<string, FieldDef>();
  const visit = (v: unknown, path: string, depth: number) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && depth < maxDepth) {
      for (const [k, x] of Object.entries(v)) visit(x, path ? `${path}.${k}` : k, depth + 1);
      return;
    }
    if (!path || seen.has(path) || v === null || v === undefined) return;
    const key = path.split('.').pop()!;
    const unit = UNIT_HINTS.find(([re]) => re.test(key))?.[1];
    seen.set(path, { path, type: typeOf(v, key), ...(unit ? { unit } : {}) });
  };
  for (const r of records.slice(0, 50)) visit(r, '', 0);
  return [...seen.values()];
}

/** Normalise a name for matching fields to properties: "Tyre_Pressure-PSI" → "tyrepressurepsi". */
export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A property id from a label or field name: "Tyre pressure (psi)" → "tyrePressurePsi". */
export function toId(s: string): string {
  const parts = s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean);
  return parts.map((p, i) => (i === 0 ? p.toLowerCase() : p[0].toUpperCase() + p.slice(1).toLowerCase())).join('') || 'field';
}

/** A readable label from a field path: "engine.coolant_temp" → "Coolant temp". */
export function toLabel(path: string): string {
  const last = path.split('.').pop() ?? path;
  let words = last
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  // The unit goes in the unit column, not the label: "speed kmh" → "speed", "fuel pct" → "fuel".
  const trimmed = words.replace(/\s+(c|degc|kmh|kph|km h|pct|percent)$/, '');
  if (trimmed) words = trimmed;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Minimal CSV parser (quoted fields, commas, CRLF). Numbers stay strings; mappings convert. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  const first = text.slice(0, text.search(/\r?\n|$/));
  const delim = [',', ';', '\t'].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) (row.push(cell), (cell = ''));
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== '')) rows.push(row);
  const [head, ...body] = rows;
  if (!head) return [];
  const keys = head.map((h) => h.trim());
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}
