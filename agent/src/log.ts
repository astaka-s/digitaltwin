/** The agent's log: to stdout (docker logs) and the last lines in memory, for the Studio's Logs view. */
export interface LogLine {
  at: number;
  level: 'info' | 'warn' | 'error';
  text: string;
}

const lines: LogLine[] = [];
const MAX = 400;

function write(level: LogLine['level'], parts: unknown[]) {
  const text = parts.map((p) => (p instanceof Error ? p.message : typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
  lines.push({ at: Date.now(), level, text });
  if (lines.length > MAX) lines.splice(0, lines.length - MAX);
  const out = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${text}`;
  if (level === 'error') console.error(out);
  else console.log(out);
}

export const log = {
  info: (...p: unknown[]) => write('info', p),
  warn: (...p: unknown[]) => write('warn', p),
  error: (...p: unknown[]) => write('error', p),
  tail: (n = 200) => lines.slice(-n),
};
