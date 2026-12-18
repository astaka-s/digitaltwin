import type { Envelope, StreamDef } from '@platform/contracts';
import type { Connector } from '@platform/runtime';
import { inferFields } from '@platform/runtime';
import { envelope, errMsg, num, recordSettings, slug, str } from './common';

/**
 * MQTT over WebSocket: sensor gateways, IoT platforms, fleet telematics
 * brokers. Each topic filter is a stream. The object id comes from a topic
 * level (site/fleet/HT-01/gps → level 3) or a field in the message.
 */
type Client = import('mqtt').MqttClient;

const filters = (s: Record<string, unknown>) =>
  str(s.topics)
    .split(/[,\n]/)
    .map((t) => t.trim())
    .filter(Boolean);

function matches(filter: string, topic: string) {
  const f = filter.split('/');
  const t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}

function parse(buf: Uint8Array): unknown {
  const text = new TextDecoder().decode(buf);
  try {
    return JSON.parse(text);
  } catch {
    const n = Number(text);
    return { value: text.trim() !== '' && Number.isFinite(n) ? n : text };
  }
}

export async function connect(s: Record<string, unknown>, timeoutMs = 8000): Promise<Client> {
  const url = str(s.url).trim();
  // Browsers can only use MQTT over WebSocket; an on-site agent can also use plain MQTT (mqtt://, mqtts://).
  const agent = typeof window === 'undefined';
  if (!(agent ? /^(wss?|mqtts?):\/\//i : /^wss?:\/\//i).test(url)) throw new Error(agent ? 'Enter a broker URL starting with mqtt://, mqtts://, ws:// or wss://' : 'Enter a WebSocket URL starting with wss:// (or ws:// on a local network)');
  const mqtt = await import('mqtt');
  return new Promise((resolve, reject) => {
    const c = mqtt.connect(url, {
      username: str(s.username) || undefined,
      password: str(s.password) || undefined,
      clientId: `twin-${Math.random().toString(36).slice(2, 10)}`,
      connectTimeout: timeoutMs,
      reconnectPeriod: 0,
    });
    const t = setTimeout(() => (c.end(true), reject(new Error('The broker did not answer in time'))), timeoutMs);
    c.once('connect', () => (clearTimeout(t), resolve(c)));
    c.once('error', (e) => (clearTimeout(t), c.end(true), reject(new Error(`Broker refused the connection: ${errMsg(e)}`))));
  });
}

function toEnvelope(sourceId: string, s: Record<string, unknown>, topic: string, payload: unknown): Envelope | null {
  const f = filters(s).find((x) => matches(x, topic));
  if (!f) return null;
  const e = envelope(sourceId, slug(f), payload, s);
  const level = num(s.subjectTopicLevel, 0);
  if (level > 0) e.subject = topic.split('/')[level - 1] ?? e.subject;
  e.data = { ...e.data, _topic: topic };
  return e;
}

export const mqttConnector: Connector = {
  manifest: {
    id: 'mqtt',
    label: 'MQTT broker',
    version: '1.0.0',
    icon: 'wave',
    protocol: 'MQTT 3.1.1 / 5 over WebSocket',
    category: 'sensors',
    description: 'Subscribe to topics on a broker: sensor gateways, IoT platforms, telematics. Messages in JSON or plain values.',
    settingsSchema: {
      type: 'object',
      required: ['url', 'topics'],
      properties: {
        url: { type: 'string', title: 'Broker URL', description: 'WebSocket address, e.g. wss://broker.example.com:8884/mqtt' },
        username: { type: 'string', title: 'Username' },
        password: { type: 'string', title: 'Password', format: 'secret' },
        topics: { type: 'string', title: 'Topics', description: 'One or more, separated by commas. + matches one level, # the rest: site/fleet/+/gps', 'x-multiline': true },
        subjectTopicLevel: { type: 'number', title: 'Object id from topic level', description: 'e.g. 3 for site/fleet/HT-01/gps. 0: use the object id field instead.', default: 0, minimum: 0 },
        ...recordSettings,
      },
    },
    capabilities: ['test', 'discover', 'preview', 'stream'],
    runsOn: ['browser', 'cloud', 'agent'],
  },
  start(ctx) {
    const s = ctx.settings;
    let client: Client | null = null;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const open = async () => {
      try {
        const c = await connect(s);
        if (stopped) return void c.end(true);
        client = c;
        ctx.recovered();
        c.subscribe(filters(s), (err) => err && ctx.error(`Subscribe failed: ${err.message}`));
        c.on('message', (topic, buf) => {
          const e = toEnvelope(ctx.source.id, s, topic, parse(buf));
          if (e) ctx.emit(e);
        });
        c.on('close', () => {
          if (stopped) return;
          ctx.error('Connection to the broker closed; retrying');
          retry = setTimeout(open, 5000);
        });
      } catch (e) {
        if (stopped) return;
        ctx.error(errMsg(e));
        retry = setTimeout(open, 10_000);
      }
    };
    void open();
    return {
      stop() {
        stopped = true;
        clearTimeout(retry);
        client?.end(true);
      },
    };
  },
  async test(s) {
    const t0 = performance.now();
    try {
      const c = await connect(s);
      c.end(true);
      const ms = Math.round(performance.now() - t0);
      return { ok: true, latencyMs: ms, message: `Connected to the broker in ${ms} ms` };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    }
  },
  async discover(s) {
    const c = await connect(s);
    const got: Envelope[] = [];
    await new Promise<void>((resolve) => {
      const done = setTimeout(resolve, 6000);
      c.subscribe(filters(s));
      c.on('message', (topic, buf) => {
        const e = toEnvelope('preview', s, topic, parse(buf));
        if (e) got.push(e);
        if (got.length >= 60) (clearTimeout(done), resolve());
      });
    });
    c.end(true);
    const streams: StreamDef[] = filters(s).map((f) => {
      const recs = got.filter((e) => e.type === slug(f)).map((e) => e.data);
      return { id: slug(f), label: f, fields: inferFields(recs).filter((x) => x.path !== '_topic'), description: recs.length ? `${recs.length} messages in 6 s` : 'No messages in 6 s' };
    });
    return { streams, samples: got.slice(0, 20) };
  },
};
