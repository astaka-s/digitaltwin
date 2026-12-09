import type { ConnectionTest, ConnectorManifest, Discovery, SourceDef } from '@platform/contracts';
import { browserConnectors, catalog } from '@platform/connectors';
import { BrowserFileStore, BrowserSecretStore, callBrowserAgent, envFrom, resolveSettings, withErpSystem, type Connector } from '@platform/runtime';
import { useStudio, WORKSPACE } from '../state/studio';

/**
 * The Studio runs the same connector code as the runtime to test a connection
 * and discover streams before anything is saved. Secrets and files live in
 * this browser's stores; the definition only references them.
 */
export const secrets = new BrowserSecretStore(WORKSPACE);
export const files = new BrowserFileStore(WORKSPACE);
export const env = envFrom(secrets, files);

const plugins = new Map<string, Connector>(browserConnectors.map((c) => [c.manifest.id, c]));
export const manifestOf = (id: string): ConnectorManifest | undefined => catalog.find((m) => m.id === id);
/** Connectors the Studio can test and discover with right here. */
export const testable = (id: string) => plugins.get(id);
export const runsInBrowser = (id: string) => !!manifestOf(id)?.runsOn.includes('browser');

/** Agent-run sources are tested by their agent (through the Console that holds the relay link). */
const viaAgent = (connector: string, settings: Record<string, unknown>): SourceDef => ({ id: 'preview', label: 'Preview', connector, settings: withSystem(connector, settings), streams: [], runsOn: 'agent', enabled: true });

/** ERP sources name a system defined under Integrations; its address and sign-in go with the settings. */
function withSystem(connector: string, settings: Record<string, unknown>) {
  if (connector !== 'erp') return settings;
  const s = useStudio.getState();
  const def = s.draft ?? s.published.definition;
  return withErpSystem({ id: 'preview', label: '', connector, settings, streams: [], enabled: true }, def.integrations?.erpSystems ?? []).settings;
}

/** Can the Studio test this source now: in this browser, or through its agent? */
export const canTest = (connector: string, runsOn: SourceDef['runsOn'], agentId?: string) => (runsOn === 'agent' ? !!agentId && !!manifestOf(connector)?.runsOn.includes('agent') : runsInBrowser(connector) && !!testable(connector));

export async function testSource(connector: string, settings: Record<string, unknown>, agentId?: string): Promise<ConnectionTest> {
  if (agentId) {
    try {
      return await callBrowserAgent<ConnectionTest>(WORKSPACE, { agentId, call: { op: 'test', source: viaAgent(connector, settings) } });
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  }
  const p = plugins.get(connector);
  if (!p?.test) return { ok: false, message: 'This connector is tested from the server or agent it runs on.' };
  return p.test(resolveSettings(withSystem(connector, settings), env), env);
}

export async function discoverSource(connector: string, settings: Record<string, unknown>, agentId?: string): Promise<Discovery> {
  if (agentId) return callBrowserAgent<Discovery>(WORKSPACE, { agentId, call: { op: 'discover', source: viaAgent(connector, settings) } }, 45_000);
  const p = plugins.get(connector);
  if (!p?.discover) throw new Error('This connector discovers streams from the server or agent it runs on.');
  return p.discover(resolveSettings(withSystem(connector, settings), env), env);
}

/** Default values from the settings schema. */
export function defaults(m: ConnectorManifest): Record<string, unknown> {
  const props = (m.settingsSchema.properties ?? {}) as Record<string, { default?: unknown }>;
  return Object.fromEntries(Object.entries(props).filter(([, p]) => p.default !== undefined).map(([k, p]) => [k, p.default]));
}

/** Required settings that are empty. */
export function missingSettings(m: ConnectorManifest | undefined, s: Record<string, unknown>): string[] {
  if (!m) return [];
  const req = (m.settingsSchema.required ?? []) as string[];
  const props = (m.settingsSchema.properties ?? {}) as Record<string, { title?: string }>;
  return req.filter((k) => s[k] === undefined || s[k] === '' || s[k] === null).map((k) => props[k]?.title ?? k);
}

export const newSourceId = (label: string, taken: SourceDef[]) => {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'source';
  let id = base;
  for (let i = 2; taken.some((s) => s.id === id); i++) id = `${base}-${i}`;
  return id;
};
