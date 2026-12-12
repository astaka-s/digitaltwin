// Starts the Console and the Studio for development. The Studio is served by
// the Console's dev server at /studio/, like on the built site, so links
// between the two work. Free ports are picked if the usual ones are taken.
import { spawn } from 'node:child_process';
import net from 'node:net';

const free = (port) =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(free(port + 1)));
    s.listen({ port, host: 'localhost' }, () => s.close(() => resolve(port)));
  });

const consolePort = await free(Number(process.env.CONSOLE_PORT ?? 5173));
const studioPort = await free(consolePort === 5174 ? 5175 : Number(process.env.STUDIO_PORT ?? 5174));
const env = { ...process.env, FORCE_COLOR: '1', CONSOLE_PORT: String(consolePort), STUDIO_PORT: String(studioPort === consolePort ? studioPort + 1 : studioPort) };

// The relay for on-site agents, open (no keys) for local development only.
const relayPort = Number(process.env.RELAY_PORT ?? 8787);
const relayFree = (await free(relayPort)) === relayPort;
const apps = [
  ['console', '@platform/console', '\x1b[33m', ['run', 'dev', '-w', '@platform/console', '--', '--strictPort']],
  ['studio ', '@platform/studio', '\x1b[36m', ['run', 'dev', '-w', '@platform/studio', '--', '--strictPort']],
  ...(relayFree ? [['relay  ', '@platform/relay', '\x1b[35m', ['run', 'start', '-w', '@platform/relay']]] : []),
];
let stopping = false;
const kids = apps.map(([name, ws, color, args]) => {
  const p = spawn('npm', args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, PORT: String(relayPort) } });
  const out = (buf) => {
    for (const line of buf.toString().split('\n')) if (line.trim()) process.stdout.write(`${color}${name}\x1b[0m │ ${line}\n`);
  };
  p.stdout.on('data', out);
  p.stderr.on('data', out);
  p.on('exit', (code) => {
    // The relay is optional: the apps keep running without it.
    if (ws === '@platform/relay') return void (!stopping && process.stdout.write(`relay exited (${code}); agents cannot connect.\n`));
    if (!stopping) process.stdout.write(`${name} exited (${code}); stopping.\n`);
    stop(code ?? 0);
  });
  return p;
});
console.log(`\n  Vision:  http://localhost:${consolePort}/\n  Studio:  http://localhost:${consolePort}/studio/\n  Relay:   ${relayFree ? `ws://localhost:${relayPort}` : `port ${relayPort} is taken (a relay already running?)`}\n`);

function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const k of kids) k.kill('SIGTERM');
  setTimeout(() => process.exit(code), 300);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
