import type { AgentDef, ConnectorManifest, SourceDef } from '@platform/contracts';
import { Select } from '../../components/fields';

export type Place = { runsOn: NonNullable<SourceDef['runsOn']>; agentId?: string };

/** Where a new source runs by default: here if it can, else the first agent, else the server. */
export function defaultPlace(m: ConnectorManifest, agents: AgentDef[]): Place {
  if (m.runsOn.includes('browser')) return { runsOn: 'browser' };
  if (m.runsOn.includes('agent') && (agents.length || !m.runsOn.includes('cloud'))) return { runsOn: 'agent', agentId: agents[0]?.id };
  return { runsOn: 'cloud' };
}

/** Choose where a source runs: this browser, an on-site agent, or the server runtime. */
export function RunsOnPicker({ manifest, value, agents, onChange }: { manifest: ConnectorManifest; value: Place; agents: AgentDef[]; onChange: (p: Place) => void }) {
  const opts: { value: string; label: string }[] = [];
  if (manifest.runsOn.includes('browser')) opts.push({ value: 'browser', label: 'Browser (the Console)' });
  if (manifest.runsOn.includes('agent')) {
    for (const a of agents) opts.push({ value: `agent:${a.id}`, label: `On-site agent: ${a.label}` });
    if (!agents.length) opts.push({ value: 'agent:', label: 'On-site agent (none yet)' });
  }
  if (manifest.runsOn.includes('cloud')) opts.push({ value: 'cloud', label: 'Server runtime' });
  const cur = value.runsOn === 'agent' ? `agent:${value.agentId ?? ''}` : value.runsOn;
  return (
    <label className="mb-3 block">
      <span className="mb-1 block text-[11.5px] text-ink-200">Runs on</span>
      <Select
        label="Runs on"
        className="w-full"
        value={cur}
        options={opts}
        onChange={(v) => onChange(v.startsWith('agent:') ? { runsOn: 'agent', agentId: v.slice(6) || undefined } : { runsOn: v as Place['runsOn'] })}
      />
      {value.runsOn === 'agent' && !agents.length && <span className="mt-1 block text-[11px] text-warn">Add an agent under Data in › Site agents first; the source waits for it.</span>}
      {value.runsOn === 'agent' && agents.length > 0 && <span className="mt-1 block text-[11px] text-ink-400">Reads the system from inside the site network. Passwords are set on the agent.</span>}
    </label>
  );
}
