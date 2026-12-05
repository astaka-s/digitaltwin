import type { Connector, ConnectorEnv } from '@platform/runtime';
import { inferFields, parseCsv } from '@platform/runtime';
import { envelope, num, recordSettings, recordsAt, str } from './common';

/**
 * Files: CSV or JSON exports (shift reports, survey volumes, asset registers,
 * a fleet export while the live link is being set up). Loaded once, or played
 * back row by row to test dashboards before live data exists.
 */
function rows(s: Record<string, unknown>, env: ConnectorEnv): unknown[] {
  const id = str(s.fileId);
  if (!id) throw new Error('Choose a file');
  const text = env.file(id);
  if (text === undefined) throw new Error('The file is not in this browser. Upload it again.');
  const fmt = str(s.format, 'auto');
  const json = fmt === 'json' || (fmt === 'auto' && /^\s*[[{]/.test(text));
  if (json) {
    try {
      return recordsAt(JSON.parse(text), str(s.recordsPath));
    } catch {
      throw new Error('The file is not valid JSON');
    }
  }
  return parseCsv(text);
}

export const fileConnector: Connector = {
  manifest: {
    id: 'file',
    label: 'File upload',
    version: '1.0.0',
    icon: 'layers',
    protocol: 'CSV / JSON',
    category: 'files',
    description: 'Upload a CSV or JSON export: asset registers, survey volumes, shift reports, or a fleet export while the live link is set up.',
    settingsSchema: {
      type: 'object',
      required: ['fileId'],
      properties: {
        fileId: { type: 'string', title: 'File', format: 'file', description: 'CSV (comma, semicolon or tab) or JSON. Up to a few MB in the browser demo.' },
        format: { type: 'string', title: 'Format', enum: ['auto', 'csv', 'json'], 'x-labels': ['Detect', 'CSV', 'JSON'], default: 'auto', 'x-advanced': true },
        recordsPath: { type: 'string', title: 'Records at (JSON)', description: 'Where the list is, e.g. data.rows. Empty: the whole file.', 'x-advanced': true },
        ...recordSettings,
        mode: { type: 'string', title: 'Load', enum: ['once', 'loop'], 'x-labels': ['All rows once', 'Play back row by row (for testing)'], default: 'once' },
        rowsPerSecond: { type: 'number', title: 'Rows per second', default: 5, minimum: 0.1, 'x-when': { mode: 'loop' } },
        stream: { type: 'string', title: 'Stream name', default: 'rows', 'x-advanced': true },
      },
    },
    capabilities: ['test', 'discover', 'preview', 'read'],
    runsOn: ['browser', 'cloud'],
  },
  start(ctx) {
    const s = ctx.settings;
    const stream = str(s.stream, 'rows') || 'rows';
    let list: unknown[] = [];
    try {
      list = rows(s, ctx.env);
    } catch (e) {
      ctx.error(e instanceof Error ? e.message : String(e));
      return { stop() {} };
    }
    if (str(s.mode, 'once') !== 'loop') {
      const t = setTimeout(() => list.forEach((r) => ctx.emit(envelope(ctx.source.id, stream, r, s))), 0);
      return { stop: () => clearTimeout(t) };
    }
    let i = 0;
    const every = 1000 / Math.max(0.1, num(s.rowsPerSecond, 5));
    const id = setInterval(() => {
      if (!list.length) return;
      ctx.emit(envelope(ctx.source.id, stream, list[i % list.length], s));
      i++;
    }, every);
    return { stop: () => clearInterval(id) };
  },
  async test(s, env) {
    try {
      const r = rows(s, env);
      return { ok: true, message: `Read ${r.length} row${r.length === 1 ? '' : 's'}` };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  },
  async discover(s, env) {
    const r = rows(s, env);
    const stream = str(s.stream, 'rows') || 'rows';
    return { streams: [{ id: stream, label: 'Rows', fields: inferFields(r), description: `${r.length} rows` }], samples: r.slice(0, 20).map((x) => envelope('preview', stream, x, s)) };
  },
};
