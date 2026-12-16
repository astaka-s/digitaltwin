import { useEffect, useState } from 'react';
import type { CameraDef } from '@platform/contracts';
import { Button, Card, Dot, Empty } from '../components/common';
import { cameraAreas, camerasOf } from '../lib/cameras';
import { useStudio, useWorking } from '../state/studio';
import { CameraEditor } from './cameras/CameraEditor';
import { CameraMap } from './cameras/CameraMap';
import { EnginesSection } from './cameras/EnginesSection';
import { ReviewSection } from './cameras/ReviewSection';

type Section = 'cameras' | 'engines' | 'review';
const SECTIONS: { id: Section; label: string; sub: string }[] = [
  { id: 'cameras', label: 'Cameras', sub: 'Where they are, where they look, their streams and masks' },
  { id: 'engines', label: 'AI engines', sub: 'What each detection becomes, and how sure it must be' },
  { id: 'review', label: 'Review', sub: 'Check detections; tune thresholds from the answers' },
];

const fromHash = (): { section: Section; id: string | null } => {
  const [, s, id] = location.hash.replace('#', '').split('/').map(decodeURIComponent);
  return { section: (SECTIONS.some((x) => x.id === s) ? s : 'cameras') as Section, id: id ?? null };
};

/** Cameras and video analytics: placement, streams, masks, engines, review. */
export function CamerasTab() {
  const [{ section, id }, setNav] = useState(fromHash);
  // Links and the back button change the hash without remounting the tab.
  useEffect(() => {
    const on = () => location.hash.startsWith('#cameras') && setNav(fromHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const go = (s: Section, camId: string | null = null) => {
    setNav({ section: s, id: camId });
    history.replaceState(null, '', `#cameras/${s}${camId ? `/${encodeURIComponent(camId)}` : ''}`);
  };
  return (
    <div className="flex h-full min-h-0">
      <nav className="w-[220px] shrink-0 border-r border-ink-800 bg-ink-900/40 p-2" aria-label="Cameras sections">
        {SECTIONS.map((s) => (
          <button key={s.id} onClick={() => go(s.id)} aria-current={section === s.id ? 'page' : undefined} className={`mb-0.5 w-full rounded-md px-2.5 py-2 text-left ${section === s.id ? 'bg-ink-700/80' : 'hover:bg-ink-800'}`}>
            <div className="text-[12.5px] text-ink-100">{s.label}</div>
            <div className="text-[10.5px] leading-snug text-ink-400">{s.sub}</div>
          </button>
        ))}
        <p className="mt-4 px-2.5 text-[10.5px] leading-relaxed text-ink-500">RTSP cameras play through an on-site agent, which relays them to browsers. Source › Site agents → Find cameras lists the ONVIF cameras an agent can see.</p>
      </nav>
      <div className="min-w-0 flex-1 overflow-y-auto p-5 scroll-thin">
        {section === 'cameras' && <CamerasSection selected={id} select={(c) => go('cameras', c)} />}
        {section === 'engines' && <EnginesSection />}
        {section === 'review' && <ReviewSection openCamera={(c) => go('cameras', c)} />}
      </div>
    </div>
  );
}

function CamerasSection({ selected, select }: { selected: string | null; select: (id: string | null) => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const report = useStudio((s) => s.report);
  const cams = def.cameras ?? [];
  const sel = cams.find((c) => c.id === selected) ?? null;
  const [zone, setZone] = useState<string>(() => sel?.zone ?? cams[0]?.zone ?? 'all');
  const [adding, setAdding] = useState(false);
  const shown = cams.filter((c) => zone === 'all' || c.zone === zone);

  const add = (x: number, z: number) => {
    let n = cams.length + 1;
    let id = `CAM-${String(n).padStart(2, '0')}`;
    while (cams.some((c) => c.id === id)) id = `CAM-${String(++n).padStart(2, '0')}`;
    const c: CameraDef = { id, label: 'New camera', zone: zone === 'all' ? 'plant' : zone, x, z, mastHeight: 8, heading: 0, tilt: 8, fov: 45, range: 80, ptz: false, stream: { kind: 'scene' }, enabled: true };
    edit((d) => camerasOf(d).push(c));
    setAdding(false);
    select(id);
  };
  const live = (id: string) => report?.samples.camera?.id === id;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto max-w-2xl text-[12.5px] leading-relaxed text-ink-300">
          Place each camera where it stands and aim it: the cone on the map is what it sees. The 3D twin, the camera wall and alert positions follow after you publish.
        </p>
        <div className="flex rounded-md border border-ink-700 p-0.5 text-[11.5px]" role="group" aria-label="Area">
          {[{ id: 'all', label: 'All' }, ...cameraAreas(def)].map((z) => (
            <button key={z.id} onClick={() => setZone(z.id)} aria-pressed={zone === z.id} className={`rounded px-2 py-0.5 ${zone === z.id ? 'bg-ink-700 text-ink-100' : 'text-ink-300 hover:text-ink-100'}`}>
              {z.label}
            </button>
          ))}
        </div>
        <Button kind={adding ? 'primary' : 'outline'} icon="plus" onClick={() => setAdding(!adding)}>
          {adding ? 'Click the map to place it' : 'Add camera'}
        </Button>
      </div>
      <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <Card title="Cameras" icon="cctv" right={<span className="text-[11px] text-ink-400">{cams.length}</span>}>
          <ul className="max-h-[480px] overflow-y-auto p-1.5 scroll-thin">
            {shown.map((c) => (
              <li key={c.id}>
                <button
                  onClick={() => select(c.id)}
                  className={`w-full rounded-md px-2.5 py-1.5 text-left text-[12px] ${c.id === sel?.id ? 'bg-ink-700/80' : 'hover:bg-ink-800'}`}
                  aria-label={`${c.id} ${c.label}`}
                >
                  <div className="flex items-center gap-2">
                    <Dot tone={!c.enabled ? 'off' : c.stream?.kind === 'rtsp' ? 'warn' : 'ok'} />
                    <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-ink-300">{c.id}</span>
                    <span className="truncate">{c.label}</span>
                    {live(c.id) && <span className="sr-only">live</span>}
                  </div>
                  <div className="truncate pl-3.5 text-[10.5px] text-ink-400">
                    {c.profileLabel ?? '—'} · {c.stream?.kind === 'scene' || !c.stream ? 'simulated' : c.stream.kind.toUpperCase()}
                    {c.masks?.length ? ` · ${c.masks.length} mask${c.masks.length > 1 ? 's' : ''}` : ''}
                  </div>
                </button>
              </li>
            ))}
            {!shown.length && <li className="px-2.5 py-3 text-[12px] text-ink-400">No cameras in this area.</li>}
          </ul>
        </Card>
        <div className="h-[480px] overflow-hidden rounded-xl border border-ink-700/80">
          <CameraMap
            cameras={shown}
            selected={sel?.id ?? null}
            fitKey={zone}
            adding={adding}
            onAddAt={add}
            onSelect={select}
            onChange={(id, patch) => edit((d) => Object.assign(camerasOf(d).find((c) => c.id === id)!, patch))}
          />
        </div>
      </div>
      {sel ? <CameraEditor key={sel.id} cam={sel} onDeleted={() => select(null)} /> : <Empty icon="cctv" title="Pick a camera on the map or in the list" />}
    </div>
  );
}
