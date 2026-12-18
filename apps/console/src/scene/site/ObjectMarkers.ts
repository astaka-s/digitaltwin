import * as THREE from 'three';
import type { Level, MarkerShape, ObjectTypeDef, PackageDef, PinDef } from '@platform/contracts';
import { heightAt } from '../terrain/heightfield';
import { box, cyl, makeLabel, mesh, tagPickable, updateLabel } from '../core/builders';
import type { Zone } from '../core/zone';
import { twin } from '../../twin/platform';
import { loadModel } from './SiteLayer';
import { Glide } from '../../twin/glide';

/**
 * Objects of the types added through the Studio, on the 3D site: a marker
 * shape (pin, cabinet, mast…) or a library model per object, at its pin or at
 * the position its data gives, with a status light and a tag (its id and one
 * value). Clicking one opens its card. Each type's layer can be hidden from
 * Vision's View menu.
 */

const LIGHT: Record<Level | 'none', number> = { ok: 0x2dd4bf, warn: 0xf5a524, alarm: 0xef4444, none: 0x6b7280 };
/** No data for this long: the light goes grey. */
const STALE_MS = 120_000;

interface Item {
  id: string;
  type: string;
  group: THREE.Group;
  light: THREE.MeshBasicMaterial;
  label: THREE.Sprite;
  top: number;
  text: string;
  /** Its newest position from data, when it has one (it glides there). */
  fix?: THREE.Vector3;
  /** Faces where it travels (no fixed heading on its pin). */
  turns?: boolean;
}

const RANK: Record<Level, number> = { ok: 0, warn: 1, alarm: 2 };

export class ObjectMarkers implements Zone {
  readonly name = 'object-markers';
  readonly root = new THREE.Group();
  private types = new Map<string, ObjectTypeDef>();
  private pins = new Map<string, PinDef>();
  private models = new Map<string, THREE.Group | null>();
  private items = new Map<string, Item>();
  private hidden = new Set<string>();
  private last = 0;
  private glide = new Glide();
  private gen = 0;

  constructor() {
    this.root.name = 'object-markers';
  }

  /** The published definition: which types have a display, and the pins. Everything is rebuilt. */
  load(def: PackageDef) {
    const gen = ++this.gen;
    this.types = new Map(def.objectTypes.filter((t) => t.display && t.render3d && t.render3d.kind !== 'none').map((t) => [t.id, t]));
    this.pins = new Map((def.site?.pins ?? []).map((p) => [p.objectId, p]));
    for (const it of this.items.values()) this.drop(it);
    this.items.clear();
    this.last = 0;
    // Library models load once; objects of the type appear when theirs is ready.
    for (const t of this.types.values()) {
      const r = t.render3d;
      if (r?.kind !== 'model') continue;
      const a = def.site?.assets.find((x) => x.id === r.assetId);
      if (!a || this.models.has(a.file.key)) continue;
      this.models.set(a.file.key, null);
      void loadModel(a.file.key)
        .then((m) => gen === this.gen && this.models.set(a.file.key, m))
        .catch(() => {});
    }
    this.modelKeys = new Map([...this.types.values()].flatMap((t) => (t.render3d?.kind === 'model' ? [[t.id, def.site?.assets.find((x) => x.id === (t.render3d as { assetId: string }).assetId)?.file.key ?? '']] : [])));
  }
  private modelKeys = new Map<string, string>();

  /** Layers people switched off in the View menu. */
  setHiddenLayers(layers: string[]) {
    this.hidden = new Set(layers);
    for (const it of this.items.values()) it.group.visible = !this.hidden.has(this.layerOf(it.type));
  }

  /** The layer of a type (its display layer, else its category or plural). */
  layerOf(type: string) {
    const t = this.types.get(type);
    return t?.display?.layer ?? t?.category ?? t?.plural ?? type;
  }

  update() {
    // Every frame: moving objects glide between their fixes.
    const t = performance.now() / 1000;
    for (const [id, it] of this.items) {
      if (!it.fix) continue;
      if (this.glide.step(id, it.fix, t, it.group.position)) {
        it.group.position.y = heightAt(it.group.position.x, it.group.position.z);
        const d = this.glide.direction(id);
        if (d && it.turns) it.group.rotation.y = Math.atan2(-d.z, d.x);
      }
    }
    // Twice a second, on the wall clock: data keeps arriving while the simulation is paused.
    const now = Date.now();
    if (now - this.last < 500) return;
    this.last = now;
    const seen = new Set<string>();
    for (const t of this.types.values()) {
      const d = t.display!;
      const objs = twin.objects.list(t.id);
      const ids = new Set(objs.map((o) => o.id));
      // Placed objects show before their first data (grey light).
      if (d.position.from === 'fixed') for (const p of this.pins.values()) if (p.type === t.id) ids.add(p.objectId);
      for (const id of ids) {
        const o = twin.objects.get(id);
        const at = this.where(t, id, o?.props);
        if (!at) continue;
        let it = this.items.get(id);
        if (!it || it.type !== t.id) {
          if (it) this.drop(it);
          const made = this.make(t, id);
          if (!made) continue;
          it = made;
          this.items.set(id, it);
        }
        seen.add(id);
        const pin = this.pins.get(id);
        // From its data: glide to it (every frame, above); a pin stays put.
        if (d.position.from === 'property') {
          if (!it.fix) {
            it.fix = new THREE.Vector3(at.x, at.y, at.z);
            it.group.position.copy(it.fix);
          } else it.fix.set(at.x, at.y, at.z);
          it.turns = pin?.heading === undefined;
        } else it.group.position.set(at.x, at.y, at.z);
        if (pin?.heading !== undefined) it.group.rotation.y = THREE.MathUtils.degToRad(90 - pin.heading);
        const card = o ? twin.describe(id) : null;
        const level = !o || now - o.updatedAt > STALE_MS ? 'none' : (card?.statusLevel ?? worst(card?.metrics.map((m) => m.level)));
        it.light.color.setHex(LIGHT[level ?? 'ok']);
        const tagP = d.tagProperty ? t.properties.find((p) => p.id === d.tagProperty) : undefined;
        const m = tagP && card?.metrics.find((x) => x.id === tagP.id);
        const v = tagP && o ? (m ? `${m.value}${m.unit ? ` ${m.unit}` : ''}` : fmt(o.props[tagP.id], tagP.unit)) : !o ? 'no data yet' : undefined;
        const sub = v === undefined ? undefined : tagP && o ? `${tagP.label} ${v}` : v;
        const text = `${card?.id ?? id}|${sub ?? ''}`;
        if (text !== it.text) {
          updateLabel(it.label, card?.id ?? id, sub);
          it.text = text;
        }
        it.group.visible = !this.hidden.has(this.layerOf(t.id));
      }
    }
    for (const [id, it] of this.items) if (!seen.has(id)) (this.drop(it), this.items.delete(id), this.glide.forget(id));
  }

  entityPosition(id: string, out: THREE.Vector3) {
    const it = this.items.get(id);
    if (!it || !it.group.visible) return false;
    out.copy(it.group.position).setY(it.group.position.y + it.top * 0.6);
    return true;
  }

  /** Where an object is: its position value ([x, y, z] site metres) or its pin; on the ground. */
  private where(t: ObjectTypeDef, id: string, props?: Record<string, unknown>) {
    const pos = t.display!.position;
    if (pos.from === 'property') {
      const v = props?.[pos.property];
      if (!Array.isArray(v) || v.length < 3 || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
      return { x: v[0], y: heightAt(v[0], v[2]), z: v[2] };
    }
    const p = this.pins.get(id);
    return p ? { x: p.x, y: heightAt(p.x, p.z), z: p.z } : null;
  }

  private make(t: ObjectTypeDef, id: string): Item | null {
    const r = t.render3d!;
    const g = new THREE.Group();
    g.name = `object-${id}`;
    let top: number;
    if (r.kind === 'model') {
      const m = this.models.get(this.modelKeys.get(t.id) ?? '');
      if (!m) return null;
      const c = m.clone();
      c.scale.setScalar(r.scale ?? 1);
      c.userData.shared = true;
      g.add(c);
      top = new THREE.Box3().setFromObject(c).max.y || 6;
    } else {
      const shape = r.kind === 'marker' ? (r.shape ?? 'pin') : 'pin';
      const size = r.kind === 'marker' ? (r.size ?? 8) : 8;
      const color = r.kind === 'marker' ? (r.color ?? '#33d1ff') : '#33d1ff';
      top = buildShape(g, shape, size, color);
    }
    const light = new THREE.MeshBasicMaterial({ color: LIGHT.none, toneMapped: false, fog: false });
    const bulb = mesh(new THREE.SphereGeometry(Math.min(1.4, Math.max(0.5, top * 0.05)), 14, 10), light, false);
    bulb.position.y = top + Math.min(1.4, Math.max(0.5, top * 0.05));
    g.add(bulb);
    const label = makeLabel(id, { px: 0.8, color: '#e5e7eb' });
    label.position.y = top + Math.max(3, top * 0.45);
    label.userData.flyTo = { entity: id };
    g.add(label);
    tagPickable(g, id, 'machine');
    this.root.add(g);
    return { id, type: t.id, group: g, light, label, top, text: '' };
  }

  private drop(it: Item) {
    this.root.remove(it.group);
    // Marker geometry is the item's own; a library model's is shared by every copy.
    const free = (o: THREE.Object3D) => {
      if (o.userData.shared) return;
      (o as THREE.Mesh).geometry?.dispose();
      o.children.forEach(free);
    };
    free(it.group);
    (it.label.material as THREE.SpriteMaterial).map?.dispose();
  }
}

const worst = (levels: (Level | undefined)[] = []): Level | undefined => levels.reduce<Level | undefined>((w, l) => (l && (!w || RANK[l] > RANK[w]) ? l : w), undefined);

const fmt = (v: unknown, unit?: string) => (v === undefined || v === null ? '—' : typeof v === 'number' ? `${Math.round(v * 10) / 10}${unit ? ` ${unit}` : ''}` : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v));

/** A marker shape, standing on y = 0. Returns its height. */
function buildShape(g: THREE.Group, shape: MarkerShape, S: number, color: string): number {
  const body = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.25 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xb8c0c8, roughness: 0.5, metalness: 0.6 });
  const base = new THREE.MeshStandardMaterial({ color: 0x5b6470, roughness: 0.9 });
  switch (shape) {
    case 'cabinet':
      g.add(box(S * 0.7, 0.25, S * 0.5, base, 0, 0.125, 0));
      g.add(box(S * 0.6, S, S * 0.4, body, 0, S / 2 + 0.25, 0));
      return S + 0.25;
    case 'mast':
      g.add(cyl(S * 0.05, S * 0.09, S * 3, steel, 8, 0, S * 1.5, 0));
      g.add(box(S * 0.35, S * 0.5, S * 0.2, body, S * 0.12, S * 2.6, 0));
      return S * 3;
    case 'pole':
      g.add(cyl(S * 0.05, S * 0.07, S * 1.6, steel, 8, 0, S * 0.8, 0));
      g.add(box(S * 0.3, S * 0.3, S * 0.3, body, 0, S * 1.6, 0));
      return S * 1.75;
    case 'tank':
      g.add(cyl(S * 0.45, S * 0.45, S * 0.85, body, 24, 0, S * 0.425, 0));
      g.add(cyl(S * 0.02, S * 0.45, S * 0.15, steel, 24, 0, S * 0.925, 0));
      return S;
    case 'pump': {
      g.add(box(S * 0.9, S * 0.15, S * 0.5, base, 0, S * 0.075, 0));
      const m = cyl(S * 0.2, S * 0.2, S * 0.55, body, 18, -S * 0.15, S * 0.38, 0);
      m.rotation.z = Math.PI / 2;
      g.add(m);
      g.add(cyl(S * 0.16, S * 0.16, S * 0.22, steel, 18, S * 0.28, S * 0.36, 0));
      return S * 0.6;
    }
    case 'box':
      g.add(box(S, S * 0.6, S * 0.8, body, 0, S * 0.3, 0));
      return S * 0.6;
    case 'pin':
    default:
      g.add(cyl(S * 0.03, S * 0.03, S * 0.8, steel, 8, 0, S * 0.4, 0));
      g.add(mesh(new THREE.SphereGeometry(S * 0.14, 16, 12), body).translateY(S * 0.8));
      return S * 0.95;
  }
}
