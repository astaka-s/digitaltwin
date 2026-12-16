import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ConnectionTest, Envelope } from '@platform/contracts';
import { Icon } from '@platform/ui';
import { previewPipeline } from '@platform/runtime';
import { applyTrackerKit, LEGACY_TRACKER_SOURCE, trackerKitBlocked, trackerMapping, trackerRules, trackerSource, TRACKER_EXAMPLE, TRACKER_FIELDS, TRACKER_SOURCE, TRACKER_TOPIC, type TrackerKitOptions } from '@platform/connectors';
import { Button, sampleText } from '../components/common';
import { SchemaForm } from '../components/SchemaForm';
import { consoleUrl, StagePills } from '../components/Journey';
import { check } from '../lib/check';
import { VOCABULARY, vehicleTypes } from '../lib/industry';
import { discoverSource, manifestOf, testSource } from '../lib/sources';
import { isLive, useStudio, useWorking } from '../state/studio';

/**
 * Guide: a GPS tracker with engine data (OBD-II / J1939) in a vehicle, from
 * installing the tracker to watching the vehicle move in the twin. Each step
 * says in plain words what it does; nothing changes until "Add and publish".
 */

const STEPS = [
  { id: 'start', label: 'Before you start' },
  { id: 'connect', label: 'Connect the tracker' },
  { id: 'vehicle', label: 'Which vehicle' },
  { id: 'values', label: 'What the values mean' },
  { id: 'alerts', label: 'Alerts' },
  { id: 'publish', label: 'Check and publish' },
  { id: 'live', label: 'Watch it live' },
] as const;
type StepId = (typeof STEPS)[number]['id'];

const pad = (n: number) => String(n).padStart(2, '0');

/** The id prefix of a vehicle type: from the ids it has (DT-05 → DT), the industry's habit, else the initials of its label (Forklift → FO). */
function prefixOf(type: string, ids: string[] | undefined, label?: string): string {
  if (VOCABULARY.idPrefixes[type]) return VOCABULARY.idPrefixes[type];
  const seen = ids?.map((x) => /^([A-Za-z]+)-\d+$/.exec(x)?.[1]).find(Boolean);
  if (seen) return seen.toUpperCase();
  const words = (label ?? type).split(/[\s-]+/).filter(Boolean);
  return (words.length > 1 ? words.map((w) => w[0]).join('').slice(0, 3) : words[0]?.slice(0, 2) ?? 'VH').toUpperCase();
}

export function TrackerWizard({ onClose }: { onClose: () => void }) {
  const working = useWorking();
  const edit = useStudio((s) => s.edit);
  const publish = useStudio((s) => s.publish);
  const notify = useStudio((s) => s.notify);
  const report = useStudio((s) => s.report);
  const existing = working.sources.some((s) => s.id === TRACKER_SOURCE || s.id === LEGACY_TRACKER_SOURCE);
  const [step, setStep] = useState<StepId>('start');
  const [published, setPublished] = useState<number | null>(null);
  const [samples, setSamples] = useState<Envelope[]>([]);
  const vehicles = vehicleTypes(working);
  // The next free id after the vehicles the running twin has (DT-37 when DT-01…DT-36 exist).
  const next = (type: string) => {
    const pre = prefixOf(type, report?.ids?.[type], working.objectTypes.find((t) => t.id === type)?.label);
    const taken = new Set(Object.values(report?.ids ?? {}).flat());
    const nums = [...taken].filter((x) => x.startsWith(`${pre}-`)).map((x) => Number(x.slice(pre.length + 1)) || 0);
    // Without a running twin the ids are unknown: start well past the demo fleet.
    let n = nums.length ? Math.max(...nums) + 1 : 41;
    while (taken.has(`${pre}-${pad(n)}`)) n++;
    return `${pre}-${pad(n)}`;
  };
  // Demo: the simulated vehicle of that type the demo tracker drives behind (the fifth, or the first there is).
  // Without a running twin, the fifth by the industry's id habit (DT-05); with neither, a loop round the site.
  const followOf = (type: string) => {
    const ids = report?.ids?.[type] ?? [];
    const pre = VOCABULARY.idPrefixes[type];
    return ids[4] ?? ids[0] ?? (pre ? `${pre}-05` : '');
  };
  // Opened from search for one kind of vehicle: start with it (else the first road vehicle, else the first vehicle type).
  const [startType] = useState(() => {
    const t = useStudio.getState().seed?.objectType;
    useStudio.setState({ seed: null });
    return vehicles.find((v) => v.id === t)?.id ?? vehicles.find((v) => VOCABULARY.obdTypes.includes(v.id))?.id ?? vehicles[0]?.id ?? '';
  });
  const [opts, setOpts] = useState<TrackerKitOptions>({
    feed: 'demo',
    settings: {},
    objectType: startType,
    devices: [{ imei: '352094081234567', vehicleId: next(startType), follow: followOf(startType) }],
    speedLimitKmh: 40,
    rules: Object.fromEntries(trackerRules(40).map((r) => [r.id, true])),
  });
  const set = (p: Partial<TrackerKitOptions>) => setOpts((o) => ({ ...o, ...p }));
  const i = STEPS.findIndex((s) => s.id === step);
  const blocked = trackerKitBlocked(working, opts);
  const preview = useMemo(() => applyTrackerKit(working, opts), [working, opts]);
  const problems = useMemo(() => check(preview.def).filter((x) => x.level === 'error'), [preview]);
  const first = opts.devices[0];

  const addAndPublish = () => {
    edit((d) => Object.assign(d, applyTrackerKit(d, opts).def));
    const v = publish(`GPS tracker in ${opts.devices.map((d) => d.vehicleId).join(', ')}`);
    setPublished(v.version);
    notify(`Version ${v.version} is live: ${first.vehicleId} appears in the twin once its tracker reports.`);
    setStep('live');
  };

  const canNext: Partial<Record<StepId, string | null>> = {
    connect: samples.length ? null : 'Test the connection first, to see a message from the tracker.',
    vehicle: opts.devices.some((d) => !d.vehicleId.trim() || !d.imei.trim())
      ? 'Give the vehicle an id and its tracker IMEI.'
      : opts.feed === 'demo' && opts.devices.some((d) => Object.values(report?.ids ?? {}).some((l) => l.includes(d.vehicleId.trim())))
        ? 'Choose a new vehicle id for the demo tracker.'
        : null,
  };
  const why = canNext[step];

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink-950/70 pt-[4vh] backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label="Connect a vehicle GPS tracker" className="panel flex h-[88vh] w-[1000px] max-w-[96vw] flex-col rounded-xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-3 border-b border-ink-700 px-4 py-3">
          <div className="grid h-8 w-8 place-items-center rounded-md bg-amber/15 text-amber">
            <Icon name="truck" className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-[14px] font-semibold">Connect a vehicle GPS tracker</h2>
            <p className="text-[11.5px] text-ink-400">A tracker on the vehicle’s diagnostics port sends where the vehicle is and how its engine is doing. At the end, the vehicle moves in the twin with its engine values and alerts.</p>
          </div>
          <button onClick={onClose} className="ml-auto self-start text-ink-400 hover:text-ink-100" aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="grid min-h-0 flex-1 grid-cols-[200px_1fr]">
          <nav className="border-r border-ink-800 p-2" aria-label="Steps">
            <ol className="space-y-0.5">
              {STEPS.map((s, n) => {
                const done = published !== null ? s.id !== 'live' : n < i;
                const reachable = published !== null ? s.id === 'live' : n <= i;
                return (
                  <li key={s.id}>
                    <button
                      onClick={() => reachable && setStep(s.id)}
                      disabled={!reachable}
                      aria-current={s.id === step ? 'step' : undefined}
                      className={`flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[12.5px] transition ${s.id === step ? 'bg-ink-800 text-ink-100' : 'text-ink-300 hover:bg-ink-850 disabled:opacity-40'}`}
                    >
                      <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[10.5px] ${done ? 'border-ok/50 bg-ok/15 text-ok' : s.id === step ? 'border-amber text-amber' : 'border-ink-600 text-ink-500'}`}>
                        {done ? <Icon name="check" className="h-3 w-3" /> : n + 1}
                      </span>
                      {s.label}
                    </button>
                  </li>
                );
              })}
            </ol>
            <p className="mt-3 px-2.5 text-[11px] leading-relaxed text-ink-400">Nothing changes until step 6. You can close this and come back: it opens from Guides at the bottom left.</p>
          </nav>
          <div className="min-h-0 overflow-y-auto p-5 scroll-thin">
            {step === 'start' && <StartStep />}
            {step === 'connect' && <ConnectStep opts={opts} set={set} samples={samples} setSamples={setSamples} />}
            {step === 'vehicle' && <VehicleStep opts={opts} set={set} vehicles={vehicles} next={next} followOf={followOf} samples={samples} />}
            {step === 'values' && <ValuesStep opts={opts} set={set} samples={samples} />}
            {step === 'alerts' && <AlertsStep opts={opts} set={set} />}
            {step === 'publish' && (
              <section>
                <H title="Check and publish" sub="This is everything the guide adds. Publishing starts it in every open twin." />
                <ul className="mb-4 space-y-1.5">
                  {preview.changes.map((c) => (
                    <li key={c} className="flex items-start gap-2 text-[12.5px]">
                      <Icon name="plus" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok" />
                      {c}
                    </li>
                  ))}
                </ul>
                {blocked && <Note tone="alarm">{blocked}</Note>}
                {problems.length > 0 && <Note tone="alarm">Can’t publish yet: {problems.slice(0, 3).map((p) => p.message).join(' · ')}</Note>}
                {existing && <Note tone="info">A tracker source is already set up; this replaces it with the trackers above.</Note>}
                <p className="text-[12px] text-ink-400">Everything stays editable afterwards: the source under Source, the mapping under Atlas, the alerts under Intelligence.</p>
              </section>
            )}
            {step === 'live' && <LiveStep version={published} vehicleId={first.vehicleId} onClose={onClose} />}
          </div>
        </div>
        <footer className="flex items-center gap-2 border-t border-ink-700 px-4 py-3">
          {step !== 'live' && i > 0 && (
            <Button kind="outline" onClick={() => setStep(STEPS[i - 1].id)}>
              Back
            </Button>
          )}
          <span className="ml-auto text-[11.5px] text-ink-400">{step === 'live' ? '' : (why ?? `Step ${i + 1} of ${STEPS.length}`)}</span>
          {step === 'publish' ? (
            <Button kind="primary" icon="check" disabled={!!blocked || problems.length > 0} onClick={addAndPublish}>
              Add and publish
            </Button>
          ) : step === 'live' ? (
            <Button kind="primary" onClick={onClose}>
              Done
            </Button>
          ) : (
            <Button kind="primary" disabled={!!why} onClick={() => setStep(STEPS[i + 1].id)}>
              Next: {STEPS[i + 1].label}
            </Button>
          )}
        </footer>
      </div>
    </div>
  );
}

function H({ title, sub }: { title: string; sub?: ReactNode }) {
  return (
    <div className="mb-4">
      <h3 className="text-[15px] font-semibold">{title}</h3>
      {sub && <p className="mt-1 max-w-[680px] text-[12.5px] leading-relaxed text-ink-300">{sub}</p>}
    </div>
  );
}

function Note({ tone, children }: { tone: 'alarm' | 'warn' | 'info'; children: ReactNode }) {
  const c = tone === 'alarm' ? 'border-alarm/35 bg-alarm/5' : tone === 'warn' ? 'border-warn/35 bg-warn/5' : 'border-cctv/30 bg-cctv/5';
  return <div className={`mb-3 rounded-lg border px-3 py-2 text-[12px] leading-relaxed ${c}`}>{children}</div>;
}

type StepProps = { opts: TrackerKitOptions; set: (p: Partial<TrackerKitOptions>) => void };

function StartStep() {
  const items: [string, string][] = [
    ['Fit the tracker in the cab', 'Plug it into the diagnostics port: OBD-II (under the dashboard) on cars and road vehicles, or the 9-pin J1939 connector on heavy vehicles, with the cable the vendor supplies. Put the GPS antenna where it sees the sky.'],
    ['Give it mobile data', 'A SIM card with a data plan, or the site’s private LTE. The tracker sends a small message every few seconds.'],
    ['Tell it where to send', 'In the tracker’s settings (or the vendor’s web portal), send JSON messages to your MQTT broker on a topic like trackers/<IMEI>/telemetry. Many vendors’ platforms can forward to MQTT too.'],
    ['Note its IMEI', 'The 15-digit number on the tracker’s label. It tells the twin which vehicle the messages are about.'],
  ];
  return (
    <section>
      <H title="Before you start" sub="These steps happen at the vehicle and in the tracker’s own settings. If you don’t have a tracker yet, skip them: the next step offers a demo tracker that behaves like a real one." />
      <ol className="mb-5 space-y-2.5">
        {items.map(([t, d], n) => (
          <li key={t} className="flex gap-3 rounded-lg border border-ink-700 px-3 py-2.5">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink-700 text-[11px] font-semibold">{n + 1}</span>
            <div>
              <div className="text-[13px] font-medium">{t}</div>
              <div className="mt-0.5 text-[12px] leading-relaxed text-ink-300">{d}</div>
            </div>
          </li>
        ))}
      </ol>
      <div className="rounded-lg border border-ink-700 bg-ink-900/50 p-3">
        <div className="mb-1.5 text-[12px] font-medium">What you’ll have at the end</div>
        <ul className="space-y-1 text-[12px] text-ink-300">
          <li>• The vehicle moving on the 3D site, where its GPS says it is.</li>
          <li>• Its card with speed, fuel, coolant, engine speed and load, and fault codes.</li>
          <li>• Alerts for speeding, overheating, engine faults and low fuel.</li>
        </ul>
      </div>
    </section>
  );
}

function ConnectStep({ opts, set, samples, setSamples }: StepProps & { samples: Envelope[]; setSamples: (s: Envelope[]) => void }) {
  const crs = useWorking().site?.crs;
  const src = trackerSource(opts, crs);
  const m = manifestOf('mqtt');
  const [test, setTest] = useState<ConnectionTest | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    setTest(null);
    const t = await testSource(src.connector, src.settings);
    setTest(t);
    if (t.ok) {
      const d = await discoverSource(src.connector, src.settings).catch(() => null);
      const got = d?.samples ?? [];
      setSamples(got);
      if (!got.length) setTest({ ok: false, message: opts.feed === 'mqtt' ? 'Connected, but no tracker message arrived in 6 s. Is the tracker switched on and sending to this topic?' : 'No message.' });
    }
    setBusy(false);
  };
  const sample = samples[0]?.data ?? null;
  const feeds = [
    { id: 'demo' as const, label: 'Demo tracker', sub: 'Try it now: a simulated tracker in a vehicle driving the site’s roads, with real-looking engine data and an overheat now and then.' },
    { id: 'mqtt' as const, label: 'My tracker (MQTT)', sub: 'Your tracker, or its vendor’s platform, publishes to an MQTT broker. You need the broker address and a login.' },
  ];
  return (
    <section>
      <H title="Connect the tracker" sub="Choose where the messages come from, then test. You’ll see a real message before going on." />
      <div className="mb-4 grid grid-cols-2 gap-2">
        {feeds.map((f) => (
          <button
            key={f.id}
            onClick={() => (set({ feed: f.id, settings: f.id === 'mqtt' ? { topics: TRACKER_TOPIC } : {} }), setSamples([]), setTest(null))}
            aria-pressed={opts.feed === f.id}
            className={`rounded-lg border px-3 py-2.5 text-left transition ${opts.feed === f.id ? 'border-amber/60 bg-amber/[0.07]' : 'border-ink-700 hover:border-ink-500'}`}
          >
            <div className="text-[13px] font-medium">{f.label}</div>
            <div className="mt-0.5 text-[12px] leading-snug text-ink-400">{f.sub}</div>
          </button>
        ))}
      </div>
      {opts.feed === 'mqtt' && m && (
        <div className="mb-3 max-w-xl">
          <SchemaForm manifest={m} value={{ ...src.settings }} onChange={(v) => set({ settings: v })} secretPrefix={TRACKER_SOURCE} />
          <p className="mt-1 text-[11.5px] text-ink-400">The broker must accept WebSocket connections (wss://). A broker inside the site network is reached through a site agent: set that up under Source › Site agents (all options).</p>
        </div>
      )}
      <div className="mb-4 flex items-center gap-3">
        <Button kind="primary" icon="bolt" onClick={run} disabled={busy}>
          {busy ? (opts.feed === 'mqtt' ? 'Listening for 6 s…' : 'Testing…') : 'Test the connection'}
        </Button>
        {test && (
          <span className={`text-[12.5px] ${test.ok && samples.length ? 'text-ok' : 'text-alarm'}`}>
            <Icon name={test.ok && samples.length ? 'check' : 'warning'} className="mr-1 inline h-3.5 w-3.5" />
            {test.ok && samples.length ? `Connected. A message from tracker ${String((sample as { ident?: unknown })?.ident ?? '')} arrived.` : test.message}
          </span>
        )}
      </div>
      <div className="rounded-lg border border-ink-700">
        <div className="border-b border-ink-700 px-3 py-2 text-[11.5px] text-ink-400">{sample ? 'The message the tracker sent' : 'What a tracker message looks like'}</div>
        <pre className="max-h-[320px] overflow-auto bg-ink-950/60 p-3 font-mono text-[11.5px] leading-relaxed text-ink-200 scroll-thin">{JSON.stringify(sample ?? TRACKER_EXAMPLE, null, 2)}</pre>
      </div>
    </section>
  );
}

function VehicleStep({ opts, set, vehicles, next, followOf, samples }: StepProps & { vehicles: { id: string; label: string; description?: string }[]; next: (t: string) => string; followOf: (t: string) => string; samples: Envelope[] }) {
  const d = opts.devices[0];
  const ident = String((samples[0]?.data as { ident?: unknown } | undefined)?.ident ?? '');
  useEffect(() => {
    if (ident && (!d.imei || d.imei === '352094081234567')) put({ imei: ident });
  }, [ident]);
  const put = (p: Partial<typeof d>) => set({ devices: [{ ...d, ...p }] });
  const report = useStudio((s) => s.report);
  const taken = Object.values(report?.ids ?? {}).some((l) => l.includes(d.vehicleId.trim()));
  const field = 'field max-w-[320px]';
  return (
    <section>
      <H title="Which vehicle is the tracker in?" sub="The twin keeps one object per vehicle. Messages from this tracker (matched by its IMEI) update that vehicle." />
      <div className="mb-4">
        <div className="mb-1.5 text-[12px] text-ink-300">Kind of vehicle</div>
        <div className="flex gap-2">
          {vehicles.map((t) => (
            <button
              key={t.id}
              onClick={() => set({ objectType: t.id, devices: [{ ...d, vehicleId: next(t.id), follow: followOf(t.id) }] })}
              aria-pressed={opts.objectType === t.id}
              className={`rounded-lg border px-3 py-2 text-[12.5px] ${opts.objectType === t.id ? 'border-amber/60 bg-amber/[0.07]' : 'border-ink-700 hover:border-ink-500'}`}
            >
              {t.label}
              <span className="ml-1.5 text-[11px] text-ink-400">{VOCABULARY.obdTypes.includes(t.id) ? 'OBD-II' : 'J1939'}</span>
            </button>
          ))}
        </div>
      </div>
      <label className="mb-3 block">
        <span className="mb-1 block text-[12px] text-ink-300">Vehicle id in the twin</span>
        <input className={field} value={d.vehicleId} onChange={(e) => put({ vehicleId: e.target.value.toUpperCase() })} aria-label="Vehicle id" />
        <span className="mt-1 block text-[11.5px] text-ink-400">A new id adds a new vehicle. The id of a vehicle already in the twin adds the tracker to it{opts.feed === 'demo' ? ' (for the demo, keep a new id: the simulated vehicles already move by themselves)' : ''}.</span>
      </label>
      <label className="mb-3 block">
        <span className="mb-1 block text-[12px] text-ink-300">Tracker IMEI</span>
        <input className={`${field} font-mono`} value={d.imei} onChange={(e) => put({ imei: e.target.value.trim() })} aria-label="Tracker IMEI" />
        <span className="mt-1 block text-[11.5px] text-ink-400">{ident ? `The test message came from ${ident}.` : 'The 15 digits on the tracker’s label.'}</span>
      </label>
      {taken && (
        <Note tone={opts.feed === 'demo' ? 'warn' : 'info'}>
          {d.vehicleId} is already in the twin
          {opts.feed === 'demo' ? ': it is one of the simulated vehicles, and the simulator and the demo tracker would both move it. Use a new id, such as ' : '. The tracker will update that vehicle. For a new vehicle, use a new id, such as '}
          <button className="font-mono text-cctv hover:underline" onClick={() => put({ vehicleId: next(opts.objectType) })}>
            {next(opts.objectType)}
          </button>
          .
        </Note>
      )}
      {opts.feed === 'demo' && (
        <Note tone="info">
          The demo tracker drives the route of {d.follow || 'a loop round the site'}, 40 s behind it, so {d.vehicleId || 'the new vehicle'} uses the site’s real roads.
        </Note>
      )}
    </section>
  );
}

function ValuesStep({ opts, set, samples }: StepProps & { samples: Envelope[] }) {
  const def = useWorking();
  const type = def.objectTypes.find((t) => t.id === opts.objectType);
  const withProps = applyTrackerKit(def, opts).def.objectTypes.find((t) => t.id === opts.objectType);
  const result = useMemo(() => (samples.length ? previewPipeline(trackerMapping(opts), withProps, samples.slice(0, 1), undefined, def.site?.crs).results[0] : undefined), [opts, samples, def, withProps]);
  const label = (prop: string) => withProps?.properties.find((p) => p.id === prop);
  const groups = ['Location', 'Engine', 'Tracker'] as const;
  const skip = opts.skip ?? {};
  return (
    <section>
      <H title="What the values mean" sub={<>Each value in the tracker’s message goes to a property of the {type?.label.toLowerCase() ?? 'vehicle'}. These are matched for you; untick any you don’t want. The GPS position is turned into a place on the 3D site using the site’s coordinates.</>} />
      {groups.map((g) => (
        <div key={g} className="mb-4">
          <div className="mb-1.5 text-[11px] uppercase tracking-[0.12em] text-ink-400">{g}</div>
          <table className="w-full text-[12px]">
            <tbody>
              {TRACKER_FIELDS.filter((x) => x.group === g).map((x) => {
                const p = label(x.property);
                const on = skip[x.path] !== false;
                const v = result?.props[x.property];
                return (
                  <tr key={x.path} className={`border-b border-ink-800/80 ${on ? '' : 'opacity-45'}`}>
                    <td className="w-7 py-1.5">
                      <input type="checkbox" checked={on} disabled={x.property === 'position'} onChange={(e) => set({ skip: { ...skip, [x.path]: e.target.checked ? true : false } })} className="accent-amber" aria-label={`Use ${x.label}`} />
                    </td>
                    <td className="w-[210px]">{x.label}</td>
                    <td className="w-[230px] font-mono text-[11px] text-ink-400">
                      {x.via ? <span className="font-sans text-ink-400">{x.via}</span> : x.path}
                    </td>
                    <td className="tabular text-right font-mono text-[11.5px] text-ink-100">
                      {v === undefined ? <span className="text-ink-500">—</span> : `${sampleText(v)}${p?.unit ? ` ${p.unit}` : ''}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
      <p className="text-[11.5px] text-ink-400">Checks on the way in: messages from unknown trackers are ignored, a fix of 0, 0 (no GPS) keeps the last good position, and a coolant reading of 255 (no reading) is left out.</p>
    </section>
  );
}

function AlertsStep({ opts, set }: StepProps) {
  const rules = trackerRules(opts.speedLimitKmh);
  return (
    <section>
      <H title="When should the twin raise an alert?" sub="Alerts appear in the twin’s alert list and on the vehicle. Each one closes by itself when the problem ends." />
      <div className="space-y-2">
        {rules.map((r) => (
          <label key={r.id} className="flex cursor-pointer items-start gap-3 rounded-lg border border-ink-700 px-3 py-2.5">
            <input type="checkbox" checked={opts.rules[r.id] !== false} onChange={(e) => set({ rules: { ...opts.rules, [r.id]: e.target.checked } })} className="mt-1 accent-amber" />
            <div className="flex-1">
              <div className="flex items-center gap-2 text-[13px] font-medium">
                {r.label}
                <span className={`rounded px-1.5 text-[10.5px] ${r.severity === 'critical' ? 'bg-alarm/15 text-alarm' : r.severity === 'warning' ? 'bg-warn/15 text-warn' : 'bg-ink-700 text-ink-300'}`}>{r.severity}</span>
              </div>
              <div className="mt-0.5 text-[12px] text-ink-300">{r.blurb}</div>
              {r.id === 'trk-overspeed' && (
                <div className="mt-1.5 flex items-center gap-2 text-[12px]" onClick={(e) => e.preventDefault()}>
                  Speed limit
                  <input type="number" min={5} max={120} value={opts.speedLimitKmh} onChange={(e) => set({ speedLimitKmh: Math.max(5, Math.min(120, Number(e.target.value) || 40)) })} className="field w-20 text-right" aria-label="Speed limit" />
                  km/h
                </div>
              )}
            </div>
          </label>
        ))}
      </div>
    </section>
  );
}

function LiveStep({ version, vehicleId, onClose }: { version: number | null; vehicleId: string; onClose: () => void }) {
  const report = useStudio((s) => s.report);
  const pub = useStudio((s) => s.published);
  const live = isLive(report);
  const src = pub.definition.sources.find((s) => s.id === TRACKER_SOURCE);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  if (!src) return <H title="Not published yet" sub="Go back to step 6 to publish." />;
  const running = live && report!.definitionVersion === pub.version;
  const st = report?.pipelines?.[`${TRACKER_SOURCE}-telemetry`];
  const rules = Object.entries(report?.rules ?? {}).filter(([id]) => id.startsWith('trk-'));
  const opened = rules.reduce((n, [, s]) => n + s.opened, 0);
  const checks = [
    { ok: running, label: 'The twin runs this version', note: running ? `v${pub.version}` : live ? `loading v${pub.version}…` : 'Open the twin: the tracker connects there' },
    { ok: !!st && st.in > 0, label: 'Tracker messages arrive', note: st ? `${st.in.toLocaleString()} received` : 'waiting for the first message' },
    { ok: !!st && st.written > 0, label: `${vehicleId} is updated`, note: st ? `${st.written.toLocaleString()} updates${st.dropped ? ` · ${st.dropped} ignored (unknown tracker)` : ''}` : '—' },
    { ok: rules.length > 0, label: 'Alerts are watching', note: rules.length ? `${rules.length} rules${opened ? ` · ${opened} raised so far` : ''}` : '—' },
  ];
  return (
    <section>
      <H title={version ? `Done: version ${version} is published` : 'Tracker'} sub="These checks follow the running twin, every second." />
      <div className="mb-4">
        <StagePills src={src} />
      </div>
      <ul className="mb-5 divide-y divide-ink-800 rounded-lg border border-ink-700">
        {checks.map((c) => (
          <li key={c.label} className="flex items-center gap-3 px-3 py-2.5 text-[12.5px]">
            <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${c.ok ? 'border-ok/50 bg-ok/15 text-ok' : 'border-ink-600 text-ink-500'}`}>{c.ok ? <Icon name="check" className="h-3 w-3" /> : <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink-500" />}</span>
            <span className="w-[220px] shrink-0">{c.label}</span>
            <span className="min-w-0 truncate text-[11.5px] text-ink-400">{c.note}</span>
          </li>
        ))}
      </ul>
      <a href={consoleUrl(vehicleId)} target="twin-console" className="inline-flex items-center gap-1.5 rounded-md bg-amber px-4 py-2 text-[13px] font-medium text-ink-950 hover:bg-amber/90">
        See {vehicleId} in the twin <Icon name="external" className="h-3.5 w-3.5" />
      </a>
      <button onClick={() => (onClose(), useStudio.getState().openObject(vehicleId))} className="ml-2 inline-flex items-center gap-1.5 rounded-md border border-ink-600 px-4 py-2 text-[13px] text-ink-200 hover:border-ink-500">
        <Icon name="cube" className="h-3.5 w-3.5" /> Find it in Studio: Atlas › Objects
      </button>
      <p className="mt-3 max-w-[640px] text-[12px] leading-relaxed text-ink-400">
        The twin flies to the vehicle and opens its card: speed, fuel, coolant, engine speed and load, fault codes and its tracker. If it isn’t there yet, give it a few seconds: the first position arrives with the first message.
      </p>
    </section>
  );
}
