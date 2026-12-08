import * as THREE from 'three';
import { mulberry32 } from '../utils/noise.js';
import { sharedUniforms } from './materials.js';

/**
 * Birds: small flocks wheeling over the valley, gulls over the lake and a few
 * big birds of prey soaring high above.
 *
 * Every bird is an instance of one tiny mesh. The CPU moves each flock round
 * its circuit; the vertex shader flaps the wings (with gliding spells).
 */

/** Body plus two jointed wings; aWing = 0 at the body, 1 at the wing tips. */
function birdGeometry() {
  const pos = [];
  const wing = [];
  const tri = (a, b, c) => {
    pos.push(...a, ...b, ...c);
    for (const p of [a, b, c]) wing.push(Math.min(1, Math.abs(p[0]) / 0.6));
  };
  // Body: a thin diamond (two crossed triangles pairs).
  const nose = [0, 0, 0.28];
  const tail = [0, 0.01, -0.34];
  tri(nose, [0.05, 0, 0], tail);
  tri(nose, tail, [-0.05, 0, 0]);
  tri(nose, [0, 0.045, 0], tail);
  tri(nose, tail, [0, -0.04, 0]);
  tri([0, 0.01, -0.26], [0.09, 0.01, -0.42], [-0.09, 0.01, -0.42]); // tail fan
  for (const s of [1, -1]) {
    const rf = [s * 0.04, 0, 0.1];
    const rb = [s * 0.04, 0, -0.1];
    const mf = [s * 0.3, 0, 0.06];
    const mb = [s * 0.3, 0, -0.14];
    const tip = [s * 0.62, 0, -0.12];
    tri(rf, mf, rb);
    tri(rb, mf, mb);
    tri(mf, tip, mb);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aWing', new THREE.Float32BufferAttribute(wing, 1));
  g.computeVertexNormals();
  return g;
}

export class Birds {
  /**
   * @param {object} o  track, ground(x, z) height function, lake (Lake), seed, winter
   */
  constructor({ track, ground, lake, seed, winter }) {
    const rng = mulberry32(seed + 23);
    this.flocks = [];
    const addFlock = (opts) => this.flocks.push({ dir: rng() < 0.5 ? 1 : -1, angle: rng() * Math.PI * 2, ...opts });

    // Small dark flocks along the trail, out to the sides where you can see them.
    const every = winter ? 420 : 240;
    for (let s = 120; s < track.length; s += every * (0.7 + rng() * 0.6)) {
      const i = Math.min(track.count - 1, Math.round(s / track.ds));
      const side = rng() < 0.5 ? -1 : 1;
      const lat = 30 + rng() * 90;
      const x = track.px[i] + track.rightX(i) * lat * side;
      const z = track.pz[i] + track.rightZ(i) * lat * side;
      addFlock({ x, z, y: ground(x, z) + 22 + rng() * 35, radius: 25 + rng() * 45, speed: 9 + rng() * 4, size: 5 + Math.floor(rng() * 9), color: '#1d1f24', scale: 1.25, flap: 1, spread: 6 });
    }
    // Gulls over the lake (not when it's frozen).
    if (!lake.frozen) {
      for (let k = 0; k < 2; k++) {
        const x = lake.shape.x + (rng() - 0.5) * lake.shape.rx;
        const z = lake.shape.z + (rng() - 0.5) * lake.shape.rz * 0.8;
        addFlock({ x, z, y: lake.level + 12 + rng() * 14, radius: 50 + rng() * 60, speed: 8 + rng() * 3, size: 4 + Math.floor(rng() * 4), color: '#f4f4f0', scale: 1.5, flap: 0.8, spread: 14 });
      }
    }
    // Birds of prey: alone, huge circles, high up, hardly flapping.
    for (let k = 0; k < 3; k++) {
      const i = Math.floor(rng() * track.count);
      const x = track.px[i] + (rng() - 0.5) * 160;
      const z = track.pz[i] + (rng() - 0.5) * 160;
      addFlock({ x, z, y: ground(x, z) + 70 + rng() * 50, radius: 50 + rng() * 50, speed: 7, size: 1, color: '#4a3524', scale: 3.2, flap: 0.12, spread: 0 });
    }

    // One instance per bird, each with a fixed offset inside its flock.
    this.birds = [];
    for (const f of this.flocks) {
      for (let b = 0; b < f.size; b++) {
        this.birds.push({
          flock: f,
          ox: (rng() - 0.5) * f.spread,
          oy: (rng() - 0.5) * f.spread * 0.4,
          oz: (rng() - 0.5) * f.spread * 1.6,
          wob: rng() * 10,
        });
      }
    }

    const n = this.birds.length;
    const geo = birdGeometry();
    const flap = new Float32Array(n * 2);
    this.birds.forEach((b, i) => {
      flap[i * 2] = Math.random(); // phase
      flap[i * 2 + 1] = b.flock.flap; // amplitude
    });
    geo.setAttribute('iFlap', new THREE.InstancedBufferAttribute(flap, 2));
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = sharedUniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aWing;\nattribute vec2 iFlap;\nuniform float uTime;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float ph = iFlap.x * 6.2832;
          // Bursts of flapping between glides.
          float glide = smoothstep(-0.2, 0.4, sin(uTime * 0.5 + ph * 3.0));
          float beat = sin(uTime * 13.0 + ph);
          float lift = beat * iFlap.y * mix(0.25, 1.0, glide);
          transformed.y += lift * pow(aWing, 1.3) * 0.42;
          transformed.x *= 1.0 - abs(lift) * aWing * 0.12;`
        );
    };
    material.customProgramCacheKey = () => 'birds';
    this.mesh = new THREE.InstancedMesh(geo, material, Math.max(1, n));
    this.mesh.count = n;
    const c = new THREE.Color();
    this.birds.forEach((b, i) => this.mesh.setColorAt(i, c.set(b.flock.color)));
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.name = 'birds';
    this.group = this.mesh;
    this.time = 0;
    this._o = new THREE.Object3D();
    this.update(0);
  }

  update(dt) {
    this.time += dt;
    const t = this.time;
    const o = this._o;
    for (const f of this.flocks) f.angle += (f.dir * f.speed * dt) / f.radius;
    this.birds.forEach((b, i) => {
      const f = b.flock;
      // Flock centre on its circle, heading along it.
      const cx = f.x + Math.cos(f.angle) * f.radius;
      const cz = f.z + Math.sin(f.angle) * f.radius;
      const heading = Math.atan2(-Math.sin(f.angle) * f.dir, Math.cos(f.angle) * f.dir); // yaw of the tangent
      const hx = Math.sin(heading);
      const hz = Math.cos(heading);
      // Offset within the flock, gently wandering.
      const ox = b.ox + Math.sin(t * 0.7 + b.wob) * 1.2;
      const oz = b.oz + Math.cos(t * 0.6 + b.wob) * 1.2;
      o.position.set(cx + hz * ox + hx * oz, f.y + b.oy + Math.sin(t * 0.9 + b.wob) * 0.8, cz - hx * ox + hz * oz);
      o.rotation.set(0, heading, -f.dir * 0.3, 'YXZ'); // bank into the turn
      o.scale.setScalar(f.scale);
      o.updateMatrix();
      this.mesh.setMatrixAt(i, o.matrix);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
