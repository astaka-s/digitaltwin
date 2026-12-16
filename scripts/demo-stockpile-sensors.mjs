#!/usr/bin/env node
/**
 * Dummy temperature probes in a coal stockpile, published over MQTT, for
 * trying the MQTT source in Studio.
 *
 *   npm run demo:stockpile            (or: node scripts/demo-stockpile-sensors.mjs)
 *
 * Six probes in two stockpiles send a reading every 2 s. One probe in the
 * North stockpile slowly heats up (a self-heating hot spot), passes 60 °C and
 * 80 °C, then "cools" after the pile is turned, so alert rules have something
 * to catch.
 *
 * The default broker is a free public test broker: anyone can read what is
 * sent there, so only dummy data goes to it. The topic starts with a random
 * name kept in ~/.config/oculus-twin/demo-mqtt-prefix, so it stays the same
 * between runs and does not collide with other people's tests.
 *
 * Options: --broker <wss://…|mqtt://…>   --prefix <name>   --every <seconds>
 */
import mqtt from 'mqtt';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const BROKER = arg('broker', 'wss://broker.hivemq.com:8884/mqtt');
const EVERY = Number(arg('every', '2')) * 1000;

function prefix() {
  const given = arg('prefix');
  if (given) return given;
  const dir = join(homedir(), '.config', 'oculus-twin');
  const file = join(dir, 'demo-mqtt-prefix');
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  const p = `twin-demo-${randomBytes(3).toString('hex')}`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, p + '\n');
  return p;
}
const PREFIX = prefix();

/** Probes: where they sit and their normal temperature. */
const PROBES = [
  { id: 'SP-N-T01', stockpile: 'North Stockpile', depthM: 1.5, base: 34 },
  { id: 'SP-N-T02', stockpile: 'North Stockpile', depthM: 3.0, base: 38, hotspot: true },
  { id: 'SP-N-T03', stockpile: 'North Stockpile', depthM: 4.5, base: 41 },
  { id: 'SP-R-T01', stockpile: 'ROM Stockpile', depthM: 1.5, base: 32 },
  { id: 'SP-R-T02', stockpile: 'ROM Stockpile', depthM: 3.0, base: 36 },
  { id: 'SP-R-T03', stockpile: 'ROM Stockpile', depthM: 4.5, base: 39 },
].map((p) => ({ ...p, battery: 100 - Math.random() * 15, heat: 0 }));

const topicOf = (p) => `${PREFIX}/stockpile/${p.id}/telemetry`;
const ambient = () => {
  // Day/night swing, hottest around 14:00 site time.
  const h = new Date().getUTCHours() + 8;
  return 29 + 4 * Math.sin(((h - 8) / 24) * 2 * Math.PI);
};

function reading(p) {
  if (p.hotspot) {
    // Climbs about 1 °C every 4 readings to +50 °C, then the pile is turned and it drops back.
    p.heat = p.heat >= 50 ? 0 : p.heat + 0.25 + Math.random() * 0.1;
  }
  p.battery = Math.max(5, p.battery - 0.002);
  const tempC = p.base + (ambient() - 29) * (1 / p.depthM) + p.heat + (Math.random() - 0.5) * 0.6;
  return {
    sensorId: p.id,
    stockpile: p.stockpile,
    depthM: p.depthM,
    tempC: Math.round(tempC * 10) / 10,
    ambientC: Math.round(ambient() * 10) / 10,
    batteryPct: Math.round(p.battery),
    ts: new Date().toISOString(),
  };
}

console.log(`Connecting to ${BROKER} …`);
const client = mqtt.connect(BROKER, { clientId: `${PREFIX}-sim-${randomBytes(2).toString('hex')}`, reconnectPeriod: 3000 });

client.on('connect', () => {
  console.log('\nConnected. Use these in Studio (New object → IoT & telemetry → Sensor or gateway on MQTT):\n');
  console.log(`  Broker URL                  wss://broker.hivemq.com:8884/mqtt`);
  console.log(`  Topics                      ${PREFIX}/stockpile/+/telemetry`);
  console.log(`  Object id from topic level  3`);
  console.log(`\nSending ${PROBES.length} probes every ${EVERY / 1000} s. Ctrl+C to stop.\n`);
});
client.on('error', (e) => console.error('Broker error:', e.message));

let n = 0;
setInterval(() => {
  if (!client.connected) return;
  const rows = PROBES.map((p) => {
    const r = reading(p);
    client.publish(topicOf(p), JSON.stringify(r), { qos: 0, retain: true });
    return r;
  });
  if (n++ % 5 === 0) console.log(new Date().toLocaleTimeString(), rows.map((r) => `${r.sensorId} ${r.tempC}°C`).join('  '));
}, EVERY);

process.on('SIGINT', () => {
  console.log('\nStopped.');
  client.end(false, () => process.exit(0));
});
