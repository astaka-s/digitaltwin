import { useState } from 'react';
import { Icon } from '@platform/ui';
import { Button, Card, Chip } from '../../components/common';
import { DEV_RELAY, RELAY_KEY_SECRET } from '../../lib/agents';
import { secrets } from '../../lib/sources';
import { isLive, useStudio, useWorking, WORKSPACE } from '../../state/studio';
import { ago } from '../../components/common';

/** Where agents and the platform meet: both dial out to the relay, so the site needs no open ports. */
export function RelaySection() {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const report = useStudio((s) => s.report);
  const live = isLive(report);
  const relay = report?.agents?.relay;
  const [key, setKey] = useState('');
  const [, bump] = useState(0);
  const hasKey = secrets.get(RELAY_KEY_SECRET) !== undefined;
  const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  const url = def.relay?.url ?? '';
  const insecure = /^ws:\/\//i.test(url) && !/^ws:\/\/(localhost|127\.0\.0\.1)/i.test(url);
  const setUrl = (u: string) =>
    edit((d) => {
      if (!u.trim() && !d.relay?.key) delete d.relay;
      else d.relay = { ...d.relay, url: u.trim() };
    });

  return (
    <div className="max-w-3xl space-y-4">
      <p className="text-[12.5px] leading-relaxed text-ink-300">
        Agents and the platform both connect <b className="font-medium text-ink-100">out</b> to the relay, so the mine network needs no inbound ports and no VPN. The relay passes messages and camera video, and trusts nothing by itself: an agent is let in only after the platform has checked its paired key.
      </p>
      <Card title="Relay" icon="link" right={live && url ? <Chip tone={relay?.state === 'connected' ? 'ok' : relay?.state === 'error' ? 'alarm' : 'warn'}>{relay?.state ?? 'publish to connect'}</Chip> : undefined}>
        <div className="space-y-3 p-3.5 text-[12px]">
          <label className="block">
            <span className="mb-1 block text-[11.5px] text-ink-200">Address</span>
            <div className="flex gap-2">
              <input className="field font-mono" placeholder="wss://relay.example.com" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Relay address" />
              {local && url !== DEV_RELAY && (
                <Button kind="outline" onClick={() => setUrl(DEV_RELAY)} title="npm run dev starts a relay on port 8787">
                  Use the local dev relay
                </Button>
              )}
            </div>
            {insecure && <span className="mt-1 block text-[11px] text-warn">Use wss:// (TLS) for a relay outside this computer.</span>}
          </label>
          <label className="block">
            <span className="mb-1 block text-[11.5px] text-ink-200">Workspace key</span>
            <div className="flex items-center gap-2">
              <input
                type="password"
                autoComplete="new-password"
                className="field"
                aria-label="Relay workspace key"
                placeholder={hasKey ? '•••••••• saved in this browser (type to replace)' : 'Not needed for the local dev relay'}
                value={key}
                onChange={(e) => {
                  const v = e.target.value;
                  setKey(v);
                  if (v) {
                    secrets.set(RELAY_KEY_SECRET, v);
                    if (!def.relay?.key) edit((d) => (d.relay = { url: d.relay?.url ?? '', key: { secret: RELAY_KEY_SECRET } }));
                  }
                }}
              />
              {hasKey && (
                <Button
                  onClick={() => {
                    secrets.remove(RELAY_KEY_SECRET);
                    edit((d) => d.relay && delete d.relay.key);
                    setKey('');
                    bump((n) => n + 1);
                  }}
                >
                  Forget
                </Button>
              )}
            </div>
            <span className="mt-1 block text-[11px] leading-snug text-ink-400">
              The relay lets the platform in with this key (its <span className="font-mono">RELAY_KEYS</span> setting, <span className="font-mono">{WORKSPACE}:key</span>). Agents need no key: they prove who they are with their paired key.
            </span>
          </label>
          {live && relay && (
            <div className="rounded-lg border border-ink-700 bg-ink-900/60 px-3 py-2 text-[11.5px] text-ink-300">
              <div>
                Console → relay: <b className="text-ink-100">{relay.state}</b>
                {relay.since ? ` · ${ago(relay.since)}` : ''}
              </div>
              {relay.error && <div className="mt-0.5 text-alarm">{relay.error}</div>}
              {relay.open && (
                <div className="mt-1 flex items-start gap-1.5 text-warn">
                  <Icon name="warning" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  This relay is open (no workspace keys): fine on this computer, never on a network.
                </div>
              )}
            </div>
          )}
          {!live && <p className="text-[11.5px] text-ink-400">Open the Console: in this demo it holds the link to the relay. On a real site the server runtime does.</p>}
        </div>
      </Card>
      <Card title="Running a relay" icon="server">
        <div className="space-y-2 p-3.5 text-[12px] leading-relaxed text-ink-300">
          <p>
            For development, <span className="font-mono text-ink-100">npm run dev</span> starts one on <span className="font-mono text-ink-100">{DEV_RELAY}</span>. For a site, run the relay image on a small cloud server behind TLS:
          </p>
          <pre className="overflow-x-auto rounded-md border border-ink-700 bg-ink-950 p-2.5 font-mono text-[11px] text-ink-200">{`docker build -f services/relay/Dockerfile -t twin-relay .
docker run -d --restart unless-stopped -p 8787:8787 \\
  -e RELAY_KEYS="${WORKSPACE}:<long random key>" twin-relay`}</pre>
          <p className="text-[11.5px] text-ink-400">Put a TLS proxy (Caddy, nginx, a cloud load balancer) in front so agents use wss://.</p>
        </div>
      </Card>
    </div>
  );
}
