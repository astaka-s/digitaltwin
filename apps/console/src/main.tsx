import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { applyStoredTheme } from '@platform/ui';
import './index.css';
import { demAt, loadSite } from './scene/terrain/siteData';
import { loadSurvey } from './scene/terrain/survey';

// Light or dark, before the first paint.
applyStoredTheme();

const root = createRoot(document.getElementById('root')!);

function Loading({ progress, error }: { progress: number; error?: string }) {
  return (
    <div className="grid h-screen place-items-center bg-[#070b10] text-ink-300">
      <div className="w-64 text-center">
        <div className="text-[13px] font-semibold tracking-wide text-ink-100">
          OculusMining <span className="text-amber">Vision</span>
        </div>
        <div className="mt-1 text-[11px]">{error ?? 'Loading site terrain and imagery…'}</div>
        {!error && (
          <div className="mt-3 h-1 overflow-hidden rounded-full bg-ink-800">
            <div className="h-full bg-amber transition-[width] duration-300" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        )}
      </div>
    </div>
  );
}

root.render(<Loading progress={0} />);

// The layout, terrain and simulator all sample the real elevation model at
// import time, so the site rasters (and the ground survey published in the
// Studio, which replaces them where it has data) load before the app module.
loadSite((p) => root.render(<Loading progress={p} />))
  .then(() => loadSurvey(demAt))
  // Embedded views (?embed=card|kpis|table) skip the 3D app entirely.
  .then(() => (performance.mark('twin:site-loaded'), new URLSearchParams(location.search).has('embed') ? import('./embed/Embed') : import('./App')))
  .then(({ default: App }) =>
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  )
  .catch((e: Error) => root.render(<Loading progress={0} error={`Could not load the site data: ${e.message}`} />));
