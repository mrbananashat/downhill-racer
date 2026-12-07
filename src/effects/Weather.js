import * as THREE from 'three';

/**
 * Seasonal particles that drift around the camera: snowflakes in winter,
 * falling leaves in autumn, blossom petals in spring, pollen in summer.
 *
 * Particles live in a box centred on the camera and wrap around its edges,
 * so a few hundred of them fill the view however fast you ride.
 */
const TYPES = {
  snow: { count: 1600, colors: ['#ffffff', '#eef4ff'], size: 0.09, fall: [0.8, 1.6], sway: 0.6, shape: 0, alpha: 0.9 },
  leaves: { count: 420, colors: ['#d9662b', '#e8a23a', '#b8432a', '#c9a03c'], size: 0.16, fall: [0.9, 1.7], sway: 1.4, shape: 1, alpha: 1 },
  petals: { count: 260, colors: ['#ffd1e6', '#ffffff', '#ffe58a'], size: 0.09, fall: [0.4, 0.9], sway: 1.1, shape: 1, alpha: 0.95 },
  pollen: { count: 160, colors: ['#fff6c8'], size: 0.04, fall: [-0.05, 0.12], sway: 0.4, shape: 0, alpha: 0.55 },
};

const BOX = new THREE.Vector3(70, 34, 70);

export class Weather {
  constructor(scene, type) {
    this.def = TYPES[type];
    if (!this.def) return;
    const n = this.def.count;
    this.pos = new Float32Array(n * 3);
    this.fall = new Float32Array(n);
    this.phase = new Float32Array(n);
    const col = new Float32Array(n * 3);
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      this.pos[i * 3] = (Math.random() - 0.5) * BOX.x;
      this.pos[i * 3 + 1] = (Math.random() - 0.5) * BOX.y;
      this.pos[i * 3 + 2] = (Math.random() - 0.5) * BOX.z;
      const [a, b] = this.def.fall;
      this.fall[i] = a + Math.random() * (b - a);
      this.phase[i] = Math.random() * Math.PI * 2;
      c.set(this.def.colors[i % this.def.colors.length]);
      col.set([c.r, c.g, c.b], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(this.phase, 1));

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexColors: true,
      uniforms: {
        uSize: { value: this.def.size },
        uPx: { value: 600 },
        uTime: { value: 0 },
        uShape: { value: this.def.shape },
        uAlpha: { value: this.def.alpha },
      },
      vertexShader: /* glsl */ `
        attribute float aPhase;
        uniform float uSize, uPx, uTime;
        varying vec3 vCol;
        varying float vSpin;
        varying float vFade;
        void main() {
          vCol = color;
          vSpin = aPhase + uTime * 2.5;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float d = -mv.z;
          gl_PointSize = uSize * uPx / max(d, 0.5);
          vFade = smoothstep(2.0, 5.0, d) * (1.0 - smoothstep(26.0, 34.0, d));
        }`,
      fragmentShader: /* glsl */ `
        uniform float uShape, uAlpha;
        varying vec3 vCol;
        varying float vSpin;
        varying float vFade;
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float a;
          if (uShape < 0.5) {
            a = smoothstep(0.5, 0.15, length(p));            // soft round flake
          } else {
            float s = sin(vSpin), c = cos(vSpin);              // tumbling leaf
            p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
            p.y *= 0.45 + 0.55 * abs(cos(vSpin * 0.7));
            a = smoothstep(0.5, 0.42, length(p * vec2(1.0, 2.0)));
          }
          a *= uAlpha * vFade;
          if (a < 0.02) discard;
          gl_FragColor = vec4(vCol, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    scene.add(this.points);
    this.time = 0;
  }

  update(dt, camera) {
    if (!this.def) return;
    this.time += dt;
    this.material.uniforms.uTime.value = this.time;
    this.material.uniforms.uPx.value = window.innerHeight * 0.9;
    const p = this.pos;
    const cx = camera.position.x;
    const cy = camera.position.y;
    const cz = camera.position.z;
    const sway = this.def.sway;
    const t = this.time;
    const wrap = (v, c, size) => c + ((((v - c + size / 2) % size) + size) % size) - size / 2;
    for (let i = 0; i < this.fall.length; i++) {
      const k = i * 3;
      const ph = this.phase[i];
      p[k] += Math.sin(t * 0.9 + ph) * sway * dt + 0.35 * dt; // light breeze
      p[k + 1] -= this.fall[i] * dt;
      p[k + 2] += Math.cos(t * 0.7 + ph * 1.3) * sway * dt;
      p[k] = wrap(p[k], cx, BOX.x);
      p[k + 1] = wrap(p[k + 1], cy, BOX.y);
      p[k + 2] = wrap(p[k + 2], cz, BOX.z);
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }
}
