import * as THREE from 'three';

/**
 * Ragdolls for spectators who get knocked over.
 *
 * Each body is a set of points (head, chest, hips, elbows, knees…) joined by
 * sticks of fixed length – "Verlet" physics. Every step the points fly under
 * gravity, then the sticks are pulled back to their lengths a few times,
 * which makes the body tumble and flop about believably. Extra cross-sticks
 * keep the chest and hips stiff. Points bounce and slide on the ground.
 *
 * The meshes (boxes for limbs, a ball for the head) are placed between the
 * points every frame.
 */

// Rest pose for a person 1.75 m tall facing +z (x = their left).
const POINTS = {
  head: [0, 1.6, 0.01],
  neck: [0, 1.42, 0],
  pelvis: [0, 0.88, 0],
  shoulderL: [0.24, 1.4, 0],
  shoulderR: [-0.24, 1.4, 0],
  elbowL: [0.27, 1.12, 0],
  elbowR: [-0.27, 1.12, 0],
  handL: [0.27, 0.82, 0],
  handR: [-0.27, 0.82, 0],
  hipL: [0.1, 0.86, 0],
  hipR: [-0.1, 0.86, 0],
  kneeL: [0.1, 0.47, 0],
  kneeR: [-0.1, 0.47, 0],
  footL: [0.1, 0.06, 0],
  footR: [-0.1, 0.06, 0],
};
const NAMES = Object.keys(POINTS);
const ID = Object.fromEntries(NAMES.map((n, i) => [n, i]));

// Sticks: bones plus braces that keep the torso from folding up.
const STICKS = [
  ['head', 'neck'], ['neck', 'pelvis'],
  ['neck', 'shoulderL'], ['neck', 'shoulderR'], ['shoulderL', 'shoulderR'],
  ['shoulderL', 'elbowL'], ['elbowL', 'handL'], ['shoulderR', 'elbowR'], ['elbowR', 'handR'],
  ['pelvis', 'hipL'], ['pelvis', 'hipR'], ['hipL', 'hipR'],
  ['hipL', 'kneeL'], ['kneeL', 'footL'], ['hipR', 'kneeR'], ['kneeR', 'footR'],
  // Braces (torso box and head).
  ['shoulderL', 'hipL'], ['shoulderR', 'hipR'], ['shoulderL', 'hipR'], ['shoulderR', 'hipL'],
  ['shoulderL', 'pelvis'], ['shoulderR', 'pelvis'], ['head', 'shoulderL'], ['head', 'shoulderR'],
  // Soft limits so knees and elbows can't fold right through the body.
  ['hipL', 'footL', 0.55], ['hipR', 'footR', 0.55], ['shoulderL', 'handL', 0.55], ['shoulderR', 'handR', 0.55],
];

// Visible parts: [from, to, width, depth, colour slot].
const LIMBS = [
  ['shoulderL', 'elbowL', 0.11, 0.12, 'shirt'], ['elbowL', 'handL', 0.1, 0.1, 'shirt'],
  ['shoulderR', 'elbowR', 0.11, 0.12, 'shirt'], ['elbowR', 'handR', 0.1, 0.1, 'shirt'],
  ['hipL', 'kneeL', 0.15, 0.17, 'pants'], ['kneeL', 'footL', 0.14, 0.16, 'pants'],
  ['hipR', 'kneeR', 0.15, 0.17, 'pants'], ['kneeR', 'footR', 0.14, 0.16, 'pants'],
];

const GRAVITY = -9.81;
const STEP = 1 / 120;
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _m = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

// Shared geometry for every ragdoll.
// (Same shapes as the standing spectators in Crowd.js, unit-sized to scale.)
const LIMB = new THREE.CylinderGeometry(0.5, 0.42, 1, 7);
const TORSO = new THREE.CylinderGeometry(0.5, 0.4, 1, 9);
const HEAD = new THREE.IcosahedronGeometry(0.12, 2).scale(0.92, 1.08, 1);
const HAT = new THREE.SphereGeometry(0.128, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
const HAND = new THREE.IcosahedronGeometry(0.055, 0);
const SHOE = new THREE.BoxGeometry(0.13, 0.08, 0.25);

export class Ragdoll {
  /**
   * @param {object} person  { x, y, z, yaw, s, colors: { shirt, pants, skin, hat } }
   * @param {THREE.Vector3} push  velocity given by the impact (m/s)
   * @param {(x: number, z: number) => number} ground
   */
  constructor(person, push, ground, clock = 0) {
    this.ground = ground;
    // Replay: when it was knocked over, and its pose every frame until it settled.
    this.born = clock;
    this.history = [];
    this.age = 0;
    this.asleep = false;
    const s = person.s;
    const c = Math.cos(person.yaw);
    const sn = Math.sin(person.yaw);
    this.pos = NAMES.map((n) => {
      const [x, y, z] = POINTS[n];
      return new THREE.Vector3(person.x + (x * c + z * sn) * s, person.y + y * s, person.z + (-x * sn + z * c) * s);
    });
    // Previous positions set the starting velocity. The bike hits the legs,
    // so they're swept away harder than the head: the body tumbles over.
    // A random twist makes every fall different.
    const twist = (Math.random() - 0.5) * 6;
    this.prev = this.pos.map((p) => {
      const lift = (p.y - person.y) / (1.75 * s); // 0 at the feet, 1 at the head
      const k = 1.15 - lift * 0.75;
      const ox = p.x - person.x;
      const oz = p.z - person.z;
      _a.set(push.x * k - oz * twist, push.y * (1.2 - lift * 0.5), push.z * k + ox * twist);
      return p.clone().addScaledVector(_a, -STEP);
    });
    this.sticks = STICKS.map(([a, b, slack]) => {
      const i = ID[a];
      const j = ID[b];
      const len = this.pos[i].distanceTo(this.pos[j]);
      return { i, j, len, min: slack ? len * slack : len, max: len };
    });

    // Meshes.
    const mat = (hex) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.85 });
    this.mats = {
      shirt: mat(person.colors.shirt),
      pants: mat(person.colors.pants),
      skin: mat(person.colors.skin),
      hat: mat(person.colors.hat),
      shoes: mat('#141414'),
    };
    this.group = new THREE.Group();
    this.group.name = 'ragdoll';
    const mesh = (geo, m) => {
      const o = new THREE.Mesh(geo, m);
      o.castShadow = true;
      o.scale.setScalar(s);
      this.group.add(o);
      return o;
    };
    this.torso = mesh(TORSO, this.mats.shirt);
    this.head = mesh(HEAD, this.mats.skin);
    this.hat = mesh(HAT, this.mats.hat);
    this.limbs = LIMBS.map(([a, b, w, d, slot]) => ({ a: ID[a], b: ID[b], w: w * s, d: d * s, m: mesh(LIMB, this.mats[slot]) }));
    this.hands = [mesh(HAND, this.mats.skin), mesh(HAND, this.mats.skin)];
    this.shoes = [mesh(SHOE, this.mats.shoes), mesh(SHOE, this.mats.shoes)];
    this.scale = s;
    this.acc = 0;
    this.sync();
  }

  update(dt) {
    if (this.asleep) return;
    this.age += dt;
    this.record();
    this.acc += Math.min(dt, 0.05);
    let moved = 0;
    while (this.acc >= STEP) {
      this.acc -= STEP;
      moved = this.step();
    }
    // Settled for a while: stop simulating (it stays where it fell).
    if (this.age > 2 && moved < 0.0004) this.asleep = true;
    this.sync();
  }

  step() {
    const { pos, prev } = this;
    let moved = 0;
    for (let k = 0; k < pos.length; k++) {
      const p = pos[k];
      const q = prev[k];
      const vx = (p.x - q.x) * 0.998;
      const vy = (p.y - q.y) * 0.998;
      const vz = (p.z - q.z) * 0.998;
      q.copy(p);
      p.x += vx;
      p.y += vy + GRAVITY * STEP * STEP;
      p.z += vz;
      moved = Math.max(moved, Math.abs(vx) + Math.abs(vy) + Math.abs(vz));
    }
    for (let it = 0; it < 6; it++) {
      for (const st of this.sticks) {
        const a = pos[st.i];
        const b = pos[st.j];
        _a.subVectors(b, a);
        const d = _a.length() || 1e-6;
        const target = d > st.max ? st.max : d < st.min ? st.min : d;
        if (target === d) continue;
        _a.multiplyScalar((d - target) / d / 2);
        a.add(_a);
        b.sub(_a);
      }
      // Ground: points can't sink in; touching the ground adds friction.
      for (let k = 0; k < pos.length; k++) {
        const p = pos[k];
        const g = this.ground(p.x, p.z) + 0.06 * this.scale;
        if (p.y < g) {
          p.y = g;
          const q = prev[k];
          q.x += (p.x - q.x) * 0.35;
          q.z += (p.z - q.z) * 0.35;
          if (q.y < p.y - 0.001) q.y = p.y + (q.y - p.y) * -0.25; // a little bounce
        }
      }
    }
    return moved;
  }

  record() {
    const f = new Float32Array(this.pos.length * 3);
    this.pos.forEach((p, k) => p.toArray(f, k * 3));
    this.history.push(this.age, f);
  }

  /**
   * Replay: shows the pose `t` seconds after it was knocked over
   * (the last recorded pose once it had settled).
   */
  showAt(t) {
    const h = this.history;
    if (!h.length) return;
    let k = 0;
    while (k + 2 < h.length && h[k + 2] <= t) k += 2;
    const f = h[k + 1];
    this.pos.forEach((p, i) => p.fromArray(f, i * 3));
    this.sync();
  }

  /** Back to the live state after a replay. */
  showLatest() {
    const h = this.history;
    if (h.length) this.showAt(Infinity);
  }

  /** Places the meshes between the points. */
  sync() {
    const P = this.pos;
    const s = this.scale;
    // Torso: x across the shoulders, y up the spine.
    const hipMid = _b.addVectors(P[ID.hipL], P[ID.hipR]).multiplyScalar(0.5);
    const shMid = _a.addVectors(P[ID.shoulderL], P[ID.shoulderR]).multiplyScalar(0.5);
    _y.subVectors(shMid, hipMid).normalize();
    _x.subVectors(P[ID.shoulderL], P[ID.shoulderR]);
    _x.addScaledVector(_y, -_x.dot(_y)).normalize();
    _z.crossVectors(_x, _y);
    this.torso.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
    this.torso.position.addVectors(shMid, hipMid).multiplyScalar(0.5);
    this.torso.scale.set(0.42 * s, shMid.distanceTo(hipMid) + 0.12 * s, 0.26 * s);
    // Head and hat follow the neck → head direction.
    _y.subVectors(P[ID.head], P[ID.neck]).normalize();
    this.head.position.copy(P[ID.head]);
    this.head.quaternion.setFromUnitVectors(UP, _y);
    this.hat.position.copy(P[ID.head]).addScaledVector(_y, 0.04 * s);
    this.hat.quaternion.copy(this.head.quaternion);
    for (const l of this.limbs) {
      const a = P[l.a];
      const b = P[l.b];
      _y.subVectors(b, a);
      const len = _y.length();
      l.m.position.addVectors(a, b).multiplyScalar(0.5);
      l.m.quaternion.setFromUnitVectors(UP, _y.divideScalar(len || 1));
      l.m.scale.set(l.w, len + 0.04, l.d);
    }
    this.hands[0].position.copy(P[ID.handL]);
    this.hands[1].position.copy(P[ID.handR]);
    this.shoes[0].position.copy(P[ID.footL]);
    this.shoes[1].position.copy(P[ID.footR]);
    this.shoes[0].quaternion.copy(this.limbs[5].m.quaternion);
    this.shoes[1].quaternion.copy(this.limbs[7].m.quaternion);
  }

  dispose() {
    for (const m of Object.values(this.mats)) m.dispose();
    this.group.removeFromParent();
  }
}
