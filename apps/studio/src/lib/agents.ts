import type { AgentCall, AgentDef, PackageDef } from '@platform/contracts';
import { callBrowserAgent, normaliseCode, sha256HexBytes } from '@platform/runtime';
import { WORKSPACE } from '../state/studio';

export const agentsOf = (d: PackageDef): AgentDef[] => (d.agents ??= []);

/** The secret holding the workspace's relay key, in this browser's store (the Console reads the same store). */
export const RELAY_KEY_SECRET = 'relay.key';
export const DEV_RELAY = 'ws://localhost:8787';
export const AGENT_IMAGE = 'twin-agent:0.6.0';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** A one-time pairing code like K7QM-3XRT (no 0/O or 1/I to misread). */
export function pairingCode() {
  const b = crypto.getRandomValues(new Uint8Array(8));
  const s = [...b].map((x) => ALPHABET[x % ALPHABET.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}
export const hashCode = (code: string) => sha256HexBytes(normaliseCode(code));
export const PAIRING_HOURS = 24;

/** Shown once after it is made; kept for this browser session so the install steps stay readable. */
export const shownCode = {
  get: (agentId: string) => sessionStorage.getItem(`agent.code.${WORKSPACE}.${agentId}`),
  set: (agentId: string, code: string) => sessionStorage.setItem(`agent.code.${WORKSPACE}.${agentId}`, code),
  clear: (agentId: string) => sessionStorage.removeItem(`agent.code.${WORKSPACE}.${agentId}`),
};

/** Inside a container, "localhost" is the container itself: the host is host.docker.internal. */
export const forDocker = (url: string) => url.replace(/\/\/(localhost|127\.0\.0\.1)(?=[:/]|$)/, '//host.docker.internal');

export function dockerRun(a: AgentDef, relay: string, code: string | null) {
  const name = `twin-agent-${a.id}`;
  const lines = [
    `docker run -d --name ${name} --restart unless-stopped`,
    `  -v ${name}:/data`,
    `  -e TWIN_RELAY=${forDocker(relay)}`,
    `  -e TWIN_WORKSPACE=${WORKSPACE}`,
    `  -e TWIN_AGENT_ID=${a.id}`,
    ...(code ? [`  -e TWIN_PAIRING_CODE=${code}`] : []),
    `  ${AGENT_IMAGE}`,
  ];
  return lines.join(' \\\n');
}

export function composeFile(a: AgentDef, relay: string, code: string | null) {
  return `services:
  agent:
    image: ${AGENT_IMAGE}
    container_name: twin-agent-${a.id}
    restart: unless-stopped
    environment:
      TWIN_RELAY: ${forDocker(relay)}
      TWIN_WORKSPACE: ${WORKSPACE}
      TWIN_AGENT_ID: ${a.id}${code ? `\n      TWIN_PAIRING_CODE: ${code}   # only for the first connection` : ''}
      # Site passwords stay here: TWIN_SECRET_<NAME>: ..., or /data/secrets.json
    volumes:
      - agent-data:/data
    # network_mode: host   # needed only for "Find cameras" (multicast)
volumes:
  agent-data:
`;
}

export const callAgent = <T,>(agentId: string, call: AgentCall, timeoutMs = 35_000) => callBrowserAgent<T>(WORKSPACE, { agentId, call }, timeoutMs);

/** -1, 0 or 1, comparing dotted versions. */
export function versionCmp(a: string, b: string) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0) ? -1 : 1;
  return 0;
}

export const bytes = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`);

export const span = (ms: number) => {
  const s = Math.round(ms / 1000);
  if (s < 90) return `${s} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  if (s < 172800) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} days`;
};
