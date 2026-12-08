import * as THREE from 'three';
import { lerp } from '../utils/math.js';

// Body proportions (metres) for a ~1.8 m rider.
const THIGH = 0.44;
const SHIN = 0.45;
const UPPER_ARM = 0.3;
const FOREARM = 0.29;
const TORSO = 0.5;

const UP = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _bend = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _m = new THREE.Matrix4();

/**
 * Two-bone inverse kinematics: finds the middle joint (knee/elbow) for a limb
 * from `root` to `target`, bending towards `pole`.
 */
function solveIK(root, target, len1, len2, pole, outJoint, outEnd) {
  _dir.subVectors(target, root);
  const dist = Math.min(Math.max(_dir.length(), 0.01), len1 + len2 - 0.001);
  _dir.normalize();
  const a = (len1 * len1 - len2 * len2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(len1 * len1 - a * a, 0));
  _bend.copy(pole).addScaledVector(_dir, -pole.dot(_dir)).normalize();
  outJoint.copy(root).addScaledVector(_dir, a).addScaledVector(_bend, h);
  outEnd.copy(root).addScaledVector(_dir, dist);
}

/** A capsule that can be stretched between two joints. */
class Segment {
  constructor(radius, length, material, parent) {
    this.mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, length, 4, 10), material);
    this.mesh.castShadow = true;
    parent.add(this.mesh);
  }
  place(a, b) {
    this.mesh.position.addVectors(a, b).multiplyScalar(0.5);
    _dir.subVectors(b, a).normalize();
    this.mesh.quaternion.setFromUnitVectors(UP, _dir);
  }
}

/**
 * The rider: helmet, goggles, jersey, pads and shoes. Arms and legs are posed
 * every frame with IK so hands stay on the grips and feet on the pedals.
 * All positions are in the bike body's local space (x left, y up, z forward).
 */
export class Rider {
  constructor(colors) {
    this.group = new THREE.Group();
    this.group.name = 'rider';

    const jersey = new THREE.MeshStandardMaterial({ color: colors.jersey, roughness: 0.75 });
    const jersey2 = new THREE.MeshStandardMaterial({ color: colors.jerseyAccent, roughness: 0.75 });
    const pants = new THREE.MeshStandardMaterial({ color: colors.pants, roughness: 0.85 });
    const pads = new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: 0.6 });
    const shoes = new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 0.7 });
    const gloves = new THREE.MeshStandardMaterial({ color: 0x121316, roughness: 0.6 });
    const helmet = new THREE.MeshPhysicalMaterial({ color: colors.helmet, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1 });
    const helmetStripe = new THREE.MeshPhysicalMaterial({ color: colors.jerseyAccent, roughness: 0.3, clearcoat: 1 });
    const lens = new THREE.MeshStandardMaterial({ color: 0xff7a2a, roughness: 0.08, metalness: 1, envMapIntensity: 1.6 });
    const strap = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.8 });

    const g = this.group;
    // Torso (pelvis to shoulders) with a small hydration pack.
    this.torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, TORSO - 0.22, 6, 12), jersey);
    this.torso.scale.set(1.25, 1, 0.92);
    this.torso.castShadow = true;
    g.add(this.torso);
    const pack = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.16, 4, 8), strap);
    pack.scale.set(1.4, 1, 0.7);
    pack.position.set(0, 0.04, -0.13);
    this.torso.add(pack);
    const numberBand = new THREE.Mesh(new THREE.CylinderGeometry(0.152, 0.152, 0.07, 14, 1, true), jersey2);
    numberBand.position.y = 0.02;
    this.torso.add(numberBand);

    this.pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.135, 12, 10), pants);
    this.pelvis.scale.set(1.25, 0.85, 1);
    this.pelvis.castShadow = true;
    g.add(this.pelvis);

    // Head: full-face helmet with chin bar, peak and goggles.
    this.head = new THREE.Group();
    g.add(this.head);
    const shell = new THREE.Mesh(new THREE.SphereGeometry(0.16, 20, 16), helmet);
    shell.scale.set(0.92, 0.98, 1.12);
    shell.castShadow = true;
    this.head.add(shell);
    const stripe = new THREE.Mesh(new THREE.SphereGeometry(0.162, 20, 16, 0, Math.PI * 2, 0, 0.5), helmetStripe);
    stripe.scale.copy(shell.scale);
    stripe.rotation.x = -0.25;
    this.head.add(stripe);
    const chin = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.042, 8, 18, Math.PI), helmet);
    chin.rotation.set(Math.PI / 2 + 0.35, 0, 0);
    chin.position.set(0, -0.09, 0.05);
    chin.castShadow = true;
    this.head.add(chin);
    const peak = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.015, 0.12), helmet);
    peak.position.set(0, 0.1, 0.17);
    peak.rotation.x = -0.25;
    this.head.add(peak);
    const goggles = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.13, 4, 8), lens);
    goggles.rotation.z = Math.PI / 2;
    goggles.scale.set(1, 1, 0.55);
    goggles.position.set(0, 0.01, 0.165);
    this.head.add(goggles);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.016, 6, 24), strap);
    band.rotation.x = Math.PI / 2;
    band.scale.set(0.93, 1.13, 1);
    band.position.y = 0.01;
    this.head.add(band);

    // Limbs.
    this.upperArm = [new Segment(0.052, UPPER_ARM, jersey, g), new Segment(0.052, UPPER_ARM, jersey, g)];
    this.forearm = [new Segment(0.046, FOREARM, jersey2, g), new Segment(0.046, FOREARM, jersey2, g)];
    this.thigh = [new Segment(0.078, THIGH, pants, g), new Segment(0.078, THIGH, pants, g)];
    this.shin = [new Segment(0.062, SHIN, pads, g), new Segment(0.062, SHIN, pads, g)];
    this.hands = [0, 1].map(() => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), gloves);
      m.castShadow = true;
      g.add(m);
      return m;
    });
    this.feet = [0, 1].map(() => {
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.16, 4, 8), shoes);
      m.rotation.x = Math.PI / 2;
      m.scale.set(1.2, 1, 0.8);
      m.castShadow = true;
      g.add(m);
      return m;
    });
    this.knees = [0, 1].map(() => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), pads);
      g.add(m);
      return m;
    });

    // Scratch vectors.
    this.v = {
      hip: new THREE.Vector3(),
      hipL: new THREE.Vector3(),
      hipR: new THREE.Vector3(),
      chest: new THREE.Vector3(),
      shoulderL: new THREE.Vector3(),
      shoulderR: new THREE.Vector3(),
      joint: new THREE.Vector3(),
      end: new THREE.Vector3(),
      pole: new THREE.Vector3(),
      spine: new THREE.Vector3(),
      foot: new THREE.Vector3(),
    };
  }

  /**
   * Poses the rider.
   * @param {object} p  { crouch 0..1, shift, stretch 0..1, grips:[L,R], pedals:[L,R], lookPitch }
   */
  update(p) {
    const v = this.v;
    const c = p.crouch;

    // Hips hover over the bottom bracket; crouching drops and pushes them back.
    // `stretch` (Superman trick) lifts the hips and pushes them back.
    const st = p.stretch ?? 0;
    v.hip.set(p.shift ?? 0, lerp(1.04, 0.8, c) + st * 0.1, lerp(-0.14, -0.27, c) - st * 0.22);
    let spineAngle = lerp(lerp(0.72, 1.08, c), 1.3, st); // forward lean from vertical
    if (p.seat) {
      // Sitting (4x4 driver): hips fixed on the seat, back nearly upright.
      v.hip.copy(p.seat);
      spineAngle = p.spineAngle ?? 0.2;
    }
    v.spine.set(0, Math.cos(spineAngle), Math.sin(spineAngle));
    v.chest.copy(v.hip).addScaledVector(v.spine, TORSO);

    // Torso orientation from a clean basis (x across, y along the spine).
    _x.set(1, 0, 0);
    _y.copy(v.spine);
    _z.crossVectors(_x, _y);
    _m.makeBasis(_x, _y, _z);
    this.torso.quaternion.setFromRotationMatrix(_m);
    this.torso.position.copy(v.hip).addScaledVector(v.spine, TORSO * 0.5);
    this.pelvis.position.copy(v.hip);
    this.pelvis.quaternion.copy(this.torso.quaternion);

    // Head stays level-ish, looking down the trail.
    this.head.position.copy(v.chest).addScaledVector(v.spine, 0.2).add(_z.set(0, 0.02, 0.07));
    this.head.rotation.set(p.lookPitch ?? 0.15, 0, 0);

    // Arms.
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? 1 : -1; // left is +x
      const shoulder = s === 0 ? v.shoulderL : v.shoulderR;
      shoulder.copy(v.chest).addScaledVector(v.spine, -0.05);
      shoulder.x += side * 0.19;
      v.pole.set(side * 1, -0.35, -0.5);
      solveIK(shoulder, p.grips[s], UPPER_ARM, FOREARM, v.pole, v.joint, v.end);
      this.upperArm[s].place(shoulder, v.joint);
      this.forearm[s].place(v.joint, v.end);
      this.hands[s].position.copy(v.end);
    }

    // Legs.
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? 1 : -1;
      const hip = s === 0 ? v.hipL : v.hipR;
      hip.copy(v.hip);
      hip.x += side * 0.1;
      // Knees point forward normally, downward when the legs kick back.
      v.pole.set(side * 0.35, lerp(0.1, -1, st), lerp(1, 0, st));
      v.foot.copy(p.pedals[s]);
      v.foot.y += 0.06;
      solveIK(hip, v.foot, THIGH, SHIN, v.pole, v.joint, v.end);
      this.thigh[s].place(hip, v.joint);
      this.shin[s].place(v.joint, v.end);
      this.knees[s].position.copy(v.joint);
      this.feet[s].position.copy(v.end).add(_z.set(0, -0.02, 0.03));
    }
  }
}
