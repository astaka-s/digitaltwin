import * as THREE from 'three';
import { materials } from './materials';
import { heightAt } from '../terrain/heightfield';
import { pileScale, type SceneData, type StockpileView } from '../../twin/sceneData';
import { tagPickable } from './builders';

/**
 * Conical coal stockpile with a radiometric thermal overlay. In thermal mode
 * the PBR material is swapped for a shader that maps per-pixel temperature
 * (interpolated from live hotspot telemetry) onto an ironbow palette, and
 * pulses areas above the 65 °C spontaneous-combustion threshold.
 */

const thermalVert = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  #include <fog_pars_vertex>
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const thermalFrag = /* glsl */ `
  uniform vec4 uHot[4];
  uniform float uBase;
  uniform float uTime;
  uniform float uRadius;
  varying vec3 vWorld;
  varying vec3 vNormal;
  #include <fog_pars_fragment>

  vec3 ironbow(float t) {
    t = clamp(t, 0.0, 1.0);
    vec3 c0 = vec3(0.02, 0.0, 0.12);
    vec3 c1 = vec3(0.35, 0.0, 0.55);
    vec3 c2 = vec3(0.85, 0.15, 0.25);
    vec3 c3 = vec3(1.0, 0.55, 0.0);
    vec3 c4 = vec3(1.0, 0.95, 0.55);
    if (t < 0.25) return mix(c0, c1, t / 0.25);
    if (t < 0.5) return mix(c1, c2, (t - 0.25) / 0.25);
    if (t < 0.75) return mix(c2, c3, (t - 0.5) / 0.25);
    return mix(c3, c4, (t - 0.75) / 0.25);
  }
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

  void main() {
    float temp = uBase + hash(floor(vWorld.xz * 1.5)) * 1.5;
    for (int i = 0; i < 4; i++) {
      float d = distance(vWorld, uHot[i].xyz);
      float r = uRadius * 0.28;
      temp = max(temp, mix(uBase, uHot[i].w, exp(-(d * d) / (r * r))));
    }
    float t = (temp - 25.0) / (75.0 - 25.0);
    vec3 col = ironbow(t);
    float shade = 0.65 + 0.35 * max(dot(normalize(vNormal), normalize(vec3(0.4, 0.9, 0.2))), 0.0);
    col *= shade;
    if (temp > 65.0) col += vec3(0.6, 0.15, 0.0) * (0.5 + 0.5 * sin(uTime * 6.0));
    // isotherm contour lines every 5 °C
    float iso = abs(fract(temp / 5.0) - 0.5);
    col = mix(col, vec3(1.0), smoothstep(0.04, 0.0, iso) * 0.25);
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

/** Sizes people can set, in metres; values outside keep the last good shape. */
const RADIUS = [3, 400] as const;
const HEIGHT = [1, 120] as const;
const fits = (v: number, [lo, hi]: readonly [number, number]) => Number.isFinite(v) && v >= lo && v <= hi;

/** Cone with an organic surface whose toe drapes onto the terrain. */
function buildCone(radius: number, height: number, center: THREE.Vector3) {
  const geo = new THREE.ConeGeometry(radius, height, 64, 14, true);
  geo.translate(0, height / 2, 0);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const a = Math.atan2(z, x);
    const rf = Math.hypot(x, z) / radius;
    const bump = (Math.sin(a * 5 + y * 0.4) * 0.5 + Math.sin(a * 11 - y * 0.8) * 0.25) * rf * (1 - rf * 0.3);
    const k = 1 + bump * 0.05;
    const wx = center.x + x * k;
    const wz = center.z + z * k;
    // Toe sits 0.6 m into the ground following local terrain.
    const ground = heightAt(wx, wz) - center.y;
    const yy = y < 0.01 ? ground - 0.6 : y + ground * (1 - y / height);
    pos.setXYZ(i, x * k, yy, z * k);
  }
  geo.computeVertexNormals();
  return geo;
}

export class Stockpile {
  mesh: THREE.Mesh;
  /** The size the cone was last built at. */
  private built: { radius: number; height: number; scale: number };
  private pbr: THREE.Material;
  private thermal: THREE.ShaderMaterial;
  private thermalOn = false;

  constructor(
    public state: StockpileView,
    private stream: SceneData,
  ) {
    const { center } = state;
    const k = pileScale(state);
    const geo = buildCone(state.radius * k, state.height * k, center);
    this.built = { radius: state.radius, height: state.height, scale: k };
    this.pbr = materials().coal;
    this.thermal = new THREE.ShaderMaterial({
      vertexShader: thermalVert,
      fragmentShader: thermalFrag,
      fog: true,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uHot: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
          uBase: { value: 33 },
          uTime: { value: 0 },
          uRadius: { value: state.radius * k },
        },
      ]),
    });
    this.mesh = new THREE.Mesh(geo, this.pbr);
    this.mesh.position.copy(center);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.name = state.id;
    this.mesh.userData.grounded = { halfW: 0, halfD: 0, embed: true };
    this.mesh.userData.keepMaterial = true;
    tagPickable(this.mesh, state.id, 'stockpile');
  }

  setThermal(on: boolean) {
    this.thermalOn = on;
    this.mesh.material = on ? this.thermal : this.pbr;
    this.mesh.userData.thermal = on;
  }

  get isThermal() {
    return this.thermalOn;
  }

  /**
   * Rebuild the cone when it moves, when its full size (radius, height)
   * changes, or when the inventory moves its drawn size by more than 1 %.
   */
  private resize() {
    const { radius, height } = this.state;
    if (!fits(radius, RADIUS) || !fits(height, HEIGHT)) return;
    const k = pileScale(this.state);
    const b = this.built;
    const c = this.state.center;
    const moved = Number.isFinite(c.x + c.y + c.z) && c.distanceToSquared(this.mesh.position) > 0.01;
    if (!moved && radius === b.radius && height === b.height && Math.abs(k - b.scale) < 0.01) return;
    if (moved) this.mesh.position.copy(c);
    const old = this.mesh.geometry;
    this.mesh.geometry = buildCone(radius * k, height * k, this.mesh.position);
    old.dispose();
    this.built = { radius, height, scale: k };
    this.thermal.uniforms.uRadius.value = radius * k;
  }

  /** Height of the cone's top above its centre, as drawn. */
  get top() {
    return this.built.height * this.built.scale;
  }

  update(t: number) {
    this.resize();
    if (!this.thermalOn) return;
    const u = this.thermal.uniforms;
    u.uTime.value = t;
    const hs = this.state.hotspots;
    for (let i = 0; i < 4; i++) {
      const h = hs[i % hs.length];
      const w = this.stream.hotspotWorld(this.state, h);
      (u.uHot.value as THREE.Vector4[])[i].set(w.x, w.y, w.z, i < hs.length ? h.temp : 0);
    }
  }
}
