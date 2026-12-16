/**
 * PLC health from the agent's OPC UA and Modbus connectors, against the test
 * fixtures (start them first: OPC_PORT=4851 MB_PORT=5030 npx tsx agent/test/fixtures.mts).
 * Run: OPC_PORT=4851 MB_PORT=5030 npx tsx agent/test/health.test.mts
 */
import os from 'node:os';
import path from 'node:path';
import type { Envelope } from '@platform/contracts';
import { modbusConnector } from '../src/connectors/modbus';
import { opcuaConnector, setPkiDir } from '../src/connectors/opcua';

setPkiDir(path.join(os.tmpdir(), 'twin-agent-health-test'));
const OPC = `opc.tcp://localhost:${process.env.OPC_PORT ?? 4851}`;
const MB = Number(process.env.MB_PORT ?? 5030);
let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 500)}` : ''}`);
  if (!cond) failed++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const run = (c: typeof modbusConnector, settings: Record<string, unknown>, ms: number) =>
  new Promise<{ got: Envelope[]; errors: string[] }>((resolve) => {
    const got: Envelope[] = [];
    const errors: string[] = [];
    const h = c.start({ source: { id: 'plc', label: 'PLC', connector: c.manifest.id, settings, streams: [], enabled: true }, settings, emit: (e: Envelope) => got.push(e), error: (m: string) => errors.push(m), recovered: () => {} } as never);
    setTimeout(() => (h.stop(), resolve({ got, errors })), ms);
  });

// OPC UA: health only, no tags.
{
  const s = { endpoint: OPC, security: 'none', tags: '', subject: 'PLC-CR01', health: true, healthSeconds: 1 };
  const t = await opcuaConnector.test!(s, {} as never);
  ok(t.ok && /Running/.test(t.message) && /Test crusher PLC/.test(t.message), 'OPC UA test names the server and its state', t);
  const d = await opcuaConnector.discover!(s, {} as never);
  const hs = d.streams.find((x) => x.id === 'health');
  ok(hs && ['online', 'responseMs', 'serverState', 'clockDriftS', 'serverUptimeS'].every((f) => hs.fields.some((x) => x.path === f)), 'OPC UA discover offers the health stream', d.streams.map((x) => [x.id, x.fields.map((f) => f.path)]));
  ok(/CR01/.test(hs?.description ?? ''), 'and lists the variables to pick tags later');
  const { got } = await run(opcuaConnector, s, 3500);
  const h = got.filter((e) => e.type === 'health');
  ok(h.length >= 2 && h.every((e) => e.subject === 'PLC-CR01' && e.data.online === true && e.data.serverState === 'Running'), 'OPC UA health records arrive, online and running', h.map((e) => e.data));
  ok(typeof h[0]?.data.responseMs === 'number' && typeof h[0]?.data.serverUptimeS === 'number' && Math.abs(Number(h[0]?.data.clockDriftS)) < 5, 'with response time, uptime and clock drift', h[0]?.data);
  const withTags = await run(opcuaConnector, { ...s, tags: 'amps = ns=1;s=CR01.Motor.Current' }, 3000);
  ok(withTags.got.some((e) => e.type === 'tags') && withTags.got.some((e) => e.type === 'health'), 'with tags: values and health both arrive');
}
// OPC UA: a PLC that does not answer.
{
  const s = { endpoint: 'opc.tcp://localhost:4999', security: 'none', tags: '', subject: 'PLC-X', healthSeconds: 1 };
  const t = await opcuaConnector.test!(s, {} as never);
  ok(!t.ok, 'OPC UA test fails for a PLC that does not answer');
  const { got, errors } = await run(opcuaConnector, s, 2500);
  const h = got.filter((e) => e.type === 'health');
  ok(h.length >= 1 && h[0].data.online === false && h[0].data.serverState === 'CommunicationFault' && String(h[0].data.lastError).length > 0, 'an offline PLC still sends health: online false, with the error', h.map((e) => e.data));
  ok(errors.length > 0, 'and the source reports the error');
}
// Modbus: health only, and with registers.
{
  const s = { host: 'localhost', port: MB, unitId: 1, registers: '', subject: 'PMP-01', pollSeconds: 0.5, healthSeconds: 1 };
  const t = await modbusConnector.test!(s, {} as never);
  ok(t.ok && /answers/.test(t.message), 'Modbus test with no registers checks the device answers', t);
  const d = await modbusConnector.discover!(s, {} as never);
  ok(d.streams.length === 1 && d.streams[0].id === 'health', 'Modbus discover: just health without registers', d.streams.map((x) => x.id));
  const { got } = await run(modbusConnector, s, 2600);
  const h = got.filter((e) => e.type === 'health');
  ok(h.length >= 2 && h.length <= 4 && h.every((e) => e.data.online === true && e.subject === 'PMP-01'), 'Modbus health arrives about once a second, online', h.length);
  ok(!got.some((e) => e.type === 'registers'), 'no register records without registers');
  const both = await run(modbusConnector, { ...s, registers: 'level = 40001 : float32' }, 1600);
  ok(both.got.some((e) => e.type === 'registers') && both.got.some((e) => e.type === 'health'), 'with registers: values and health both arrive');
  const quiet = await run(modbusConnector, { ...s, registers: 'level = 40001 : float32', health: false }, 1300);
  ok(!quiet.got.some((e) => e.type === 'health'), 'health switched off sends none');
}
{
  const s = { host: 'localhost', port: 5999, unitId: 1, registers: '', subject: 'PMP-X', pollSeconds: 0.5, healthSeconds: 5 };
  const { got } = await run(modbusConnector, s, 1800);
  const h = got.filter((e) => e.type === 'health');
  ok(h.length === 1 && h[0].data.online === false && Number(h[0].data.consecutiveFailures) >= 1, 'an unreachable Modbus device: one offline record (not one per failed poll)', h.map((e) => e.data));
}
await sleep(200);
console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
