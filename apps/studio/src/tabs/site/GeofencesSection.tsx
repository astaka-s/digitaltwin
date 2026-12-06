import { useEffect, useMemo, useState } from 'react';
import type { GeofenceDef } from '@platform/contracts';
import { Button, Card, Chip, Empty } from '../../components/common';
import { NumIn, Row, Select, TextIn } from '../../components/fields';
import { FENCE_COLOUR, FENCE_KINDS, nextId, siteOf } from '../../lib/site';
import { isLive, useStudio, useWorking } from '../../state/studio';
import { SiteMap } from './SiteMap';

const r1 = (v: number) => Math.round(v * 10) / 10;

/** Polygon area (m²) by the shoelace formula. */
const areaOf = (pts: [number, number][]) => Math.abs(pts.reduce((s, [x, z], i) => s + x * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * z, 0)) / 2;

/**
 * Areas drawn on the site. Exclusion zones alert when a vehicle enters;
 * speed zones alert when one goes over the limit inside; named areas are
 * for reference. The running Console checks every position as it changes.
 */
export function GeofencesSection({ selected, select }: { selected: string | null; select: (id: string | null) => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const report = useStudio((s) => s.report);
  const list = def.site?.geofences ?? [];
  const sel = list.find((f) => f.id === selected) ?? null;
  const [drawing, setDrawing] = useState<[number, number][] | null>(null);
  const [live, setLive] = useState<{ id: string; points: [number, number][] } | null>(null);
  const fit = useMemo(() => (list.length ? list.flatMap((f) => f.points) : ([[100, 200], [1300, 1200]] as [number, number][])), [list.length]);
  const setF = (id: string, fn: (f: GeofenceDef) => void) => edit((d) => fn(siteOf(d).geofences.find((f) => f.id === id)!));

  const finish = () => {
    if (!drawing || drawing.length < 3) return setDrawing(null);
    const id = nextId('GF', list);
    edit((d) => siteOf(d).geofences.push({ id, label: `New area ${id}`, kind: 'exclusion', points: drawing, severity: 'critical', enabled: true }));
    setDrawing(null);
    select(id);
  };
  useEffect(() => {
    if (!drawing) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Enter') finish();
      if (e.key === 'Escape') setDrawing(null);
      if (e.key === 'Backspace' && (e.target as HTMLElement).tagName !== 'INPUT') setDrawing((d) => d && d.slice(0, -1));
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const stats = report?.geofences;
  const shown = list.map((f) => (live?.id === f.id ? { ...f, points: live.points } : f));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto max-w-2xl text-[12.5px] leading-relaxed text-ink-300">
          Draw exclusion zones (a vehicle inside raises an alert), speed zones (going over the limit inside raises one) and named areas. Alerts appear in the Console with the vehicle and the fence, once per pass through the area.
        </p>
        {drawing ? (
          <>
            <span className="text-[11.5px] text-ink-300">{drawing.length} points · Enter to finish, Backspace to undo, Esc to cancel</span>
            <Button kind="primary" icon="check" disabled={drawing.length < 3} onClick={finish}>
              Finish area
            </Button>
            <Button kind="ghost" onClick={() => setDrawing(null)}>
              Cancel
            </Button>
          </>
        ) : (
          <Button kind="primary" icon="plus" onClick={() => (setDrawing([]), select(null))}>
            Draw an area
          </Button>
        )}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <div className="relative h-[540px]">
            <SiteMap label="Geofence map" fit={fit} fitKey={String(list.length > 0)} cursor={drawing ? 'cursor-crosshair' : undefined} onPoint={(p) => (drawing ? setDrawing([...drawing, [r1(p.x), r1(p.z)]]) : select(null))}>
              {({ px, drag }) => (
                <>
                  {shown.map((f) => {
                    const c = FENCE_COLOUR[f.kind];
                    const isSel = f.id === selected;
                    const pts = f.points.map((p) => p.join(',')).join(' ');
                    const cx = f.points.reduce((s, p) => s + p[0], 0) / f.points.length;
                    const cz = f.points.reduce((s, p) => s + p[1], 0) / f.points.length;
                    return (
                      <g key={f.id} opacity={f.enabled ? 1 : 0.4}>
                        <polygon
                          points={pts}
                          fill={c}
                          fillOpacity={isSel ? 0.28 : 0.14}
                          stroke={c}
                          strokeWidth={isSel ? 2.2 : 1.4}
                          strokeDasharray={f.kind === 'area' ? '6 4' : undefined}
                          vectorEffect="non-scaling-stroke"
                          className={drawing ? '' : 'cursor-pointer'}
                          pointerEvents={drawing ? 'none' : undefined}
                          onPointerDown={(e) => {
                            if (drawing) return;
                            e.stopPropagation();
                            select(f.id);
                          }}
                        >
                          <title>{f.label}</title>
                        </polygon>
                        <text x={cx} y={cz} fontSize={11.5 * px} fill="white" textAnchor="middle" pointerEvents="none" style={{ paintOrder: 'stroke', stroke: 'rgba(0,0,0,0.75)', strokeWidth: 3 * px }}>
                          {f.label}
                          {f.kind === 'speed' && f.speedLimit !== undefined ? ` · ${f.speedLimit} km/h` : ''}
                        </text>
                        {isSel &&
                          !drawing &&
                          f.points.map((p, i) => {
                            const q = f.points[(i + 1) % f.points.length];
                            return (
                              <g key={i}>
                                {/* Midpoint: drag to add a corner there. */}
                                <circle
                                  cx={(p[0] + q[0]) / 2}
                                  cy={(p[1] + q[1]) / 2}
                                  r={4 * px}
                                  fill={c}
                                  fillOpacity={0.5}
                                  className="cursor-copy"
                                  onPointerDown={(e) => {
                                    const base = [...f.points.slice(0, i + 1), [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] as [number, number], ...f.points.slice(i + 1)];
                                    let last = base;
                                    drag(
                                      e,
                                      (m) => {
                                        last = base.map((v, k) => (k === i + 1 ? ([r1(m.x), r1(m.z)] as [number, number]) : v));
                                        setLive({ id: f.id, points: last });
                                      },
                                      () => {
                                        setF(f.id, (x) => (x.points = last));
                                        setLive(null);
                                      },
                                    );
                                  }}
                                />
                                <circle
                                  cx={p[0]}
                                  cy={p[1]}
                                  r={6 * px}
                                  fill="#0b1118"
                                  stroke={c}
                                  strokeWidth={2}
                                  vectorEffect="non-scaling-stroke"
                                  className="cursor-move"
                                  aria-label={`Corner ${i + 1}`}
                                  onPointerDown={(e) => {
                                    if (e.altKey && f.points.length > 3) {
                                      e.stopPropagation();
                                      return setF(f.id, (x) => x.points.splice(i, 1));
                                    }
                                    let last = f.points;
                                    drag(
                                      e,
                                      (m) => {
                                        last = f.points.map((v, k) => (k === i ? ([r1(m.x), r1(m.z)] as [number, number]) : v));
                                        setLive({ id: f.id, points: last });
                                      },
                                      () => {
                                        if (last !== f.points) setF(f.id, (x) => (x.points = last));
                                        setLive(null);
                                      },
                                    );
                                  }}
                                >
                                  <title>Drag to move; Alt-click to remove</title>
                                </circle>
                              </g>
                            );
                          })}
                      </g>
                    );
                  })}
                  {drawing && drawing.length > 0 && (
                    <>
                      <polyline points={drawing.map((p) => p.join(',')).join(' ')} fill="rgba(255,69,58,0.12)" stroke="#ff453a" strokeWidth={2} vectorEffect="non-scaling-stroke" pointerEvents="none" />
                      {drawing.map((p, i) => (
                        <circle
                          key={i}
                          cx={p[0]}
                          cy={p[1]}
                          r={(i === 0 && drawing.length >= 3 ? 7 : 4) * px}
                          fill={i === 0 && drawing.length >= 3 ? '#ff453a' : 'white'}
                          onPointerDown={(e) => {
                            if (i === 0 && drawing.length >= 3) {
                              e.stopPropagation();
                              finish();
                            }
                          }}
                        />
                      ))}
                    </>
                  )}
                </>
              )}
            </SiteMap>
            {drawing && <div className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 rounded bg-amber px-2.5 py-1 text-[11.5px] font-medium text-ink-950">Click the corners of the area; click the first corner to close it</div>}
          </div>
        </Card>
        <div className="space-y-4">
          {sel ? (
            <FenceEditor f={sel} inside={stats?.[sel.id]} live={isLive(report)} onDeleted={() => select(null)} />
          ) : (
            <Card>
              <Empty icon="warning" title={list.length ? 'Pick an area' : 'No areas yet'}>
                {list.length ? 'Click one on the map or in the list.' : 'Draw an exclusion zone around a blast area or a speed zone along a ramp.'}
              </Empty>
            </Card>
          )}
          <Card title="Areas" icon="warning" right={<span className="text-[11.5px] text-ink-400">{list.length}</span>}>
            <ul className="divide-y divide-ink-800">
              {list.map((f) => {
                const st = stats?.[f.id];
                return (
                  <li key={f.id}>
                    <button onClick={() => select(f.id)} className={`flex w-full items-center gap-2 px-3.5 py-2 text-left text-[12px] ${f.id === selected ? 'bg-ink-700/50' : 'hover:bg-ink-800/70'}`}>
                      <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: FENCE_COLOUR[f.kind] }} />
                      <span className="flex-1 truncate">{f.label}</span>
                      <span className="text-[11px] text-ink-400">{FENCE_KINDS.find((k) => k.value === f.kind)?.label}</span>
                      {st && st.inside > 0 && <Chip tone={f.kind === 'exclusion' ? 'alarm' : 'info'}>{st.inside} inside</Chip>}
                      {!f.enabled && <Chip>off</Chip>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

function FenceEditor({ f, inside, live, onDeleted }: { f: GeofenceDef; inside?: { inside: number; entries: number; alerts: number; ids: string[] }; live: boolean; onDeleted: () => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const set = (fn: (x: GeofenceDef) => void) => edit((d) => fn(siteOf(d).geofences.find((x) => x.id === f.id)!));
  const types = def.objectTypes.filter((t) => t.properties.some((p) => p.id === 'position'));
  return (
    <Card
      title={<input aria-label="Area name" className="rounded bg-transparent outline-none hover:bg-ink-800 focus:bg-ink-800" value={f.label} onChange={(e) => set((x) => (x.label = e.target.value))} />}
      icon="warning"
      right={
        <span className="flex items-center gap-1.5">
          <span className="font-mono text-[11px] text-ink-400">{f.id}</span>
          <label className="flex items-center gap-1 text-[11.5px] text-ink-300">
            <input type="checkbox" checked={f.enabled} onChange={(e) => set((x) => (x.enabled = e.target.checked))} /> on
          </label>
          <Button
            kind="ghost"
            icon="trash"
            title="Delete area"
            onClick={() => {
              edit((d) => (siteOf(d).geofences = siteOf(d).geofences.filter((x) => x.id !== f.id)));
              onDeleted();
            }}
          />
        </span>
      }
    >
      <div className="p-3.5 text-[12px]">
        <Row label="Kind">
          <Select
            label="Area kind"
            value={f.kind}
            options={FENCE_KINDS}
            onChange={(v) =>
              set((x) => {
                x.kind = v;
                if (v === 'speed') {
                  x.speedLimit ??= 20;
                  x.severity = 'warning';
                }
                if (v === 'exclusion') x.severity = 'critical';
                if (v === 'area') x.severity = 'info';
              })
            }
          />
        </Row>
        {f.kind === 'speed' && (
          <Row label="Speed limit">
            <div className="flex items-center gap-1.5">
              <NumIn label="Speed limit" className="!w-[70px]" value={f.speedLimit} onChange={(v) => set((x) => (x.speedLimit = v))} />
              <span className="text-ink-500">km/h</span>
            </div>
          </Row>
        )}
        {f.kind !== 'area' && (
          <Row label="Alert level">
            <Select label="Alert level" value={f.severity ?? 'warning'} options={['critical', 'warning', 'info']} onChange={(v) => set((x) => (x.severity = v))} />
          </Row>
        )}
        <Row label="Applies to" hint="None ticked: every type with a position.">
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {types.map((t) => (
              <label key={t.id} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={!!f.objectTypes?.includes(t.id)}
                  onChange={(e) =>
                    set((x) => {
                      const s = new Set(x.objectTypes ?? []);
                      if (e.target.checked) s.add(t.id);
                      else s.delete(t.id);
                      x.objectTypes = [...s];
                      if (!x.objectTypes.length) delete x.objectTypes;
                    })
                  }
                />
                {t.plural}
              </label>
            ))}
          </div>
        </Row>
        <Row label="Size">
          <span className="tabular text-ink-300">
            {f.points.length} corners · {(areaOf(f.points) / 10000).toFixed(2)} ha
          </span>
        </Row>
        <Row label="Corners" hint="Site metres east, south. Drag them on the map; drag a midpoint to add one; Alt-click a corner to remove it.">
          <TextIn
            label="Corner coordinates"
            mono
            value={f.points.map((p) => p.join(' ')).join(', ')}
            onChange={(v) => {
              const pts = v
                .split(',')
                .map((s) => s.trim().split(/\s+/).map(Number))
                .filter((p) => p.length === 2 && p.every(Number.isFinite)) as [number, number][];
              if (pts.length >= 3) set((x) => (x.points = pts));
            }}
          />
        </Row>
        <div className="mt-2 rounded-md bg-ink-900/70 px-2.5 py-2 text-[11.5px]">
          {!live ? (
            <span className="text-ink-400">Open the Console to see who is inside.</span>
          ) : inside ? (
            <span className="text-ink-200">
              Now inside: {inside.ids.length ? inside.ids.join(', ') : 'nobody'} · {inside.entries} entries, {inside.alerts} alerts since the Console started
            </span>
          ) : (
            <span className="text-ink-400">Publish to start checking this area.</span>
          )}
        </div>
      </div>
    </Card>
  );
}
