import type { ApiClientDef, ObjectRecord } from '@platform/contracts';
import { EVENT_TYPES } from './events';
import { compileExpr, isTruthy } from './expr';
import type { Platform } from './platform';
import { sha256Hex } from './webhooks';

/**
 * The public API, as one handler: requests in, JSON out. On a server runtime
 * it sits behind HTTPS (with GraphQL and OData on top); in the browser demo
 * other tabs reach it through a BroadcastChannel bridge. Keys are checked
 * against their SHA-256 hash, then the client's scopes.
 */
export interface ApiRequest {
  method: 'GET' | 'POST';
  /** e.g. /v1/objects/haul-truck?filter=speedKmh>40&fields=speedKmh,payload&limit=10 */
  path: string;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface ApiResponse {
  status: number;
  body: unknown;
}

export interface ApiLogEntry {
  at: number;
  client: string;
  method: string;
  path: string;
  status: number;
  ms: number;
}

const err = (status: number, code: string, message: string): ApiResponse => ({ status, body: { error: { code, message } } });

export const can = (c: ApiClientDef, scope: string) => c.scopes.includes(scope) || c.scopes.includes(`${scope.split(':')[0]}:*`);

export class ApiHandler {
  log: ApiLogEntry[] = [];

  constructor(private p: Platform) {}

  private record(o: ObjectRecord, fields?: string[]) {
    const t = this.p.registry.objectType(o.type);
    const props: Record<string, unknown> = {};
    for (const prop of t?.properties ?? []) {
      if (fields && !fields.includes(prop.id)) continue;
      const v = prop.derive ? this.p.read(o.id, prop.id) : o.props[prop.id];
      if (v !== undefined) props[prop.id] = v;
    }
    return { id: o.id, type: o.type, updatedAt: new Date(o.updatedAt).toISOString(), props };
  }

  async handle(req: ApiRequest): Promise<ApiResponse> {
    const t0 = performance.now();
    let client = '—';
    const res = await (async (): Promise<ApiResponse> => {
      const auth = req.headers?.authorization ?? req.headers?.Authorization ?? '';
      const key = auth.replace(/^Bearer\s+/i, '').trim();
      if (!key) return err(401, 'unauthenticated', 'Send an API key: Authorization: Bearer <key>');
      const hash = await sha256Hex(key);
      const c = this.p.definition.integrations?.apiClients.find((x) => x.keyHash === hash);
      if (!c) return err(401, 'invalid_key', 'This API key is not known, or was revoked');
      client = c.label;
      if (!c.enabled) return err(403, 'client_disabled', `${c.label} is disabled`);
      const url = new URL(req.path, 'http://x');
      const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      if (parts[0] !== 'v1') return err(404, 'not_found', 'Paths start with /v1');
      const [, res1, a, b, c2, d] = parts;
      const q = url.searchParams;

      if (req.method === 'GET' && res1 === 'types' && !a) {
        if (!c.scopes.some((s) => s.startsWith('read:'))) return err(403, 'forbidden', 'Needs a read scope');
        return {
          status: 200,
          body: this.p.definition.objectTypes
            .filter((t) => can(c, `read:${t.id}`))
            .map((t) => ({ id: t.id, label: t.label, plural: t.plural, count: this.p.objects.count(t.id), properties: t.properties.map((x) => ({ id: x.id, label: x.label, type: x.type, unit: x.unit })) })),
        };
      }
      if (req.method === 'GET' && res1 === 'objects' && a) {
        const t = this.p.registry.objectType(a);
        if (!t) return err(404, 'unknown_type', `No twin type "${a}"`);
        if (!can(c, `read:${a}`)) return err(403, 'forbidden', `Needs scope read:${a}`);
        if (b && c2 === 'lineage' && d) {
          if (!can(c, 'lineage') && !can(c, `read:${a}`)) return err(403, 'forbidden', 'Needs scope lineage');
          const l = this.p.lineage(b, d);
          return l ? { status: 200, body: l } : err(404, 'not_found', `No ${a} "${b}" or property "${d}"`);
        }
        if (b && c2 === 'history' && d) {
          const o = this.p.objects.get(b);
          if (!o || o.type !== a) return err(404, 'not_found', `No ${t.label} "${b}"`);
          if (!this.p.historian.keeps(a, d)) return err(404, 'no_history', `The historian does not keep ${t.label} "${d}". Connect the twin type to the Historian in the Studio.`);
          const since = Number(q.get('since') ?? 0) || Date.now() - 3_600_000;
          const s = this.p.historian.series(b, d, since);
          return { status: 200, body: { id: b, property: d, unit: t.properties.find((x) => x.id === d)?.unit, points: s.t.map((x, i) => [x, s.v[i]]) } };
        }
        if (b) {
          const o = this.p.objects.get(b);
          return o && o.type === a ? { status: 200, body: this.record(o) } : err(404, 'not_found', `No ${t.label} "${b}"`);
        }
        const fields = q.get('fields')?.split(',').filter(Boolean);
        let list = this.p.objects.list(a).map((o) => this.record(o, undefined));
        const filter = q.get('filter');
        if (filter) {
          try {
            const fn = compileExpr(filter);
            list = list.filter((o) => isTruthy(fn({ data: { ...o.props, id: o.id } })));
          } catch (e) {
            return err(400, 'bad_filter', e instanceof Error ? e.message : String(e));
          }
        }
        const total = list.length;
        const offset = Math.max(0, Number(q.get('offset') ?? 0) || 0);
        const limit = Math.min(1000, Math.max(1, Number(q.get('limit') ?? 100) || 100));
        const items = list.slice(offset, offset + limit).map((o) => (fields ? { ...o, props: Object.fromEntries(Object.entries(o.props).filter(([k]) => fields.includes(k))) } : o));
        return { status: 200, body: { items, total, offset, limit } };
      }
      if (req.method === 'GET' && res1 === 'kpis') {
        if (!can(c, 'read:site')) return err(403, 'forbidden', 'Needs scope read:site');
        return {
          status: 200,
          body: this.p.definition.kpis.map((k) => ({ id: k.id, label: k.label, value: this.p.read(k.objectId, k.property), unit: k.unit, plan: typeof k.plan === 'string' ? this.p.read(k.objectId, k.plan) : k.plan })),
        };
      }
      if (req.method === 'GET' && res1 === 'events' && a === 'types') return { status: 200, body: EVENT_TYPES };
      if (req.method === 'POST' && res1 === 'actions' && a) {
        if (!can(c, `act:${a}`)) return err(403, 'forbidden', `Needs scope act:${a}`);
        const params = ((req.body as { params?: Record<string, unknown> } | undefined)?.params ?? {}) as Record<string, unknown>;
        const r = this.p.apply(a, params, `api:${c.id}`);
        return { status: r.ok ? 200 : 409, body: r.ok ? { ok: true, audit: r.audit } : { error: { code: 'action_refused', message: r.message }, audit: r.audit } };
      }
      return err(404, 'not_found', `No route ${req.method} ${url.pathname}`);
    })();
    this.log.push({ at: Date.now(), client, method: req.method, path: req.path, status: res.status, ms: Math.round(performance.now() - t0) });
    if (this.log.length > 60) this.log.shift();
    return res;
  }
}

const apiChannel = (ws: string) => `platform.api.${ws}`;

/** Serve the API to other tabs of this site (the browser demo's stand-in for HTTPS). */
export function startBrowserApiBridge(handler: ApiHandler, workspace: string) {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const ch = new BroadcastChannel(apiChannel(workspace));
  ch.onmessage = async (e: MessageEvent<{ kind: string; id: string; req: ApiRequest }>) => {
    if (e.data?.kind !== 'req') return;
    const res = await handler.handle(e.data.req);
    ch.postMessage({ kind: 'res', id: e.data.id, res });
  };
  return () => ch.close();
}

/** Call the API of a runtime open in another tab. Rejects when none answers. */
export function callBrowserApi(workspace: string, req: ApiRequest, timeoutMs = 4000): Promise<ApiResponse> {
  return new Promise((resolve, reject) => {
    const ch = new BroadcastChannel(apiChannel(workspace));
    const id = Math.random().toString(36).slice(2);
    const t = setTimeout(() => (ch.close(), reject(new Error('No runtime answered. Open Vision in another tab.'))), timeoutMs);
    ch.onmessage = (e: MessageEvent<{ kind: string; id: string; res: ApiResponse }>) => {
      if (e.data?.kind !== 'res' || e.data.id !== id) return;
      clearTimeout(t);
      ch.close();
      resolve(e.data.res);
    };
    ch.postMessage({ kind: 'req', id, req });
  });
}
