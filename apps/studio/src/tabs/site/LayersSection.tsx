import { useMemo, useState } from 'react';
import type { AssetDef, SiteCrsDef } from '@platform/contracts';
import { newAssetKey, toSite, type CoordSystem } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { Button, Card, Chip, Empty } from '../../components/common';
import { NumIn, Row, Select, TextIn } from '../../components/fields';
import { cutFill, gridBlob, importRaster, RASTER_FORMATS, type Bounds, type RasterResult } from '../../lib/rasterImport';
import { assetStore, mb, nextId, siteOf, useAssetUrl, useMissingFiles } from '../../lib/site';
import { useStudio, useWorking } from '../../state/studio';
import { pairIn, SYSTEMS } from './PlacementsSection';
import { SiteMap } from './SiteMap';

const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Dated drone or satellite imagery and elevation surveys: upload them, pick
 * which ones the twin shows, and compare two surveys for cut and fill.
 */
export function LayersSection() {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const site = def.site;
  const list = (site?.assets ?? []).filter((a) => a.kind !== 'model').sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  const missing = useMissingFiles(list);
  const [adding, setAdding] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [compare, setCompare] = useState<{ a?: string; b?: string }>({});
  const [diff, setDiff] = useState<{ cut: number; fill: number; net: number; area: number; url: string; bounds: Bounds; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const layers = site?.layers ?? {};
  const imagery = list.filter((a) => a.kind === 'imagery');
  const dems = list.filter((a) => a.kind === 'elevation');
  const setLayers = (fn: (l: typeof layers) => void) => edit((d) => fn(siteOf(d).layers));
  const shownId = preview ?? layers.imagery ?? layers.elevation;
  const shown = list.find((a) => a.id === shownId);

  const runCompare = async () => {
    const A = dems.find((d) => d.id === compare.a);
    const B = dems.find((d) => d.id === compare.b);
    if (!A?.raster?.grid || !B?.raster?.grid) return;
    setBusy(true);
    try {
      const load = async (x: AssetDef) => ({ grid: new Float32Array(await (await assetStore.get(x.raster!.grid!.key))!.arrayBuffer()), width: x.raster!.grid!.width, height: x.raster!.grid!.height, bounds: x.raster!.bounds });
      const r = await cutFill(await load(A), await load(B));
      if (!r) return alert('These two surveys do not overlap.');
      setDiff({ ...r, url: URL.createObjectURL(r.picture), label: `${A.date ?? A.label} → ${B.date ?? B.label}` });
    } catch (e) {
      alert(`Could not compare: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const fit = useMemo(() => (shown?.raster ? ([[shown.raster.bounds.minX, shown.raster.bounds.minZ], [shown.raster.bounds.maxX, shown.raster.bounds.maxZ]] as [number, number][]) : ([[0, 0], [2600, 1900]] as [number, number][])), [shown?.id]);
  if (!site) return null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto max-w-2xl text-[12.5px] leading-relaxed text-ink-300">
          Drone orthophotos, satellite pictures and elevation surveys, each with its capture date. The twin drapes the chosen picture on the ground and shades the chosen survey over it. Two surveys give cut and fill volumes.
        </p>
        <Button kind="primary" icon="plus" onClick={() => setAdding(true)}>
          Add imagery or survey
        </Button>
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <div className="relative h-[520px]">
            <SiteMap label="Layers map" fit={fit} fitKey={shown?.id ?? 'none'}>
              {() => (
                <>
                  {shown?.raster && <RasterImage a={shown} opacity={shown.kind === 'imagery' ? (layers.opacity ?? 1) : 0.85} />}
                  {diff && <image href={diff.url} x={diff.bounds.minX} y={diff.bounds.minZ} width={diff.bounds.maxX - diff.bounds.minX} height={diff.bounds.maxZ - diff.bounds.minZ} preserveAspectRatio="none" />}
                  {shown?.raster && (
                    <rect
                      x={shown.raster.bounds.minX}
                      y={shown.raster.bounds.minZ}
                      width={shown.raster.bounds.maxX - shown.raster.bounds.minX}
                      height={shown.raster.bounds.maxZ - shown.raster.bounds.minZ}
                      fill="none"
                      stroke="#ffb020"
                      strokeDasharray="6 4"
                      vectorEffect="non-scaling-stroke"
                      pointerEvents="none"
                    />
                  )}
                </>
              )}
            </SiteMap>
            {shown && (
              <div className="pointer-events-none absolute left-3 top-3 rounded bg-black/65 px-2 py-1 text-[11px] text-white/85">
                {preview ? 'Preview: ' : 'Shown in the twin: '}
                {shown.label} · {shown.date}
              </div>
            )}
          </div>
        </Card>
        <div className="space-y-4">
          <Card title="Shown in the twin" icon="layers">
            <div className="p-3.5 text-[12px]">
              <Row label="Imagery">
                <Select label="Imagery layer" value={layers.imagery ?? ''} options={[{ value: '', label: 'None (built-in ground)' }, ...imagery.map((a) => ({ value: a.id, label: `${a.date ?? '—'} · ${a.label}` }))]} onChange={(v) => setLayers((l) => (v ? (l.imagery = v) : delete l.imagery))} />
              </Row>
              <Row label="Opacity">
                <input type="range" aria-label="Imagery opacity" min={0.1} max={1} step={0.05} value={layers.opacity ?? 1} onChange={(e) => setLayers((l) => (l.opacity = Number(e.target.value)))} className="w-full accent-amber" />
              </Row>
              <Row label="Elevation" hint="Shown as shading over the ground. The ground's shape stays the built-in terrain in this demo.">
                <Select label="Elevation layer" value={layers.elevation ?? ''} options={[{ value: '', label: 'None' }, ...dems.map((a) => ({ value: a.id, label: `${a.date ?? '—'} · ${a.label}` }))]} onChange={(v) => setLayers((l) => (v ? (l.elevation = v) : delete l.elevation))} />
              </Row>
            </div>
          </Card>
          <Card title="Imagery and surveys" icon="layers" right={<span className="text-[11.5px] text-ink-400">{list.length}</span>}>
            {list.length ? (
              <ul className="max-h-[300px] divide-y divide-ink-800 overflow-y-auto scroll-thin">
                {list.map((a) => (
                  <li key={a.id} className={`flex items-center gap-2 px-3.5 py-2 text-[12px] ${preview === a.id ? 'bg-ink-700/50' : ''}`}>
                    <button className="min-w-0 flex-1 text-left" onClick={() => setPreview(preview === a.id ? null : a.id)} title="Preview on the map">
                      <span className="block truncate">
                        <span className="font-mono text-[11px] text-ink-400">{a.date}</span> {a.label}
                      </span>
                      <span className="block text-[11px] text-ink-400">
                        {a.kind === 'imagery' ? 'Imagery' : `Elevation ${a.raster?.elevation ? `${a.raster.elevation.min.toFixed(0)}–${a.raster.elevation.max.toFixed(0)} m` : ''}`} · {a.raster?.width}×{a.raster?.height} px ·{' '}
                        {a.raster ? `${r1((a.raster.bounds.maxX - a.raster.bounds.minX) / a.raster.width)} m/px` : ''} · {mb(a.file.bytes)}
                      </span>
                    </button>
                    {missing.has(a.id) && <Chip tone="warn">file not here</Chip>}
                    {(layers.imagery === a.id || layers.elevation === a.id) && <Chip tone="ok">shown</Chip>}
                    <Button
                      kind="ghost"
                      icon="trash"
                      title="Remove"
                      onClick={() => {
                        if (layers.imagery === a.id || layers.elevation === a.id) return alert('It is shown in the twin: choose another layer first.');
                        if (confirm(`Remove ${a.label} (${a.date})?`)) edit((d) => (siteOf(d).assets = siteOf(d).assets.filter((x) => x.id !== a.id)));
                      }}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <Empty icon="layers" title="No imagery or surveys">
                GeoTIFFs place themselves. JPG and PNG need their world file or typed corners.
              </Empty>
            )}
          </Card>
          <Card title="Cut and fill" icon="slope">
            <div className="p-3.5 text-[12px]">
              {dems.length < 2 ? (
                <p className="text-ink-400">Add two elevation surveys of the same area to see what was dug and dumped between them.</p>
              ) : (
                <>
                  <Row label="From">
                    <Select label="Earlier survey" value={compare.a} options={dems.map((a) => ({ value: a.id, label: `${a.date} · ${a.label}` }))} onChange={(v) => setCompare({ ...compare, a: v })} />
                  </Row>
                  <Row label="To">
                    <Select label="Later survey" value={compare.b} options={dems.map((a) => ({ value: a.id, label: `${a.date} · ${a.label}` }))} onChange={(v) => setCompare({ ...compare, b: v })} />
                  </Row>
                  <div className="mt-1 flex items-center gap-2">
                    <Button kind="outline" disabled={!compare.a || !compare.b || compare.a === compare.b || busy} onClick={() => void runCompare()}>
                      {busy ? 'Comparing…' : 'Compare'}
                    </Button>
                    {diff && (
                      <Button kind="ghost" onClick={() => setDiff(null)}>
                        Clear
                      </Button>
                    )}
                  </div>
                  {diff && (
                    <dl className="mt-3 grid grid-cols-[110px_1fr] gap-y-1 tabular">
                      <dt className="text-ink-400">Between</dt>
                      <dd>{diff.label}</dd>
                      <dt className="text-ink-400">Cut</dt>
                      <dd>
                        <span className="text-alarm">■</span> {Math.round(diff.cut).toLocaleString()} m³ removed
                      </dd>
                      <dt className="text-ink-400">Fill</dt>
                      <dd>
                        <span className="text-cctv">■</span> {Math.round(diff.fill).toLocaleString()} m³ added
                      </dd>
                      <dt className="text-ink-400">Net</dt>
                      <dd>{Math.round(diff.net).toLocaleString()} m³</dd>
                      <dt className="text-ink-400">Area compared</dt>
                      <dd>{(diff.area / 10000).toFixed(1)} ha</dd>
                    </dl>
                  )}
                </>
              )}
            </div>
          </Card>
        </div>
      </div>
      {adding && <RasterImport crs={site.crs} onClose={() => setAdding(false)} onDone={(id) => (setAdding(false), setPreview(id))} />}
    </div>
  );
}

function RasterImage({ a, opacity }: { a: AssetDef; opacity: number }) {
  const url = useAssetUrl(a.file.key);
  const b = a.raster!.bounds;
  if (!url?.url) return null;
  return <image href={url.url} x={b.minX} y={b.minZ} width={b.maxX - b.minX} height={b.maxZ - b.minZ} opacity={opacity} preserveAspectRatio="none" />;
}

function RasterImport({ crs, onClose, onDone }: { crs: SiteCrsDef; onClose: () => void; onDone: (id: string) => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const [want, setWant] = useState<'auto' | 'imagery' | 'elevation'>('auto');
  const [res, setRes] = useState<RasterResult | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [source, setSource] = useState('');
  const [sys, setSys] = useState<CoordSystem>('latlon');
  const [corners, setCorners] = useState<{ a1?: number; b1?: number; a2?: number; b2?: number }>({});
  const pic = useMemo(() => (res ? URL.createObjectURL(res.picture) : null), [res]);

  const pick = async (files: File[]) => {
    setError(null);
    setBusy('Reading…');
    try {
      const r = await importRaster(files, crs, want);
      const main = files.find((f) => RASTER_FORMATS.includes(f.name.split('.').pop()!.toLowerCase()))!;
      setRes(r);
      setFile(main);
      setLabel(main.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
      const m = main.name.match(/(20\d\d)[-_]?(\d\d)[-_]?(\d\d)/);
      setDate(m ? `${m[1]}-${m[2]}-${m[3]}` : new Date(main.lastModified).toISOString().slice(0, 10));
      if (r.bounds) {
        const p1 = pairIn(crs, sys, r.bounds.minX, r.bounds.minZ);
        const p2 = pairIn(crs, sys, r.bounds.maxX, r.bounds.maxZ);
        setCorners({ a1: p1[0], b1: p1[1], a2: p2[0], b2: p2[1] });
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  let bounds: Bounds | null = res?.bounds ?? null;
  let boundsError: string | null = null;
  if (!res?.bounds && corners.a1 !== undefined && corners.b1 !== undefined && corners.a2 !== undefined && corners.b2 !== undefined) {
    try {
      const p = toSite(crs, sys, corners.a1, corners.b1);
      const q = toSite(crs, sys, corners.a2, corners.b2);
      bounds = { minX: Math.min(p.x, q.x), maxX: Math.max(p.x, q.x), minZ: Math.min(p.z, q.z), maxZ: Math.max(p.z, q.z) };
      if (bounds.maxX - bounds.minX < 1 || bounds.maxZ - bounds.minZ < 1) boundsError = 'The corners are less than a metre apart.';
      else if (Math.max(Math.abs(bounds.minX), Math.abs(bounds.maxZ)) > 50_000) boundsError = 'Those corners are more than 50 km from the site: wrong coordinate system?';
    } catch (e) {
      boundsError = (e as Error).message;
    }
  }

  const save = async () => {
    if (!res || !bounds || !file) return;
    setBusy('Storing…');
    try {
      const site = siteOf(structuredClone(def));
      const id = nextId(res.kind === 'imagery' ? 'IMG' : 'DEM', site.assets);
      const key = newAssetKey(id, 1, res.picture.type === 'image/png' ? 'png' : 'jpg');
      await assetStore.put(key, res.picture);
      let grid: NonNullable<AssetDef['raster']>['grid'];
      if (res.grid) {
        const gk = newAssetKey(id, 1, 'f32');
        await assetStore.put(gk, gridBlob(res.grid.data));
        grid = { key: gk, width: res.grid.width, height: res.grid.height };
      }
      const a: AssetDef = {
        id,
        label: label.trim() || id,
        kind: res.kind,
        file: { key, name: `${id}.${res.picture.type === 'image/png' ? 'png' : 'jpg'}`, bytes: res.picture.size, format: res.picture.type.split('/')[1] },
        original: { name: file.name, bytes: file.size, format: file.name.split('.').pop()!.toLowerCase() },
        version: 1,
        source: source.trim() || undefined,
        date,
        addedAt: Date.now(),
        raster: { bounds: { minX: r1(bounds.minX), minZ: r1(bounds.minZ), maxX: r1(bounds.maxX), maxZ: r1(bounds.maxZ) }, width: res.width, height: res.height, elevation: res.elevation, grid },
      };
      edit((d) => siteOf(d).assets.push(a));
      onDone(id);
    } catch (e) {
      setError(`Could not store it: ${(e as Error).message}`);
      setBusy(null);
    }
  };

  const s = SYSTEMS.find((x) => x.value === sys)!;
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/60 p-6" role="dialog" aria-label="Add imagery or survey">
      <div className="panel flex max-h-full w-[900px] max-w-full flex-col overflow-hidden rounded-xl">
        <header className="flex items-center gap-2 border-b border-ink-700 px-4 py-3">
          <Icon name="layers" className="h-4 w-4 text-ink-300" />
          <h2 className="mr-auto text-[13.5px] font-semibold">Add imagery or an elevation survey</h2>
          <Button kind="ghost" icon="close" onClick={onClose} title="Close" />
        </header>
        <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-4 md:grid-cols-[1fr_340px]">
          <div className="grid min-h-[320px] place-items-center overflow-hidden rounded-lg border border-ink-700 bg-black/40">
            {pic ? <img src={pic} alt="Uploaded layer" className="max-h-[420px] max-w-full object-contain" /> : <span className="text-[12px] text-ink-400">{busy ?? 'The picture appears here'}</span>}
          </div>
          <div className="space-y-2 text-[12px]">
            <Row label="It is">
              <Select label="Layer kind" value={want} options={[{ value: 'auto', label: 'Detect from the file' }, { value: 'imagery', label: 'Imagery (picture)' }, { value: 'elevation', label: 'Elevation (heights)' }]} onChange={setWant} />
            </Row>
            <label className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed border-ink-600 px-3 py-4 text-center hover:border-ink-500">
              <span className="text-ink-200">{file ? file.name : 'Pick a file'}</span>
              <span className="text-[11px] text-ink-400">GeoTIFF (imagery or heights), or JPG/PNG with its world file</span>
              <input type="file" multiple className="sr-only" aria-label="Layer file" accept=".tif,.tiff,.jpg,.jpeg,.png,.jgw,.pgw,.wld,.tfw" onChange={(e) => e.target.files?.length && void pick([...e.target.files])} />
            </label>
            {error && <p className="rounded-md border border-alarm/40 bg-alarm/10 px-2.5 py-2 text-[11.5px] text-alarm">{error}</p>}
            {res && (
              <>
                <p className={`text-[11.5px] leading-relaxed ${res.bounds ? 'text-ok' : 'text-warn'}`}>{res.placement}</p>
                <div className="flex flex-wrap gap-1.5">
                  <Chip>{res.kind === 'imagery' ? 'Imagery' : 'Elevation'}</Chip>
                  <Chip>
                    {res.width} × {res.height} px
                  </Chip>
                  {res.elevation && (
                    <Chip>
                      {res.elevation.min.toFixed(1)} to {res.elevation.max.toFixed(1)} m
                    </Chip>
                  )}
                  {bounds && (
                    <Chip>
                      {Math.round(bounds.maxX - bounds.minX)} × {Math.round(bounds.maxZ - bounds.minZ)} m
                    </Chip>
                  )}
                </div>
                {!res.bounds && (
                  <>
                    <Row label="Corners in">
                      <Select label="Corner coordinate system" value={sys} options={SYSTEMS.filter((x) => x.value !== 'grid' || crs.localGrid)} onChange={setSys} />
                    </Row>
                    <Row label="North-west">
                      <div className="flex gap-1">
                        <NumIn label={`North-west ${s.a}`} placeholder={s.a} value={corners.a1} onChange={(v) => setCorners({ ...corners, a1: v })} />
                        <NumIn label={`North-west ${s.b}`} placeholder={s.b} value={corners.b1} onChange={(v) => setCorners({ ...corners, b1: v })} />
                      </div>
                    </Row>
                    <Row label="South-east">
                      <div className="flex gap-1">
                        <NumIn label={`South-east ${s.a}`} placeholder={s.a} value={corners.a2} onChange={(v) => setCorners({ ...corners, a2: v })} />
                        <NumIn label={`South-east ${s.b}`} placeholder={s.b} value={corners.b2} onChange={(v) => setCorners({ ...corners, b2: v })} />
                      </div>
                    </Row>
                    {boundsError && <p className="text-[11.5px] text-alarm">{boundsError}</p>}
                  </>
                )}
                <Row label="Name">
                  <TextIn label="Layer name" value={label} onChange={setLabel} />
                </Row>
                <Row label="Captured" hint="Survey or flight date.">
                  <input type="date" aria-label="Capture date" className="field field-sm" value={date} onChange={(e) => setDate(e.target.value)} />
                </Row>
                <Row label="Source">
                  <TextIn label="Layer source" value={source} onChange={setSource} placeholder="e.g. drone survey, satellite" />
                </Row>
              </>
            )}
          </div>
        </div>
        <footer className="flex items-center gap-2 border-t border-ink-700 px-4 py-3">
          <span className="text-[11.5px] text-ink-400">{busy ?? (res ? `${mb(res.picture.size)} to store` : '')}</span>
          <span className="ml-auto" />
          <Button kind="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button kind="primary" icon="check" disabled={!res || !bounds || !!boundsError || !date || !!busy} onClick={() => void save()}>
            Add
          </Button>
        </footer>
      </div>
    </div>
  );
}
