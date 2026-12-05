import * as THREE from 'three';
import { useTwinStore, type TwinAlert } from '../../store/useTwinStore';

/**
 * Labels over alert rings and glowing objects that have no vehicle tag, so a
 * ring always says why it is there. Uses the vehicle-tag styling; hovering
 * expands the detail, clicking opens the object (or flies to the location).
 */

const RANK = { critical: 2, warning: 1, info: 0 } as const;
const FAR = 4000;
const STEM = 14;

interface Pin {
  key: string;
  alerts: TwinAlert[];
  el: HTMLDivElement;
  card: HTMLDivElement;
  title: HTMLSpanElement;
  status: HTMLSpanElement;
  detail: HTMLDivElement;
  pos: THREE.Vector3;
  shown: boolean;
  open: boolean;
  below: boolean;
  size: { w: number; h: number };
  rect: { x: number; y: number; w: number; h: number };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export class AlertTags {
  readonly root = document.createElement('div');
  private pins = new Map<string, Pin>();
  private src: TwinAlert[] | null = null;
  private v = new THREE.Vector3();
  private hoverKey: string | null = null;
  private clock = 0;

  constructor(
    container: HTMLElement,
    private entityPosition: (id: string, out: THREE.Vector3) => boolean,
    /** Entities that already carry their own tag (vehicles): skipped here. */
    private hasOwnTag: (id: string) => boolean,
  ) {
    this.root.className = 'vtag-layer';
    container.appendChild(this.root);
  }

  private sync(alerts: TwinAlert[]) {
    this.src = alerts;
    // One pin per object, or per alert when it is only a location.
    const groups = new Map<string, TwinAlert[]>();
    for (const a of alerts) {
      if (a.acknowledged || (a.entityId && this.hasOwnTag(a.entityId))) continue;
      const key = a.entityId ?? a.id;
      const g = groups.get(key);
      if (g) g.push(a);
      else groups.set(key, [a]);
    }
    for (const [key, pin] of this.pins) {
      if (!groups.has(key)) {
        pin.el.remove();
        this.pins.delete(key);
      }
    }
    for (const [key, list] of groups) {
      list.sort((a, b) => RANK[b.severity] - RANK[a.severity] || b.ts - a.ts);
      let pin = this.pins.get(key);
      if (!pin) pin = this.make(key);
      pin.alerts = list;
      this.fill(pin);
    }
  }

  private make(key: string): Pin {
    const el = document.createElement('div');
    el.className = 'vtag vtag-pin';
    el.innerHTML =
      '<div class="vtag-inner"><div class="vtag-card"><div class="vtag-head"><span class="vtag-id"></span></div>' +
      '<div class="vtag-status"><i></i><span></span></div><div class="vtag-detail"></div></div><div class="vtag-stem"></div></div>';
    el.style.display = 'none';
    this.root.appendChild(el);
    const pin: Pin = {
      key,
      alerts: [],
      el,
      card: el.querySelector('.vtag-card')!,
      title: el.querySelector('.vtag-id')!,
      status: el.querySelector('.vtag-status span')!,
      detail: el.querySelector('.vtag-detail')!,
      pos: new THREE.Vector3(),
      shown: false,
      open: false,
      below: false,
      size: { w: 0, h: 0 },
      rect: { x: 0, y: 0, w: 0, h: 0 },
    };
    this.pins.set(key, pin);
    return pin;
  }

  private fill(pin: Pin) {
    const top = pin.alerts[0];
    const n = pin.alerts.length;
    pin.title.textContent = n > 1 ? `${top.title}  +${n - 1}` : top.title;
    const where = top.entityId ? `${top.entityId} · ` : '';
    pin.status.textContent = `${top.severity.toUpperCase()} · ${where}${top.source.split(' · ')[0]}`;
    pin.el.classList.toggle('lv-alarm', top.severity === 'critical');
    pin.el.classList.toggle('lv-alert', top.severity !== 'critical');
    const now = Date.now();
    pin.detail.innerHTML =
      pin.alerts
        .map((a) => {
          const s = Math.max(0, Math.round((now - a.ts) / 1000));
          const ago = s < 60 ? `${s}s ago` : `${Math.floor(s / 60)}m ago`;
          return (
            `<div class="vtag-alert lv-${a.severity}"><strong>${esc(a.title)}</strong> <small>${ago}</small><br>${esc(a.detail)}` +
            `<br><small>${a.severity.toUpperCase()} · conf ${Math.round(a.confidence * 100)}% · ${esc(a.source)}</small></div>`
          );
        })
        .join('') + `<div class="vtag-foot">${top.entityId ? `Click to inspect ${esc(top.entityId)}` : 'Click to fly to the alert'}</div>`;
    pin.size.w = 0;
  }

  /** The pin under a client-space point. */
  hitTest(clientX: number, clientY: number): Pin | null {
    const box = this.root.getBoundingClientRect();
    const x = clientX - box.left;
    const y = clientY - box.top;
    let best: Pin | null = null;
    for (const p of this.pins.values()) {
      if (!p.shown) continue;
      const r = p.rect;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h && (!best || p.open)) best = p;
    }
    return best;
  }

  setHover(pin: Pin | null) {
    this.hoverKey = pin?.key ?? null;
  }

  /** Click on a pin: open its object in the inspector, or fly to a location-only alert. */
  activate(pin: Pin, flyToAlert: (id: string) => void) {
    const top = pin.alerts[0];
    const st = useTwinStore.getState();
    if (top.entityId) {
      st.select({ id: top.entityId, kind: top.entityId.startsWith('SP-') ? 'stockpile' : top.entityId.startsWith('BG-') ? 'barge' : 'machine' });
    } else {
      flyToAlert(top.id);
      st.setFeedOpen(true);
    }
  }

  hideAll() {
    for (const p of this.pins.values()) {
      if (p.shown) {
        p.el.style.display = 'none';
        p.shown = false;
      }
    }
  }

  update(dt: number, camera: THREE.PerspectiveCamera, worldOffset: THREE.Vector3, headerPx: number) {
    const st = useTwinStore.getState();
    if (st.alerts !== this.src) this.sync(st.alerts);
    this.clock += dt;
    const refresh = this.clock > 5;
    if (refresh) this.clock = 0;
    const w = this.root.clientWidth;
    const h = this.root.clientHeight;
    for (const pin of this.pins.values()) {
      if (refresh) this.fill(pin);
      const top = pin.alerts[0];
      const v = this.v;
      if (top.entityId && this.entityPosition(top.entityId, v)) v.y += top.entityId.startsWith('SP-') ? 30 : 16;
      else v.set(top.position[0], top.position[1] + 10, top.position[2]);
      v.add(worldOffset);
      const dist = v.distanceTo(camera.position);
      const open = pin.key === this.hoverKey;
      v.project(camera);
      const visible = (open || dist < FAR) && v.z < 1 && v.z > -1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      if (!visible) {
        if (pin.shown) {
          pin.el.style.display = 'none';
          pin.shown = false;
        }
        continue;
      }
      if (!pin.shown) {
        pin.el.style.display = '';
        pin.shown = true;
      }
      if (open !== pin.open) {
        pin.open = open;
        pin.el.classList.toggle('is-open', open);
        pin.size.w = 0;
      }
      const sx = (v.x * 0.5 + 0.5) * w;
      const sy = (-v.y * 0.5 + 0.5) * h;
      const scale = open ? 1 : THREE.MathUtils.clamp(900 / dist, 0.85, 1.05);
      if (pin.size.w === 0) {
        pin.size.w = pin.card.offsetWidth;
        pin.size.h = pin.card.offsetHeight;
      }
      const below = sy - (pin.size.h + STEM) * scale < headerPx;
      if (below !== pin.below) {
        pin.below = below;
        pin.el.classList.toggle('is-below', below);
      }
      pin.el.style.transform = `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0) scale(${scale.toFixed(3)})`;
      pin.el.style.zIndex = String(open ? 100001 : 50000 + RANK[top.severity] * 1000);
      pin.rect.w = pin.size.w * scale;
      pin.rect.h = pin.size.h * scale;
      pin.rect.x = sx - pin.rect.w / 2;
      pin.rect.y = below ? sy + STEM * scale : sy - (pin.size.h + STEM) * scale;
    }
  }

  dispose() {
    this.root.remove();
  }
}
