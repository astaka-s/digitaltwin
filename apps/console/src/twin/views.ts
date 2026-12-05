import type { ObjectRecord } from '@platform/contracts';

/** Console-side shapes read from platform objects (Alert and Site). */

export type Severity = 'critical' | 'warning' | 'info';
export type Zone = 'pit' | 'haul' | 'plant' | 'port';

export interface AlertEvent {
  id: string;
  kind: string;
  title: string;
  detail: string;
  severity: Severity;
  zone: Zone;
  position: [number, number, number];
  /** Object the alert is about (e.g. a moving truck). */
  entityId?: string;
  ts: number;
  confidence: number;
  source: string;
  /** Condition alerts close by themselves once the condition ends; others wait for an operator. */
  autoClear?: boolean;
}

export function alertFromObject(o: ObjectRecord): AlertEvent {
  const p = o.props;
  return {
    id: o.id,
    kind: String(p.kind ?? ''),
    title: String(p.title ?? ''),
    detail: String(p.detail ?? ''),
    severity: (p.severity as Severity) ?? 'info',
    zone: (p.zone as Zone) ?? 'pit',
    position: (Array.isArray(p.position) ? p.position : [0, 0, 0]) as [number, number, number],
    entityId: typeof p.entityId === 'string' ? p.entityId : undefined,
    ts: typeof p.raisedAt === 'number' ? p.raisedAt : o.updatedAt,
    confidence: typeof p.confidence === 'number' ? p.confidence : 1,
    source: String(p.source ?? ''),
    autoClear: !!p.autoClear,
  };
}

/** Site production summary (the Site object's properties). */
export interface Kpi {
  tonnesToday: number;
  obToday: number;
  obRateBcmh: number;
  srToday: number;
  srLive: number;
  srPlan: number;
  coalPlanPct: number;
  materialMovedBcm: number;
  romTph: number;
  plantFeedTph: number;
  cleanTph: number;
  yieldPct: number;
  bargedToday: number;
  bargeId: string;
  bargePct: number;
  fleetActive: number;
  fleetTotal: number;
  coalActive: number;
  coalTotal: number;
  chrTph: number;
  hauledToPortToday: number;
  fleetAvailability: number;
  crusherAmps: number;
  maxStockpileC: number;
  msgRate: number;
  simTime: number;
}

export const kpiFromObject = (o: ObjectRecord | undefined): Kpi => ({ ...(o?.props ?? {}) }) as unknown as Kpi;

/** Fault kinds the demo simulator can inject. */
export type FaultKind = 'chute-blockage' | 'thermal-hotspot' | 'highwall-movement' | 'truck-speeding' | 'truck-fatigue';
