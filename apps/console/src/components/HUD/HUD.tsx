import { useEffect, useState, type ReactNode } from 'react';
import { DockColumn, FloatingPanels } from './Panel';
import type { PanelId } from '../../store/useWorkspace';
import { useTwinStore, type PresetId } from '../../store/useTwinStore';
import { twinApi } from '../../scene/twinApi';
import { twin } from '../../twin/platform';
import { TopKpiBar } from './TopKpiBar';
import { MenuBar } from './MenuBar';
import { CameraPresets, SimulationControls, ViewModeToggles } from './ControlRail';
import { AlertFeed } from './AlertFeed';
import { ObjectInspector } from './ObjectInspector';
import { ErpRequestsButton, ErpRequestsPanel } from './Erp';
import { CctvPip } from './CctvPip';
import { DriversPanel } from './DriversPanel';
import { ContextMenu, EditObjectDialog, RenameAreaDialog } from './EditObject';
import { DataBrowser } from './DataBrowser';
import { CameraWall } from './CameraWall';
import { SafetyKpiPanel } from './SafetyKpiPanel';
import { MapNav } from './MapNav';
import { AnalyticsDashboard } from '../Analytics/AnalyticsDashboard';
import { site } from '../../scene/terrain/siteData';

const KEY_PRESETS: Record<string, PresetId> = { '0': 'overview', '1': 'pit', '2': 'haul', '3': 'plant', '4': 'coal', '5': 'port' };

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.metaKey || e.ctrlKey || e.altKey) return;
      const s = useTwinStore.getState();
      if (s.view !== 'twin' || s.editing || s.renaming !== null || s.browsing !== null || s.context) return;
      const k = e.key.toLowerCase();
      // Map keys, as in Google Maps / Earth; not while a panel or card has the focus.
      const free = e.target === document.body || e.target instanceof HTMLCanvasElement;
      const m = twinApi.get();
      const ARROWS: Record<string, [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, 1], arrowdown: [0, -1] };
      if (m && free && ARROWS[k]) {
        e.preventDefault();
        const [x, y] = ARROWS[k];
        if (e.shiftKey) {
          if (x) m.rotateBy(x * 0.26);
          else m.tiltBy(-y * 0.15);
        } else m.panBy(x * 0.25, y * 0.25);
        return;
      }
      if (m && free && (k === '+' || k === '=')) return m.zoomBy(0.6);
      if (m && free && (k === '-' || k === '_')) return m.zoomBy(1 / 0.6);
      if (m && k === 'r') return m.northUp();
      if (m && k === 'u') return m.toggleTilt();
      if (KEY_PRESETS[k]) twinApi.get()?.flyToPreset(KEY_PRESETS[k]);
      else if (k === 'x') s.toggleView('xray');
      else if (k === 'e') s.toggleView('exploded');
      else if (k === 't') s.toggleView('thermal');
      else if (k === 'f') s.toggleView('fov');
      else if (k === 'm') s.toggleView('focus');
      else if (k === 'v') s.toggleView('environment');
      else if (k === 'l') s.toggleView('tags');
      else if (k === 'n') s.toggleView('network');
      else if (k === 's') s.setStandard();
      else if (k === 'b') s.setBrowsing(s.selection ? twin.tree.pathOf(s.selection.id) ?? '' : '');
      else if (k === ' ') {
        e.preventDefault();
        s.setPaused(!s.paused);
      } else if (k === 'escape') s.select(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

const PANEL_VIEWS: Record<PanelId, () => ReactNode> = {
  safety: () => <SafetyKpiPanel />,
  presets: () => <CameraPresets />,
  modes: () => <ViewModeToggles />,
  sim: () => <SimulationControls />,
  alerts: () => <AlertFeed />,
  cameras: () => <CameraWall />,
  drivers: () => <DriversPanel />,
};
const renderPanel = (id: PanelId) => PANEL_VIEWS[id]();

function HoverChip() {
  const hovered = useTwinStore((s) => s.hovered);
  if (!hovered) return null;
  return (
    <div className="panel rounded-md px-2 py-1 font-mono text-[11px] text-ink-100">
      {hovered.startsWith('fly:') ? (
        <>
          {hovered.slice(4)} <span className="text-ink-400">· click to fly here</span>
        </>
      ) : (
        <>
          {twin.describe(hovered)?.id ?? hovered} <span className="text-ink-400">· click to inspect, right-click for more</span>
        </>
      )}
    </div>
  );
}

/** Height of the map controls row plus the gap above it. */
const MAP_NAV_ROOM = 60;

/**
 * True when the right column's cards leave room for the map controls below
 * them (cards minimised, hidden or moved away): the controls then sit in the
 * screen's bottom-right corner instead of beside the column.
 */
function useRightCornerFree(active: boolean) {
  const [free, setFree] = useState(false);
  useEffect(() => {
    if (!active) return;
    const col = document.querySelector<HTMLElement>('[data-dock-col="right"]');
    if (!col) return;
    const measure = () => {
      const cards = col.querySelectorAll<HTMLElement>(':scope > [data-panel]');
      const top = col.getBoundingClientRect().top;
      const end = Math.max(top, ...Array.from(cards, (c) => c.getBoundingClientRect().bottom));
      setFree(col.getBoundingClientRect().bottom - end >= MAP_NAV_ROOM);
    };
    const sizes = new ResizeObserver(measure);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(col);
      col.querySelectorAll(':scope > [data-panel]').forEach((c) => sizes.observe(c));
      measure();
    };
    const cards = new MutationObserver(watch);
    cards.observe(col, { childList: true });
    watch();
    return () => {
      sizes.disconnect();
      cards.disconnect();
    };
  }, [active]);
  return active && free;
}

export function HUD() {
  useShortcuts();
  const ready = useTwinStore((s) => s.ready);
  const view = useTwinStore((s) => s.view);
  const navInCorner = useRightCornerFree(view !== 'analytics');
  return (
    <div className={`pointer-events-none absolute inset-0 flex flex-col gap-3 p-3 ${view === 'analytics' ? 'bg-ink-950' : ''}`}>
      <MenuBar />
      <TopKpiBar />
      {view === 'analytics' ? (
        <AnalyticsDashboard />
      ) : (
        <div className="flex min-h-0 flex-1 gap-3">
          <DockColumn side="left" render={renderPanel} />
          <div className="relative flex min-w-0 flex-1 flex-col justify-end">
            <div className="absolute left-0 top-0">
              <HoverChip />
            </div>
            <div className="absolute right-0 top-0 z-30">
              <ErpRequestsButton />
              <ErpRequestsPanel />
            </div>
            <div className="flex items-end justify-between gap-3">
              <ObjectInspector />
              <span className="flex-1" />
              <CctvPip />
              {!navInCorner && (
                <div className="relative z-20 shrink-0">
                  <MapNav />
                </div>
              )}
            </div>
          </div>
          <DockColumn side="right" render={renderPanel} />
          <FloatingPanels render={renderPanel} />
          {navInCorner && (
            <div className="absolute bottom-3 right-3 z-20">
              <MapNav />
            </div>
          )}
        </div>
      )}
      <ContextMenu />
      <EditObjectDialog />
      <RenameAreaDialog />
      <DataBrowser />
      {view !== 'analytics' && (
        <div className="absolute bottom-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-ink-950/55 px-2 py-0.5 text-[10px] text-ink-200">
          {site().attribution}
        </div>
      )}
      {!ready && (
        <div className="pointer-events-auto absolute inset-0 grid place-items-center bg-ink-950">
          <div className="text-center">
            <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-2 border-ink-600 border-t-amber" />
            <div className="text-[13px] text-ink-200">Building site twin…</div>
            <div className="mt-1 text-[11px] text-ink-400">Terrain, assets, vehicles and cameras</div>
          </div>
        </div>
      )}
    </div>
  );
}
