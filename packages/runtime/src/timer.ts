/**
 * A repeating timer that keeps time in a hidden tab. Browsers slow timers in
 * background tabs to once a minute after a while; a worker's timers are not
 * slowed, and its messages wake the page. Falls back to setInterval.
 */
export function steadyInterval(fn: () => void, ms: number): () => void {
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL.createObjectURL !== 'function') {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  }
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${Math.max(50, ms)});`], { type: 'text/javascript' }));
    const w = new Worker(url);
    w.onmessage = () => fn();
    return () => {
      w.terminate();
      URL.revokeObjectURL(url);
    };
  } catch {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  }
}
