import * as THREE from 'three';
import type { TruckState } from '../../data/mockTelemetryStream';
import { TRUCK_SCALE as S } from './truckModel';

/**
 * Haul-road dust: soft billboards kicked up behind each moving truck's rear
 * wheels. Emission scales with speed; puffs rise, spread, drift downwind and
 * fade. One Points draw call for the whole fleet.
 */

const MAX = 1400;
const WIND = new THREE.Vector3(0.9, 0, 0.5);

function puffTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class DustSystem {
  readonly points: THREE.Points;
  private pos = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  private age = new Float32Array(MAX).fill(1e9);
  private life = new Float32Array(MAX);
  private size = new Float32Array(MAX);
  private alpha = new Float32Array(MAX);
  private cursor = 0;
  private acc = new Map<string, number>();
  private tmp = new THREE.Vector3();
  private side = new THREE.Vector3();

  /** Emitters sit `rear` m behind the truck centre, `side` m either side; `scale` sizes puffs. */
  constructor(private opts: { rear: number; side: number; scale: number; maxRate?: number } = { rear: 4.2 * S, side: 2.6 * S, scale: 1 }) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uMap: { value: puffTexture() }, uColor: { value: new THREE.Color('#b39272') }, uScale: { value: 600 } },
      vertexShader: `
        attribute float aSize; attribute float aAlpha; varying float vAlpha; uniform float uScale;
        void main(){
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D uMap; uniform vec3 uColor; varying float vAlpha;
        void main(){
          float a = texture2D(uMap, gl_PointCoord).a * vAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(uColor, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.userData.noPick = true;
    this.points.userData.noXray = true;
    this.points.name = 'dust';
  }

  /** Viewport height in px, so puff size is consistent across screens. */
  setViewport(h: number, fovDeg: number) {
    (this.points.material as THREE.ShaderMaterial).uniforms.uScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
  }

  private emit(x: number, y: number, z: number, vx: number, vz: number) {
    const i = this.cursor++ % MAX;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx + (Math.random() - 0.5) * 1.2, 0.6 + Math.random() * 0.9, vz + (Math.random() - 0.5) * 1.2], i * 3);
    this.age[i] = 0;
    this.life[i] = 3.5 + Math.random() * 3;
  }

  update(dt: number, fleet: TruckState[]) {
    if (dt <= 0) return;
    for (const t of fleet) {
      const v = Math.abs(t.speed);
      if (v < 1.5) continue;
      // ~3 puffs/s at 10 km/h up to ~14/s at 50 km/h, per side.
      const rate = THREE.MathUtils.clamp((v - 1.5) * 1.1, 0, this.opts.maxRate ?? 14);
      let a = (this.acc.get(t.id) ?? 0) + rate * dt;
      this.side.set(-t.dir.z, 0, t.dir.x).normalize();
      while (a >= 1) {
        a -= 1;
        for (const s of [-1, 1]) {
          this.tmp
            .copy(t.pos)
            .addScaledVector(t.dir, -this.opts.rear)
            .addScaledVector(this.side, s * this.opts.side);
          this.emit(this.tmp.x, this.tmp.y + 0.5, this.tmp.z, -t.dir.x * v * 0.15, -t.dir.z * v * 0.15);
        }
      }
      this.acc.set(t.id, a);
    }
    for (let i = 0; i < MAX; i++) {
      const age = (this.age[i] += dt);
      const life = this.life[i];
      if (age >= life) {
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }
      const k = age / life;
      const drag = Math.exp(-dt * 0.9);
      this.vel[i * 3] = this.vel[i * 3] * drag + WIND.x * dt * 0.6;
      this.vel[i * 3 + 1] *= drag;
      this.vel[i * 3 + 2] = this.vel[i * 3 + 2] * drag + WIND.z * dt * 0.6;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.size[i] = (1.8 + k * 7) * this.opts.scale;
      this.alpha[i] = 0.32 * Math.min(1, age * 3) * (1 - k) ** 1.5;
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true;
    g.attributes.aAlpha.needsUpdate = true;
  }
}
