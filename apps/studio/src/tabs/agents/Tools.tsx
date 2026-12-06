import { useState } from 'react';
import type { FoundCamera } from '@platform/contracts';
import { Icon } from '@platform/ui';
import { Button, Card } from '../../components/common';
import { callAgent } from '../../lib/agents';

interface NetResult {
  target: string;
  label: string;
  host: string;
  port: number;
  ok: boolean;
  ms: number | null;
  error?: string;
}
interface LogLine {
  at: number;
  level: 'info' | 'warn' | 'error';
  text: string;
}

type Panel = { kind: 'net'; rows: NetResult[] } | { kind: 'logs'; lines: LogLine[] } | { kind: 'cams'; found: FoundCamera[] } | { kind: 'restart' } | null;

/** Ask the agent: can it reach its systems, what did it log, which cameras are on its network. */
export function AgentTools({ agentId, online }: { agentId: string; online: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [err, setErr] = useState('');
  const [confirmRestart, setConfirmRestart] = useState(false);

  const run = async (name: string, fn: () => Promise<Panel>) => {
    setBusy(name);
    setErr('');
    try {
      setPanel(await fn());
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
    setBusy(null);
  };

  return (
    <Card
      title="Tools"
      icon="gauge"
      right={!online && <span className="text-[11px] text-ink-400">Need the agent online (and the Console open)</span>}
    >
      <div className="p-3.5 text-[12px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button kind="outline" icon="link" disabled={!online || !!busy} onClick={() => run('net', async () => ({ kind: 'net', rows: await callAgent<NetResult[]>(agentId, { op: 'netcheck' }) }))}>
            {busy === 'net' ? 'Checking…' : 'Network check'}
          </Button>
          <Button kind="outline" icon="history" disabled={!online || !!busy} onClick={() => run('logs', async () => ({ kind: 'logs', lines: await callAgent<LogLine[]>(agentId, { op: 'logs' }) }))}>
            {busy === 'logs' ? 'Loading…' : 'Logs'}
          </Button>
          <Button kind="outline" icon="cctv" disabled={!online || !!busy} onClick={() => run('cams', async () => ({ kind: 'cams', found: await callAgent<FoundCamera[]>(agentId, { op: 'find-cameras', seconds: 5 }, 40_000) }))}>
            {busy === 'cams' ? 'Listening 5 s…' : 'Find cameras'}
          </Button>
          <span className="ml-auto" />
          {confirmRestart ? (
            <>
              <Button
                kind="danger"
                onClick={() => {
                  setConfirmRestart(false);
                  void run('restart', async () => (await callAgent(agentId, { op: 'restart' }), { kind: 'restart' }));
                }}
              >
                Restart now
              </Button>
              <Button onClick={() => setConfirmRestart(false)}>Cancel</Button>
            </>
          ) : (
            <Button kind="ghost" icon="reset" disabled={!online || !!busy} onClick={() => setConfirmRestart(true)} title="The agent exits; Docker starts it again (restart policy)">
              Restart agent
            </Button>
          )}
        </div>
        {err && <div className="mt-3 rounded-lg border border-alarm/35 bg-alarm/5 px-3 py-2 text-ink-100">{err}</div>}
        {panel?.kind === 'net' && (
          <table className="mt-3 w-full">
            <thead className="text-left text-[10.5px] uppercase tracking-[0.1em] text-ink-400">
              <tr>
                <th className="py-1 font-normal">What</th>
                <th className="py-1 font-normal">Address</th>
                <th className="py-1 font-normal">Result</th>
              </tr>
            </thead>
            <tbody>
              {panel.rows.map((r) => (
                <tr key={r.target} className="border-t border-ink-800">
                  <td className="py-1.5 pr-2 text-ink-100">{r.label}</td>
                  <td className="py-1.5 pr-2 font-mono text-[11px] text-ink-300">
                    {r.host}:{r.port}
                  </td>
                  <td className="py-1.5">
                    {r.ok ? (
                      <span className="flex items-center gap-1 text-ok">
                        <Icon name="check" className="h-3.5 w-3.5" /> reachable · {r.ms} ms
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-alarm">
                        <Icon name="warning" className="h-3.5 w-3.5" /> {r.error}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {panel?.kind === 'logs' && (
          <pre className="mt-3 max-h-[340px] overflow-auto rounded-md border border-ink-700 bg-ink-950 p-2.5 font-mono text-[11px] leading-relaxed scroll-thin">
            {panel.lines.length
              ? panel.lines.map((l, i) => (
                  <div key={i} className={l.level === 'error' ? 'text-alarm' : l.level === 'warn' ? 'text-warn' : 'text-ink-300'}>
                    {new Date(l.at).toLocaleTimeString()} {l.text}
                  </div>
                ))
              : 'Nothing logged yet.'}
          </pre>
        )}
        {panel?.kind === 'cams' && (
          <div className="mt-3">
            {panel.found.length ? (
              <table className="w-full">
                <tbody>
                  {panel.found.map((c) => (
                    <tr key={c.address} className="border-t border-ink-800">
                      <td className="py-1.5 pr-2 font-mono text-ink-100">{c.address}</td>
                      <td className="py-1.5 pr-2 text-ink-200">{[c.name, c.hardware].filter(Boolean).join(' · ') || 'ONVIF camera'}</td>
                      <td className="py-1.5 font-mono text-[10.5px] text-ink-400">{c.xaddrs[0]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="leading-relaxed text-ink-400">
                No ONVIF cameras answered. Discovery uses multicast, which only works when the agent's container uses host networking (<span className="font-mono">network_mode: host</span>) and the cameras are on the same network segment. Cameras can always be added by their RTSP address.
              </p>
            )}
          </div>
        )}
        {panel?.kind === 'restart' && <p className="mt-3 text-ink-300">The agent is restarting. It reconnects in a few seconds (Docker's restart policy starts it again).</p>}
      </div>
    </Card>
  );
}
