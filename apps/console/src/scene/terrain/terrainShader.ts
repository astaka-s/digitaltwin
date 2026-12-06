import * as THREE from 'three';

/**
 * Procedural terrain surfacing injected into MeshStandardMaterial. Inputs per
 * vertex: site position, normal, and a material mask
 *   aMask.r road · aMask.g pit · aMask.b pad · aMask.a natural ground
 *   aRoadD  distance to the haul-road centreline (m)
 * Everything is in site coordinates (not world), so floating-origin rebases
 * never shift the pattern.
 */

// Noise comes from a baked tileable texture (4 decorrelated channels) rather
// than per-pixel hashing: a few cached texture fetches instead of dozens of ALU
// noise evaluations, and mipmaps keep distant ground from shimmering.
const NOISE = /* glsl */ `
  uniform sampler2D uNoise;
  float tNoise(vec2 p){ return texture2D(uNoise, p * (1.0 / 64.0)).r; }
  float tNoiseG(vec2 p){ return texture2D(uNoise, p * (1.0 / 64.0)).g; }
  float tFbm(vec2 p){
    vec4 a = texture2D(uNoise, p * (1.0 / 64.0));
    vec4 b = texture2D(uNoise, p * (1.0 / 32.0) + 0.37);
    return a.r * 0.55 + b.b * 0.3 + texture2D(uNoise, p * (1.0 / 16.0) + 0.71).a * 0.15;
  }
`;

let noiseTex: THREE.DataTexture | null = null;
/** 256² RGBA, each channel smooth value noise on a wrapping 64² lattice (1 lattice unit = 4 px). */
export function terrainNoiseTexture() {
  if (noiseTex) return noiseTex;
  const N = 256;
  const L = 64;
  const data = new Uint8Array(N * N * 4);
  let seed = 9127;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let ch = 0; ch < 4; ch++) {
    const lat = Float32Array.from({ length: L * L }, rnd);
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const fx = (x / N) * L;
        const fy = (y / N) * L;
        const i = Math.floor(fx);
        const j = Math.floor(fy);
        let u = fx - i;
        let v = fy - j;
        u = u * u * (3 - 2 * u);
        v = v * v * (3 - 2 * v);
        const g = (a: number, b: number) => lat[((b + L) % L) * L + ((a + L) % L)];
        const val = g(i, j) * (1 - u) * (1 - v) + g(i + 1, j) * u * (1 - v) + g(i, j + 1) * (1 - u) * v + g(i + 1, j + 1) * u * v;
        data[(y * N + x) * 4 + ch] = Math.round(val * 255);
      }
  }
  noiseTex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping;
  noiseTex.magFilter = THREE.LinearFilter;
  noiseTex.minFilter = THREE.LinearMipmapLinearFilter;
  noiseTex.generateMipmaps = true;
  noiseTex.anisotropy = 8;
  noiseTex.needsUpdate = true;
  return noiseTex;
}

/** Uniforms shared by every terrain tile. */
export interface TerrainUniforms {
  uTime: { value: number };
  uCloud: { value: number };
  uNoise: { value: THREE.Texture };
  uImgGain: { value: number };
  /** 1 = satellite environment, 0 = site model (neutral ground, clipped to uSiteRect). */
  uEnv: { value: number };
  uSiteRect: { value: THREE.Vector4 };
  /** Uploaded site imagery (orthophoto) draped by its bounds: minX, maxX, minZ, maxZ; opacity 0 = off. */
  uOrtho: { value: THREE.Texture | null };
  uOrthoRect: { value: THREE.Vector4 };
  uOrthoOpacity: { value: number };
  /** Hillshade of an uploaded elevation survey, multiplied over the ground. */
  uShade: { value: THREE.Texture | null };
  uShadeRect: { value: THREE.Vector4 };
  uShadeOpacity: { value: number };
}

export function createTerrainUniforms(): TerrainUniforms {
  return {
    uTime: { value: 0 },
    uCloud: { value: 1 },
    uNoise: { value: terrainNoiseTexture() },
    uImgGain: { value: 1.0 },
    uEnv: { value: 1 },
    uSiteRect: { value: new THREE.Vector4() },
    uOrtho: { value: null },
    uOrthoRect: { value: new THREE.Vector4(0, 1, 0, 1) },
    uOrthoOpacity: { value: 0 },
    uShade: { value: null },
    uShadeRect: { value: new THREE.Vector4(0, 1, 0, 1) },
    uShadeOpacity: { value: 0 },
  };
}

/**
 * One map tile's material. `imagery` is the tile's satellite image (or an
 * ancestor's while its own loads), sampled at `aImgUv · xf.xy + xf.zw`; it
 * replaces the colour of natural ground (aMask.a). Pit, pads and roads stay
 * procedural. All tiles share one compiled program.
 */
export function patchTerrainMaterial(
  mat: THREE.MeshStandardMaterial,
  shared: TerrainUniforms,
  imagery: { value: THREE.Texture | null },
  imgXf: { value: THREE.Vector4 },
) {
  const uniforms = { ...shared, uImagery: imagery, uImgXf: imgXf };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aMask; attribute float aRoadD; attribute vec2 aImgUv;
        varying vec3 vSite; varying vec3 vSiteN; varying vec4 vMask; varying float vRoadD; varying vec2 vImgUv;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vSite = position; vSiteN = normal; vMask = aMask; vRoadD = aRoadD; vImgUv = aImgUv;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime; uniform float uCloud;
        uniform sampler2D uImagery; uniform vec4 uImgXf; uniform float uImgGain; uniform float uEnv; uniform vec4 uSiteRect;
        uniform sampler2D uOrtho; uniform vec4 uOrthoRect; uniform float uOrthoOpacity;
        uniform sampler2D uShade; uniform vec4 uShadeRect; uniform float uShadeOpacity;
        varying vec3 vSite; varying vec3 vSiteN; varying vec4 vMask; varying float vRoadD; varying vec2 vImgUv;
        ${NOISE}
        float gWet = 0.0;
        float gHeight = 0.0;
        // Bump from a procedural height (screen-space derivatives), after three's perturbNormalArb.
        vec3 tPerturb(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection) {
          vec3 vSigmaX = normalize(dFdx(surf_pos.xyz));
          vec3 vSigmaY = normalize(dFdy(surf_pos.xyz));
          vec3 vN = surf_norm;
          vec3 R1 = cross(vSigmaY, vN);
          vec3 R2 = cross(vN, vSigmaX);
          float fDet = dot(vSigmaX, R1) * faceDirection;
          vec3 vGrad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
          return normalize(abs(fDet) * surf_norm - vGrad);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 P = vSite;
          // Site model: the ground ends at the site boundary.
          if (uEnv < 0.5 && (P.x < uSiteRect.x || P.x > uSiteRect.y || P.z < uSiteRect.z || P.z > uSiteRect.w)) discard;
          float road = vMask.r, pit = vMask.g, pad = vMask.b, nat = vMask.a;
          float macro = tFbm(P.xz * 0.011);
          float meso = tFbm(P.xz * 0.07 + 13.0);
          vec3 col = diffuseColor.rgb;
          col *= (0.8 + 0.4 * macro) * (0.86 + 0.28 * mix(0.5, meso, 0.8));
          float rut = 0.0, face = 0.0, gully = 0.0, strata = 0.0, nearF = 0.0;
        #ifdef TERRAIN_HQ
          float fw = length(fwidth(P.xz));                         // metres per pixel
          nearF = 1.0 - smoothstep(0.25, 1.6, fw);                 // fade fine detail with distance
          float grain = mix(0.5, tNoise(P.xz * 1.1) * 0.6 + tNoiseG(P.xz * 3.3) * 0.4, nearF);
          col *= 0.9 + 0.2 * grain;
        #endif

          if (pit > 0.01) {
            // Pit walls: fine strata bands plus vertical erosion gullies and iron staining.
            float slope = 1.0 - normalize(vSiteN).y;
            face = smoothstep(0.1, 0.32, slope) * pit;
            strata = tNoiseG(vec2((P.x + P.z) * 0.04, P.y * 2.4));
            gully = smoothstep(0.55, 0.85, tNoise(vec2((P.x - 0.6 * P.z) * 0.45, P.y * 0.09)));
            col = mix(col, col * (0.82 + 0.34 * strata) * (1.0 - 0.28 * gully), face);
          #ifdef TERRAIN_HQ
            float iron = smoothstep(0.6, 0.85, tFbm(vec2(P.x * 0.05, P.y * 0.3 + P.z * 0.05)));
            col = mix(col, col * vec3(1.18, 0.92, 0.72), iron * face * 0.6);
          #endif
          }
          float benchTop = (1.0 - face) * pit;
        #ifdef TERRAIN_HQ
          if (benchTop + pad > 0.01) {
            // Compacted spoil with scattered darker rock fragments.
            float rocks = smoothstep(0.78, 0.86, tNoise(P.xz * 0.9 + 7.0)) * nearF;
            col *= 1.0 - 0.25 * rocks * (benchTop + pad * 0.6);
          }
        #endif
          if (road + benchTop > 0.01) {
            // Haul roads: tyre ruts (two wheel paths per lane), dusty shoulders, wet patches.
            float d = vRoadD;
            rut = (exp(-pow((d - 2.4) / 0.7, 2.0)) + exp(-pow((d - 6.3) / 0.7, 2.0))) * road;
            rut *= 0.55 + 0.45 * tNoise(P.xz * 0.25);
            col *= 1.0 - 0.2 * rut;
            col = mix(col, col * vec3(1.06, 1.02, 0.96), smoothstep(7.5, 9.5, d) * road * 0.6);
            gWet = smoothstep(0.66, 0.74, tFbm(P.xz * 0.045 + 3.0)) * max(road, benchTop * 0.7);
            col = mix(col, col * vec3(0.5, 0.48, 0.46), gWet * 0.85);
          }
          if (nat > 0.01) {
            // Natural ground: satellite imagery, with a little close-range grain.
            vec3 img = texture2D(uImagery, vImgUv * uImgXf.xy + uImgXf.zw).rgb * uImgGain;
            img = mix(vec3(0.3, 0.285, 0.26), img, uEnv); // neutral clay ground without the imagery
          #ifdef TERRAIN_HQ
            img *= 0.94 + 0.12 * grain;
          #endif
            col = mix(col, img, nat);
          }

          // Uploaded survey layers, placed by their site bounds (north up).
          if (uOrthoOpacity > 0.0) {
            vec2 ou = vec2((P.x - uOrthoRect.x) / (uOrthoRect.y - uOrthoRect.x), 1.0 - (P.z - uOrthoRect.z) / (uOrthoRect.w - uOrthoRect.z));
            if (ou.x >= 0.0 && ou.x <= 1.0 && ou.y >= 0.0 && ou.y <= 1.0) {
              vec4 o = texture2D(uOrtho, ou);
              col = mix(col, o.rgb, o.a * uOrthoOpacity);
            }
          }
          if (uShadeOpacity > 0.0) {
            vec2 su = vec2((P.x - uShadeRect.x) / (uShadeRect.y - uShadeRect.x), 1.0 - (P.z - uShadeRect.z) / (uShadeRect.w - uShadeRect.z));
            if (su.x >= 0.0 && su.x <= 1.0 && su.y >= 0.0 && su.y <= 1.0) {
              vec4 h = texture2D(uShade, su);
              col = mix(col, col * (0.35 + 1.3 * h.r), h.a * uShadeOpacity);
            }
          }
          // Moving cloud shadows (wind from the south-west).
          vec2 cp = P.xz * 0.0022 + vec2(uTime * 0.0035, uTime * 0.0018);
          float cloud = smoothstep(0.52, 0.72, tFbm(cp)) * uCloud * uEnv;
          col *= 1.0 - 0.32 * cloud;
          diffuseColor.rgb = col;

        #ifdef TERRAIN_HQ
          // Height for bump: grain + ruts (pressed in) + gullies (cut in).
          gHeight = (tNoiseG(P.xz * 1.3) * 0.5 + tNoise(P.xz * 3.9) * 0.25) * nearF
                  - 0.6 * rut - 0.5 * gully * face + 0.25 * strata * face;
        #endif
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.32, gWet);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        #ifdef TERRAIN_HQ
        {
          float amp = 0.9 * (1.0 - gWet);
          vec2 dH = vec2(dFdx(gHeight), dFdy(gHeight)) * amp;
          normal = tPerturb(-vViewPosition, normal, dH, faceDirection);
        }
        #endif`,
      );
  };
  mat.customProgramCacheKey = () => `terrain-v7-${mat.defines?.TERRAIN_HQ !== undefined ? 'hq' : 'lq'}`;
}

/** Full detail (bump, grain, rock fragments) on High/Ultra; lean variant on Balanced. */
export function setTerrainDetail(mat: THREE.Material, hq: boolean) {
  const m = mat as THREE.MeshStandardMaterial;
  m.defines ??= {};
  const has = m.defines.TERRAIN_HQ !== undefined;
  if (has === hq) return;
  if (hq) m.defines.TERRAIN_HQ = '';
  else delete m.defines.TERRAIN_HQ;
  m.needsUpdate = true;
}
