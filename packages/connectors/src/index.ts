import type { ConnectorManifest } from '@platform/contracts';
import type { Connector } from '@platform/runtime';
import { fileConnector } from './file';
import { mqttConnector } from './mqtt';
import { restConnector } from './rest';
import { erpConnector } from './erp/read';
import { dmsDemoConnector } from './dms/feed';
import { trackerDemoConnector } from './tracker/feed';
import { edgeAiManifest, serverManifests, simulatorManifest } from './catalog';
import { aempManifest } from './aemp/fleet';
import { teltonikaConnector } from './router/teltonika';

/** Connectors this browser runtime can run. */
export const browserConnectors: Connector[] = [restConnector, mqttConnector, fileConnector, erpConnector, dmsDemoConnector, trackerDemoConnector, teltonikaConnector];

/** Everything a source can be made from, including what needs the server or an agent. */
export const catalog: ConnectorManifest[] = [...browserConnectors.map((c) => c.manifest), ...serverManifests, aempManifest, simulatorManifest, edgeAiManifest];

export const CATEGORY_LABELS: Record<ConnectorManifest['category'], string> = {
  sensors: 'Sensors and PLCs',
  database: 'Databases',
  api: 'APIs',
  files: 'Files',
  cameras: 'Cameras',
  'video-analytics': 'Video analytics',
  erp: 'ERP and business systems',
  forms: 'Forms',
  external: 'External data',
  network: 'Servers and network',
  demo: 'Demo',
};

export { restConnector, mqttConnector, fileConnector, erpConnector, simulatorManifest, edgeAiManifest, serverManifests };
export { envelope, errMsg, slug } from './common';
export { erpFetch, joinUrl, listOf, nextOf, cleanRecord, erpError } from './erp/client';
export { SandboxErp, sandboxFor, type SandboxSeed } from './erp/sandbox';
export { ERP_ENTITIES } from './erp/read';
export { ERP_OPERATIONS, operationsFor, flavourOf, resultOf, renderTemplate, TEMPLATE_HELP, type ErpFlavour, type ErpOperationSpec, type TemplateContext } from './erp/operations';
export { ERP_RECIPES, applyRecipe, recipeBlocked, WORK_ORDER_TYPE, type ErpRecipe } from './erp/recipes';
export { dmsDemoConnector, DmsFeed, DMS_STREAMS, DRIVER_STATES, type DriverState } from './dms/feed';
export { applyDmsKit, dmsKitBlocked, dmsSource, DMS_EXAMPLES, DMS_INTERFACE, DMS_INTERFACE_DEF, DMS_LINK, DMS_PROPERTIES, DMS_RULES, DMS_SOURCE, OPERATOR_TYPE, OPERATOR_TYPE_DEF, type DmsFeedKind, type DmsKitOptions } from './dms/kit';

export { trackerDemoConnector, TrackerFeed, TRACKER_STREAM, TRACKER_EXAMPLE } from './tracker/feed';
export * from './tracker/kit';
export { aempConnector, aempManifest, parseFleet, readFleet, fleetUrl, AEMP_STREAM, AEMP_FIELDS, type MachineRecord } from './aemp/fleet';
export * from './aemp/kit';
export { teltonikaConnector, teltonikaManifest, RouterPoller, ROUTER_STREAM, ROUTER_PARAMS, ROUTER_FIELDS, type RouterRecord } from './router/teltonika';
export * from './router/kit';
export * from './power/kit';
