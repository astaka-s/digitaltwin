import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ObjectRecord, PackageDef } from '@platform/contracts';
import type { ObjectCard, Platform } from '@platform/runtime';

/**
 * App-facing SDK. Apps read objects and run actions only through this; they
 * never talk to sources or connectors. The same calls will go over the Open
 * API when an app runs against a remote platform.
 */

let current: Platform | null = null;
const ready = new Set<() => void>();

export function setPlatform(p: Platform) {
  current = p;
  for (const f of ready) f();
}

export function platform(): Platform {
  if (!current) throw new Error('Platform not started: call setPlatform() first');
  return current;
}

/** Re-render when objects change, at most every `throttleMs`. */
function useChanges(filter: (ids: string[]) => boolean, throttleMs: number) {
  const [, bump] = useState(0);
  const f = useRef(filter);
  f.current = filter;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = 0;
    const fire = () => {
      timer = null;
      last = performance.now();
      bump((n) => n + 1);
    };
    const off = platform().objects.subscribe((c) => {
      if (timer || !(f.current(c.created) || f.current(c.updated))) return;
      const wait = Math.max(0, throttleMs - (performance.now() - last));
      timer = setTimeout(fire, wait);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [throttleMs]);
}

/** One object, re-read when it changes (throttled). */
export function useObject(id: string | null | undefined, throttleMs = 250): ObjectRecord | undefined {
  useChanges((ids) => !!id && ids.includes(id), throttleMs);
  return id ? platform().get(id) : undefined;
}

/** All objects of a type (throttled). */
export function useObjects(type: string, throttleMs = 500): readonly ObjectRecord[] {
  useChanges((ids) => ids.some((i) => platform().get(i)?.type === type), throttleMs);
  return platform().list(type);
}

/** The formatted card of an object (title, kind, status, metrics) from its type definition. */
export function useObjectCard(id: string | null | undefined, throttleMs = 250): ObjectCard | null {
  useChanges((ids) => !!id && ids.includes(id), throttleMs);
  useDefinition();
  return id ? platform().describe(id) : null;
}

/** The live (published) definition; re-renders when a new version is published. */
export function useDefinition(): PackageDef {
  return useSyncExternalStore(
    (cb) => platform().registry.subscribe(cb),
    () => platform().registry.definition,
  );
}

export type { ObjectCard, CardMetric } from '@platform/runtime';
