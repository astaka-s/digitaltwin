/**
 * Simulated Teltonika routers answering the MQTT publisher's requests, for
 * trying router health in the Studio without hardware.
 *
 *   npm run demo:routers            (public test broker, wss for the browser)
 *   npm run demo:routers -- --broker mqtt://localhost:1883 --prefix router
 *
 * Three routers on CCTV poles and a truck. One has a weak signal, one runs
 * hot in the afternoon sun, and the truck's drops off now and then (the
 * truck drives out of coverage). Requests come on <prefix>/get, answers go
 * to <prefix>/<serial>/<parameter> (and <prefix>/id for "id").
 *
 * The public broker is readable by anyone: only these dummy values go there.
 * The prefix starts with a random name kept in
 * ~/.config/oculus-twin/demo-mqtt-prefix (shared with demo:stockpile).
 */
import { pathToFileURL } from 'node:url';
import mqtt from 'mqtt';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface SimRouter {
  serial: string;
  name: string;
  signal: number;
  temperature: number;
  operator: string;
  connection: string;
  wan: string;
  /** Drops off now and then. */
  flaky?: boolean;
}

export const SIM_ROUTERS: SimRouter[] = [
  { serial: '1110000001', name: 'CP-01 router', signal: -71, temperature: 41.5, operator: 'Telkomsel', connection: '4G (LTE)', wan: '10.64.12.7' },
  { serial: '1110000002', name: 'CP-02 router', signal: -108, temperature: 47.2, operator: 'Telkomsel', connection: '3G (WCDMA)', wan: '10.64.12.9' },
  { serial: '1110000003', name: 'HT-04 router', signal: -83, temperature: 52.8, operator: 'XL Axiata', connection: '4G (LTE)', wan: '10.64.13.2', flaky: true },
];

/** Answers requests on `client` for `routers`, as the router firmware does. */
export function answerRequests(client: mqtt.MqttClient, prefix: string, routers: SimRouter[] = SIM_ROUTERS, now = () => Date.now()) {
  const start = now();
  client.subscribe(`${prefix}/get`);
  client.on('message', (topic, buf) => {
    if (topic !== `${prefix}/get`) return;
    const param = buf.toString().trim();
    const t = (now() - start) / 1000;
    for (const r of routers) {
      // The truck is out of coverage for 2 minutes in every 6.
      if (r.flaky && Math.floor(t / 120) % 3 === 2) continue;
      const wobble = Math.sin(t / 60 + Number(r.serial.slice(-1)));
      const values: Record<string, string> = {
        id: r.serial,
        signal: String(Math.round(r.signal + wobble * 3)),
        // Firmware answers in tenths of a degree.
        temperature: String(Math.round((r.temperature + wobble * 2) * 10)),
        operator: r.operator,
        network: 'Registered (home)',
        connection: r.connection,
        wan: r.wan,
        uptime: String(Math.round(86_400 * 3 + t)),
        name: r.name,
      };
      if (!(param in values)) continue;
      client.publish(param === 'id' ? `${prefix}/id` : `${prefix}/${r.serial}/${param}`, values[param]);
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name: string, fallback?: string) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
  };
  const broker = arg('broker', 'wss://broker.hivemq.com:8884/mqtt')!;
  const prefix =
    arg('prefix') ??
    (() => {
      const dir = join(homedir(), '.config', 'oculus-twin');
      const file = join(dir, 'demo-mqtt-prefix');
      if (existsSync(file)) return `${readFileSync(file, 'utf8').trim()}/router`;
      const p = `twin-demo-${randomBytes(3).toString('hex')}`;
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, p);
      return `${p}/router`;
    })();
  const client = mqtt.connect(broker, { clientId: `twin-routers-${randomBytes(3).toString('hex')}` });
  client.on('connect', () => {
    answerRequests(client, prefix);
    console.log(`Simulated routers answering on ${broker}\n  Broker URL:   ${broker}\n  Topic prefix: ${prefix}\n  Serials:      ${SIM_ROUTERS.map((r) => `${r.serial} (${r.name})`).join(', ')}\nStop with Ctrl+C.`);
  });
  client.on('error', (e) => console.error(`Broker: ${e.message}`));
}
