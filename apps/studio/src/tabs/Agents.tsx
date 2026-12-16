import { useEffect, useState } from 'react';
import type { AgentLive } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { Button, Dot } from '../components/common';
import { agentsOf, hashCode, pairingCode, PAIRING_HOURS, shownCode } from '../lib/agents';
import { nextId } from '../lib/site';
import { isLive, useStudio, useWorking } from '../state/studio';
import { AgentDetail } from './agents/AgentDetail';
import { RelaySection } from './agents/RelaySection';

export const agentTone = (l: AgentLive | undefined, live: boolean): 'ok' | 'warn' | 'alarm' | 'off' =>
  !live || !l ? 'off' : l.state === 'online' ? 'ok' : l.state === 'pending' ? 'warn' : l.state === 'rejected' ? 'alarm' : 'off';
export const agentStateText = (l: AgentLive | undefined, live: boolean, paired: boolean) =>
  !live ? 'Vision not open' : !l ? 'publish to start' : l.state === 'online' ? 'online' : l.state === 'pending' ? 'waiting for approval' : l.state === 'rejected' ? 'refused' : paired ? 'offline' : 'not installed yet';

/**
 * On-site agents: small programs inside the mine network that read the plant
 * and site systems, buffer through outages and dial out to the relay. Here
 * they are added, paired, watched and given their sources and cameras.
 */
export function AgentsTab() {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const notify = useStudio((s) => s.notify);
  const report = useStudio((s) => s.report);
  const live = isLive(report);
  const agents = def.agents ?? [];
  const pick = () => {
    const h = location.hash.split('/')[1];
    return h && h !== 'relay' ? h : agents[0]?.id ?? 'relay';
  };
  const [sel, setSel] = useState<string>(pick);
  useEffect(() => {
    if (sel !== 'relay' && !agents.some((a) => a.id === sel)) setSel(agents[0]?.id ?? 'relay');
  }, [agents, sel]);
  const go = (id: string) => {
    setSel(id);
    history.replaceState(null, '', `#agents/${id}`);
  };

  const add = async () => {
    const id = nextId('agent', agents);
    const code = pairingCode();
    const codeHash = await hashCode(code);
    edit((d) =>
      agentsOf(d).push({ id, label: agents.length ? `Agent ${agents.length + 1}` : 'Plant agent', enabled: true, bufferMb: 500, pairing: { codeHash, expiresAt: Date.now() + PAIRING_HOURS * 3600e3 } }),
    );
    shownCode.set(id, code);
    go(id);
    notify(`${id} added to the draft with a pairing code. Install it, then publish.`);
  };

  const relay = report?.agents?.relay;
  return (
    <div className="flex h-full min-h-0">
      <nav className="flex w-[250px] shrink-0 flex-col border-r border-ink-800 bg-ink-900/40 p-2 pb-20" aria-label="Agents">
        <button onClick={() => go('relay')} aria-current={sel === 'relay' ? 'page' : undefined} className={`mb-2 flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left ${sel === 'relay' ? 'bg-ink-700/80' : 'hover:bg-ink-800'}`}>
          <Icon name="link" className="h-4 w-4 text-ink-300" />
          <span className="min-w-0 flex-1">
            <span className="block text-[12.5px] text-ink-100">Relay</span>
            <span className="block truncate text-[10.5px] text-ink-400">{def.relay?.url || 'Not set'}</span>
          </span>
          <Dot tone={!live || !def.relay?.url ? 'off' : relay?.state === 'connected' ? 'ok' : relay?.state === 'error' ? 'alarm' : 'warn'} />
        </button>
        <div className="mb-1 flex items-center px-2.5 text-[10.5px] uppercase tracking-[0.12em] text-ink-400">
          Agents
          <span className="ml-auto normal-case tracking-normal">{agents.length}</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
          {agents.map((a) => {
            const l = report?.agents?.agents[a.id];
            const n = def.sources.filter((s) => s.runsOn === 'agent' && s.agentId === a.id).length;
            return (
              <button key={a.id} onClick={() => go(a.id)} aria-current={sel === a.id ? 'page' : undefined} className={`mb-0.5 flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left ${sel === a.id ? 'bg-ink-700/80' : 'hover:bg-ink-800'}`}>
                <Icon name="server" className="h-4 w-4 text-ink-300" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] text-ink-100">{a.label}</span>
                  <span className="block truncate text-[10.5px] text-ink-400">
                    {a.enabled ? agentStateText(l, live, !!a.keyFingerprint) : 'switched off'} · {n} source{n === 1 ? '' : 's'}
                  </span>
                </span>
                {l?.state === 'pending' && <span className="rounded bg-warn/20 px-1 text-[10px] text-warn">approve</span>}
                <Dot tone={a.enabled ? agentTone(l, live) : 'off'} />
              </button>
            );
          })}
          {!agents.length && <p className="px-2.5 py-2 text-[11.5px] leading-relaxed text-ink-400">None yet. An agent runs at the mine or port and reads PLCs, site databases and cameras the cloud cannot reach.</p>}
        </div>
        <div className="border-t border-ink-800 pt-2">
          <Button kind="outline" icon="plus" onClick={() => void add()}>
            Add agent
          </Button>
        </div>
      </nav>
      <div className="min-w-0 flex-1 overflow-y-auto p-5 scroll-thin">{sel === 'relay' ? <RelaySection /> : agents.some((a) => a.id === sel) ? <AgentDetail key={sel} id={sel} /> : null}</div>
    </div>
  );
}
