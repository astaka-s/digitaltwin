import type { ConnectorEnv } from './connectors';
import { EventHub } from './events';
import type { Platform } from './platform';
import { ApiHandler, startBrowserApiBridge } from './api';
import { WebhookDispatcher } from './webhooks';

/** Events, webhooks and the API for one running platform, following the published definitions. */
export function startIntegrations(p: Platform, workspace: string, env: ConnectorEnv, o: { browserBridge?: boolean; deliverWebhooks?: boolean } = {}) {
  const events = new EventHub(p, workspace);
  const webhooks = new WebhookDispatcher(events, env);
  webhooks.setActive(o.deliverWebhooks ?? true);
  const api = new ApiHandler(p);
  const apply = () => webhooks.load(p.definition.integrations?.webhooks ?? []);
  apply();
  const off = p.registry.subscribe(apply);
  const bridge = o.browserBridge ? startBrowserApiBridge(api, workspace) : () => {};
  return {
    events,
    webhooks,
    api,
    stop() {
      off();
      bridge();
      webhooks.stop();
    },
  };
}
