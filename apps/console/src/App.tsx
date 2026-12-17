import { useTwinStore } from './store/useTwinStore';
import { useEffect, useRef } from 'react';
import { SceneManager } from './scene/SceneManager';
import { twinApi } from './scene/twinApi';
import { HUD } from './components/HUD/HUD';
import { isVehicle, twin } from './twin/platform';
import { PANEL_IDS, useWorkspace, type PanelId } from './store/useWorkspace';
import { simulator } from './demo/simulatorConnector';
// Records every alert and its closure in the history database (when configured).
import './data/alertHistoryDb';

/**
 * Links from the Studio: ?object=HT-03 selects that object and flies to it once
 * it exists; ?panel=drivers brings a panel into view; ?table=<type id> opens
 * the objects table of that type.
 */
function openFromLink(mgr: SceneManager) {
  const q = new URLSearchParams(location.search);
  const panel = q.get('panel');
  if (panel && (PANEL_IDS as string[]).includes(panel)) useWorkspace.getState().reveal(panel as PanelId);
  const table = q.get('table');
  if (table) useTwinStore.getState().openTable(table);
  const id = q.get('object');
  if (!id) return;
  const t0 = Date.now();
  const tryOpen = () => {
    const o = twin.get(id);
    if (o && useTwinStore.getState().ready) {
      useTwinStore.getState().select({ id, kind: o.type === 'barge' ? 'barge' : isVehicle(id) ? 'vehicle' : o.type === 'stockpile' ? 'stockpile' : 'machine' });
      mgr.flyToEntity(id);
    } else if (Date.now() - t0 < 60_000) setTimeout(tryOpen, 500);
  };
  tryOpen();
}

export default function App() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host.current) return;
    // Defer one frame so the loading overlay paints before the heavy build.
    let mgr: SceneManager | null = null;
    const id = requestAnimationFrame(() => {
      mgr = new SceneManager(host.current!);
      twinApi.set(mgr);
      openFromLink(mgr);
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
