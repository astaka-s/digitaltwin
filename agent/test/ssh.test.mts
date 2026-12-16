/**
 * The Linux server (SSH) reader: parsing what the server prints, and the
 * plain-words errors. With SSH_TEST_HOST set (e.g. a local sshd container), it
 * also signs in for real: SSH_TEST_HOST=127.0.0.1 SSH_TEST_PORT=2222
 * SSH_TEST_USER=twinmon SSH_TEST_KEY=/path/key npx tsx agent/test/ssh.test.mts
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { explainSshError, parseHostReport, runRemote, sshConnector } from '../src/connectors/ssh';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 500)}` : ''}`);
  if (!cond) failed++;
};
const S = '@@twin@@';
const sample = [
  'cpu  1000 0 500 8000 500 0 0 0 0 0',
  'cpu  1150 0 550 8250 550 0 0 0 0 0',
  S,
  'MemTotal:        8000000 kB\nMemFree:          500000 kB\nMemAvailable:    2000000 kB\nBuffers:          100000 kB\nCached:          1000000 kB\nSwapTotal:       2000000 kB\nSwapFree:        1500000 kB',
  S,
  '0.52 0.40 0.31 1/234 5678',
  S,
  '93600.12 180000.00',
  S,
  '4',
  S,
  'Filesystem     1024-blocks     Used Available Capacity Mounted on\n/dev/sda1         102400000 61440000  35840000      64% /\n/dev/sdb1         209715200 199229440 10485760      96% /var/lib/data\n/dev/loop0            65536    65536         0     100% /snap/core/1',
  S,
  'web-01',
  S,
  'Ubuntu 24.04.1 LTS',
].join('\n');

{
  const r = parseHostReport(sample);
  // Deltas: user 150, system 50, idle 250, iowait 50 = 500; idle + iowait 300, so busy 200 / 500 = 40 %.
  ok(r.cpuPct === 40, 'CPU % from two /proc/stat samples, iowait counted as idle', r.cpuPct);
  ok(r.memTotalMb === 7813 && r.memUsedPct === 75, 'RAM: used = total − available', [r.memTotalMb, r.memUsedPct]);
  ok(r.swapUsedPct === 25, 'swap use', r.swapUsedPct);
  ok(r.load1 === 0.52 && r.load15 === 0.31 && r.cores === 4, 'load and cores');
  ok(r.uptimeH === 26, 'uptime in hours', r.uptimeH);
  ok(r.diskMount === '/' && r.diskUsedPct === 63.2 && r.diskTotalGb === 97.7 && r.diskFreeGb === 34.2, 'main disk /, used as df counts it', r);
  ok(r.fullestDisk === '/var/lib/data' && r.fullestDiskPct === 95, 'fullest disk, snap loops left out', [r.fullestDisk, r.fullestDiskPct]);
  ok(r.hostname === 'web-01' && r.os === 'Ubuntu 24.04.1 LTS', 'host name and OS');
  ok(parseHostReport(sample, '/var/lib/data').diskMount === '/var/lib/data', 'another main disk can be chosen');
  let threw = '';
  try {
    parseHostReport('Microsoft Windows');
  } catch (e) {
    threw = (e as Error).message;
  }
  ok(/Linux/.test(threw), 'non-Linux output is refused plainly', threw);
}

ok(/authorized_keys/.test(explainSshError('twinmon@1.2.3.4: Permission denied (publickey).', 255)), 'permission denied explained');
ok(/port/.test(explainSshError('ssh: connect to host 1.2.3.4 port 22: Connection refused', 255)), 'refused explained');
ok(/reached/.test(explainSshError('ssh: connect to host 1.2.3.4 port 22: Operation timed out', 255)), 'timeout explained');
ok(/chmod 600/.test(explainSshError('WARNING: UNPROTECTED PRIVATE KEY FILE!', 255)), 'key permissions explained');

{
  let e = '';
  await runRemote({ host: 'a; rm -rf /', username: 'x' }).catch((x) => (e = x.message));
  ok(/host may only/.test(e), 'a host with shell characters is refused before ssh runs', e);
  await runRemote({ host: 'example.com', username: 'x y' }).catch((x) => (e = x.message));
  ok(/user name/.test(e), 'a user name with spaces is refused', e);
}

if (process.env.SSH_TEST_HOST) {
  const s = { host: process.env.SSH_TEST_HOST, port: Number(process.env.SSH_TEST_PORT ?? 22), username: process.env.SSH_TEST_USER, keyPath: process.env.SSH_TEST_KEY, subject: 'SRV-TEST', pollSeconds: 5 };
  const t = await sshConnector.test!(s);
  console.log('   ', t.message);
  ok(t.ok, 'signs in to a real server and reads it', t);
  // A key the server does not know.
  const other = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'twin-ssh-')), 'other');
  spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', other]);
  const bad = await sshConnector.test!({ ...s, keyPath: other });
  ok(!bad.ok && /Permission denied/.test(bad.message), 'a key the server does not know is explained', bad.message);
  const closed = await sshConnector.test!({ ...s, port: 1 });
  ok(!closed.ok && /refused|reached/.test(closed.message), 'a closed port is explained', closed.message);
  const d = await sshConnector.discover!(s);
  ok(d.streams.map((x) => x.id).join() === 'host,health' && d.streams[0].fields.some((f) => f.path === 'cpuPct'), 'discover gives the readings and health streams', d.streams.map((x) => x.id));
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
