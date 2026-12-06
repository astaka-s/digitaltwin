import { useState } from 'react';
import { AGENT_VERSION } from '@platform/contracts';
import { showFingerprint } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { ago, Button, Card, Chip, Stat } from '../../components/common';
import { NumIn, Row, TextIn } from '../../components/fields';
import { agentsOf, bytes, hashCode, pairingCode, PAIRING_HOURS, shownCode, span, versionCmp } from '../../lib/agents';
import { isLive, useStudio, useWorking } from '../../state/studio';
import { agentStateText, agentTone } from '../Agents';
import { Install } from './Install';
import { AgentTools } from './Tools';

export function AgentDetail({ id }: { id: string }) {
  const def = useWorking();
  const published = useStudio((s) => s.published.definition);
  const edit = useStudio((s) => s.edit);
  const select = useStudio((s) => s.select);
  const notify = useStudio((s) => s.notify);
  const report = useStudio((s) => s.report);
  const live = isLive(report);
  const a = def.agents!.find((x) => x.id === id)!;
  const pub = published.agents?.find((x) => x.id === id);
  const l = report?.agents?.agents[id];
  const h = l?.state === 'online' ? l.health : undefined;
  const [confirmRemove, setConfirmRemove] = useState(false);
  const set = (fn: (x: typeof a) => void) => edit((d) => fn(agentsOf(d).find((x) => x.id === id)!));
  const sources = def.sources.filter((s) => s.runsOn === 'agent' && s.agentId === id);
  const cameras = (def.cameras ?? []).filter((c) => c.stream?.kind === 'rtsp' && c.stream.agentId === id);
  const others = (def.agents ?? []).filter((x) => x.id !== id);
  const tone = a.enabled ? agentTone(l, live) : 'off';

  const newCode = async () => {
    const code = pairingCode();
    const codeHash = await hashCode(code);
    set((x) => {
      x.pairing = { codeHash, expiresAt: Date.now() + PAIRING_HOURS * 3600e3 };
      delete x.keyFingerprint;
    });
    shownCode.set(id, code);
    notify('New pairing code in the draft. The old key stops working when you publish.');
  };

  const approve = () => {
    const fp = l!.pending!.fingerprint;
    set((x) => {
      x.keyFingerprint = fp;
      delete x.pairing;
    });
    shownCode.clear(id);
    notify('Approved in the draft. Publish to let the agent in.');
  };

  const pairedNow = !!a.keyFingerprint && a.keyFingerprint === pub?.keyFingerprint;
  const outdated = l?.version && versionCmp(l.version, AGENT_VERSION) < 0;

  return (
    <div className="max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Icon name="server" className="h-5 w-5 text-amber" />
        <input aria-label="Agent name" className="min-w-0 rounded bg-transparent text-[18px] font-semibold outline-none hover:bg-ink-800/60 focus:bg-ink-800" value={a.label} onChange={(e) => set((x) => (x.label = e.target.value))} />
        <span className="font-mono text-[11px] text-ink-400">{a.id}</span>
        <Chip tone={tone === 'ok' ? 'ok' : tone === 'warn' ? 'warn' : tone === 'alarm' ? 'alarm' : 'muted'}>{a.enabled ? agentStateText(l, live, !!a.keyFingerprint) : 'switched off'}</Chip>
        {a.keyFingerprint ? <Chip tone="info">paired</Chip> : <Chip>not paired</Chip>}
        <span className="ml-auto flex items-center gap-1.5">
          <Button kind="outline" icon={a.enabled ? 'pause' : 'play'} onClick={() => set((x) => (x.enabled = !x.enabled))}>
            {a.enabled ? 'Switch off' : 'Switch on'}
          </Button>
          {confirmRemove ? (
            <>
              <Button
                kind="danger"
                onClick={() => {
                  edit((d) => {
                    d.agents = agentsOf(d).filter((x) => x.id !== id);
                    for (const s of d.sources) if (s.agentId === id) delete s.agentId;
                    for (const c of d.cameras ?? []) if (c.stream?.agentId === id) delete c.stream.agentId;
                  });
                  shownCode.clear(id);
                }}
              >
                Remove (its sources wait for another agent)
              </Button>
              <Button onClick={() => setConfirmRemove(false)}>Cancel</Button>
            </>
          ) : (
            <Button kind="ghost" icon="trash" title="Remove agent" onClick={() => setConfirmRemove(true)} />
          )}
        </span>
      </div>

      {l?.reason && l.state !== 'online' && live && (
        <div className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-[12px]">
          <Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
          <span>
            <b className="font-medium">Last word from the link:</b> {l.reason}
          </span>
        </div>
      )}

      {l?.pending && live && (
        <Card title="Pairing request" icon="warning" className="border-warn/40">
          <div className="space-y-3 p-3.5 text-[12px]">
            <p className="leading-relaxed text-ink-300">
              An agent with a valid pairing code asks to join as <b className="text-ink-100">{a.label}</b>. Check that the fingerprint matches the one in the agent's log (<span className="font-mono">docker logs twin-agent-{a.id}</span>) before approving.
            </p>
            <div className="grid grid-cols-[130px_1fr] gap-y-1">
              <span className="text-ink-400">Key fingerprint</span>
              <span className="font-mono text-[13px] tracking-wide text-ink-100">{showFingerprint(l.pending.fingerprint)}</span>
              <span className="text-ink-400">Machine</span>
              <span>
                {l.pending.host.name} · {l.pending.host.os} · {l.pending.host.arch} · {l.pending.host.cpus} CPU · {bytes(l.pending.host.memMb * 1048576)}
                {l.pending.host.container ? ' · container' : ''}
              </span>
              <span className="text-ink-400">Address</span>
              <span className="font-mono">{l.pending.ip || '—'}</span>
              <span className="text-ink-400">Agent version</span>
              <span>{l.pending.version}</span>
              <span className="text-ink-400">Asked</span>
              <span>{ago(l.pending.at)}</span>
            </div>
            <div className="flex items-center gap-2">
              <Button kind="primary" icon="check" onClick={approve}>
                Approve this machine
              </Button>
              <span className="text-[11.5px] text-ink-400">Goes into the draft; the agent is let in when you publish.</span>
            </div>
          </div>
        </Card>
      )}

      {a.keyFingerprint && !pairedNow && !l?.pending && (
        <div className="flex items-start gap-2 rounded-lg border border-cctv/30 bg-cctv/5 px-3 py-2 text-[12px]">
          <Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-cctv" />
          Approved in the draft (key {showFingerprint(a.keyFingerprint).slice(0, 19)}…). Publish to let the agent in.
        </div>
      )}

      {(!a.keyFingerprint || !pairedNow) && !l?.pending && <Install agent={a} onNewCode={() => void newCode()} />}

      {l?.state === 'online' && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Version" value={l.version ?? '—'} sub={outdated ? `${AGENT_VERSION} available` : 'up to date'} tone={outdated ? 'warn' : undefined} />
          <Stat label="Buffered" value={h ? h.buffer.records.toLocaleString() : '—'} sub={h ? `${bytes(h.buffer.bytes)} of ${h.buffer.capMb} MB${h.buffer.oldest ? ` · oldest ${ago(h.buffer.oldest)}` : ''}${h.buffer.dropped ? ` · ${h.buffer.dropped.toLocaleString()} dropped` : ''}` : undefined} tone={h?.buffer.dropped ? 'alarm' : h && h.buffer.records > 1000 ? 'warn' : undefined} />
          <Stat label="CPU · memory" value={h ? `${Math.round(h.cpu * 100)}%` : '—'} sub={h ? `${h.rssMb} MB of ${bytes(h.host.memMb * 1048576)} · ${h.host.cpus} CPU` : undefined} tone={h && h.cpu > 0.8 ? 'warn' : undefined} />
          <Stat label="Link" value={l.rttMs != null ? `${l.rttMs} ms` : '—'} sub={`connected ${l.connectedAt ? ago(l.connectedAt) : '—'}${h ? ` · ${h.link.reconnects} reconnect${h.link.reconnects === 1 ? '' : 's'}` : ''}`} />
        </div>
      )}
      {l?.state === 'online' && h && (
        <p className="text-[11.5px] text-ink-400">
          {h.host.name} · {h.host.os} {h.host.arch}
          {h.host.container ? ' · container' : ''} · up {span(Date.now() - h.startedAt)} · {l.records.toLocaleString()} records received since the Console started · address {l.ip || '—'}
        </p>
      )}
      {outdated && l?.state === 'online' && (
        <div className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-[12px] leading-relaxed">
          <Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
          <span>
            Version {AGENT_VERSION} is available (this agent runs {l.version}). Pull the new image and recreate the container; the data volume keeps its key, buffer and settings:{' '}
            <span className="font-mono text-ink-100">docker compose pull && docker compose up -d</span>
          </span>
        </div>
      )}

      <Card title={`Sources on this agent (${sources.length})`} icon="database">
        {sources.length ? (
          <table className="w-full text-[12px]">
            <tbody>
              {sources.map((s) => {
                const st = report?.sources.find((x) => x.sourceId === s.id);
                return (
                  <tr key={s.id} className="border-t border-ink-800 first:border-t-0">
                    <td className="px-3.5 py-2">
                      <button className="text-ink-100 hover:underline" onClick={() => select({ kind: 'source', id: s.id }, 'sources')}>
                        {s.label}
                      </button>
                      <div className="font-mono text-[10.5px] text-ink-500">{s.connector}</div>
                    </td>
                    <td className="px-2 py-2">{!s.enabled ? <Chip>paused</Chip> : live && st ? <Chip tone={st.state === 'ok' ? 'ok' : st.state === 'degraded' ? 'warn' : 'alarm'}>{st.state}</Chip> : <Chip>—</Chip>}</td>
                    <td className="px-2 py-2 text-ink-300">{live && st ? `${st.rate ? `${st.rate}/s · ` : ''}last ${ago(st.lastSeen)}` : ''}</td>
                    <td className="max-w-[260px] truncate px-2 py-2 text-[11px] text-ink-400" title={st?.lastError}>
                      {live ? st?.lastError : ''}
                    </td>
                    <td className="px-3.5 py-2 text-right">
                      {others.length > 0 && (
                        <select
                          aria-label={`Move ${s.label} to another agent`}
                          className="field field-sm !w-auto"
                          value=""
                          onChange={(e) => {
                            const to = e.target.value;
                            if (!to) return;
                            edit((d) => (d.sources.find((x) => x.id === s.id)!.agentId = to));
                            notify(`${s.label} moves to ${others.find((o) => o.id === to)?.label} when you publish. Set its passwords on that agent too.`);
                          }}
                        >
                          <option value="">Move to…</option>
                          {others.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="p-3.5 text-[12px] text-ink-400">
            None yet. In <button className="text-cctv hover:underline" onClick={() => select(null, 'sources')}>Sources</button>, add an OPC UA, Modbus or SQL source (or REST / MQTT on the site network) and choose this agent under "Runs on".
          </p>
        )}
      </Card>

      <Card title={`Cameras relayed (${cameras.length})`} icon="cctv">
        {cameras.length ? (
          <table className="w-full text-[12px]">
            <tbody>
              {cameras.map((c) => {
                const cs = h?.cameras[c.id];
                return (
                  <tr key={c.id} className="border-t border-ink-800 first:border-t-0">
                    <td className="px-3.5 py-2">
                      <button className="text-ink-100 hover:underline" onClick={() => select(null, 'cameras')}>
                        {c.label}
                      </button>
                      <div className="font-mono text-[10.5px] text-ink-500">{c.stream?.url?.replace(/\/\/[^@/]*@/, '//')}</div>
                    </td>
                    <td className="px-2 py-2">{!c.enabled ? <Chip>off</Chip> : cs ? <Chip tone={cs.state === 'ok' ? 'ok' : cs.state === 'starting' ? 'warn' : 'alarm'}>{cs.state}</Chip> : <Chip>—</Chip>}</td>
                    <td className="px-2 py-2 text-ink-300">{cs ? [cs.codec?.toUpperCase(), `${cs.segments} segments`, `last ${ago(cs.lastSegmentAt)}`].filter(Boolean).join(' · ') : ''}</td>
                    <td className="max-w-[280px] truncate px-3.5 py-2 text-[11px] text-ink-400" title={cs?.error}>
                      {cs?.error}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="p-3.5 text-[12px] text-ink-400">
            None. In <button className="text-cctv hover:underline" onClick={() => select(null, 'cameras')}>Cameras & AI</button>, set a camera's stream to RTSP and choose this agent. "Find cameras" below lists ONVIF cameras the agent can see.
          </p>
        )}
      </Card>

      <AgentTools agentId={id} online={live && l?.state === 'online'} />

      <Card title="Settings" icon="edit">
        <div className="max-w-xl p-3.5 text-[12px]">
          <Row label="Location">
            <TextIn label="Location" value={a.location} placeholder="e.g. CPP control room, rack 2" onChange={(v) => set((x) => (x.location = v || undefined))} />
          </Row>
          <Row label="Buffer" hint="Records kept on the agent's disk while the link is down. When full, the oldest go first.">
            <div className="flex items-center gap-1.5">
              <NumIn label="Buffer size" className="!w-[90px]" value={a.bufferMb} placeholder="500" onChange={(v) => set((x) => (x.bufferMb = v))} />
              <span className="text-ink-400">MB on the agent's disk</span>
            </div>
          </Row>
          <Row label="Key">
            {a.keyFingerprint ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11.5px] text-ink-200">{showFingerprint(a.keyFingerprint)}</span>
                <Button kind="outline" onClick={() => void newCode()} title="For a replaced machine or a lost data volume: the old key stops working">
                  New pairing code
                </Button>
              </div>
            ) : (
              <span className="text-ink-400">Not paired yet</span>
            )}
          </Row>
        </div>
      </Card>
    </div>
  );
}
