import type { Level, ObjectRecord } from '@platform/contracts';
import type { PackageFunction } from '@platform/runtime';

/**
 * Functions of the Coal Mining package: derived properties and status levels
 * referenced by id from the definitions (`derive`, `levelFn`). Pure functions of
 * object properties, so the same code runs in the browser, on a server or on an
 * on-site agent.
 */

const n = (o: ObjectRecord, k: string) => (typeof o.props[k] === 'number' ? (o.props[k] as number) : NaN);

interface Hotspot {
  temp: number;
}
const hotspots = (o: ObjectRecord) => (Array.isArray(o.props.hotspots) ? (o.props.hotspots as Hotspot[]) : []);
const maxTemp = (o: ObjectRecord) => {
  const h = hotspots(o);
  return h.length ? Math.max(...h.map((x) => x.temp)) : undefined;
};

export const functions: Record<string, PackageFunction> = {
  /** Over the zone limit by more than 15 % (+1 km/h) is an alarm. */
  'vehicle.speedLevel': (o): Level => {
    const v = n(o, 'speedKmh');
    const lim = n(o, 'speedLimitKmh');
    return v > lim * 1.15 + 1 ? 'alarm' : 'ok';
  },
  /** Reduced level: scene height plus the site's datum offset (38 m). */
  'vehicle.elevationRL': (o) => {
    const p = o.props.position as number[] | undefined;
    return p ? p[1] + 38 : undefined;
  },
  'crusher.motorLoad': (o) => (n(o, 'amps') / 280) * 100,
  'conveyor.driveLoad': (o) => (n(o, 'throughput') / 2400) * 100 + 18,
  'conveyor.throughputLevel': (o): Level => (o.props.chuteBlocked ? 'alarm' : 'ok'),
  'stockpile.maxTemp': maxTemp,
  'stockpile.hotspot1': (o) => hotspots(o)[0]?.temp,
  'stockpile.hotspot2': (o) => hotspots(o)[1]?.temp,
  'stockpile.hotspot3': (o) => hotspots(o)[2]?.temp,
  'stockpile.thermalState': (o) => {
    const t = maxTemp(o) ?? 0;
    return t > 65 ? 'self-heating' : t > 55 ? 'elevated' : 'normal';
  },
  'stockpile.health': (o) => {
    const t = maxTemp(o) ?? 0;
    return t > 65 ? 40 : t > 55 ? 70 : 95;
  },
  'barge.trimLevel': (o): Level => {
    const t = Math.abs(n(o, 'trim'));
    return t > 0.45 ? 'alarm' : t > 0.3 ? 'warn' : 'ok';
  },
  /** Minutes until full at the current load rate; none when not loading. */
  'barge.etaFull': (o) => {
    if (!o.props.active) return undefined;
    return ((n(o, 'capacity') - n(o, 'tonnes')) / Math.max(1, n(o, 'loadRate'))) * 60;
  },
};
