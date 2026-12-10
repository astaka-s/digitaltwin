import * as THREE from 'three';
import { NetworkSim } from '@platform/coal-mining';
import { heightAt } from '../terrain/heightfield';
import { cyl, box, makeLabel, mesh, tagPickable, updateLabel } from '../core/builders';
import type { Zone, ZoneContext } from '../core/zone';
import { twin } from '../../twin/platform';

/**
 * The site network in 3D: a mast (radios) or a cabinet (routers, switches)
 * per node with a status light, fibre runs along the ground and microwave
 * hops between mast tops. Colours follow each element's status in the twin:
 * up, degraded, down (blinking) or unreachable (grey). Shown with the
 * Network view mode (N).
 */

const COLOR = { up: 0x2dd4bf, degraded: 0xf5a524, down: 0xef4444, unreachable: 0x6b7280 } as const;
type Status = keyof typeof COLOR;
const MAST = 32;

interface Item {
  id: string;
  mats: THREE.MeshBasicMaterial[];
  at: THREE.Vector3;
  label?: THREE.Sprite;
  status?: Status;
}

export class NetworkLayer implements Zone {
  readonly name = 'network';
  readonly root = new THREE.Group();
  private items: Item[] = [];
  private acc = 0;

  constructor() {
    this.root.name = 'network';
    const top = new Map<string, THREE.Vector3>();
    const cabinetMat = new THREE.MeshStandardMaterial({ color: 0x9aa4ad, roughness: 0.6, metalness: 0.4 });
    const mastMat = new THREE.MeshStandardMaterial({ color: 0xb8c0c8, roughness: 0.5, metalness: 0.6 });
    for (const n of NetworkSim.nodes) {
      const [x, z] = n.at;
      const y = heightAt(x, z);
      const g = new THREE.Group();
      g.position.set(x, y, z);
      const light = new THREE.MeshBasicMaterial({ color: COLOR.up, toneMapped: false, fog: false });
      if (n.type === 'radio') {
        g.add(cyl(0.5, 0.9, MAST, mastMat, 6, 0, MAST / 2, 0));
        g.add(box(2.2, 3.2, 0.5, mastMat, 0.9, MAST - 3, 0));
        g.add(mesh(new THREE.SphereGeometry(2.4, 14, 10), light, false).translateY(MAST + 2));
        top.set(n.id, new THREE.Vector3(x, y + MAST, z));
      } else {
        g.add(box(n.type === 'router' ? 4 : 3, 3, 2, cabinetMat, 0, 1.5, 0));
        g.add(cyl(0.2, 0.2, 10, mastMat, 6, 1.6, 5, 0));
        g.add(mesh(new THREE.SphereGeometry(1.8, 14, 10), light, false).translateY(11.5));
        top.set(n.id, new THREE.Vector3(x, y + 10, z));
      }
      const label = makeLabel(n.id, { px: 0.8, color: '#2dd4bf' });
      label.position.set(0, (n.type === 'radio' ? MAST : 10) + 9, 0);
      label.userData.flyTo = { entity: n.id };
      g.add(label);
      tagPickable(g, n.id, 'machine');
      label.userData.noPick = true;
      this.root.add(g);
      this.items.push({ id: n.id, mats: [light], at: top.get(n.id)!, label });
    }
    for (const l of NetworkSim.links) {
      const a = top.get(l.from)!;
      const b = top.get(l.to)!;
      const mat = new THREE.MeshBasicMaterial({ color: COLOR.up, transparent: true, opacity: 0.9, toneMapped: false, fog: false, depthWrite: false });
      let path: THREE.Curve<THREE.Vector3>;
      if (l.type === 'radio-link') path = new THREE.LineCurve3(a, b);
      else {
        // Fibre follows the ground, a little above it.
        const pts: THREE.Vector3[] = [];
        const n = Math.max(2, Math.ceil(a.distanceTo(b) / 40));
        for (let i = 0; i <= n; i++) {
          const x = a.x + ((b.x - a.x) * i) / n;
          const z = a.z + ((b.z - a.z) * i) / n;
          pts.push(new THREE.Vector3(x, heightAt(x, z) + 1.2, z));
        }
        path = new THREE.CatmullRomCurve3(pts);
      }
      const len = a.distanceTo(b);
      const tube = mesh(new THREE.TubeGeometry(path, Math.max(8, Math.ceil(len / 40)), l.type === 'radio-link' ? 1.4 : 0.9, 6, false), mat, false);
      tagPickable(tube, l.id, 'machine');
      this.root.add(tube);
      const mid = path.getPoint(0.5);
      this.items.push({ id: l.id, mats: [mat], at: mid });
    }
    this.root.traverse((o) => (o.userData.noXray = true));
  }

  setVisible(on: boolean) {
    this.root.visible = on;
  }

  entityPosition(id: string, out: THREE.Vector3) {
    const it = this.items.find((x) => x.id === id);
    if (!it) return false;
    out.copy(it.at);
    return true;
  }

  update(_dt: number, ctx: ZoneContext) {
    if (!this.root.visible) return;
    this.acc += 1;
    const blink = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(ctx.wall * 8));
    for (const it of this.items) {
      if (this.acc % 15 === 0 || it.status === undefined) {
        const o = twin.get(it.id);
        const s = (o?.props.status as Status | undefined) ?? 'unreachable';
        if (s !== it.status) {
          it.status = s;
          for (const m of it.mats) m.color.setHex(COLOR[s] ?? COLOR.unreachable);
          if (it.label) updateLabel(it.label, s === 'up' ? it.id : `${it.id} · ${s.toUpperCase()}`);
        }
      }
      if (it.status === 'down') for (const m of it.mats) (m.transparent = true), (m.opacity = blink);
      else for (const m of it.mats) if (m.transparent) m.opacity = 0.9;
    }
  }
}
