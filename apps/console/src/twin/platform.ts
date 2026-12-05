import { BrowserFileStore, BrowserRegistryStorage, BrowserSecretStore, envFrom, Platform, startBrowserReporter } from '@platform/runtime';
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

export const twin = new Platform({
  seed: coalMining,
  storage: new BrowserRegistryStorage(WORKSPACE),
  connectors: [simulatorConnector, ...browserConnectors],
  // Secrets and uploaded files stay in this browser; definitions only reference them.
  env: envFrom(new BrowserSecretStore(WORKSPACE), new BrowserFileStore(WORKSPACE)),
  functions,
  actor: 'operator',
});
setPlatform(twin);
// Health, samples and recent actions for the Studio (Sources, Ontology, Overview tabs).
startBrowserReporter(twin, WORKSPACE);

/** Object types the 3D scene draws as moving vehicles. */
export const VEHICLE_TYPES = ['haul-truck', 'coal-tipper'];

export const isVehicle = (id: string | undefined) => {
  const o = id ? twin.get(id) : undefined;
  return !!o && VEHICLE_TYPES.includes(o.type);
};

/** Demo-only: inject a fault through the simulator source (Simulation panel, Settings menu). */
export const triggerDemoFault = (kind: string) => twin.command(DEMO_SOURCE, 'triggerFault', kind);
