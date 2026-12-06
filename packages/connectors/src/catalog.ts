import type { ConnectorManifest } from '@platform/contracts';
import { recordSettings } from './common';

/**
 * Connectors that run on the server runtime or an on-site agent: they need
 * inbound endpoints, database drivers or plant-network access that a browser
 * cannot have. Sources can be set up now; they start when that runtime is
 * connected (Agents tab).
 */
export const simulatorManifest: ConnectorManifest = {
  id: 'simulator',
  label: 'Site simulator',
  version: '1.0.0',
  icon: 'play',
  protocol: 'Built in',
  category: 'demo',
  description: 'Simulated fleet telematics, plant PLCs, thermal cameras and AI detections for demos and training.',
  settingsSchema: {
    type: 'object',
    properties: { speed: { type: 'number', title: 'Speed multiplier', default: 1, minimum: 0.25, maximum: 8 } },
  },
  capabilities: ['stream', 'command'],
  runsOn: ['browser'],
};

/** Demo video-analytics engine: detections from the simulated cameras of the 3D site. */
export const edgeAiManifest: ConnectorManifest = {
  id: 'edge-ai-demo',
  label: 'Edge AI analytics (demo)',
  version: '1.0.0',
  icon: 'cctv',
  protocol: 'Built in',
  category: 'demo',
  description: 'Detections (people, PPE, vehicles, smoke, spillage) from the simulated site cameras, with realistic false alarms.',
  settingsSchema: {
    type: 'object',
    properties: { falseAlarms: { type: 'number', title: 'False alarms per camera per minute', default: 2, minimum: 0, maximum: 20 } },
  },
  capabilities: ['stream'],
  runsOn: ['browser'],
};

export const serverManifests: ConnectorManifest[] = [
  {
    id: 'webhook',
    label: 'Webhook (push)',
    version: '1.0.0',
    icon: 'bolt',
    protocol: 'HTTPS POST / JSON',
    category: 'api',
    description: 'Other systems push records to a unique address: video-analytics events, ERP notifications, form submissions.',
    settingsSchema: {
      type: 'object',
      properties: {
        secretHeader: { type: 'string', title: 'Shared secret', format: 'secret', description: 'Senders include it in the X-Signature header.' },
        recordsPath: { type: 'string', title: 'Records at' },
        ...recordSettings,
      },
    },
    capabilities: ['stream', 'preview'],
    runsOn: ['cloud'],
  },
  {
    id: 'sql',
    label: 'SQL database',
    version: '1.0.0',
    icon: 'database',
    protocol: 'PostgreSQL, SQL Server, MySQL, Oracle',
    category: 'database',
    description: 'Read tables or a query on a schedule: dispatch and fleet databases, historian exports, maintenance systems.',
    settingsSchema: {
      type: 'object',
      required: ['engine', 'host', 'database', 'query'],
      properties: {
        engine: { type: 'string', title: 'Database', enum: ['postgres', 'sqlserver', 'mysql', 'oracle'], 'x-labels': ['PostgreSQL', 'SQL Server', 'MySQL / MariaDB', 'Oracle'], default: 'postgres' },
        host: { type: 'string', title: 'Host' },
        port: { type: 'number', title: 'Port' },
        database: { type: 'string', title: 'Database name' },
        username: { type: 'string', title: 'Username' },
        password: { type: 'string', title: 'Password', format: 'secret' },
        query: { type: 'string', title: 'Query', description: 'Use :since for incremental reads, e.g. … WHERE updated_at > :since', 'x-multiline': true },
        ...recordSettings,
        pollSeconds: { type: 'number', title: 'Read every (seconds)', default: 60, minimum: 5 },
      },
    },
    capabilities: ['test', 'discover', 'preview', 'read'],
    runsOn: ['cloud', 'agent'],
  },
  {
    id: 'opcua',
    label: 'OPC UA',
    version: '1.0.0',
    icon: 'plant',
    protocol: 'OPC UA (IEC 62541)',
    category: 'sensors',
    description: 'PLCs and SCADA in the plant: crusher, conveyors, CPP. Browse the address space and subscribe to tags.',
    settingsSchema: {
      type: 'object',
      required: ['endpoint'],
      properties: {
        endpoint: { type: 'string', title: 'Endpoint', description: 'opc.tcp://10.0.0.5:4840' },
        security: { type: 'string', title: 'Security', enum: ['none', 'sign', 'sign-encrypt'], 'x-labels': ['None', 'Sign', 'Sign and encrypt'], default: 'sign-encrypt' },
        username: { type: 'string', title: 'Username' },
        password: { type: 'string', title: 'Password', format: 'secret' },
        nodes: { type: 'string', title: 'Tags', description: 'Node ids or browse paths, one per line', 'x-multiline': true },
      },
    },
    capabilities: ['test', 'discover', 'stream'],
    runsOn: ['agent'],
  },
  {
    id: 'modbus',
    label: 'Modbus TCP',
    version: '1.0.0',
    icon: 'bolt',
    protocol: 'Modbus TCP',
    category: 'sensors',
    description: 'Older PLCs, pumps, weighbridge indicators and meters.',
    settingsSchema: {
      type: 'object',
      required: ['host'],
      properties: {
        host: { type: 'string', title: 'Host' },
        port: { type: 'number', title: 'Port', default: 502 },
        unitId: { type: 'number', title: 'Unit id', default: 1 },
        registers: { type: 'string', title: 'Registers', description: 'name=address:type, one per line, e.g. sumpLevel=40001:float32', 'x-multiline': true },
        pollSeconds: { type: 'number', title: 'Read every (seconds)', default: 2, minimum: 0.5 },
      },
    },
    capabilities: ['test', 'stream'],
    runsOn: ['agent'],
  },
  {
    id: 'onvif',
    label: 'IP cameras (ONVIF / RTSP)',
    version: '1.0.0',
    icon: 'cctv',
    protocol: 'ONVIF Profile S/T · RTSP',
    category: 'cameras',
    description: 'Finds cameras on the site network, reads their streams and PTZ position, and relays video to browsers as WebRTC or HLS.',
    settingsSchema: {
      type: 'object',
      properties: {
        subnet: { type: 'string', title: 'Search the network', description: 'e.g. 10.20.0.0/24. Empty: the agent\'s own network.' },
        username: { type: 'string', title: 'Camera user' },
        password: { type: 'string', title: 'Camera password', format: 'secret' },
        relay: { type: 'string', title: 'Send video to browsers as', enum: ['webrtc', 'hls'], 'x-labels': ['WebRTC (low delay)', 'HLS (works everywhere)'], default: 'webrtc' },
      },
    },
    capabilities: ['test', 'discover', 'stream'],
    runsOn: ['agent'],
  },
];
