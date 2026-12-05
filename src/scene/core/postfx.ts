import * as THREE from 'three';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

export type Quality = 'balanced' | 'high' | 'ultra';

export const QUALITY: Record<Quality, { dpr: number; shadow: number; ao: number | null; grade: boolean }> = {
  // ao = AO buffer scale relative to the framebuffer (null = off).
  balanced: { dpr: 1.25, shadow: 2048, ao: null, grade: false },
  high: { dpr: 1.25, shadow: 4096, ao: 0.5, grade: true },
  ultra: { dpr: 1.75, shadow: 8192, ao: 0.6, grade: true },
};

/**
 * Lean post pipeline (no generic composer ping-pong):
 *   1. scene → one MSAA half-float target with a depth texture
 *   2. GTAO + denoise at reduced resolution, normals reconstructed from that
 *      depth (no second scene render, no extra draw calls)
 *   3. one full-screen pass to the canvas: × AO, tone mapping, grade, sRGB
 * Only depth-writing geometry occludes, so FOV cones, labels and the sky dome
 * never cast contact shadows.
 */
export class PostFX {
  enabled = true;
  private sceneRT: THREE.WebGLRenderTarget;
  private ao: GTAOPass;
  private aoOn = true;
  private aoScale = 0.5;
  private quad: FullScreenQuad;
  private mat: THREE.RawShaderMaterial;
  private size = new THREE.Vector2();

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
  ) {
    renderer.getDrawingBufferSize(this.size);
    const depth = new THREE.DepthTexture(this.size.x, this.size.y);
    depth.type = THREE.UnsignedIntType;
    this.sceneRT = new THREE.WebGLRenderTarget(this.size.x, this.size.y, { type: THREE.HalfFloatType, samples: 4, depthTexture: depth });

    this.ao = new GTAOPass(scene, camera, 2, 2, { depthTexture: depth });
    this.ao.output = GTAOPass.OUTPUT.Off; // compute AO + denoise only; composited below
    this.ao.updateGtaoMaterial({ radius: 5, distanceExponent: 1.4, thickness: 4, scale: 1.15, samples: 12, distanceFallOff: 1 });
    this.ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });

    this.mat = new THREE.RawShaderMaterial({
      uniforms: {
        tColor: { value: this.sceneRT.texture },
        tAO: { value: this.ao.pdRenderTarget.texture },
        tDepth: { value: depth },
        uNear: { value: 1 },
        uFar: { value: 1000 },
        uAO: { value: 0.9 },
        uGrade: { value: 1 },
        toneMappingExposure: { value: 1 },
      },
      defines: { ACES_FILMIC_TONE_MAPPING: '', SRGB_TRANSFER: '' },
      vertexShader: `precision highp float; attribute vec3 position; attribute vec2 uv; varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `
        precision highp float;
        uniform sampler2D tColor; uniform sampler2D tAO; uniform sampler2D tDepth; uniform float uAO; uniform float uGrade;
        uniform float uNear; uniform float uFar;
        varying vec2 vUv;
        #include <tonemapping_pars_fragment>
        #include <colorspace_pars_fragment>
        void main(){
          vec4 c = texture2D(tColor, vUv);
          if (uAO > 0.0) {
            // Contact shading only near the viewer: on kilometres of grazing ground, depth is too coarse
            // per pixel and the AO turns into scanline-like streaks.
            float d = texture2D(tDepth, vUv).r;
            float dist = (uNear * uFar) / (uFar - d * (uFar - uNear));
            float w = uAO * (1.0 - smoothstep(500.0, 1800.0, dist));
            c.rgb *= mix(1.0, texture2D(tAO, vUv).r, w);
          }
          c.rgb = ACESFilmicToneMapping(c.rgb);
          if (uGrade > 0.5) {
            float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
            c.rgb = mix(vec3(l), c.rgb, 1.08);                 // a touch more saturation
            c.rgb *= vec3(1.02, 1.0, 0.965);                    // tropical warmth
            vec2 d = vUv - 0.5;
            c.rgb *= 1.0 - 0.28 * smoothstep(0.32, 0.9, length(d * vec2(1.2, 1.0)));
          }
          gl_FragColor = sRGBTransferOETF(vec4(max(c.rgb, 0.0), 1.0));
        }`,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.mat);
  }

  apply(q: Quality) {
    const cfg = QUALITY[q];
    this.enabled = cfg.ao !== null || cfg.grade;
    this.aoOn = cfg.ao !== null;
    if (cfg.ao !== null) this.aoScale = cfg.ao;
    this.mat.uniforms.uAO.value = this.aoOn ? 0.9 : 0;
    this.mat.uniforms.uGrade.value = cfg.grade ? 1 : 0;
    this.resize();
  }

  resize() {
    this.renderer.getDrawingBufferSize(this.size);
    this.sceneRT.setSize(this.size.x, this.size.y);
    this.ao.setSize(Math.max(1, Math.round(this.size.x * this.aoScale)), Math.max(1, Math.round(this.size.y * this.aoScale)));
  }

  render() {
    const r = this.renderer;
    r.setRenderTarget(this.sceneRT);
    r.clear();
    r.render(this.scene, this.camera);
    if (this.aoOn) this.ao.render(r, this.sceneRT, this.sceneRT, 0, false);
    this.mat.uniforms.toneMappingExposure.value = r.toneMappingExposure;
    this.mat.uniforms.uNear.value = this.camera.near;
    this.mat.uniforms.uFar.value = this.camera.far;
    r.setRenderTarget(null);
    this.quad.render(r);
  }
}
