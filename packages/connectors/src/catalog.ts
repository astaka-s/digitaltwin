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
    protocol: 'PostgreSQL, SQL Server, MySQL / MariaDB',
    category: 'database',
    description: 'Read a table or query on a schedule from the site network: dispatch and fleet databases, weighbridge and lab systems, historian exports.',
    settingsSchema: {
      type: 'object',
      required: ['engine', 'host', 'database', 'query'],
      properties: {
        engine: { type: 'string', title: 'Database', enum: ['postgres', 'sqlserver', 'mysql'], 'x-labels': ['PostgreSQL', 'SQL Server', 'MySQL / MariaDB'], default: 'postgres' },
        host: { type: 'string', title: 'Host' },
        port: { type: 'number', title: 'Port', description: 'Empty: 5432, 1433 or 3306' },
        database: { type: 'string', title: 'Database name' },
        username: { type: 'string', title: 'Username', description: 'A read-only account.' },
        password: { type: 'string', title: 'Password', format: 'secret' },
        query: { type: 'string', title: 'Query', description: 'Use :since to read only new rows, e.g. SELECT * FROM tickets WHERE weighed_at > :since ORDER BY weighed_at', 'x-multiline': true },
        ...recordSettings,
        pollSeconds: { type: 'number', title: 'Read every (seconds)', default: 30, minimum: 2 },
        maxRows: { type: 'number', title: 'At most rows per read', default: 5000, 'x-advanced': true },
        tls: { type: 'boolean', title: 'Encrypt the connection (TLS)', default: false, 'x-advanced': true },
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
    description: 'PLCs and SCADA in the plant: pumps, conveyors, process lines. Browse the address space, subscribe to the tags you need, and monitor the PLC itself (online, response time, server state, clock).',
    settingsSchema: {
      type: 'object',
      required: ['endpoint'],
      properties: {
        endpoint: { type: 'string', title: 'Endpoint', description: 'opc.tcp://10.0.0.5:4840' },
        security: { type: 'string', title: 'Security', enum: ['none', 'sign', 'sign-encrypt'], 'x-labels': ['None', 'Sign', 'Sign and encrypt'], default: 'sign-encrypt' },
        username: { type: 'string', title: 'Username', description: 'Empty: anonymous.' },
        password: { type: 'string', title: 'Password', format: 'secret' },
        tags: { type: 'string', title: 'Tags', description: 'One per line: field = node id, e.g. amps = ns=2;s=CR01.Motor.Current. Discover lists the node ids. Empty: monitor the PLC only.', 'x-multiline': true },
        subject: { type: 'string', title: 'Object id', description: 'Which object these tags describe, e.g. CR-01.' },
        samplingMs: { type: 'number', title: 'Sample every (ms)', default: 1000, minimum: 100 },
        health: { type: 'boolean', title: 'Report the PLC’s health', default: true, description: 'A “health” stream: online, response time, errors, last good read, server state, clock drift and uptime. Sent while the PLC is down too, so it can raise an alert.' },
        healthSeconds: { type: 'number', title: 'Health every (seconds)', default: 10, minimum: 1, 'x-advanced': true, 'x-when': { health: true } },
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
    description: 'Older PLCs, pumps, weighbridge indicators and power meters; read registers and monitor the device itself (online, response time, errors).',
    settingsSchema: {
      type: 'object',
      required: ['host'],
      properties: {
        host: { type: 'string', title: 'Host' },
        port: { type: 'number', title: 'Port', default: 502 },
        unitId: { type: 'number', title: 'Unit id', default: 1 },
        registers: {
          type: 'string',
          title: 'Registers',
          description: 'One per line: field = address : type [* scale]. 40001 holding, 30001 input, 00001 coil, 10001 discrete input. Types: bool, int16, uint16, int32, uint32, float32. E.g. level = 40001 : float32, flow = 30005 : uint16 * 0.1. Empty: monitor the device only.',
          'x-multiline': true,
        },
        wordOrder: { type: 'string', title: '32-bit word order', enum: ['big', 'little'], 'x-labels': ['High word first (ABCD)', 'Low word first (CDAB)'], default: 'big', 'x-advanced': true },
        subject: { type: 'string', title: 'Object id', description: 'Which object these registers describe, e.g. SUMP-01.' },
        pollSeconds: { type: 'number', title: 'Read every (seconds)', default: 2, minimum: 0.2 },
        health: { type: 'boolean', title: 'Report the PLC’s health', default: true, description: 'A “health” stream: online, response time, errors, last good read, the last Modbus exception. Sent while the PLC is down too, so it can raise an alert.' },
        healthSeconds: { type: 'number', title: 'Health every (seconds)', default: 10, minimum: 1, 'x-advanced': true, 'x-when': { health: true } },
      },
    },
    capabilities: ['test', 'discover', 'stream'],
    runsOn: ['agent'],
  },
  {
    id: 'ssh',
    label: 'Linux server (SSH)',
    version: '1.0.0',
    icon: 'server',
    protocol: 'SSH · read-only',
    category: 'network',
    description: 'CPU, load, memory, disks and uptime of a Linux server, read over SSH with a key on a schedule. Nothing is installed on the server; the agent signs in, reads /proc and df, and signs out.',
    settingsSchema: {
      type: 'object',
      required: ['host', 'username'],
      properties: {
        host: { type: 'string', title: 'Host', description: 'The server’s IP address or name, as the agent’s computer reaches it.' },
        port: { type: 'number', title: 'SSH port', default: 22 },
        username: { type: 'string', title: 'User', description: 'A user with no special rights is enough, e.g. twinmon.' },
        keyPath: { type: 'string', title: 'Private key file', description: 'Path on the agent’s computer, e.g. ~/.ssh/twinmon_ed25519. The key never leaves that computer. Empty: the agent’s usual SSH keys.' },
        subject: { type: 'string', title: 'Object id', description: 'Which object this server is, e.g. SRV-01.' },
        pollSeconds: { type: 'number', title: 'Read every (seconds)', default: 15, minimum: 5 },
        disk: { type: 'string', title: 'Main disk', default: '/', description: 'The mount point reported as the main disk. The fullest disk is reported as well.', 'x-advanced': true },
        health: { type: 'boolean', title: 'Report whether it answers', default: true, description: 'A “health” stream: online, response time, errors and the last error. Sent while the server is down too, so it can raise an alert.' },
        healthSeconds: { type: 'number', title: 'Health every (seconds)', default: 15, minimum: 1, 'x-advanced': true, 'x-when': { health: true } },
      },
    },
    capabilities: ['test', 'discover', 'stream'],
    runsOn: ['agent'],
  },
];
