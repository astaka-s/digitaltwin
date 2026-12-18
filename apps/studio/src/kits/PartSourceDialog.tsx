import { useMemo, useState, type ReactNode } from 'react';
import type { ConnectionTest, ConnectorManifest, PackageDef } from '@platform/contracts';
import { Icon } from '@platform/ui';
import { applyPowerKit, poweredPoles, powerKitBlocked, powerSource, POWER_PROFILES, POWER_RULES, POWER_SOURCE_PREFIX, type PowerKitOptions, type PowerProfile } from '@platform/connectors';
import { applyRouterKit, routerKitBlocked, routerReadiness, routerTypes, ROUTER_MAP, ROUTER_PROPERTIES, ROUTER_RULES, ROUTER_SOURCE, ROUTER_TYPE, teltonikaManifest, type RouterKitOptions } from '@platform/connectors';
import { aempKitBlocked, aempManifest, aempReadiness, defaultMachineTypes, AEMP_MAP, AEMP_PROPERTIES, AEMP_RULES, AEMP_SOURCE, applyAempKit, machineTypes, type AempKitOptions } from '@platform/connectors';
import { Button, Chip } from '../components/common';
import { SchemaForm } from '../components/SchemaForm';
import { check } from '../lib/check';
import { defaults, testSource } from '../lib/sources';
import { useStudio, useWorking } from '../state/studio';

/**
 * Sources for machines and their parts, each set up in three steps: connect
 * (through a site agent, tested from here), what it fills, review and add.
 * One shell; each kind brings its own middle step and what it adds.
 */

export type PartSourceKind = 'maker-cloud' | 'router-health' | 'pole-power';

interface Base {
  settings: Record<string, unknown>;
  agentId?: string;
}

interface Spec<O extends Base> {
  icon: string;
  title: string;
  sub: string;
  manifest: ConnectorManifest;
  sourceId: string;
  middle: string;
  initial: (def: PackageDef) => O;
  apply: (def: PackageDef, o: O) => { def: PackageDef; changes: string[] };
  blocked: (def: PackageDef, o: O) => string | null;
  Middle: (p: { def: PackageDef; opts: O; set: (p: Partial<O>) => void; goAsset: (type: string, id?: string) => void }) => ReactNode;
  publishNote: string;
  help: ReactNode;
  /** Can run in this browser too (no agent needed). */
  browserOk?: boolean;
  /** What the Connect step alone needs (the rest comes later). */
  connectBlocked: (def: PackageDef, o: O) => string | null;
  /** Its own connection fields, in place of the connector's settings form and test. */
  Connect?: (p: { def: PackageDef; opts: O; set: (p: Partial<O>) => void }) => ReactNode;
}

const Toggle = ({ on, set, children, sub }: { on: boolean; set: (v: boolean) => void; children: ReactNode; sub?: string }) => (
  <label className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 hover:bg-ink-850">
    <input type="checkbox" className="mt-0.5" checked={on} onChange={(e) => set(e.target.checked)} />
    <span>
      <span className="block text-[12.5px] text-ink-100">{children}</span>
      {sub && <span className="block text-[11.5px] text-ink-400">{sub}</span>}
    </span>
  </label>
);

const H = ({ children, sub }: { children: ReactNode; sub?: ReactNode }) => (
  <div className="mb-2 mt-4 first:mt-0">
    <h3 className="text-[13px] font-semibold text-ink-100">{children}</h3>
    {sub && <p className="mt-0.5 text-[12px] leading-relaxed text-ink-400">{sub}</p>}
  </div>
);

// ───────────────────────── machine maker's cloud ─────────────────────────

const makerSpec: Spec<AempKitOptions> = {
  icon: 'gauge',
  title: 'Machine maker’s cloud',
  sub: 'Engine hours, fuel, DEF and loads from Komatsu KOMTRAX, Caterpillar VisionLink and other makers over ISO 15143-3 (AEMP 2.0).',
  manifest: aempManifest,
  sourceId: AEMP_SOURCE,
  middle: 'Machines',
  initial: (def) => {
    const had = def.sources.find((s) => s.id === AEMP_SOURCE);
    const types = machineTypes(def).filter((t) => t.interfaces?.includes('oem-telematics')).map((t) => t.id);
    return {
      // The secret lives on the agent: referenced from the start.
      settings: had?.settings ?? { ...defaults(aempManifest), clientSecret: { secret: `${AEMP_SOURCE}.clientSecret` } },
      agentId: had?.agentId ?? def.agents?.[0]?.id,
      types: types.length ? types : defaultMachineTypes(def),
      usePosition: !!def.mappings.find((m) => m.id === `${AEMP_SOURCE}-machines`)?.fields.some((f) => f.property === 'position'),
      rules: Object.fromEntries(AEMP_RULES.map((r) => [r.id, def.rules?.find((x) => x.id === r.id)?.enabled ?? true])),
    };
  },
  apply: applyAempKit,
  blocked: aempKitBlocked,
  connectBlocked: (_def, o) => {
    const url = String(o.settings.url ?? '').trim();
    return !url ? 'Enter the API address the maker gave you.' : !/^https?:\/\//i.test(url) ? 'The API address starts with https://' : null;
  },
  publishNote: 'Machine maker’s cloud (ISO 15143-3)',
  help: (
    <>
      Ask the maker’s dealer or portal for <b>API access</b> to your fleet: an API address and an OAuth client (id and secret). Caterpillar: VisionLink › ISO 15143-3 API. Komatsu: KOMTRAX / My Komatsu › AEMP API. The agent at the site reads it over the internet; the secret is kept on the agent, never in the definitions. To try it first, run <span className="font-mono">npm run demo:aemp</span> next to the agent (address http://localhost:8715/15143/-3, token http://localhost:8715/oauth/token, client demo / demo-secret).
    </>
  ),
  Middle: ({ def, opts, set, goAsset }) => {
    const kinds = machineTypes(def);
    const ready = aempReadiness(def, opts.types);
    const match = opts.settings.match === 'serial' ? 'serial number' : 'PIN';
    return (
      <>
        <H sub="These kinds get the maker’s values. Each machine is found by the PIN or serial number on its engine telematics part in the register.">Which machines</H>
        <div className="grid grid-cols-2 gap-x-4">
          {kinds.map((t) => (
            <Toggle key={t.id} on={opts.types.includes(t.id)} set={(v) => set({ types: v ? [...opts.types, t.id] : opts.types.filter((x) => x !== t.id) })}>
              {t.plural}
            </Toggle>
          ))}
        </div>

        <H sub={`Registered machines of these kinds and whether the maker’s reports can find them.`}>In the register</H>
        {ready.ready.length + ready.noIdent.length + ready.noPart.length === 0 ? (
          <p className="rounded-md border border-ink-700 bg-ink-900/60 px-3 py-2 text-[12px] text-ink-300">
            No machine of these kinds is registered yet. Register each one with the <b>Mobile equipment kit</b> (Atlas › Assets › the machine › Register) and write its {match} on the engine telematics part. Reports for machines not in the register are counted and left aside.
          </p>
        ) : (
          <ul className="space-y-1 text-[12px]">
            {ready.ready.length > 0 && (
              <li className="flex items-start gap-2">
                <Icon name="check" className="mt-0.5 h-3.5 w-3.5 text-ok" />
                <span className="text-ink-200">Ready: {ready.ready.join(', ')}</span>
              </li>
            )}
            {ready.noIdent.length > 0 && (
              <li className="flex items-start gap-2">
                <Icon name="warning" className="mt-0.5 h-3.5 w-3.5 text-warn" />
                <span className="text-ink-200">
                  The engine telematics part has no {match} yet:{' '}
                  {ready.noIdent.map((id, i) => (
                    <button key={id} className="text-amber hover:underline" onClick={() => goAsset(def.objects?.find((o) => o.id === id)?.type ?? '', id)}>
                      {id}
                      {i < ready.noIdent.length - 1 ? ', ' : ''}
                    </button>
                  ))}
                </span>
              </li>
            )}
            {ready.noPart.length > 0 && (
              <li className="flex items-start gap-2">
                <Icon name="warning" className="mt-0.5 h-3.5 w-3.5 text-ink-400" />
                <span className="text-ink-300">No engine telematics part (fit the Mobile equipment kit): {ready.noPart.slice(0, 12).join(', ')}{ready.noPart.length > 12 ? ` and ${ready.noPart.length - 12} more` : ''}</span>
              </li>
            )}
          </ul>
        )}

        <H sub="What each report fills on the machine. Readings stay with the machine; the engine telematics part shows whether the maker still reports it.">Values</H>
        <div className="grid grid-cols-2 gap-x-6 gap-y-0.5 text-[12px]">
          {AEMP_MAP.map((m) => {
            const p = AEMP_PROPERTIES.find((x) => x.id === m.property)!;
            return (
              <div key={m.path} className="flex items-baseline gap-2">
                <span className="w-[120px] shrink-0 truncate font-mono text-[11px] text-ink-400">{m.path}</span>
                <span className="text-ink-200">
                  {p.label}
                  {p.unit ? <span className="text-ink-500"> ({p.unit})</span> : null}
                </span>
              </div>
            );
          })}
        </div>
        <Toggle on={opts.usePosition} set={(v) => set({ usePosition: v })} sub="The maker’s position is minutes to hours old. Leave off when a GPS tracker or the fleet system moves the machine.">
          Move the machine in the twin from the maker’s position
        </Toggle>

        <H>Alerts</H>
        {AEMP_RULES.map((r) => (
          <Toggle key={r.id} on={opts.rules[r.id] ?? true} set={(v) => set({ rules: { ...opts.rules, [r.id]: v } })} sub={r.blurb}>
            {r.label}
          </Toggle>
        ))}
      </>
    );
  },
};

// ───────────────────────── router health ─────────────────────────

const routerSpec: Spec<RouterKitOptions> = {
  icon: 'server',
  title: 'Router health',
  sub: 'Online, mobile signal, operator, connection, temperature and uptime of Teltonika routers on machines and poles, through their MQTT publisher.',
  manifest: teltonikaManifest,
  sourceId: ROUTER_SOURCE,
  middle: 'Routers',
  browserOk: true,
  initial: (def) => {
    const had = def.sources.find((s) => s.id === ROUTER_SOURCE);
    return {
      settings: had?.settings ?? defaults(teltonikaManifest),
      agentId: had?.agentId,
      type: def.mappings.find((m) => m.id === `${ROUTER_SOURCE}-routers`)?.objectType ?? routerTypes(def)[0]?.id ?? ROUTER_TYPE,
      rules: Object.fromEntries(ROUTER_RULES.map((r) => [r.id, def.rules?.find((x) => x.id === r.id)?.enabled ?? true])),
    };
  },
  apply: applyRouterKit,
  blocked: routerKitBlocked,
  connectBlocked: (def, o) => {
    const b = routerKitBlocked(def, o);
    return b && /broker|wss|URL/i.test(b) ? b : null;
  },
  publishNote: 'Router health (Teltonika MQTT)',
  help: (
    <>
      On each router: <b>Services › MQTT › Publisher</b> on, pointing at your broker (leave the topic prefix as <span className="font-mono">router</span> or set your own here). The twin asks on <span className="font-mono">&lt;prefix&gt;/get</span> and every router answers with its serial number, so one source covers all of them. In this browser the broker must offer wss://; a broker inside the site network is reached through a site agent. To try it, run <span className="font-mono">npm run demo:routers</span>: it prints a broker URL and prefix with three simulated routers.
    </>
  ),
  Middle: ({ def, opts, set, goAsset }) => {
    const kinds = routerTypes(def);
    const ready = routerReadiness(def, opts.type);
    const t = def.objectTypes.find((x) => x.id === opts.type);
    return (
      <>
        <H sub="Answers go onto the router registered with that serial number. Cameras, tablets and anything else that depends on it then show it as the cause when it goes down.">Which routers</H>
        <label className="flex items-center gap-2 text-[12px] text-ink-300">
          Kind
          <select className="field !w-auto" value={opts.type} onChange={(e) => set({ type: e.target.value })}>
            {kinds.map((k) => (
              <option key={k.id} value={k.id}>
                {k.plural}
              </option>
            ))}
          </select>
        </label>
        <div className="mt-2">
          {ready.ready.length + ready.noSerial.length === 0 ? (
            <p className="rounded-md border border-ink-700 bg-ink-900/60 px-3 py-2 text-[12px] text-ink-300">
              No {t?.label.toLowerCase() ?? 'router'} is registered yet. They come with the <b>Mobile equipment</b> and <b>CCTV pole</b> kits (Atlas › Assets › the machine or pole › Register); write each router’s serial number (on its label, or Status › Overview in its web page). Answers from routers not in the register are left aside.
            </p>
          ) : (
            <ul className="space-y-1 text-[12px]">
              {ready.ready.map((r) => (
                <li key={r.id} className="flex items-center gap-2">
                  <Icon name="check" className="h-3.5 w-3.5 text-ok" />
                  <span className="text-ink-200">
                    {r.id}
                    {r.host ? <span className="text-ink-500"> in {r.host}</span> : null}
                  </span>
                  <span className="font-mono text-[11px] text-ink-400">{r.serial}</span>
                </li>
              ))}
              {ready.noSerial.length > 0 && (
                <li className="flex items-start gap-2">
                  <Icon name="warning" className="mt-0.5 h-3.5 w-3.5 text-warn" />
                  <span className="text-ink-200">
                    No serial number yet:{' '}
                    {ready.noSerial.map((id, i) => (
                      <button key={id} className="text-amber hover:underline" onClick={() => goAsset(opts.type, id)}>
                        {id}
                        {i < ready.noSerial.length - 1 ? ', ' : ''}
                      </button>
                    ))}
                  </span>
                </li>
              )}
            </ul>
          )}
        </div>

        <H sub="What each answer fills on the router.">Values</H>
        <div className="grid grid-cols-2 gap-x-6 gap-y-0.5 text-[12px]">
          {ROUTER_MAP.map((m) => {
            const p = ROUTER_PROPERTIES.find((x) => x.id === m.property)!;
            return (
              <div key={m.path} className="flex items-baseline gap-2">
                <span className="w-[110px] shrink-0 truncate font-mono text-[11px] text-ink-400">{m.path}</span>
                <span className="text-ink-200">
                  {p.label}
                  {p.unit ? <span className="text-ink-500"> ({p.unit})</span> : null}
                </span>
              </div>
            );
          })}
        </div>

        <H>Alerts</H>
        {ROUTER_RULES.map((r) => (
          <Toggle key={r.id} on={opts.rules[r.id] ?? true} set={(v) => set({ rules: { ...opts.rules, [r.id]: v } })} sub={r.blurb}>
            {r.label}
          </Toggle>
        ))}
      </>
    );
  },
};

// ───────────────────────── pole power ─────────────────────────

function PoleRow({ pole, opts, set, goAsset }: { pole: ReturnType<typeof poweredPoles>[number]; opts: PowerKitOptions; set: (p: Partial<PowerKitOptions>) => void; goAsset: (type: string, id?: string) => void }) {
  const [test, setTest] = useState<ConnectionTest | 'running' | null>(null);
  const host = opts.poles.find((p) => p.poleId === pole.id)?.host ?? '';
  const setHost = (h: string) => {
    set({ poles: [...opts.poles.filter((p) => p.poleId !== pole.id), { poleId: pole.id, host: h }] });
    setTest(null);
  };
  const run = async () => {
    setTest('running');
    setTest(await testSource('modbus', powerSource(opts, { poleId: pole.id, host }).settings, opts.agentId));
  };
  const parts = [pole.parts.battery && 'battery', pole.parts.solar && 'solar', pole.parts.inverter && 'inverter'].filter(Boolean).join(', ');
  return (
    <div className="grid grid-cols-[140px_1fr_200px_auto] items-center gap-2 border-b border-ink-800 py-1.5 text-[12px]">
      <button className="truncate text-left text-ink-100 hover:text-amber" onClick={() => goAsset(pole.type, pole.id)} title="Open its asset page">
        {pole.id}
        <span className="block truncate text-[11px] text-ink-500">{parts}</span>
      </button>
      <span className={`truncate text-[11.5px] ${test && test !== 'running' ? (test.ok ? 'text-ok' : 'text-alarm') : 'text-ink-500'}`} role="status">
        {test === 'running' ? 'Reading…' : test ? test.message : host ? '' : 'Not read: no address'}
      </span>
      <input className="field field-sm" placeholder="Router address, e.g. 10.64.12.7" value={host} onChange={(e) => setHost(e.target.value)} aria-label={`Address for ${pole.id}`} />
      <Button kind="outline" disabled={!host.trim() || !opts.agentId || test === 'running'} onClick={run} title={opts.agentId ? 'The agent reads the registers once' : 'Choose a site agent to test'}>
        Test
      </Button>
    </div>
  );
}

const powerSpec: Spec<PowerKitOptions> = {
  icon: 'bolt',
  title: 'Pole power',
  sub: 'Battery charge, voltage and how long it lasts, solar power and inverter output of CCTV poles and trailers, over Modbus TCP through the pole’s router.',
  manifest: { id: 'modbus', label: 'Modbus TCP' } as ConnectorManifest,
  sourceId: POWER_SOURCE_PREFIX,
  middle: 'Poles',
  initial: (def) => {
    const had = def.sources.filter((s) => s.id.startsWith(`${POWER_SOURCE_PREFIX}-`));
    const first = had[0]?.settings;
    const profile: PowerProfile = first && first.unitId !== POWER_PROFILES.victron.unitId ? 'custom' : 'victron';
    return {
      settings: { profile, port: Number(first?.port ?? 502), unitId: Number(first?.unitId ?? POWER_PROFILES[profile].unitId), registers: String(first?.registers ?? POWER_PROFILES[profile].registers), pollSeconds: Number(first?.pollSeconds ?? 10) },
      agentId: had[0]?.agentId ?? def.agents?.[0]?.id,
      poles: poweredPoles(def).map((p) => ({ poleId: p.id, host: String(had.find((s) => s.settings.subject === p.id)?.settings.host ?? '') })),
      rules: Object.fromEntries(POWER_RULES.map((r) => [r.id, def.rules?.find((x) => x.id === r.id)?.enabled ?? true])),
    };
  },
  apply: applyPowerKit,
  blocked: powerKitBlocked,
  connectBlocked: (def, o) => {
    const b = powerKitBlocked(def, o);
    return b && /register map/i.test(b) ? b : null;
  },
  publishNote: 'Pole power over Modbus',
  help: (
    <>
      Each pole’s power controller answers Modbus TCP through the pole’s router: a Victron GX on the router’s LAN (forward port 502), or a charge controller or BMS on the router’s RS485 port with the router’s <b>Modbus serial gateway</b> on. The site agent reaches the router over the site network or VPN; Modbus never crosses the internet unprotected.
    </>
  ),
  Connect: ({ opts, set }) => {
    const st = opts.settings;
    const put = (p: Partial<PowerKitOptions['settings']>) => set({ settings: { ...st, ...p } });
    return (
      <div className="space-y-3 text-[12px]">
        <label className="block text-ink-300">
          Controller
          <select
            className="field mt-0.5"
            value={st.profile}
            onChange={(e) => {
              const profile = e.target.value as PowerProfile;
              put({ profile, unitId: POWER_PROFILES[profile].unitId, registers: POWER_PROFILES[profile].registers });
            }}
          >
            {(Object.keys(POWER_PROFILES) as PowerProfile[]).map((k) => (
              <option key={k} value={k}>
                {POWER_PROFILES[k].label}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-[11.5px] text-ink-400">{POWER_PROFILES[st.profile].note}</span>
        </label>
        <div className="grid grid-cols-3 gap-3">
          <label className="block text-ink-300">
            Port
            <input className="field mt-0.5" type="number" value={st.port} onChange={(e) => put({ port: Number(e.target.value) || 502 })} />
          </label>
          <label className="block text-ink-300">
            Unit id
            <input className="field mt-0.5" type="number" value={st.unitId} onChange={(e) => put({ unitId: Number(e.target.value) || 1 })} />
          </label>
          <label className="block text-ink-300">
            Read every (seconds)
            <input className="field mt-0.5" type="number" min={2} value={st.pollSeconds} onChange={(e) => put({ pollSeconds: Math.max(2, Number(e.target.value) || 10) })} />
          </label>
        </div>
        <label className="block text-ink-300">
          Register map
          <textarea className="field mt-0.5 min-h-[130px] font-mono text-[11.5px]" value={st.registers} onChange={(e) => put({ registers: e.target.value })} spellCheck={false} />
          <span className="mt-1 block text-[11.5px] text-ink-400">Names on the left are what the twin understands: batterySoc, batteryV, batteryA, batteryW, solarW, loadW. Addresses: 4xxxx holding, 3xxxx input registers; * scales the value.</span>
        </label>
      </div>
    );
  },
  Middle: ({ def, opts, set, goAsset }) => {
    const poles = poweredPoles(def);
    return (
      <>
        <H sub="Registered poles and trailers with a battery, solar array or inverter. Give each the address its controller answers on (usually the router’s address); leave it empty to skip the pole.">Poles</H>
        {poles.length === 0 ? (
          <p className="rounded-md border border-ink-700 bg-ink-900/60 px-3 py-2 text-[12px] text-ink-300">
            No pole with power parts is registered yet. Register each pole with the <b>CCTV pole kit</b> (Atlas › Assets › Mobile CCTV poles › Register): it adds the camera, router, antenna, inverter, battery and solar array. Write the battery’s capacity so the twin can say how long it lasts.
          </p>
        ) : (
          <div>
            {poles.map((p) => (
              <PoleRow key={p.id} pole={p} opts={opts} set={set} goAsset={goAsset} />
            ))}
          </div>
        )}
        <H>Alerts</H>
        {POWER_RULES.map((r) => (
          <Toggle key={r.id} on={opts.rules[r.id] ?? true} set={(v) => set({ rules: { ...opts.rules, [r.id]: v } })} sub={r.blurb}>
            {r.label}
          </Toggle>
        ))}
      </>
    );
  },
};

const SPECS: Record<PartSourceKind, Spec<Base & Record<string, unknown>>> = {
  'pole-power': powerSpec as unknown as Spec<Base & Record<string, unknown>>,
  'maker-cloud': makerSpec as unknown as Spec<Base & Record<string, unknown>>,
  'router-health': routerSpec as unknown as Spec<Base & Record<string, unknown>>,
};

// ───────────────────────── shell ─────────────────────────

export function PartSourceDialog({ kind, onClose }: { kind: PartSourceKind; onClose: () => void }) {
  const spec = SPECS[kind];
  const working = useWorking();
  const edit = useStudio((s) => s.edit);
  const publish = useStudio((s) => s.publish);
  const notify = useStudio((s) => s.notify);
  const openAsset = useStudio((s) => s.openAsset);
  const [opts, setOpts] = useState(() => spec.initial(working));
  const set = (p: Partial<typeof opts>) => setOpts((o) => ({ ...o, ...p }));
  const steps = ['Connect', spec.middle, 'Review'];
  const [step, setStep] = useState(0);
  const [test, setTest] = useState<ConnectionTest | 'running' | null>(null);
  const [done, setDone] = useState<{ version?: number } | null>(null);
  const agents = working.agents ?? [];
  const had = working.sources.some((s) => s.id === spec.sourceId);

  const preview = useMemo(() => spec.apply(working, opts), [spec, working, opts]);
  const blocked = spec.blocked(working, opts);
  const stepBlocked = step === 0 ? spec.connectBlocked(working, opts) : blocked;
  const problems = useMemo(() => check(preview.def).filter((i) => i.level === 'error'), [preview]);

  const runTest = async () => {
    setTest('running');
    setTest(await testSource(spec.manifest.id, opts.settings, opts.agentId));
  };
  const add = (andPublish: boolean) => {
    edit((d) => Object.assign(d, spec.apply(d, opts).def));
    if (andPublish) {
      const v = publish(spec.publishNote);
      setDone({ version: v.version });
      notify(`Published as version ${v.version}`);
    } else {
      setDone({});
      notify('Added to the draft');
    }
  };
  const goAsset = (type: string, id?: string) => {
    onClose();
    openAsset(type, id);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink-950/70 pt-[4vh] backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label={spec.title} className="panel flex h-[88vh] w-[920px] max-w-[96vw] flex-col rounded-xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-3 border-b border-ink-700 px-4 py-3">
          <div className="grid h-8 w-8 place-items-center rounded-md bg-amber/15 text-amber">
            <Icon name={spec.icon} className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-[14px] font-semibold">{spec.title}</h2>
            <p className="text-[11.5px] text-ink-400">{spec.sub}</p>
          </div>
          <button onClick={onClose} className="ml-auto self-start text-ink-400 hover:text-ink-100" aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="grid min-h-0 flex-1 grid-cols-[170px_1fr]">
          <nav className="border-r border-ink-800 p-2" aria-label="Steps">
            <ol className="space-y-0.5">
              {steps.map((s, n) => (
                <li key={s}>
                  <button
                    onClick={() => !done && (n <= step || !(n === 1 ? spec.connectBlocked(working, opts) : blocked)) && setStep(n)}
                    disabled={!!done || (n > step && !!(n === 1 ? spec.connectBlocked(working, opts) : blocked))}
                    aria-current={n === step ? 'step' : undefined}
                    className={`flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[12.5px] transition ${n === step ? 'bg-ink-800 text-ink-100' : 'text-ink-300 hover:bg-ink-850 disabled:opacity-40'}`}
                  >
                    <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[10.5px] ${n < step || done ? 'border-ok/50 bg-ok/15 text-ok' : n === step ? 'border-amber text-amber' : 'border-ink-600 text-ink-500'}`}>{n < step || done ? <Icon name="check" className="h-3 w-3" /> : n + 1}</span>
                    {s}
                  </button>
                </li>
              ))}
            </ol>
            {had && <p className="mt-3 px-2.5 text-[11px] leading-relaxed text-ink-400">Already set up: this updates it.</p>}
          </nav>
          <div className="min-h-0 overflow-y-auto p-4 scroll-thin">
            {done ? (
              <section className="mx-auto max-w-lg py-10 text-center">
                <span className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-ok/15 text-ok">
                  <Icon name="check" className="h-6 w-6" />
                </span>
                <h3 className="text-[15px] font-semibold text-ink-50">{done.version ? `Published as version ${done.version}` : 'Added to the draft'}</h3>
                <p className="mt-2 text-[12.5px] leading-relaxed text-ink-300">
                  {done.version
                    ? opts.agentId || !spec.browserOk
                      ? `The site agent${opts.agentId ? ` ${opts.agentId}` : ''} starts reading it with the next version it picks up. Values appear on each asset page once the first answer arrives.`
                      : 'The twin in Vision starts asking now. Values appear on each asset page once the first answer arrives.'
                    : 'Check and publish it from the top bar when ready. Nothing reads it until it is published.'}
                </p>
                <div className="mt-4 flex justify-center gap-2">
                  <Button kind="outline" onClick={onClose}>
                    Close
                  </Button>
                </div>
              </section>
            ) : step === 0 ? (
              <>
                <H sub={spec.help}>Connect</H>
                <div className="mb-3 grid grid-cols-[150px_1fr] items-center gap-2 text-[12px]">
                  <span className="text-ink-400">Read by the site agent</span>
                  {agents.length ? (
                    <select className="field" value={opts.agentId ?? ''} onChange={(e) => (set({ agentId: e.target.value || undefined }), setTest(null))}>
                      <option value="">{spec.browserOk ? 'None: the twin in this browser (wss:// only)' : 'Choose later'}</option>
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-ink-300">{spec.browserOk ? 'No site agent: the twin in this browser reads it (the broker must offer wss://).' : 'No site agent yet: add one under Source › Site agents. You can set this up now; it runs once an agent is there.'}</span>
                  )}
                </div>
                {spec.Connect ? (
                  <spec.Connect def={working} opts={opts} set={set} />
                ) : (
                  <SchemaForm manifest={spec.manifest} value={opts.settings} onChange={(v) => (set({ settings: v }), setTest(null))} secretPrefix={spec.sourceId} onAgent={!!opts.agentId || !spec.browserOk} />
                )}
                <div className={`mt-3 flex items-center gap-2 ${spec.Connect ? 'hidden' : ''}`}>
                  <Button kind="outline" icon="plug" disabled={(!opts.agentId && !spec.browserOk) || test === 'running' || (!!blocked && /address|broker|wss|URL/i.test(blocked))} onClick={runTest} title={opts.agentId ? 'The agent connects and reads' : spec.browserOk ? 'This browser connects and asks' : 'Choose a site agent to test from here'}>
                    {test === 'running' ? 'Testing…' : opts.agentId ? 'Test through the agent' : spec.browserOk ? 'Test from here' : 'Test through the agent'}
                  </Button>
                  {test && test !== 'running' && (
                    <span className={`text-[12px] ${test.ok ? 'text-ok' : 'text-alarm'}`} role="status">
                      {test.message}
                    </span>
                  )}
                  {!opts.agentId && !spec.browserOk && <span className="text-[11.5px] text-ink-500">The test runs on the site agent (it holds the secret).</span>}
                </div>
              </>
            ) : step === 1 ? (
              <spec.Middle def={working} opts={opts} set={set} goAsset={goAsset} />
            ) : (
              <>
                <H sub="What goes into the draft. Every part stays editable in its own page after.">Review</H>
                <ul className="space-y-1.5">
                  {preview.changes.map((c) => (
                    <li key={c} className="flex items-start gap-2 text-[12.5px] text-ink-200">
                      <Icon name="plus" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber" />
                      {c}
                    </li>
                  ))}
                </ul>
                {problems.length > 0 && (
                  <div className="mt-3 rounded-md border border-alarm/40 bg-alarm/[0.06] p-2.5 text-[12px] text-ink-200">
                    {problems.slice(0, 4).map((p) => (
                      <div key={p.where + p.message}>
                        {p.where}: {p.message}
                      </div>
                    ))}
                  </div>
                )}
                {!opts.agentId && !spec.browserOk && <p className="mt-3 text-[12px] text-warn">No site agent chosen: it is saved and starts once an agent is chosen in Source › Sources.</p>}
              </>
            )}
          </div>
        </div>
        {!done && (
          <footer className="flex items-center gap-2 border-t border-ink-700 px-4 py-3">
            {stepBlocked ? <Chip tone="warn">{stepBlocked}</Chip> : <span className="text-[11.5px] text-ink-400">Nothing changes until you add it.</span>}
            <span className="ml-auto" />
            {step > 0 && (
              <Button kind="ghost" onClick={() => setStep(step - 1)}>
                Back
              </Button>
            )}
            {step < steps.length - 1 ? (
              <Button kind="primary" disabled={step === 0 ? !!stepBlocked : step === steps.length - 2 ? !!blocked : false} onClick={() => setStep(step + 1)}>
                Next
              </Button>
            ) : (
              <>
                <Button kind="outline" disabled={!!blocked || problems.length > 0} onClick={() => add(false)}>
                  Add to draft
                </Button>
                <Button kind="primary" disabled={!!blocked || problems.length > 0} onClick={() => add(true)}>
                  Add and publish
                </Button>
              </>
            )}
          </footer>
        )}
      </div>
    </div>
  );
}
