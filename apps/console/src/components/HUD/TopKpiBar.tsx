import { useEffect, useState } from 'react';
import { ThemeToggle } from '@platform/ui';
import { useTwinStore } from '../../store/useTwinStore';
import { Icon } from './ui';
import { LayoutMenu } from './LayoutMenu';
import { BoardControls, useInlineFit, useKpiBoard, type CardDef, type CardId } from './KpiBoard';

function DropHint() {
  return <div className="mx-3 rounded-md border border-dashed border-amber/60 px-3 py-1 text-[10px] text-amber/80">Drop cards here</div>;
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  // Site time: WITA (UTC+8), East Kalimantan.
  const wita = new Date(now.getTime() + (now.getTimezoneOffset() + 480) * 60000);
  const hh = String(wita.getHours()).padStart(2, '0');
  const mm = String(wita.getMinutes()).padStart(2, '0');
  const ss = String(wita.getSeconds()).padStart(2, '0');
  const shift = wita.getHours() >= 6 && wita.getHours() < 18 ? 'Day shift' : 'Night shift';
  return (
    <div className="flex flex-col items-end justify-center px-4 border-l border-ink-700/70">
      <span className="font-mono text-[15px] font-semibold tabular text-ink-100">
        {hh}:{mm}
        <span className="text-ink-400">:{ss}</span>
      </span>
      <span className="text-[9.5px] text-ink-400 whitespace-nowrap">WITA · {shift}</span>
    </div>
  );
}

/**
 * Stripping ratio = overburden removed (bcm) ÷ coal mined (t). Above plan means
 * more waste is being moved per tonne of coal than budgeted (higher cost/t).
 */
function stripRatio(actual: number, live: number, plan: number): CardDef {
  const dev = (actual - plan) / plan;
  const tone = dev > 0.1 ? 'alarm' : dev > 0.04 ? 'warn' : 'ok';
  // Gauge spans plan ±25%; tick marks the plan.
  const pos = Math.min(1, Math.max(0, 0.5 + dev * 2));
  return {
    label: 'Strip ratio',
    value: actual.toFixed(2),
    unit: 'bcm/t',
    tone,
    title: `Stripping ratio: overburden removed ÷ coal mined.\nToday ${actual} bcm/t · plan ${plan} bcm/t · last hour ${live} bcm/t`,
    sub: (sz) => (
      <span className="flex items-center gap-1.5">
        <span className="relative h-1 rounded-full bg-ink-700" style={{ width: sz.gauge }}>
          <span className="absolute left-1/2 top-[-2px] h-2 w-px bg-ink-300" />
          <span
            className={`absolute top-[-1px] h-1.5 w-1.5 -translate-x-1/2 rounded-full ${{ ok: 'bg-ok', warn: 'bg-warn', alarm: 'bg-alarm' }[tone]}`}
            style={{ left: `${pos * 100}%` }}
          />
        </span>
        plan {plan.toFixed(1)}
      </span>
    ),
  };
}

function ViewTabs() {
  const view = useTwinStore((s) => s.view);
  const setView = useTwinStore((s) => s.setView);
  const tab = (id: 'twin' | 'analytics', label: string, icon: string) => (
    <button
      role="tab"
      aria-selected={view === id}
      onClick={() => setView(id)}
      className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11.5px] font-medium transition ${view === id ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-200'}`}
    >
      <Icon name={icon} className="h-3.5 w-3.5" />
      <span className="whitespace-nowrap">{label}</span>
    </button>
  );
  return (
    <div role="tablist" aria-label="Workspace" className="flex items-center border-l border-ink-700/70 px-2">
      <div className="flex rounded-lg border border-ink-700 bg-ink-900 p-0.5">
        {tab('twin', 'Live twin', 'cube')}
        {tab('analytics', 'AI analytics', 'cctv')}
      </div>
    </div>
  );
}

export function TopKpiBar() {
  const kpi = useTwinStore((s) => s.kpi);
  const fps = useTwinStore((s) => s.fps);
  const alerts = useTwinStore((s) => s.alerts);
  const open = alerts.filter((a) => !a.acknowledged);
  const crit = open.filter((a) => a.severity === 'critical').length;
  const f = (n: number) => n.toLocaleString('en-US');

  const text = (t: string) => () => t;
  const defs: Record<CardId, CardDef> = {
    coal: { label: 'Coal mined', value: f(kpi.tonnesToday), unit: 't', sub: text(`${kpi.coalPlanPct}% of day plan`) },
    ob: {
      label: 'Overburden',
      value: f(kpi.obToday),
      unit: 'bcm',
      sub: text(`${f(kpi.obRateBcmh)} bcm/h`),
      title: 'Overburden (waste rock) removed today, in bank cubic metres',
    },
    sr: stripRatio(kpi.srToday, kpi.srLive, kpi.srPlan),
    feed: { label: 'Plant feed', value: f(kpi.plantFeedTph), unit: 't/h', sub: text(`CR-01 ${kpi.crusherAmps} A`), tone: kpi.crusherAmps > 240 ? 'warn' : undefined },
    clean: { label: 'Clean coal', value: f(kpi.cleanTph), unit: 't/h', sub: text(`Yield ${kpi.yieldPct}%`), tone: kpi.cleanTph < 100 ? 'alarm' : undefined },
    barge: { label: `Barge ${kpi.bargeId}`, value: `${kpi.bargePct}`, unit: '%', sub: text(`${f(kpi.bargedToday)} t barged`) },
    port: {
      label: 'To port',
      value: f(kpi.chrTph),
      unit: 't/h',
      sub: text(`${f(kpi.hauledToPortToday)} t trucked`),
      title: 'Clean coal hauled from the CPP to the port stockyard by the contractor tipper fleet',
    },
    fleet: {
      label: 'Fleet active',
      value: `${kpi.fleetActive + kpi.coalActive}/${kpi.fleetTotal + kpi.coalTotal}`,
      sub: text(`HT ${kpi.fleetTotal} · DT ${kpi.coalTotal}`),
      title: 'HT: mine haul trucks (pit → ROM). DT: coal tippers (CPP → port).',
    },
    heat: {
      label: 'Stockpile max',
      value: kpi.maxStockpileC.toFixed(1),
      unit: '°C',
      sub: text('Self-heat limit 65°C'),
      tone: kpi.maxStockpileC > 65 ? 'alarm' : kpi.maxStockpileC > 55 ? 'warn' : undefined,
    },
  };
  const board = useKpiBoard(defs);
  // Small cards sit inline in the title bar while they fit the window;
  // otherwise the docked cards get their own full-width, wrapping row.
  const fitKey = board.docked.map((c) => `${c.id}${c.size}${c.min ? 'm' : ''}`).join();
  const {
    headerRef,
    inlineRef,
    inline,
    reset: refit,
  } = useInlineFit(
    board.docked.every((c) => c.size === 0 || c.min),
    board.dragging,
  );
  useEffect(refit, [fitKey, refit]);
  const setZone = (el: HTMLDivElement | null) => {
    board.dockZone.current = el;
    inlineRef.current = el;
  };

  return (
    <header ref={headerRef} data-hud-top className="panel pointer-events-auto flex flex-col rounded-xl overflow-hidden">
      <div className="flex h-[58px] items-stretch">
        <div className="flex items-center gap-3 px-4 pr-5">
          <div className="grid place-items-center w-8 h-8 rounded-lg bg-amber text-ink-950">
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor" aria-hidden>
              <path d="M3 18 9.5 8l4.5 6 2.5-3.5L21 18H3Z" />
            </svg>
          </div>
          <div className="leading-tight">
            <div className="text-[13px] font-semibold tracking-wide whitespace-nowrap">
              OculusMining <span className="text-amber">Vision</span>
            </div>
            <div className="text-[10px] text-ink-400 whitespace-nowrap">Block A · Pit-to-Port Command</div>
          </div>
        </div>
        <ViewTabs />
        <LayoutMenu />
        {inline && (
          <div ref={setZone} className="flex min-w-0 flex-1 items-center overflow-hidden [&>[data-card]]:self-stretch">
            {board.dockedNodes()}
            {board.docked.length === 0 && board.dragging && <DropHint />}
          </div>
        )}
        {!inline && <div className="flex-1" />}
        <BoardControls allSize={board.allSize} setAll={board.setAll} reset={board.reset} customised={board.customised} />
        <div className="flex items-center px-4 border-l border-ink-700/70">
          <div
            className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 ${crit ? 'bg-alarm/15 text-alarm pulse-alarm' : open.length ? 'bg-warn/10 text-warn' : 'bg-ok/10 text-ok'}`}
          >
            <Icon name="bell" />
            <span className="font-mono text-[13px] font-semibold tabular">{open.length}</span>
            <span className="text-[10px] whitespace-nowrap">{crit ? `${crit} critical` : open.length ? 'open alerts' : 'all clear'}</span>
          </div>
        </div>
        <div className="hidden xl:flex flex-col justify-center px-4 border-l border-ink-700/70 text-[9.5px] font-mono text-ink-400 tabular">
          <span>
            MQTT <span className="text-ok">●</span> {kpi.msgRate} msg/s
          </span>
          <span className={fps >= 55 ? 'text-ok' : fps >= 30 ? 'text-warn' : 'text-alarm'}>{fps} FPS</span>
        </div>
        <Clock />
        <div className="flex items-center gap-2 border-l border-ink-700/70 px-3">
          {/* Studio opens in its own tab so this live screen keeps running. */}
          <a
            href="./studio/"
            target="_blank"
            rel="noreferrer"
            title="Open Studio in a new tab: data sources, objects, rules and the site"
            className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md border border-ink-700 px-2.5 text-[12px] text-ink-200 transition hover:border-ink-500 hover:text-ink-100"
          >
            Open Studio
            <Icon name="external" className="h-3.5 w-3.5" />
          </a>
          <ThemeToggle />
        </div>
      </div>
      {!inline && (
        <div
          ref={setZone}
          className="flex flex-wrap items-center border-t border-ink-700/70 [&>*:first-child]:border-l-0 [&>[data-card]:not([data-min])]:grow [&>[data-card]]:self-stretch"
        >
          {board.dockedNodes()}
        </div>
      )}
      {board.overlay}
    </header>
  );
}
