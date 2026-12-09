import type { ActionTypeDef, ErpSystemDef, MappingDef, ObjectTypeDef, PackageDef, PropertyDef, SourceDef } from '@platform/contracts';
import { ERP_OPERATIONS, flavourOf, type ErpFlavour } from './operations';

/**
 * Recipes: the usual ERP and maintenance connections, ready made. Applying one
 * adds what it needs to the draft (properties, an object type, a source, a
 * mapping or an action with write-back) for one ERP system; everything stays
 * editable and nothing runs until the draft is published.
 */

export interface ErpRecipe {
  id: string;
  label: string;
  direction: 'in' | 'out';
  description: string;
  flavours: ErpFlavour[];
  /** Why it cannot be applied to this definition, if it cannot. */
  blocked?(def: PackageDef, sys: ErpSystemDef): string | null;
  apply(def: PackageDef, sys: ErpSystemDef): { def: PackageDef; changes: string[] };
}

const p = (id: string, label: string, o: Partial<PropertyDef> = {}): PropertyDef => ({ id, label, type: 'string', systemOfRecord: 'erp', ...o });

const equipmentInterface = (def: PackageDef) => def.interfaces.find((i) => i.id === 'equipment')?.id ?? def.interfaces[0]?.id;
const equipmentTypes = (def: PackageDef) => {
  const i = equipmentInterface(def);
  return def.objectTypes.filter((t) => i && t.interfaces?.includes(i));
};

/** Adds properties to types that lack them. */
function addProps(def: PackageDef, typeIds: string[], props: PropertyDef[], changes: string[]): PackageDef {
  const touched: string[] = [];
  const added = new Set<string>();
  const objectTypes = def.objectTypes.map((t) => {
    if (!typeIds.includes(t.id)) return t;
    const add = props.filter((x) => !t.properties.some((y) => y.id === x.id));
    if (!add.length) return t;
    touched.push(t.label);
    add.forEach((x) => added.add(x.label));
    return { ...t, properties: [...t.properties, ...add] };
  });
  if (touched.length) changes.push(`Added ${[...added].join(', ')} to ${touched.length === 1 ? touched[0] : `${touched.length} object types (${touched.slice(0, 3).join(', ')}${touched.length > 3 ? '…' : ''})`}`);
  return { ...def, objectTypes };
}

function upsertById<T extends { id: string }>(list: T[], item: T, changes: string[], what: string): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  changes.push(`${i >= 0 ? 'Updated' : 'Added'} ${what}`);
  return i >= 0 ? list.map((x, j) => (j === i ? item : x)) : [...list, item];
}

const suffix = (sys: ErpSystemDef) => sys.id;

function source(sys: ErpSystemDef, id: string, label: string, entity: string, stream: string, pollSeconds: number): SourceDef {
  return {
    id,
    label,
    connector: 'erp',
    settings: { systemId: sys.id, entity, pollSeconds },
    streams: [{ id: stream, label: stream, rateHz: 1 / pollSeconds, fields: [] }],
    runsOn: sys.via === 'agent' ? 'agent' : 'browser',
    ...(sys.via === 'agent' && sys.agentId ? { agentId: sys.agentId } : {}),
    system: 'erp',
    enabled: true,
  };
}

const PRIORITY: PropertyDef = p('priority', 'Priority', { type: 'enum', enum: [{ value: '1', label: 'Very high', level: 'alarm' }, { value: '2', label: 'High', level: 'warn' }, { value: '3', label: 'Medium' }, { value: '4', label: 'Low' }] });

export const WORK_ORDER_TYPE: ObjectTypeDef = {
  id: 'work-order',
  label: 'Work order',
  plural: 'Work orders',
  icon: 'wrench',
  description: 'Maintenance work planned in the ERP. Read from the ERP; the twin does not change it.',
  titleTemplate: '{title}',
  statusProperty: 'stage',
  kindProperty: 'orderType',
  render3d: { kind: 'none' },
  properties: [
    p('title', 'Title', { cardOrder: 1 }),
    p('stage', 'Stage', {
      type: 'enum',
      cardOrder: 2,
      enum: [
        { value: 'requested', label: 'Awaiting approval', level: 'warn' },
        { value: 'planned', label: 'Planned' },
        { value: 'in-progress', label: 'In progress', level: 'warn' },
        { value: 'done', label: 'Done', level: 'ok' },
      ],
    }),
    p('erpStatus', 'ERP status', { cardOrder: 3 }),
    { ...PRIORITY, cardOrder: 4 },
    p('orderType', 'Order type'),
    p('equipmentId', 'Equipment', { cardOrder: 5 }),
    p('erpId', 'ERP number', { cardOrder: 6 }),
    p('origin', 'Raised from', { description: 'The notification or service request it came from.' }),
    p('system', 'System'),
    p('changedAt', 'Changed in ERP', { type: 'timestamp' }),
  ],
};

export const ERP_RECIPES: ErpRecipe[] = [
  {
    id: 'equipment-master',
    label: 'Equipment master data',
    direction: 'in',
    flavours: ['sap', 'maximo'],
    description: 'Equipment number, manufacturer, serial number and cost centre from the ERP onto every equipment object. Matched by the twin id (SAP technical id, Maximo asset number).',
    blocked: (def) => (equipmentInterface(def) ? null : 'The ontology has no equipment interface to attach the fields to.'),
    apply(def, sys) {
      const changes: string[] = [];
      const sap = flavourOf(sys) === 'sap';
      const iface = equipmentInterface(def)!;
      let d = addProps(def, equipmentTypes(def).map((t) => t.id), [p('erpEquipment', 'ERP equipment no.'), p('manufacturer', 'Manufacturer'), p('serialNumber', 'Serial number'), p('costCentre', 'Cost centre')], changes);
      const src = source(sys, `erp-equipment-${suffix(sys)}`, `${sys.label}: equipment`, sap ? 'sap-equipment' : 'maximo-assets', 'equipment', 300);
      const m: MappingDef = {
        id: `erp-equipment-${suffix(sys)}`,
        label: 'ERP equipment → equipment',
        source: src.id,
        stream: 'equipment',
        objectType: iface,
        key: { from: 'subject' },
        mode: 'patch',
        fields: sap
          ? [
              { property: 'erpEquipment', path: 'Equipment' },
              { property: 'manufacturer', path: 'ManufacturerName' },
              { property: 'serialNumber', path: 'SerialNumber' },
              { property: 'costCentre', path: 'CostCenter' },
            ]
          : [
              { property: 'erpEquipment', path: 'assetnum' },
              { property: 'manufacturer', path: 'manufacturer' },
              { property: 'serialNumber', path: 'serialnum' },
            ],
      };
      d = { ...d, sources: upsertById(d.sources, src, changes, `source ${src.label}`), mappings: upsertById(d.mappings, m, changes, `pipeline ${m.label}`) };
      return { def: d, changes };
    },
  },
  {
    id: 'work-orders',
    label: 'Work orders',
    direction: 'in',
    flavours: ['sap', 'maximo'],
    description: 'Maintenance orders (SAP) or work orders (Maximo) as Work order objects linked to their equipment, with a common stage: awaiting approval, planned, in progress, done.',
    apply(def, sys) {
      const changes: string[] = [];
      const sap = flavourOf(sys) === 'sap';
      const iface = equipmentInterface(def);
      let d: PackageDef = { ...def, objectTypes: upsertById(def.objectTypes, def.objectTypes.find((t) => t.id === 'work-order') ?? WORK_ORDER_TYPE, changes, 'object type Work order') };
      if (iface) d = { ...d, linkTypes: upsertById(d.linkTypes, { id: 'work-order-for', label: 'For', from: 'work-order', to: iface, cardinality: 'many-to-one', resolve: { by: 'property', property: 'equipmentId' } }, changes, 'link Work order → equipment') };
      if (sap && iface) d = addProps(d, equipmentTypes(d).map((t) => t.id), [p('erpEquipment', 'ERP equipment no.')], changes);
      const src = source(sys, `erp-work-orders-${suffix(sys)}`, `${sys.label}: work orders`, sap ? 'sap-orders' : 'maximo-workorders', 'work-orders', 30);
      const m: MappingDef = sap
        ? {
            id: `erp-work-orders-${suffix(sys)}`,
            label: 'ERP orders → work orders',
            source: src.id,
            stream: 'work-orders',
            objectType: 'work-order',
            computed: [
              { path: 'woId', expr: '"WO-" + MaintenanceOrder' },
              { path: 'equipmentId', expr: 'find("erpEquipment", Equipment)', description: 'The twin object with this SAP equipment number (from the equipment master recipe).' },
            ],
            key: { from: 'field', path: 'woId' },
            mode: 'upsert',
            fields: [
              { property: 'title', path: 'MaintenanceOrderDesc' },
              { property: 'erpStatus', path: 'OrderSystemStatus' },
              { property: 'stage', path: 'OrderSystemStatus', transform: [{ kind: 'lookup', table: { CRTD: 'planned', REL: 'planned', 'REL PCNF': 'in-progress', TECO: 'done', CLSD: 'done' }, fallback: 'planned' }] },
              { property: 'priority', path: 'MaintPriority' },
              { property: 'orderType', path: 'MaintenanceOrderType' },
              { property: 'equipmentId', path: 'equipmentId' },
              { property: 'erpId', path: 'MaintenanceOrder' },
              { property: 'origin', path: 'MaintenanceNotification' },
              { property: 'system', const: sys.label },
              { property: 'changedAt', path: 'LastChangeDateTime' },
            ],
          }
        : {
            id: `erp-work-orders-${suffix(sys)}`,
            label: 'ERP work orders → work orders',
            source: src.id,
            stream: 'work-orders',
            objectType: 'work-order',
            computed: [{ path: 'woId', expr: '"WO-" + wonum' }],
            key: { from: 'field', path: 'woId' },
            mode: 'upsert',
            fields: [
              { property: 'title', path: 'description' },
              { property: 'erpStatus', path: 'status' },
              { property: 'stage', path: 'status', transform: [{ kind: 'lookup', table: { WAPPR: 'requested', APPR: 'planned', WSCH: 'planned', WMATL: 'planned', INPRG: 'in-progress', COMP: 'done', CLOSE: 'done' }, fallback: 'planned' }] },
              { property: 'priority', path: 'wopriority' },
              { property: 'orderType', path: 'worktype' },
              { property: 'equipmentId', path: 'assetnum' },
              { property: 'erpId', path: 'wonum' },
              { property: 'origin', path: 'origrecordid' },
              { property: 'system', const: sys.label },
              { property: 'changedAt', path: 'changedate' },
            ],
          };
      d = { ...d, sources: upsertById(d.sources, src, changes, `source ${src.label}`), mappings: upsertById(d.mappings, m, changes, `pipeline ${m.label}`) };
      return { def: d, changes };
    },
  },
  {
    id: 'raise-notification',
    label: 'Alert → maintenance request',
    direction: 'out',
    flavours: ['sap', 'maximo'],
    description: 'An action on alerts that raises a notification (SAP) or service request (Maximo) for the equipment the alert is about. A supervisor (HSE or manager) approves it before it is sent.',
    blocked: (def) => (def.objectTypes.some((t) => t.id === 'alert') ? null : 'The ontology has no alert object type.'),
    apply(def, sys) {
      const changes: string[] = [];
      const sap = flavourOf(sys) === 'sap';
      let d = addProps(def, ['alert'], [p('erpRef', 'ERP request no.', { systemOfRecord: 'platform' }), p('erpStatus', 'ERP request', { systemOfRecord: 'platform' })], changes);
      if (sap) d = addProps(d, equipmentTypes(d).map((t) => t.id), [p('erpEquipment', 'ERP equipment no.')], changes);
      const op = sap ? ERP_OPERATIONS['sap-notification'] : ERP_OPERATIONS['maximo-sr'];
      const a: ActionTypeDef = {
        id: `raise-notification-${suffix(sys)}`,
        label: sap ? 'Raise SAP notification' : 'Raise Maximo service request',
        description: `Asks ${sys.label} for maintenance on the equipment this alert is about.`,
        objectType: 'alert',
        params: [
          { id: 'target', label: 'Alert', type: 'object', objectType: 'alert', required: true },
          { id: 'text', label: 'What needs doing', type: 'string', required: true },
          { id: 'priority', label: 'Priority (1 very high – 4 low)', type: 'string', required: true },
        ],
        effects: [],
        roles: ['operator', 'hse', 'manager'],
        writeBack: { system: sys.id, operation: op.id, body: op.body, approval: 'one', approverRoles: ['hse', 'manager'], resultProperty: 'erpRef', statusProperty: 'erpStatus' },
      };
      d = { ...d, actionTypes: upsertById(d.actionTypes, a, changes, `action ${a.label}`) };
      return { def: d, changes };
    },
  },
  {
    id: 'request-maintenance',
    label: 'Equipment → maintenance request',
    direction: 'out',
    flavours: ['sap', 'maximo'],
    description: 'An action on any equipment that raises a notification (SAP) or service request (Maximo) at once, without approval. For supervisors and managers.',
    blocked: (def) => (equipmentInterface(def) ? null : 'The ontology has no equipment interface.'),
    apply(def, sys) {
      const changes: string[] = [];
      const sap = flavourOf(sys) === 'sap';
      const iface = equipmentInterface(def)!;
      let d = addProps(def, equipmentTypes(def).map((t) => t.id), [p('erpRequest', 'Last ERP request', { systemOfRecord: 'platform' }), p('erpRequestStatus', 'ERP request', { systemOfRecord: 'platform' }), ...(sap ? [p('erpEquipment', 'ERP equipment no.')] : [])], changes);
      const op = sap ? ERP_OPERATIONS['sap-notification'] : ERP_OPERATIONS['maximo-sr'];
      const body = op.body.replace('{link.erpEquipment}', '{target.erpEquipment}').replace('{link.id}', '{target.id}');
      const a: ActionTypeDef = {
        id: `request-maintenance-${suffix(sys)}`,
        label: 'Request maintenance',
        description: `Raises a ${sap ? 'notification' : 'service request'} in ${sys.label} for this equipment.`,
        objectType: iface,
        params: [
          { id: 'target', label: 'Equipment', type: 'object', objectType: iface, required: true },
          { id: 'text', label: 'What needs doing', type: 'string', required: true },
          { id: 'priority', label: 'Priority (1 very high – 4 low)', type: 'string', required: true },
        ],
        effects: [],
        roles: ['hse', 'manager'],
        writeBack: { system: sys.id, operation: op.id, body, approval: 'none', resultProperty: 'erpRequest', statusProperty: 'erpRequestStatus' },
      };
      d = { ...d, actionTypes: upsertById(d.actionTypes, a, changes, `action ${a.label}`) };
      return { def: d, changes };
    },
  },
  {
    id: 'production-confirmation',
    label: 'Production → ERP confirmation',
    direction: 'out',
    flavours: ['sap'],
    description: 'An action on the site that posts mined tonnes against a production order. Needs two people: a manager other than the one who asked approves it.',
    blocked: (def) => (def.objectTypes.some((t) => t.id === 'site') ? null : 'The ontology has no site object type.'),
    apply(def, sys) {
      const changes: string[] = [];
      let d = addProps(def, ['site'], [p('lastConfirmation', 'Last ERP confirmation', { systemOfRecord: 'platform' }), p('lastConfirmationStatus', 'ERP confirmation', { systemOfRecord: 'platform' })], changes);
      const op = ERP_OPERATIONS['sap-confirmation'];
      const a: ActionTypeDef = {
        id: `production-confirmation-${suffix(sys)}`,
        label: 'Post production to ERP',
        description: `Confirms produced tonnes against a production order in ${sys.label}.`,
        objectType: 'site',
        params: [
          { id: 'target', label: 'Site', type: 'object', objectType: 'site', required: true },
          { id: 'order', label: 'Production order', type: 'string', required: true },
          { id: 'quantity', label: 'Tonnes', type: 'number', required: true },
        ],
        effects: [],
        roles: ['manager'],
        writeBack: { system: sys.id, operation: op.id, body: op.body, approval: 'two-person', approverRoles: ['manager'], resultProperty: 'lastConfirmation', statusProperty: 'lastConfirmationStatus' },
      };
      d = { ...d, actionTypes: upsertById(d.actionTypes, a, changes, `action ${a.label}`) };
      return { def: d, changes };
    },
  },
];

/** Whether a recipe fits this system and definition; the reason if not. */
export function recipeBlocked(r: ErpRecipe, def: PackageDef, sys: ErpSystemDef): string | null {
  const f = flavourOf(sys);
  if (!r.flavours.includes(f)) return `Needs ${r.flavours.map((x) => (x === 'sap' ? 'SAP' : x === 'maximo' ? 'Maximo' : 'REST')).join(' or ')}; ${sys.label} is ${f === 'sap' ? 'SAP' : f === 'maximo' ? 'Maximo' : 'a REST API'}.`;
  return r.blocked?.(def, sys) ?? null;
}

export function applyRecipe(def: PackageDef, recipeId: string, sys: ErpSystemDef) {
  const r = ERP_RECIPES.find((x) => x.id === recipeId);
  if (!r) throw new Error(`No recipe ${recipeId}`);
  const why = recipeBlocked(r, def, sys);
  if (why) throw new Error(why);
  return r.apply(def, sys);
}
