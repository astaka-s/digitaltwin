import type { ConnectorManifest } from '@platform/contracts';
import type { Connector } from '@platform/runtime';
import { fileConnector } from './file';
import { mqttConnector } from './mqtt';
import { restConnector } from './rest';
import { edgeAiManifest, serverManifests, simulatorManifest } from './catalog';

/** Connectors this browser runtime can run. */
export const browserConnectors: Connector[] = [restConnector, mqttConnector, fileConnector];

/** Everything a source can be made from, including what needs the server or an agent. */
export const catalog: ConnectorManifest[] = [...browserConnectors.map((c) => c.manifest), ...serverManifests, simulatorManifest, edgeAiManifest];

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
  demo: 'Demo',
};

export { restConnector, mqttConnector, fileConnector, simulatorManifest, edgeAiManifest, serverManifests };
export { envelope, errMsg, slug } from './common';
