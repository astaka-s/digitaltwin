import { BrowserFileStore, BrowserRegistryStorage, BrowserSecretStore, envFrom, Platform, startBrowserApiBridge, startBrowserReporter, startIntegrations } from '@platform/runtime';
import { browserConnectors } from '@platform/connectors';
import { setPlatform } from '@platform/sdk';
import { coalMining, DEMO_SOURCE, functions } from '@platform/coal-mining';
import { simulatorConnector } from '../demo/simulatorConnector';

/**
 * The Console's platform: the published definitions for this workspace, the
 * connectors installed in this runtime, and the package functions. In the
 * public demo everything runs in the browser; on a real site the same runtime
 * runs on a server or an on-site agent and the Console reads it over the API.
 */

export const WORKSPACE = 'block-a';
/** Embedded views (?embed=…) run their own runtime for display only: no reports, no API, no webhooks. */
export const IS_EMBED = new URLSearchParams(location.search).has('embed');
const env = envFrom(new BrowserSecretStore(WORKSPACE), new BrowserFileStore(WORKSPACE));

export const twin = new Platform({
  seed: coalMining,
  storage: new BrowserRegistryStorage(WORKSPACE),
  connectors: [simulatorConnector, ...browserConnectors],
  // Secrets and uploaded files stay in this browser; definitions only reference them.
  env,
  functions,
  actor: 'operator',
});
setPlatform(twin);

/**
 * Events, webhooks and the API. One Console per browser, the holder of a Web
 * Lock, is the primary: it delivers webhooks, answers API calls and reports to
 * the Studio. Other open tabs only display, so nothing is sent or run twice;
 * when the primary closes, the next tab takes over.
 */
export const integrations = startIntegrations(twin, WORKSPACE, env, { browserBridge: false, deliverWebhooks: false });
const becomePrimary = () => {
  integrations.webhooks.setActive(true);
  startBrowserApiBridge(integrations.api, WORKSPACE);
  // Health, samples, recent actions, webhook deliveries and API calls for the Studio.
  startBrowserReporter(twin, WORKSPACE, 'Console (browser)', 2000, () => ({
    webhooks: { deliveries: integrations.webhooks.deliveries.slice(-40), stats: Object.fromEntries(integrations.webhooks.stats) },
    api: integrations.api.log.slice(-40),
  }));
};
if (!IS_EMBED) {
  if (navigator.locks) void navigator.locks.request(`platform.primary.${WORKSPACE}`, () => (becomePrimary(), new Promise<never>(() => {})));
  else becomePrimary();
}

/** Object types the 3D scene draws as moving vehicles. */
export const VEHICLE_TYPES = ['haul-truck', 'coal-tipper'];

export const isVehicle = (id: string | undefined) => {
  const o = id ? twin.get(id) : undefined;
  return !!o && VEHICLE_TYPES.includes(o.type);
};

/** Demo-only: inject a fault through the simulator source (Simulation panel, Settings menu). */
export const triggerDemoFault = (kind: string) => twin.command(DEMO_SOURCE, 'triggerFault', kind);
