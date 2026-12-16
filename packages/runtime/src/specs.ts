import type { ObjectTypeDef, PackageDef, PropertyDef } from '@platform/contracts';
import { EVENT_TYPES } from './events';

/**
 * API descriptions generated from the Atlas, so they always match it:
 * OpenAPI 3.1 (REST), GraphQL SDL, OData v4 $metadata, and a typed
 * TypeScript client. Adding a property in the Studio adds it everywhere.
 */

const pascal = (s: string) => s.replace(/(^|[-_ ])(\w)/g, (_, __, c: string) => c.toUpperCase());
const camel = (s: string) => pascal(s).replace(/^./, (c) => c.toLowerCase());

function jsonSchema(p: PropertyDef): Record<string, unknown> {
  const doc = [p.label, p.unit ? `(${p.unit})` : '', p.description ?? ''].filter(Boolean).join(' ');
  const base = { description: doc, ...(p.unit ? { 'x-unit': p.unit } : {}) };
  switch (p.type) {
    case 'number':
      return { type: 'number', ...base };
    case 'integer':
      return { type: 'integer', ...base };
    case 'boolean':
      return { type: 'boolean', ...base };
    case 'enum':
      return { type: 'string', enum: (p.enum ?? []).map((e) => e.value), ...base };
    case 'timestamp':
      return { type: 'number', format: 'unix-ms', ...base };
    case 'vec3':
      return { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, ...base };
    case 'geopoint':
      return { type: 'object', properties: { lat: { type: 'number' }, lon: { type: 'number' } }, ...base };
    case 'json':
      return { ...base };
    default:
      return { type: 'string', ...base };
  }
}

export function openApi(def: PackageDef, serverUrl = 'https://api.example.com'): Record<string, unknown> {
  const schemas: Record<string, unknown> = {
    Error: { type: 'object', properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } } } } },
  };
  const paths: Record<string, unknown> = {
    '/v1/types': { get: { summary: 'Twin types you can read', tags: ['Atlas'], responses: { 200: { description: 'Types with their properties' } } } },
    '/v1/kpis': { get: { summary: 'Site KPIs with plan', tags: ['KPIs'], responses: { 200: { description: 'KPIs' } } } },
    '/v1/events/types': { get: { summary: 'Event types for webhooks', tags: ['Events'], responses: { 200: { description: 'Event types' } } } },
  };
  for (const t of def.objectTypes) {
    const name = pascal(t.id);
    schemas[name] = {
      type: 'object',
      description: t.description ?? t.label,
      properties: {
        id: { type: 'string' },
        type: { type: 'string', const: t.id },
        updatedAt: { type: 'string', format: 'date-time' },
        props: { type: 'object', properties: Object.fromEntries(t.properties.map((p) => [p.id, jsonSchema(p)])) },
      },
    };
    paths[`/v1/objects/${t.id}`] = {
      get: {
        summary: `List ${t.plural.toLowerCase()}`,
        tags: [t.label],
        'x-scope': `read:${t.id}`,
        parameters: [
          { name: 'filter', in: 'query', schema: { type: 'string' }, description: 'Expression over properties, e.g. speedKmh > 40 and fuel < 20' },
          { name: 'fields', in: 'query', schema: { type: 'string' }, description: 'Comma-separated property ids' },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 100, maximum: 1000 } },
          { name: 'offset', in: 'query', schema: { type: 'integer', default: 0 } },
        ],
        responses: {
          200: { description: 'OK', content: { 'application/json': { schema: { type: 'object', properties: { items: { type: 'array', items: { $ref: `#/components/schemas/${name}` } }, total: { type: 'integer' } } } } } },
          403: { description: 'Missing scope', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        },
      },
    };
    paths[`/v1/objects/${t.id}/{id}`] = {
      get: { summary: `One ${t.label.toLowerCase()}`, tags: [t.label], 'x-scope': `read:${t.id}`, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'OK', content: { 'application/json': { schema: { $ref: `#/components/schemas/${name}` } } } }, 404: { description: 'Not found' } } },
    };
    paths[`/v1/objects/${t.id}/{id}/lineage/{property}`] = {
      get: { summary: `Where a ${t.label.toLowerCase()} value comes from`, tags: [t.label], 'x-scope': 'lineage', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'property', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Sources, pipeline steps, checks' } } },
    };
    if (def.historian?.enabled && def.historian.objectTypes.includes(t.id))
      paths[`/v1/objects/${t.id}/{id}/history/{property}`] = {
        get: {
          summary: `Past values of a ${t.label.toLowerCase()} number (kept by the historian)`,
          tags: [t.label],
          'x-scope': `read:${t.id}`,
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'property', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'since', in: 'query', schema: { type: 'integer' }, description: 'ms since epoch; default: the last hour' },
          ],
          responses: { 200: { description: '{ id, property, unit, points: [[time ms, value], …] }, oldest first' }, 404: { description: 'No such twin, or the property is not kept' } },
        },
      };
  }
  for (const a of def.actionTypes) {
    paths[`/v1/actions/${a.id}`] = {
      post: {
        summary: a.label,
        description: a.description,
        tags: ['Actions'],
        'x-scope': `act:${a.id}`,
        requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { params: { type: 'object', properties: Object.fromEntries(a.params.map((p) => [p.id, { type: 'string', description: p.label }])), required: a.params.filter((p) => p.required).map((p) => p.id) } } } } } },
        responses: { 200: { description: 'Done, with the audit entry' }, 409: { description: 'Not allowed now (e.g. already closed)' } },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: `${def.name} API`, version: def.version, description: 'Generated from the published ontology. Authenticate with an API key: Authorization: Bearer <key>.' },
    servers: [{ url: serverUrl }],
    security: [{ apiKey: [] }],
    components: { securitySchemes: { apiKey: { type: 'http', scheme: 'bearer' } }, schemas },
    paths,
    webhooks: Object.fromEntries(EVENT_TYPES.map((e) => [e.type, { post: { summary: e.label, description: `${e.doc} Signed with X-Signature: sha256=<HMAC of the body>.`, responses: { 200: { description: 'Received' } } } }])),
  };
}

const gqlType = (p: PropertyDef) => ({ number: 'Float', integer: 'Int', boolean: 'Boolean', vec3: '[Float!]', json: 'JSON', geopoint: 'GeoPoint', timestamp: 'Float' })[p.type as string] ?? 'String';

export function graphqlSdl(def: PackageDef): string {
  const types = def.objectTypes.map((t) => `"""${t.label}${t.description ? `: ${t.description}` : ''}"""\ntype ${pascal(t.id)} {\n  id: ID!\n  updatedAt: String!\n${t.properties.map((p) => `  "${p.label}${p.unit ? ` (${p.unit})` : ''}"\n  ${p.id}: ${gqlType(p)}`).join('\n')}\n}`);
  const queries = def.objectTypes.flatMap((t) => [`  ${camel(t.plural)}(filter: String, limit: Int = 100, offset: Int = 0): [${pascal(t.id)}!]!`, `  ${camel(t.id)}(id: ID!): ${pascal(t.id)}`]);
  const muts = def.actionTypes.map((a) => `  "${a.label}"\n  ${camel(a.id)}(${a.params.map((p) => `${p.id}: String${p.required ? '!' : ''}`).join(', ')}): ActionResult!`);
  return `# Generated from the ${def.name} ontology ${def.version}. Served by the server runtime at /graphql.\nscalar JSON\ntype GeoPoint { lat: Float! lon: Float! }\ntype ActionResult { ok: Boolean! message: String }\n\n${types.join('\n\n')}\n\ntype Query {\n${queries.join('\n')}\n}\n\ntype Mutation {\n${muts.join('\n')}\n}\n`;
}

const edm = (p: PropertyDef) => ({ number: 'Edm.Double', integer: 'Edm.Int64', boolean: 'Edm.Boolean', timestamp: 'Edm.Int64' })[p.type as string] ?? 'Edm.String';
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export function odataMetadata(def: PackageDef): string {
  const ns = pascal(def.id);
  const ent = (t: ObjectTypeDef) =>
    `      <EntityType Name="${pascal(t.id)}">\n        <Key><PropertyRef Name="id"/></Key>\n        <Property Name="id" Type="Edm.String" Nullable="false"/>\n${t.properties
      .filter((p) => p.type !== 'vec3' && p.type !== 'json' && p.type !== 'geopoint')
      .map((p) => `        <Property Name="${p.id}" Type="${edm(p)}"><Annotation Term="Core.Description" String="${xml(p.label + (p.unit ? ` (${p.unit})` : ''))}"/></Property>`)
      .join('\n')}\n      </EntityType>`;
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated from the ${xml(def.name)} ontology ${def.version}. For Excel, Power BI and SAP: served by the server runtime at /odata. -->
<edmx:Edmx xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx" Version="4.0">
  <edmx:DataServices>
    <Schema xmlns="http://docs.oasis-open.org/odata/ns/edm" Namespace="${ns}">
${def.objectTypes.map(ent).join('\n')}
      <EntityContainer Name="Twin">
${def.objectTypes.map((t) => `        <EntitySet Name="${pascal(t.plural.replace(/\s+/g, ''))}" EntityType="${ns}.${pascal(t.id)}"/>`).join('\n')}
      </EntityContainer>
    </Schema>
  </edmx:DataServices>
</edmx:Edmx>
`;
}

const tsType = (p: PropertyDef) =>
  p.type === 'enum' && p.enum?.length
    ? p.enum.map((e) => JSON.stringify(e.value)).join(' | ')
    : ({ number: 'number', integer: 'number', boolean: 'boolean', timestamp: 'number', vec3: '[number, number, number]', geopoint: '{ lat: number; lon: number }', json: 'unknown' })[p.type as string] ?? 'string';

export function typescriptClient(def: PackageDef): string {
  const ifaces = def.objectTypes.map(
    (t) => `/** ${t.label}${t.description ? `: ${t.description}` : ''} */\nexport interface ${pascal(t.id)} {\n  id: string;\n  type: '${t.id}';\n  updatedAt: string;\n  props: {\n${t.properties.map((p) => `    /** ${p.label}${p.unit ? ` (${p.unit})` : ''} */\n    ${p.id}?: ${tsType(p)};`).join('\n')}\n  };\n}`,
  );
  const map = `export interface ObjectTypes {\n${def.objectTypes.map((t) => `  '${t.id}': ${pascal(t.id)};`).join('\n')}\n}`;
  return `// Generated from the ${def.name} ontology ${def.version}. Regenerate after publishing ontology changes.
${ifaces.join('\n\n')}

${map}

export interface Page<T> { items: T[]; total: number; offset: number; limit: number }

export class TwinClient {
  constructor(private baseUrl: string, private apiKey: string) {}

  private async get<T>(path: string): Promise<T> {
    const res = await fetch(this.baseUrl + path, { headers: { Authorization: \`Bearer \${this.apiKey}\` } });
    if (!res.ok) throw new Error(\`\${res.status}: \${(await res.json().catch(() => ({})))?.error?.message ?? res.statusText}\`);
    return res.json() as Promise<T>;
  }

  /** List objects, e.g. list('haul-truck', { filter: 'fuel < 20', fields: ['fuel'] }). */
  list<K extends keyof ObjectTypes>(type: K, o: { filter?: string; fields?: string[]; limit?: number; offset?: number } = {}) {
    const q = new URLSearchParams();
    if (o.filter) q.set('filter', o.filter);
    if (o.fields) q.set('fields', o.fields.join(','));
    if (o.limit) q.set('limit', String(o.limit));
    if (o.offset) q.set('offset', String(o.offset));
    return this.get<Page<ObjectTypes[K]>>(\`/v1/objects/\${String(type)}?\${q}\`);
  }

  get1<K extends keyof ObjectTypes>(type: K, id: string) {
    return this.get<ObjectTypes[K]>(\`/v1/objects/\${String(type)}/\${encodeURIComponent(id)}\`);
  }

  async action(id: ${def.actionTypes.map((a) => `'${a.id}'`).join(' | ') || 'string'}, params: Record<string, unknown>) {
    const res = await fetch(\`\${this.baseUrl}/v1/actions/\${id}\`, { method: 'POST', headers: { Authorization: \`Bearer \${this.apiKey}\`, 'Content-Type': 'application/json' }, body: JSON.stringify({ params }) });
    return res.json();
  }
}
`;
}
