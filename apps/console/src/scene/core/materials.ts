import * as THREE from 'three';

/**
 * Cohesive industrial PBR palette. Textures are generated procedurally on
 * canvases (no external assets) and shared across all zones.
 */

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface TexOpts {
  base: string;
  seed: number;
  speckle?: number;
  streaks?: string | null;
  blotches?: string | null;
  size?: number;
  repeat?: number;
}

function canvasTexture({ base, seed, speckle = 0.18, streaks = null, blotches = null, size = 256, repeat = 1 }: TexOpts) {
  const rnd = mulberry32(seed);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);
  if (blotches) {
    for (let i = 0; i < 26; i++) {
      const r = 10 + rnd() * 50;
      const x = rnd() * size;
      const y = rnd() * size;
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, blotches);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }
  if (streaks) {
    g.strokeStyle = streaks;
    for (let i = 0; i < 60; i++) {
      g.globalAlpha = 0.05 + rnd() * 0.18;
      g.lineWidth = 1 + rnd() * 3;
      const x = rnd() * size;
      const y = rnd() * size * 0.6;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + (rnd() - 0.5) * 6, y + 20 + rnd() * 90);
      g.stroke();
    }
    g.globalAlpha = 1;
  }
  const img = g.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 255 * speckle;
    img.data[i] = Math.max(0, Math.min(255, img.data[i] + n));
    img.data[i + 1] = Math.max(0, Math.min(255, img.data[i + 1] + n));
    img.data[i + 2] = Math.max(0, Math.min(255, img.data[i + 2] + n));
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function roughnessTexture(seed: number, base = 170, amp = 70) {
  const rnd = mulberry32(seed);
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = base + (rnd() - 0.5) * amp;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

let lib: ReturnType<typeof build> | null = null;

function build() {
  const rough = roughnessTexture(7);
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p.map ? { ...p, color: '#ffffff' } : p);
  return {
    steel: std({
      color: '#8a8c88',
      map: canvasTexture({ base: '#8f918d', seed: 11, streaks: '#5a3a22', blotches: 'rgba(110,70,40,0.35)' }),
      metalness: 0.7,
      roughness: 0.62,
      roughnessMap: rough,
    }),
    steelDark: std({
      color: '#4a4f55',
      map: canvasTexture({ base: '#5a5f66', seed: 12, streaks: '#2a2018', blotches: 'rgba(60,40,25,0.3)' }),
      metalness: 0.65,
      roughness: 0.55,
    }),
    rust: std({
      color: '#7c4a2c',
      map: canvasTexture({ base: '#7c4a2c', seed: 13, speckle: 0.3, blotches: 'rgba(40,20,10,0.4)' }),
      metalness: 0.35,
      roughness: 0.85,
    }),
    yellow: std({
      color: '#e8a90f',
      map: canvasTexture({ base: '#f0b21a', seed: 14, speckle: 0.035, streaks: null, blotches: 'rgba(150,105,40,0.06)' }),
      metalness: 0.25,
      roughness: 0.48,
    }),
    yellowDirty: std({
      color: '#c99417',
      map: canvasTexture({ base: '#d9a01c', seed: 15, speckle: 0.07, streaks: '#9a7334', blotches: 'rgba(140,100,50,0.16)' }),
      metalness: 0.2,
      roughness: 0.7,
    }),
    coal: std({
      color: '#1a1a1c',
      map: canvasTexture({ base: '#34343a', seed: 16, speckle: 0.4, size: 256, repeat: 3 }),
      metalness: 0.12,
      roughness: 0.62,
    }),
    rubber: std({ color: '#161616', roughness: 0.92, metalness: 0 }),
    concrete: std({
      color: '#a29d92',
      map: canvasTexture({ base: '#a7a297', seed: 17, speckle: 0.15, blotches: 'rgba(80,75,65,0.25)' }),
      roughness: 0.92,
      metalness: 0,
    }),
    glass: std({ color: '#2b4456', roughness: 0.08, metalness: 0.9, envMapIntensity: 1.4 }),
    belt: std({ color: '#202022', roughness: 0.85, metalness: 0.05 }),
    galv: std({ color: '#b9bdbb', roughness: 0.42, metalness: 0.85 }),
    tankWhite: std({
      color: '#d4d8d4',
      map: canvasTexture({ base: '#d9dcd8', seed: 18, speckle: 0.06, streaks: '#8a7a68' }),
      roughness: 0.5,
      metalness: 0.4,
    }),
    cladding: std({
      color: '#5b7487',
      map: canvasTexture({ base: '#5b7487', seed: 19, speckle: 0.08, streaks: '#2b3a44' }),
      roughness: 0.55,
      metalness: 0.5,
    }),
    hull: std({
      color: '#6d2c22',
      map: canvasTexture({ base: '#6d2c22', seed: 20, speckle: 0.12, streaks: '#2a120c', blotches: 'rgba(30,20,15,0.4)' }),
      roughness: 0.75,
      metalness: 0.4,
    }),
    hullDeck: std({ color: '#4c4a46', roughness: 0.8, metalness: 0.45 }),
    tugWhite: std({ color: '#e6e8e6', roughness: 0.45, metalness: 0.2 }),
    tugBlue: std({ color: '#1f4f8a', roughness: 0.5, metalness: 0.3 }),
    orange: std({ color: '#e2581b', roughness: 0.5, metalness: 0.2 }),
    red: std({ color: '#b3261e', roughness: 0.5, metalness: 0.2 }),
    hiVis: std({ color: '#ff8a00', roughness: 0.6, emissive: '#3a1a00' }),
    skin: std({ color: '#a87556', roughness: 0.8 }),
    darkCloth: std({ color: '#1e2a3a', roughness: 0.9 }),
    timber: std({ color: '#6b5236', roughness: 0.9 }),
    camHousing: std({ color: '#e9ecee', roughness: 0.35, metalness: 0.3 }),
    lampOn: new THREE.MeshBasicMaterial({ color: '#ffe9a8' }),
  };
}

export type MaterialLib = ReturnType<typeof build>;

export function materials(): MaterialLib {
  if (!lib) lib = build();
  return lib;
}
