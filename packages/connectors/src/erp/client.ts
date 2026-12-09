import { isSecretRef, type ErpRequest, type ErpResponse, type ErpSystemDef } from '@platform/contracts';
import { sandboxFor } from './sandbox';

/**
 * Calls an ERP or maintenance system the same way from the browser, a server
 * or an on-site agent: base URL, sign-in (basic, bearer, API key, OAuth2
 * client credentials), sap-client, JSON, and SAP's CSRF token for changes.
 * sandbox:// addresses go to the demo sandbox in this process.
 */
type Secret = (name: string) => string | undefined;

const node = typeof window === 'undefined';
const tokens = new Map<string, { token: string; until: number }>();
const csrf = new Map<string, { token: string; cookie?: string }>();

const val = (v: unknown, secret: Secret) => (isSecretRef(v) ? secret(v.secret) : typeof v === 'string' ? v : undefined);

export function joinUrl(sys: ErpSystemDef, path: string) {
  const base = sys.baseUrl.trim().replace(/\/+$/, '');
  // Next-page links come back absolute.
  const url = new URL(/^(https?|sandbox):\/\//i.test(path) ? path : `${base}${path.startsWith('/') ? '' : '/'}${path}`);
  if (sys.kind === 'sap-s4' && sys.sapClient && !url.searchParams.has('sap-client')) url.searchParams.set('sap-client', sys.sapClient);
  return url.toString();
}

async function authHeaders(sys: ErpSystemDef, secret: Secret): Promise<Record<string, string>> {
  const a = sys.auth ?? { kind: 'none' };
  if (a.kind === 'basic') return { Authorization: `Basic ${btoa(`${a.username ?? ''}:${val(a.password, secret) ?? ''}`)}` };
  if (a.kind === 'bearer') return { Authorization: `Bearer ${val(a.token, secret) ?? ''}` };
  if (a.kind === 'api-key') return { [a.apiKeyHeader || 'apikey']: val(a.apiKey, secret) ?? '' };
  if (a.kind === 'oauth2') {
    const k = `${sys.id}|${a.tokenUrl}|${a.clientId}`;
    const t = tokens.get(k);
    if (t && t.until > Date.now() + 30_000) return { Authorization: `Bearer ${t.token}` };
    if (!a.tokenUrl) throw new Error('OAuth2 needs a token URL.');
    const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: a.clientId ?? '', client_secret: val(a.clientSecret, secret) ?? '', ...(a.scope ? { scope: a.scope } : {}) });
    const r = await fetch(a.tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body });
    if (!r.ok) throw new Error(`The token service answered ${r.status}: check the client id and secret.`);
    const j = (await r.json()) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new Error('The token service gave no access_token.');
    tokens.set(k, { token: j.access_token, until: Date.now() + (j.expires_in ?? 600) * 1000 });
    return { Authorization: `Bearer ${j.access_token}` };
  }
  return {};
}

/** One HTTP call; the sandbox answers sandbox:// addresses. */
async function call(url: string, init: { method: string; headers: Record<string, string>; body?: string }) {
  if (url.startsWith('sandbox://')) return sandboxFor(url).handle(init.method, url, init.headers, init.body);
  const r = await fetch(url, { ...init, ...(node ? {} : { credentials: 'include' as const }), cache: 'no-store' });
  const text = await r.text();
  const headers: Record<string, string> = {};
  r.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
  // Node can read Set-Cookie (SAP ties the CSRF token to its session cookie).
  const setCookie = (r.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.();
  if (setCookie?.length) headers['set-cookie'] = setCookie.map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, headers, text };
}

const parse = (text: string) => {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(0, 2000);
  }
};

/** A readable reason from an ERP's error body (SAP, Maximo or plain). */
export function erpError(body: unknown, status: number): string {
  const b = body as Record<string, any> | null;
  const msg = b?.error?.message?.value ?? b?.error?.message ?? b?.Error?.message ?? b?.message ?? (typeof body === 'string' ? body.slice(0, 200) : '');
  const hint = status === 401 ? 'check the user and password' : status === 403 ? 'the user lacks the permission (or the CSRF token was refused)' : status === 404 ? 'check the address and service name' : '';
  return [`${status}`, typeof msg === 'string' ? msg : JSON.stringify(msg), hint].filter(Boolean).join(': ');
}

export async function erpFetch(sys: ErpSystemDef, req: ErpRequest, secret: Secret): Promise<ErpResponse> {
  const t0 = Date.now();
  const url = joinUrl(sys, req.path);
  try {
    const headers: Record<string, string> = { Accept: 'application/json', ...(await authHeaders(sys, secret)), ...(req.headers ?? {}) };
    if (req.body !== undefined) headers['Content-Type'] = 'application/json';
    if (req.idempotencyKey && sys.kind !== 'sap-s4') headers['Idempotency-Key'] = req.idempotencyKey;
    const sapLike = sys.kind === 'sap-s4' || (sys.kind === 'sandbox' && url.includes('/sap/'));
    if (req.method !== 'GET' && sapLike) {
      // SAP refuses changes without a CSRF token fetched in the same session.
      const service = url.replace(/(\/sap\/opu\/odata\/sap\/[^/]+\/).*$/, '$1');
      let c = csrf.get(service);
      if (!c) {
        const r = await call(service, { method: 'GET', headers: { ...headers, 'x-csrf-token': 'Fetch' } });
        const token = r.headers['x-csrf-token'];
        if (!token) throw new Error(`No CSRF token from ${service} (${r.status})`);
        csrf.set(service, (c = { token, cookie: r.headers['set-cookie'] }));
      }
      headers['x-csrf-token'] = c.token;
      if (c.cookie && node) headers.Cookie = c.cookie;
    }
    let r = await call(url, { method: req.method, headers, body: req.body === undefined ? undefined : JSON.stringify(req.body) });
    if (r.status === 403 && sapLike && r.headers['x-csrf-token']?.toLowerCase() === 'required') {
      // The session expired: fetch a new token once and try again.
      csrf.delete(url.replace(/(\/sap\/opu\/odata\/sap\/[^/]+\/).*$/, '$1'));
      return erpFetch(sys, req, secret);
    }
    const body = parse(r.text);
    const ok = r.status >= 200 && r.status < 300;
    return { status: r.status, ok, body, ms: Date.now() - t0, error: ok ? undefined : erpError(body, r.status) };
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    return { status: 0, ok: false, body: null, ms: Date.now() - t0, error: node ? `Could not reach ${url}: ${m}` : `Could not reach ${url} (${m}). From a browser the ERP must allow cross-origin requests; otherwise call it through an on-site agent.` };
  }
}

/** Records in a list answer: OData v2 (d.results), v4 (value), Maximo (member), or a plain array. */
export function listOf(body: unknown): Record<string, unknown>[] {
  const b = body as any;
  const v = b?.d?.results ?? b?.value ?? b?.member ?? b?.rdfs_member ?? (Array.isArray(b) ? b : b?.d ? [b.d] : []);
  return Array.isArray(v) ? v : [];
}

/** The next page's address, if any: OData v2 __next, v4 @odata.nextLink, Maximo responseInfo.nextPage. */
export function nextOf(body: unknown): string | null {
  const b = body as any;
  return b?.d?.__next ?? b?.['@odata.nextLink'] ?? b?.responseInfo?.nextPage?.href ?? null;
}

/** SAP OData v2 dates (/Date(1700000000000)/, /Date(…+0000)/) as ISO text; other values unchanged. */
export function cleanRecord(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    if (k === '__metadata' || k.startsWith('to_') || k === 'href' || k === '_rowstamp' || k.startsWith('@odata')) continue;
    if (typeof v === 'string') {
      const m = v.match(/^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/);
      out[k] = m ? new Date(Number(m[1])).toISOString() : v;
    } else out[k] = v;
  }
  return out;
}
