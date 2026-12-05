import { Icon } from '@platform/ui';
import type { TabId } from '../state/studio';

const COPY: Partial<Record<TabId, { icon: string; title: string; phase: string; body: string; items: string[] }>> = {
  agents: {
    icon: 'server',
    title: 'On-site agents',
    phase: 'Phase 6',
    body: 'A small program installed at the mine or port that reads local systems (PLCs, historians, cameras) and sends data out, buffering through network drops.',
    items: ['Register an agent with a one-time code', 'See its health, version and buffered records', 'Choose which sources run on it', 'Update it remotely'],
  },
  cameras: {
    icon: 'cctv',
    title: 'Cameras & AI',
    phase: 'Phase 5',
    body: 'Video streams and results from video analytics (PPE, proximity, fatigue, spillage) become objects and alerts like any other data.',
    items: ['Add RTSP / ONVIF cameras and place them on the site', 'Connect an analytics API and map its detections', 'Link detections to vehicles and zones', 'Clip and evidence retention rules'],
  },
  site3d: {
    icon: 'cube',
    title: 'Site & 3D',
    phase: 'Phase 5b – 5c',
    body: 'Upload 3D models (glTF, IFC, point clouds), place them with coordinates, heading and size, and bind their moving parts to sensor properties.',
    items: ['Upload models and check their scale', 'Place by GPS, survey grid or drag', 'Bind parts (bed tilt, boom slew) to properties', 'Site terrain, roads and zones'],
  },
  integrations: {
    icon: 'link',
    title: 'Integrations',
    phase: 'Phase 4 (API, webhooks) · Phase 7 (ERP)',
    body: 'Connect existing business systems both ways: ERP, maintenance, fleet management, mobile and desktop apps.',
    items: ['ERP and maintenance (work orders, costs)', 'Public API keys and webhooks for other apps', 'Mobile field app for inspections', 'Write-back with approvals'],
  },
};

export function PlaceholderTab({ tab }: { tab: TabId }) {
  const c = COPY[tab];
  if (!c) return null;
  return (
    <div className="grid h-full place-items-center p-8">
      <div className="max-w-lg text-center">
        <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-xl border border-ink-700 bg-ink-850">
          <Icon name={c.icon} className="h-6 w-6 text-ink-300" />
        </div>
        <div className="mb-1 text-[11px] uppercase tracking-[0.14em] text-amber">{c.phase}</div>
        <h2 className="text-[18px] font-semibold">{c.title}</h2>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-300">{c.body}</p>
        <ul className="mx-auto mt-4 inline-block space-y-1.5 text-left text-[12.5px] text-ink-300">
          {c.items.map((i) => (
            <li key={i} className="flex items-center gap-2">
              <span className="h-1 w-1 rounded-full bg-ink-500" />
              {i}
            </li>
          ))}
        </ul>
        <p className="mt-5 text-[11.5px] text-ink-400">Nothing here is needed for the Console to run: it uses whatever sources are connected.</p>
      </div>
    </div>
  );
}
