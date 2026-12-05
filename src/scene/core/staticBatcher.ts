import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Draw-call reduction: merges every static mesh under `root` into one mesh per
 * (material, entityId) pair. Subtrees flagged `userData.dynamic` are animated
 * rigid bodies, so they are batched separately, in their own local frame.
 * Instanced meshes, shader/transparent materials, frustums and anything with
 * `userData.noBake` are left untouched.
 */

function bakeable(m: THREE.Object3D): m is THREE.Mesh {
  if (!(m as THREE.Mesh).isMesh || (m as THREE.InstancedMesh).isInstancedMesh) return false;
  const mesh = m as THREE.Mesh;
  if (Array.isArray(mesh.material)) return false;
  const mat = mesh.material as THREE.Material;
  if ((mat as THREE.ShaderMaterial).isShaderMaterial || mat.transparent) return false;
  const u = mesh.userData;
  return !(u.noBake || u.isFrustum || u.keepMaterial || u.dynamic);
}

export function bakeStatic(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[]; id?: string; kind?: string; shadow: boolean }>();
  const remove: THREE.Mesh[] = [];
  const dynamicRoots: THREE.Object3D[] = [];

  const visit = (o: THREE.Object3D) => {
    for (const c of o.children) {
      if (c.userData.dynamic) {
        dynamicRoots.push(c);
        continue;
      }
      if (bakeable(c)) {
        const mat = c.material as THREE.Material;
        const key = `${mat.uuid}|${c.userData.entityId ?? ''}`;
        let b = buckets.get(key);
        if (!b) {
          b = { mat, geos: [], id: c.userData.entityId, kind: c.userData.entityKind, shadow: false };
          buckets.set(key, b);
        }
        let g = c.geometry.index ? c.geometry.toNonIndexed() : c.geometry.clone();
        for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
        if (!g.attributes.normal) g.computeVertexNormals();
        if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
        g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, c.matrixWorld));
        b.geos.push(g);
        b.shadow ||= c.castShadow;
        remove.push(c);
      }
      if (c.children.length) visit(c);
    }
  };
  visit(root);

  for (const m of remove) m.parent?.remove(m);
  for (const b of buckets.values()) {
    if (!b.geos.length) continue;
    const merged = mergeGeometries(b.geos, false);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, b.mat);
    mesh.castShadow = b.shadow;
    mesh.receiveShadow = true;
    mesh.userData.baked = true;
    if (b.id) {
      mesh.userData.entityId = b.id;
      mesh.userData.entityKind = b.kind;
    }
    root.add(mesh);
  }
  for (const d of dynamicRoots) bakeStatic(d);
}
