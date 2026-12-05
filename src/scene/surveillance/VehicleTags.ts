import * as THREE from 'three';
import { telemetry, type TruckState } from '../../data/mockTelemetryStream';
import { useTwinStore } from '../../store/useTwinStore';

/**
 * Floating status tags above haul trucks, coal tippers, excavators and the
 * wheel loader: ID, live speed and the most critical condition. They are DOM
 * elements projected from the 3D position each frame (crisp text, no texture
 * atlas). They never take pointer events themselves, so orbiting is not
 * blocked; the scene asks `hitTest()` on hover and click instead.
 */

type Level = 'ok' | 'idle' | 'warn' | 'alarm';

interface Tag {
  id: string;
  kind: 'truck' | 'machine';
  /** Metres above the entity origin to anchor the tag. */
  lift: number;
  el: HTMLDivElement;
  card: HTMLDivElement;
  /** Card size in CSS px at scale 1, re-measured when its text changes. */
  size: { w: number; h: number };
  idEl: HTMLSpanElement;
  speedEl: HTMLSpanElement;
  statusEl: HTMLSpanElement;
  detailEl: HTMLDivElement;
  truck?: TruckState;
  prev: THREE.Vector3;
  hasPrev: boolean;
  speed: number; // m/s, measured for machines without telemetry speed
  shown: boolean;
  open: boolean;
  level: Level | '';
  rect: { x: number; y: number; w: number; h: number };
}

const NEAR_FADE = 1700;
const FAR_FADE = 2500;
const TEXT_EVERY = 0.25;
const STEM = 14;

const PHASE: Record<TruckState['phase'], [string, Level]> = {
  'to-load': ['EMPTY · RETURN', 'ok'],
  queued: ['QUEUED', 'idle'],
  loading: ['LOADING', 'ok'],
  hauling: ['LOADED · HAUL', 'ok'],
  dumping: ['DUMPING', 'ok'],
};

function truckStatus(t: TruckState): [string, Level] {
  if (telemetry.simTime < t.speedingUntil) return ['OVERSPEED', 'alarm'];
  if (t.fatigue > 0.75) return ['DRIVER FATIGUE', 'alarm'];
  if (t.fuel < 12) return ['LOW FUEL', 'alarm'];
  if (t.engineTemp > 104) return ['ENGINE HOT', 'alarm'];
  if (t.health < 70) return ['SERVICE DUE', 'warn'];
  if (t.fuel < 25) return [`FUEL ${Math.round(t.fuel)}%`, 'warn'];
  if (t.fatigue > 0.5) return ['FATIGUE RISK', 'warn'];
  return PHASE[t.phase];
}

function machineStatus(id: string): [string, Level] {
  const p = telemetry.plant;
  if (id === 'WL-01') {
    return telemetry.coalFleet.some((t) => t.phase === 'loading') ? ['LOADING TIPPER', 'ok'] : ['WAITING', 'idle'];
  }
  const i = id === 'EX-01' ? 0 : 1;
  const h = p.excavatorHealth[i];
  if (h < 80) return ['MAINTENANCE DUE', 'alarm'];
  if (h < 90) return ['SERVICE SOON', 'warn'];
  return [i === 0 ? 'LOADING COAL' : 'OB STRIPPING', 'ok'];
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
    for (const t of telemetry.fleet) this.add(t.id, 'truck', 6.2);
    for (const t of telemetry.coalFleet) this.add(t.id, 'truck', 4.6);
    this.add('EX-01', 'machine', 10);
    this.add('EX-02', 'machine', 10);
    this.add('WL-01', 'machine', 5.2);
  }

  private add(id: string, kind: Tag['kind'], lift: number) {
    const el = document.createElement('div');
    el.className = 'vtag';
    el.innerHTML =
      '<div class="vtag-inner"><div class="vtag-card"><div class="vtag-head"><span class="vtag-id"></span><span class="vtag-speed"></span></div>' +
      '<div class="vtag-status"><i></i><span></span></div><div class="vtag-detail"></div></div><div class="vtag-stem"></div></div>';
    const tag: Tag = {
      id,
      kind,
      lift,
      el,
      card: el.querySelector('.vtag-card')!,
      size: { w: 0, h: 0 },
      idEl: el.querySelector('.vtag-id')!,
      speedEl: el.querySelector('.vtag-speed')!,
      statusEl: el.querySelector('.vtag-status span')!,
      detailEl: el.querySelector('.vtag-detail')!,
      prev: new THREE.Vector3(),
      hasPrev: false,
      speed: 0,
      shown: false,
      open: false,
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

  update(dt: number, camera: THREE.PerspectiveCamera, worldOffset: THREE.Vector3) {
    if (!this.enabled) return;
    const st = useTwinStore.getState();
    const openId = st.hovered;
    const w = this.root.clientWidth;
    const h = this.root.clientHeight;
    this.textClock += dt;
    const refreshText = this.textClock >= TEXT_EVERY;
    if (refreshText) this.textClock = 0;
    const camPos = camera.position;

    // Unacknowledged alerts escalate a tag to the alert colour.
    const alerted = new Map<string, string>();
    if (refreshText) {
      for (const a of st.alerts) if (!a.acknowledged && a.entityId && !alerted.has(a.entityId)) alerted.set(a.entityId, a.title);
    }

    for (const t of this.tags) {
      if (t.kind === 'truck' && !t.truck) {
        t.truck = telemetry.fleet.find((f) => f.id === t.id) ?? telemetry.coalFleet.find((f) => f.id === t.id);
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
        let [label, level] = t.truck ? truckStatus(t.truck) : machineStatus(t.id);
        const alert = alerted.get(t.id);
        if (alert && level !== 'alarm') {
          label = 'ACTIVE ALERT';
          level = 'alarm';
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
      // Screen rect of the card (stem excluded), for hit-testing.
      t.rect.w = t.size.w * scale;
      t.rect.h = t.size.h * scale;
      t.rect.x = sx - t.rect.w / 2;
      t.rect.y = sy - (t.size.h + STEM) * scale;
    }
  }

  private fillDetail(t: Tag, alert: string | undefined) {
    const m = telemetry.getEntityMetrics(t.id);
    if (!m) return;
    const rows = m.metrics
      .filter((r) => r.label !== 'Speed' && r.label !== 'Elevation')
      .slice(0, 5)
      .map((r) => {
        const bar = r.bar !== undefined ? `<b class="vtag-bar"><b style="width:${Math.round(Math.min(1, Math.max(0, r.bar)) * 100)}%"></b></b>` : '';
        return `<div class="vtag-row${r.level && r.level !== 'ok' ? ` lv-${r.level}` : ''}"><span>${esc(r.label)}</span><em>${esc(r.value)}${r.unit ? ` <small>${esc(r.unit)}</small>` : ''}</em>${bar}</div>`;
      })
      .join('');
    t.detailEl.innerHTML =
      `<div class="vtag-kind">${esc(m.kind)}</div>` +
      `<div class="vtag-phase">${esc(m.status)}</div>` +
      (alert ? `<div class="vtag-alert">${esc(alert)}</div>` : '') +
      rows +
      `<div class="vtag-foot">Health ${Math.round(m.health)}% · click to inspect</div>`;
  }

  dispose() {
    this.root.remove();
  }
}
