import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Vector3 } from 'three';
import { fromSite, type EditableProperty, type EditInfo } from '@platform/runtime';
import { useTwinStore } from '../../store/useTwinStore';
import { twin } from '../../twin/platform';
import { twinApi } from '../../scene/twinApi';
import { useActor } from './Erp';
import { Icon, timeAgo } from './ui';

/** Re-renders when people rename areas or edit objects, and gives the text with renamed areas. */
export function useRenamed() {
  const [, bump] = useState(0);
  useEffect(() => twin.edits.subscribe(() => bump((n) => n + 1)), []);
  return (text: string) => twin.edits.rename(text);
}

/** Every area name objects are in now, with how many objects each holds. */
function listAreas(): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const t of twin.definition.objectTypes) {
    const zp = t.zoneProperty ?? 'zone';
    for (const o of twin.objects.list(t.id)) {
      const z = o.props[zp];
      if (typeof z === 'string' && z) counts.set(z, (counts.get(z) ?? 0) + 1);
    }
  }
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
}

/** The area a place label is about: the longest area name its text mentions. */
function areaInLabel(text: string): string {
  return listAreas()
    .map((a) => a.name)
    .filter((n) => text.includes(n))
    .sort((a, b) => b.length - a.length)[0] ?? '';
}

// ---------------------------------------------------------------------------
// Right-click menu

export function ContextMenu() {
  const ctx = useTwinStore((s) => s.context);
  const open = useTwinStore((s) => s.openContext);
  const select = useTwinStore((s) => s.select);
  const setEditing = useTwinStore((s) => s.setEditing);
  const setRenaming = useTwinStore((s) => s.setRenaming);
  const ref = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!ctx) return;
    setCopied(false);
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e.target instanceof Node && ref.current?.contains(e.target)) return;
      open(null);
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', close);
    window.addEventListener('wheel', close, true);
    ref.current?.querySelector('button')?.focus();
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', close);
      window.removeEventListener('wheel', close, true);
    };
  }, [ctx, open]);

  if (!ctx) return null;
  const t = ctx.target;
  const card = t ? twin.describe(t.id) : null;
  const area = ctx.label ? areaInLabel(ctx.label) : '';
  const items: { icon: string; label: string; run: () => void; hint?: string }[] = [];
  if (t) {
    items.push({ icon: 'eye', label: 'Inspect', run: () => select(t) });
    items.push({ icon: 'edit', label: 'Edit properties…', run: () => setEditing(t.id) });
    if (twin.tree.pathOf(t.id)) items.push({ icon: 'folder', label: 'Browse data…', run: () => useTwinStore.getState().setBrowsing(twin.tree.pathOf(t.id)) });
    items.push({ icon: 'target', label: t.kind === 'vehicle' ? 'Follow' : 'Fly to', run: () => (select(t), twinApi.get()?.flyToEntity(t.id)) });
    items.push({
      icon: 'copy',
      label: copied ? 'Copied' : 'Copy ID',
      hint: card?.id ?? t.id,
      run: () => {
        void navigator.clipboard?.writeText(card?.id ?? t.id);
        setCopied(true);
        setTimeout(() => open(null), 500);
      },
    });
  }
  if (ctx.preset) items.push({ icon: 'target', label: 'Fly here', run: () => twinApi.get()?.flyToPreset(ctx.preset!) });
  if (ctx.label && !t) items.push({ icon: 'edit', label: area ? `Rename area “${area}”…` : 'Rename an area…', run: () => setRenaming(area) });

  // Keep the menu on screen.
  const x = Math.min(ctx.x, window.innerWidth - 232);
  const y = Math.min(ctx.y, window.innerHeight - (items.length * 32 + 56));
  return (
    <div ref={ref} role="menu" className="panel pointer-events-auto fixed z-[60] w-[220px] rounded-lg py-1 text-[12px] shadow-xl rise" style={{ left: x, top: y }}>
      <div className="truncate border-b border-ink-700/60 px-3 pb-1.5 pt-1">
        <div className="font-mono text-[10px] text-ink-400">{card ? `${card.id} · ${card.typeLabel}` : 'Place'}</div>
        <div className="truncate text-[12px] font-semibold text-ink-100">{card?.title ?? ctx.label}</div>
      </div>
      {items.map((it) => (
        <button
          key={it.label}
          role="menuitem"
          onClick={() => {
            it.run();
            if (it.icon !== 'copy') open(null);
          }}
          className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-ink-200 hover:bg-ink-700/70 hover:text-ink-100 focus:bg-ink-700/70 focus:outline-none"
        >
          <Icon name={it.icon} className="h-3.5 w-3.5 text-ink-400" />
          <span className="flex-1">{it.label}</span>
          {it.hint && <span className="max-w-[80px] truncate font-mono text-[10px] text-ink-500">{it.hint}</span>}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dialog frame

function Dialog({ title, sub, onClose, children, footer, wide }: { title: string; sub?: ReactNode; onClose: () => void; children: ReactNode; footer: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="pointer-events-auto fixed inset-0 z-[70] grid place-items-center bg-ink-950/60 p-4" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`panel flex max-h-[86vh] w-full flex-col rounded-xl !bg-ink-900/[0.97] shadow-2xl rise ${wide ? 'max-w-[620px]' : 'max-w-[420px]'}`}>
        <div className="flex items-start gap-3 border-b border-ink-700/60 px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-semibold text-ink-100">{title}</div>
            {sub && <div className="mt-0.5 text-[11px] text-ink-400">{sub}</div>}
          </div>
          <button onClick={onClose} aria-label="Close" className="text-ink-400 hover:text-ink-100">
            <Icon name="close" className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">{children}</div>
        <div className="flex items-center gap-2 border-t border-ink-700/60 px-4 py-2.5">{footer}</div>
      </div>
    </div>
  );
}

const input =
  'w-full rounded-md border border-ink-600 bg-ink-900/80 px-2 py-1 text-[12px] text-ink-100 outline-none focus:border-amber/70 disabled:cursor-not-allowed disabled:text-ink-400 disabled:bg-ink-800/50';
const btn = 'rounded-md px-3 py-1.5 text-[12px] font-medium';

// ---------------------------------------------------------------------------
// Rename an area

export function RenameAreaDialog() {
  const renaming = useTwinStore((s) => s.renaming);
  const setRenaming = useTwinStore((s) => s.setRenaming);
  const { actor } = useActor();
  const areas = useMemo(() => (renaming === null ? [] : listAreas()), [renaming]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (renaming === null) return;
    setFrom(renaming || areas[0]?.name || '');
    setTo(renaming);
    setError('');
  }, [renaming, areas]);
  if (renaming === null) return null;
  const close = () => setRenaming(null);
  const original = Object.entries(twin.edits.snapshot.areas).find(([, r]) => r.name === from)?.[0];
  const save = (name: string) => {
    if (!from) return setError('Choose an area.');
    if (name.trim() && name.trim() !== from && areas.some((a) => a.name === name.trim())) return setError(`“${name.trim()}” is already an area: the two would merge.`);
    const r = twin.renameArea(from, name, actor);
    if (!r.ok) return setError(r.message ?? 'Not renamed');
    close();
  };
  return (
    <Dialog
      title="Rename an area"
      sub="Every object in it, the 3D labels and the camera views take the new name."
      onClose={close}
      footer={
        <>
          {original && (
            <button onClick={() => save(original)} className={`${btn} text-ink-300 hover:bg-ink-700`}>
              Back to “{original}”
            </button>
          )}
          <span className="flex-1" />
          <button onClick={close} className={`${btn} text-ink-300 hover:bg-ink-700`}>
            Cancel
          </button>
          <button onClick={() => save(to)} disabled={!to.trim() || to.trim() === from} className={`${btn} bg-amber text-ink-950 hover:bg-amber/90 disabled:opacity-40`}>
            Rename
          </button>
        </>
      }
    >
      <label className="mb-1 block text-[11px] text-ink-400">Area</label>
      <select value={from} onChange={(e) => (setFrom(e.target.value), setTo(e.target.value))} className={input}>
        {areas.map((a) => (
          <option key={a.name} value={a.name}>
            {a.name} ({a.count} object{a.count === 1 ? '' : 's'})
          </option>
        ))}
      </select>
      <label className="mb-1 mt-3 block text-[11px] text-ink-400">New name</label>
      <input autoFocus value={to} onChange={(e) => (setTo(e.target.value), setError(''))} onKeyDown={(e) => e.key === 'Enter' && to.trim() && save(to)} className={input} />
      {original && <p className="mt-2 text-[11px] text-ink-400">Originally “{original}”. Sources still send that name; it is shown as the new one.</p>}
      {error && <p className="mt-2 text-[11px] text-alarm">{error}</p>}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Edit an object

const LOCATION = new Set(['position', 'lat', 'lon', 'heading', 'elevation', 'location']);
const OWNER_LABEL: Record<string, string> = { sensor: 'Sensor', platform: 'Platform', erp: 'ERP', person: 'People', derived: 'Calculated', static: 'Set once' };

type Draft = Record<string, string | boolean | [string, string, string]>;

function toDraft(p: EditableProperty): string | boolean | [string, string, string] {
  const v = p.value;
  if (p.type === 'boolean') return v === true;
  if (p.type === 'vec3') {
    const a = Array.isArray(v) ? v : [];
    return [0, 1, 2].map((i) => (typeof a[i] === 'number' ? String(Math.round(a[i] * 100) / 100) : '')) as [string, string, string];
  }
  if (v === undefined || v === null) return '';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function fromDraft(p: EditableProperty, d: string | boolean | [string, string, string]): unknown {
  if (p.type === 'boolean') return d === true;
  if (p.type === 'vec3') return (d as string[]).map((x) => Number(x));
  if (p.type === 'json') {
    try {
      return JSON.parse(d as string);
    } catch {
      return d;
    }
  }
  return d;
}

export function EditObjectDialog() {
  const editing = useTwinStore((s) => s.editing);
  const setEditing = useTwinStore((s) => s.setEditing);
  if (!editing) return null;
  return <EditObjectForm key={editing} id={editing} onClose={() => setEditing(null)} />;
}

function EditObjectForm({ id, onClose }: { id: string; onClose: () => void }) {
  const { actor } = useActor();
  const [info, setInfo] = useState<EditInfo | null>(() => twin.editInfo(id));
  const initial = useMemo(() => {
    const d: Draft = { displayId: info?.displayId === id ? '' : (info?.displayId ?? '') };
    for (const p of info?.properties ?? []) d[p.id] = toDraft(p);
    return d;
    // The form starts from the values when it opened; live values keep updating beside it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [draft, setDraft] = useState<Draft>(initial);
  const [reverts, setReverts] = useState<Set<string>>(new Set());
  const [wholeArea, setWholeArea] = useState(true);
  const [showLocked, setShowLocked] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());

  // Live values (what sources send now) refresh beside the form.
  useEffect(() => {
    const t = setInterval(() => {
      setInfo(twin.editInfo(id));
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(t);
  }, [id]);

  if (!info) {
    return (
      <Dialog title="Object not found" onClose={onClose} footer={<button onClick={onClose} className={`${btn} ml-auto bg-ink-700 text-ink-100`}>Close</button>}>
        <p className="text-[12px] text-ink-300">{id} is no longer in the twin.</p>
      </Dialog>
    );
  }

  const zp = info.zoneProperty ?? 'zone';
  const changed = Object.keys(draft).filter((k) => !same(draft[k], initial[k]));
  const set = (k: string, v: Draft[string]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setReverts((r) => {
      const n = new Set(r);
      n.delete(k);
      return n;
    });
    setError('');
  };
  const revert = (p: EditableProperty) => {
    setReverts((r) => new Set(r).add(p.id));
    setDraft((d) => ({ ...d, [p.id]: initial[p.id] }));
  };
  const zoneChanged = changed.includes(zp);
  const oldZone = String(initial[zp] ?? '');
  const areaCount = zoneChanged ? (listAreas().find((a) => a.name === oldZone)?.count ?? 0) : 0;

  const save = () => {
    const changes: Record<string, unknown> = {};
    for (const k of changed) {
      if (k === 'displayId') changes.displayId = draft.displayId;
      else if (k === zp && wholeArea && oldZone) continue;
      else {
        const p = info.properties.find((x) => x.id === k)!;
        changes[k] = fromDraft(p, draft[k]);
      }
    }
    for (const k of reverts) changes[k] = undefined;
    if (Object.keys(changes).length) {
      const r = twin.editObject(id, changes, actor);
      if (!r.ok) return setError(r.message ?? 'Not saved');
    }
    if (zoneChanged && wholeArea && oldZone) {
      const to = String(draft[zp]).trim();
      if (!to) return setError('An area needs a name.');
      const r = twin.renameArea(oldZone, to, actor);
      if (!r.ok) return setError(r.message ?? 'Area not renamed');
    }
    onClose();
  };

  const props = info.properties.filter((p) => p.id !== 'displayId');
  const nameP = props.find((p) => p.id === info.nameProperty);
  const zoneP = props.find((p) => p.id === zp);
  const locP = props.filter((p) => LOCATION.has(p.id) || p.type === 'geopoint');
  const others = props.filter((p) => p !== nameP && p !== zoneP && !locP.includes(p));
  const editable = others.filter((p) => !p.locked && p.type !== 'json');
  const locked = others.filter((p) => p.locked || p.type === 'json');
  const pins = props.filter((p) => p.pinned).length + (info.displayId !== id ? 1 : 0);
  const feeds = [...new Set(props.flatMap((p) => p.feeds))];

  const row = (p: EditableProperty) => (
    <PropertyRow key={p.id} p={p} value={draft[p.id]} onChange={(v) => set(p.id, v)} reverting={reverts.has(p.id)} onRevert={() => revert(p)} now={now} />
  );

  return (
    <Dialog
      wide
      title={`Edit ${info.displayId}`}
      sub={
        <>
          {info.typeLabel} · {pins ? `${pins} value${pins === 1 ? '' : 's'} set by people` : 'all values from sources'}
          {feeds.length > 0 && <> · live from {feeds.join(', ')}</>} · saved to the audit log as {actor}
        </>
      }
      onClose={onClose}
      footer={
        <>
          {error ? <span className="text-[11px] text-alarm">{error}</span> : <span className="text-[11px] text-ink-400">Edited values stay until reverted, even when sources send others.</span>}
          <span className="flex-1" />
          <button onClick={onClose} className={`${btn} text-ink-300 hover:bg-ink-700`}>
            Cancel
          </button>
          <button onClick={save} disabled={!changed.length && !reverts.size} className={`${btn} bg-amber text-ink-950 hover:bg-amber/90 disabled:opacity-40`}>
            Save{changed.length + reverts.size ? ` (${changed.length + reverts.size})` : ''}
          </button>
        </>
      }
    >
      <Section title="Identity">
        <Field label="ID shown" hint={`Sources, links and history keep the key ${id}.`}>
          <input value={draft.displayId as string} placeholder={id} onChange={(e) => set('displayId', e.target.value)} className={`${input} font-mono`} />
        </Field>
        {nameP && row(nameP)}
        {zoneP && (
          <>
            {row(zoneP)}
            {zoneChanged && oldZone && (
              <label className="-mt-1 mb-2 ml-[132px] flex items-start gap-2 text-[11px] text-ink-300">
                <input type="checkbox" checked={wholeArea} onChange={(e) => setWholeArea(e.target.checked)} className="mt-0.5 accent-amber" />
                <span>
                  Rename the area “{oldZone}” everywhere ({areaCount} object{areaCount === 1 ? '' : 's'}, 3D labels, camera views). Untick to move only this object.
                </span>
              </label>
            )}
          </>
        )}
      </Section>
      {locP.length > 0 && (
        <Section title="Place">
          {locP.map(row)}
          <p className="mb-1 ml-[132px] text-[11px] leading-snug text-ink-400">
            Position is in site metres: east, up, south. The 3D model moves with it and sits on the ground there. While the edit is kept, a live GPS feed doesn’t move it back. Place your own
            models in Studio › Site.
          </p>
        </Section>
      )}
      {locP.length === 0 && <FixedPlace id={id} />}
      {editable.length > 0 && (
        <Section title="Properties">
          {editable.map(row)}
          {['radius', 'height', 'tonnes', 'capacity'].every((k) => editable.some((p) => p.id === k)) && (
            <p className="mb-1 ml-[132px] text-[11px] leading-snug text-ink-400">
              Radius and height are the pile when full. The 3D pile is drawn at the size its inventory fills, out of its capacity.
            </p>
          )}
        </Section>
      )}
      {locked.length > 0 && (
        <Section
          title={`Not editable here (${locked.length})`}
          right={
            <button onClick={() => setShowLocked((s) => !s)} className="text-[11px] text-cctv hover:underline">
              {showLocked ? 'Hide' : 'Show'}
            </button>
          }
        >
          {showLocked && locked.map(row)}
        </Section>
      )}
    </Dialog>
  );
}

/** Where a fixed asset is: set by the site layout, not by its data. */
function FixedPlace({ id }: { id: string }) {
  const v = new Vector3();
  if (!twinApi.get()?.entityPosition(id, v)) return null;
  const crs = twin.definition.site?.crs;
  const ll = crs ? fromSite(crs, v.x, v.z).latlon : null;
  return (
    <Section title="Place">
      <Field label="Site position" hint="This asset’s place comes from the site layout, not from its data. Move or replace its 3D model in Studio › Site.">
        <div className="font-mono text-[11.5px] text-ink-200">
          E {v.x.toFixed(1)} · Up {v.y.toFixed(1)} · S {v.z.toFixed(1)} m
          {ll && (
            <span className="ml-2 text-ink-400">
              ({ll.lat.toFixed(6)}, {ll.lon.toFixed(6)})
            </span>
          )}
        </div>
      </Field>
    </Section>
  );
}

function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-3">
      <div className="mb-1.5 flex items-center text-[9.5px] font-semibold uppercase tracking-[0.12em] text-ink-400">
        <span className="flex-1">{title}</span>
        {right}
      </div>
      {children}
    </section>
  );
}

function Field({ label, hint, children, aside }: { label: string; hint?: ReactNode; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2 flex items-start gap-3">
      <div className="w-[120px] shrink-0 pt-1 text-[11.5px] text-ink-300">{label}</div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">{children}</div>
          {aside}
        </div>
        {hint && <div className="mt-0.5 text-[10.5px] leading-snug text-ink-400">{hint}</div>}
      </div>
    </div>
  );
}

function fmt(v: unknown): string {
  if (v === undefined || v === null || v === '') return '—';
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'number' ? Math.round(x * 10) / 10 : x)).join(', ');
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

function PropertyRow({
  p,
  value,
  onChange,
  reverting,
  onRevert,
  now,
}: {
  p: EditableProperty;
  value: Draft[string];
  onChange: (v: Draft[string]) => void;
  reverting: boolean;
  onRevert: () => void;
  now: number;
}) {
  const disabled = !!p.locked || p.type === 'json';
  let control: ReactNode;
  if (p.type === 'boolean') control = <input type="checkbox" checked={value === true} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="accent-amber" />;
  else if (p.type === 'vec3') {
    const v = value as [string, string, string];
    control = (
      <div className="grid grid-cols-3 gap-1.5">
        {['E', 'Up', 'S'].map((axis, i) => (
          <label key={axis} className="relative">
            <span className="pointer-events-none absolute left-1.5 top-1 text-[10px] text-ink-500">{axis}</span>
            <input
              inputMode="decimal"
              value={v[i]}
              disabled={disabled}
              onChange={(e) => onChange(v.map((x, j) => (j === i ? e.target.value : x)) as [string, string, string])}
              className={`${input} pl-7 text-right font-mono`}
            />
          </label>
        ))}
      </div>
    );
  } else if (p.enum)
    control = (
      <select value={value as string} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={input}>
        {!p.enum.some((e) => e.value === value) && <option value={value as string}>{(value as string) || '—'}</option>}
        {p.enum.map((e) => (
          <option key={e.value} value={e.value}>
            {e.label}
          </option>
        ))}
      </select>
    );
  else
    control = (
      <input
        value={value as string}
        disabled={disabled}
        inputMode={p.type === 'number' || p.type === 'integer' ? 'decimal' : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={`${input} ${p.type === 'number' || p.type === 'integer' ? 'text-right font-mono' : ''}`}
      />
    );

  let hint: ReactNode;
  if (p.locked) hint = p.locked;
  else if (p.type === 'json') hint = 'Structured data: edit it in the Studio.';
  else if (reverting) hint = <span className="text-cctv">Goes back to what sources send when you save.</span>;
  else if (p.pinned)
    hint = (
      <>
        Set by {p.pinned.by} {timeAgo(p.pinned.at, now)}
        {p.feeds.length > 0 && (
          <>
            {' '}
            · {p.feeds.join(', ')} {p.sourceValue === undefined ? 'has not sent a value since' : <>sends <span className="font-mono text-ink-300">{fmt(p.sourceValue)}</span></>}
          </>
        )}
      </>
    );

  return (
    <Field
      label={p.label + (p.unit ? ` (${p.unit})` : '')}
      hint={hint}
      aside={
        <>
          <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] ${p.pinned && !reverting ? 'bg-amber/15 text-amber' : 'bg-ink-700/70 text-ink-400'}`} title={`System of record: ${OWNER_LABEL[p.owner] ?? p.owner}`}>
            {p.pinned && !reverting ? 'Edited' : (OWNER_LABEL[p.owner] ?? p.owner)}
          </span>
          {p.pinned && !reverting && !p.locked && (
            <button onClick={onRevert} title="Go back to the source value" aria-label={`Revert ${p.label}`} className="shrink-0 text-ink-400 hover:text-ink-100">
              <Icon name="undo" className="h-3.5 w-3.5" />
            </button>
          )}
        </>
      }
    >
      {control}
    </Field>
  );
}
