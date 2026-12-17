import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TerrainStreamer, type Viewpoint } from './terrain/Terrain';
import { CCTV, onCctvChange } from '../data/cctvConfig';
import { TRUCK_SCALE } from './zones/truckModel';
import { buildVegetation, type Vegetation } from './terrain/vegetation';
import { heightAt, SEA_Y } from './terrain/heightfield';
import { OpenPitZone } from './zones/OpenPitZone';
import { HaulCorridorZone } from './zones/HaulCorridorZone';
import { ProcessingPlantZone } from './zones/ProcessingPlantZone';
import { BargePortZone } from './zones/BargePortZone';
import { CoalHaulZone } from './zones/CoalHaulZone';
import { SiteLayer } from './site/SiteLayer';
import { CameraFrustums } from './surveillance/CameraFrustums';
import { ObjectMarkers } from './site/ObjectMarkers';
import { NetworkLayer } from './surveillance/NetworkLayer';
import { AlertBeacons } from './surveillance/AlertBeacons';
import { VehicleTags } from './surveillance/VehicleTags';
import { AlertTags } from './surveillance/AlertTags';
import { ObjectHighlights } from './surveillance/ObjectHighlights';
import { pipBus, thumbRegistry, wallRegistry, type Detection } from './surveillance/pipDetections';
import { bakeStatic } from './core/staticBatcher';
import { applyFocusClasses, focusUniform } from './core/focusGrade';
import { groundY, refreshLabel, setLabelTransform } from './core/builders';
import { PostFX, QUALITY, type Quality } from './core/postfx';
import { terrainNoiseTexture } from './terrain/terrainShader';
import { REBASE_DISTANCE } from './core/geo';
import type { Zone, ZoneContext } from './core/zone';
import { isVehicle, twin } from '../twin/platform';
import { sceneData } from '../twin/sceneData';
import { CHECKPOINTS, JETTY, LAYOUT } from '../data/siteLayout';
import { useTwinStore, type PresetId, type Selection } from '../store/useTwinStore';

/**
 * Owns the renderer, camera rig, lighting/atmosphere, zone modules, picking,
 * view modes, alert beacons and the CCTV picture-in-picture pass.
 */

type Preset = { label: string; pos: [number, number, number]; target: [number, number, number] };
/** Camera at `target` + offset, both lifted to the ground at the target. */
function view(label: string, t: { x: number; z: number }, off: [number, number, number], lift = 0): Preset {
  const y = heightAt(t.x, t.z) + lift;
  return { label, target: [t.x, y, t.z], pos: [t.x + off[0], y + off[1], t.z + off[2]] };
}
const lf = LAYOUT.loadFace;
const mt = CHECKPOINTS[0].pos;
const head = JETTY.toScene(-30, 0);
export const PRESETS: Record<PresetId, Preset> = {
  overview: { label: 'Pit-to-Port Overview', pos: [9800, 7600, 17600], target: [1500, 0, 6600] },
  pit: view('Open Pit & Excavators', { x: lf.x - 40, z: lf.z + 160 }, [-260, 230, -520]),
  haul: view('Haul Road & Weighbridge', LAYOUT.weighbridge, [38, 62, 86]),
  plant: view('Crushing & Wash Plant', { x: LAYOUT.plantOrigin.x + 115, z: LAYOUT.plantOrigin.z - 5 }, [60, 82, 130], 8),
  coal: view('Hauling Road · Pos Martani', { x: mt.x - 20, z: mt.z + 20 }, [-150, 150, 190]),
  // From the sea, looking back up the trestle to the shore stockpiles.
  port: {
    label: 'Bunati Port & Jetty',
    pos: [head.x + 520, JETTY.deckY + 300, head.z + 560],
    target: [head.x + (JETTY.start.x - head.x) * 0.35, JETTY.deckY, head.z + (JETTY.start.z - head.z) * 0.35],
  },
};

const SUN_DIR = new THREE.Vector3(-0.45, 0.78, 0.43).normalize();

/** A map-style camera move: heading, tilt and distance around a target, eased. */
interface NavTween {
  from: { az: number; polar: number; dist: number; target: THREE.Vector3 };
  to: { az: number; polar: number; dist: number; target: THREE.Vector3 };
  t: number;
  dur: number;
}

/** Tilt limits: straight down (2D) and the most oblique view allowed. */
const TOP_DOWN = 0.0001;
const TILT_3D = 0.95;

interface Tween {
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  t: number;
  dur: number;
}

export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  /** Everything in the world lives under this root so it can be rebased. */
  readonly world = new THREE.Group();
  readonly zones: Zone[];
  readonly pit: OpenPitZone;
  readonly haul: HaulCorridorZone;
  readonly coal: CoalHaulZone;
  readonly plant: ProcessingPlantZone;
  readonly port: BargePortZone;
  /** Library models, placed assets, survey layers and geofences from the Studio's Site & 3D tab. */
  readonly site: SiteLayer;
  cctv: CameraFrustums;
  /** Routers, switches, radios and the links between them. */
  readonly network: NetworkLayer;
  readonly markers: ObjectMarkers;
  readonly beacons: AlertBeacons;
  readonly highlights: ObjectHighlights;
  private terrain: TerrainStreamer;
  private terrainViews: Viewpoint[];
  private terrainSince = performance.mark('twin:scene-built') && performance.now();
  private cullMat = new THREE.Matrix4();
  private timer = new THREE.Timer();
  private sky!: THREE.Mesh;
  private vegetation!: THREE.Group;
  private veg!: Vegetation;
  private labels: THREE.Sprite[] = [];
  private grade: 'none' | 'xray' | 'thermal' = 'none';
  private wall = 0;
  private raf = 0;
  private tween: Tween | null = null;
  private nav: NavTween | null = null;
  private explode = 0;
  private originalMats = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private xrayMat: THREE.MeshBasicMaterial;
  private xrayTerrainMat: THREE.MeshBasicMaterial;
  private selectRing: THREE.Mesh;
  private tags: VehicleTags;
  private alertTags: AlertTags;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private downAt = { x: 0, y: 0, t: 0 };
  private lastHover = 0;
  private frames = 0;
  private fpsTime = 0;
  private pipEl: HTMLElement | null = null;
  private detTimer = 0;
  private tmp2 = new THREE.Vector3();
  private unsubs: (() => void)[] = [];
  private tmp = new THREE.Vector3();
  private follow: string | null = null;
  private workers: THREE.Object3D[] = [];
  private post: PostFX;
  private sun!: THREE.DirectionalLight;

  constructor(private container: HTMLElement) {
    const r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', logarithmicDepthBuffer: false });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    r.setSize(container.clientWidth, container.clientHeight);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true;
    // Shadow map is refreshed once per frame by the main pass; extra CCTV passes reuse it.
    r.shadowMap.autoUpdate = false;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.domElement.className = 'block w-full h-full outline-none';
    container.appendChild(r.domElement);
    this.renderer = r;

    this.camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 1, 60000);
    const ov = PRESETS.overview;
    this.camera.position.set(...ov.pos);
    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.target.set(...ov.target);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.minDistance = 12;
    this.controls.maxDistance = 26000;
    this.controls.screenSpacePanning = false;
    // Map controls, as in Google Maps / Earth: drag pans, right-drag (or Ctrl/Shift-drag) turns and tilts,
    // the wheel zooms toward the pointer; one finger pans, two pinch to zoom and turn.
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    // The wheel is handled in bindEvents (zoom toward the pointer at any tilt); pinch stays with the controls.
    this.controls.minPolarAngle = 0;

    this.scene.add(this.world);
    this.buildAtmosphere();
    this.post = new PostFX(r, this.scene, this.camera);

    this.terrain = new TerrainStreamer();
    this.terrain.group.userData.noXray = true; // graded through setOverride
    // Ground detail follows the viewer and every CCTV camera (their feeds render the same scene).
    this.terrainViews = [
      { x: 0, y: 0, z: 0, k: 1.4, maxZoom: 17, frustum: new THREE.Frustum() },
      ...CCTV.map((c) => ({ x: c.base.x, y: c.base.y + 15, z: c.base.z, k: 0.5, maxZoom: 15 })),
    ];
    this.veg = buildVegetation(Object.values(PRESETS).map((p) => ({ x: p.pos[0], z: p.pos[2], r: 85 })));
    this.vegetation = this.veg.group;
    this.world.add(this.terrain.group, this.vegetation);

    this.pit = new OpenPitZone();
    this.haul = new HaulCorridorZone();
    this.plant = new ProcessingPlantZone(sceneData);
    this.port = new BargePortZone(sceneData);
    this.coal = new CoalHaulZone();
    this.zones = [this.pit, this.haul, this.plant, this.coal, this.port];
    this.cctv = new CameraFrustums();
    for (const z of this.zones) {
      this.world.add(z.root);
      bakeStatic(z.root);
    }
    bakeStatic(this.cctv.root);
    this.site = new SiteLayer(this.terrain.uniforms, (type, ctx) => (type === 'haul-truck' ? ctx.stream.fleet : type === 'coal-tipper' ? ctx.stream.coalFleet : []));
    this.site.onBuiltinVisibility = (type, visible) => {
      const root = type === 'haul-truck' ? this.haul.root : type === 'coal-tipper' ? this.coal.root : null;
      root?.traverse((o) => o.userData.truckPart && (o.visible = visible));
    };
    this.zones.push(this.site);
    this.world.add(this.site.root);
    this.network = new NetworkLayer();
    this.zones.push(this.network);
    this.world.add(this.network.root);
    this.markers = new ObjectMarkers();
    this.zones.push(this.markers);
    this.world.add(this.markers.root);
    this.site.load(twin.definition);
    this.markers.load(twin.definition);
    this.unsubs.push(twin.registry.subscribe(() => (this.site.load(twin.definition), this.markers.load(twin.definition))));
    this.highlights = new ObjectHighlights(this.world, [this.haul, this.coal]);
    this.beacons = new AlertBeacons(
      (id, out) => this.entityPosition(id, out),
      (a) => this.highlights.hasTarget(a),
    );
    this.world.add(this.cctv.root, this.beacons.root);
    this.world.traverse((o) => {
      if (o.userData.worker) this.workers.push(o);
      if (o.userData.label) this.labels.push(o as THREE.Sprite);
    });
    this.unsubs.push(onCctvChange(() => this.rebuildCameras()));
    // Renamed areas show in every label that mentions them.
    // A label that points at an object also follows that object's edited name and shown ID.
    setLabelTransform((t, sprite) => {
      const id = (sprite?.userData.flyTo as { entity?: string } | undefined)?.entity;
      if (id) {
        const e = twin.edits.of(id);
        const shown = e.displayId?.value;
        const name = e.name?.value;
        const hasId = t.includes(id);
        if (typeof name === 'string' && name) {
          const src = twin.edits.sourceValues.get(`${id}.name`);
          if (typeof src === 'string' && src && t.includes(src)) t = t.split(src).join(name);
          else if (!hasId) t = name;
          else if (t.startsWith(`${id} · `)) t = `${id} · ${name}`;
        }
        if (typeof shown === 'string' && shown && hasId) t = t.split(id).join(shown);
      }
      return twin.edits.rename(t);
    });
    const relabel = () => {
      for (const l of this.labels) refreshLabel(l);
    };
    relabel();
    this.unsubs.push(twin.edits.subscribe(relabel));
    this.startHiddenTicker();

    this.xrayMat = new THREE.MeshBasicMaterial({
      color: '#5fd3ff',
      wireframe: true,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.xrayTerrainMat = new THREE.MeshBasicMaterial({ color: '#0d2233', wireframe: true, transparent: true, opacity: 0.35, depthWrite: false });

    this.selectRing = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1, 64).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#e8f1fa', transparent: true, opacity: 0.85, depthWrite: false, fog: false, side: THREE.DoubleSide }),
    );
    this.selectRing.visible = false;
    this.tags = new VehicleTags(container, (id, out) => this.entityPosition(id, out));
    this.alertTags = new AlertTags(container, (id, out) => this.entityPosition(id, out), (id) => this.tags.has(id));
    this.selectRing.renderOrder = 30;
    this.selectRing.userData.noPick = true;
    this.selectRing.userData.noXray = true;
    this.world.add(this.selectRing);

    // Focus view: tag every material as environment or monitored asset (people count as moving objects).
    applyFocusClasses(this.scene, { skip: [this.beacons.root, this.selectRing], popRoots: [this.plant.root, this.network.root, ...this.workers] });

    this.bindEvents();
    this.bindStore();
    this.setQuality(useTwinStore.getState().quality);
    this.loop();
  }

  // ───────────────────────── atmosphere ─────────────────────────

  private buildAtmosphere() {
    const fogColor = new THREE.Color('#c4d0d6');
    this.scene.fog = new THREE.FogExp2(fogColor, 0.00042);
    this.scene.background = fogColor;

    // Sky dome: tropical blue with drifting cumulus (from the shared noise texture).
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(4000, 48, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: { uSun: { value: SUN_DIR }, uNoise: { value: terrainNoiseTexture() }, uTime: { value: 0 } },
        vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `
          uniform vec3 uSun; uniform sampler2D uNoise; uniform float uTime; varying vec3 vDir;
          float fbm(vec2 p){
            return texture2D(uNoise, p).r * 0.5 + texture2D(uNoise, p * 2.03 + 0.3).g * 0.28
                 + texture2D(uNoise, p * 4.1 + 0.7).b * 0.14 + texture2D(uNoise, p * 8.3 + 0.1).a * 0.08;
          }
          void main(){
            vec3 d = normalize(vDir);
            float h = max(d.y, 0.0);
            vec3 horizon = vec3(0.77, 0.82, 0.85);
            vec3 zenith = vec3(0.24, 0.47, 0.75);
            vec3 col = mix(horizon, zenith, pow(h, 0.5));
            float s = max(dot(d, uSun), 0.0);
            col += vec3(1.0, 0.9, 0.7) * pow(s, 600.0) * 3.0 + vec3(1.0, 0.85, 0.6) * pow(s, 10.0) * 0.16;
            // Cumulus layer projected onto a plane above the site.
            if (d.y > 0.0) {
              vec2 uv = d.xz / (d.y + 0.08) * 0.22 + vec2(uTime * 0.0012, uTime * 0.0006);
              float n = fbm(uv);
              float cover = smoothstep(0.5, 0.72, n);
              float thick = smoothstep(0.55, 0.9, n);
              // Sun-facing tops bright, bases grey-blue.
              float lit = 0.75 + 0.25 * fbm(uv + uSun.xz * 0.02);
              vec3 cloud = mix(vec3(0.62, 0.66, 0.72), vec3(1.0, 0.98, 0.95), lit - thick * 0.35);
              float fade = smoothstep(0.0, 0.18, d.y);       // thin out toward the horizon haze
              col = mix(col, cloud, cover * fade * 0.92);
            }
            if (d.y < 0.0) col = horizon * 0.96;
            gl_FragColor = vec4(col, 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    );
    sky.userData.noPick = true;
    sky.userData.noXray = true;
    sky.frustumCulled = false;
    // Drawn first with no depth test: at 50 km it would otherwise fight the far ground for depth.
    sky.renderOrder = -1000;
    (sky.material as THREE.ShaderMaterial).depthTest = false;
    this.scene.add(sky);
    this.sky = sky;

    // Image-based lighting from the sky for metallic PBR.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.add(sky.clone());
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#5d5340' }));
    ground.position.y = -40;
    envScene.add(ground);
    this.scene.environment = pmrem.fromScene(envScene, 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight('#dfe9f3', '#5b4a35', 0.9);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight('#fff1d6', 2.7);
    // Shadow frustum follows the camera target and scales with view distance
    // (see updateAtmosphere): the site is far larger than one shadow map.
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    const sc = sun.shadow.camera;
    sc.near = 10;
    sc.far = 6000;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.8;
    this.scene.add(sun, sun.target);
    this.sun = sun;
  }

  /** Graphics tier: pixel ratio, shadow resolution and post-processing. */
  setQuality(q: Quality) {
    const cfg = QUALITY[q];
    const r = this.renderer;
    r.setPixelRatio(Math.min(window.devicePixelRatio, cfg.dpr));
    r.setSize(this.container.clientWidth, this.container.clientHeight);
    if (this.sun.shadow.mapSize.x !== cfg.shadow) {
      this.sun.shadow.mapSize.set(cfg.shadow, cfg.shadow);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null as unknown as THREE.WebGLRenderTarget;
    }
    this.post.apply(q);
    this.terrain.setDetail(q !== 'balanced');
    this.veg.setDetail(q === 'balanced' ? 80 : q === 'high' ? 150 : 280, q !== 'balanced');
    this.veg.updateLod(this.camera.position.x - this.world.position.x, this.camera.position.z - this.world.position.z);
    for (const d of [this.haul.dust, this.coal.dust]) d.setViewport(this.container.clientHeight * r.getPixelRatio(), this.camera.fov);
    this.cctv.fillScale = this.post.enabled ? 0.3 : 1;
  }

  // ───────────────────────── store wiring ─────────────────────────

  private bindStore() {
    let prev = useTwinStore.getState();
    this.applyGrade(prev.viewModes.xray ? 'xray' : prev.viewModes.thermal ? 'thermal' : 'none');
    this.cctv.setFovVisible(prev.viewModes.fov);
    this.tags.setEnabled(prev.viewModes.tags);
    this.network.setVisible(prev.viewModes.network);
    this.markers.setHiddenLayers(prev.hiddenLayers);
    this.unsubs.push(
      useTwinStore.subscribe((s) => {
        if (s.viewModes !== prev.viewModes) {
          this.setEnvironment(s.viewModes.environment);
          this.applyGrade(s.viewModes.xray ? 'xray' : s.viewModes.thermal ? 'thermal' : 'none');
          this.cctv.setFovVisible(s.viewModes.fov);
          this.tags.setEnabled(s.viewModes.tags);
          this.network.setVisible(s.viewModes.network);
        }
        if (s.hiddenLayers !== prev.hiddenLayers) this.markers.setHiddenLayers(s.hiddenLayers);
        if (s.quality !== prev.quality) this.setQuality(s.quality);
        if (s.alerts !== prev.alerts) {
          this.highlights.sync(s.alerts);
          this.beacons.sync(s.alerts, this.wall);
        }
        prev = s;
      }),
    );
  }

  /**
   * Scene-wide visual grade. X-ray swaps structures to additive wireframe on a
   * blueprint background; thermal renders the site as a cold radiometric scene
   * where only stockpile heat (and truck engines) glow.
   */
  private thermalMats = {
    terrain: new THREE.MeshLambertMaterial({ color: '#150f34' }),
    cold: new THREE.MeshLambertMaterial({ color: '#2a1f5e' }),
    veg: new THREE.MeshLambertMaterial({ color: '#3a2a78' }),
    engine: new THREE.MeshLambertMaterial({ color: '#ff7a1a', emissive: '#7a2200' }),
    warm: new THREE.MeshLambertMaterial({ color: '#b4235a' }),
  };

  private applyGrade(mode: 'none' | 'xray' | 'thermal') {
    if (mode === this.grade) return;
    this.highlights?.clear();
    for (const [m, mat] of this.originalMats) m.material = mat;
    this.originalMats.clear();
    this.grade = mode;
    const thermal = mode === 'thermal';
    this.plant.setThermal?.(thermal);
    this.port.setThermal?.(thermal);
    this.vegetation.visible = mode !== 'xray';
    this.haul.dust.points.visible = this.coal.dust.points.visible = mode === 'none';
    this.sky.visible = mode === 'none';
    const bg = mode === 'xray' ? '#06111b' : thermal ? '#0b0820' : '#c4d0d6';
    (this.scene.background as THREE.Color).set(bg);
    (this.scene.fog as THREE.FogExp2).color.set(bg);
    this.terrain.setOverride(mode === 'xray' ? this.xrayTerrainMat : thermal ? this.thermalMats.terrain : null);
    this.port.setSea(useTwinStore.getState().viewModes.environment, mode === 'xray');
    if (mode === 'none') return this.highlights?.resync();
    const swap = (m: THREE.Mesh, mat: THREE.Material) => {
      this.originalMats.set(m, m.material);
      m.material = mat;
    };
    if (thermal) {
      this.vegetation.traverse((o) => (o as THREE.Mesh).isMesh && swap(o as THREE.Mesh, this.thermalMats.veg));
    }
    this.world.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || o.userData.noXray || o.userData.thermal) return;
      let p = o.parent;
      while (p) {
        if (p.userData.noXray || p === this.vegetation) return;
        p = p.parent;
      }
      if (mode === 'xray') {
        swap(m, this.xrayMat);
      } else {
        const truckPart = o.name.startsWith('truck-');
        const hot = truckPart && /body|chassis/.test(o.name);
        const warm = truckPart && /wheels|beacon/.test(o.name);
        const motor = o.userData.entityId === 'CR-01' || /^EX-/.test(o.userData.entityId ?? '');
        swap(m, hot ? this.thermalMats.engine : warm || motor ? this.thermalMats.warm : this.thermalMats.cold);
      }
    });
    this.highlights.resync();
  }

  // ───────────────────────── camera ─────────────────────────

  /** Heading in radians: 0 when north (−z) is up the screen, growing clockwise. */
  heading() {
    return -this.controls.getAzimuthalAngle();
  }

  /** Tilt in radians: 0 looking straight down. */
  tilt() {
    return this.controls.getPolarAngle();
  }

  private orbitNow() {
    const off = this.camera.position.clone().sub(this.controls.target);
    const sp = new THREE.Spherical().setFromVector3(off);
    return { az: sp.theta, polar: sp.phi, dist: sp.radius, target: this.controls.target.clone() };
  }

  /** Move around the target: any of heading (az), tilt (polar), distance and target, eased. */
  navTo(to: Partial<{ az: number; polar: number; dist: number; target: THREE.Vector3 }>, dur = 0.55) {
    this.tween = null;
    this.follow = null;
    const from = this.orbitNow();
    const dist = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, to.dist ?? from.dist));
    const polar = Math.min(this.controls.maxPolarAngle, Math.max(TOP_DOWN, to.polar ?? from.polar));
    this.nav = { from, to: { az: to.az ?? from.az, polar, dist, target: to.target ?? from.target }, t: 0, dur };
    useTwinStore.getState().setActivePreset(null);
  }

  /** North up (keeps tilt and zoom). */
  northUp() {
    this.navTo({ az: 0 });
  }

  /** 2D (straight down) ↔ 3D (tilted), like the map's tilt button. */
  toggleTilt() {
    this.navTo({ polar: this.tilt() > 0.2 ? TOP_DOWN : TILT_3D });
  }

  rotateBy(rad: number) {
    this.navTo({ az: this.orbitNow().az + rad }, 0.3);
  }

  tiltBy(rad: number) {
    this.navTo({ polar: this.tilt() + rad }, 0.3);
  }

  /** Zoom by a factor (<1 in), toward a screen point when given (the ground under it stays put). */
  zoomBy(k: number, at?: { x: number; y: number }) {
    const now = this.orbitNow();
    const dist = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, now.dist * k));
    const real = dist / now.dist;
    let target = now.target;
    const g = at && this.groundAt(at.x, at.y);
    if (g) target = g.clone().lerp(now.target, real);
    this.navTo({ dist, target }, 0.45);
  }

  /** Zoom at once (no easing) by a factor toward the ground under a screen point: the wheel. */
  private zoomAt(k: number, x: number, y: number) {
    this.tween = null;
    this.nav = null;
    this.follow = null;
    const t = this.controls.target;
    const off = this.camera.position.clone().sub(t);
    const dist = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, off.length() * k));
    const real = dist / off.length();
    if (Math.abs(real - 1) < 1e-4) return;
    const g = this.groundAt(x, y);
    if (g) t.copy(g.clone().lerp(t, real));
    this.camera.position.copy(t).add(off.multiplyScalar(real));
    useTwinStore.getState().setActivePreset(null);
  }

  /** Pan by a fraction of the view, in screen directions (x right, y up). */
  panBy(fx: number, fy: number) {
    const now = this.orbitNow();
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).setY(0).normalize();
    const fwd = new THREE.Vector3(0, 1, 0).cross(right).normalize();
    const span = now.dist * Math.tan((this.camera.fov * Math.PI) / 360) * 2;
    const target = now.target.clone().addScaledVector(right, fx * span).addScaledVector(fwd, fy * span);
    this.navTo({ target }, 0.3);
  }

  /** The ground point under a screen point (on the level of the orbit target, refined on the terrain). */
  private groundAt(x: number, y: number): THREE.Vector3 | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    let h = this.controls.target.y;
    let p: THREE.Vector3 | null = null;
    for (let i = 0; i < 3; i++) {
      p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -h), new THREE.Vector3());
      if (!p) return null;
      h = heightAt(p.x, p.z);
    }
    return p;
  }

  flyTo(pos: THREE.Vector3, target: THREE.Vector3, dur = 1.9) {
    this.follow = null;
    this.nav = null;
    this.tween = {
      fromPos: this.camera.position.clone(),
      toPos: pos.clone(),
      fromTarget: this.controls.target.clone(),
      toTarget: target.clone(),
      t: 0,
      dur,
    };
  }

  flyToPreset(id: PresetId) {
    const p = PRESETS[id];
    this.flyTo(new THREE.Vector3(...p.pos), new THREE.Vector3(...p.target));
    useTwinStore.getState().setActivePreset(id);
  }

  /** Frame a world point from the current viewing direction at a given distance. */
  flyToPoint(target: THREE.Vector3, distance = 70) {
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    dir.y = Math.max(dir.y, 0.45);
    dir.normalize();
    this.flyTo(target.clone().addScaledVector(dir, distance), target);
    useTwinStore.getState().setActivePreset(null);
  }

  flyToEntity(id: string, distance?: number) {
    if (id.startsWith('CAM-')) {
      const u = this.cctv.get(id);
      if (!u) return;
      const t = u.def.target.clone();
      const from = u.camera.position.clone();
      const back = from.clone().sub(t).normalize();
      this.flyTo(
        from
          .clone()
          .addScaledVector(back, 20)
          .add(new THREE.Vector3(0, 10, 0)),
        t,
      );
      useTwinStore.getState().setActivePreset(null);
      return;
    }
    if (!this.entityPosition(id, this.tmp)) return;
    const d = distance ?? (id.startsWith('BG-') ? 110 : isVehicle(id) ? 45 : 75);
    this.flyToPoint(this.tmp.clone(), d);
    if (isVehicle(id)) this.follow = id;
  }

  flyToAlert(alertId: string) {
    const a = useTwinStore.getState().alerts.find((x) => x.id === alertId);
    if (!a) return;
    if (isVehicle(a.entityId)) return this.flyToEntity(a.entityId!, 60);
    this.flyToPoint(new THREE.Vector3(...a.position), a.kind === 'highwall-movement' ? 130 : 80);
  }

  entityPosition(id: string, out: THREE.Vector3) {
    for (const z of this.zones) if (z.entityPosition?.(id, out)) return true;
    const u = this.cctv.get(id);
    if (u) {
      out.copy(u.root.position);
      return true;
    }
    return false;
  }

  // ───────────────────────── picking ─────────────────────────

  private bindEvents() {
    const el = this.renderer.domElement;
    const onResize = () => {
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      this.renderer.setSize(w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.post.resize();
      for (const d of [this.haul.dust, this.coal.dust]) d.setViewport(h * this.renderer.getPixelRatio(), this.camera.fov);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(this.container);
    this.unsubs.push(() => ro.disconnect());

    const down = (e: PointerEvent) => {
      this.downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
    };
    const up = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 5 || e.button !== 0) return;
      const tag = this.tags.hitTest(e.clientX, e.clientY);
      const pin = tag ? null : this.alertTags.hitTest(e.clientX, e.clientY);
      if (pin) return this.alertTags.activate(pin, (id) => this.flyToAlert(id));
      const label = tag ? null : this.pickLabel(e);
      if (label) return this.activateLabel(label);
      useTwinStore.getState().select(tag ?? this.pick(e, true));
    };
    const move = (e: PointerEvent) => {
      const now = performance.now();
      if (now - this.lastHover < 70 || e.buttons) return;
      this.lastHover = now;
      const tag = this.tags.hitTest(e.clientX, e.clientY);
      const pin = tag ? null : this.alertTags.hitTest(e.clientX, e.clientY);
      this.alertTags.setHover(pin);
      const label = tag || pin ? null : this.pickLabel(e);
      this.setLabelHover(label);
      const hit = pin || label ? null : (tag ?? this.pick(e, false));
      el.style.cursor = pin || label || hit ? 'pointer' : 'grab';
      useTwinStore.getState().setHovered(label ? `fly:${(label.userData.label as { text?: string }).text ?? ''}` : (hit?.id ?? null));
    };
    // Right-click (without dragging: right-drag pans) opens a menu for what is under the pointer.
    const context = (e: MouseEvent) => {
      e.preventDefault();
      if (Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 5) return;
      const pe = e as PointerEvent;
      const tag = this.tags.hitTest(e.clientX, e.clientY);
      const label = tag ? null : this.pickLabel(pe);
      const st = useTwinStore.getState();
      if (label) {
        const a = label.userData.flyTo as { preset?: PresetId; entity?: string; kind?: Selection['kind'] };
        const text = (label.userData.label as { text?: string }).text ?? '';
        return st.openContext({ x: e.clientX, y: e.clientY, target: a.entity && a.kind ? { id: a.entity, kind: a.kind } : null, label: text, preset: a.preset });
      }
      const hit = tag ?? this.pick(pe, true);
      st.openContext(hit && hit.kind !== 'camera' ? { x: e.clientX, y: e.clientY, target: hit } : null);
    };
    const leave = () => {
      this.alertTags.setHover(null);
      this.setLabelHover(null);
      useTwinStore.getState().setHovered(null);
    };
    const start = () => {
      this.tween = null;
      this.nav = null;
      this.follow = null;
      el.style.cursor = 'grabbing';
    };
    const end = () => (el.style.cursor = 'grab');
    // Double-click zooms in on that spot; with Shift, Ctrl or ⌘ it zooms out (as on a map).
    const dbl = (e: MouseEvent) => {
      e.preventDefault();
      this.zoomBy(e.shiftKey || e.ctrlKey || e.metaKey || e.altKey ? 2 : 0.5, { x: e.clientX, y: e.clientY });
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    el.addEventListener('contextmenu', context);
    el.addEventListener('dblclick', dbl);
    // Wheel and trackpad pinch: zoom toward the ground under the pointer (before OrbitControls sees it).
    const wheel = (e: WheelEvent) => {
      if (e.target !== el) return;
      e.preventDefault();
      e.stopPropagation();
      const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      const k = Math.exp(Math.max(-1, Math.min(1, px * (e.ctrlKey ? 0.01 : 0.0018))));
      this.zoomAt(k, e.clientX, e.clientY);
    };
    this.container.addEventListener('wheel', wheel, { capture: true, passive: false });
    this.controls.addEventListener('start', start);
    this.controls.addEventListener('end', end);
    this.unsubs.push(() => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
      el.removeEventListener('contextmenu', context);
      el.removeEventListener('dblclick', dbl);
      this.container.removeEventListener('wheel', wheel, { capture: true });
      this.controls.removeEventListener('start', start);
      this.controls.removeEventListener('end', end);
    });
  }

  private pickTargets: THREE.Object3D[] | null = null;
  private hoverLabel: THREE.Sprite | null = null;

  /** Scene labels with a click action (zones, cameras, barges, checkpoints, stockpiles) under the pointer. */
  private pickLabel(e: PointerEvent): THREE.Sprite | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const shown = (o: THREE.Object3D | null): boolean => !o || (o.visible && shown(o.parent));
    const live = this.labels.filter((l) => l.userData.flyTo && shown(l));
    // Labels draw on top of everything, so the nearest label under the pointer wins.
    return (this.raycaster.intersectObjects(live, false)[0]?.object as THREE.Sprite | undefined) ?? null;
  }

  private setLabelHover(l: THREE.Sprite | null) {
    if (l === this.hoverLabel) return;
    if (this.hoverLabel) {
      this.hoverLabel.material.color.setScalar(1);
    }
    this.hoverLabel = l;
    if (l) {
      l.material.color.setScalar(1.25);
    }
  }

  private activateLabel(l: THREE.Sprite) {
    const a = l.userData.flyTo as { preset?: PresetId; entity?: string; kind?: Selection['kind'] };
    this.setLabelHover(null);
    if (a.preset) return this.flyToPreset(a.preset);
    if (a.entity && a.kind) {
      useTwinStore.getState().select({ id: a.entity, kind: a.kind });
      this.flyToEntity(a.entity, a.kind === 'stockpile' ? 160 : undefined);
    }
  }

  private pick(e: PointerEvent, withTerrain: boolean): Selection | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    this.pickTargets ??= [...this.zones.map((z) => z.root), this.cctv.root];
    const targets = withTerrain ? [...this.pickTargets, this.terrain.group] : this.pickTargets;
    const hits = this.raycaster.intersectObjects(targets, true);
    let frustumHit: string | null = null;
    for (const h of hits) {
      const o = h.object;
      if (o.userData.isTerrain) break;
      if (o.userData.noPick || (o as THREE.Sprite).isSprite || !o.visible) continue;
      if (o.userData.isFrustum) {
        frustumHit ??= o.userData.entityId ?? null;
        continue;
      }
      const fleetIds = o.userData.instanceIds as string[] | undefined;
      const truck = (fleetIds && h.instanceId !== undefined ? fleetIds[h.instanceId] : undefined) ?? this.haul.truckIdFromHit(o, h.instanceId) ?? this.coal.truckIdFromHit(o, h.instanceId);
      if (truck) return { id: truck, kind: 'vehicle' };
      const id = o.userData.entityId as string | undefined;
      if (id) return { id, kind: kindOf(id) };
    }
    return frustumHit ? { id: frustumHit, kind: 'camera' } : null;
  }

  setPipElement(el: HTMLElement | null) {
    this.pipEl = el;
  }

  // ───────────────────────── frame loop ─────────────────────────

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    this.timer.update();
    const dt = Math.min(0.1, this.timer.getDelta());
    this.wall += dt;
    this.frameNo++;
    const st = useTwinStore.getState();
    const simDt = st.paused ? 0 : dt * st.timeScale;
    // Sources produce records, mappings update objects, the scene view copies what it draws.
    twin.tick(simDt);
    sceneData.sync();
    const ctx: ZoneContext = { stream: sceneData, t: sceneData.simTime, wall: this.wall };

    // Dashboard view covers the canvas: keep the data feed running, skip 3D work.
    if (st.view !== 'twin') {
      this.tags.hideAll();
      this.alertTags.hideAll();
      this.fpsTime = 0;
      this.frames = 0;
      return;
    }
    const targetExplode = st.viewModes.exploded ? 1 : 0;
    this.explode += (targetExplode - this.explode) * Math.min(1, dt * 2.2);
    if (Math.abs(targetExplode - this.explode) < 0.001) this.explode = targetExplode;
    this.plant.setExploded(this.explode);

    for (const z of this.zones) z.update(simDt, ctx);
    this.terrain.uniforms.uTime.value = this.wall;
    // Focus view fades in/out over ~0.4 s; inactive under the X-ray / thermal grades.
    // Environment on/off cross-fades the ground's imagery (the clip and trees switch at once).
    const envU = this.terrain.uniforms.uEnv;
    envU.value += ((st.viewModes.environment ? 1 : 0) - envU.value) * Math.min(1, dt * 6);
    if (Math.abs((st.viewModes.environment ? 1 : 0) - envU.value) < 0.002) envU.value = st.viewModes.environment ? 1 : 0;
    const focusTarget = st.viewModes.focus && this.grade === 'none' ? 1 : 0;
    focusUniform.value += (focusTarget - focusUniform.value) * Math.min(1, dt * 8);
    if (Math.abs(focusTarget - focusUniform.value) < 0.002) focusUniform.value = focusTarget;
    this.veg.uniforms.uTime.value = this.wall;
    if (this.frameNo % 12 === 0) {
      // Camera in site space (the world root may be rebased).
      this.veg.updateLod(this.camera.position.x - this.world.position.x, this.camera.position.z - this.world.position.z);
    }
    (this.sky.material as THREE.ShaderMaterial).uniforms.uTime.value = this.wall;
    const selId = st.selection?.id ?? null;
    this.cctv.update(selId);
    this.highlights.update(this.wall);
    this.beacons.update(this.wall);
    this.updateSelectionRing(selId);
    this.updateCamera(dt);
    this.rebaseIfNeeded();
    this.updateAtmosphere();
    this.streamTerrain();
    const headerPx = 140;
    this.tags.update(dt, this.camera, this.world.position, headerPx);
    this.alertTags.update(dt, this.camera, this.world.position, headerPx);

    // Main pass
    const r = this.renderer;
    const w = r.domElement.clientWidth;
    const h = r.domElement.clientHeight;
    const pipOpen = st.selection?.kind === 'camera' && !!this.pipEl;
    this.renderThumbs(dt, pipOpen);
    if (pipOpen) this.renderPip(st.selection!.id, dt);
    r.setScissorTest(false);
    r.setViewport(0, 0, w, h);
    r.shadowMap.needsUpdate = true;
    let calls: number;
    if (this.post.enabled && this.grade === 'none') {
      r.info.autoReset = false;
      r.info.reset();
      this.post.render();
      calls = r.info.render.calls;
      r.info.autoReset = true;
    } else {
      r.render(this.scene, this.camera);
      calls = r.info.render.calls;
    }
    // Read the frame before the camera thumbnails are drawn over it (the drawing buffer is not preserved).
    if (this.captureWaiters.length) {
      const url = r.domElement.toDataURL('image/png');
      for (const f of this.captureWaiters.splice(0)) f(url);
    }
    this.compositeThumbs();

    // CCTV picture-in-picture: last rendered frame, blitted into the HUD's transparent viewport.
    if (pipOpen) this.compositePip();

    this.frames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      st.setPerf(Math.round(this.frames / this.fpsTime), calls);
      this.frames = 0;
      this.fpsTime = 0;
    }
  };

  private updateCamera(dt: number) {
    if (this.nav) {
      const n = this.nav;
      n.t = Math.min(1, n.t + dt / n.dur);
      const k = 1 - (1 - n.t) ** 3;
      let dAz = n.to.az - n.from.az;
      dAz = Math.atan2(Math.sin(dAz), Math.cos(dAz));
      const az = n.from.az + dAz * k;
      const polar = n.from.polar + (n.to.polar - n.from.polar) * k;
      const dist = n.from.dist * Math.pow(n.to.dist / n.from.dist, k);
      this.controls.target.lerpVectors(n.from.target, n.to.target, k);
      this.camera.position.copy(this.controls.target).add(new THREE.Vector3().setFromSphericalCoords(dist, polar, az));
      if (n.t >= 1) this.nav = null;
    } else if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + dt / tw.dur);
      const k = tw.t < 0.5 ? 4 * tw.t ** 3 : 1 - (-2 * tw.t + 2) ** 3 / 2;
      const hop = Math.sin(Math.PI * k) * tw.fromPos.distanceTo(tw.toPos) * 0.12;
      this.camera.position.lerpVectors(tw.fromPos, tw.toPos, k);
      this.camera.position.y += hop;
      this.controls.target.lerpVectors(tw.fromTarget, tw.toTarget, k);
      if (tw.t >= 1) this.tween = null;
    } else if (this.follow && this.entityPosition(this.follow, this.tmp)) {
      const delta = this.tmp.clone().sub(this.controls.target);
      this.controls.target.add(delta);
      this.camera.position.add(delta);
    }
    // Keep the orbit target above terrain.
    const g = heightAt(this.controls.target.x, this.controls.target.z);
    if (this.controls.target.y < g - 2) this.controls.target.y = g;
    this.controls.update();
    const cg = heightAt(this.camera.position.x, this.camera.position.z);
    if (this.camera.position.y < cg + 4) this.camera.position.y = cg + 4;
  }

  /** Environment off: site model only (no imagery, trees or land beyond the site). */
  private setEnvironment(on: boolean) {
    this.terrain.setEnvironment(on);
    this.vegetation.visible = on;
  }

  /** Refine the streamed ground around the camera; the twin reports ready once the first view has loaded. */
  private streamTerrain() {
    const v = this.terrainViews[0];
    v.x = this.camera.position.x - this.world.position.x;
    v.y = this.camera.position.y - this.world.position.y;
    v.z = this.camera.position.z - this.world.position.z;
    // View frustum in site space, widened by 250 m so turning the camera rarely reveals coarse tiles.
    const m = this.cullMat.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).multiply(this.world.matrixWorld);
    v.frustum!.setFromProjectionMatrix(m);
    for (const p of v.frustum!.planes) p.constant += 250;
    this.terrain.update(this.terrainViews);
    const st = useTwinStore.getState();
    if (!st.ready && (this.terrain.settled || performance.now() - this.terrainSince > 12000)) {
      performance.mark('twin:ready');
      st.setReady();
    }
  }

  /**
   * Scale-dependent atmosphere for a 17 km site viewed from 15 m to 25 km:
   * clip planes, fog density, sky dome and the shadow frustum all follow the
   * camera's distance to its orbit target.
   */
  private updateAtmosphere() {
    const cam = this.camera;
    const t = this.controls.target;
    const dist = cam.position.distanceTo(t);
    const near = THREE.MathUtils.clamp(dist * 0.003, 0.5, 60);
    const far = Math.max(9000, dist * 3.2 + 14000);
    if (Math.abs(cam.near - near) / near > 0.05 || cam.far !== far) {
      cam.near = near;
      cam.far = far;
      cam.updateProjectionMatrix();
    }
    (this.scene.fog as THREE.FogExp2).density = 0.25 / (dist + 400);
    this.sky.position.copy(cam.position);
    this.sky.scale.setScalar((far * 0.9) / 4000);
    // Shadow box around the target, sized to what is on screen, snapped to
    // shadow-map texels so it doesn't shimmer as the camera moves.
    const half = THREE.MathUtils.clamp(dist * 1.1, 160, 3500);
    const sun = this.sun;
    const sc = sun.shadow.camera;
    const texel = (2 * half) / sun.shadow.mapSize.x;
    const cx = Math.round(t.x / texel) * texel;
    const cz = Math.round(t.z / texel) * texel;
    if (sc.right !== half || sun.target.position.x !== cx || sun.target.position.z !== cz) {
      sc.left = -half;
      sc.right = half;
      sc.top = half;
      sc.bottom = -half;
      sc.far = 2 * half + 1500;
      sc.updateProjectionMatrix();
      sun.target.position.set(cx, t.y, cz);
      sun.position
        .copy(SUN_DIR)
        .multiplyScalar(half + 700)
        .add(sun.target.position);
      sun.target.updateMatrixWorld();
    }
  }

  /** Floating-origin guard: shift the world back toward the render origin. */
  private rebaseIfNeeded() {
    const d = this.controls.target.clone().add(this.world.position);
    if (d.length() < REBASE_DISTANCE) return;
    this.world.position.sub(this.controls.target);
    this.camera.position.sub(this.controls.target);
    this.controls.target.set(0, 0, 0);
  }

  private updateSelectionRing(id: string | null) {
    const ring = this.selectRing;
    if (!id || id.startsWith('CAM-') || !this.entityPosition(id, this.tmp)) {
      ring.visible = false;
      return;
    }
    ring.visible = true;
    const radius = id.startsWith('HT-') ? 8 : id.startsWith('DT-') ? 5 : id.startsWith('EX-') ? 10 : id.startsWith('BG-') ? 46 : id.startsWith('SP-') ? 34 : 16;
    ring.position.set(this.tmp.x, (id.startsWith('BG-') ? SEA_Y + 0.2 : heightAt(this.tmp.x, this.tmp.z)) + 0.5, this.tmp.z);
    const s = radius * (1 + Math.sin(this.wall * 4) * 0.04);
    ring.scale.set(s, 1, s);
  }

  /** Hide scene overlays (cones, labels, selection ring) for a CCTV-eye render. */
  private hideOverlays() {
    const hidden: THREE.Object3D[] = [];
    for (const u of this.cctv.units) {
      for (const o of [u.frustum, u.edges, u.label]) {
        if (o.visible) {
          o.visible = false;
          hidden.push(o);
        }
      }
    }
    for (const o of [this.selectRing, this.site.fences, ...this.labels]) {
      if (o.visible) {
        o.visible = false;
        hidden.push(o);
      }
    }
    return hidden;
  }

  /** Point a CCTV camera for this frame (PTZ units patrol around their preset). */
  private aimCctv(unit: NonNullable<ReturnType<CameraFrustums['get']>>, aspect: number) {
    const cam = unit.camera;
    if (unit.def.ptz) {
      const t = unit.def.target.clone();
      t.x += Math.sin(this.wall * 0.15) * 6;
      cam.lookAt(t);
    }
    if (cam.aspect !== aspect) {
      cam.aspect = aspect;
      cam.updateProjectionMatrix();
    }
    return cam;
  }

  private thumbCursor = 0;
  private frameNo = 0;
  private captureWaiters: ((png: string) => void)[] = [];

  /** PNG data URL of the next rendered 3D frame (without the HUD). */
  capture(): Promise<string> {
    return new Promise((res) => this.captureWaiters.push(res));
  }

  private thumbTargets = new Map<string, THREE.WebGLRenderTarget>();
  private blitCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private blitMat = new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false });
  private blitScene = new THREE.Scene().add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blitMat));
  private wallBg = new THREE.Color('#0b1118');
  private wallBgLight = new THREE.Color('#f5f7fa');

  private visibleTiles() {
    return [...thumbRegistry.entries()].filter(([, el]) => el.isConnected && el.offsetParent !== null);
  }

  /**
   * Camera-wall thumbnails: each is a full extra scene render, so they are
   * throttled by wall-clock time, not frame rate: round-robin, ~3 fps per tile
   * (at most one render per frame), halved while the large live view is open.
   * Each tile keeps its last frame in its own texture; no GPU→CPU readback.
   */
  private thumbAcc = 0;
  private renderThumbs(dt: number, pipOpen: boolean) {
    const tiles = this.visibleTiles();
    if (!tiles.length) return;
    const rate = Math.min(24, tiles.length * 3) * (pipOpen ? 0.5 : 1);
    this.thumbAcc = Math.min(this.thumbAcc + dt * rate, 1);
    if (this.thumbAcc < 1) return;
    this.thumbAcc -= 1;
    const [id] = tiles[this.thumbCursor++ % tiles.length];
    const unit = this.cctv.get(id);
    if (!unit) return;
    let rt = this.thumbTargets.get(id);
    if (!rt) {
      rt = new THREE.WebGLRenderTarget(400, 225, { samples: 4 });
      this.thumbTargets.set(id, rt);
    }
    const r = this.renderer;
    const cam = this.aimCctv(unit, 16 / 9);
    const hidden = this.hideOverlays();
    // CCTV footage stays natural: no focus grade inside camera feeds.
    const focus = focusUniform.value;
    focusUniform.value = 0;
    r.setRenderTarget(rt);
    r.render(this.scene, cam);
    r.setRenderTarget(null);
    focusUniform.value = focus;
    for (const o of hidden) o.visible = true;
  }

  /** Draw each thumbnail texture onto the canvas under its transparent tile. */
  private compositeThumbs() {
    const grid = wallRegistry.grid;
    if (!grid || grid.offsetParent === null) return;
    const r = this.renderer;
    const crect = r.domElement.getBoundingClientRect();
    // The wall may sit in a scrolled panel or column: clip to what is actually visible.
    let vis = grid.getBoundingClientRect();
    for (let a = grid.parentElement; a && a !== document.body; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.overflowY === 'visible' && cs.overflowX === 'visible') continue;
      const b = a.getBoundingClientRect();
      const l = Math.max(vis.left, b.left);
      const t = Math.max(vis.top, b.top);
      vis = new DOMRect(l, t, Math.max(0, Math.min(vis.right, b.right) - l), Math.max(0, Math.min(vis.bottom, b.bottom) - t));
    }
    if (vis.width < 1 || vis.height < 1) return;
    const clip = (b: DOMRect) => {
      const l = Math.max(b.left, vis.left);
      const t = Math.max(b.top, vis.top);
      return new DOMRect(l, t, Math.max(0, Math.min(b.right, vis.right) - l), Math.max(0, Math.min(b.bottom, vis.bottom) - t));
    };
    const toGl = (b: DOMRect) => [b.left - crect.left, crect.bottom - b.bottom, b.width, b.height] as const;
    const prevClear = r.getClearColor(new THREE.Color());
    const prevAlpha = r.getClearAlpha();
    const prevExposure = r.toneMappingExposure;
    r.setScissorTest(true);
    const [gx, gy, gw, gh] = toGl(vis);
    r.setScissor(gx, gy, gw, gh);
    // Gaps between tiles match the panel: dark in the dark theme, light in the light one.
    r.setClearColor(document.documentElement.dataset.theme === 'light' ? this.wallBgLight : this.wallBg, 1);
    r.clear(true, false, false);
    r.toneMappingExposure = 1.1;
    for (const [id, el] of this.visibleTiles()) {
      const rt = this.thumbTargets.get(id);
      if (!rt) continue;
      const full = el.getBoundingClientRect();
      const c = clip(full);
      if (c.width < 1 || c.height < 1) continue;
      // Viewport keeps the whole tile so the picture is not squashed; the scissor cuts it to the visible part.
      r.setScissor(...toGl(c));
      // A video frame stays dark under the picture, whichever theme the panel is in.
      r.setClearColor(this.wallBg, 1);
      r.clear(true, false, false);
      r.setViewport(...toGl(full));
      if (this.blitMat.map !== rt.texture) {
        if (!this.blitMat.map) this.blitMat.needsUpdate = true;
        this.blitMat.map = rt.texture;
      }
      r.render(this.blitScene, this.blitCam);
    }
    r.setScissorTest(false);
    r.setClearColor(prevClear, prevAlpha);
    r.toneMappingExposure = prevExposure;
  }

  /**
   * Large live view: rendered offscreen at ~20 fps (CCTV-like cadence, and a
   * full scene render saved on most frames), composited every frame.
   */
  private pipRT: THREE.WebGLRenderTarget | null = null;
  private pipAcc = 1;
  private pipCam: string | null = null;
  private renderPip(camId: string, dt: number) {
    const unit = this.cctv.get(camId);
    const el = this.pipEl;
    if (!unit || !el) return;
    const r = this.renderer;
    const rect = el.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = r.getPixelRatio();
    const pw = Math.round(rect.width * dpr);
    const ph = Math.round(rect.height * dpr);
    if (!this.pipRT) this.pipRT = new THREE.WebGLRenderTarget(pw, ph, { samples: 4, type: THREE.HalfFloatType });
    const resized = this.pipRT.width !== pw || this.pipRT.height !== ph;
    if (resized) this.pipRT.setSize(pw, ph);
    // Switching camera or resizing renders immediately; otherwise ~20 fps.
    this.pipAcc += dt * 20;
    if (this.pipAcc < 1 && !resized && this.pipCam === camId) {
      this.tickDetections(camId, dt);
      return;
    }
    this.pipAcc = Math.min(this.pipAcc - 1, 1);
    if (this.pipAcc < 0) this.pipAcc = 0;
    this.pipCam = camId;
    const cam = this.aimCctv(unit, rect.width / rect.height);
    const hidden = this.hideOverlays();
    const focus = focusUniform.value;
    focusUniform.value = 0;
    r.setRenderTarget(this.pipRT);
    r.render(this.scene, cam);
    r.setRenderTarget(null);
    focusUniform.value = focus;
    for (const o of hidden) o.visible = true;
    this.tickDetections(camId, dt, cam);
  }

  private compositePip() {
    const el = this.pipEl;
    if (!el || !this.pipRT || this.pipCam === null) return;
    const r = this.renderer;
    const rect = el.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const crect = r.domElement.getBoundingClientRect();
    const x = rect.left - crect.left;
    const y = crect.bottom - rect.bottom;
    const prevExposure = r.toneMappingExposure;
    r.toneMappingExposure = 1.1;
    r.setScissorTest(true);
    r.setScissor(x, y, rect.width, rect.height);
    r.setViewport(x, y, rect.width, rect.height);
    if (this.blitMat.map !== this.pipRT.texture) this.blitMat.map = this.pipRT.texture;
    r.render(this.blitScene, this.blitCam);
    r.setScissorTest(false);
    r.toneMappingExposure = prevExposure;
  }

  private tickDetections(camId: string, dt: number, cam?: THREE.PerspectiveCamera) {
    const unit = this.cctv.get(camId);
    if (!unit) return;

    this.detTimer -= dt;
    if (this.detTimer <= 0) {
      this.detTimer = 0.12;
      const c = cam ?? this.aimCctv(unit, this.pipRT ? this.pipRT.width / this.pipRT.height : 16 / 9);
      pipBus.emit(camId, this.detect(unit.def.id, c));
    }
  }

  // ───────────────────────── AI detections ─────────────────────────

  private detect(camId: string, cam: THREE.PerspectiveCamera): Detection[] {
    const unit = this.cctv.get(camId)!;
    const range = unit.def.range * 1.4;
    const out: Detection[] = [];
    const box = new THREE.Box3();
    const p = sceneData.plant;
    const add = (b: THREE.Box3, label: string, conf: number, tone: Detection['tone'], cls?: string, track?: string) => {
      const d = projectBox(b, cam);
      if (d) out.push({ ...d, label, conf, tone, cls, track, pos: cls ? [b.getCenter(this.tmp2).x, b.min.y, this.tmp2.z] : undefined });
    };
    const near = (v: THREE.Vector3) => v.distanceTo(cam.position) < range;

    for (const t of sceneData.fleet) {
      if (!near(t.pos)) continue;
      box.setFromCenterAndSize(this.tmp.copy(t.pos).add(new THREE.Vector3(0, 3.6 * TRUCK_SCALE, 0)), new THREE.Vector3(10.5, 7.2, 10.5).multiplyScalar(TRUCK_SCALE));
      const kmh = t.speed * 3.6;
      const alarm = t.status === 'alarm';
      add(box, `${t.id} · haul truck · ${kmh.toFixed(0)} km/h${t.fatigue > 0.75 ? ' · FATIGUE' : ''}`, 0.93 + Math.random() * 0.05, alarm ? 'alarm' : 'ok', 'vehicle', t.id);
    }
    for (const t of sceneData.coalFleet) {
      if (!near(t.pos)) continue;
      box.setFromCenterAndSize(this.tmp.copy(t.pos).add(new THREE.Vector3(0, 1.75 * TRUCK_SCALE, 0)), new THREE.Vector3(8.8, 3.5, 8.8).multiplyScalar(TRUCK_SCALE));
      add(box, `${t.id} · coal tipper · ${(t.speed * 3.6).toFixed(0)} km/h`, 0.92 + Math.random() * 0.06, t.status === 'alarm' ? 'alarm' : 'ok', 'vehicle', t.id);
    }
    for (const ex of ['EX-01', 'EX-02']) {
      if (this.pit.entityPosition(ex, this.tmp) && near(this.tmp)) {
        box.setFromCenterAndSize(this.tmp.clone().add(new THREE.Vector3(0, 4.2, 0)), new THREE.Vector3(13, 8.5, 13));
        add(box, `${ex} · excavator · swing zone`, 0.97, 'info', 'vehicle', ex);
      }
    }
    for (const [wi, w] of this.workers.entries()) {
      const wp = w.getWorldPosition(this.tmp).sub(this.world.position);
      if (!near(wp)) continue;
      box.setFromCenterAndSize(wp.clone().add(new THREE.Vector3(0, 0.95, 0)), new THREE.Vector3(0.9, 1.9, 0.9));
      const ok = w.userData.worker.compliant;
      add(box, ok ? 'Person · hard hat ✓ hi-vis ✓' : 'Person · NO HARD HAT', 0.86 + Math.random() * 0.08, ok ? 'ok' : 'alarm', ok ? 'person' : 'no-hardhat', `worker-${wi + 1}`);
    }
    const prof = unit.def.profile;
    if (prof === 'chute') {
      const c = LAYOUT.chuteCV02.clone().setY(LAYOUT.chuteCV02.y + 1);
      box.setFromCenterAndSize(c, new THREE.Vector3(4, 5, 4));
      add(
        box,
        p.chuteBlocked ? `CHUTE BLOCKAGE · fill ${(p.chuteLevel * 100).toFixed(0)}%` : `Chute flow clear · fill ${(p.chuteLevel * 100).toFixed(0)}%`,
        0.97,
        p.chuteBlocked ? 'alarm' : 'ok',
      );
    }
    if (prof === 'barge-trim') {
      for (const b of sceneData.barges) {
        if (!this.port.entityPosition(b.id, this.tmp) || !near(this.tmp)) continue;
        box.setFromCenterAndSize(this.tmp.clone().add(new THREE.Vector3(0, 5, 0)), new THREE.Vector3(24, 10, 80));
        const bad = Math.abs(b.trim) > 0.3;
        add(box, `${b.id} · trim ${b.trim >= 0 ? '+' : ''}${b.trim.toFixed(2)} m · ${bad ? 'REALIGN CHUTE' : 'ALIGNED'}`, 0.95, bad ? 'warn' : 'ok');
      }
    }
    if (prof === 'stockpile-thermal') {
      for (const sp of sceneData.stockpiles) {
        for (const h of sp.hotspots) {
          const wpos = sceneData.hotspotWorld(sp, h);
          if (!near(wpos) || h.temp < 45) continue;
          box.setFromCenterAndSize(wpos, new THREE.Vector3(7, 4, 7));
          add(box, `Hotspot ${h.temp.toFixed(1)}°C`, 0.99, h.temp > 65 ? 'alarm' : 'warn');
        }
      }
    }
    if (prof === 'highwall') {
      box.set(new THREE.Vector3(-345, -40, -100), new THREE.Vector3(-245, 0, -78));
      const alarm = p.radarDisp > 6;
      add(box, `Crest deformation ${p.radarDisp.toFixed(1)} mm/day${alarm ? ' · ACCELERATING' : ''}`, 0.9, alarm ? 'alarm' : 'info');
    }
    return out;
  }

  // ───────────────────────── verification ─────────────────────────

  /** Grounding audit: every snapped asset must sit on the terrain heightmap. */
  audit() {
    const fails: { name: string; dy: number }[] = [];
    let checked = 0;
    let maxDy = 0;
    this.world.updateMatrixWorld(true);
    this.world.traverse((o) => {
      const g = o.userData.grounded as { halfW: number; halfD: number; skip?: boolean } | undefined;
      if (!g || g.skip) return;
      let p = o.parent;
      while (p) {
        if (p.userData.dynamic && p.parent?.name === 'ProcessingPlantZone') return; // exploded assemblies move
        p = p.parent;
      }
      const wp = o.getWorldPosition(new THREE.Vector3());
      const gy = groundY(wp.x, wp.z, g.halfW, g.halfD, o.rotation.y);
      const dy = Math.abs(wp.y - gy);
      checked++;
      maxDy = Math.max(maxDy, dy);
      if (dy > 0.75) fails.push({ name: o.name || o.userData.entityId || o.type, dy: +dy.toFixed(2) });
    });
    let truckMax = 0;
    for (const t of [...sceneData.fleet, ...sceneData.coalFleet]) truckMax = Math.max(truckMax, Math.abs(t.pos.y - heightAt(t.pos.x, t.pos.z)));
    return { checked, maxDy: +maxDy.toFixed(3), truckMaxDy: +truckMax.toFixed(3), fails };
  }

  // ───────────────────────── cameras from definitions ─────────────────────────

  /** A new version moved, added or removed cameras: rebuild their masts and view cones. */
  private rebuildCameras() {
    this.world.remove(this.cctv.root);
    this.cctv.root.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
    });
    this.cctv = new CameraFrustums();
    bakeStatic(this.cctv.root);
    this.world.add(this.cctv.root);
    this.cctv.setFovVisible(useTwinStore.getState().viewModes.fov);
    this.cctv.fillScale = this.post.enabled ? 0.3 : 1;
    this.pickTargets = null;
    this.terrainViews = [this.terrainViews[0], ...CCTV.map((c) => ({ x: c.base.x, y: c.base.y + 15, z: c.base.z, k: 0.5, maxZoom: 15 }))];
    const sel = useTwinStore.getState().selection;
    if (sel?.kind === 'camera' && !this.cctv.get(sel.id)) useTwinStore.getState().select(null);
  }

  /**
   * A hidden tab gets no animation frames. Keep the twin's data running about
   * once a second so sources, webhooks, the API and the Studio stay live while
   * the Console is in a background tab (the picture catches up when shown).
   */
  private startHiddenTicker() {
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(2, (now - last) / 1000);
      last = now;
      if (!document.hidden) return;
      const st = useTwinStore.getState();
      twin.tick(st.paused ? 0 : dt * st.timeScale);
      sceneData.sync();
    }, 1000);
    this.unsubs.push(() => clearInterval(id));
  }

  // ───────────────────────── analytics feed and stills ─────────────────────────

  /** What every camera sees right now (classes and tracks), for the demo analytics engine. */
  allDetections(): (Detection & { camera: string })[] {
    const out: (Detection & { camera: string })[] = [];
    for (const u of this.cctv.units) {
      const cam = this.aimCctv(u, 16 / 9);
      cam.updateMatrixWorld();
      for (const d of this.detect(u.def.id, cam)) if (d.cls) out.push({ ...d, camera: u.def.id });
    }
    return out;
  }

  /** Render with the world root at the origin (site coordinates), then put it back. */
  private inSiteSpace<T>(fn: () => T): T {
    const off = this.world.position.clone();
    this.world.position.set(0, 0, 0);
    this.world.updateMatrixWorld(true);
    try {
      return fn();
    } finally {
      this.world.position.copy(off);
      this.world.updateMatrixWorld(true);
    }
  }

  private snapRT: THREE.WebGLRenderTarget | null = null;
  /**
   * Draw a camera into the canvas's bottom-left corner and copy it out before the
   * next frame overwrites it (no preserveDrawingBuffer needed).
   */
  private still(cam: THREE.Camera, w: number, h: number, prep?: () => () => void) {
    const r = this.renderer;
    const dpr = r.getPixelRatio();
    const canvas = r.domElement;
    if (canvas.width < w * dpr || canvas.height < h * dpr) {
      const k = Math.min(canvas.width / (w * dpr), canvas.height / (h * dpr));
      w = Math.floor(w * k);
      h = Math.floor(h * k);
    }
    if (w < 16 || h < 16) return null;
    this.snapRT ??= new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: THREE.HalfFloatType });
    if (this.snapRT.width !== w * dpr || this.snapRT.height !== h * dpr) this.snapRT.setSize(w * dpr, h * dpr);
    return this.inSiteSpace(() => {
      const hidden = this.hideOverlays();
      // Alert rings are the Console's markings, not part of what a camera sees.
      if (this.beacons.root.visible) {
        this.beacons.root.visible = false;
        hidden.push(this.beacons.root);
      }
      const focus = focusUniform.value;
      focusUniform.value = 0;
      const undo = prep?.();
      r.setRenderTarget(this.snapRT);
      r.render(this.scene, cam);
      r.setRenderTarget(null);
      undo?.();
      focusUniform.value = focus;
      for (const o of hidden) o.visible = true;
      const vp = r.getViewport(new THREE.Vector4());
      const prevExposure = r.toneMappingExposure;
      r.toneMappingExposure = 1.1;
      r.setScissorTest(true);
      r.setScissor(0, 0, w, h);
      r.setViewport(0, 0, w, h);
      if (this.blitMat.map !== this.snapRT!.texture) this.blitMat.map = this.snapRT!.texture;
      r.render(this.blitScene, this.blitCam);
      r.setScissorTest(false);
      r.setViewport(vp);
      r.toneMappingExposure = prevExposure;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d')!.drawImage(canvas, 0, canvas.height - h * dpr, w * dpr, h * dpr, 0, 0, w, h);
      return c.toDataURL('image/jpeg', 0.82);
    });
  }

  /** A JPEG still from one site camera (data URL), as its feed shows it. */
  snapshotCamera(id: string, w = 640, h = 360): string | null {
    const u = this.cctv.get(id);
    if (!u) return null;
    const cam = this.aimCctv(u, w / h);
    return this.still(cam, w, h);
  }

  /** A top-down picture of the site between two corners (site metres), north up. */
  snapshotMap(minX: number, minZ: number, maxX: number, maxZ: number, w = 1024, h = 768): string | null {
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const hw = (maxX - minX) / 2;
    const hh = (maxZ - minZ) / 2;
    const cam = new THREE.OrthographicCamera(-hw, hw, hh, -hh, 10, 6000);
    cam.position.set(cx, 3000, cz);
    cam.up.set(0, 0, -1);
    cam.lookAt(cx, 0, cz);
    cam.updateMatrixWorld();
    return this.still(cam, w, h, () => {
      const fog = this.scene.fog;
      const skyVisible = this.sky.visible;
      this.scene.fog = null;
      this.sky.visible = false;
      return () => {
        this.scene.fog = fog;
        this.sky.visible = skyVisible;
      };
    });
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    for (const u of this.unsubs) u();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.tags.dispose();
    this.alertTags.dispose();
  }
}

export function kindOf(id: string): Selection['kind'] {
  if (id.startsWith('BG-')) return 'barge';
  if (isVehicle(id)) return 'vehicle';
  if (id.startsWith('SP-')) return 'stockpile';
  if (id.startsWith('CAM-')) return 'camera';
  return 'machine';
}

const corners = Array.from({ length: 8 }, () => new THREE.Vector3());
function projectBox(b: THREE.Box3, cam: THREE.PerspectiveCamera) {
  let i = 0;
  for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) corners[i++].set(x, y, z);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  cam.updateMatrixWorld();
  for (const c of corners) {
    const v = c.clone().applyMatrix4(cam.matrixWorldInverse);
    if (v.z > -0.5) return null; // behind camera
    c.project(cam);
    minX = Math.min(minX, c.x);
    maxX = Math.max(maxX, c.x);
    minY = Math.min(minY, c.y);
    maxY = Math.max(maxY, c.y);
  }
  if (maxX < -1 || minX > 1 || maxY < -1 || minY > 1) return null;
  minX = Math.max(-1, minX);
  maxX = Math.min(1, maxX);
  minY = Math.max(-1, minY);
  maxY = Math.min(1, maxY);
  const w = (maxX - minX) / 2;
  const h = (maxY - minY) / 2;
  if (w < 0.012 || h < 0.012) return null;
  return { x: (minX + 1) / 2, y: (1 - maxY) / 2, w, h };
}
