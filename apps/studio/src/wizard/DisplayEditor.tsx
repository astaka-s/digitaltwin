import { useMemo, useState, type ReactNode } from 'react';
import type { MarkerShape, ObjectTypeDef, PackageDef } from '@platform/contracts';
import { fromSite, toSite } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { Button, sampleText } from '../components/common';
import { SiteMap } from '../tabs/site/SiteMap';
import { COLORS, latProp, lonProp, positionProps, SHAPES, type DisplayDraft } from '../lib/display';

/**
 * Step 6: how a twin type shows in Vision. Its look on the 3D site, where its
 * objects are (placed on the map, from GPS, or from a position value), the
 * value on its tag, its layer, and its card, with a preview of the card.
 */
export function DisplayEditor({ def, type, objects, values, value, onChange }: { def: PackageDef; type: ObjectTypeDef; objects: string[]; values: Record<string, unknown>; value: DisplayDraft; onChange: (d: DisplayDraft) => void }) {
  const set = (p: Partial<DisplayDraft>) => onChange({ ...value, ...p });
  const models = (def.site?.assets ?? []).filter((a) => a.kind === 'model');
  const props = type.properties.filter((p) => p.type !== 'json');
  const numbers = props.filter((p) => p.type !== 'vec3');
  const layers = [...new Set(def.objectTypes.map((t) => t.display?.layer).filter(Boolean) as string[])];
  const lat = latProp(type);
  const lon = lonProp(type);
  const shown = value.look !== 'none';

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] gap-5">
      <div className="space-y-4">
        <Section title="Look on the 3D site">
          <Segmented
            value={value.look}
            options={[
              { v: 'marker', l: '3D shape' },
              { v: 'model', l: 'Library model', disabled: !models.length, title: models.length ? undefined : 'Add a model under Site › 3D site › Library first' },
              { v: 'none', l: 'Not on the site' },
            ]}
            onChange={(look) => set({ look: look as DisplayDraft['look'] })}
          />
          {value.look === 'marker' && (
            <>
              <div className="mt-2 grid grid-cols-7 gap-1.5" role="radiogroup" aria-label="Shape">
                {SHAPES.map((s) => (
                  <button key={s.id} role="radio" aria-checked={value.shape === s.id} title={s.about} onClick={() => set({ shape: s.id })} className={`flex flex-col items-center gap-1 rounded-md border px-1 py-1.5 text-[10.5px] ${value.shape === s.id ? 'border-amber bg-amber/10 text-ink-100' : 'border-ink-700 text-ink-300 hover:border-ink-500'}`}>
                    <ShapeGlyph shape={s.id} color={value.color} />
                    {s.label}
                  </button>
                ))}
              </div>
              <div className="mt-2 flex items-center gap-3">
                <span className="text-[11.5px] text-ink-300">Colour</span>
                <div className="flex gap-1" role="radiogroup" aria-label="Colour">
                  {COLORS.map((c) => (
                    <button key={c} role="radio" aria-checked={value.color === c} aria-label={c} onClick={() => set({ color: c })} className={`h-5 w-5 rounded-full border-2 ${value.color === c ? 'border-white' : 'border-transparent'}`} style={{ background: c }} />
                  ))}
                </div>
                <label className="ml-auto flex items-center gap-1.5 text-[11.5px] text-ink-300">
                  Height
                  <input type="number" min={1} max={60} className="field field-sm w-16" value={value.size} onChange={(e) => set({ size: Math.max(1, Number(e.target.value) || 8) })} aria-label="Height in metres" />m
                </label>
              </div>
              <p className="mt-1.5 text-[11px] text-ink-400">The light on top takes the status colour: green, amber, red; grey while no data comes.</p>
            </>
          )}
          {value.look === 'model' && (
            <div className="mt-2 flex items-center gap-2">
              <select className="field" value={value.assetId ?? ''} onChange={(e) => set({ assetId: e.target.value || undefined })} aria-label="Model">
                <option value="">Pick a model…</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1.5 text-[11.5px] text-ink-300">
                Scale
                <input type="number" step={0.1} min={0.1} className="field field-sm w-16" value={value.scale} onChange={(e) => set({ scale: Number(e.target.value) || 1 })} aria-label="Scale" />
              </label>
            </div>
          )}
        </Section>

        {shown && (
          <Section title="Where it is">
            <Segmented
              value={value.position}
              options={[
                { v: 'fixed', l: 'A fixed place' },
                { v: 'gps', l: 'From GPS', disabled: !lat || !lon, title: lat && lon ? undefined : 'Needs latitude and longitude values' },
                { v: 'property', l: 'A position value', disabled: !positionProps(type).length, title: positionProps(type).length ? undefined : 'No position value ([x, y, z] site metres) on this type' },
              ]}
              onChange={(p) => set({ position: p as DisplayDraft['position'] })}
            />
            <p className="mt-1.5 text-[11.5px] text-ink-400">
              {value.position === 'fixed'
                ? objects.length
                  ? 'Click the map to place each object (right). It stands on the ground.'
                  : 'Its objects are only known once their data arrives: place them later from Atlas › Twin types › Show in Vision, or use GPS.'
                : value.position === 'gps'
                  ? `Moves with the data: ${lat?.label} and ${lon?.label} are turned into a place on the site.`
                  : 'Moves with the data: the value holds site metres [x, y, z].'}
            </p>
            {value.position === 'property' && (
              <select className="field mt-1.5" value={value.positionProperty ?? ''} onChange={(e) => set({ positionProperty: e.target.value })} aria-label="Position value">
                {positionProps(type).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            )}
          </Section>
        )}

        {shown && (
          <Section title="Tag and layer">
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-[11.5px] text-ink-200">Value on its tag</span>
                <select className="field" value={value.tagProperty ?? ''} onChange={(e) => set({ tagProperty: e.target.value || undefined })} aria-label="Value on its tag">
                  <option value="">Only its id</option>
                  {numbers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[11.5px] text-ink-200">Layer (View menu)</span>
                <input className="field" list="display-layers" value={value.layer} onChange={(e) => set({ layer: e.target.value })} aria-label="Layer" />
                <datalist id="display-layers">
                  {layers.map((l) => (
                    <option key={l} value={l} />
                  ))}
                </datalist>
              </label>
            </div>
          </Section>
        )}

        <Section title="Card">
          <label className="mb-2 block">
            <span className="mb-1 block text-[11.5px] text-ink-200">Status</span>
            <select className="field" value={value.statusProperty ?? ''} onChange={(e) => set({ statusProperty: e.target.value || undefined })} aria-label="Status value">
              <option value="">None</option>
              {props
                .filter((p) => ['string', 'enum', 'boolean'].includes(p.type))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
            </select>
          </label>
          <CardPicker props={numbers.map((p) => ({ id: p.id, label: p.label }))} value={value.card} onChange={(card) => set({ card })} />
        </Section>
      </div>

      <div className="space-y-4">
        {shown && value.position === 'fixed' && objects.length > 0 && <PinMap def={def} type={type} objects={objects} value={value} onChange={(pins) => set({ pins })} />}
        <CardPreview type={type} value={value} values={values} id={objects[0]} />
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h4 className="mb-1.5 text-[11px] uppercase tracking-[0.12em] text-ink-400">{title}</h4>
      {children}
    </section>
  );
}

function Segmented({ value, options, onChange }: { value: string; options: { v: string; l: string; disabled?: boolean; title?: string }[]; onChange: (v: string) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-ink-700 bg-ink-850 p-0.5" role="radiogroup">
      {options.map((o) => (
        <button key={o.v} role="radio" aria-checked={value === o.v} disabled={o.disabled} title={o.title} onClick={() => onChange(o.v)} className={`rounded-md px-3 py-1 text-[12px] disabled:opacity-40 ${value === o.v ? 'bg-ink-600 text-ink-100' : 'text-ink-300 hover:text-ink-100'}`}>
          {o.l}
        </button>
      ))}
    </div>
  );
}

/** The values on the card, in order: tick to show, arrows to move. */
function CardPicker({ props, value, onChange }: { props: { id: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  const on = value.filter((id) => props.some((p) => p.id === id));
  const off = props.filter((p) => !on.includes(p.id));
  const move = (i: number, d: number) => {
    const n = [...on];
    [n[i], n[i + d]] = [n[i + d], n[i]];
    onChange(n);
  };
  const label = (id: string) => props.find((p) => p.id === id)?.label ?? id;
  return (
    <div className="rounded-lg border border-ink-700">
      {on.map((id, i) => (
        <div key={id} className="flex items-center gap-2 border-b border-ink-800 px-2.5 py-1 text-[12px] last:border-0">
          <input type="checkbox" className="accent-amber" checked onChange={() => onChange(on.filter((x) => x !== id))} aria-label={`Show ${label(id)}`} />
          <span className="flex-1">{label(id)}</span>
          {i === 0 && <span className="text-[10.5px] text-ink-400">trend</span>}
          <button disabled={i === 0} onClick={() => move(i, -1)} className="px-1 text-ink-400 hover:text-ink-100 disabled:opacity-30" aria-label={`Move ${label(id)} up`}>
            ↑
          </button>
          <button disabled={i === on.length - 1} onClick={() => move(i, 1)} className="px-1 text-ink-400 hover:text-ink-100 disabled:opacity-30" aria-label={`Move ${label(id)} down`}>
            ↓
          </button>
        </div>
      ))}
      {off.map((p) => (
        <label key={p.id} className="flex items-center gap-2 border-b border-ink-800 px-2.5 py-1 text-[12px] text-ink-400 last:border-0">
          <input type="checkbox" className="accent-amber" checked={false} onChange={() => onChange([...on, p.id])} aria-label={`Show ${p.label}`} />
          {p.label}
        </label>
      ))}
    </div>
  );
}

/** Place each object: click the map for the selected one; it moves on to the next unplaced. */
function PinMap({ def, type, objects, value, onChange }: { def: PackageDef; type: ObjectTypeDef; objects: string[]; value: DisplayDraft; onChange: (pins: DisplayDraft['pins']) => void }) {
  const [sel, setSel] = useState(objects.find((o) => !value.pins[o]) ?? objects[0]);
  const [ll, setLl] = useState('');
  const crs = def.site?.crs;
  const fit = useMemo(() => {
    const own = Object.values(value.pins).map((p) => [p.x, p.z] as [number, number]);
    const other = (def.site?.placements ?? []).map((p) => [p.x, p.z] as [number, number]);
    return own.length ? own : other;
  }, [Object.keys(value.pins).length > 0]);
  const place = (x: number, z: number) => {
    const pins = { ...value.pins, [sel]: { x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10 } };
    onChange(pins);
    const next = objects.find((o) => !pins[o]);
    if (next) setSel(next);
  };
  const others = (def.site?.pins ?? []).filter((p) => p.type !== type.id);
  const here = value.pins[sel];
  const shownLl = here && crs ? fromSite(crs, here.x, here.z).latlon : null;
  return (
    <div className="overflow-hidden rounded-lg border border-ink-700">
      <div className="flex flex-wrap items-center gap-1 border-b border-ink-800 px-2.5 py-2">
        {objects.slice(0, 40).map((o) => (
          <button key={o} onClick={() => setSel(o)} className={`flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] ${o === sel ? 'bg-amber/15 text-amber' : value.pins[o] ? 'text-ink-200 hover:bg-ink-800' : 'text-ink-400 hover:bg-ink-800'}`}>
            {value.pins[o] ? <Icon name="check" className="h-3 w-3" /> : <span className="h-1.5 w-1.5 rounded-full border border-ink-500" />}
            {o}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-ink-400">
          {Object.keys(value.pins).filter((k) => objects.includes(k)).length} of {objects.length} placed
        </span>
      </div>
      <div className="relative h-[300px]">
        <SiteMap label="Place objects" fit={fit} fitKey={type.id} cursor="cursor-crosshair" onPoint={(p) => place(p.x, p.z)}>
          {({ px }) => (
            <>
              {others.map((p) => (
                <circle key={p.objectId} cx={p.x} cy={p.z} r={3 * px} fill="rgba(255,255,255,0.5)" pointerEvents="none" />
              ))}
              {objects.map((o) => {
                const p = value.pins[o];
                if (!p) return null;
                const on = o === sel;
                return (
                  <g key={o} pointerEvents="none">
                    <circle cx={p.x} cy={p.z} r={(on ? 7 : 5) * px} fill={value.color} stroke={on ? '#ffb020' : '#0b1118'} strokeWidth={2} vectorEffect="non-scaling-stroke" />
                    <text x={p.x} y={p.z - 10 * px} fontSize={11 * px} fill="var(--map-label)" textAnchor="middle" style={{ paintOrder: 'stroke', stroke: 'var(--map-halo)', strokeWidth: 3 * px }}>
                      {o}
                    </text>
                  </g>
                );
              })}
            </>
          )}
        </SiteMap>
      </div>
      <div className="flex items-center gap-2 border-t border-ink-800 px-2.5 py-2 text-[11.5px]">
        <span className="font-mono text-ink-200">{sel}</span>
        <span className="text-ink-400">{here ? `x ${here.x}, z ${here.z}${shownLl ? ` · ${shownLl.lat.toFixed(5)}, ${shownLl.lon.toFixed(5)}` : ''}` : 'click the map to place it'}</span>
        {crs && (
          <span className="ml-auto flex items-center gap-1">
            <input className="field field-sm w-44 font-mono" value={ll} onChange={(e) => setLl(e.target.value)} placeholder="or lat, lon: -3.621, 115.639" aria-label="Latitude, longitude" />
            <Button
              kind="outline"
              disabled={!/^\s*-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?\s*$/.test(ll)}
              onClick={() => {
                const [a, b] = ll.split(',').map(Number);
                const p = toSite(crs, 'latlon', a, b);
                place(p.x, p.z);
                setLl('');
              }}
            >
              Set
            </Button>
          </span>
        )}
      </div>
    </div>
  );
}

/** What the card in Vision will look like, with sample values where known. */
function CardPreview({ type, value, values, id }: { type: ObjectTypeDef; value: DisplayDraft; values: Record<string, unknown>; id?: string }) {
  const rows = value.card.map((pid) => type.properties.find((p) => p.id === pid)).filter(Boolean) as ObjectTypeDef['properties'];
  const status = value.statusProperty ? type.properties.find((p) => p.id === value.statusProperty) : undefined;
  const fmt = (pid: string) => {
    const v = values[pid];
    return v === undefined ? '—' : sampleText(v);
  };
  return (
    <div>
      <h4 className="mb-1.5 text-[11px] uppercase tracking-[0.12em] text-ink-400">Card in Vision</h4>
      <div className="w-[340px] rounded-xl border border-ink-700 bg-ink-900 pb-2 shadow-xl">
        <div className="flex items-start gap-3 px-3.5 pt-3">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-amber/12">
            <ShapeGlyph shape={value.look === 'marker' ? value.shape : 'box'} color={value.look === 'none' ? '#9aa4ad' : value.color} />
          </div>
          <div className="min-w-0">
            <div className="font-mono text-[10px] text-ink-400">{id ?? 'ID'}</div>
            <div className="truncate text-[14px] font-semibold">{type.titleTemplate.replace('{id}', id ?? '…')}</div>
            <div className="truncate text-[11px] text-ink-300">{type.label}</div>
          </div>
        </div>
        {status && (
          <div className="mx-3.5 mt-3 rounded-lg bg-ink-800/70 px-2.5 py-2">
            <div className="text-[9.5px] uppercase tracking-[0.12em] text-ink-400">Status</div>
            <div className="text-[12px]">{fmt(status.id)}</div>
          </div>
        )}
        {rows[0] && (
          <div className="mx-3.5 mt-2.5">
            <div className="text-[9.5px] uppercase tracking-[0.12em] text-ink-400">{rows[0].label} · 20 s trend</div>
            <svg viewBox="0 0 312 40" className="mt-1 h-10 w-full" aria-hidden>
              <polyline points="0,30 40,26 80,28 120,18 160,22 200,14 240,19 280,12 312,15" fill="none" stroke="#33d1ff" strokeWidth="1.5" opacity="0.6" />
            </svg>
          </div>
        )}
        <dl className="mx-3.5 mt-1 divide-y divide-ink-700/60">
          {rows.map((p) => (
            <div key={p.id} className="flex items-center py-[5px] text-[11.5px]">
              <dt className="flex-1 text-ink-300">{p.label}</dt>
              <dd className="font-mono text-[12px] tabular text-ink-100">
                {fmt(p.id)}
                {p.unit && <span className="ml-1 text-[10px] text-ink-400">{p.unit}</span>}
              </dd>
            </div>
          ))}
          {!rows.length && <div className="py-3 text-[11.5px] text-ink-400">No values on the card.</div>}
        </dl>
      </div>
    </div>
  );
}

/** A small drawing of a marker shape. */
export function ShapeGlyph({ shape, color }: { shape: MarkerShape; color: string }) {
  const s = { fill: color, stroke: 'none' };
  const steel = { fill: '#9aa4ad' };
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden>
      {shape === 'pin' && (
        <>
          <rect x="11.3" y="9" width="1.4" height="12" {...steel} />
          <circle cx="12" cy="7" r="4" {...s} />
        </>
      )}
      {shape === 'cabinet' && <rect x="7" y="4" width="10" height="17" rx="1" {...s} />}
      {shape === 'mast' && (
        <>
          <rect x="11.2" y="2" width="1.6" height="20" {...steel} />
          <rect x="12.6" y="4" width="4" height="5" {...s} />
        </>
      )}
      {shape === 'pole' && (
        <>
          <rect x="11.3" y="8" width="1.4" height="14" {...steel} />
          <rect x="9.5" y="4" width="5" height="5" {...s} />
        </>
      )}
      {shape === 'tank' && <rect x="5" y="6" width="14" height="15" rx="4" {...s} />}
      {shape === 'pump' && (
        <>
          <rect x="3" y="18" width="18" height="3" {...steel} />
          <rect x="4" y="10" width="11" height="7" rx="3" {...s} />
          <rect x="15" y="11" width="5" height="5" rx="1" {...steel} />
        </>
      )}
      {shape === 'box' && <rect x="4" y="9" width="16" height="12" {...s} />}
    </svg>
  );
}
