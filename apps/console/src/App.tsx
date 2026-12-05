import { useTwinStore } from './store/useTwinStore';
import { useEffect, useRef } from 'react';
import { SceneManager } from './scene/SceneManager';
import { twinApi } from './scene/twinApi';
import { HUD } from './components/HUD/HUD';
import { twin } from './twin/platform';
import { simulator } from './demo/simulatorConnector';
// Records every alert and its closure in the history database (when configured).
import './data/alertHistoryDb';

export default function App() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host.current) return;
    // Defer one frame so the loading overlay paints before the heavy build.
    let mgr: SceneManager | null = null;
    const id = requestAnimationFrame(() => {
      mgr = new SceneManager(host.current!);
      twinApi.set(mgr);
      if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) Object.assign(window, { __twin: mgr, __platform: twin, __sim: simulator, __store: useTwinStore });
    });
    return () => {
      cancelAnimationFrame(id);
      mgr?.dispose();
      twinApi.set(null);
    };
  }, []);

  return (
    <main className="relative h-full w-full overflow-hidden bg-ink-950">
      <div ref={host} className="absolute inset-0" />
      <HUD />
    </main>
  );
}
