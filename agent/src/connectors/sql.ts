import fs from 'node:fs';
import path from 'node:path';
import type { Connector } from '@platform/runtime';
import { inferFields } from '@platform/runtime';
import { envelope } from '@platform/connectors';
import { errMsg, manifest, num, str } from './shared';

/**
 * SQL polling for site databases (dispatch, weighbridge, lab). The query may
 * use :since, bound to the newest time seen so far (the time field's value),
 * so each read only brings new rows. Use a read-only account.
 */
type Row = Record<string, unknown>;
interface Db {
  query(sql: string, since: unknown): Promise<Row[]>;
  close(): Promise<void>;
}

const DEFAULT_PORT = { postgres: 5432, sqlserver: 1433, mysql: 3306 } as const;

/** :since only works when the time field says which column moves forward. */
function checkSince(s: Record<string, unknown>) {
  if (str(s.query).includes(':since') && !str(s.timeField).trim()) throw new Error('The query uses :since, so set "Time field" (under More settings) to the column it compares, e.g. weighed_at.');
}

async function open(s: Record<string, unknown>): Promise<Db> {
  checkSince(s);
  const engine = str(s.engine, 'postgres') as keyof typeof DEFAULT_PORT;
  const host = str(s.host).trim();
  if (!host) throw new Error('Enter the database host.');
  const port = num(s.port, DEFAULT_PORT[engine] ?? 5432);
  const database = str(s.database);
  const user = str(s.username) || undefined;
  const password = str(s.password) || undefined;
  const tls = s.tls === true;
  if (engine === 'postgres') {
    const pg = await import('pg');
    const c = new pg.default.Client({ host, port, database, user, password, ssl: tls ? { rejectUnauthorized: false } : undefined, connectionTimeoutMillis: 8000, statement_timeout: 30_000 });
    await c.connect();
    return {
      // pg numbers placeholders $1; :since becomes $1.
      query: async (q, since) => {
        const uses = q.includes(':since');
        return (await c.query(q.replaceAll(':since', '$1'), uses ? [since] : [])).rows;
      },
      close: () => c.end(),
    };
  }
  if (engine === 'mysql') {
    const my = await import('mysql2/promise');
    const c = await my.createConnection({ host, port, database, user, password, ssl: tls ? {} : undefined, connectTimeout: 8000, dateStrings: false });
    return {
      query: async (q, since) => {
        const n = (q.match(/:since/g) ?? []).length;
        const [rows] = await c.query(q.replaceAll(':since', '?'), Array(n).fill(since));
        return rows as Row[];
      },
      close: () => c.end(),
    };
  }
  if (engine === 'sqlserver') {
    const ms = await import('mssql');
    const pool = await new ms.default.ConnectionPool({ server: host, port, database, user, password, options: { encrypt: tls, trustServerCertificate: true }, connectionTimeout: 8000, requestTimeout: 30_000 }).connect();
    return {
      query: async (q, since) => {
        const r = pool.request();
        if (q.includes(':since')) r.input('since', since);
        return (await r.query(q.replaceAll(':since', '@since'))).recordset as Row[];
      },
      close: () => pool.close(),
    };
  }
  throw new Error(`Unknown database engine ${engine}`);
}

/** Rows as plain JSON (dates as ISO text, big numbers as numbers where safe). */
function clean(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) out[k] = v.toISOString();
    else if (typeof v === 'bigint') out[k] = Number(v);
    else if (Buffer.isBuffer(v)) out[k] = v.toString('base64');
    else out[k] = v;
  }
  return out;
}

const EPOCH = new Date(0);

/**
 * Where each source got to (its :since and the rows at that instant), kept in
 * the data volume so a restart does not read old rows again.
 */
let stateFile: string | null = null;
let saved: Record<string, { since: { date: string } | { v: unknown }; edge: string[] }> = {};
export function setSqlStateDir(dir: string) {
  stateFile = path.join(dir, 'sql-positions.json');
  try {
    saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  } catch {
    saved = {};
  }
}
const save = (id: string, since: unknown, edge: Set<string>) => {
  if (!stateFile) return;
  saved[id] = { since: since instanceof Date ? { date: since.toISOString() } : { v: since }, edge: [...edge] };
  fs.writeFileSync(stateFile, JSON.stringify(saved));
};
/** The key includes the query, so a changed query starts again from the beginning. */
const restore = (id: string): [unknown, Set<string>] => {
  const s = saved[id];
  if (!s) return [EPOCH, new Set()];
  return ['date' in s.since ? new Date(s.since.date) : s.since.v, new Set(s.edge)];
};
const keyOf = (v: unknown) => (v instanceof Date ? String(v.getTime()) : String(v));

async function read(db: Db, s: Record<string, unknown>, since: unknown) {
  const rows = (await db.query(str(s.query), since)).slice(0, Math.max(1, num(s.maxRows, 5000)));
  return rows;
}

export const sqlConnector: Connector = {
  manifest: manifest('sql'),
  start(ctx) {
    const s = ctx.settings;
    const timeField = str(s.timeField);
    const key = `${ctx.source.id}:${str(s.query)}`;
    let [since, edge] = timeField ? restore(key) : [EPOCH as unknown, new Set<string>()];
    let db: Db | null = null;
    let busy = false;
    let stopped = false;
    const poll = async () => {
      if (busy || stopped) return;
      busy = true;
      try {
        db ??= await open(s);
        const rows = await read(db, s, since);
        // Databases keep finer times than JavaScript (microseconds), so the
        // newest rows can come back on the next read: rows at the boundary
        // that were already sent are skipped.
        const sinceKey = keyOf(since);
        const nextEdge = new Set<string>();
        for (const raw of rows) {
          const row = clean(raw);
          const id = JSON.stringify(row);
          if (timeField) {
            const v = raw[timeField];
            if (v !== undefined && v !== null) {
              const k = keyOf(v);
              if (k === sinceKey && edge.has(id)) continue;
              // Keep the newest value in the database's own type, so the comparison happens there.
              if (since === EPOCH || (v as never) > (since as never)) {
                since = v;
                nextEdge.clear();
              }
              if (keyOf(since) === k) nextEdge.add(id);
            }
          }
          ctx.emit(envelope(ctx.source.id, 'rows', row, s));
        }
        if (nextEdge.size) {
          if (keyOf(since) !== sinceKey) edge = nextEdge;
          else for (const id of nextEdge) edge.add(id);
          if (timeField) save(key, since, edge);
        }
        ctx.recovered();
      } catch (e) {
        if (stopped) return;
        ctx.error(errMsg(e));
        const d = db;
        db = null;
        await d?.close().catch(() => {});
      } finally {
        busy = false;
      }
    };
    void poll();
    const id = setInterval(poll, Math.max(2, num(s.pollSeconds, 30)) * 1000);
    return {
      stop() {
        stopped = true;
        clearInterval(id);
        void db?.close().catch(() => {});
      },
    };
  },
  async test(s) {
    const t0 = Date.now();
    let db: Db | null = null;
    try {
      db = await open(s);
      const rows = await read(db, s, EPOCH);
      const ms = Date.now() - t0;
      return { ok: true, latencyMs: ms, message: `Connected in ${ms} ms · the query returned ${rows.length} row${rows.length === 1 ? '' : 's'}` };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    } finally {
      await db?.close().catch(() => {});
    }
  },
  async discover(s) {
    const db = await open(s);
    try {
      const rows = (await read(db, s, EPOCH)).map(clean);
      return {
        streams: [{ id: 'rows', label: 'Rows', rateHz: 1 / Math.max(2, num(s.pollSeconds, 30)), fields: inferFields(rows) }],
        samples: rows.slice(-20).map((r) => envelope('preview', 'rows', r, s)),
      };
    } finally {
      await db.close().catch(() => {});
    }
  },
};
