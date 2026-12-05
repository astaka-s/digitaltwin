import * as THREE from 'three';

/**
 * "Focus" view: mutes the environment (terrain, forest, roads, water, sky,
 * minor props) toward soft, desaturated tones and lifts the saturation and
 * contrast of monitored assets (heavy machines, the plant, conveyors and every
 * moving vehicle), so the things being watched read first.
 *
 * Works on the existing materials: each one gets a small colour stage spliced
 * in before tone mapping, driven by a single shared uniform (0 = off, 1 = on),
 * so toggling and fading never recompiles a shader. A material used by both a
 * monitored asset and the environment is cloned so each side gets its own stage.
 */

export type FocusClass = 'env' | 'pop';

export const focusUniform = { value: 0 };

const HEAD = /* glsl */ `
uniform float uFocus;
vec3 focusEnv(vec3 c){
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 m = mix(vec3(l), c, 0.55);                    // muted, but the satellite imagery still reads
  m = mix(m, vec3(0.2, 0.205, 0.215), 0.18);         // flatten contrast toward a cool mid grey
  return mix(c, m, uFocus);
}
vec3 focusPop(vec3 c){
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 m = max(mix(vec3(l), c, 1.35), 0.0);          // richer colour
  m = 0.18 * pow(m / 0.18 + 1e-5, vec3(1.15)) * 1.12; // more contrast about mid grey, a touch brighter
  return mix(c, m, uFocus);
}
`;

const defaultKey = THREE.Material.prototype.customProgramCacheKey;

function inject(src: string, cls: FocusClass) {
  const call = `gl_FragColor.rgb = ${cls === 'env' ? 'focusEnv' : 'focusPop'}(gl_FragColor.rgb);`;
  let out = HEAD + src;
  if (out.includes('#include <tonemapping_fragment>')) {
    out = out.replace('#include <tonemapping_fragment>', `${call}\n#include <tonemapping_fragment>`);
  } else {
    // Custom shader without the tone-mapping chunk: apply at the end of main().
    const end = out.lastIndexOf('}');
    out = out.slice(0, end) + call + '\n' + out.slice(end);
  }
  return out;
}

const patched = new WeakMap<THREE.Material, FocusClass>();
const clones = new WeakMap<THREE.Material, Map<FocusClass, THREE.Material>>();

/** Splice the `cls` colour stage into one material (for materials created after `applyFocusClasses`, e.g. streamed terrain tiles). */
export function patch(mat: THREE.Material, cls: FocusClass) {
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  const baseSrc = prev.toString();
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    shader.uniforms.uFocus = focusUniform;
    shader.fragmentShader = inject(shader.fragmentShader, cls);
  };
  // Keep each original variant distinct in three's program cache.
  mat.customProgramCacheKey = () => `${prevKey === defaultKey ? baseSrc : prevKey.call(mat)}|focus-${cls}`;
  mat.needsUpdate = true;
  patched.set(mat, cls);
}

/** Give `mesh` a material carrying the `cls` stage (patch in place, or clone if shared with the other class). */
function assign(mesh: THREE.Mesh, cls: FocusClass) {
  const mat = mesh.material as THREE.Material;
  const have = patched.get(mat);
  if (have === cls) return;
  if (have === undefined) return patch(mat, cls);
  let byCls = clones.get(mat);
  if (!byCls) clones.set(mat, (byCls = new Map()));
  let c = byCls.get(cls);
  if (!c) {
    c = mat.clone();
    patch(c, cls);
    byCls.set(cls, c);
  }
  mesh.material = c;
}

export interface FocusRules {
  /** Subtrees left untouched (overlays: beacons, selection ring, FOV cones). */
  skip: THREE.Object3D[];
  /** Subtrees treated as monitored wholesale (the processing plant). */
  popRoots: THREE.Object3D[];
}

/** Classify every mesh under `root` and splice in its colour stage. Call once, after static batching. */
export function applyFocusClasses(root: THREE.Object3D, rules: FocusRules) {
  const skip = new Set(rules.skip);
  const popRoots = new Set(rules.popRoots);
  const counts = { env: 0, pop: 0, neutral: 0 };
  const visit = (o: THREE.Object3D, inPop: boolean, kind: string | undefined, id: string | undefined) => {
    if (skip.has(o) || o.userData.isFrustum) return;
    const k = (o.userData.entityKind as string | undefined) ?? kind;
    const i = (o.userData.entityId as string | undefined) ?? id;
    const pop = inPop || popRoots.has(o);
    const m = o as THREE.Mesh;
    if (m.isMesh && !Array.isArray(m.material) && !(o as unknown as THREE.Sprite).isSprite) {
      const mat = m.material as THREE.Material;
      const overlay = mat.blending === THREE.AdditiveBlending || o.userData.noFocus;
      if (!overlay) {
        let cls: FocusClass | null;
        if (k === 'stockpile')
          cls = null; // monitored by thermal; left as-is
        else if (o.userData.truckPart || pop || ((k === 'machine' || k === 'barge') && i !== 'SUMP-01')) cls = 'pop';
        else cls = 'env';
        if (cls) assign(m, cls);
        counts[cls ?? 'neutral']++;
      }
    }
    for (const c of o.children) visit(c, pop, k, i);
  };
  visit(root, false, undefined, undefined);
  return counts;
}
