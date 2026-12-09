import { check } from '../lib/check';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@platform/ui';
import { ago, Card, Chip, Dot, Stat, when } from '../components/common';
import { diff, unfed } from '../lib/model';
import { isLive, useStudio, useWorking, type TabId } from '../state/studio';
import { sampleObject, sourceStages, type JourneyAction } from '../lib/journey';
import { useJourneyAction } from '../components/Journey';

/**
 * Overview: the whole chain on one screen. Sources feed object types through
 * mappings; object types feed the apps. Lines are live when data flows.
 */
export function OverviewTab() {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const draft = useStudio((s) => s.draft);
  const published = useStudio((s) => s.published);
  const history = useStudio((s) => s.history);
  const select = useStudio((s) => s.select);
  const setTab = useStudio((s) => s.setTab);
  const live = isLive(report);
  const run = useJourneyAction();

  const stats = useMemo(() => {
    const props = def.objectTypes.reduce((n, t) => n + t.properties.length, 0);
    const notFed = def.objectTypes.reduce((n, t) => n + unfed(def, t).length, 0);
    const fedTypes = def.objectTypes.filter((t) => def.mappings.some((m) => m.objectType === t.id || t.interfaces?.includes(m.objectType))).length;
    const objects = Object.values(report?.counts ?? {}).reduce((a, b) => a + b, 0);
    const rate = (report?.sources ?? []).reduce((a, s) => a + s.rate, 0);
    return { props, notFed, fedTypes, objects, rate };
  }, [def, report]);
  const changes = useMemo(() => (draft ? diff(published.definition, draft).length : 0), [draft, published]);
  const errors = useMemo(() => check(def).filter((i) => i.level === 'error').length, [def]);

  // Done means it works now (live data), not that something exists.
  const stages = def.sources.filter((x) => x.enabled).map((x) => sourceStages(x, def, published, report, live));
  const anyConnected = stages.some((st) => st[0].state === 'done');
  const allMapped = stages.length > 0 && stages.every((st) => st[1].state === 'done');
  const anyLive = live && report?.definitionVersion === published.version && stages.some((st) => st[3].state === 'done');
  const steps: { done: boolean; label: string; sub: string; tab?: TabId; run?: JourneyAction; later?: string }[] = [
    { done: anyConnected, label: 'Connect a data source', sub: anyConnected ? 'Records are arriving.' : def.sources.length ? (live ? 'No source is sending records yet.' : 'Open the Console to check that records arrive.') : 'GPS, sensors, an API or a file. One is enough to start.', tab: 'sources', run: def.sources.length ? undefined : { kind: 'add-source' } },
    { done: (def.agents ?? []).some((a) => !!a.keyFingerprint), label: 'Install an on-site agent (optional)', sub: 'For PLCs (OPC UA, Modbus), site databases and RTSP cameras inside the mine network.', tab: 'agents' },
    { done: allMapped, label: 'Map it to objects', sub: allMapped ? 'Every source feeds objects.' : 'Say which records are about which trucks, crushers, barges.', tab: 'pipelines' },
    { done: def.objectTypes.some((t) => t.properties.some((p) => p.cardOrder !== undefined)), label: 'Check object cards', sub: 'Labels, units and warning levels people will see.', tab: 'ontology' },
    { done: !draft && errors === 0, label: 'Publish', sub: draft ? `${changes} change${changes === 1 ? '' : 's'} waiting${errors ? `, ${errors} problem${errors === 1 ? '' : 's'} to fix first` : ''}.` : `v${published.version} is live.`, run: { kind: 'publish' } },
    { done: !!anyLive, label: 'See it live', sub: anyLive ? 'Objects change in the Console as records arrive.' : live ? 'Waiting for records to change objects.' : 'Open the Console: sources start there.', run: { kind: 'console', object: sampleObject(report, [...new Set(def.mappings.map((m) => m.objectType))]) } },
    { done: !!def.site?.placements.length || def.objectTypes.some((t) => t.render3d?.kind === 'model'), label: 'Place 3D assets', sub: 'Models, imagery, geofences and the site coordinate system.', tab: 'site3d' },
    { done: !!def.cameras?.length, label: 'Place cameras and tune AI', sub: 'Position, view, streams and masks; detection rules and review.', tab: 'cameras' },
    { done: def.sources.some((x) => x.id.startsWith('driver-monitoring')), label: 'Add driver monitoring (optional)', sub: 'In-cab cameras (drowsiness, phone, seatbelt) and engine data, with operators and alert rules.', run: { kind: 'kit' } },
    { done: !!def.integrations?.erpSystems?.some((e) => e.kind !== 'sandbox' || def.sources.some((s) => s.settings.systemId === e.id)), label: 'Connect the ERP (optional)', sub: 'Equipment data and work orders from SAP or Maximo; maintenance requests back, with approvals.', tab: 'integrations' },
    { done: !!(def.integrations?.apiClients.length || def.integrations?.webhooks.length), label: 'Share with other systems', sub: 'API keys, webhooks and embeds.', tab: 'integrations' },
  ];

  return (
    <div className="h-full overflow-y-auto p-4 scroll-thin">
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Live version" value={`v${published.version}`} sub={`${ago(published.publishedAt)} · ${published.publishedBy}`} />
        <Stat label="Draft" value={changes} sub={changes ? (errors ? `${errors} problem(s) to fix` : 'ready to publish') : 'no unpublished changes'} tone={changes ? (errors ? 'alarm' : 'warn') : undefined} />
        <Stat label="Sources" value={def.sources.length} sub={live ? `${Math.round(stats.rate).toLocaleString()} records/s` : 'no runtime open'} tone={live ? 'ok' : undefined} />
        <Stat label="Live objects" value={live ? stats.objects.toLocaleString() : '—'} sub={report ? `reported ${ago(report.at)}` : 'open the Console to see'} />
        <Stat label="Object types fed" value={`${stats.fedTypes}/${def.objectTypes.length}`} sub="the rest wait for a source" />
        <Stat label="Properties fed" value={`${Math.round(((stats.props - stats.notFed) / Math.max(1, stats.props)) * 100)}%`} sub={`${stats.notFed} of ${stats.props} not fed yet`} />
      </div>

      <FlowMap />

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <Card title="Setup" icon="check" right={<span className="text-[11px] text-ink-400">Skip any step: the Console shows what it has</span>}>
          <ol className="divide-y divide-ink-800">
            {steps.map((s) => (
              <li key={s.label}>
                <button onClick={() => (s.run ? run(s.run) : s.tab && setTab(s.tab))} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-ink-800/50">
                  <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${s.done ? 'border-ok/50 bg-ok/15 text-ok' : 'border-ink-600 text-ink-500'}`}>
                    {s.done && <Icon name="check" className="h-3 w-3" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12.5px]">{s.label}</span>
                    <span className="block text-[11.5px] text-ink-400">{s.sub}</span>
                  </span>
                  {s.later && <Chip>{s.later}</Chip>}
                </button>
              </li>
            ))}
          </ol>
        </Card>
        <Card title="Recent versions" icon="history">
          <ol className="divide-y divide-ink-800">
            {[...history]
              .reverse()
              .slice(0, 6)
              .map((v, i) => (
                <li key={v.version} className="flex items-start gap-3 px-3.5 py-2">
                  <span className="tabular w-8 shrink-0 pt-0.5 text-[12px] font-semibold">v{v.version}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px]">{v.note}</span>
                    <span className="block text-[11px] text-ink-400">
                      {when(v.publishedAt)} · {v.publishedBy}
                    </span>
                  </span>
                  {i === 0 && <Chip tone="ok">live</Chip>}
                </li>
              ))}
          </ol>
          {report && (
            <div className="border-t border-ink-800 px-3.5 py-2 text-[11px] text-ink-400">
              Console is running v{report.definitionVersion}
              {report.definitionVersion !== published.version && live ? ' (updating…)' : ''}
              {' · '}
              <button className="text-cctv hover:underline" onClick={() => select(null, 'ontology')}>
                Edit the ontology
              </button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

// ───────────────────────── flow map ─────────────────────────

interface Line {
  d: string;
  live: boolean;
}

function FlowMap() {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  const select = useStudio((s) => s.select);
  const setTab = useStudio((s) => s.setTab);
  const live = isLive(report);
  const box = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<Line[]>([]);

  const fed = useMemo(() => new Set(def.mappings.map((m) => m.objectType)), [def]);
  const types = useMemo(() => [...def.objectTypes].sort((a, b) => Number(fed.has(b.id)) - Number(fed.has(a.id))), [def, fed]);
  const APPS = [
    { id: 'console', label: 'Console', sub: 'Cards, 3D scene, KPIs, alerts', icon: 'globe', href: '../' },
    { id: 'api', label: 'API & integrations', sub: 'REST API, webhooks, embeds', icon: 'link', tab: 'integrations' as TabId },
    { id: 'intel', label: 'Intelligence', sub: 'Forecasts, what-ifs · Phase 9', icon: 'graph' },
  ];

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const draw = () => {
      const r0 = el.getBoundingClientRect();
      const pos = (key: string, side: 'l' | 'r') => {
        const n = el.querySelector<HTMLElement>(`[data-node="${key}"]`);
        if (!n) return null;
        const r = n.getBoundingClientRect();
        return { x: (side === 'r' ? r.right : r.left) - r0.left, y: r.top + r.height / 2 - r0.top };
      };
      const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => {
        const m = (a.x + b.x) / 2;
        return `M${a.x},${a.y} C${m},${a.y} ${m},${b.y} ${b.x},${b.y}`;
      };
      const out: Line[] = [];
      // One line per source into the ontology block, one bundle out to the Console.
      const o1 = pos('ontology', 'l');
      for (const src of def.sources) {
        const a = pos(`src:${src.id}`, 'r');
        if (a && o1 && def.mappings.some((m) => m.source === src.id)) out.push({ d: curve(a, o1), live });
      }
      const o2 = pos('ontology', 'r');
      const c = pos('app:console', 'l');
      if (o2 && c && fed.size) out.push({ d: curve(o2, c), live });
      setLines(out);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    return () => ro.disconnect();
  }, [def, fed, live, types]);

  return (
    <Card title="How data flows" icon="flow" right={<span className="text-[11px] text-ink-400">{live ? 'Moving lines: data arriving now' : 'Open the Console to see data move'}</span>}>
      <div ref={box} className="relative grid grid-cols-[1fr_1.6fr_1fr] gap-10 px-4 py-4">
        <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
          {lines.map((l, i) => (
            <path key={i} d={l.d} fill="none" strokeWidth={1.6} className={l.live ? 'flow-live stroke-cctv/45' : 'stroke-ink-600'} />
          ))}
        </svg>
        <Column title="Sources">
          {def.sources.map((s) => {
            const st = report?.sources.find((x) => x.sourceId === s.id);
            return (
              <Node key={s.id} id={`src:${s.id}`} icon="database" label={s.label} sub={`${s.streams.length} streams${live && st ? ` · ${Math.round(st.rate).toLocaleString()}/s` : ''}`} tone={live && st ? (st.state === 'ok' ? 'ok' : 'warn') : 'off'} onClick={() => select({ kind: 'source', id: s.id }, 'sources')} />
            );
          })}
          <button onClick={() => setTab('sources')} className="relative z-10 rounded-lg border border-dashed border-ink-700 px-3 py-2 text-left text-[11.5px] text-ink-400 hover:border-ink-500 hover:text-ink-200">
            + Add a source (API, MQTT, file, database…)
          </button>
        </Column>
        <Column title={`Ontology · ${def.objectTypes.length} object types · ${def.mappings.length} mappings in`}>
          <div data-node="ontology" className="relative z-10 grid grid-cols-2 gap-1.5 rounded-xl border border-ink-700/70 bg-ink-900/80 p-2">
            {types.map((t) => (
              <button
                key={t.id}
                data-node={`type:${t.id}`}
                onClick={() => select({ kind: 'type', id: t.id }, 'ontology')}
                className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-left text-[11.5px] transition hover:border-ink-500 ${
                  fed.has(t.id) ? 'border-ink-700 bg-ink-850' : 'border-dashed border-ink-700 bg-ink-900 text-ink-400'
                }`}
              >
                <Icon name={t.icon ?? 'cube'} className="h-3 w-3 shrink-0 text-ink-400" />
                <span className="truncate">{t.label}</span>
                <span className="tabular ml-auto text-[10.5px] text-ink-400">{report?.counts[t.id] || ''}</span>
              </button>
            ))}
          </div>
        </Column>
        <Column title="Apps">
          {APPS.map((a) => (
            <Node key={a.id} id={`app:${a.id}`} icon={a.icon} label={a.label} sub={a.sub} tone={a.id === 'console' ? (live ? 'ok' : 'off') : undefined} href={a.href} onClick={'tab' in a && a.tab ? () => setTab(a.tab as TabId) : undefined} muted={!a.href && !('tab' in a)} />
          ))}
        </Column>
      </div>
    </Card>
  );
}

function Column({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="relative flex flex-col justify-center gap-2">
      <div className="mb-1 text-[10.5px] uppercase tracking-[0.12em] text-ink-400">{title}</div>
      {children}
    </div>
  );
}

function Node({ id, icon, label, sub, tone, onClick, href, muted }: { id: string; icon: string; label: string; sub: string; tone?: 'ok' | 'warn' | 'off'; onClick?: () => void; href?: string; muted?: boolean }) {
  const cls = `relative z-10 flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition ${muted ? 'border-dashed border-ink-700 bg-ink-900 text-ink-400' : 'border-ink-700 bg-ink-850 hover:border-ink-500'}`;
  const inner = (
    <>
      <Icon name={icon} className="h-4 w-4 shrink-0 text-amber" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[12.5px] font-medium">
          {tone && <Dot tone={tone} />}
          <span className="truncate">{label}</span>
        </span>
        <span className="block truncate text-[11px] text-ink-400">{sub}</span>
      </span>
      {href && <Icon name="external" className="h-3.5 w-3.5 text-ink-400" />}
    </>
  );
  return href ? (
    <a data-node={id} href={href} target="_blank" rel="noreferrer" className={cls}>
      {inner}
    </a>
  ) : (
    <button data-node={id} onClick={onClick} className={cls} disabled={!onClick}>
      {inner}
    </button>
  );
}
