import * as THREE from 'three';
import { heightAt } from '../terrain/heightfield';

/** Small geometry helpers shared by the zone builders. */

export function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, shadow = true) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = shadow;
  m.receiveShadow = true;
  return m;
}

export function box(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0) {
  const m = mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

export function cyl(rt: number, rb: number, h: number, mat: THREE.Material, seg = 20, x = 0, y = 0, z = 0) {
  const m = mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z);
  return m;
}

/** Cylinder/strut from a to b (local space of parent). */
export function strut(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material, seg = 6) {
  const len = a.distanceTo(b);
  const m = mesh(new THREE.CylinderGeometry(r, r, len, seg), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}

/** Ground elevation under a footprint: minimum of centre + corners so nothing floats. */
export function groundY(x: number, z: number, halfW = 0, halfD = 0, rotY = 0) {
  if (!halfW && !halfD) return heightAt(x, z);
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  let min = heightAt(x, z);
  for (const [u, v] of [
    [halfW, halfD],
    [-halfW, halfD],
    [halfW, -halfD],
    [-halfW, -halfD],
  ]) {
    min = Math.min(min, heightAt(x + u * c + v * s, z - u * s + v * c));
  }
  return min;
}

/** Place a group on terrain and tag it so the grounding audit can verify it. */
export function snapToGround(obj: THREE.Object3D, x: number, z: number, halfW = 0, halfD = 0) {
  obj.position.set(x, groundY(x, z, halfW, halfD, obj.rotation.y), z);
  obj.userData.grounded = { halfW, halfD };
  return obj;
}

/** Concrete plinth that bridges any slope between footprint and terrain. */
export function plinth(w: number, d: number, mat: THREE.Material, depth = 1.2) {
  const m = mesh(new THREE.BoxGeometry(w, depth, d), mat, false);
  m.position.y = -depth / 2 + 0.15;
  return m;
}

export function tagPickable(obj: THREE.Object3D, id: string, kind: string) {
  obj.userData.entityId = id;
  obj.userData.entityKind = kind;
  obj.traverse((c) => {
    c.userData.entityId = id;
    c.userData.entityKind = kind;
  });
  return obj;
}

/** Text sprite rendered from a canvas, constant on-screen size (px at 945 px viewport height). */
const LABEL_FONT = '"Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
export function makeLabel(text: string, opts: { color?: string; bg?: string; px?: number; sub?: string } = {}) {
  const canvas = document.createElement('canvas');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  const mat = new THREE.SpriteMaterial({ map: tex, depthWrite: false, depthTest: false, transparent: true, fog: false, sizeAttenuation: false, toneMapped: false });
  const sprite = new THREE.Sprite(mat);
  sprite.userData.label = { canvas, tex, opts };
  sprite.userData.noXray = true;
  sprite.userData.noPick = true;
  sprite.renderOrder = 40;
  updateLabel(sprite, text, opts.sub);
  return sprite;
}

/** Applied to every label's text: renamed areas and labels (people's edits). */
let labelTransform = (t: string, _sprite?: THREE.Sprite) => t;
export function setLabelTransform(fn: (t: string, sprite?: THREE.Sprite) => string) {
  labelTransform = fn;
}

/** Draw a label again with the current transform (after a rename). */
export function refreshLabel(sprite: THREE.Sprite) {
  const l = sprite.userData.label as { raw?: string; rawSub?: string } | undefined;
  if (l?.raw !== undefined) updateLabel(sprite, l.raw, l.rawSub);
}

export function updateLabel(sprite: THREE.Sprite, rawText: string, rawSub?: string) {
  const { canvas, tex, opts } = sprite.userData.label as {
    canvas: HTMLCanvasElement;
    tex: THREE.CanvasTexture;
    opts: { color?: string; bg?: string; px?: number };
  };
  const text = labelTransform(rawText, sprite);
  const sub = rawSub === undefined ? undefined : labelTransform(rawSub);
  Object.assign(sprite.userData.label as object, { text, raw: rawText, rawSub });
  const S = 3; // supersampling
  const g = canvas.getContext('2d')!;
  const f1 = `600 ${13 * S}px ${LABEL_FONT}`;
  const f2 = `500 ${11 * S}px ${LABEL_FONT}`;
  g.font = f1;
  let w = g.measureText(text).width;
  if (sub) {
    g.font = f2;
    w = Math.max(w, g.measureText(sub).width);
  }
  const padX = 9 * S;
  const W = Math.ceil(w + padX * 2 + 3 * S);
  const H = (sub ? 38 : 24) * S;
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
    tex.dispose();
  }
  g.clearRect(0, 0, W, H);
  g.fillStyle = opts.bg ?? 'rgba(8,13,20,0.82)';
  g.beginPath();
  g.roundRect(0, 0, W, H, 5 * S);
  g.fill();
  g.fillStyle = opts.color ?? '#f5b301';
  g.fillRect(0, 0, 3 * S, H);
  g.textBaseline = 'middle';
  g.font = f1;
  g.fillStyle = '#eef2f6';
  g.fillText(text, padX + 2 * S, (sub ? 13 : 12.5) * S);
  if (sub) {
    g.font = f2;
    g.fillStyle = opts.color ?? '#f5b301';
    g.fillText(sub, padX + 2 * S, 28 * S);
  }
  tex.needsUpdate = true;
  // Non-attenuated sprite: scale is relative to viewport height through the projection.
  const px = (opts.px ?? 1) * (H / S);
  const k = 1 / (1.207 * 945);
  sprite.scale.set((W / S) * (px / (H / S)) * k, px * k, 1);
}
