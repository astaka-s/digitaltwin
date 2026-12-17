import * as THREE from 'three';
import type { TwinAlert } from '../../store/useTwinStore';
import { isVehicle } from '../../twin/platform';

/**
 * Makes the alerted object itself glow: every mesh belonging to the alert's
 * entity gets a pulsing emissive copy of its material (red = critical,
 * orange = warning/info). Trucks are instanced, so they are tinted per
 * instance through the haul zone instead.
 */

export const ALERT_COLORS = {
  critical: new THREE.Color('#ff2a1a'),
  warning: new THREE.Color('#ff7a12'),
  info: new THREE.Color('#ff7a12'),
} as const;

/** Entities whose alert is shown by a dedicated in-scene effect (no glow, no marker). */
const SELF_SIGNALLING = new Set(['HW-NORTH']);

interface Lit {
  mesh: THREE.Mesh;
  original: THREE.Material;
  glow: THREE.Material;
}

export class ObjectHighlights {
  private index = new Map<string, THREE.Mesh[]>();
  private lit = new Map<string, { color: THREE.Color; severity: TwinAlert['severity']; parts: Lit[] }>();
  private active: TwinAlert[] = [];

  constructor(
    private world: THREE.Object3D,
    private fleets: { truckAlerts: Map<string, THREE.Color> }[],
  ) {
    this.reindex();
  }

  /** Map entity/alert ids to meshes (call after static batching). */
  reindex() {
    this.index.clear();
    this.world.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || o.userData.noXray) return;
      let id: string | undefined;
      for (let p: THREE.Object3D | null = o; p && !id; p = p.parent) id = p.userData.alertId ?? p.userData.entityId;
      if (!id) return;
      const list = this.index.get(id) ?? [];
      list.push(m);
      this.index.set(id, list);
    });
  }

  /** True when an alert can be shown on (or by) a real object, so no ground marker is needed. */
  hasTarget(a: TwinAlert) {
    const id = a.entityId;
    if (!id) return false;
    return isVehicle(id) || SELF_SIGNALLING.has(id) || this.index.has(id);
  }

  sync(alerts: TwinAlert[]) {
    this.active = alerts.filter((a) => !a.acknowledged && a.entityId && !SELF_SIGNALLING.has(a.entityId));
    // Highest severity wins when an entity has several open alerts.
    const want = new Map<string, TwinAlert['severity']>();
    const rank = { critical: 2, warning: 1, info: 0 } as const;
    for (const a of this.active) {
      const cur = want.get(a.entityId!);
      if (cur === undefined || rank[a.severity] > rank[cur]) want.set(a.entityId!, a.severity);
    }

    const trucks = new Map<string, THREE.Color>();
    // Instanced trucks are tinted by their fleet; a vehicle drawn as its own model (excavator, tug…) glows like any object.
    const tinted = (id: string) => isVehicle(id) && !this.index.has(id);
    for (const [id, sev] of want) if (tinted(id)) trucks.set(id, ALERT_COLORS[sev]);
    for (const f of this.fleets) f.truckAlerts = trucks;

    for (const [id, entry] of this.lit) {
      if (want.get(id) !== entry.severity) this.unlight(id);
    }
    for (const [id, sev] of want) {
      if (tinted(id) || this.lit.has(id)) continue;
      const meshes = this.index.get(id);
      if (!meshes) continue;
      const color = ALERT_COLORS[sev];
      const parts: Lit[] = meshes.map((mesh) => {
        const original = mesh.material as THREE.Material;
        const glow = original.clone();
        const g = glow as THREE.MeshStandardMaterial;
        if (g.emissive) g.emissive.copy(color);
        else if ((glow as THREE.MeshBasicMaterial).color) (glow as THREE.MeshBasicMaterial).color.copy(color);
        mesh.material = glow;
        return { mesh, original, glow };
      });
      this.lit.set(id, { color, severity: sev, parts });
    }
  }

  private unlight(id: string) {
    const entry = this.lit.get(id);
    if (!entry) return;
    for (const p of entry.parts) {
      if (p.mesh.material === p.glow) p.mesh.material = p.original;
      p.glow.dispose();
    }
    this.lit.delete(id);
  }

  /** Remove all glows (before a view-grade material swap); `sync` re-applies them. */
  clear() {
    for (const id of [...this.lit.keys()]) this.unlight(id);
    for (const f of this.fleets) f.truckAlerts = new Map();
  }

  resync() {
    this.sync(this.active);
  }

  update(wall: number) {
    for (const entry of this.lit.values()) {
      const fast = entry.severity === 'critical';
      const pulse = 0.5 + 0.5 * Math.sin(wall * (fast ? 5 : 3));
      for (const p of entry.parts) {
        const g = p.glow as THREE.MeshStandardMaterial;
        if (g.emissive) g.emissiveIntensity = 0.25 + pulse * 0.85;
      }
    }
  }
}
