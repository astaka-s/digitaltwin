import type { Platform } from './platform';

/**
 * Decisions made in the Studio that every Console tab applies to its own
 * runtime (in the browser demo each tab runs one): owner-conflict reviews.
 * Outbox approvals need no channel: the outbox is shared storage.
 */
export type BrowserOp = { op: 'review'; id: string; take: boolean; actor: string };

const name = (ws: string) => `platform.ops.${ws}`;

export function startBrowserOpsService(p: Platform, workspace: string) {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const ch = new BroadcastChannel(name(workspace));
  ch.onmessage = (e: MessageEvent<BrowserOp>) => {
    if (e.data?.op === 'review') p.resolveReview(e.data.id, e.data.take, e.data.actor);
  };
  return () => ch.close();
}

export function sendBrowserOp(workspace: string, op: BrowserOp) {
  if (typeof BroadcastChannel === 'undefined') return;
  const ch = new BroadcastChannel(name(workspace));
  ch.postMessage(op);
  ch.close();
}
