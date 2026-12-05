import * as THREE from 'three';
import { materials } from '../core/materials';
import { box, cyl, makeLabel, mesh, snapToGround, tagPickable } from '../core/builders';
import { CCTV, type CctvDef } from '../../data/cctvConfig';

/**
 * CCTV / PTZ camera markers placed at operational bottlenecks. Each camera has
 * a mast snapped to terrain, a housing aimed at its target, a translucent
 * field-of-view frustum (16:9 at the configured FOV and range) and a matching
 * PerspectiveCamera used to render the picture-in-picture feed.
 */

const NORMAL = new THREE.Color('#33d1ff');
const ASPECT = 16 / 9;

export interface CctvUnit {
  def: CctvDef;
  root: THREE.Group;
  head: THREE.Group;
  frustum: THREE.Mesh;
  edges: THREE.LineSegments;
  fill: THREE.MeshBasicMaterial;
  line: THREE.LineBasicMaterial;
  camera: THREE.PerspectiveCamera;
  label: THREE.Sprite;
  selected: boolean;
}

function frustumGeometry(fov: number, range: number) {
  const h = Math.tan(THREE.MathUtils.degToRad(fov / 2)) * range;
  const w = h * ASPECT;
  // Looking down local -Z like a THREE camera.
  const apex = [0, 0, 0];
  const c = [
    [-w, -h, -range],
    [w, -h, -range],
    [w, h, -range],
    [-w, h, -range],
  ];
  const pos = new Float32Array([...apex, ...c.flat()]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1, 1, 3, 2, 1, 4, 3]);
  geo.computeVertexNormals();
  const edges = new THREE.BufferGeometry();
  edges.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  edges.setIndex([0, 1, 0, 2, 0, 3, 0, 4, 1, 2, 2, 3, 3, 4, 4, 1]);
  return { geo, edges };
}

export class CameraFrustums {
  readonly root = new THREE.Group();
  readonly units: CctvUnit[] = [];
  private fovVisible = true;

  constructor() {
    this.root.name = 'CameraFrustums';
    const m = materials();
    for (const def of CCTV) {
      const root = new THREE.Group();
      root.name = def.id;
      if (def.deckY !== undefined) {
        // Mounted on a structure (jetty deck), not on the ground.
        root.position.set(def.base.x, def.deckY, def.base.z);
        root.userData.grounded = { halfW: 0, halfD: 0, skip: true };
      } else snapToGround(root, def.base.x, def.base.z, 0.6, 0.6);
      // Mast with concrete footing (embedded) and junction box
      root.add(box(1.2, 0.8, 1.2, m.concrete, 0, 0.1, 0));
      root.add(cyl(0.14, 0.2, def.mastHeight + 0.4, m.galv, 8, 0, def.mastHeight / 2 - 0.2, 0));
      root.add(box(0.5, 0.7, 0.3, m.tankWhite, 0, 1.6, 0.2));
      root.add(box(0.06, 1.2, 0.9, m.glass, 0.25, 2.6, 0)); // solar panel
      const head = new THREE.Group();
      head.position.y = def.mastHeight;
      root.add(head);
      const world = root.position.clone().add(head.position);
      const target = def.target.clone();
      // Housing: oriented so its -Z axis looks at the target.
      const aim = new THREE.Object3D();
      aim.position.copy(world);
      aim.lookAt(target);
      // Object3D.lookAt points +Z toward target for non-cameras; flip to -Z convention.
      aim.rotateY(Math.PI);
      head.quaternion.copy(aim.quaternion);
      if (def.ptz) {
        const dome = mesh(new THREE.SphereGeometry(0.45, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), m.camHousing);
        dome.rotation.x = Math.PI;
        head.add(dome);
        head.add(mesh(new THREE.SphereGeometry(0.4, 16, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), m.glass));
      } else {
        head.add(box(0.45, 0.42, 1.1, m.camHousing, 0, 0, 0.1));
        head.add(box(0.55, 0.06, 1.25, m.camHousing, 0, 0.26, 0.05));
        head.add(cyl(0.15, 0.15, 0.06, m.glass, 12, 0, 0, -0.46).rotateX(Math.PI / 2));
      }
      const { geo, edges: eg } = frustumGeometry(def.fov, def.range);
      const fill = new THREE.MeshBasicMaterial({
        color: NORMAL,
        transparent: true,
        opacity: 0.07,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      const frustum = new THREE.Mesh(geo, fill);
      frustum.userData.noXray = true;
      frustum.userData.isFrustum = true;
      frustum.renderOrder = 5;
      head.add(frustum);
      const line = new THREE.LineBasicMaterial({ color: NORMAL, transparent: true, opacity: 0.55, depthWrite: false });
      const edges = new THREE.LineSegments(eg, line);
      edges.userData.noXray = true;
      edges.userData.noPick = true;
      head.add(edges);

      // Far plane a little past the analytics range: culls most of the site per CCTV render.
      const camera = new THREE.PerspectiveCamera(def.fov, ASPECT, 0.5, Math.max(260, def.range * 3));
      camera.position.copy(world);
      camera.lookAt(target);

      const label = makeLabel(def.id, { px: 0.8, color: '#33d1ff' });
      label.position.y = def.mastHeight + 3;
      label.userData.noPick = true;
      label.userData.flyTo = { entity: def.id, kind: 'camera' };
      root.add(label);

      tagPickable(root, def.id, 'camera');
      label.userData.entityId = undefined;
      edges.userData.entityId = undefined;
      this.root.add(root);
      this.units.push({ def, root, head, frustum, edges, fill, line, camera, label, selected: false });
    }
  }

  setFovVisible(v: boolean) {
    this.fovVisible = v;
  }

  /**
   * With post-processing, blending happens in linear HDR rather than in the
   * sRGB canvas, which lifts additive fills on dark ground: scale them down.
   */
  fillScale = 1;

  update(selectedId: string | null) {
    for (const u of this.units) {
      u.selected = u.def.id === selectedId;
      const show = this.fovVisible || u.selected;
      u.frustum.visible = show;
      u.edges.visible = show;
      u.fill.opacity = (u.selected ? 0.14 : 0.035) * this.fillScale;
      u.line.opacity = u.selected ? 0.95 : 0.3;
    }
  }

  get(id: string) {
    return this.units.find((u) => u.def.id === id) ?? null;
  }
}
