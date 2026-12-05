import * as THREE from 'three';
import type { TwinAlert } from '../../store/useTwinStore';
import { isTruckId } from '../../data/mockTelemetryStream';

/**
 * Fallback alert markers for events with no 3D object (e.g. an untracked light
 * vehicle): a soft glowing disc on the ground with a crisp outline ring
 * and one ring rippling outward. Red for critical, orange for warning/info.
 * Markers attached to moving entities (trucks) follow them each frame.
 */

const SEVERITY: Record<string, THREE.Color> = {
  critical: new THREE.Color('#ff3b30'),
  warning: new THREE.Color('#ff8a1f'),
  info: new THREE.Color('#ff8a1f'),
};

interface Beacon {
  alert: TwinAlert;
  group: THREE.Group;
  glow: THREE.Mesh;
  outline: THREE.Mesh;
  ripple: THREE.Mesh;
  born: number;
  radius: number;
}

function glowTexture() {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.12)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  return new THREE.CanvasTexture(c);
}

const discGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
const ringGeo = new THREE.RingGeometry(0.9, 1, 64).rotateX(-Math.PI / 2);
let glowTex: THREE.Texture | null = null;

export class AlertBeacons {
  readonly root = new THREE.Group();
  private beacons = new Map<string, Beacon>();
  private tmp = new THREE.Vector3();

  constructor(
    private resolve: (id: string, out: THREE.Vector3) => boolean,
    /** Alerts shown on a real object get no ground marker. */
    private hasTarget: (a: TwinAlert) => boolean,
  ) {
    this.root.name = 'AlertBeacons';
  }

  sync(alerts: TwinAlert[], wall: number) {
    glowTex ??= glowTexture();
    const live = new Set<string>();
    for (const a of alerts) {
      if (a.acknowledged || this.hasTarget(a)) continue;
      live.add(a.id);
      if (this.beacons.has(a.id)) continue;
      const color = SEVERITY[a.severity];
      // depthTest off so the marker stays readable on slopes and under structures.
      const mat = (map: THREE.Texture | null) =>
        new THREE.MeshBasicMaterial({
          color,
          map,
          transparent: true,
          depthWrite: false,
          depthTest: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          fog: false,
          toneMapped: false,
        });
      const g = new THREE.Group();
      const glow = new THREE.Mesh(discGeo, mat(glowTex));
      const outline = new THREE.Mesh(ringGeo, mat(null));
      const ripple = new THREE.Mesh(ringGeo, mat(null));
      g.add(glow, outline, ripple);
      g.traverse((o) => {
        o.userData.noXray = true;
        o.userData.noPick = true;
        o.renderOrder = 20;
      });
      this.root.add(g);
      const radius = a.entityId?.startsWith('HT-') ? 9 : a.entityId?.startsWith('DT-') ? 6 : a.kind === 'highwall-movement' ? 22 : 12;
      this.beacons.set(a.id, { alert: a, group: g, glow, outline, ripple, born: wall, radius });
    }
    for (const [id, b] of this.beacons) {
      if (!live.has(id)) {
        this.root.remove(b.group);
        for (const m of [b.glow, b.outline, b.ripple]) (m.material as THREE.Material).dispose();
        this.beacons.delete(id);
      }
    }
  }

  update(wall: number) {
    for (const b of this.beacons.values()) {
      const a = b.alert;
      if (isTruckId(a.entityId) && this.resolve(a.entityId!, this.tmp)) {
        b.group.position.copy(this.tmp);
      } else {
        b.group.position.set(a.position[0], a.position[1] - 2, a.position[2]);
      }
      b.group.position.y += 0.3;
      const intro = Math.min(1, (wall - b.born) * 2.5);
      const critical = a.severity === 'critical';
      const pulse = 0.5 + 0.5 * Math.sin(wall * (critical ? 5 : 3));
      const r = b.radius * intro;

      b.glow.scale.setScalar(r * (0.95 + pulse * 0.1));
      (b.glow.material as THREE.MeshBasicMaterial).opacity = (0.55 + pulse * 0.35) * intro;

      b.outline.scale.setScalar(r);
      (b.outline.material as THREE.MeshBasicMaterial).opacity = (0.7 + pulse * 0.3) * intro;

      const t = (wall * (critical ? 0.7 : 0.45)) % 1;
      b.ripple.scale.setScalar(r * (1 + t * 0.9));
      (b.ripple.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.7 * intro;
    }
  }

  has(id: string) {
    return this.beacons.has(id);
  }
}
