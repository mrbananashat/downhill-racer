import * as THREE from 'three';

/** Creates the WebGL renderer with filmic tone mapping and soft shadows. */
export function createRenderer(container, quality) {
  const renderer = new THREE.WebGLRenderer({
    antialias: quality.antialias,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality.maxPixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);
  return renderer;
}

/**
 * Responsive resolution scaling: if the frame rate drops, render fewer
 * pixels; when there's headroom again, step back up.
 */
export class ResolutionScaler {
  constructor(renderer, maxRatio) {
    this.renderer = renderer;
    this.max = Math.min(window.devicePixelRatio, maxRatio);
    this.min = Math.min(0.6, this.max);
    this.ratio = this.max;
    this.elapsed = 0;
    this.frames = 0;
    this.goodSeconds = 0;
  }

  update(dt) {
    this.elapsed += dt;
    this.frames++;
    if (this.elapsed < 1) return;
    const fps = this.frames / this.elapsed;
    this.elapsed = 0;
    this.frames = 0;
    let next = this.ratio;
    if (fps < 45) {
      next = Math.max(this.min, this.ratio - 0.15);
      this.goodSeconds = 0;
    } else if (fps > 57) {
      this.goodSeconds++;
      if (this.goodSeconds >= 3) next = Math.min(this.max, this.ratio + 0.1);
    }
    if (next !== this.ratio) {
      this.ratio = next;
      this.renderer.setPixelRatio(next);
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    }
  }
}
