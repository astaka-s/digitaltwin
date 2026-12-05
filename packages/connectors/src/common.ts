import type { Envelope } from '@platform/contracts';
import { getPath } from '@platform/runtime';

/** Settings every record-producing connector shares: which field names the object and the time. */
export const recordSettings = {
  subjectField: {
    type: 'string',
    title: 'Object id field',
    description: 'The field that says which object a record is about, e.g. unitId or truck. Leave empty if there is none.',
  },
  timeField: {
    type: 'string',
    title: 'Time field',
    description: 'Optional. When empty, the time the record arrived is used.',
    'x-advanced': true,
  },
} as const;

export const str = (v: unknown, d = '') => (typeof v === 'string' ? v : v === undefined || v === null ? d : String(v));
export const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : d);

export function timeOf(r: unknown, field: string): number {
  if (!field) return Date.now();
  const v = getPath(r, field);
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? ms : Date.now();
}

export function envelope(source: string, stream: string, r: unknown, s: Record<string, unknown>): Envelope {
  const subjectField = str(s.subjectField);
  const subject = subjectField ? getPath(r, subjectField) : undefined;
  const data = r && typeof r === 'object' && !Array.isArray(r) ? (r as Record<string, unknown>) : { value: r };
  return { source, type: stream, subject: subject === undefined || subject === null || subject === '' ? undefined : String(subject), time: timeOf(r, str(s.timeField)), data };
}

/** Records in a parsed response: the list at `path`, or the response itself. */
export function recordsAt(json: unknown, path: string): unknown[] {
  const v = path ? getPath(json, path) : json;
  if (Array.isArray(v)) return v;
  return v === undefined || v === null ? [] : [v];
}

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A stream id from free text: "site/fleet/+/gps" → "site-fleet-gps". */
export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[+#]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'records';
