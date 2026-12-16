import { useEffect, useState } from 'react';
import { CrsSection } from './site/CrsSection';
import { VehicleModelsSection } from './site/VehicleModelsSection';
import { GeofencesSection } from './site/GeofencesSection';
import { LayersSection } from './site/LayersSection';
import { LibrarySection } from './site/LibrarySection';
import { PlacementsSection } from './site/PlacementsSection';

type Section = 'library' | 'vehicles' | 'placements' | 'layers' | 'geofences' | 'crs';
const SECTIONS: { id: Section; label: string; sub: string }[] = [
  { id: 'library', label: 'Model library', sub: 'Upload, fit to site units, optimise' },
  { id: 'vehicles', label: 'Vehicle models', sub: 'What each vehicle type is drawn with' },
  { id: 'placements', label: 'Placed assets', sub: 'Fixed models on the site; CSV import' },
  { id: 'layers', label: 'Imagery and surveys', sub: 'Dated pictures and elevation; cut and fill' },
  { id: 'geofences', label: 'Geofences', sub: 'Exclusion and speed zones that raise alerts' },
  { id: 'crs', label: 'Coordinates', sub: 'UTM zone, origin, site grid, converter' },
];

const fromHash = (): { section: Section; id: string | null } => {
  const [, s, id] = location.hash.replace('#', '').split('/').map(decodeURIComponent);
  return { section: (SECTIONS.some((x) => x.id === s) ? s : 'library') as Section, id: id ?? null };
};

/** The site in 3D: models, where they stand, the ground's pictures and surveys, areas and coordinates. */
export function SiteTab() {
  const [{ section, id }, setNav] = useState(fromHash);
  useEffect(() => {
    const on = () => location.hash.startsWith('#site3d') && setNav(fromHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const go = (s: Section, sel: string | null = null) => {
    setNav({ section: s, id: sel });
    history.replaceState(null, '', `#site3d/${s}${sel ? `/${encodeURIComponent(sel)}` : ''}`);
  };
  return (
    <div className="flex h-full min-h-0">
      <nav className="w-[220px] shrink-0 border-r border-ink-800 bg-ink-900/40 p-2" aria-label="Site sections">
        {SECTIONS.map((s) => (
          <button key={s.id} onClick={() => go(s.id)} aria-current={section === s.id ? 'page' : undefined} className={`mb-0.5 w-full rounded-md px-2.5 py-2 text-left ${section === s.id ? 'bg-ink-700/80' : 'hover:bg-ink-800'}`}>
            <div className="text-[12.5px] text-ink-100">{s.label}</div>
            <div className="text-[10.5px] leading-snug text-ink-400">{s.sub}</div>
          </button>
        ))}
        <p className="mt-4 px-2.5 text-[10.5px] leading-relaxed text-ink-500">
          Files are kept in this browser in the demo; a server keeps them for everyone. IFC and other BIM formats are converted to glTF on a server (phase 6).
        </p>
      </nav>
      <div className="min-w-0 flex-1 overflow-y-auto p-5 scroll-thin">
        {section === 'library' && <LibrarySection selected={id} select={(x) => go('library', x)} />}
        {section === 'vehicles' && <VehicleModelsSection />}
        {section === 'placements' && <PlacementsSection selected={id} select={(x) => go('placements', x)} />}
        {section === 'layers' && <LayersSection />}
        {section === 'geofences' && <GeofencesSection selected={id} select={(x) => go('geofences', x)} />}
        {section === 'crs' && <CrsSection />}
      </div>
    </div>
  );
}
