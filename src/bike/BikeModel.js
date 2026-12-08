import * as THREE from 'three';
import { resetTailwhip, applyTailwhip } from '../vehicles/parts.js';
import { Rider } from './Rider.js';
import { clamp, damp, lerp } from '../utils/math.js';

// Bike geometry (metres). Local axes: x = rider's left, y = up, z = forward.
export const WHEEL_R = 0.37;
export const HALF_WHEELBASE = 0.63;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const HEAD_TOP = V(0, 1.02, 0.36);
const STEER_TILT = -0.405; // ~63° head angle
const FORK_LEN = 0.707; // head-tube top to front axle along the steering axis
const BB = V(0, 0.36, -0.04);
const PIVOT = V(0, 0.47, -0.1);
const REAR_AXLE_REL = V(0, -0.1, -0.52); // relative to PIVOT
const SWING_LEN = REAR_AXLE_REL.length();
const SHOCK_A = V(0, 0.9, 0.06); // frame mount
const SHOCK_B_REL = V(0, 0.16, -0.07); // swing-arm mount, relative to PIVOT
const CRANK = 0.165;
const PEDAL_X = 0.14;

/** Cylinder between two points. */
export function tube(a, b, r, mat, seg = 10) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), mat);
  m.position.copy(a).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(V(0, 1, 0), dir.normalize());
  m.castShadow = true;
  return m;
}

/** A complete wheel (knobbly tyre, rim, spokes, hub, disc rotor). */
function makeWheel(m) {
  const spin = new THREE.Group();
  const tyreGeo = new THREE.TorusGeometry(WHEEL_R - 0.034, 0.036, 10, 72);
  const p = tyreGeo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const r = Math.hypot(x, y);
    if (r > WHEEL_R - 0.03) {
      const phi = Math.atan2(y, x);
      const knob = Math.sin(phi * 44) > 0.15 ? 0.007 : 0;
      const s = (r + knob) / r;
      p.setXY(i, x * s, y * s);
    }
  }
  tyreGeo.computeVertexNormals();
  tyreGeo.rotateY(Math.PI / 2);
  const tyre = new THREE.Mesh(tyreGeo, m.rubber);
  tyre.castShadow = true;
  spin.add(tyre);

  const rimGeo = new THREE.TorusGeometry(WHEEL_R - 0.072, 0.016, 6, 48);
  rimGeo.rotateY(Math.PI / 2);
  spin.add(new THREE.Mesh(rimGeo, m.rim));

  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.13, 12), m.metal);
  hub.rotation.z = Math.PI / 2;
  spin.add(hub);

  const spokePts = [];
  const N = 32;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const side = i % 2 ? 0.05 : -0.05;
    const a2 = a + (i % 2 ? 0.35 : -0.35);
    spokePts.push(side, Math.sin(a2) * 0.026, Math.cos(a2) * 0.026);
    spokePts.push(0, Math.sin(a) * (WHEEL_R - 0.085), Math.cos(a) * (WHEEL_R - 0.085));
  }
  const spokeGeo = new THREE.BufferGeometry();
  spokeGeo.setAttribute('position', new THREE.Float32BufferAttribute(spokePts, 3));
  spin.add(new THREE.LineSegments(spokeGeo, m.spoke));

  const rotorGeo = new THREE.RingGeometry(0.075, 0.102, 28, 1);
  rotorGeo.rotateY(Math.PI / 2);
  const rotor = new THREE.Mesh(rotorGeo, m.rotor);
  rotor.position.x = 0.068;
  spin.add(rotor);
  return spin;
}

/** Front number plate texture. */
export function plateTexture(number, color) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#f5f5f2';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = color;
  g.fillRect(0, 0, 128, 22);
  g.fillStyle = '#111';
  g.font = 'italic 900 78px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(number, 64, 76);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Visual model of the downhill bike and rider. It does no physics: each frame
 * update() copies state from the BikeController and animates suspension,
 * wheels, cranks, steering and the rider's pose.
 */
export class BikeModel {
  constructor(colors = {}) {
    const col = {
      frame: 0xff5a1f,
      accent: 0x1a1c20,
      spring: 0xffd21a,
      jersey: 0x1b2a44,
      jerseyAccent: 0xff5a1f,
      pants: 0x2a2e35,
      helmet: 0xf1f1ee,
      rim: 0x2a2c30,
      stanchion: 0xd7a246,
      finish: 'gloss', // 'gloss' | 'matte' | 'metallic'
      number: 7,
      ...colors,
    };
    const finish = {
      gloss: { roughness: 0.32, metalness: 0.25, clearcoat: 1 },
      matte: { roughness: 0.78, metalness: 0.05, clearcoat: 0 },
      metallic: { roughness: 0.22, metalness: 0.85, clearcoat: 0.6 },
    }[col.finish] ?? {};
    const m = {
      frame: new THREE.MeshPhysicalMaterial({ color: col.frame, clearcoatRoughness: 0.12, ...finish }),
      accent: new THREE.MeshStandardMaterial({ color: col.accent, roughness: 0.45, metalness: 0.4 }),
      stanchion: new THREE.MeshStandardMaterial({ color: col.stanchion, roughness: 0.22, metalness: 1 }),
      rubber: new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.95 }),
      rim: new THREE.MeshStandardMaterial({ color: col.rim, roughness: 0.4, metalness: 0.8 }),
      metal: new THREE.MeshStandardMaterial({ color: 0xb9bdc4, roughness: 0.3, metalness: 1 }),
      rotor: new THREE.MeshStandardMaterial({ color: 0xd0d3d8, roughness: 0.25, metalness: 1, side: THREE.DoubleSide }),
      spring: new THREE.MeshStandardMaterial({ color: col.spring, roughness: 0.35, metalness: 0.5 }),
      spoke: new THREE.LineBasicMaterial({ color: 0x8a8e95 }),
      chain: new THREE.LineBasicMaterial({ color: 0x55585e }),
      grip: new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.9 }),
    };

    this.root = new THREE.Group(); // positioned on the ground, rotated by yaw/pitch/lean
    this.root.name = 'bike';
    this.root.rotation.order = 'YXZ';
    this.body = new THREE.Group(); // sprung mass: frame + rider (dips with suspension)
    this.root.add(this.body);
    const b = this.body;

    // --- Frame -------------------------------------------------------------
    const headBottom = HEAD_TOP.clone().add(V(0, -0.919, 0.394).multiplyScalar(0.14));
    const seatTop = V(0, 0.86, -0.2);
    b.add(tube(HEAD_TOP, headBottom, 0.034, m.frame, 14));
    b.add(tube(BB, headBottom.clone().add(V(0, 0.02, -0.01)), 0.034, m.frame, 14)); // down tube
    b.add(tube(HEAD_TOP.clone().add(V(0, -0.03, -0.01)), seatTop, 0.027, m.frame, 12)); // top tube
    b.add(tube(BB, seatTop, 0.029, m.frame, 12)); // seat tube
    b.add(tube(V(0, 0.66, 0.18), V(0, 0.92, 0.12), 0.02, m.frame, 8)); // gusset
    b.add(tube(seatTop, V(0, 0.95, -0.25), 0.016, m.accent)); // seat post
    const saddle = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.16, 4, 8), m.accent);
    saddle.rotation.x = Math.PI / 2 - 0.12;
    saddle.scale.set(1, 1, 0.45);
    saddle.position.set(0, 0.97, -0.25);
    saddle.castShadow = true;
    b.add(saddle);
    const bbShell = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.1, 12), m.accent);
    bbShell.rotation.z = Math.PI / 2;
    bbShell.position.copy(BB);
    b.add(bbShell);
    const guard = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.012, 24), m.accent);
    guard.rotation.z = Math.PI / 2;
    guard.position.copy(BB).add(V(-0.075, 0, 0));
    b.add(guard);

    // --- Rear suspension: swing arm, shock, wheel --------------------------
    this.swing = new THREE.Group();
    this.swing.position.copy(PIVOT);
    b.add(this.swing);
    for (const side of [-1, 1]) {
      const axle = REAR_AXLE_REL.clone().add(V(side * 0.07, 0, 0));
      this.swing.add(tube(V(side * 0.05, 0, 0), axle, 0.02, m.frame, 8)); // chain stay
      this.swing.add(tube(axle, SHOCK_B_REL.clone().add(V(side * 0.035, 0, 0)), 0.017, m.frame, 8)); // seat stay
    }
    this.swing.add(tube(V(0.045, SHOCK_B_REL.y, SHOCK_B_REL.z), V(-0.045, SHOCK_B_REL.y, SHOCK_B_REL.z), 0.02, m.accent));
    const rearCaliper = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 0.08), m.accent);
    rearCaliper.position.copy(REAR_AXLE_REL).add(V(0.075, 0.07, 0.05));
    this.swing.add(rearCaliper);
    this.rearWheel = makeWheel(m);
    this.rearWheel.position.copy(REAR_AXLE_REL);
    this.swing.add(this.rearWheel);
    const cassette = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.03, 18), m.metal);
    cassette.rotation.z = Math.PI / 2;
    cassette.position.copy(REAR_AXLE_REL).add(V(-0.05, 0, 0));
    this.swing.add(cassette);

    // Coil shock: damper body + spring, stretched between its two mounts.
    this.shock = new THREE.Group();
    const shockLen = SHOCK_B_REL.clone().add(PIVOT).distanceTo(SHOCK_A);
    this.shockRestLen = shockLen;
    const damper = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, shockLen, 10), m.accent);
    damper.position.y = shockLen / 2;
    const reservoir = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.12, 10), m.metal);
    reservoir.position.set(0.04, shockLen * 0.25, 0);
    const helixPts = [];
    for (let i = 0; i <= 120; i++) {
      const t = i / 120;
      const a = t * Math.PI * 2 * 9;
      helixPts.push(V(Math.cos(a) * 0.036, shockLen * (0.18 + t * 0.64), Math.sin(a) * 0.036));
    }
    const spring = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(helixPts), 240, 0.0075, 6), m.spring);
    spring.castShadow = true;
    this.shock.add(damper, reservoir, spring);
    b.add(this.shock);

    // --- Front end: steering, fork, bars, wheel -----------------------------
    const steerPivot = new THREE.Group();
    steerPivot.position.copy(HEAD_TOP);
    steerPivot.rotation.x = STEER_TILT;
    b.add(steerPivot);
    this.steer = new THREE.Group();
    steerPivot.add(this.steer);
    const s = this.steer;
    s.add(tube(V(0, 0.07, 0), V(0, -0.17, 0), 0.016, m.accent)); // steerer
    const crownTop = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.035, 0.06), m.accent);
    crownTop.position.y = 0.035;
    const crownBot = crownTop.clone();
    crownBot.position.y = -0.17;
    s.add(crownTop, crownBot);
    for (const side of [-1, 1]) s.add(tube(V(side * 0.075, 0.05, 0), V(side * 0.075, -0.42, 0), 0.019, m.stanchion, 12));
    this.lowers = new THREE.Group();
    s.add(this.lowers);
    for (const side of [-1, 1]) this.lowers.add(tube(V(side * 0.075, -0.36, 0), V(side * 0.075, -FORK_LEN + 0.01, 0), 0.026, m.accent, 12));
    const arch = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.016, 6, 16, Math.PI), m.accent);
    arch.position.set(0, -0.395, 0.025); // brace arching over the tyre
    this.lowers.add(arch);
    const frontCaliper = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.08, 0.05), m.accent);
    frontCaliper.position.set(0.11, -FORK_LEN + 0.09, -0.05);
    this.lowers.add(frontCaliper);
    this.frontWheel = makeWheel(m);
    this.frontWheel.position.set(0, -FORK_LEN, 0);
    this.lowers.add(this.frontWheel);
    // Stem, riser bar and grips.
    const stem = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.07), m.accent);
    stem.position.set(0, 0.075, 0.03);
    s.add(stem);
    const barY = 0.085;
    const barZ = 0.05;
    const barPts = [V(-0.39, barY + 0.035, barZ - 0.02), V(-0.2, barY + 0.03, barZ), V(-0.07, barY, barZ), V(0.07, barY, barZ), V(0.2, barY + 0.03, barZ), V(0.39, barY + 0.035, barZ - 0.02)];
    for (let i = 0; i < barPts.length - 1; i++) s.add(tube(barPts[i], barPts[i + 1], 0.012, m.accent, 8));
    this.grips = [];
    for (const side of [1, -1]) {
      const grip = tube(V(side * 0.28, barY + 0.034, barZ - 0.01), V(side * 0.39, barY + 0.036, barZ - 0.02), 0.017, m.grip, 10);
      s.add(grip);
      const anchor = new THREE.Object3D();
      anchor.position.set(side * 0.335, barY + 0.035, barZ - 0.015);
      s.add(anchor);
      this.grips.push(anchor); // [left, right]
    }
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.2, 0.18),
      new THREE.MeshStandardMaterial({ map: plateTexture(String(col.number), `#${new THREE.Color(col.frame).getHexString()}`), roughness: 0.6, side: THREE.DoubleSide })
    );
    plate.position.set(0, -0.02, 0.1);
    plate.castShadow = true;
    s.add(plate);

    // --- Drivetrain --------------------------------------------------------
    this.cranks = new THREE.Group();
    this.cranks.position.copy(BB);
    b.add(this.cranks);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.008, 26), m.metal);
    ring.rotation.z = Math.PI / 2;
    ring.position.x = -0.06;
    this.cranks.add(ring);
    this.pedals = [];
    for (const side of [1, -1]) {
      const z = side * CRANK; // left pedal back, right pedal forward at angle 0
      this.cranks.add(tube(V(side * 0.07, 0, 0), V(side * 0.08, 0, -z), 0.014, m.accent, 8));
      const pedal = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.1), m.accent);
      pedal.position.set(side * PEDAL_X, 0, -z);
      pedal.castShadow = true;
      this.cranks.add(pedal);
      this.pedals.push(pedal);
    }
    const chainGeo = new THREE.BufferGeometry();
    chainGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
    this.chain = new THREE.LineSegments(chainGeo, m.chain);
    this.chain.frustumCulled = false;
    b.add(this.chain);

    // --- Rider ---------------------------------------------------------------
    this.rider = new Rider(col);
    b.add(this.rider.group);

    // Animation state.
    this.wheelAngle = 0;
    this.crankAngle = 0;
    this.crouch = 0.35;
    this.steerVis = 0;
    this._tmp = {
      gripL: new THREE.Vector3(),
      gripR: new THREE.Vector3(),
      pedalL: new THREE.Vector3(),
      pedalR: new THREE.Vector3(),
      a: new THREE.Vector3(),
      b: new THREE.Vector3(),
    };
    this.root.traverse((o) => {
      if (o.isMesh) o.castShadow = true;
    });
  }

  /** Syncs the model with the physics state and animates all moving parts. */
  update(dt, bike) {
    const t = this._tmp;
    this.root.position.copy(bike.pos);
    this.root.position.y += bike.wheelieLift ?? 0; // pivot a wheelie on the back wheel
    this.root.rotation.set(bike.pitch, bike.yaw, bike.lean);

    // Suspension: wheels move up by their compression, the body dips by the average.
    const cf = bike.suspension.front;
    const cr = bike.suspension.rear;
    resetTailwhip(this);
    this.body.position.y = -(cf + cr) / 2;
    this.lowers.position.y = cf;
    this.swing.rotation.x = Math.asin(clamp(cr / SWING_LEN, -0.5, 0.5));

    // Shock between frame mount and the (rotating) swing-arm mount.
    t.b.copy(SHOCK_B_REL).applyAxisAngle(V(1, 0, 0), this.swing.rotation.x).add(PIVOT);
    t.a.copy(t.b).sub(SHOCK_A);
    this.shock.position.copy(SHOCK_A);
    this.shock.quaternion.setFromUnitVectors(V(0, 1, 0), t.a.clone().normalize());
    this.shock.scale.set(1, t.a.length() / this.shockRestLen, 1);

    // Steering (bars turn less at speed).
    const steerTarget = -bike.steer * lerp(0.42, 0.1, clamp(bike.speed / 18, 0, 1)) - bike.slip * 0.5;
    this.steerVis = damp(this.steerVis, steerTarget, 12, dt);
    this.steer.rotation.y = this.steerVis;

    // Rolling wheels.
    this.wheelAngle += (bike.speed / WHEEL_R) * dt;
    this.frontWheel.rotation.x = this.wheelAngle;
    this.rearWheel.rotation.x = this.wheelAngle * (bike.drifting ? 1.15 : 1);

    // Cranks: spin while pedalling, otherwise settle level (attack position).
    if (bike.pedalling) {
      this.crankAngle += dt * (5 + bike.speed * 0.25);
    } else {
      const level = Math.round(this.crankAngle / Math.PI) * Math.PI;
      this.crankAngle = damp(this.crankAngle, level, 6, dt);
    }
    this.cranks.rotation.x = this.crankAngle;
    for (const p of this.pedals) p.rotation.x = -this.crankAngle;

    // Chain from chain ring to cassette.
    const axle = t.a.copy(REAR_AXLE_REL).applyAxisAngle(V(1, 0, 0), this.swing.rotation.x).add(PIVOT);
    const arr = this.chain.geometry.attributes.position.array;
    const cx = -0.06;
    arr.set([cx, BB.y + 0.085, BB.z, cx, axle.y + 0.055, axle.z, cx, BB.y - 0.085, BB.z, cx, axle.y - 0.055, axle.z]);
    this.chain.geometry.attributes.position.needsUpdate = true;

    // Rider crouch: deeper with speed and after landings, extended in the air.
    let crouchTarget = 0.3 + clamp(bike.speed / 30, 0, 1) * 0.25 + bike.landingCrouch;
    if (bike.airborne) crouchTarget = 0.12 + Math.max(0, -bike.vy) * 0.03;
    if (bike.braking) crouchTarget += 0.1;
    this.crouch = damp(this.crouch, clamp(crouchTarget, 0, 1), 8, dt);

    // Hands and feet targets in body space.
    this.root.updateMatrixWorld(true);
    this.toBody(this.grips[0], t.gripL);
    this.toBody(this.grips[1], t.gripR);
    this.toBody(this.pedals[0], t.pedalL);
    this.toBody(this.pedals[1], t.pedalR);

    // Trick poses: No Hander lifts the hands off the bars and out wide,
    // Superman kicks both feet off the pedals and stretches the legs back.
    const nh = bike.noHander;
    const sm = bike.superman;
    if (nh > 0.01) {
      t.gripL.lerp(t.a.set(0.72, 1.48, 0.22), nh);
      t.gripR.lerp(t.b.set(-0.72, 1.48, 0.22), nh);
    }
    if (sm > 0.01) {
      t.pedalL.lerp(t.a.set(0.15, 1.12, -1.02), sm);
      t.pedalR.lerp(t.b.set(-0.15, 1.2, -0.98), sm);
    }
    // Can Can: the left leg swings over the top tube to the right side.
    if (bike.canCan > 0.01) t.pedalL.lerp(t.a.set(-0.55, 0.95, 0.38), bike.canCan);

    this.rider.update({
      crouch: this.crouch,
      grips: [t.gripL, t.gripR],
      pedals: [t.pedalL, t.pedalR],
      lookPitch: 0.2 - bike.pitch * 0.6,
      shift: -bike.lean * 0.06,
      stretch: sm,
    });
    applyTailwhip(this, bike.whip);
  }

  /** Frees GPU memory when the model is replaced (e.g. in the garage). */
  dispose() {
    const seen = new Set();
    this.root.traverse((o) => {
      o.geometry?.dispose();
      for (const mat of [].concat(o.material ?? [])) {
        if (seen.has(mat)) continue;
        seen.add(mat);
        mat.map?.dispose();
        mat.dispose();
      }
    });
    this.root.removeFromParent();
  }

  toBody(obj, out) {
    out.setFromMatrixPosition(obj.matrixWorld);
    return this.body.worldToLocal(out);
  }
}
