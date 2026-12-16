import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { SpecDims } from '@platform/contracts';
import { storedTheme, useTheme, type Theme } from '@platform/ui';

/**
 * A model on a ground grid, next to a 1.8 m person, with an arrow for the
 * front (+x) and, for fleet types, a wire box of the type's real size. Shows
 * at a glance whether units, up and front are right.
 */
export function ModelViewer({ model, spec, scale = 1, className = '' }: { model: THREE.Object3D | null; spec?: SpecDims; scale?: number; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{ setModel: (m: THREE.Object3D | null, spec?: SpecDims, scale?: number) => void; setTheme: (t: Theme) => void } | null>(null);
  const [theme] = useTheme();

  useEffect(() => {
    const el = host.current!;
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    // Background and grid follow the light or dark theme.
    let look: Theme = storedTheme();
    const paint = () => {
      r.setClearColor(look === 'light' ? '#e6ebf0' : '#0f141a');
      if (!grid) return;
      const mat = grid.material as THREE.LineBasicMaterial;
      mat.vertexColors = look !== 'light';
      mat.color.set(look === 'light' ? '#9aa7b4' : '#ffffff');
      mat.needsUpdate = true;
    };
    el.appendChild(r.domElement);
    r.domElement.className = 'block h-full w-full';
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight('#dfe8f0', '#3a3328', 1.6));
    const sun = new THREE.DirectionalLight('#fff4e0', 2.2);
    sun.position.set(30, 50, 20);
    scene.add(sun);
    const cam = new THREE.PerspectiveCamera(40, 1, 0.05, 5000);
    const controls = new OrbitControls(cam, r.domElement);
    controls.enableDamping = true;
    const fixed = new THREE.Group();
    scene.add(fixed);
    const holder = new THREE.Group();
    scene.add(holder);
    const person = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({ color: '#ff8a3d', roughness: 0.6 });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 1.0, 4, 12), skin);
    body.position.y = 0.72;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), skin);
    head.position.y = 1.62;
    person.add(body, head);
    scene.add(person);
    let grid: THREE.GridHelper | null = null;
    let raf = 0;
    let lastSize = 0;

    const setModel = (m: THREE.Object3D | null, s?: SpecDims, k = 1) => {
      holder.clear();
      fixed.clear();
      if (m) {
        const inst = m.clone(true);
        inst.scale.multiplyScalar(k);
        holder.add(inst);
      }
      holder.updateMatrixWorld(true);
      const b = m ? new THREE.Box3().setFromObject(holder) : new THREE.Box3(new THREE.Vector3(-3, 0, -2), new THREE.Vector3(3, 3, 2));
      const size = b.getSize(new THREE.Vector3());
      const big = Math.max(size.x, size.y, size.z, s ? Math.max(s.length, s.width, s.height) : 0, 2);
      person.position.set(b.min.x - 1.2, 0, b.max.z + 1.2);
      if (grid) scene.remove(grid);
      const cell = big > 60 ? 10 : big > 12 ? 2 : 1;
      grid = new THREE.GridHelper(Math.ceil((big * 3) / cell) * cell, Math.ceil((big * 3) / cell), '#3b4652', '#232b33');
      scene.add(grid);
      paint();
      const arrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(b.max.x + 0.3, 0.05, 0), Math.max(1, big * 0.25), '#33d1ff', Math.max(0.3, big * 0.06), Math.max(0.2, big * 0.04));
      fixed.add(arrow);
      if (s) {
        const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(s.length, s.height, s.width)), new THREE.LineBasicMaterial({ color: '#ffb020' }));
        box.position.y = s.height / 2;
        fixed.add(box);
      }
      if (Math.abs(big - lastSize) > 1e-6) {
        lastSize = big;
        cam.position.set(big * 1.3, big * 0.9, big * 1.6);
        controls.target.set(0, Math.min(size.y, big) * 0.35, 0);
        cam.near = big / 500;
        cam.far = big * 50;
        cam.updateProjectionMatrix();
      }
    };
    api.current = { setModel, setTheme: (t) => ((look = t), paint()) };
    paint();
    setModel(null);

    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      r.setSize(w, h, false);
      cam.aspect = w / Math.max(1, h);
      cam.updateProjectionMatrix();
    });
    ro.observe(el);
    const loop = () => {
      raf = requestAnimationFrame(loop);
      controls.update();
      r.render(scene, cam);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      r.dispose();
      el.removeChild(r.domElement);
      api.current = null;
    };
  }, []);

  useEffect(() => api.current?.setTheme(theme), [theme]);

  useEffect(() => {
    api.current?.setModel(model, spec, scale);
  }, [model, spec?.length, spec?.width, spec?.height, scale]);

  return (
    <div className={`relative ${className}`}>
      <div ref={host} className="absolute inset-0" aria-label="Model preview" />
      <div className="pointer-events-none absolute bottom-2 left-2 flex flex-wrap gap-x-3 rounded bg-black/55 px-2 py-0.5 text-[10.5px] text-white/90">
        <span>
          <span className="text-[#ff8a3d]">●</span> 1.8 m person
        </span>
        <span>
          <span className="text-cctv">→</span> front
        </span>
        {spec && (
          <span>
            <span className="text-warn">□</span> real size {spec.length} × {spec.width} × {spec.height} m
          </span>
        )}
      </div>
    </div>
  );
}
