import { useTwinStore, type GraphicsQuality, type PresetId, type ViewModes } from '../../store/useTwinStore';
import { useRenamed } from './EditObject';
import type { FaultKind } from '../../twin/views';
import { twinApi } from '../../scene/twinApi';
import { PRESETS } from '../../scene/SceneManager';
import { Icon, Kbd } from './ui';
import { Panel } from './Panel';

export const PRESET_ORDER: { id: PresetId; icon: string; key: string; num: string }[] = [
  { id: 'overview', icon: 'globe', key: '0', num: '' },
  { id: 'pit', icon: 'pit', key: '1', num: '1' },
  { id: 'haul', icon: 'road', key: '2', num: '2' },
  { id: 'plant', icon: 'plant', key: '3', num: '3' },
  { id: 'coal', icon: 'truck', key: '4', num: '4' },
  { id: 'port', icon: 'port', key: '5', num: '5' },
];

export function CameraPresets() {
  const active = useTwinStore((s) => s.activePreset);
  const renamed = useRenamed();
  return (
    <Panel id="presets" summary={active ? renamed(PRESETS[active].label) : 'Free camera'}>
      <div className="flex flex-col gap-0.5 px-1.5">
        {PRESET_ORDER.map((p) => {
          const on = active === p.id;
          return (
            <button
              key={p.id}
              onClick={() => twinApi.get()?.flyToPreset(p.id)}
              className={`group flex items-center gap-2.5 rounded-lg px-2 py-[7px] text-left text-[12px] transition-colors ${
                on ? 'bg-amber/12 text-amber' : 'text-ink-200 hover:bg-ink-700/60 hover:text-ink-100'
              }`}
            >
              <Icon name={p.icon} className="w-4 h-4 shrink-0" />
              <span className="flex-1 truncate">
                {p.num && <span className="font-mono text-ink-400 mr-1">{p.num}.</span>}
                {renamed(PRESETS[p.id].label)}
              </span>
              <Kbd>{p.key}</Kbd>
            </button>
          );
        })}
      </div>
    </Panel>
  );
}

export const MODES: { key: keyof ViewModes | 'standard'; label: string; icon: string; hint: string; kbd: string }[] = [
  { key: 'standard', label: 'Standard PBR', icon: 'cube', hint: 'Physically based materials', kbd: 'S' },
  { key: 'xray', label: 'X-Ray / Wireframe', icon: 'xray', hint: 'See through structures', kbd: 'X' },
  { key: 'exploded', label: 'Exploded Plant', icon: 'explode', hint: 'Separate CPP assemblies', kbd: 'E' },
  { key: 'thermal', label: 'Thermal Stockpiles', icon: 'thermal', hint: 'Spontaneous-combustion risk', kbd: 'T' },
  { key: 'environment', label: 'Environment', icon: 'globe', hint: 'Satellite ground, trees, land beyond the site', kbd: 'V' },
  { key: 'focus', label: 'Focus on Assets', icon: 'target', hint: 'Mute surroundings, emphasise machines', kbd: 'M' },
  { key: 'tags', label: 'Vehicle Tags', icon: 'truck', hint: 'ID, speed and status above trucks and machines', kbd: 'L' },
  { key: 'fov', label: 'CCTV FOV Cones', icon: 'cctv', hint: 'Camera coverage frustums', kbd: 'F' },
  { key: 'network', label: 'Network', icon: 'wave', hint: 'Routers, switches, radios and links, coloured by status', kbd: 'N' },
];

export function ViewModeToggles() {
  const vm = useTwinStore((s) => s.viewModes);
  const toggle = useTwinStore((s) => s.toggleView);
  const setStandard = useTwinStore((s) => s.setStandard);
  const standard = !vm.xray && !vm.thermal;
  const activeLabels = MODES.filter((m) => (m.key === 'standard' ? standard : vm[m.key])).map((m) => m.label.split(' ')[0]);
  return (
    <Panel id="modes" summary={activeLabels.join(' · ')}>
      <div className="flex flex-col gap-0.5 px-1.5">
        {MODES.map((m) => {
          const on = m.key === 'standard' ? standard : vm[m.key];
          return (
            <button
              key={m.key}
              role="switch"
              aria-checked={on}
              onClick={() => {
                if (m.key === 'standard') setStandard();
                else toggle(m.key);
                if (m.key === 'exploded' && !vm.exploded) twinApi.get()?.flyToPreset('plant');
              }}
              className={`flex items-center gap-2.5 rounded-lg px-2 py-[6px] text-left transition-colors ${on ? 'bg-cctv/10' : 'hover:bg-ink-700/60'}`}
            >
              <Icon name={m.icon} className={`w-4 h-4 shrink-0 ${on ? 'text-cctv' : 'text-ink-400'}`} />
              <span className="flex-1 min-w-0">
                <span className={`block text-[12px] ${on ? 'text-ink-100' : 'text-ink-200'}`}>{m.label}</span>
                <span className="block text-[10px] text-ink-400 truncate">{m.hint}</span>
              </span>
              <span className={`relative h-4 w-7 rounded-full transition-colors ${on ? 'bg-cctv/80' : 'bg-ink-600'}`}>
                <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-ink-100 transition-all ${on ? 'left-3.5' : 'left-0.5'}`} />
              </span>
            </button>
          );
        })}
      </div>
      <GraphicsQualityPicker />
    </Panel>
  );
}

export const QUALITIES: { id: GraphicsQuality; label: string; hint: string }[] = [
  { id: 'balanced', label: 'Balanced', hint: 'No post-processing; best for laptops' },
  { id: 'high', label: 'High', hint: 'Ambient occlusion, film grade' },
  { id: 'ultra', label: 'Ultra', hint: 'Sharper AO, 8K shadows, bloom, retina' },
];

function GraphicsQualityPicker() {
  const q = useTwinStore((s) => s.quality);
  const setQ = useTwinStore((s) => s.setQuality);
  return (
    <div className="mt-1.5 border-t border-ink-700/60 px-3 pt-2">
      <div className="mb-1.5 flex items-center justify-between text-[10px] uppercase tracking-[0.14em] text-ink-400">Graphics</div>
      <div role="radiogroup" aria-label="Graphics quality" className="flex rounded-md bg-ink-800 p-0.5">
        {QUALITIES.map((o) => (
          <button
            key={o.id}
            role="radio"
            aria-checked={q === o.id}
            title={o.hint}
            onClick={() => setQ(o.id)}
            className={`flex-1 rounded py-1 text-[11px] ${q === o.id ? 'bg-ink-600 text-ink-100' : 'text-ink-400 hover:text-ink-200'}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export const FAULTS: { kind: FaultKind; label: string; where: string; icon: string }[] = [
  { kind: 'chute-blockage', label: 'Chute Blockage', where: 'Conveyor CV-02', icon: 'layers' },
  { kind: 'thermal-hotspot', label: 'Thermal Hotspot >65°C', where: 'Clean coal stockpile', icon: 'flame' },
  { kind: 'highwall-movement', label: 'Highwall Slope Movement', where: 'North wall · RAD-01', icon: 'slope' },
  { kind: 'truck-speeding', label: 'Truck Speeding', where: 'Haul road HR-1', icon: 'truck' },
  { kind: 'truck-fatigue', label: 'Driver Fatigue', where: 'In-cab DSS', icon: 'gauge' },
];

export function SimulationControls() {
  const paused = useTwinStore((s) => s.paused);
  const timeScale = useTwinStore((s) => s.timeScale);
  const setPaused = useTwinStore((s) => s.setPaused);
  const setTimeScale = useTwinStore((s) => s.setTimeScale);
  const trigger = useTwinStore((s) => s.trigger);
  return (
    <Panel
      id="sim"
      right={<span className={`shrink-0 text-[10px] font-mono ${paused ? 'text-warn' : 'text-ok'}`}>{paused ? '■ PAUSED' : `● LIVE ${timeScale}×`}</span>}
    >
      <div className="flex items-center gap-1.5 px-3 pb-2">
        <button
          onClick={() => setPaused(!paused)}
          aria-label={paused ? 'Resume simulation' : 'Pause simulation'}
          className="grid place-items-center h-7 w-9 rounded-md bg-ink-700 hover:bg-ink-600 text-ink-100"
        >
          <Icon name={paused ? 'play' : 'pause'} className="w-3.5 h-3.5" />
        </button>
        <div className="flex flex-1 rounded-md bg-ink-800 p-0.5">
          {[1, 2, 4, 8].map((s) => (
            <button
              key={s}
              onClick={() => setTimeScale(s)}
              className={`flex-1 rounded py-1 font-mono text-[11px] ${timeScale === s ? 'bg-ink-600 text-ink-100' : 'text-ink-400 hover:text-ink-200'}`}
            >
              {s}×
            </button>
          ))}
        </div>
      </div>
      <div className="px-3 pb-1 text-[10px] uppercase tracking-[0.14em] text-ink-400">Fault injection</div>
      <div className="flex flex-col gap-1 px-1.5">
        {FAULTS.map((f) => (
          <button
            key={f.kind}
            onClick={() => trigger(f.kind)}
            className="group flex items-center gap-2.5 rounded-lg border border-transparent px-2 py-[6px] text-left hover:border-alarm/40 hover:bg-alarm/10"
          >
            <Icon name={f.icon} className="w-4 h-4 shrink-0 text-ink-400 group-hover:text-alarm" />
            <span className="flex-1 min-w-0">
              <span className="block text-[12px] text-ink-200 group-hover:text-ink-100">{f.label}</span>
              <span className="block text-[10px] text-ink-400 truncate">{f.where}</span>
            </span>
            <Icon name="bolt" className="w-3.5 h-3.5 text-ink-500 group-hover:text-alarm" />
          </button>
        ))}
      </div>
    </Panel>
  );
}
