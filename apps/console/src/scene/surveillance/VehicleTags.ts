import * as THREE from 'three';
import { sceneData, type VehicleView } from '../../twin/sceneData';
import { twin } from '../../twin/platform';
import { useTwinStore, type TwinAlert } from '../../store/useTwinStore';

/**
 * Floating status tags above haul trucks, coal tippers, excavators and the
 * wheel loader: ID, live speed and the most critical condition. They are DOM
 * elements projected from the 3D position each frame (crisp text, no texture
 * atlas). They never take pointer events themselves, so orbiting is not
 * blocked; the scene asks `hitTest()` on hover and click instead.
 */

type Level = 'ok' | 'idle' | 'warn' | 'alert' | 'alarm';

interface OpenAlert {
  reason: string;
  title: string;
  detail: string;
  severity: TwinAlert['severity'];
  count: number;
  ts: number;
}

/** "Overspeed · HT-04" → "Overspeed": drop the segment that just repeats the entity. */
function alertReason(title: string, id: string) {
  const parts = title.split(' · ').filter((p) => !p.includes(id));
  return parts[0] ?? title;
}

interface Tag {
  id: string;
  kind: 'vehicle' | 'machine';
  /** Metres above the entity origin to anchor the tag. */
  lift: number;
  el: HTMLDivElement;
  card: HTMLDivElement;
  /** Card size in CSS px at scale 1, re-measured when its text changes. */
  size: { w: number; h: number };
  idEl: HTMLSpanElement;
  subEl: HTMLSpanElement;
  speedEl: HTMLSpanElement;
  statusEl: HTMLSpanElement;
  detailEl: HTMLDivElement;
  truck?: VehicleView;
  prev: THREE.Vector3;
  hasPrev: boolean;
  speed: number; // m/s, measured for machines without telemetry speed
  shown: boolean;
  open: boolean;
  below: boolean;
  level: Level | '';
  rect: { x: number; y: number; w: number; h: number };
}

const NEAR_FADE = 1700;
const FAR_FADE = 2500;
const TEXT_EVERY = 0.25;
const STEM = 14;

const PHASE: Record<VehicleView['phase'], [string, Level]> = {
  'to-load': ['EMPTY · RETURN', 'ok'],
  queued: ['QUEUED', 'idle'],
  loading: ['LOADING', 'ok'],
  hauling: ['LOADED · HAUL', 'ok'],
  dumping: ['DUMPING', 'ok'],
};

function truckStatus(t: VehicleView): [string, Level] {
  if (t.overspeed) return ['OVERSPEED', 'alarm'];
  if (t.fatigue > 0.75) return ['DRIVER FATIGUE', 'alarm'];
  if (t.fuel < 12) return ['LOW FUEL', 'alarm'];
  if (t.engineTemp > 104) return ['ENGINE HOT', 'alarm'];
  if (t.health < 70) return ['SERVICE DUE', 'warn'];
  if (t.fuel < 25) return [`FUEL ${Math.round(t.fuel)}%`, 'warn'];
  if (t.fatigue > 0.5) return ['FATIGUE RISK', 'warn'];
  return PHASE[t.phase];
}

function machineStatus(id: string): [string, Level] {
  const p = sceneData.plant;
  if (id === 'WL-01') {
    return sceneData.coalFleet.some((t) => t.phase === 'loading') ? ['LOADING TIPPER', 'ok'] : ['WAITING', 'idle'];
  }
  const i = id === 'EX-01' ? 0 : 1;
  const h = p.excavatorHealth[i];
  if (h < 80) return ['MAINTENANCE DUE', 'alarm'];
  if (h < 90) return ['SERVICE SOON', 'warn'];
  return [i === 0 ? 'LOADING COAL' : 'OB STRIPPING', 'ok'];
}

/** Readings shown as tiles in the enlarged card, in priority order, with short labels. */
const TILE_METRICS: [string, string][] = [
  ['Payload', 'Payload'],
  ['Fuel', 'Fuel'],
  ['Engine coolant', 'Coolant'],
  ['Cycle time (last)', 'Last cycle'],
  ['Driver fatigue idx', 'Fatigue'],
  ['Dig cycle', 'Dig cycle'],
  ['Hydraulic oil temp', 'Hyd. oil'],
  ['Bucket fill factor', 'Bucket fill'],
  ['Tippers loaded today', 'Loads today'],
  ['Queued at loadout', 'Queue'],
  ['CHR-1 haul rate', 'Haul rate'],
];

/** "30 t 6×4 Tipper · contractor" → "30 t 6×4 Tipper". */
const shortKind = (k: string) => k.split(' · ')[0];
/** "Loading at clean coal stockpile (WL-01)" → "Loading at clean coal stockpile". */
const shortStatus = (s: string) => s.replace(/\s*\(.*?\)/g, '').split(' · ')[0];

function ago(ts: number) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export class VehicleTags {
  readonly root = document.createElement('div');
  private tags: Tag[] = [];
  private byId = new Map<string, Tag>();
  private v = new THREE.Vector3();
  private textClock = 0;
  private enabled = true;

  constructor(
    container: HTMLElement,
    private entityPosition: (id: string, out: THREE.Vector3) => boolean,
  ) {
    this.root.className = 'vtag-layer';
    container.appendChild(this.root);
    for (const t of sceneData.fleet) this.add(t.id, 'vehicle', 6.2);
    for (const t of sceneData.coalFleet) this.add(t.id, 'vehicle', 4.6);
    this.add('EX-01', 'machine', 10);
    this.add('EX-02', 'machine', 10);
    this.add('WL-01', 'machine', 5.2);
  }

  private add(id: string, kind: Tag['kind'], lift: number) {
    const el = document.createElement('div');
    el.className = 'vtag';
    el.innerHTML =
      '<div class="vtag-inner"><div class="vtag-card"><div class="vtag-head"><span class="vtag-name"><span class="vtag-id"></span><span class="vtag-sub"></span></span><span class="vtag-speed"></span></div>' +
      '<div class="vtag-status"><i></i><span></span></div><div class="vtag-detail"></div></div><div class="vtag-stem"></div></div>';
    const tag: Tag = {
      id,
      kind,
      lift,
      el,
      card: el.querySelector('.vtag-card')!,
      size: { w: 0, h: 0 },
      idEl: el.querySelector('.vtag-id')!,
      subEl: el.querySelector('.vtag-sub')!,
      speedEl: el.querySelector('.vtag-speed')!,
      statusEl: el.querySelector('.vtag-status span')!,
      detailEl: el.querySelector('.vtag-detail')!,
      prev: new THREE.Vector3(),
      hasPrev: false,
      speed: 0,
      shown: false,
      open: false,
      below: false,
      level: '',
      rect: { x: 0, y: 0, w: 0, h: 0 },
    };
    tag.idEl.textContent = id;
    el.style.display = 'none';
    this.root.appendChild(el);
    this.tags.push(tag);
    this.byId.set(id, tag);
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (!on) this.hideAll();
  }

  hideAll() {
    for (const t of this.tags) {
      if (t.shown) {
        t.el.style.display = 'none';
        t.shown = false;
      }
    }
  }

  has(id: string) {
    return this.byId.has(id);
  }

  /** The tag under a client-space point, nearest (top-most) first. */
  hitTest(clientX: number, clientY: number): { id: string; kind: Tag['kind'] } | null {
    if (!this.enabled) return null;
    const box = this.root.getBoundingClientRect();
    const x = clientX - box.left;
    const y = clientY - box.top;
    let best: Tag | null = null;
    let bestZ = -1;
    for (const t of this.tags) {
      if (!t.shown) continue;
      const r = t.rect;
      if (x < r.x || x > r.x + r.w || y < r.y || y > r.y + r.h) continue;
      const z = +t.el.style.zIndex;
      if (z > bestZ) {
        best = t;
        bestZ = z;
      }
    }
    return best ? { id: best.id, kind: best.kind } : null;
  }

  update(dt: number, camera: THREE.PerspectiveCamera, worldOffset: THREE.Vector3, headerPx = 0) {
    if (!this.enabled) return;
    const st = useTwinStore.getState();
    const openId = st.hovered;
    const w = this.root.clientWidth;
    const h = this.root.clientHeight;
    this.textClock += dt;
    const refreshText = this.textClock >= TEXT_EVERY;
    if (refreshText) this.textClock = 0;
    const camPos = camera.position;

    const alerted = this.alertsById(st.alerts);

    for (const t of this.tags) {
      if (t.kind === 'vehicle' && !t.truck) {
        t.truck = sceneData.fleet.find((f) => f.id === t.id) ?? sceneData.coalFleet.find((f) => f.id === t.id);
      }
      const v = this.v;
      if (t.truck) v.copy(t.truck.pos);
      else if (!this.entityPosition(t.id, v)) continue;

      if (!t.truck && dt > 0) {
        const sp = t.hasPrev ? v.distanceTo(t.prev) / dt : 0;
        t.speed += (Math.min(sp, 30) - t.speed) * Math.min(1, dt * 3);
        t.prev.copy(v);
        t.hasPrev = true;
      }

      v.add(worldOffset);
      v.y += t.lift;
      const dist = v.distanceTo(camPos);
      const open = t.id === openId;
      v.project(camera);
      const visible = (open || dist < FAR_FADE) && v.z < 1 && v.z > -1 && Math.abs(v.x) < 1.15 && Math.abs(v.y) < 1.15;
      if (!visible) {
        if (t.shown) {
          t.el.style.display = 'none';
          t.shown = false;
        }
        continue;
      }
      if (!t.shown) {
        t.el.style.display = '';
        t.shown = true;
      }
      const sx = (v.x * 0.5 + 0.5) * w;
      const sy = (-v.y * 0.5 + 0.5) * h;
      const scale = open ? 1 : THREE.MathUtils.clamp(600 / dist, 0.86, 1.08);
      const fade = open ? 1 : 1 - THREE.MathUtils.smoothstep(dist, NEAR_FADE, FAR_FADE);
      t.el.style.transform = `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0) scale(${scale.toFixed(3)})`;
      t.el.style.opacity = fade.toFixed(2);
      t.el.style.zIndex = String(open ? 100000 : Math.round(FAR_FADE * 4 - dist));

      let measure = false;
      if (open !== t.open) {
        measure = true;
        t.open = open;
        t.el.classList.toggle('is-open', open);
        if (open) this.fillDetail(t, alerted.get(t.id));
      }

      if (refreshText || t.level === '') {
        const kmh = (t.truck ? t.truck.speed : t.speed) * 3.6;
        const speedText = kmh < 0.5 ? 'STOP' : `${kmh.toFixed(0)} km/h`;
        if (t.speedEl.textContent !== speedText) t.speedEl.textContent = speedText;
        // A person may have given the object another id to show.
        const shownId = twin.get(t.id)?.props.displayId;
        const idText = typeof shownId === 'string' && shownId ? shownId : t.id;
        if (t.idEl.textContent !== idText) t.idEl.textContent = idText;
        let [label, level] = t.truck ? truckStatus(t.truck) : machineStatus(t.id);
        // An open alert is the operator-facing reason, so it wins over telemetry status.
        const alert = alerted.get(t.id);
        if (alert) {
          label = (alert.count > 1 ? `${alert.reason} +${alert.count - 1}` : alert.reason).toUpperCase();
          level = alert.severity === 'critical' ? 'alarm' : 'alert';
        }
        if (t.statusEl.textContent !== label) t.statusEl.textContent = label;
        if (t.level !== level) {
          if (t.level) t.el.classList.remove(`lv-${t.level}`);
          t.el.classList.add(`lv-${level}`);
          t.level = level;
        }
        if (open) this.fillDetail(t, alert);
        measure = true;
      }

      if (measure || t.size.w === 0) {
        t.size.w = t.card.offsetWidth;
        t.size.h = t.card.offsetHeight;
      }
      // An enlarged card that would run under the top bar hangs below the vehicle instead.
      const below = open && sy - (t.size.h + STEM) < headerPx;
      if (below !== t.below) {
        t.below = below;
        t.el.classList.toggle('is-below', below);
      }
      // Screen rect of the card (stem excluded), for hit-testing.
      t.rect.w = t.size.w * scale;
      t.rect.h = t.size.h * scale;
      t.rect.x = sx - t.rect.w / 2;
      t.rect.y = below ? sy + STEM * scale : sy - (t.size.h + STEM) * scale;
    }
  }

  private alertCache: { src: TwinAlert[]; map: Map<string, OpenAlert> } | null = null;

  /** Worst open (unacknowledged) alert per entity; rebuilt only when the alert list changes. */
  private alertsById(alerts: TwinAlert[]) {
    if (this.alertCache?.src === alerts) return this.alertCache.map;
    const rank = { critical: 2, warning: 1, info: 0 } as const;
    const map = new Map<string, OpenAlert>();
    for (const a of alerts) {
      if (a.acknowledged || !a.entityId) continue;
      const cur = map.get(a.entityId);
      if (cur) cur.count++;
      if (!cur || rank[a.severity] > rank[cur.severity]) {
        map.set(a.entityId, { reason: alertReason(a.title, a.entityId), title: a.title, detail: a.detail, severity: a.severity, count: cur ? cur.count : 1, ts: a.ts });
      }
    }
    this.alertCache = { src: alerts, map };
    return map;
  }

  /** Enlarged card: type, what it is doing, alert age, and four readings as tiles. */
  private fillDetail(t: Tag, alert: OpenAlert | undefined) {
    const m = twin.describe(t.id);
    if (!m) return;
    t.subEl.textContent = shortKind(m.kind);
    const picked: { label: string; r: (typeof m.metrics)[number] }[] = [];
    for (const [label, short] of TILE_METRICS) {
      const r = m.metrics.find((x) => x.label === label);
      if (r && picked.length < 4) picked.push({ label: short, r });
    }
    const tiles = picked
      .map(({ label, r }) => {
        const lv = r.level && r.level !== 'ok' ? ` lv-${r.level}` : '';
        const bar = r.bar !== undefined ? `<b class="vtag-bar"><b style="width:${Math.round(Math.min(1, Math.max(0, r.bar)) * 100)}%"></b></b>` : '';
        return `<div class="vtag-tile${lv}"><span>${esc(label)}</span><em>${esc(r.value)}${r.unit ? `<small>${esc(r.unit)}</small>` : ''}</em>${bar}</div>`;
      })
      .join('');
    const alertLine = alert
      ? `<div class="vtag-when lv-${alert.severity}">${alert.severity === 'critical' ? 'Critical' : alert.severity === 'warning' ? 'Warning' : 'Info'} · ${ago(alert.ts)}${
          alert.count > 1 ? ` · +${alert.count - 1} more` : ''
        }</div>`
      : '';
    // Skip the activity line when it only repeats the status pill ("Loading coal" / "Loading coal trucks").
    const doing = shortStatus(m.status);
    const pill = (t.statusEl.textContent ?? '').toLowerCase();
    const repeats = !!pill && doing.toLowerCase().startsWith(pill);
    t.detailEl.innerHTML =
      alertLine +
      (repeats ? '' : `<div class="vtag-doing">${esc(doing)}</div>`) +
      `<div class="vtag-grid">${tiles}</div>` +
      `<div class="vtag-foot"><span>Health ${Math.round(m.health)}%</span><span>Click for details</span></div>`;
  }

  dispose() {
    this.root.remove();
  }
}
