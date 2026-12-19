import { useMemo, useState } from 'react';
import type { AssetDef, PlacementDef, SiteCrsDef } from '@platform/contracts';
import { fromSite, guessSystem, toSite, type CoordSystem } from '@platform/runtime';
import { Button, Card, Chip, Empty } from '../../components/common';
import { NumIn, Row, Select, TextIn } from '../../components/fields';
import { nextId, siteOf } from '../../lib/site';
import { useStudio, useWorking } from '../../state/studio';
import { SiteMap } from './SiteMap';

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => ((((r * 180) / Math.PI) % 360) + 360) % 360;
const r1 = (v: number) => Math.round(v * 10) / 10;

export const SYSTEMS: { value: CoordSystem; label: string; a: string; b: string }[] = [
  { value: 'latlon', label: 'Latitude / longitude (decimal)', a: 'Lat', b: 'Lon' },
  { value: 'utm', label: 'UTM', a: 'Easting', b: 'Northing' },
  { value: 'site', label: 'Site metres', a: 'East', b: 'South' },
  { value: 'grid', label: 'Site grid', a: 'Grid E', b: 'Grid N' },
];

/** A coordinate pair in the chosen system, for display and typing. */
export function pairIn(crs: SiteCrsDef, sys: CoordSystem, x: number, z: number): [number, number] {
  const f = fromSite(crs, x, z);
  if (sys === 'site') return [r1(x), r1(z)];
  if (sys === 'utm') return [Math.round(f.utm.easting * 100) / 100, Math.round(f.utm.northing * 100) / 100];
  if (sys === 'latlon') return [Math.round(f.latlon.lat * 1e7) / 1e7, Math.round(f.latlon.lon * 1e7) / 1e7];
  return f.grid ? [Math.round(f.grid.east * 100) / 100, Math.round(f.grid.north * 100) / 100] : [NaN, NaN];
}

/** Fixed assets on the site: drag to move, drag the front handle to turn, or type positions in any coordinate system. */
export function PlacementsSection({ selected, select }: { selected: string | null; select: (id: string | null) => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const site = def.site;
  const crs = site?.crs;
  const list = site?.placements ?? [];
  const models = (site?.assets ?? []).filter((a) => a.kind === 'model');
  const byId = new Map(models.map((a) => [a.id, a]));
  const sel = list.find((p) => p.id === selected) ?? null;
  const [adding, setAdding] = useState<string | null>(null);
  const [live, setLive] = useState<Partial<PlacementDef> | null>(null);
  const [sys, setSys] = useState<CoordSystem>('latlon');
  const [hover, setHover] = useState<{ x: number; z: number } | null>(null);
  const [csv, setCsv] = useState(false);
  const fitPts = useMemo(() => (list.length ? list.map((p) => [p.x, p.z] as [number, number]) : ([[1900, 1450], [2500, 1850]] as [number, number][])), [list.length]);

  const setP = (id: string, patch: Partial<PlacementDef>) => edit((d) => Object.assign(siteOf(d).placements.find((p) => p.id === id)!, patch));
  const add = (x: number, z: number) => {
    const a = byId.get(adding!);
    if (!a) return;
    const id = nextId('PL', list);
    edit((d) => siteOf(d).placements.push({ id, label: a.label.replace(/ \(sample\)$/, ''), assetId: a.id, x: r1(x), z: r1(z), heading: 0, scale: 1, enabled: true }));
    setAdding(null);
    select(id);
  };

  if (!crs) return null;
  const shown = list.map((p) => (live && p.id === selected ? { ...p, ...live } : p));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto max-w-2xl text-[12.5px] leading-relaxed text-ink-300">
          Put library models on the site: plant, tanks, offices, anything that does not move. They stand on the ground unless given an elevation. Link one to an object and clicking it in the twin opens that object.
        </p>
        <Button kind="outline" onClick={() => setCsv(true)}>
          Import CSV
        </Button>
        <Select label="Model to place" className="!w-[260px]" value={adding ?? ''} options={[{ value: '', label: 'Place a model…' }, ...models.map((m) => ({ value: m.id, label: `Place ${m.label}` }))]} onChange={(v) => setAdding(v || null)} />
        {adding && (
          <Button kind="ghost" onClick={() => setAdding(null)}>
            Cancel
          </Button>
        )}
      </div>
      {!models.length && <p className="text-[12px] text-warn">Add a model to the library first.</p>}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <div className="relative h-[540px]">
            <SiteMap
              label="Placement map"
              fit={fitPts}
              fitKey={String(list.length > 0)}
              cursor={adding ? 'cursor-crosshair' : undefined}
              onPoint={(p) => (adding ? add(p.x, p.z) : select(null))}
              onMovePointer={setHover}
            >
              {({ px, drag }) =>
                shown.map((p) => {
                  const a = byId.get(p.assetId);
                  const [l, w] = a?.model?.size ?? [6, 4];
                  const L = Math.max(l * p.scale, 6 * px);
                  const Wd = Math.max(w * p.scale, 4 * px);
                  const isSel = p.id === selected;
                  const tip = { x: p.x + Math.sin(rad(p.heading)) * (L / 2 + 14 * px), z: p.z - Math.cos(rad(p.heading)) * (L / 2 + 14 * px) };
                  return (
                    <g key={p.id} opacity={p.enabled ? 1 : 0.45}>
                      <g transform={`translate(${p.x} ${p.z}) rotate(${p.heading - 90})`}>
                        <rect
                          x={-L / 2}
                          y={-Wd / 2}
                          width={L}
                          height={Wd}
                          fill={isSel ? 'rgba(255,176,32,0.35)' : 'rgba(255,255,255,0.18)'}
                          stroke={isSel ? '#ffb020' : 'rgba(255,255,255,0.8)'}
                          strokeWidth={isSel ? 2 : 1}
                          vectorEffect="non-scaling-stroke"
                          className="cursor-move"
                          onPointerDown={(e) => {
                            select(p.id);
                            const start = { x: p.x, z: p.z };
                            let off: { x: number; z: number } | null = null;
                            let last: Partial<PlacementDef> | null = null;
                            drag(
                              e,
                              (q) => {
                                off ??= { x: q.x - start.x, z: q.z - start.z };
                                last = { x: r1(q.x - off.x), z: r1(q.z - off.z) };
                                setLive(last);
                              },
                              () => {
                                if (last) setP(p.id, last);
                                setLive(null);
                              },
                            );
                          }}
                        >
                          <title>{p.label}</title>
                        </rect>
                        <path d={`M ${L / 2 - Math.min(L, Wd) * 0.35} ${-Wd * 0.3} L ${L / 2} 0 L ${L / 2 - Math.min(L, Wd) * 0.35} ${Wd * 0.3}`} fill="none" stroke={isSel ? '#ffb020' : 'white'} strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none" />
                      </g>
                      {isSel && (
                        <>
                          <line x1={p.x} y1={p.z} x2={tip.x} y2={tip.z} stroke="#ffb020" strokeDasharray="3 3" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />
                          <circle
                            cx={tip.x}
                            cy={tip.z}
                            r={6 * px}
                            fill="#0b1118"
                            stroke="#ffb020"
                            strokeWidth={2}
                            vectorEffect="non-scaling-stroke"
                            className="cursor-pointer"
                            aria-label="Turn"
                            onPointerDown={(e) => {
                              let last: Partial<PlacementDef> | null = null;
                              drag(
                                e,
                                (q) => {
                                  last = { heading: Math.round(deg(Math.atan2(q.x - p.x, -(q.z - p.z)))) };
                                  setLive(last);
                                },
                                () => {
                                  if (last) setP(p.id, last);
                                  setLive(null);
                                },
                              );
                            }}
                          />
                        </>
                      )}
                      <text x={p.x} y={p.z + Wd / 2 + 13 * px} fontSize={11 * px} fill="var(--map-label)" textAnchor="middle" pointerEvents="none" style={{ paintOrder: 'stroke', stroke: 'var(--map-halo)', strokeWidth: 3 * px }}>
                        {p.label}
                      </text>
                    </g>
                  );
                })
              }
            </SiteMap>
            <div className="pointer-events-none absolute right-2 top-2 rounded bg-black/65 px-2 py-1 font-mono text-[10.5px] text-white/85">
              {hover ? pairIn(crs, sys, hover.x, hover.z).join(', ') : SYSTEMS.find((s) => s.value === sys)!.label}
            </div>
            {adding && <div className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 rounded bg-amber px-2.5 py-1 text-[11.5px] font-medium text-ink-950">Click where {byId.get(adding)?.label} goes</div>}
          </div>
        </Card>
        <div className="space-y-4">
          {sel ? (
            <PlacementEditor p={sel} models={models} sys={sys} setSys={setSys} onDeleted={() => select(null)} />
          ) : (
            <Card>
              <Empty icon="target" title={list.length ? 'Pick a placed asset' : 'Nothing placed yet'}>
                {list.length ? 'Click one on the map or in the list.' : 'Choose a model above, then click the map where it stands. Or import a CSV of positions.'}
              </Empty>
            </Card>
          )}
          <Card title="Placed assets" icon="target" right={<span className="text-[11.5px] text-ink-400">{list.length}</span>}>
            <ul className="max-h-[260px] divide-y divide-ink-800 overflow-y-auto scroll-thin">
              {list.map((p) => (
                <li key={p.id}>
                  <button onClick={() => select(p.id)} className={`flex w-full items-center gap-2 px-3.5 py-1.5 text-left text-[12px] ${p.id === selected ? 'bg-ink-700/50' : 'hover:bg-ink-800/70'}`}>
                    <span className="w-[48px] font-mono text-[11px] text-ink-400">{p.id}</span>
                    <span className="flex-1 truncate">{p.label}</span>
                    {p.objectId && <Chip tone="info">{p.objectId}</Chip>}
                    {!byId.has(p.assetId) && <Chip tone="alarm">no model</Chip>}
                    {!p.enabled && <Chip>off</Chip>}
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
      {csv && <CsvImport models={models} onClose={() => setCsv(false)} />}
    </div>
  );
}

function PlacementEditor({ p, models, sys, setSys, onDeleted }: { p: PlacementDef; models: AssetDef[]; sys: CoordSystem; setSys: (s: CoordSystem) => void; onDeleted: () => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const crs = def.site!.crs;
  const set = (fn: (x: PlacementDef) => void) => edit((d) => fn(siteOf(d).placements.find((x) => x.id === p.id)!));
  const s = SYSTEMS.find((x) => x.value === sys)!;
  const [a, b] = pairIn(crs, sys, p.x, p.z);
  const setPair = (na: number, nb: number) => {
    const q = toSite(crs, sys, na, nb);
    set((x) => {
      x.x = r1(q.x);
      x.z = r1(q.z);
    });
  };
  const systems = SYSTEMS.filter((x) => x.value !== 'grid' || crs.localGrid);
  return (
    <Card
      title={<input aria-label="Placement name" className="rounded bg-transparent outline-none hover:bg-ink-800 focus:bg-ink-800" value={p.label} onChange={(e) => set((x) => (x.label = e.target.value))} />}
      icon="target"
      right={
        <span className="flex items-center gap-1.5">
          <span className="font-mono text-[11px] text-ink-400">{p.id}</span>
          <label className="flex items-center gap-1 text-[11.5px] text-ink-300">
            <input type="checkbox" checked={p.enabled} onChange={(e) => set((x) => (x.enabled = e.target.checked))} /> on
          </label>
          <Button
            kind="ghost"
            icon="trash"
            title="Remove"
            onClick={() => {
              edit((d) => (siteOf(d).placements = siteOf(d).placements.filter((x) => x.id !== p.id)));
              onDeleted();
            }}
          />
        </span>
      }
    >
      <div className="p-3.5 text-[12px]">
        <Row label="Model">
          <Select label="Placed model" value={p.assetId} options={models.map((m) => ({ value: m.id, label: m.label }))} onChange={(v) => set((x) => (x.assetId = v))} />
        </Row>
        <Row label="Coordinates in">
          <Select label="Coordinate system" value={sys} options={systems} onChange={setSys} />
        </Row>
        <Row label="Position">
          <div className="flex items-center gap-1.5">
            <span className="text-ink-400">{s.a}</span>
            <NumIn key={`${sys}a${p.x}${p.z}`} label={s.a} className="!w-[120px]" value={a} onChange={(v) => v !== undefined && setPair(v, b)} />
            <span className="text-ink-400">{s.b}</span>
            <NumIn key={`${sys}b${p.x}${p.z}`} label={s.b} className="!w-[120px]" value={b} onChange={(v) => v !== undefined && setPair(a, v)} />
          </div>
        </Row>
        <Row label="Elevation" hint="Leave empty to stand on the ground (the lowest point under the model). Site metres above the origin's elevation.">
          <div className="flex items-center gap-1.5">
            <NumIn label="Elevation" className="!w-[90px]" value={p.y} placeholder="on ground" onChange={(v) => set((x) => (v === undefined ? delete x.y : (x.y = v)))} />
            <span className="text-ink-500">m</span>
          </div>
        </Row>
        <Row label="Heading" hint="Compass bearing of the model's front: 0 north, 90 east.">
          <div className="flex items-center gap-1.5">
            <NumIn label="Heading" className="!w-[70px]" value={p.heading} onChange={(v) => v !== undefined && set((x) => (x.heading = ((v % 360) + 360) % 360))} />
            <span className="text-ink-500">°</span>
            <span className="ml-2 text-ink-400">tilt</span>
            <NumIn label="Pitch" className="!w-[56px]" value={p.pitch} placeholder="0" onChange={(v) => set((x) => (x.pitch = v))} />
            <NumIn label="Roll" className="!w-[56px]" value={p.roll} placeholder="0" onChange={(v) => set((x) => (x.roll = v))} />
          </div>
        </Row>
        <Row label="Scale">
          <NumIn label="Scale" className="!w-[80px]" value={p.scale} onChange={(v) => v !== undefined && v > 0 && set((x) => (x.scale = v))} />
        </Row>
        <Row label="Stands for" hint="The id of a twin (e.g. FB-01). Clicking the model in the twin opens it.">
          <TextIn label="Object id" mono value={p.objectId} placeholder="no object" onChange={(v) => set((x) => (v.trim() ? (x.objectId = v.trim()) : delete x.objectId))} />
        </Row>
      </div>
    </Card>
  );
}

/** Rows of label, model, two coordinates and optional heading/scale/elevation/object. */
export function parseCsv(text: string, crs: SiteCrsDef, models: AssetDef[], forced?: CoordSystem) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return { rows: [], errors: ['Nothing to import.'], sys: 'site' as CoordSystem };
  const sep = lines[0].includes(';') && !lines[0].includes(',') ? ';' : lines[0].includes('\t') ? '\t' : ',';
  const head = lines[0].split(sep).map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const ci = {
    label: col('label', 'name', 'asset'),
    model: col('model', 'asset_id', 'assetid', 'model_id'),
    a: col('x', 'east', 'easting', 'e', 'lat', 'latitude', 'grid_e', 'gride'),
    b: col('z', 'south', 'northing', 'n', 'north', 'lon', 'lng', 'longitude', 'grid_n', 'gridn'),
    heading: col('heading', 'bearing', 'rotation', 'yaw'),
    scale: col('scale'),
    y: col('elevation', 'y', 'rl', 'height'),
    object: col('object', 'object_id', 'objectid'),
  };
  const errors: string[] = [];
  if (ci.a < 0 || ci.b < 0) return { rows: [], errors: ['The first line must name the columns, with two coordinates: x,z (site), easting,northing (UTM), lat,lon, or grid_e,grid_n.'], sys: 'site' as CoordSystem };
  const named = head[ci.a];
  let sys: CoordSystem = forced ?? (['lat', 'latitude'].includes(named) ? 'latlon' : ['easting', 'e'].includes(named) ? 'utm' : ['grid_e', 'gride'].includes(named) ? 'grid' : 'site');
  const first = lines[1]?.split(sep);
  if (!forced && first && sys === 'site') sys = guessSystem(Number(first[ci.a]), Number(first[ci.b]), crs);
  const rows: (Omit<PlacementDef, 'id'> & { line: number })[] = [];
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(sep).map((v) => v.trim());
    const A = Number(c[ci.a]);
    const B = Number(c[ci.b]);
    if (!Number.isFinite(A) || !Number.isFinite(B)) {
      errors.push(`Line ${i + 1}: coordinates are not numbers.`);
      continue;
    }
    const ref = ci.model >= 0 ? c[ci.model] : '';
    const m = models.find((x) => x.id === ref || x.label.toLowerCase() === ref.toLowerCase()) ?? (models.length === 1 ? models[0] : undefined);
    if (!m) {
      errors.push(`Line ${i + 1}: no model "${ref}" in the library.`);
      continue;
    }
    let q: { x: number; z: number };
    try {
      q = toSite(crs, sys, A, B);
    } catch (e) {
      errors.push(`Line ${i + 1}: ${(e as Error).message}`);
      continue;
    }
    if (Math.abs(q.x) > 50_000 || Math.abs(q.z) > 50_000) {
      errors.push(`Line ${i + 1}: ${Math.round(Math.hypot(q.x, q.z) / 1000)} km from the site: wrong coordinate system?`);
      continue;
    }
    const num = (k: number) => (k >= 0 && c[k] !== '' && Number.isFinite(Number(c[k])) ? Number(c[k]) : undefined);
    rows.push({
      line: i + 1,
      label: (ci.label >= 0 && c[ci.label]) || m.label,
      assetId: m.id,
      x: r1(q.x),
      z: r1(q.z),
      heading: num(ci.heading) ?? 0,
      scale: num(ci.scale) ?? 1,
      ...(num(ci.y) !== undefined ? { y: num(ci.y)! - (sys === 'site' ? 0 : crs.origin.elevation) } : {}),
      ...(ci.object >= 0 && c[ci.object] ? { objectId: c[ci.object] } : {}),
      enabled: true,
    });
  }
  return { rows, errors, sys };
}

function CsvImport({ models, onClose }: { models: AssetDef[]; onClose: () => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const crs = def.site!.crs;
  const [text, setText] = useState('label,model,easting,northing,heading\n');
  const [forced, setForced] = useState<CoordSystem | 'auto'>('auto');
  const res = useMemo(() => parseCsv(text, crs, models, forced === 'auto' ? undefined : forced), [text, forced, models, crs]);
  const apply = () => {
    edit((d) => {
      const s = siteOf(d);
      for (const r of res.rows) {
        const { line: _line, ...p } = r;
        s.placements.push({ id: nextId('PL', s.placements), ...p });
      }
    });
    onClose();
  };
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/60 p-6" role="dialog" aria-label="Import placements">
      <div className="panel flex max-h-full w-[760px] max-w-full flex-col overflow-hidden rounded-xl">
        <header className="flex items-center gap-2 border-b border-ink-700 px-4 py-3">
          <h2 className="mr-auto text-[13.5px] font-semibold">Import placements from CSV</h2>
          <Button kind="ghost" icon="close" onClick={onClose} title="Close" />
        </header>
        <div className="space-y-3 overflow-y-auto p-4 text-[12px]">
          <p className="leading-relaxed text-ink-300">
            One asset per line. Columns: <code>label</code>, <code>model</code> (library id or name), two coordinates (<code>x,z</code> site metres, <code>easting,northing</code> UTM {crs.zone}
            {crs.hemisphere}, <code>lat,lon</code>, or <code>grid_e,grid_n</code>), and optionally <code>heading</code>, <code>scale</code>, <code>elevation</code>, <code>object</code>.
          </p>
          <div className="flex items-center gap-2">
            <label className="cursor-pointer rounded-md border border-ink-600 px-2.5 py-1 hover:bg-ink-800">
              Choose file
              <input type="file" accept=".csv,.txt,.tsv" className="sr-only" aria-label="CSV file" onChange={async (e) => e.target.files?.[0] && setText(await e.target.files[0].text())} />
            </label>
            <span className="text-ink-400">Coordinates are</span>
            <Select label="CSV coordinate system" value={forced} options={[{ value: 'auto' as const, label: `detected: ${SYSTEMS.find((s) => s.value === res.sys)?.label}` }, ...SYSTEMS.map((s) => ({ value: s.value, label: s.label }))]} onChange={(v) => setForced(v)} />
          </div>
          <textarea aria-label="CSV text" className="field h-[160px] w-full font-mono text-[11.5px]" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
          {res.errors.length > 0 && (
            <ul className="space-y-0.5 text-[11.5px] text-warn">
              {res.errors.slice(0, 8).map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
          {res.rows.length > 0 && (
            <table className="w-full text-[11.5px]">
              <thead className="text-left text-[10.5px] uppercase tracking-[0.08em] text-ink-400">
                <tr>
                  <th className="py-1 font-normal">Label</th>
                  <th className="font-normal">Model</th>
                  <th className="font-normal">Site E, S (m)</th>
                  <th className="font-normal">Heading</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-800">
                {res.rows.slice(0, 12).map((r) => (
                  <tr key={r.line}>
                    <td className="py-1">{r.label}</td>
                    <td>{models.find((m) => m.id === r.assetId)?.label}</td>
                    <td className="font-mono">
                      {r.x}, {r.z}
                    </td>
                    <td>{r.heading}°</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <footer className="flex items-center gap-2 border-t border-ink-700 px-4 py-3">
          <span className="text-[11.5px] text-ink-400">{res.rows.length} ready</span>
          <span className="ml-auto" />
          <Button kind="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button kind="primary" icon="check" disabled={!res.rows.length} onClick={apply}>
            Add {res.rows.length}
          </Button>
        </footer>
      </div>
    </div>
  );
}
