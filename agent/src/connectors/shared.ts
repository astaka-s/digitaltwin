import { catalog } from '@platform/connectors';
import type { ConnectorManifest } from '@platform/contracts';

export const manifest = (id: string): ConnectorManifest => {
  const m = catalog.find((c) => c.id === id);
  if (!m) throw new Error(`No manifest for ${id}`);
  return m;
};

export const str = (v: unknown, d = '') => (typeof v === 'string' ? v : v === undefined || v === null ? d : String(v));
export const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** "field = value" lines, ignoring blanks and # comments. */
export function lines(text: string): { field: string; spec: string; line: number }[] {
  const out: { field: string; spec: string; line: number }[] = [];
  text.split('\n').forEach((raw, i) => {
    const l = raw.replace(/#.*$/, '').trim();
    if (!l) return;
    const eq = l.indexOf('=');
    if (eq < 1) throw new Error(`Line ${i + 1}: write field = …`);
    out.push({ field: l.slice(0, eq).trim(), spec: l.slice(eq + 1).trim(), line: i + 1 });
  });
  return out;
}
