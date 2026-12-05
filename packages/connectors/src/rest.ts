import type { Connector } from '@platform/runtime';
import { inferFields } from '@platform/runtime';
import { envelope, errMsg, num, recordSettings, recordsAt, str } from './common';

/**
 * REST / HTTP polling: reads a JSON endpoint every N seconds. Works for fleet
 * management systems, video-analytics result APIs, weather services, LIMS and
 * most vendor clouds. In the browser the API must allow cross-origin requests;
 * on a server runtime or agent that limit does not apply.
 */
function headers(s: Record<string, unknown>): Record<string, string> {
  const h: Record<string, string> = { Accept: 'application/json' };
  const auth = str(s.auth, 'none');
  if (auth === 'bearer' && s.token) h.Authorization = `Bearer ${str(s.token)}`;
  if (auth === 'api-key' && s.apiKey) h[str(s.apiKeyHeader, 'X-API-Key')] = str(s.apiKey);
  if (auth === 'basic' && s.username) h.Authorization = `Basic ${btoa(`${str(s.username)}:${str(s.password)}`)}`;
  return h;
}

async function fetchRecords(s: Record<string, unknown>) {
  const url = str(s.url).trim();
  if (!/^https?:\/\//i.test(url)) throw new Error('Enter a URL starting with https:// or http://');
  const t0 = performance.now();
  let res: Response;
  try {
    res = await fetch(url, { headers: headers(s), cache: 'no-store' });
  } catch (e) {
    throw new Error(`Could not reach the API (${errMsg(e)}). Check the URL, and that it allows requests from this site (CORS).`);
  }
  const ms = Math.round(performance.now() - t0);
  if (!res.ok) throw new Error(`The API answered ${res.status} ${res.statusText}${res.status === 401 || res.status === 403 ? ': check the credentials' : ''}`);
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new Error('The answer is not JSON');
  }
  return { records: recordsAt(json, str(s.recordsPath)), ms, status: res.status };
}

export const restConnector: Connector = {
  manifest: {
    id: 'rest',
    label: 'REST API',
    version: '1.0.0',
    icon: 'globe',
    protocol: 'HTTP / JSON',
    category: 'api',
    description: 'Poll a JSON endpoint: fleet systems, video-analytics results, weather, lab systems, vendor clouds.',
    settingsSchema: {
      type: 'object',
      required: ['url'],
      properties: {
        url: { type: 'string', title: 'URL', format: 'uri', description: 'The endpoint that returns the data, e.g. https://fleet.example.com/api/v1/positions' },
        auth: {
          type: 'string',
          title: 'Sign-in',
          enum: ['none', 'bearer', 'api-key', 'basic'],
          'x-labels': ['None', 'Bearer token', 'API key header', 'Username and password'],
          default: 'none',
        },
        token: { type: 'string', title: 'Token', format: 'secret', 'x-when': { auth: 'bearer' } },
        apiKeyHeader: { type: 'string', title: 'Header name', default: 'X-API-Key', 'x-when': { auth: 'api-key' } },
        apiKey: { type: 'string', title: 'API key', format: 'secret', 'x-when': { auth: 'api-key' } },
        username: { type: 'string', title: 'Username', 'x-when': { auth: 'basic' } },
        password: { type: 'string', title: 'Password', format: 'secret', 'x-when': { auth: 'basic' } },
        recordsPath: { type: 'string', title: 'Records at', description: 'Where the list is in the answer, e.g. data.vehicles. Empty: the whole answer.' },
        ...recordSettings,
        pollSeconds: { type: 'number', title: 'Check every (seconds)', default: 10, minimum: 1 },
        stream: { type: 'string', title: 'Stream name', default: 'records', 'x-advanced': true },
      },
    },
    capabilities: ['test', 'discover', 'preview', 'read'],
    runsOn: ['browser', 'cloud', 'agent'],
  },
  start(ctx) {
    const s = ctx.settings;
    const stream = str(s.stream, 'records') || 'records';
    let busy = false;
    let stopped = false;
    const poll = async () => {
      if (busy || stopped) return;
      busy = true;
      try {
        const { records } = await fetchRecords(s);
        if (stopped) return;
        for (const r of records) ctx.emit(envelope(ctx.source.id, stream, r, s));
        ctx.recovered();
      } catch (e) {
        if (!stopped) ctx.error(errMsg(e));
      } finally {
        busy = false;
      }
    };
    void poll();
    const id = setInterval(poll, Math.max(1, num(s.pollSeconds, 10)) * 1000);
    return {
      stop() {
        stopped = true;
        clearInterval(id);
      },
    };
  },
  async test(s) {
    try {
      const { records, ms, status } = await fetchRecords(s);
      return { ok: true, latencyMs: ms, message: `Connected (${status}) in ${ms} ms · ${records.length} record${records.length === 1 ? '' : 's'}` };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    }
  },
  async discover(s) {
    const { records } = await fetchRecords(s);
    const stream = str(s.stream, 'records') || 'records';
    return {
      streams: [{ id: stream, label: 'Records', rateHz: 1 / Math.max(1, num(s.pollSeconds, 10)), fields: inferFields(records) }],
      samples: records.slice(0, 20).map((r) => envelope('preview', stream, r, s)),
    };
  },
};
