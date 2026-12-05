import * as THREE from 'three';

/**
 * Animated water used for the river and the pit sump. Small vertex swell,
 * procedural ripple normals, sun specular, fresnel sky tint and scene fog.
 */
export function createWaterMaterial(opts: {
  deep: string;
  shallow: string;
  flow?: [number, number];
  scale?: number;
  opacity?: number;
}) {
  return new THREE.ShaderMaterial({
    transparent: true,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uDeep: { value: new THREE.Color(opts.deep) },
        uShallow: { value: new THREE.Color(opts.shallow) },
        uSky: { value: new THREE.Color('#c9d6de') },
        uSunDir: { value: new THREE.Vector3(0.5, 0.8, 0.3).normalize() },
        uFlow: { value: new THREE.Vector2(...(opts.flow ?? [0, 0.6])) },
        uScale: { value: opts.scale ?? 0.08 },
        uOpacity: { value: opts.opacity ?? 0.92 },
        uAlarm: { value: 0 },
      },
    ]),
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uScale;
      varying vec3 vWorld;
      #include <fog_pars_vertex>
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        wp.y += sin(wp.x * 0.05 + uTime * 0.9) * 0.08 + cos(wp.z * 0.07 + uTime * 0.7) * 0.06;
        vWorld = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uDeep;
      uniform vec3 uShallow;
      uniform vec3 uSky;
      uniform vec3 uSunDir;
      uniform vec2 uFlow;
      uniform float uScale;
      uniform float uOpacity;
      uniform float uAlarm;
      varying vec3 vWorld;
      #include <fog_pars_fragment>

      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
      }
      float fbm(vec2 p) {
        float v = 0.0; float a = 0.5;
        for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
        return v;
      }
      void main() {
        vec2 p = vWorld.xz * uScale;
        vec2 t = uFlow * uTime * 0.35;
        float e = 0.15;
        float h = fbm(p + t);
        float hx = fbm(p + t + vec2(e, 0.0));
        float hz = fbm(p + t + vec2(0.0, e));
        float h2 = fbm(p * 2.7 - t * 1.3);
        vec3 n = normalize(vec3((h - hx) * 2.2 + (h2 - 0.5) * 0.15, 1.0, (h - hz) * 2.2));
        vec3 viewDir = normalize(cameraPosition - vWorld);
        float fres = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0);
        vec3 base = mix(uDeep, uShallow, h * 0.8);
        vec3 col = mix(base, uSky * 0.8, fres * 0.32);
        vec3 refl = reflect(-uSunDir, n);
        float spec = pow(max(dot(refl, viewDir), 0.0), 90.0);
        col += vec3(1.0, 0.93, 0.8) * spec * 0.9;
        col += vec3(0.8, 0.1, 0.05) * uAlarm * (0.5 + 0.5 * sin(uTime * 6.0));
        gl_FragColor = vec4(col, uOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
}
