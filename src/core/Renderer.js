import * as THREE from 'three';

/** Creates the WebGL renderer with filmic tone mapping and soft shadows. */
export function createRenderer(container) {
  const renderer = new THREE.WebGLRenderer({
    antialias: true, // MSAA keeps edges (trees, bike tubes) smooth on every device
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  container.appendChild(renderer.domElement);
  return renderer;
}

/**
 * Responsive resolution scaling. In 'auto' mode, if the frame rate stays low
 * for a couple of seconds it renders slightly fewer pixels, and steps back up
 * when there's headroom. It never drops below 75% of full resolution, so the
 * picture stays crisp. In 'full' mode resolution never changes.
 *
 * Call update() BEFORE rendering: resizing clears the canvas, and resizing
 * after a render would show one blank frame (a visible flash).
 */
export class ResolutionScaler {
  constructor(renderer) {
    this.renderer = renderer;
    this.elapsed = 0;
    this.frames = 0;
    this.badSeconds = 0;
    this.goodSeconds = 0;
  }

  /** @param {{ maxRatio: number, auto: boolean }} opts */
  configure({ maxRatio, auto }) {
    this.max = Math.min(window.devicePixelRatio || 1, maxRatio);
    this.min = auto ? Math.max(this.max * 0.75, Math.min(this.max, 0.85)) : this.max;
    this.auto = auto;
    this.apply(this.max);
  }

  apply(ratio) {
    this.ratio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  update(dt) {
    if (!this.auto) return;
    this.elapsed += dt;
    this.frames++;
    if (this.elapsed < 1) return;
    const fps = this.frames / this.elapsed;
    this.elapsed = 0;
    this.frames = 0;
    if (fps < 40) {
      this.goodSeconds = 0;
      if (++this.badSeconds >= 2 && this.ratio > this.min) {
        this.apply(Math.max(this.min, this.ratio - 0.1));
        this.badSeconds = 0;
      }
    } else if (fps > 55) {
      this.badSeconds = 0;
      if (++this.goodSeconds >= 3 && this.ratio < this.max) {
        this.apply(Math.min(this.max, this.ratio + 0.1));
        this.goodSeconds = 0;
      }
    }
  }
}
