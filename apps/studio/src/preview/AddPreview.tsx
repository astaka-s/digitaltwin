import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@platform/ui';
import { Button } from '../components/common';
import { SiteMap } from '../tabs/site/SiteMap';
import { useStudio, useWorking } from '../state/studio';
import { definedObjects } from '../lib/objects';
import { VOCABULARY } from '../lib/industry';
import { findRecipes, GROUPS, LANDMARKS, type Recipe } from './recipes';

/**
 * Mock-up of a simpler Add: four plain steps (what, where, connect, live)
 * and a ready-made recipe behind each thing, so nobody meets sources,
 * mappings, agents or publishing. Nothing here is saved or connected; the
 * live step is simulated. Engineers' screens stay under "Customize".
 */

type Step = 'what' | 'where' | 'connect' | 'live';
const STEPS: { id: Step; label: string }[] = [
  { id: 'what', label: 'What is it?' },
  { id: 'where', label: 'Where is it?' },
  { id: 'connect', label: 'Connect it' },
  { id: 'live', label: 'Live' },
];

const token = () => Array.from({ length: 2 }, () => Math.random().toString(36).slice(2, 6).toUpperCase()).join('-');

export function AddPreview({ onClose }: { onClose: () => void }) {
  const report = useStudio((s) => s.report);
  const def = useWorking();
  const [step, setStep] = useState<Step>('what');
  const [q, setQ] = useState('');
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [name, setName] = useState('');
  const [id, setId] = useState('');
  const [moves, setMoves] = useState(true);
  const [pin, setPin] = useState<{ x: number; z: number; label?: string } | null>(null);
  const [answer, setAnswer] = useState('');
  const [tok] = useState(token);

  const taken = useMemo(() => new Set([...Object.values(report?.ids ?? {}).flat(), ...[...definedObjects(def).values()].map((o) => o.id)]), [report, def]);
  const pick = (r: Recipe) => {
    setRecipe(r);
    setName(r.label);
    let n = 1;
    while (taken.has(`${r.prefix}-${String(n).padStart(2, '0')}`)) n++;
    setId(`${r.prefix}-${String(n).padStart(2, '0')}`);
    setMoves(r.moves);
    setPin(null);
    setAnswer('');
  };

  const idx = STEPS.findIndex((s) => s.id === step);
  const ready: Record<Step, string | null> = {
    what: !recipe ? 'Pick what you are adding' : !id.trim() ? 'Give it an id' : null,
    where: recipe && !moves && !pin ? 'Click the map, or pick a place below' : null,
    connect: recipe && recipe.connect.kind !== 'line' && recipe.connect.kind !== 'people' && !answer.trim() ? `Fill in: ${recipe.connect.ask.label}` : null,
    live: null,
  };
  const next = () => setStep(STEPS[Math.min(idx + 1, 3)].id);
  const back = () => setStep(STEPS[Math.max(idx - 1, 0)].id);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink-950/70 pt-[4vh] backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label="Add something (preview)" className="panel flex h-[88vh] w-[980px] max-w-[96vw] flex-col rounded-xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-3 border-b border-ink-700 px-5 py-3">
          <span className="grid h-7 w-7 place-items-center rounded-md bg-amber/15 text-amber">
            <Icon name="plus" className="h-4 w-4" />
          </span>
          <h2 className="text-[15px] font-semibold">Add{recipe && step !== 'what' ? ` a ${recipe.label.toLowerCase()}` : ''}</h2>
          <span className="rounded-full border border-amber/50 bg-amber/10 px-2 py-0.5 text-[10.5px] font-medium uppercase tracking-[0.08em] text-amber" title="A mock-up of the simpler flow. Nothing is saved, nothing connects; the live step is simulated.">
            Preview · nothing is saved
          </span>
          <ol className="ml-auto flex items-center gap-1.5" aria-label="Steps">
            {STEPS.map((s, i) => (
              <li key={s.id} className="flex items-center gap-1.5">
                {i > 0 && <span className="h-px w-5 bg-ink-700" />}
                <span className={`flex items-center gap-1.5 text-[12px] ${i === idx ? 'text-ink-100' : i < idx ? 'text-ok' : 'text-ink-500'}`} aria-current={i === idx ? 'step' : undefined}>
                  <span className={`grid h-5 w-5 place-items-center rounded-full text-[10.5px] font-semibold ${i === idx ? 'bg-amber text-ink-950' : i < idx ? 'bg-ok/20 text-ok' : 'bg-ink-800 text-ink-400'}`}>{i < idx ? <Icon name="check" className="h-3 w-3" /> : i + 1}</span>
                  {s.label}
                </span>
              </li>
            ))}
          </ol>
          <button onClick={onClose} className="ml-3 text-ink-400 hover:text-ink-100" aria-label="Close">
            <Icon name="close" className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 scroll-thin">
          {step === 'what' && <WhatStep {...{ q, setQ, recipe, pick, name, setName, id, setId }} />}
          {step === 'where' && recipe && <WhereStep {...{ recipe, id, moves, setMoves, pin, setPin }} />}
          {step === 'connect' && recipe && <ConnectStep {...{ recipe, id, answer, setAnswer, tok }} />}
          {step === 'live' && recipe && <LiveStep {...{ recipe, id, name, moves, pin, onAnother: () => (setRecipe(null), setStep('what'), setQ('')), onClose }} />}
        </div>

        {step !== 'live' && (
          <footer className="flex items-center gap-3 border-t border-ink-700 px-6 py-3">
            {idx > 0 && <Button onClick={back}>‹ Back</Button>}
            <span className="text-[12px] text-ink-400">{ready[step] ?? ''}</span>
            <span className="ml-auto" />
            <Button kind="primary" disabled={!!ready[step]} onClick={next}>
              {step === 'connect' ? (recipe?.connect.kind === 'line' ? 'I’ve run it' : recipe?.connect.kind === 'device' ? 'I’ve set it' : 'Connect') : 'Next'}
            </Button>
          </footer>
        )}
      </div>
    </div>
  );
}

// ── 1 · What is it?

function WhatStep(p: { q: string; setQ: (s: string) => void; recipe: Recipe | null; pick: (r: Recipe) => void; name: string; setName: (s: string) => void; id: string; setId: (s: string) => void }) {
  const list = findRecipes(p.q);
  const searching = p.q.trim().length > 0;
  return (
    <div>
      <label className="relative block">
        <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
        <input autoFocus value={p.q} onChange={(e) => p.setQ(e.target.value)} placeholder={`What are you adding? e.g. ${VOCABULARY.recipes[0]?.label.toLowerCase() ?? 'vehicle'}, pump, server, weather station`} aria-label="What are you adding" className="field !h-11 !pl-10 text-[14px]" />
      </label>
      {searching && !list.length && <p className="mt-4 text-[13px] text-ink-300">Nothing like that yet. Engineers can still connect anything under Customize › Sources.</p>}
      <div className="mt-4 space-y-4">
        {(searching ? [null] : GROUPS).map((g) => {
          const rs = g ? list.filter((r) => r.group === g) : list;
          if (!rs.length) return null;
          return (
            <section key={g ?? 'found'}>
              {g && <h3 className="mb-1.5 text-[10.5px] font-medium uppercase tracking-[0.12em] text-ink-400">{g}</h3>}
              <div className="grid grid-cols-3 gap-2">
                {rs.map((r) => {
                  const on = p.recipe?.id === r.id;
                  return (
                    <button key={r.id} onClick={() => p.pick(r)} aria-pressed={on} className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-left transition ${on ? 'border-amber bg-amber/10' : 'border-ink-700 hover:border-ink-500 hover:bg-ink-850'}`}>
                      <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-md ${on ? 'bg-amber text-ink-950' : 'bg-ink-800 text-amber'}`}>
                        <Icon name={r.icon} className="h-4 w-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[13px] font-medium text-ink-100">{r.label}</span>
                        <span className="mt-0.5 line-clamp-2 block text-[11.5px] leading-snug text-ink-400">{r.about}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
      {p.recipe && (
        <div className="sticky bottom-0 mt-4 flex items-end gap-3 rounded-lg border border-ink-700 bg-ink-900 p-3 shadow-lg">
          <label className="flex-1">
            <span className="mb-1 block text-[11.5px] text-ink-300">Name</span>
            <input className="field" value={p.name} onChange={(e) => p.setName(e.target.value)} aria-label="Name" />
          </label>
          <label className="w-44">
            <span className="mb-1 block text-[11.5px] text-ink-300">Id (on its tag and in alerts)</span>
            <input className="field font-mono" value={p.id} onChange={(e) => p.setId(e.target.value.toUpperCase())} aria-label="Id" />
          </label>
        </div>
      )}
    </div>
  );
}

// ── 2 · Where is it?

function WhereStep(p: { recipe: Recipe; id: string; moves: boolean; setMoves: (b: boolean) => void; pin: { x: number; z: number; label?: string } | null; setPin: (v: { x: number; z: number; label?: string }) => void }) {
  const fit: [number, number][] = p.pin ? [[p.pin.x - 450, p.pin.z - 300], [p.pin.x + 450, p.pin.z + 300]] : [[-1300, -1100], [3400, 1900]];
  return (
    <div>
      <h3 className="text-[15px] font-semibold text-ink-100">Where is {p.id}?</h3>
      {p.recipe.moves && (
        <div className="mt-3 inline-flex rounded-lg border border-ink-700 bg-ink-850 p-0.5" role="radiogroup" aria-label="Does it move">
          {[
            [true, 'It moves: follow its GPS'],
            [false, 'It stays in one place'],
          ].map(([v, l]) => (
            <button key={String(v)} role="radio" aria-checked={p.moves === v} onClick={() => p.setMoves(v as boolean)} className={`rounded-md px-3 py-1.5 text-[12.5px] ${p.moves === v ? 'bg-ink-700 text-ink-100' : 'text-ink-300 hover:text-ink-100'}`}>
              {l as string}
            </button>
          ))}
        </div>
      )}
      {p.moves ? (
        <div className="mt-4 flex items-start gap-3 rounded-lg border border-ink-700 bg-ink-850 p-4 text-[13px] text-ink-200">
          <Icon name="gps" className="mt-0.5 h-5 w-5 text-amber" />
          <div>
            Nothing to place: {p.id} appears where its GPS says, and moves on the 3D site as it drives.
            <div className="mt-1 text-[12px] text-ink-400">Until its first position arrives it waits in the list, not on the map.</div>
          </div>
        </div>
      ) : (
        <>
          <p className="mt-2 text-[12.5px] text-ink-400">Click the map where it stands, or pick a place. You can drag it later in Vision.</p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {LANDMARKS.map((l) => (
              <button key={l.label} onClick={() => p.setPin(l)} aria-pressed={p.pin?.label === l.label} className={`rounded-full border px-3 py-1 text-[12px] ${p.pin?.label === l.label ? 'border-amber bg-amber/15 text-ink-100' : 'border-ink-700 text-ink-300 hover:border-ink-500'}`}>
                {l.label}
              </button>
            ))}
          </div>
          <div className="relative mt-3 h-[360px] overflow-hidden rounded-lg border border-ink-700">
            <SiteMap label="Where it stands" fit={fit} fitKey={p.pin?.label ?? 'site'} cursor="cursor-crosshair" onPoint={(pt) => p.setPin({ x: Math.round(pt.x), z: Math.round(pt.z) })}>
              {({ px }) => (
                <>
                  {LANDMARKS.map((l) => (
                    <text key={l.label} x={l.x} y={l.z} fontSize={11 * px} fill="var(--map-label)" textAnchor="middle" opacity={0.75} pointerEvents="none" style={{ paintOrder: 'stroke', stroke: 'var(--map-halo)', strokeWidth: 3 * px }}>
                      {l.label.replace(/^(In|At|Next to) (the )?/, '')}
                    </text>
                  ))}
                  {p.pin && (
                    <g pointerEvents="none">
                      <circle cx={p.pin.x} cy={p.pin.z} r={8 * px} fill="var(--color-amber)" stroke="#0b1118" strokeWidth={2} vectorEffect="non-scaling-stroke" />
                      <text x={p.pin.x} y={p.pin.z - 13 * px} fontSize={12 * px} fontWeight={600} fill="var(--map-label)" textAnchor="middle" style={{ paintOrder: 'stroke', stroke: 'var(--map-halo)', strokeWidth: 3 * px }}>
                        {p.id}
                      </text>
                    </g>
                  )}
                </>
              )}
            </SiteMap>
          </div>
        </>
      )}
    </div>
  );
}

// ── 3 · Connect it

function ConnectStep(p: { recipe: Recipe; id: string; answer: string; setAnswer: (s: string) => void; tok: string }) {
  const c = p.recipe.connect;
  return (
    <div className="max-w-[720px]">
      {c.kind === 'line' && (
        <>
          <h3 className="text-[15px] font-semibold text-ink-100">Paste this line on the server</h3>
          <p className="mt-1 text-[12.5px] text-ink-400">Log in to the server as usual and paste it. That is all.</p>
          <Copyable text={`curl -fsSL https://gw.oculus-twin.app/install | sudo sh -s -- ${p.tok}`} />
          <p className="mt-3 text-[12.5px] leading-relaxed text-ink-300">{c.what}</p>
          <Note>The code at the end ({p.tok}) belongs to {p.id} only. It can send readings and nothing else, and you can cancel it here at any time.</Note>
        </>
      )}
      {c.kind === 'device' && (
        <>
          <h3 className="text-[15px] font-semibold text-ink-100">Tell {p.id} where to send its data</h3>
          <label className="mt-4 block max-w-[360px]">
            <span className="mb-1 block text-[12px] text-ink-200">{c.ask.label}</span>
            <input autoFocus className="field font-mono" value={p.answer} onChange={(e) => p.setAnswer(e.target.value)} placeholder={c.ask.placeholder} aria-label={c.ask.label} />
            <span className="mt-1 block text-[11.5px] text-ink-400">{c.ask.hint}</span>
          </label>
          <div className="mt-5 text-[12.5px] text-ink-200">Then set these on the device:</div>
          <dl className="mt-2 overflow-hidden rounded-lg border border-ink-700">
            {c.settings.map(([k, v]) => (
              <div key={k} className="flex items-center border-b border-ink-800 px-3 py-2 last:border-0">
                <dt className="w-40 text-[12px] text-ink-400">{k}</dt>
                <dd className="flex-1 font-mono text-[12.5px] text-ink-100">{v.replace('<token>', p.tok).replace('<serial>', p.answer || '<serial>')}</dd>
                <CopyButton text={v.replace('<token>', p.tok)} />
              </div>
            ))}
          </dl>
          <p className="mt-2 text-[11.5px] text-ink-400">{c.where}</p>
        </>
      )}
      {c.kind === 'read' && <ReadStep c={c} id={p.id} answer={p.answer} setAnswer={p.setAnswer} />}
      {c.kind === 'people' && (
        <>
          <h3 className="text-[15px] font-semibold text-ink-100">{c.how === 'list' ? 'Upload the list' : 'Who fills it in?'}</h3>
          <p className="mt-1 text-[12.5px] text-ink-400">{c.ask}</p>
          {c.how === 'list' ? (
            <div className="mt-4 grid h-40 place-items-center rounded-lg border-2 border-dashed border-ink-600 text-[13px] text-ink-300">
              <span>
                <Icon name="file" className="mr-1.5 inline h-4 w-4 text-amber" /> Drop the spreadsheet here, or click to choose (preview: skipped)
              </span>
            </div>
          ) : (
            <div className="mt-4 flex flex-wrap gap-2">
              {['Drivers', 'Machine operators', 'Shift supervisors', 'Maintenance'].map((r, i) => (
                <span key={r} className={`rounded-full border px-3 py-1 text-[12.5px] ${i === 0 ? 'border-amber bg-amber/15 text-ink-100' : 'border-ink-700 text-ink-300'}`}>
                  {r}
                </span>
              ))}
              <span className="w-full text-[12px] text-ink-400">Every shift, before 07:30</span>
            </div>
          )}
        </>
      )}
      <Engineers recipe={p.recipe} />
    </div>
  );
}

function ReadStep({ c, id, answer, setAnswer }: { c: Extract<Recipe['connect'], { kind: 'read' }>; id: string; answer: string; setAnswer: (s: string) => void }) {
  const [state, setState] = useState<'idle' | 'looking' | 'found'>('idle');
  const valid = /^\d{1,3}(\.\d{1,3}){3}$/.test(answer.trim()) || /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(answer.trim());
  useEffect(() => {
    if (!valid) return setState('idle');
    setState('looking');
    const t = setTimeout(() => setState('found'), 1400);
    return () => clearTimeout(t);
  }, [answer, valid]);
  return (
    <>
      <h3 className="text-[15px] font-semibold text-ink-100">Where can we find {id}?</h3>
      <label className="mt-4 block max-w-[360px]">
        <span className="mb-1 block text-[12px] text-ink-200">{c.ask.label}</span>
        <input autoFocus className="field font-mono" value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder={c.ask.placeholder} aria-label={c.ask.label} />
        <span className="mt-1 block text-[11.5px] text-ink-400">{c.ask.hint}</span>
      </label>
      <div className="mt-4 min-h-[44px]">
        {state === 'looking' && (
          <div className="flex items-center gap-2 text-[13px] text-ink-300">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-ink-600 border-t-amber" /> Looking at {answer.trim()} from the site gateway…
          </div>
        )}
        {state === 'found' && (
          <div className="flex items-center gap-2 rounded-lg border border-ok/40 bg-ok/10 px-3 py-2 text-[13px] text-ink-100">
            <Icon name="check" className="h-4 w-4 text-ok" /> {c.found}
          </div>
        )}
      </div>
      <Note>The site gateway (installed once for the whole site) reads it for you. Nothing to install on {id}.</Note>
    </>
  );
}

// ── 4 · Live

function LiveStep(p: { recipe: Recipe; id: string; name: string; moves: boolean; pin: { x: number; z: number; label?: string } | null; onAnother: () => void; onClose: () => void }) {
  const [phase, setPhase] = useState<'waiting' | 'live' | 'trouble'>('waiting');
  const [secs, setSecs] = useState(0);
  const [tick, setTick] = useState(0);
  const [custom, setCustom] = useState(false);
  const started = useRef(Date.now());
  useEffect(() => {
    const t = setInterval(() => {
      setSecs(Math.round((Date.now() - started.current) / 1000));
      setTick((n) => n + 1);
    }, 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (phase !== 'waiting') return;
    const t = setTimeout(() => setPhase('live'), 4000);
    return () => clearTimeout(t);
  }, [phase]);
  const fmt = (v: Recipe['values'][number]) => {
    const x = v.base + (v.jitter ? Math.sin(tick * 1.7 + v.base) * v.jitter : 0);
    if (/^(Running|Up|Online|Engine)$/.test(v.label)) return x >= 0.5 ? 'Yes' : 'No';
    return x.toLocaleString(undefined, { maximumFractionDigits: v.decimals ?? 0, minimumFractionDigits: v.decimals ?? 0 });
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_300px] gap-6">
      <div>
        {phase === 'waiting' && (
          <div className="flex items-center gap-3 rounded-xl border border-ink-700 bg-ink-850 p-5">
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-ink-600 border-t-amber" />
            <div>
              <div className="text-[15px] font-semibold text-ink-100">Waiting for {p.id}’s first data…</div>
              <div className="text-[12.5px] text-ink-400">{secs} s · usually under a minute. You can close this; it turns green by itself.</div>
            </div>
          </div>
        )}
        {phase === 'live' && (
          <div className="flex items-center gap-3 rounded-xl border border-ok/40 bg-ok/10 p-5">
            <span className="grid h-8 w-8 place-items-center rounded-full bg-ok text-ink-950">
              <Icon name="check" className="h-4 w-4" />
            </span>
            <div>
              <div className="text-[15px] font-semibold text-ink-100">{p.id} is live</div>
              <div className="text-[12.5px] text-ink-300">
                {p.moves ? 'It moves on the 3D site with its GPS.' : `It stands ${p.pin?.label ? p.pin.label.toLowerCase() : 'where you placed it'} on the 3D site.`} Everyone sees it now; nothing to publish.
              </div>
            </div>
          </div>
        )}
        {phase === 'trouble' && (
          <div className="rounded-xl border border-warn/50 bg-warn/10 p-5">
            <div className="flex items-center gap-2 text-[15px] font-semibold text-ink-100">
              <Icon name="warning" className="h-5 w-5 text-warn" /> Nothing from {p.id} yet
            </div>
            <p className="mt-1.5 text-[13px] leading-relaxed text-ink-200">{p.recipe.trouble}</p>
            <div className="mt-3 flex gap-2">
              <Button kind="outline" onClick={() => setPhase('waiting')}>
                Try again
              </Button>
              <Button>Ask the integrator for help</Button>
            </div>
          </div>
        )}

        <div className="mt-5 grid grid-cols-2 gap-3">
          <Made title="Its card" body={`${p.recipe.values.map((v) => v.label).join(', ')}.`} />
          <Made title="Alerts, on by default" body={p.recipe.alerts.join(' · ')} />
          <Made title="In Vision" body={p.recipe.look} />
          <Made title="Where" body={p.moves ? 'Follows its GPS' : p.pin?.label ?? `x ${p.pin?.x}, z ${p.pin?.z}`} />
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Button kind="primary" icon="external" disabled={phase !== 'live'} title="In the real flow this opens Vision at the object">
            See it in Vision
          </Button>
          <Button kind="outline" icon="plus" onClick={p.onAnother}>
            Add another
          </Button>
          <Button onClick={() => setCustom((x) => !x)}>{custom ? 'Hide' : 'Customize'} (for engineers)</Button>
          <span className="ml-auto" />
          <button onClick={() => setPhase(phase === 'trouble' ? 'waiting' : 'trouble')} className="text-[11.5px] text-ink-400 underline decoration-dotted hover:text-ink-200">
            Preview: {phase === 'trouble' ? 'back to normal' : 'what if it does not connect?'}
          </button>
        </div>
        {custom && (
          <div className="mt-3 rounded-lg border border-ink-700 bg-ink-850 p-3 text-[12.5px]">
            <div className="font-medium text-ink-100">Made for you, each one editable on today’s pages</div>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-ink-300">
              {p.recipe.makes.map((m) => (
                <li key={m}>{m}</li>
              ))}
              <li>3D look and card: Atlas › Twin types › Show in Vision</li>
            </ul>
          </div>
        )}
      </div>

      <aside>
        <div className="text-[10.5px] uppercase tracking-[0.12em] text-ink-400">Its card in Vision</div>
        <div className={`mt-2 rounded-xl border p-3 transition ${phase === 'live' ? 'border-ink-600 bg-ink-900' : 'border-ink-800 bg-ink-900 opacity-60'}`}>
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-amber/15 text-amber">
              <Icon name={p.recipe.icon} className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0">
              <div className="font-mono text-[10.5px] text-ink-400">{p.id}</div>
              <div className="truncate text-[13.5px] font-semibold text-ink-100">{p.name}</div>
            </div>
            <span className={`ml-auto h-2.5 w-2.5 rounded-full ${phase === 'live' ? 'bg-ok' : phase === 'trouble' ? 'bg-warn' : 'bg-ink-500'}`} />
          </div>
          <dl className="mt-3 space-y-1.5">
            {p.recipe.values.map((v) => (
              <div key={v.label} className="flex items-baseline border-b border-ink-800 pb-1.5 text-[12.5px] last:border-0">
                <dt className="text-ink-400">{v.label}</dt>
                <dd className="ml-auto font-mono text-ink-100 tabular-nums">
                  {phase === 'live' ? fmt(v) : '–'}
                  {v.unit && phase === 'live' && <span className="ml-1 text-[11px] text-ink-400">{v.unit}</span>}
                </dd>
              </div>
            ))}
          </dl>
        </div>
        <p className="mt-2 text-[11px] text-ink-500">Simulated values: this is a preview.</p>
      </aside>
    </div>
  );
}

// ── small parts

function Made({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-lg border border-ink-700 p-3">
      <div className="text-[12px] font-medium text-ink-200">{title}</div>
      <div className="mt-0.5 text-[12px] leading-relaxed text-ink-400">{body}</div>
    </div>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="mt-4 flex gap-2 rounded-lg bg-ink-850 px-3 py-2 text-[12px] leading-relaxed text-ink-300"><Icon name="eye" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-400" />{children}</p>;
}

function Engineers({ recipe }: { recipe: Recipe }) {
  return (
    <details className="mt-6 text-[12px] text-ink-400">
      <summary className="cursor-pointer hover:text-ink-200">For engineers: what this sets up</summary>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
        {recipe.makes.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>
    </details>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={() => {
        void navigator.clipboard?.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1200);
      }}
      className="rounded border border-ink-700 px-1.5 py-0.5 text-[11px] text-ink-300 hover:text-ink-100"
    >
      {done ? 'Copied' : 'Copy'}
    </button>
  );
}

function Copyable({ text }: { text: string }) {
  return (
    <div className="mt-3 flex items-center gap-2 rounded-lg border border-ink-700 bg-ink-950 px-3 py-2.5">
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[12.5px] text-ink-100">{text}</code>
      <CopyButton text={text} />
    </div>
  );
}
