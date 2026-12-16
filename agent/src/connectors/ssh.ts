import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import type { Connector } from '@platform/runtime';
import type { Envelope, StreamDef } from '@platform/contracts';
import { inferFields } from '@platform/runtime';
import { DeviceHealth, errMsg, healthEvery, healthOn, manifest, num, str } from './shared';

/**
 * A Linux server over SSH: signs in with a key, runs one read-only command
 * (two samples of /proc/stat half a second apart, /proc/meminfo, loadavg,
 * uptime, df) and signs out. Uses the system's `ssh`, so nothing is installed
 * on the server or added to the agent. Host keys are trusted on first use and
 * kept in the agent's own known_hosts file.
 */

const SEP = '@@twin@@';
// POSIX sh only: works on Ubuntu, Debian, RHEL, Alpine. No sudo needed.
export const REMOTE = [
  'head -1 /proc/stat',
  'sleep 0.5',
  'head -1 /proc/stat',
  `echo ${SEP}`,
  'cat /proc/meminfo',
  `echo ${SEP}`,
  'cat /proc/loadavg',
  `echo ${SEP}`,
  'cat /proc/uptime',
  `echo ${SEP}`,
  'nproc 2>/dev/null || grep -c ^processor /proc/cpuinfo',
  `echo ${SEP}`,
  'df -kP -x tmpfs -x devtmpfs -x squashfs -x overlay -x efivarfs 2>/dev/null || df -kP',
  `echo ${SEP}`,
  'hostname',
  `echo ${SEP}`,
  '(. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME") || uname -sr',
].join('; ');

export interface HostReport {
  hostname: string;
  os: string;
  cores: number;
  cpuPct: number;
  load1: number;
  load5: number;
  load15: number;
  memTotalMb: number;
  memUsedMb: number;
  memUsedPct: number;
  swapUsedPct: number;
  diskMount: string;
  diskUsedPct: number;
  diskUsedGb: number;
  diskTotalGb: number;
  diskFreeGb: number;
  fullestDisk: string;
  fullestDiskPct: number;
  uptimeH: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Turns the remote command's output into one record. Throws when it does not look like Linux. */
export function parseHostReport(out: string, mainDisk = '/'): HostReport {
  const parts = out.split(SEP).map((p) => p.trim());
  if (parts.length < 8) throw new Error('The server did not answer like Linux (no /proc). Only Linux servers are supported.');
  const [statPart, memPart, loadPart, upPart, coresPart, dfPart, hostPart, osPart] = parts;

  const stats = statPart
    .split('\n')
    .filter((l) => l.startsWith('cpu '))
    .map((l) => l.trim().split(/\s+/).slice(1).map(Number));
  if (stats.length < 2) throw new Error('Could not read /proc/stat.');
  // user nice system idle iowait irq softirq steal: idle time is idle + iowait.
  const busyIdle = (v: number[]) => {
    const total = v.slice(0, 8).reduce((a, b) => a + (b || 0), 0);
    const idle = (v[3] || 0) + (v[4] || 0);
    return { total, idle };
  };
  const a = busyIdle(stats[0]);
  const b = busyIdle(stats[1]);
  const dt = b.total - a.total;
  const cpuPct = dt > 0 ? r1(Math.min(100, Math.max(0, (1 - (b.idle - a.idle) / dt) * 100))) : 0;

  const mem: Record<string, number> = {};
  for (const l of memPart.split('\n')) {
    const m = l.match(/^(\w+):\s+(\d+)/);
    if (m) mem[m[1]] = Number(m[2]);
  }
  const total = mem.MemTotal ?? 0;
  const avail = mem.MemAvailable ?? (mem.MemFree ?? 0) + (mem.Buffers ?? 0) + (mem.Cached ?? 0);
  const used = Math.max(0, total - avail);
  const swapTotal = mem.SwapTotal ?? 0;
  const swapUsed = Math.max(0, swapTotal - (mem.SwapFree ?? 0));

  const [l1, l5, l15] = loadPart.split(/\s+/).map(Number);
  const uptimeS = Number(upPart.split(/\s+/)[0]) || 0;

  const disks = dfPart
    .split('\n')
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((c) => c.length >= 6 && /^\d+$/.test(c[1]) && Number(c[1]) > 0)
    .map((c) => ({ mount: c.slice(5).join(' '), totalK: Number(c[1]), usedK: Number(c[2]), availK: Number(c[3]) }))
    // Snap and boot partitions fill up by design; leave them out of "fullest".
    .filter((d) => !/^\/(snap|boot\/efi)(\/|$)/.test(d.mount));
  // As df counts it: used / (used + available), so reserved blocks do not hide a full disk.
  const pct = (d: { usedK: number; availK: number }) => (d.usedK + d.availK > 0 ? r1((d.usedK / (d.usedK + d.availK)) * 100) : 0);
  const main = disks.find((d) => d.mount === mainDisk) ?? disks.find((d) => d.mount === '/') ?? disks[0];
  const fullest = disks.reduce<(typeof disks)[number] | undefined>((x, d) => (!x || pct(d) > pct(x) ? d : x), undefined);
  const gb = (k: number) => r1(k / 1048576);

  return {
    hostname: hostPart.split('\n')[0] ?? '',
    os: osPart.split('\n')[0] ?? '',
    cores: Number(coresPart.split('\n')[0]) || 0,
    cpuPct,
    load1: r2(l1 || 0),
    load5: r2(l5 || 0),
    load15: r2(l15 || 0),
    memTotalMb: Math.round(total / 1024),
    memUsedMb: Math.round(used / 1024),
    memUsedPct: total ? r1((used / total) * 100) : 0,
    swapUsedPct: swapTotal ? r1((swapUsed / swapTotal) * 100) : 0,
    diskMount: main?.mount ?? '',
    diskUsedPct: main ? pct(main) : 0,
    diskUsedGb: main ? gb(main.usedK) : 0,
    diskTotalGb: main ? gb(main.totalK) : 0,
    diskFreeGb: main ? gb(main.availK) : 0,
    fullestDisk: fullest?.mount ?? '',
    fullestDiskPct: fullest ? pct(fullest) : 0,
    uptimeH: r1(uptimeS / 3600),
  };
}

let knownHosts = path.join(os.homedir(), '.twin-agent-known_hosts');
/** The agent keeps its own known_hosts in its data folder. */
export function setKnownHostsFile(file: string) {
  knownHosts = file;
}

const expand = (p: string) => (p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);

/** ssh's own words for the usual failures, said plainly. */
export function explainSshError(stderr: string, code: number | null): string {
  const e = stderr.trim();
  if (/Permission denied/i.test(e)) return 'Permission denied: the server did not accept the key. Check the user name, and that the public key is in that user’s ~/.ssh/authorized_keys.';
  if (/Connection refused/i.test(e)) return 'Connection refused: nothing answers SSH on that port.';
  if (/timed out|Connection timed out|Operation timed out/i.test(e)) return 'No answer: the server or its SSH port cannot be reached from the agent (firewall, address or port).';
  if (/Could not resolve hostname/i.test(e)) return 'Unknown host name: check the host.';
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(e)) return `The server’s host key is not the one seen before. If the server was reinstalled, remove its line from ${knownHosts}.`;
  if (/No such file or directory/i.test(e) && /identity|key/i.test(e)) return 'The private key file was not found on the agent’s computer.';
  if (/bad permissions|UNPROTECTED PRIVATE KEY/i.test(e)) return 'The private key file is readable by others; ssh refuses it. Run: chmod 600 <key file>.';
  if (/passphrase/i.test(e)) return 'The key has a passphrase; use a key without one for monitoring, or load it into the agent’s ssh-agent.';
  return e.split('\n').filter(Boolean).slice(-1)[0] || `ssh ended with code ${code}`;
}

/** Runs the read-only command on the server and returns its output. */
export function runRemote(s: Record<string, unknown>, timeoutMs = 15000): Promise<string> {
  const host = str(s.host).trim();
  const user = str(s.username).trim();
  if (!host) return Promise.reject(new Error('Enter the server’s host.'));
  if (!user) return Promise.reject(new Error('Enter the user to sign in as.'));
  if (!/^[A-Za-z0-9._:\-[\]]+$/.test(host)) return Promise.reject(new Error('The host may only hold letters, digits, dots, dashes and colons.'));
  if (!/^[A-Za-z0-9._-]+$/.test(user)) return Promise.reject(new Error('The user name may only hold letters, digits, dots, dashes and underscores.'));
  const args = [
    '-p', String(num(s.port, 22)),
    '-o', 'BatchMode=yes',
    '-o', 'ConnectTimeout=8',
    '-o', 'ServerAliveInterval=5',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', `UserKnownHostsFile=${knownHosts}`,
    '-o', 'LogLevel=ERROR',
    '-T',
  ];
  const key = str(s.keyPath).trim();
  if (key) args.push('-i', expand(key), '-o', 'IdentitiesOnly=yes');
  args.push(`${user}@${host}`, REMOTE);
  return new Promise((resolve, reject) => {
    const p = spawn('ssh', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const t = setTimeout(() => {
      p.kill('SIGKILL');
      reject(new Error('No answer within 15 s: the server or its SSH port cannot be reached from the agent.'));
    }, timeoutMs);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => {
      clearTimeout(t);
      reject(new Error((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'The ssh program is not installed on the agent’s computer.' : errMsg(e)));
    });
    p.on('close', (code) => {
      clearTimeout(t);
      if (code === 0 && out.includes(SEP)) resolve(out);
      else reject(new Error(explainSshError(err, code)));
    });
  });
}

const HEALTH_LABEL = 'Server health';

export const sshConnector: Connector = {
  manifest: manifest('ssh'),
  start(ctx) {
    const s = ctx.settings;
    const subject = str(s.subject) || undefined;
    const health = new DeviceHealth();
    const every = healthEvery(s);
    const report = () => {
      if (healthOn(s) && health.due(every)) ctx.emit({ source: ctx.source.id, type: 'health', subject, time: Date.now(), data: health.record() });
    };
    let busy = false;
    let stopped = false;
    const poll = async () => {
      if (busy || stopped) return;
      busy = true;
      const t0 = Date.now();
      try {
        const data = parseHostReport(await runRemote(s), str(s.disk, '/'));
        if (stopped) return;
        health.ok(Date.now() - t0);
        ctx.emit({ source: ctx.source.id, type: 'host', subject, time: Date.now(), data: { ...data } });
        ctx.recovered();
      } catch (e) {
        if (stopped) return;
        health.fail(e);
        ctx.error(errMsg(e));
      } finally {
        busy = false;
        if (!stopped) report();
      }
    };
    void poll();
    const id = setInterval(poll, Math.max(5, num(s.pollSeconds, 15)) * 1000);
    return {
      stop() {
        stopped = true;
        clearInterval(id);
      },
    };
  },
  async test(s) {
    const t0 = Date.now();
    try {
      const r = parseHostReport(await runRemote(s), str(s.disk, '/'));
      const ms = Date.now() - t0;
      return { ok: true, latencyMs: ms, message: `Signed in to ${r.hostname || str(s.host)} (${r.os}) in ${ms} ms · CPU ${r.cpuPct}% · RAM ${r.memUsedPct}% of ${r1(r.memTotalMb / 1024)} GB · disk ${r.diskMount} ${r.diskUsedPct}% of ${r.diskTotalGb} GB` };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    }
  },
  async discover(s) {
    const t0 = Date.now();
    const data = parseHostReport(await runRemote(s), str(s.disk, '/'));
    const subject = str(s.subject) || undefined;
    const streams: StreamDef[] = [{ id: 'host', label: 'Server readings', description: 'CPU, load, memory, disks and uptime.', rateHz: 1 / Math.max(5, num(s.pollSeconds, 15)), fields: inferFields([{ ...data }]) }];
    const samples: Envelope[] = [{ source: 'preview', type: 'host', subject, time: Date.now(), data: { ...data } }];
    if (healthOn(s)) {
      const h = new DeviceHealth();
      h.ok(Date.now() - t0);
      const hd = h.record();
      streams.push({ id: 'health', label: HEALTH_LABEL, description: 'Whether the server answers, how fast, and its errors.', rateHz: 1000 / healthEvery(s), fields: inferFields([{ ...hd, lastGoodAt: new Date().toISOString() }]) });
      samples.push({ source: 'preview', type: 'health', subject, time: Date.now(), data: hd });
    }
    return { streams, samples };
  },
};
