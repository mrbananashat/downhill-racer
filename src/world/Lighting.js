import * as THREE from 'three';
import { SKY } from './Sky.js';
import { sharedUniforms } from './materials.js';

/**
 * Sunlight + sky fill. Only one shadow-casting light is used, and its shadow
 * box follows the rider, so shadows stay sharp without costing much.
 */
export class Lighting {
  constructor(scene) {
    this.hemi = new THREE.HemisphereLight(0xcfe2ff, 0x4d5a33, 0.55);
    scene.add(this.hemi);

    this.sunDir = SKY.sunDirection.clone();
    this.sun = new THREE.DirectionalLight(0xffeed8, 3.1);
    this.sun.castShadow = true;
    const s = this.sun.shadow;
    s.mapSize.set(2048, 2048); // changed later by setShadowSize()
    const extent = 42;
    s.camera.left = -extent;
    s.camera.right = extent;
    s.camera.top = extent;
    s.camera.bottom = -extent;
    s.camera.near = 1;
    s.camera.far = 320;
    s.bias = -0.0004;
    s.normalBias = 0.045;
    s.radius = 2.5; // softer shadow edges
    this.texel = (extent * 2) / 2048;
    scene.add(this.sun);
    scene.add(this.sun.target);
  }

  /** Season light: sky/ground fill colours, sun colour and strength. */
  setSeason(season) {
    const [sky, ground, intensity] = season.hemi;
    this.hemi.color.set(sky);
    this.hemi.groundColor.set(ground);
    this.hemi.intensity = intensity;
    this.sun.color.set(season.sky.sun);
    this.sun.intensity = season.sunIntensity;
    this.sunDir.set(...season.sky.sunDirection).normalize();
    sharedUniforms.uSunDir.value.copy(this.sunDir);
  }

  /** Changes shadow sharpness at runtime (from the graphics setting). */
  setShadowSize(size) {
    const s = this.sun.shadow;
    if (s.mapSize.x === size) return;
    s.mapSize.set(size, size);
    s.map?.dispose();
    s.map = null; // three.js recreates it at the new size on the next render
    this.texel = (s.camera.right * 2) / size;
  }

  /** Re-centres the shadow box on `focus` (snapped to texels to avoid shimmer). */
  update(focus) {
    const t = this.texel;
    const fx = Math.round(focus.x / t) * t;
    const fy = Math.round(focus.y / t) * t;
    const fz = Math.round(focus.z / t) * t;
    this.sun.target.position.set(fx, fy, fz);
    this.sun.position.set(fx, fy, fz).addScaledVector(this.sunDir, 150);
    this.sun.target.updateMatrixWorld();
  }
}
