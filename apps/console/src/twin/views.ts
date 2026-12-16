import type { ObjectRecord } from '@platform/contracts';

/** Console-side shapes read from platform objects (alerts). */

export type Severity = 'critical' | 'warning' | 'info';
/** An area of the site (its id); the industry vocabulary names it. */
export type Zone = string;

export interface AlertEvent {
  id: string;
  kind: string;
  title: string;
  detail: string;
  severity: Severity;
  zone: Zone;
  position: [number, number, number];
  /** Object the alert is about (e.g. a moving vehicle). */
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
    zone: typeof p.zone === 'string' ? p.zone : '',
    position: (Array.isArray(p.position) ? p.position : [0, 0, 0]) as [number, number, number],
    entityId: typeof p.entityId === 'string' ? p.entityId : undefined,
    ts: typeof p.raisedAt === 'number' ? p.raisedAt : o.updatedAt,
    confidence: typeof p.confidence === 'number' ? p.confidence : 1,
    source: String(p.source ?? ''),
    autoClear: !!p.autoClear,
  };
}


/** A fault the industry's demo can inject (its kind). */
export type FaultKind = string;
