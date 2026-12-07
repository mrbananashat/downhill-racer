import * as THREE from 'three';

/**
 * Pooled dust particles (one draw call). Kicked up by the rear wheel,
 * braking, drifting, landings and crashes.
 */
export class Dust {
  constructor(scene, max = 700) {
    this.max = max;
    this.next = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.age = new Float32Array(max);
    this.life = new Float32Array(max);
    this.size = new Float32Array(max);
    this.fade = new Float32Array(max);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aFade', new THREE.BufferAttribute(this.fade, 1));

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uColor: { value: new THREE.Color('#b49a78') },
        uPxScale: { value: 500 },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aFade;
        uniform float uPxScale;
        varying float vFade;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uPxScale / max(-mv.z, 0.1);
          vFade = aFade;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vFade;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.0, d) * vFade * 0.45;
          if (a < 0.01) discard;
          gl_FragColor = vec4(uColor, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    scene.add(this.points);
  }

  /** Emits `count` particles around `origin` with base velocity `vel`. */
  emit(origin, vel, count, spread = 0.4, size = 0.6, life = 1.2) {
    for (let n = 0; n < count; n++) {
      const i = this.next;
      this.next = (this.next + 1) % this.max;
      this.pos[i * 3] = origin.x + (Math.random() - 0.5) * spread;
      this.pos[i * 3 + 1] = origin.y + Math.random() * 0.15;
      this.pos[i * 3 + 2] = origin.z + (Math.random() - 0.5) * spread;
      this.vel[i * 3] = vel.x + (Math.random() - 0.5) * 1.5;
      this.vel[i * 3 + 1] = vel.y + Math.random() * 1.2;
      this.vel[i * 3 + 2] = vel.z + (Math.random() - 0.5) * 1.5;
      this.age[i] = 0;
      this.life[i] = life * (0.6 + Math.random() * 0.8);
      this.size[i] = size * (0.6 + Math.random() * 0.8);
    }
  }

  update(dt, renderer, camera) {
    const drag = Math.exp(-2.2 * dt);
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) {
        this.fade[i] = 0;
        continue;
      }
      this.age[i] += dt;
      const t = this.age[i] / this.life[i];
      if (t >= 1) {
        this.life[i] = 0;
        this.fade[i] = 0;
        continue;
      }
      this.vel[i * 3] *= drag;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * drag + 0.25 * dt; // dust hangs, slowly rises
      this.vel[i * 3 + 2] *= drag;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.fade[i] = Math.min(t * 8, 1) * (1 - t);
    }
    const geo = this.points.geometry;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aFade.needsUpdate = true;
    geo.attributes.aSize.needsUpdate = true;
    // Convert world size to pixels for the current resolution and FOV.
    const h = renderer.domElement.height;
    this.material.uniforms.uPxScale.value = h * 0.5 * camera.projectionMatrix.elements[5];
  }
}
