import type { ErpOperation, ErpSystemDef } from '@platform/contracts';
import { getPath } from './infer';

/** Which API family a system speaks. The sandbox speaks SAP or Maximo depending on its address. */
export type ErpFlavour = 'sap' | 'maximo' | 'rest';

export function flavourOf(sys: Pick<ErpSystemDef, 'kind' | 'baseUrl'>): ErpFlavour {
  if (sys.kind === 'sap-s4') return 'sap';
  if (sys.kind === 'maximo') return 'maximo';
  if (sys.kind === 'sandbox') return /maximo/i.test(sys.baseUrl) ? 'maximo' : 'sap';
  return 'rest';
}

export interface ErpOperationSpec {
  id: ErpOperation;
  label: string;
  flavour: ErpFlavour;
  method: 'POST' | 'PATCH' | 'PUT';
  path: string;
  /** Default request body, with {placeholders}. */
  body: string;
  /** Where the new record's number is in the reply. */
  resultPath: string;
  describe: string;
}

export const ERP_OPERATIONS: Record<ErpOperation, ErpOperationSpec> = {
  'sap-notification': {
    id: 'sap-notification',
    label: 'SAP maintenance notification',
    flavour: 'sap',
    method: 'POST',
    path: '/sap/opu/odata/sap/API_MAINTNOTIFICATION/MaintenanceNotification',
    body: '{\n  "NotificationText": "{param.text}",\n  "NotificationType": "M2",\n  "TechnicalObject": "{link.erpEquipment}",\n  "MaintPriority": "{param.priority}",\n  "ReportedByUser": "{actor}"\n}',
    resultPath: 'd.MaintenanceNotification',
    describe: 'Creates a notification in SAP PM (API_MAINTNOTIFICATION). Planners turn it into an order.',
  },
  'sap-order': {
    id: 'sap-order',
    label: 'SAP maintenance order',
    flavour: 'sap',
    method: 'POST',
    path: '/sap/opu/odata/sap/API_MAINTENANCEORDER/MaintenanceOrder',
    body: '{\n  "MaintenanceOrderDesc": "{param.text}",\n  "MaintenanceOrderType": "PM01",\n  "Equipment": "{target.erpEquipment}",\n  "MaintPriority": "{param.priority}"\n}',
    resultPath: 'd.MaintenanceOrder',
    describe: 'Creates a maintenance order directly (API_MAINTENANCEORDER). Most sites raise a notification instead.',
  },
  'sap-confirmation': {
    id: 'sap-confirmation',
    label: 'SAP production confirmation',
    flavour: 'sap',
    method: 'POST',
    path: '/sap/opu/odata/sap/API_PROD_ORDER_CONFIRMATION_2_SRV/ProdnOrdConf2',
    body: '{\n  "OrderID": "{param.order}",\n  "ConfirmationYieldQuantity": "{param.quantity}",\n  "ConfirmationUnit": "TO",\n  "PostingDate": "{today}",\n  "ConfirmationText": "From the twin, by {actor}"\n}',
    resultPath: 'd.ConfirmationGroup',
    describe: 'Posts produced quantity against a production order (API_PROD_ORDER_CONFIRMATION_2_SRV).',
  },
  'maximo-sr': {
    id: 'maximo-sr',
    label: 'Maximo service request',
    flavour: 'maximo',
    method: 'POST',
    path: '/oslc/os/mxapisr?lean=1',
    body: '{\n  "description": "{param.text}",\n  "assetnum": "{link.id}",\n  "siteid": "MINE1",\n  "reportedpriority": "{param.priority}",\n  "reportedby": "{actor}"\n}',
    resultPath: 'ticketid',
    describe: 'Creates a service request in Maximo (mxapisr). Planners turn it into a work order.',
  },
  rest: {
    id: 'rest',
    label: 'REST call (middleware or other ERP)',
    flavour: 'rest',
    method: 'POST',
    path: '/work-requests',
    body: '{\n  "asset": "{target.id}",\n  "text": "{param.text}",\n  "requestedBy": "{actor}"\n}',
    resultPath: 'id',
    describe: 'Any JSON API, for example the site\'s integration middleware. Set the path and where the reply holds the new number.',
  },
};

export const operationsFor = (sys: Pick<ErpSystemDef, 'kind' | 'baseUrl'> | undefined) => Object.values(ERP_OPERATIONS).filter((o) => !sys || o.flavour === flavourOf(sys) || o.id === 'rest');

/** The new record's number from an ERP reply. */
export function resultOf(op: ErpOperation, body: unknown, resultPath?: string): string | undefined {
  const v = getPath(body, resultPath || ERP_OPERATIONS[op].resultPath);
  return v === undefined || v === null || v === '' ? undefined : String(v);
}

export interface TemplateContext {
  param: Record<string, unknown>;
  target?: Record<string, unknown>;
  /** The object the target links to (an alert's equipment). */
  link?: Record<string, unknown>;
  actor: string;
  now: number;
}

/** Placeholders a body may use, for the editor. */
export const TEMPLATE_HELP = ['{param.<id>}', '{target.id}', '{target.<property>}', '{link.id}', '{link.<property>}', '{actor}', '{now}', '{today}'];

/**
 * Fills a JSON body template. Values are escaped for a JSON string; a missing
 * value is reported, never sent as an empty field by accident. The result must
 * parse as JSON.
 */
export function renderTemplate(template: string, ctx: TemplateContext): { body?: unknown; text: string; missing: string[]; error?: string } {
  const missing: string[] = [];
  const text = template.replace(/\{([a-zA-Z]+)(?:\.([\w.-]+))?\}/g, (whole, root: string, path?: string) => {
    let v: unknown;
    if (root === 'actor') v = ctx.actor;
    else if (root === 'now') v = new Date(ctx.now).toISOString();
    else if (root === 'today') v = new Date(ctx.now).toISOString().slice(0, 10);
    else if (root === 'param' && path) v = getPath(ctx.param, path);
    else if ((root === 'target' || root === 'link') && path) {
      const o = ctx[root];
      v = o ? (path === 'id' ? o.id : getPath(o, path)) : undefined;
    } else return whole;
    if (v === undefined || v === null || v === '') {
      missing.push(`${root}${path ? `.${path}` : ''}`);
      return '';
    }
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return JSON.stringify(s).slice(1, -1);
  });
  try {
    return { body: JSON.parse(text), text, missing };
  } catch (e) {
    return { text, missing, error: `The body is not valid JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
}
