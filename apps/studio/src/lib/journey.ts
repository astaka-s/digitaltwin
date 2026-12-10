import type { PackageDef, PublishedVersion, SourceDef } from '@platform/contracts';
import type { RuntimeReport } from '@platform/runtime';
import { check } from './check';
import { diff, vaEngineOf } from './model';

/**
 * The journey from a source to the Console, worked out from live data rather
 * than from what exists: a source is connected when records arrive, mapped when
 * a mapping reads it, published when the live version has it as drafted, and
 * live when its records change objects in a running Console.
 */

export type StageId = 'connected' | 'mapped' | 'published' | 'live';
export type StageState = 'done' | 'todo' | 'problem' | 'unknown';
export interface SourceStage {
  id: StageId;
  label: string;
  state: StageState;
  note: string;
}

const RECENT_MS = 30_000;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function sourceStages(src: SourceDef, def: PackageDef, published: PublishedVersion, report: RuntimeReport | null, live: boolean): SourceStage[] {
  const status = live ? report?.sources.find((s) => s.sourceId === src.id) : undefined;
  const inPublished = published.definition.sources.find((s) => s.id === src.id);
  const maps = def.mappings.filter((m) => m.source === src.id);
  const va = vaEngineOf(def, src.id);
  const pubMaps = published.definition.mappings.filter((m) => m.source === src.id);
  const stats = pubMaps.map((m) => report?.pipelines?.[m.id]).filter((x): x is NonNullable<typeof x> => !!x);
  const written = stats.reduce((n, s) => n + s.written, 0);
  const received = stats.reduce((n, s) => n + s.in, 0);

  let connected: SourceStage;
  if (!src.enabled) connected = { id: 'connected', label: 'Connected', state: 'todo', note: 'Paused' };
  else if (!inPublished) connected = { id: 'connected', label: 'Connected', state: 'unknown', note: 'Starts once published' };
  else if (!live) connected = { id: 'connected', label: 'Connected', state: 'unknown', note: 'Open the Console to check' };
  else if (!status) connected = { id: 'connected', label: 'Connected', state: 'unknown', note: 'The Console is starting it' };
  else if (status.state === 'down' || status.state === 'degraded') connected = { id: 'connected', label: 'Connected', state: 'problem', note: status.lastError ?? status.state };
  else if (status.lastSeen && Date.now() - status.lastSeen < RECENT_MS) connected = { id: 'connected', label: 'Connected', state: 'done', note: `${Math.max(1, Math.round(status.rate)).toLocaleString()} records/s` };
  else connected = { id: 'connected', label: 'Connected', state: 'todo', note: status.lastSeen ? 'No records in the last 30 s' : 'No records yet' };

  const mapped: SourceStage = maps.length
    ? { id: 'mapped', label: 'Mapped', state: 'done', note: `${maps.length} mapping${maps.length === 1 ? '' : 's'}` }
    : va
      ? { id: 'mapped', label: 'Mapped', state: 'done', note: `Read by ${va.label}` }
      : { id: 'mapped', label: 'Mapped', state: 'todo', note: src.streams.length ? 'Not mapped to objects' : 'Find its streams first' };

  const draftDiffers = !inPublished || !same(inPublished, src) || !same(pubMaps, maps);
  const published1: SourceStage = draftDiffers ? { id: 'published', label: 'Published', state: 'todo', note: inPublished ? 'Draft changes' : 'Only in the draft' } : { id: 'published', label: 'Published', state: 'done', note: `In v${published.version}` };

  let liveStage: SourceStage;
  if (!inPublished || (!pubMaps.length && !va)) liveStage = { id: 'live', label: 'Live', state: 'todo', note: 'After publishing' };
  else if (!live) liveStage = { id: 'live', label: 'Live', state: 'unknown', note: 'Open the Console' };
  else if (report!.definitionVersion !== published.version) liveStage = { id: 'live', label: 'Live', state: 'unknown', note: `Console loading v${published.version}` };
  else if (va) liveStage = { id: 'live', label: 'Live', state: connected.state === 'done' ? 'done' : 'todo', note: connected.state === 'done' ? 'Detections arriving' : 'No detections yet' };
  else if (written > 0) liveStage = { id: 'live', label: 'Live', state: 'done', note: `${written.toLocaleString()} updates` };
  else if (received > 0) liveStage = { id: 'live', label: 'Live', state: 'problem', note: 'Records arrive, none written: check the id field and checks' };
  else liveStage = { id: 'live', label: 'Live', state: 'todo', note: 'Waiting for records' };

  return [connected, mapped, published1, liveStage];
}

export type JourneyAction =
  | { kind: 'add-source' }
  | { kind: 'source'; id: string }
  | { kind: 'mapper'; source: string; stream: string }
  | { kind: 'publish' }
  | { kind: 'console'; object?: string }
  | { kind: 'pipeline'; id: string }
  | { kind: 'kit' };

export interface NextStep {
  /** 0 Data in · 1 Meaning · 2 Check · 3 Publish · 4 Live */
  stage: number;
  title: string;
  detail?: string;
  action?: { label: string; do: JourneyAction };
  also?: { label: string; do: JourneyAction };
  /** Which stages are done, for the progress dots. */
  done: boolean[];
  tone: 'todo' | 'problem' | 'wait' | 'ok';
}

export const JOURNEY_STAGES = ['Data in', 'Meaning', 'Check', 'Publish', 'Live'];

/** One object to open the Console at: the latest sample of a type fed by the source (or any). */
export function sampleObject(report: RuntimeReport | null, types: string[]): string | undefined {
  for (const t of types) if (report?.samples[t]) return report.samples[t].id;
  return undefined;
}

export function nextStep(def: PackageDef, draft: PackageDef | null, published: PublishedVersion, report: RuntimeReport | null, live: boolean): NextStep {
  const errors = check(def).filter((i) => i.level === 'error').length;
  const changes = draft ? diff(published.definition, draft).length : 0;
  const stages = def.sources.map((s) => ({ s, st: sourceStages(s, def, published, report, live) }));
  const enabled = stages.filter((x) => x.s.enabled);
  const connected = enabled.some((x) => x.st[0].state === 'done') || (!live && def.sources.length > 0);
  const mappedAll = enabled.every((x) => x.st[1].state === 'done');
  const liveOk = live && report?.definitionVersion === published.version && enabled.some((x) => x.st[3].state === 'done');
  const done = [connected, def.sources.length > 0 && mappedAll, errors === 0, !draft, !!liveOk];

  if (!def.sources.length) return { stage: 0, title: 'Connect a data source', detail: 'GPS, sensors, an API or a file. One is enough to start.', action: { label: 'Add a source', do: { kind: 'add-source' } }, also: { label: 'Add a whole system', do: { kind: 'kit' } }, done, tone: 'todo' };

  const unmapped = enabled.find((x) => x.st[1].state !== 'done');
  if (unmapped) {
    const stream = unmapped.s.streams[0];
    return {
      stage: 1,
      title: `Map ${unmapped.s.label} to objects`,
      detail: stream ? `Say which records are about which ${def.objectTypes[0]?.plural.toLowerCase() ?? 'objects'}, and what each field means.` : 'Find its streams first: what it sends, with samples.',
      action: stream ? { label: `Map “${stream.label}”`, do: { kind: 'mapper', source: unmapped.s.id, stream: stream.id } } : { label: 'Open the source', do: { kind: 'source', id: unmapped.s.id } },
      done,
      tone: 'todo',
    };
  }
  if (errors) return { stage: 2, title: `Fix ${errors} problem${errors === 1 ? '' : 's'} before publishing`, detail: 'The review lists each one with a link to it.', action: { label: 'Review problems', do: { kind: 'publish' } }, done, tone: 'problem' };
  if (draft) return { stage: 3, title: `Publish ${changes} change${changes === 1 ? '' : 's'}`, detail: `The Console keeps running v${published.version} until you do.`, action: { label: 'Review and publish', do: { kind: 'publish' } }, done, tone: 'todo' };
  if (!live) return { stage: 4, title: `Open the Console to run v${published.version}`, detail: 'Sources start in the Console; this page then shows what arrives.', action: { label: 'Open Console', do: { kind: 'console' } }, done, tone: 'todo' };
  if (report!.definitionVersion !== published.version) return { stage: 4, title: `The Console is loading v${published.version}…`, done, tone: 'wait' };

  const broken = enabled.find((x) => x.st[0].state === 'problem');
  if (broken) return { stage: 4, title: `${broken.s.label}: ${broken.st[0].note}`, detail: 'Its objects keep their last values until it sends again.', action: { label: 'Open the source', do: { kind: 'source', id: broken.s.id } }, done, tone: 'problem' };
  const silent = enabled.find((x) => x.st[3].state === 'problem');
  if (silent) {
    const m = def.mappings.find((x) => x.source === silent.s.id);
    return { stage: 4, title: `${silent.s.label}: ${silent.st[3].note}`, action: m ? { label: 'Open its pipeline', do: { kind: 'pipeline', id: m.id } } : undefined, done, tone: 'problem' };
  }
  const waiting = enabled.find((x) => x.st[3].state === 'todo' || x.st[0].state === 'todo');
  if (waiting) return { stage: 4, title: `${waiting.s.label}: ${waiting.st[3].state === 'todo' ? waiting.st[3].note : waiting.st[0].note}`, detail: 'Live once its records change objects.', action: { label: 'Open the source', do: { kind: 'source', id: waiting.s.id } }, done, tone: 'wait' };

  const objects = Object.values(report?.counts ?? {}).reduce((a, b) => a + b, 0);
  const rate = (report?.sources ?? []).reduce((a, s) => a + s.rate, 0);
  const types = [...new Set(def.mappings.map((m) => m.objectType))];
  return {
    stage: 4,
    title: `Live: ${objects.toLocaleString()} objects, ${Math.round(rate).toLocaleString()} records/s`,
    detail: 'Next, extend it: another system, cameras, the ERP.',
    action: { label: 'See it in the Console', do: { kind: 'console', object: sampleObject(report, types) } },
    also: def.sources.some((s) => s.connector === 'dms-demo' || s.id.startsWith('driver-monitoring')) ? undefined : { label: 'Add driver monitoring', do: { kind: 'kit' } },
    done,
    tone: 'ok',
  };
}
