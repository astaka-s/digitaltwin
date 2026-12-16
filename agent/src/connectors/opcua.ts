import path from 'node:path';
import {
  AttributeIds,
  ClientSubscription,
  DataType,
  MessageSecurityMode,
  NodeClass,
  OPCUAClient,
  SecurityPolicy,
  TimestampsToReturn,
  UserTokenType,
  type ClientSession,
  type DataValue,
  type ReferenceDescription,
  type UserIdentityInfo,
} from 'node-opcua-client';
import { OPCUACertificateManager } from 'node-opcua-certificate-manager';
import type { Connector } from '@platform/runtime';
import type { Envelope, StreamDef } from '@platform/contracts';
import { inferFields } from '@platform/runtime';
import { DeviceHealth, errMsg, healthEvery, healthOn, lines, manifest, num, str } from './shared';

/**
 * OPC UA: subscribes to the listed tags and sends one record per change
 * batch (all tags of the source, latest values). The agent's client
 * certificate lives in the data volume (pki/); a server with security on
 * must trust it once (most show it under "rejected certificates").
 */
let certs: OPCUACertificateManager | null = null;
export const setPkiDir = (dir: string) => {
  certs = new OPCUACertificateManager({ rootFolder: path.join(dir, 'pki'), automaticallyAcceptUnknownCertificate: true });
};

function parseTags(text: string, healthOnly = false) {
  const t = lines(text).map(({ field, spec }) => ({ field, nodeId: spec }));
  if (!t.length && !healthOnly) throw new Error('List at least one tag (field = ns=2;s=Some.Tag), or switch on the health report.');
  return t;
}

/** Server_ServerStatus children every OPC UA server has (namespace 0). */
const STATUS = { startTime: 'ns=0;i=2257', currentTime: 'ns=0;i=2258', state: 'ns=0;i=2259', productName: 'ns=0;i=2261', softwareVersion: 'ns=0;i=2264' };
const SERVER_STATES = ['Running', 'Failed', 'NoConfiguration', 'Suspended', 'Shutdown', 'Test', 'CommunicationFault', 'Unknown'];

/** The server's own status: state, clock, uptime, product and version, and how long the read took. */
async function serverStatus(session: ClientSession) {
  const t0 = Date.now();
  const keys = Object.keys(STATUS) as (keyof typeof STATUS)[];
  const dvs = await session.read(keys.map((k) => ({ nodeId: STATUS[k], attributeId: AttributeIds.Value })));
  const ms = Date.now() - t0;
  const v = Object.fromEntries(keys.map((k, i) => [k, dvs[i].statusCode.isGood() ? dvs[i].value?.value : undefined])) as Record<keyof typeof STATUS, unknown>;
  const at = (x: unknown) => (x instanceof Date ? x.getTime() : undefined);
  const now = Date.now();
  return {
    ms,
    data: {
      serverState: typeof v.state === 'number' ? (SERVER_STATES[v.state] ?? String(v.state)) : 'Unknown',
      clockDriftS: at(v.currentTime) !== undefined ? Math.round((at(v.currentTime)! - now) / 100) / 10 : null,
      serverUptimeS: at(v.startTime) !== undefined ? Math.round((now - at(v.startTime)!) / 1000) : null,
      productName: typeof v.productName === 'string' ? v.productName : null,
      softwareVersion: typeof v.softwareVersion === 'string' ? v.softwareVersion : null,
    },
  };
}

export const HEALTH_FIELDS = ['online', 'responseMs', 'errors', 'consecutiveFailures', 'lastError', 'lastGoodAt', 'onlineForS', 'serverState', 'clockDriftS', 'serverUptimeS', 'productName', 'softwareVersion'];

const value = (dv: DataValue): unknown => {
  const v = dv.value?.value;
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint') return Number(v);
  if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && dv.value.dataType === DataType.Int64) return v[0] * 2 ** 32 + v[1];
  if (v instanceof Date) return v.toISOString();
  if (ArrayBuffer.isView(v)) return Array.from(v as unknown as number[]);
  if (typeof v === 'object' && 'text' in v) return (v as { text: string }).text;
  return v;
};

async function open(s: Record<string, unknown>) {
  const endpoint = str(s.endpoint).trim();
  if (!/^opc\.tcp:\/\//i.test(endpoint)) throw new Error('Enter an endpoint like opc.tcp://10.0.0.5:4840');
  const sec = str(s.security, 'sign-encrypt');
  const client = OPCUAClient.create({
    applicationName: 'Twin site agent',
    applicationUri: 'urn:twin:site-agent',
    clientCertificateManager: certs ?? undefined,
    endpointMustExist: false,
    securityMode: sec === 'none' ? MessageSecurityMode.None : sec === 'sign' ? MessageSecurityMode.Sign : MessageSecurityMode.SignAndEncrypt,
    securityPolicy: sec === 'none' ? SecurityPolicy.None : SecurityPolicy.Basic256Sha256,
    connectionStrategy: { maxRetry: 0, initialDelay: 500, maxDelay: 2000 },
    requestedSessionTimeout: 60_000,
    keepSessionAlive: true,
  });
  try {
    await client.connect(endpoint);
  } catch (e) {
    throw new Error(`Could not connect to ${endpoint}: ${errMsg(e)}`);
  }
  const user: UserIdentityInfo = str(s.username) ? { type: UserTokenType.UserName, userName: str(s.username), password: str(s.password) } : { type: UserTokenType.Anonymous };
  let session: ClientSession;
  try {
    session = await client.createSession(user);
  } catch (e) {
    await client.disconnect().catch(() => {});
    throw new Error(`Connected, but the server refused the session: ${errMsg(e)}${sec !== 'none' ? ' (the server may need to trust the agent\'s certificate)' : ''}`);
  }
  return {
    client,
    session,
    close: async () => {
      await session.close().catch(() => {});
      await client.disconnect().catch(() => {});
    },
  };
}

async function readOnce(session: ClientSession, tags: { field: string; nodeId: string }[]) {
  const dvs = await session.read(tags.map((t) => ({ nodeId: t.nodeId, attributeId: AttributeIds.Value })));
  const data: Record<string, unknown> = {};
  const bad: string[] = [];
  dvs.forEach((dv, i) => {
    if (dv.statusCode.isGood()) data[tags[i].field] = value(dv);
    else bad.push(`${tags[i].field} (${dv.statusCode.name})`);
  });
  return { data, bad };
}

/** Variables under Objects, a few levels deep: what "Discover" offers to pick. */
async function browseVariables(session: ClientSession, max = 300) {
  const out: { nodeId: string; name: string; path: string }[] = [];
  const queue: { nodeId: string; path: string; depth: number }[] = [{ nodeId: 'ObjectsFolder', path: '', depth: 0 }];
  while (queue.length && out.length < max) {
    const n = queue.shift()!;
    const r = await session.browse({ nodeId: n.nodeId, browseDirection: 0, referenceTypeId: 'HierarchicalReferences', includeSubtypes: true, nodeClassMask: 0, resultMask: 63 });
    for (const ref of (r.references ?? []) as ReferenceDescription[]) {
      const name = ref.browseName.name ?? '';
      if (ref.nodeId.namespace === 0 && name === 'Server') continue;
      const p = n.path ? `${n.path}.${name}` : name;
      if (ref.nodeClass === NodeClass.Variable) out.push({ nodeId: ref.nodeId.toString(), name, path: p });
      if ((ref.nodeClass === NodeClass.Object || ref.nodeClass === NodeClass.Variable) && n.depth < 5) queue.push({ nodeId: ref.nodeId.toString(), path: p, depth: n.depth + 1 });
    }
  }
  return out;
}

const fieldName = (p: string) => p.split('.').slice(-2).join('_').replace(/[^\w]+/g, '_').replace(/^_|_$/g, '') || 'value';

export const opcuaConnector: Connector = {
  manifest: manifest('opcua'),
  start(ctx) {
    const s = ctx.settings;
    const tags = parseTags(str(s.tags), healthOn(s));
    const subject = str(s.subject) || undefined;
    const sampling = Math.max(100, num(s.samplingMs, 1000));
    const health = new DeviceHealth();
    const every = healthEvery(s);
    let status: Record<string, unknown> = { serverState: 'Unknown', clockDriftS: null, serverUptimeS: null, productName: null, softwareVersion: null };
    const report = (force = false) => {
      if (stopped || !healthOn(s)) return;
      if (force || health.due(every)) ctx.emit({ source: ctx.source.id, type: 'health', subject, time: Date.now(), data: health.record(status) });
    };
    let stopped = false;
    let conn: Awaited<ReturnType<typeof open>> | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const latest: Record<string, unknown> = {};
    let dirty = false;
    // Changes within one sampling interval go out as one record.
    const flush = setInterval(() => {
      if (!dirty || stopped) return;
      dirty = false;
      ctx.emit({ source: ctx.source.id, type: 'tags', subject, time: Date.now(), data: { ...latest } });
    }, sampling);
    const fail = (e: unknown) => {
      if (stopped) return;
      ctx.error(errMsg(e));
      if (health.online || health.consecutiveFailures === 0) {
        health.fail(e);
        status = { ...status, serverState: 'CommunicationFault' };
        report();
      } else health.fail(e);
      const c = conn;
      conn = null;
      void c?.close();
      retry ??= setTimeout(() => {
        retry = null;
        void go();
      }, 10_000);
    };
    const go = async () => {
      try {
        conn = await open(s);
        if (stopped) return void conn.close();
        conn.client.on('connection_lost', () => fail(new Error('Connection to the OPC UA server lost.')));
        const sub = ClientSubscription.create(conn.session, { requestedPublishingInterval: sampling, requestedLifetimeCount: 600, requestedMaxKeepAliveCount: 20, publishingEnabled: true, priority: 10 });
        sub.on('error', fail);
        const st = await serverStatus(conn.session);
        status = st.data;
        health.ok(st.ms);
        report();
        if (!tags.length) return ctx.recovered();
        const group = await sub.monitorItems(
          tags.map((t) => ({ nodeId: t.nodeId, attributeId: AttributeIds.Value })),
          { samplingInterval: sampling, discardOldest: true, queueSize: 1 },
          TimestampsToReturn.Both,
        );
        group.on('changed', (item, dv) => {
          const i = group.monitoredItems.indexOf(item);
          if (i < 0 || !dv.statusCode.isGood()) return;
          latest[tags[i].field] = value(dv);
          dirty = true;
        });
        ctx.recovered();
      } catch (e) {
        fail(e);
      }
    };
    // Health: the server's status, read every healthSeconds while connected.
    const beat = setInterval(async () => {
      if (stopped || !healthOn(s)) return;
      const c = conn;
      if (!c) return report();
      try {
        const st = await serverStatus(c.session);
        status = st.data;
        health.ok(st.ms);
        report(true);
      } catch (e) {
        fail(e);
      }
    }, every);
    void go();
    return {
      stop() {
        stopped = true;
        clearInterval(beat);
        clearInterval(flush);
        if (retry) clearTimeout(retry);
        void conn?.close();
      },
    };
  },
  async test(s) {
    const t0 = Date.now();
    let c: Awaited<ReturnType<typeof open>> | null = null;
    try {
      c = await open(s);
      const ms = Date.now() - t0;
      const tagText = str(s.tags).trim();
      if (!tagText) {
        const st = await serverStatus(c.session);
        const who = [st.data.productName, st.data.softwareVersion].filter(Boolean).join(' ');
        return { ok: true, latencyMs: ms, message: `Connected in ${ms} ms${who ? ` to ${who}` : ''} · server ${st.data.serverState}${st.data.clockDriftS !== null ? `, clock ${st.data.clockDriftS} s off` : ''}.${healthOn(s) ? ' Health is reported; ' : ' '}Discover lists the tags.` };
      }
      const { data, bad } = await readOnce(c.session, parseTags(tagText));
      const show = Object.entries(data).slice(0, 4).map(([k, v]) => `${k} ${v}`).join(', ');
      if (bad.length) return { ok: false, latencyMs: ms, message: `Connected, but these tags could not be read: ${bad.join(', ')}` };
      return { ok: true, latencyMs: ms, message: `Connected in ${ms} ms · ${Object.keys(data).length} tag${Object.keys(data).length === 1 ? '' : 's'} read: ${show}` };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    } finally {
      await c?.close();
    }
  },
  async discover(s) {
    const c = await open(s);
    try {
      const tagText = str(s.tags).trim();
      const subject = str(s.subject) || undefined;
      const healthStream = async () => {
        const st = await serverStatus(c.session);
        const h = new DeviceHealth();
        h.ok(st.ms);
        const data = h.record(st.data);
        return {
          stream: { id: 'health', label: 'PLC health', description: 'Whether the server answers, how fast, its state, clock and uptime.', rateHz: 1000 / healthEvery(s), fields: inferFields([{ ...data, lastGoodAt: new Date().toISOString(), clockDriftS: 0.1, serverUptimeS: 1, productName: '', softwareVersion: '' }]) },
          sample: { source: 'preview', type: 'health', subject, time: Date.now(), data },
        };
      };
      if (tagText || healthOn(s)) {
        const streams: StreamDef[] = [];
        const samples: Envelope[] = [];
        if (tagText) {
          const { data } = await readOnce(c.session, parseTags(tagText));
          streams.push({ id: 'tags', label: 'Tags', rateHz: 1000 / Math.max(100, num(s.samplingMs, 1000)), fields: inferFields([data]) });
          samples.push({ source: 'preview', type: 'tags', subject, time: Date.now(), data });
        }
        if (healthOn(s)) {
          const h = await healthStream();
          streams.push(h.stream);
          samples.push(h.sample);
        }
        if (tagText) return { streams, samples };
        // Health only so far: also list the variables, to pick tags later.
        const vars = await browseVariables(c.session, 300);
        streams[0].description += ` Found ${vars.length} variable${vars.length === 1 ? '' : 's'}; to read some, add lines to Tags:\n${vars.map((v) => `${fieldName(v.path)} = ${v.nodeId}`).join('\n')}`;
        return { streams, samples };
      }
      // No tags yet: list the variables, as the lines to paste into Tags.
      const vars = await browseVariables(c.session);
      const sample = vars.slice(0, 50);
      const { data } = await readOnce(c.session, sample.map((v) => ({ field: fieldName(v.path), nodeId: v.nodeId })));
      return {
        streams: [
          {
            id: 'tags',
            label: 'Tags',
            description: `Found ${vars.length} variable${vars.length === 1 ? '' : 's'}. Paste the lines you need into Tags:\n${vars.map((v) => `${fieldName(v.path)} = ${v.nodeId}`).join('\n')}`,
            fields: inferFields([data]),
          },
        ],
        samples: [{ source: 'preview', type: 'tags', time: Date.now(), data }],
      };
    } finally {
      await c.close();
    }
  },
};
