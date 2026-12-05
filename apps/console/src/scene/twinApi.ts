import type { SceneManager } from './SceneManager';

/** Module-level handle so HUD components can drive the 3D scene imperatively. */
let current: SceneManager | null = null;

export const twinApi = {
  set(m: SceneManager | null) {
    current = m;
  },
  get() {
    return current;
  },
};
