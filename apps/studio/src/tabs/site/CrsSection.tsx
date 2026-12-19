import { useState } from 'react';
import type { SiteCrsDef } from '@platform/contracts';
import { fromSite, latLonToUtm, toSite, utmToLatLon, type CoordSystem } from '@platform/runtime';
import { Button, Card } from '../../components/common';
import { NumIn, Row, Select, TextIn } from '../../components/fields';
import { siteOf } from '../../lib/site';
import { useStudio, useWorking } from '../../state/studio';
import { SYSTEMS } from './PlacementsSection';

/**
 * The site's coordinate system: UTM zone, the origin of the 3D scene, and an
 * optional local site grid. A converter shows any point in every system.
 */
export function CrsSection() {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const published = useStudio((s) => s.published.definition.site?.crs);
  const crs = def.site?.crs;
  const [sys, setSys] = useState<CoordSystem>('latlon');
  const [pt, setPt] = useState<{ a?: number; b?: number }>({});
  if (!crs) return null;
  const set = (fn: (c: SiteCrsDef) => void) => edit((d) => fn(siteOf(d).crs));
  const originMoved = published && (published.origin.easting !== crs.origin.easting || published.origin.northing !== crs.origin.northing);
  const g = crs.localGrid;

  let conv: ReturnType<typeof fromSite> | null = null;
  let err: string | null = null;
  if (pt.a !== undefined && pt.b !== undefined) {
    try {
      const p = toSite(crs, sys, pt.a, pt.b);
      conv = fromSite(crs, p.x, p.z);
    } catch (e) {
      err = (e as Error).message;
    }
  }
  const o = fromSite(crs, 0, 0);
  const r7 = (v: number) => Math.round(v * 1e7) / 1e7;
  /** Move the origin to a typed latitude / longitude; the UTM zone follows when the point leaves it. */
  const setOrigin = (lat: number, lon: number) => {
    if (!(Math.abs(lat) <= 84 && Math.abs(lon) <= 180)) return;
    set((c) => {
      const cm = c.zone * 6 - 183;
      if (Math.abs(lon - cm) > 3.5) c.zone = Math.min(60, Math.floor((lon + 180) / 6) + 1);
      c.hemisphere = lat < 0 ? 'S' : 'N';
      const u = latLonToUtm(lat, lon, c.zone, c.hemisphere);
      c.origin.easting = Math.round(u.easting * 1000) / 1000;
      c.origin.northing = Math.round(u.northing * 1000) / 1000;
    });
  };

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-[12.5px] leading-relaxed text-ink-300">
        Everything on the site is stored in site metres: east and south of the origin below. GPS positions, survey files, CSVs and CAD drawings are converted through this, so they line up. Typed coordinates can be in any of the systems.
      </p>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Projection and origin" icon="globe">
          <div className="p-3.5 text-[12px]">
            <Row label="Datum">
              <span className="text-ink-300">WGS 84, UTM projection</span>
            </Row>
            <Row label="Origin" hint="The point that is 0, 0 in the 3D scene, in decimal degrees.">
              <div className="flex items-center gap-1.5">
                <span className="text-ink-400">Lat</span>
                <NumIn label="Origin latitude" className="!w-[120px]" value={r7(o.latlon.lat)} onChange={(v) => v !== undefined && setOrigin(v, o.latlon.lon)} />
                <span className="text-ink-400">Lon</span>
                <NumIn label="Origin longitude" className="!w-[120px]" value={r7(o.latlon.lon)} onChange={(v) => v !== undefined && setOrigin(o.latlon.lat, v)} />
              </div>
            </Row>
            <Row label="Elevation" hint="Height above the datum that is 0 in the scene.">
              <div className="flex items-center gap-1.5">
                <NumIn label="Origin elevation" className="!w-[80px]" value={crs.origin.elevation} onChange={(v) => v !== undefined && set((c) => (c.origin.elevation = v))} />
                <span className="text-ink-500">m</span>
              </div>
            </Row>
            <Row label="UTM zone" hint="Set from the origin; change it only to use a neighbouring zone.">
              <div className="flex items-center gap-1.5">
                <NumIn label="UTM zone" className="!w-[60px]" value={crs.zone} onChange={(v) => v && v >= 1 && v <= 60 && set((c) => (c.zone = Math.round(v)))} />
                <Select label="Hemisphere" value={crs.hemisphere} options={[{ value: 'N', label: 'North' }, { value: 'S', label: 'South' }]} onChange={(v) => set((c) => (c.hemisphere = v))} />
                <span className="text-ink-400">
                  EPSG:{crs.hemisphere === 'N' ? 326 : 327}
                  {String(crs.zone).padStart(2, '0')}
                </span>
              </div>
            </Row>
            <Row label="In UTM">
              <span className="font-mono text-[11.5px] text-ink-300">
                {crs.origin.easting.toFixed(2)} E, {crs.origin.northing.toFixed(2)} N
              </span>
            </Row>
            {originMoved && (
              <p className="mt-2 rounded-md border border-warn/40 bg-warn/10 px-2.5 py-2 text-[11.5px] leading-relaxed text-warn">
                Moving the origin shifts everything stored in site metres (cameras, placements, areas, layers) relative to the real world. Only change it to correct a wrong origin.
              </p>
            )}
          </div>
        </Card>
        <Card
          title="Site grid"
          icon="target"
          right={
            g ? (
              <Button kind="ghost" icon="trash" onClick={() => set((c) => delete c.localGrid)} title="Remove the site grid" />
            ) : (
              <Button kind="outline" icon="plus" onClick={() => set((c) => (c.localGrid = { label: 'Site grid', anchorEasting: c.origin.easting, anchorNorthing: c.origin.northing, gridEasting: 10000, gridNorthing: 50000, rotation: 0, scale: 1 }))}>
                Add
              </Button>
            )
          }
        >
          {g ? (
            <div className="p-3.5 text-[12px]">
              <Row label="Name">
                <TextIn label="Grid name" value={g.label} onChange={(v) => set((c) => (c.localGrid!.label = v))} />
              </Row>
              <Row label="Tie point" hint="A surveyed point known in both decimal degrees and the site grid.">
                {(() => {
                  const tp = utmToLatLon(g.anchorEasting, g.anchorNorthing, crs.zone, crs.hemisphere);
                  const setTie = (lat: number, lon: number) => {
                    if (!(Math.abs(lat) <= 84 && Math.abs(lon) <= 180)) return;
                    const u = latLonToUtm(lat, lon, crs.zone, crs.hemisphere);
                    set((c) => {
                      c.localGrid!.anchorEasting = Math.round(u.easting * 1000) / 1000;
                      c.localGrid!.anchorNorthing = Math.round(u.northing * 1000) / 1000;
                    });
                  };
                  return (
                    <div className="flex gap-1">
                      <NumIn label="Tie point latitude" placeholder="Lat" value={r7(tp.lat)} onChange={(v) => v !== undefined && setTie(v, tp.lon)} />
                      <NumIn label="Tie point longitude" placeholder="Lon" value={r7(tp.lon)} onChange={(v) => v !== undefined && setTie(tp.lat, v)} />
                    </div>
                  );
                })()}
              </Row>
              <Row label="Same point (grid)">
                <div className="flex gap-1">
                  <NumIn label="Tie point grid east" value={g.gridEasting} onChange={(v) => v !== undefined && set((c) => (c.localGrid!.gridEasting = v))} />
                  <NumIn label="Tie point grid north" value={g.gridNorthing} onChange={(v) => v !== undefined && set((c) => (c.localGrid!.gridNorthing = v))} />
                </div>
              </Row>
              <Row label="Rotation" hint="Degrees from UTM grid north to site grid north, clockwise.">
                <div className="flex items-center gap-1.5">
                  <NumIn label="Grid rotation" className="!w-[80px]" value={g.rotation} onChange={(v) => v !== undefined && set((c) => (c.localGrid!.rotation = v))} />
                  <span className="text-ink-500">°</span>
                  <span className="ml-2 text-ink-400">scale</span>
                  <NumIn label="Grid scale" className="!w-[90px]" value={g.scale} onChange={(v) => v && set((c) => (c.localGrid!.scale = v))} />
                </div>
              </Row>
            </div>
          ) : (
            <p className="p-3.5 text-[12px] text-ink-400">Many sites survey in their own grid (a shifted, sometimes rotated copy of UTM). Add it to type and import coordinates in it.</p>
          )}
        </Card>
      </div>
      <Card title="Convert a point" icon="globe">
        <div className="grid gap-4 p-3.5 text-[12px] md:grid-cols-[minmax(0,360px)_1fr]">
          <div>
            <Row label="From">
              <Select label="Convert from" value={sys} options={SYSTEMS.filter((s) => s.value !== 'grid' || g)} onChange={(v) => (setSys(v), setPt({}))} />
            </Row>
            <Row label="Point">
              <div className="flex gap-1">
                <NumIn label={`Convert ${SYSTEMS.find((s) => s.value === sys)!.a}`} placeholder={SYSTEMS.find((s) => s.value === sys)!.a} value={pt.a} onChange={(v) => setPt({ ...pt, a: v })} />
                <NumIn label={`Convert ${SYSTEMS.find((s) => s.value === sys)!.b}`} placeholder={SYSTEMS.find((s) => s.value === sys)!.b} value={pt.b} onChange={(v) => setPt({ ...pt, b: v })} />
              </div>
            </Row>
            {err && <p className="text-[11.5px] text-alarm">{err}</p>}
          </div>
          {conv ? (
            <dl className="grid grid-cols-[150px_1fr] gap-y-1 font-mono text-[11.5px]" aria-label="Converted point">
              <dt className="font-sans text-ink-400">Site (east, south)</dt>
              <dd>
                {conv.site.x.toFixed(2)}, {conv.site.z.toFixed(2)} m
              </dd>
              <dt className="font-sans text-ink-400">
                UTM {crs.zone}
                {crs.hemisphere}
              </dt>
              <dd>
                {conv.utm.easting.toFixed(2)} E, {conv.utm.northing.toFixed(2)} N
              </dd>
              <dt className="font-sans text-ink-400">Lat, lon (WGS 84)</dt>
              <dd>
                {conv.latlon.lat.toFixed(7)}, {conv.latlon.lon.toFixed(7)}
              </dd>
              {conv.grid && (
                <>
                  <dt className="font-sans text-ink-400">{g?.label}</dt>
                  <dd>
                    {conv.grid.east.toFixed(2)} E, {conv.grid.north.toFixed(2)} N
                  </dd>
                </>
              )}
              <dt className="font-sans text-ink-400">From the origin</dt>
              <dd>{Math.round(Math.hypot(conv.site.x, conv.site.z)).toLocaleString()} m</dd>
            </dl>
          ) : (
            <p className="text-ink-400">Type a point to see it in every system.</p>
          )}
        </div>
      </Card>
    </div>
  );
}
