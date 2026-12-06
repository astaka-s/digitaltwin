import { useState } from 'react';
import type { AgentDef } from '@platform/contracts';
import { Icon } from '@platform/ui';
import { Button, Card } from '../../components/common';
import { composeFile, dockerRun, forDocker, shownCode } from '../../lib/agents';
import { useStudio, useWorking } from '../../state/studio';

/** How to install an agent: the image, the command with its pairing code, then publish and approve. */
export function Install({ agent, onNewCode }: { agent: AgentDef; onNewCode: () => void }) {
  const def = useWorking();
  const published = useStudio((s) => s.published.definition);
  const draft = useStudio((s) => s.draft);
  const [form, setForm] = useState<'run' | 'compose'>('run');
  const [copied, setCopied] = useState(false);
  const code = shownCode.get(agent.id);
  const relay = def.relay?.url;
  const expired = agent.pairing && agent.pairing.expiresAt < Date.now();
  const pubAgent = published.agents?.find((a) => a.id === agent.id);
  const needsPublish = !!draft && (JSON.stringify(pubAgent) !== JSON.stringify(agent) || JSON.stringify(published.relay) !== JSON.stringify(def.relay));
  const text = relay ? (form === 'run' ? dockerRun(agent, relay, code) : composeFile(agent, relay, code)) : '';

  return (
    <Card title="Install this agent" icon="server">
      <ol className="space-y-4 p-3.5 text-[12px] leading-relaxed">
        <li className="flex gap-3">
          <Step n={1} />
          <div className="min-w-0 flex-1">
            <div className="font-medium text-ink-100">A machine inside the site network</div>
            <p className="text-ink-300">
              Any small Linux box or VM with Docker that can reach the PLCs, databases and cameras, and make outbound HTTPS connections. 2 CPU, 2 GB memory and a few GB of disk are plenty. Build the image from this repository:{' '}
              <span className="font-mono text-ink-100">docker build -f agent/Dockerfile -t twin-agent:0.6.0 .</span>
            </p>
          </div>
        </li>
        <li className="flex gap-3">
          <Step n={2} />
          <div className="min-w-0 flex-1">
            <div className="font-medium text-ink-100">Start it with its pairing code</div>
            {!relay ? (
              <p className="text-warn">Set the relay address first (Relay, at the top of the list).</p>
            ) : (
              <>
                {code && !expired ? (
                  <p className="text-ink-300">
                    Pairing code <span className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-[13px] tracking-wider text-amber">{code}</span> — valid until {new Date(agent.pairing!.expiresAt).toLocaleString()}, once. It is only shown in this browser session.
                  </p>
                ) : (
                  <p className="text-ink-300">
                    {expired ? 'The pairing code has expired.' : 'The pairing code was shown when it was made and is not stored.'}{' '}
                    <button className="text-cctv hover:underline" onClick={onNewCode}>
                      Make a new code
                    </button>
                  </p>
                )}
                <div className="mt-2 flex items-center gap-1">
                  {(['run', 'compose'] as const).map((f) => (
                    <button key={f} onClick={() => setForm(f)} className={`rounded px-2 py-0.5 text-[11px] ${form === f ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-200'}`}>
                      {f === 'run' ? 'docker run' : 'docker-compose.yml'}
                    </button>
                  ))}
                  <span className="ml-auto" />
                  <Button
                    icon={copied ? 'check' : undefined}
                    onClick={() => {
                      void navigator.clipboard.writeText(text);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }}
                  >
                    {copied ? 'Copied' : 'Copy'}
                  </Button>
                </div>
                <pre className="mt-1 overflow-x-auto rounded-md border border-ink-700 bg-ink-950 p-2.5 font-mono text-[11px] text-ink-200">{text}</pre>
                {forDocker(relay) !== relay && <p className="mt-1 text-[11px] text-ink-400">localhost becomes host.docker.internal: inside a container, localhost is the container itself.</p>}
                <p className="mt-1 text-[11px] text-ink-400">Passwords for site systems are added on the agent (variables or /data/secrets.json), never here.</p>
              </>
            )}
          </div>
        </li>
        <li className="flex gap-3">
          <Step n={3} done={!needsPublish} />
          <div className="min-w-0 flex-1">
            <div className="font-medium text-ink-100">Publish</div>
            <p className="text-ink-300">{needsPublish ? 'The agent and its pairing code are in the draft. Publish so the platform knows to expect it.' : 'Published: the platform is expecting this agent.'}</p>
          </div>
        </li>
        <li className="flex gap-3">
          <Step n={4} />
          <div className="min-w-0 flex-1">
            <div className="font-medium text-ink-100">Approve it here</div>
            <p className="text-ink-300">
              When it connects, a pairing request appears on this page with the machine's key fingerprint. Compare it with the agent's log, approve, publish. From then on the agent proves itself with that key; the code is no longer needed.
            </p>
          </div>
        </li>
      </ol>
    </Card>
  );
}

function Step({ n, done }: { n: number; done?: boolean }) {
  return <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10.5px] font-semibold ${done ? 'bg-ok/20 text-ok' : 'bg-ink-700 text-ink-200'}`}>{done ? <Icon name="check" className="h-3 w-3" /> : n}</span>;
}
