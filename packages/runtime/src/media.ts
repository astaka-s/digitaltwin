/**
 * Pictures from a running runtime for the Studio: a camera's current view, the
 * still kept for a detection, and a top-down map of the site. In the demo the
 * primary Console answers over a browser channel; with the server runtime the
 * same requests go to its media service (camera snapshots via the agent).
 */
export type MediaRequest =
  | { op: 'camera'; id: string; width?: number; height?: number }
  | { op: 'detection'; id: string }
  | { op: 'map'; minX: number; minZ: number; maxX: number; maxZ: number; width?: number; height?: number };

/** A data URL (image/jpeg), or null when there is nothing to show. */
export type MediaResponse = { image: string | null; error?: string };

const channel = (ws: string) => `platform.media.${ws}`;

export function startBrowserMediaService(workspace: string, handle: (r: MediaRequest) => MediaResponse | Promise<MediaResponse>) {
  const ch = new BroadcastChannel(channel(workspace));
  ch.onmessage = async (e: MessageEvent<{ kind: string; id: string; req: MediaRequest }>) => {
    if (e.data?.kind !== 'req') return;
    let res: MediaResponse;
    try {
      res = await handle(e.data.req);
    } catch (err) {
      res = { image: null, error: err instanceof Error ? err.message : String(err) };
    }
    ch.postMessage({ kind: 'res', id: e.data.id, res });
  };
  return () => ch.close();
}

export function callBrowserMedia(workspace: string, req: MediaRequest, timeoutMs = 10_000): Promise<MediaResponse> {
  return new Promise((resolve, reject) => {
    const ch = new BroadcastChannel(channel(workspace));
    const id = Math.random().toString(36).slice(2);
    const t = setTimeout(() => (ch.close(), reject(new Error('The Console did not answer. Open it in another tab.'))), timeoutMs);
    ch.onmessage = (e: MessageEvent<{ kind: string; id: string; res: MediaResponse }>) => {
      if (e.data?.kind !== 'res' || e.data.id !== id) return;
      clearTimeout(t);
      ch.close();
      resolve(e.data.res);
    };
    ch.postMessage({ kind: 'req', id, req });
  });
}
