import { BrowserAssetStore, BrowserEditsStorage, BrowserHistorianStorage, BrowserFileStore, BrowserOutboxStorage, startBrowserOpsService, BrowserRegistryStorage, BrowserSecretStore, envFrom, Platform, startBrowserAgentService, startBrowserApiBridge, startBrowserMediaService, startBrowserReporter, startIntegrations, viewableStream } from '@platform/runtime';
import { browserConnectors, erpFetch } from '@platform/connectors';
import type { ErpRequest, ErpResponse, ErpSystemDef, CameraDef } from '@platform/contracts';
import { setPlatform } from '@platform/sdk';
import { INDUSTRY, INDUSTRY_DEMO_SOURCE, INDUSTRY_FUNCTIONS, INDUSTRY_PACKAGE, vehicleTypes } from '../industry';
import { syncCctv } from '../data/cctvConfig';
import { heightAt } from '../scene/terrain/heightfield';
import { twinApi } from '../scene/twinApi';
import { WORKSPACE } from './workspace';

/**
 * The Console's platform: the published definitions for this workspace, the
 * connectors installed in this runtime, and the package functions. In the
 * public demo everything runs in the browser; on a real site the same runtime
 * runs on a server or an on-site agent and the Console reads it over the API.
 */

export { WORKSPACE };
/** Embedded views (?embed=…) run their own runtime for display only: no reports, no API, no webhooks. */
export const IS_EMBED = new URLSearchParams(location.search).has('embed');
const env = envFrom(new BrowserSecretStore(WORKSPACE), new BrowserFileStore(WORKSPACE));

export const twin = new Platform({
  seed: INDUSTRY_PACKAGE,
  storage: new BrowserRegistryStorage(WORKSPACE),
  connectors: [...(INDUSTRY.demo?.connectors ?? []), ...browserConnectors],
  // Secrets and uploaded files stay in this browser; definitions only reference them.
  env,
  functions: INDUSTRY_FUNCTIONS,
  actor: 'operator',
  workspace: WORKSPACE,
  // ERP requests are shared by every tab of this browser (and the Studio); only the primary sends them.
  outbox: new BrowserOutboxStorage(WORKSPACE),
  // People's edits to objects (names, IDs, places) and renamed areas, shared by every tab.
  edits: new BrowserEditsStorage(WORKSPACE),
  // Past values the historian keeps (twin types connected to it in the Studio), in this browser.
  history: IS_EMBED ? undefined : new BrowserHistorianStorage(WORKSPACE),
});
if (!IS_EMBED) addEventListener('pagehide', () => void twin.historian.save());

/** Sends an ERP request from this browser, or through the on-site agent the system is reached by. */
async function sendErp(sys: ErpSystemDef, req: ErpRequest): Promise<ErpResponse> {
  if (sys.via !== 'agent') return erpFetch(sys, req, (n) => env.secret(n));
  const live = sys.agentId ? twin.agents.snapshot().agents[sys.agentId] : undefined;
  // Not sent at all: safe to try again later.
  if (!live || live.state !== 'online') return { status: 503, ok: false, body: null, ms: 0, error: `Agent ${sys.agentId ?? '(none chosen)'} is not online; the request waits.` };
  return (await twin.agents.call(sys.agentId!, { op: 'erp', system: sys, request: req }, 35_000)) as ErpResponse;
}
setPlatform(twin);

/** Models, imagery and elevation files of the Site & 3D library (shared with the Studio in this browser). */
export const assets = new BrowserAssetStore(WORKSPACE);

// Cameras come from the published definitions; alerts from cameras are placed on the terrain.
twin.video.groundAt = heightAt;
twin.video.load(twin.definition);
// RTSP cameras relayed by an on-site agent play from the relay as HLS.
// A position people set moves the mast (same heading, so it keeps looking the same way).
const placed = (c: CameraDef): CameraDef => {
  const p = twin.edits.of(c.id).position?.value;
  if (!Array.isArray(p) || p.length < 3 || !p.every((v) => Number.isFinite(v))) return c;
  const [x, up, z] = p as number[];
  return { ...c, x, z, ...(c.mountY !== undefined ? { mountY: up - c.mastHeight } : {}) };
};
const viewCameras = () =>
  (twin.definition.cameras ?? []).map(placed).map((c) => (c.stream ? { ...c, stream: viewableStream(c.stream, c.id, twin.definition.relay, WORKSPACE, (n) => env.secret(n)) } : c));
syncCctv(viewCameras());
twin.registry.subscribe(() => syncCctv(viewCameras()));
twin.edits.subscribe(() => syncCctv(viewCameras()));

/** Stills kept for recent detections, so a reviewer sees what the engine saw. */
const stills = new Map<string, string>();
let lastStill = 0;
const keepStill = (id: string, camera: string, important: boolean) => {
  const now = performance.now();
  if (!important && (now - lastStill < 1500 || Math.random() > 0.5)) return;
  const img = twinApi.get()?.snapshotCamera(camera, 480, 270);
  if (!img) return;
  lastStill = now;
  stills.set(id, img);
  if (stills.size > 40) stills.delete(stills.keys().next().value!);
};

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
  // On-site agents: only the primary holds the relay link (the relay keeps one platform connection per workspace).
  twin.agents.start();
  twin.outbox.start(sendErp);
  startBrowserAgentService(WORKSPACE, twin.agents);
  twin.video.onDetection((d) => keepStill(d.id, d.camera, d.output === 'alert' || d.confidence < 0.7));
  startBrowserMediaService(WORKSPACE, (r) => {
    const scene = twinApi.get();
    if (r.op === 'detection') return { image: stills.get(r.id) ?? null };
    if (!scene) return { image: null, error: 'The 3D view is not running in the Console.' };
    if (r.op === 'camera') return { image: scene.snapshotCamera(r.id, r.width, r.height) };
    return { image: scene.snapshotMap(r.minX, r.minZ, r.maxX, r.maxZ, r.width, r.height) };
  });
  // Health, samples, recent actions, webhook deliveries and API calls for the Studio.
  startBrowserReporter(twin, WORKSPACE, 'Console (browser)', 2000, () => ({
    webhooks: { deliveries: integrations.webhooks.deliveries.slice(-40), stats: Object.fromEntries(integrations.webhooks.stats) },
    api: integrations.api.log.slice(-40),
    video: {
      stats: Object.fromEntries(twin.video.stats),
      recent: twin.video.recent.slice(-60).map((d) => ({ ...d, still: stills.has(d.id) })),
    },
    agents: twin.agents.snapshot(),
    geofences: Object.fromEntries([...twin.geofences.stats].map(([id, s]) => [id, { ...s, ids: [...(twin.geofences.inside.get(id) ?? [])] }])),
  }));
};
if (!IS_EMBED) {
  startBrowserOpsService(twin, WORKSPACE);
  if (navigator.locks) void navigator.locks.request(`platform.primary.${WORKSPACE}`, () => (becomePrimary(), new Promise<never>(() => {})));
  else becomePrimary();
}

/** Object types that move with a GNSS position (the vehicle interface): the scene follows them and tracks their alerts. */
let vehicleCache: { def: unknown; ids: string[] } = { def: null, ids: [] };
export const vehicleTypeIds = () => {
  const def = twin.definition;
  if (vehicleCache.def !== def) vehicleCache = { def, ids: vehicleTypes(def).map((t) => t.id) };
  return vehicleCache.ids;
};

export const isVehicle = (id: string | undefined) => {
  const o = id ? twin.get(id) : undefined;
  return !!o && vehicleTypeIds().includes(o.type);
};

/**
 * Demo-only: inject a fault through the industry's simulator (Simulation panel,
 * Settings menu). The demo is split into several sources over one simulation:
 * any of them that is running takes the command.
 */
export const triggerDemoFault = (kind: string) => {
  if (!INDUSTRY_DEMO_SOURCE) return undefined;
  const demo = twin.definition.sources.find((s) => s.id === INDUSTRY_DEMO_SOURCE)?.connector;
  const running = new Set(twin.sourceStatus().filter((s) => s.state !== 'off' && s.state !== 'down').map((s) => s.sourceId));
  const id = [INDUSTRY_DEMO_SOURCE, ...twin.definition.sources.filter((s) => s.connector === demo).map((s) => s.id)].find((x) => running.has(x));
  return id ? twin.command(id, 'triggerFault', kind) : undefined;
};
