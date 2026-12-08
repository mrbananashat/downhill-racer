import * as THREE from 'three';
import { Rider } from '../bike/Rider.js';
import { tube, plateTexture } from '../bike/BikeModel.js';
import { paintMaterials, knobbyWheel, disposeModel, pod, box } from './parts.js';
import { clamp, damp, lerp } from '../utils/math.js';

// Geometry (metres). Local axes: x = rider's left, y = up, z = forward.
// Axles at z = ±0.7 to match VEHICLE_TYPES.road.halfWheelbase.
const R = 0.31; // wheel radius (17" slicks)
const HEAD = new THREE.Vector3(0, 0.92, 0.44); // top of the steering head
const RAKE = -0.42; // steering axis tilt (~24°)
const FORK = (HEAD.y - R) / Math.cos(RAKE); // head to front axle along the axis
const PIVOT = new THREE.Vector3(0, 0.44, -0.12); // swing-arm pivot
const REAR_REL = new THREE.Vector3(0, R - PIVOT.y, -0.7 - PIVOT.z);
const SWING_LEN = REAR_REL.length();
const SEAT = new THREE.Vector3(0, 0.86, -0.22); // where the rider's hips sit
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/**
 * A MotoGP-style prototype: full fairing with winglets, a stubby tail, slick
 * tyres, clip-on bars and high rearsets. The rider tucks in behind the
 * screen on the straights and hangs off the inside in corners.
 * Like the other models it does no physics: update() copies the bike state.
 */
export class RoadBikeModel {
  constructor(col) {
    const m = paintMaterials(col);
    const accent = new THREE.MeshPhysicalMaterial({ color: col.spring, roughness: 0.35, clearcoat: 1 });
    const carbon = new THREE.MeshStandardMaterial({ color: 0x1b1c20, roughness: 0.35, metalness: 0.3 });
    const titanium = new THREE.MeshStandardMaterial({ color: 0x8a7f74, roughness: 0.3, metalness: 0.9 });
    this.root = new THREE.Group();
    this.root.name = 'motogp';
    this.root.rotation.order = 'YXZ';
    this.body = new THREE.Group();
    this.root.add(this.body);
    const b = this.body;

    // --- Frame and engine ---------------------------------------------------------
    for (const side of [-1, 1]) {
      // Twin aluminium beams from the steering head to the swing-arm pivot.
      b.add(tube(HEAD.clone().add(V(side * 0.06, -0.06, -0.02)), V(side * 0.16, 0.66, -0.1), 0.04, m.chrome, 8));
      b.add(tube(V(side * 0.16, 0.66, -0.1), V(side * 0.12, PIVOT.y, PIVOT.z), 0.04, m.chrome, 8));
    }
    b.add(box(0.3, 0.32, 0.42, m.engine, 0, 0.44, 0.08)); // V4 engine
    b.add(box(0.26, 0.18, 0.2, m.engine, 0, 0.66, 0.18));

    // --- Bodywork -------------------------------------------------------------------------
    const nose = pod(0.4, 0.34, 0.62, m.paint);
    nose.position.set(0, 0.8, 0.5);
    nose.rotation.x = Math.PI / 2 + 0.22; // nose dips down at the front
    b.add(nose);
    for (const side of [-1, 1]) {
      const panel = box(0.04, 0.36, 0.66, m.paint, side * 0.19, 0.6, 0.24);
      panel.rotation.set(0, side * 0.06, side * -0.08);
      b.add(panel);
      // Winglets on the nose.
      const wing = box(0.15, 0.016, 0.13, accent, side * 0.27, 0.78, 0.58);
      wing.rotation.z = side * 0.25;
      b.add(wing);
      // Stripe along the fairing side.
      b.add(box(0.012, 0.05, 0.6, accent, side * 0.215, 0.7, 0.24));
    }
    const belly = pod(0.32, 0.14, 0.72, accent);
    belly.position.set(0, 0.3, 0.12);
    b.add(belly);
    const screen = box(0.28, 0.015, 0.3, m.glass, 0, 0.99, 0.5);
    screen.rotation.x = -0.55;
    b.add(screen);
    const tank = pod(0.34, 0.2, 0.42, m.paint);
    tank.position.set(0, 0.92, 0.1);
    tank.rotation.x = Math.PI / 2 - 0.15;
    b.add(tank);
    b.add(box(0.22, 0.05, 0.3, carbon, 0, 0.87, -0.24)); // seat pad
    const tail = pod(0.24, 0.16, 0.52, m.paint);
    tail.position.set(0, 0.95, -0.52);
    tail.rotation.x = Math.PI / 2 - 0.22; // kicks up at the back
    b.add(tail);
    const hump = box(0.2, 0.08, 0.12, carbon, 0, 0.94, -0.36); // seat hump
    b.add(hump);
    // Race numbers on the tail.
    const num = String(col.number);
    const plateMat = new THREE.MeshStandardMaterial({ map: plateTexture(num, '#' + new THREE.Color(col.frame).getHexString()), roughness: 0.5, side: THREE.DoubleSide });
    for (const side of [-1, 1]) {
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.16), plateMat);
      plate.position.set(side * 0.13, 0.95, -0.55);
      plate.rotation.set(0, side * Math.PI / 2, 0);
      b.add(plate);
    }
    const front = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.15), plateMat);
    front.position.set(0, 0.84, 0.82);
    front.rotation.x = -0.5;
    b.add(front);
    // Titanium exhaust tucked under the right side.
    const pipe = new THREE.CatmullRomCurve3([V(-0.05, 0.4, 0.3), V(-0.14, 0.26, 0.12), V(-0.16, 0.36, -0.2), V(-0.15, 0.62, -0.58)]);
    const header = new THREE.Mesh(new THREE.TubeGeometry(pipe, 24, 0.035, 8), titanium);
    header.castShadow = true;
    b.add(header);
    b.add(tube(V(-0.15, 0.58, -0.5), V(-0.14, 0.7, -0.78), 0.05, titanium, 12));

    // --- Rear: swing arm and wheel ------------------------------------------------------
    this.swing = new THREE.Group();
    this.swing.position.copy(PIVOT);
    b.add(this.swing);
    for (const side of [-1, 1]) {
      const arm = tube(V(side * 0.11, 0, 0), REAR_REL.clone().add(V(side * 0.12, 0, 0)), 0.035, m.chrome, 8);
      arm.scale.set(1, 1, 1.9);
      this.swing.add(arm);
    }
    const slick = (width) => knobbyWheel({ radius: R, tyre: 0.075, width, solidRim: true, knobs: false, m });
    this.rearWheel = slick(1.9);
    this.rearWheel.position.copy(REAR_REL);
    this.swing.add(this.rearWheel);

    // --- Front end ------------------------------------------------------------------------
    const steerPivot = new THREE.Group();
    steerPivot.position.copy(HEAD);
    steerPivot.rotation.x = RAKE;
    b.add(steerPivot);
    this.steer = new THREE.Group();
    steerPivot.add(this.steer);
    const s = this.steer;
    s.add(box(0.24, 0.035, 0.07, m.chrome, 0, 0.02, 0)); // top clamp
    s.add(box(0.24, 0.035, 0.07, m.chrome, 0, -0.16, 0)); // bottom clamp
    for (const side of [-1, 1]) s.add(tube(V(side * 0.095, 0.04, 0), V(side * 0.095, -0.34, 0), 0.034, m.black, 12));
    this.lowers = new THREE.Group();
    s.add(this.lowers);
    for (const side of [-1, 1]) this.lowers.add(tube(V(side * 0.095, -0.3, 0), V(side * 0.095, -FORK + 0.02, 0), 0.026, m.stanchion, 12));
    this.frontWheel = slick(1.45);
    this.frontWheel.position.set(0, -FORK, 0);
    this.lowers.add(this.frontWheel);
    // Big twin front discs with calipers.
    for (const side of [-1, 1]) {
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.008, 28), m.chrome);
      disc.rotation.z = Math.PI / 2;
      disc.position.set(side * 0.075, -FORK, 0);
      this.lowers.add(disc);
      this.lowers.add(box(0.03, 0.12, 0.08, accent, side * 0.095, -FORK + 0.12, -0.1));
    }
    const fender = box(0.13, 0.02, 0.34, m.paint, 0, -FORK + R + 0.06, 0.04);
    this.lowers.add(fender);
    // Clip-on bars below the top clamp.
    this.grips = [];
    for (const side of [1, -1]) {
      s.add(tube(V(side * 0.09, -0.04, 0), V(side * 0.3, -0.08, -0.04), 0.014, m.black, 8));
      s.add(tube(V(side * 0.23, -0.07, -0.03), V(side * 0.32, -0.085, -0.045), 0.02, m.rubber, 10));
      const lever = box(0.12, 0.01, 0.018, m.chrome, side * 0.25, -0.06, 0.04);
      s.add(lever);
      const anchor = new THREE.Object3D();
      anchor.position.set(side * 0.28, -0.08, -0.04);
      s.add(anchor);
      this.grips.push(anchor);
    }

    // --- Rearsets (high, far back) -------------------------------------------------------
    this.pegs = [];
    for (const side of [1, -1]) {
      const peg = box(0.08, 0.022, 0.04, m.chrome, side * 0.17, 0.5, -0.3);
      b.add(peg);
      this.pegs.push(peg);
    }

    this.rider = new Rider(col);
    b.add(this.rider.group);

    this.wheelAngle = 0;
    this.steerVis = 0;
    this.tuck = 1;
    this.hang = 0;
    this._a = V(0, 0, 0);
    this._p = [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)];
    this.root.traverse((o) => {
      if (o.isMesh) o.castShadow = true;
    });
  }

  update(dt, bike) {
    this.root.position.copy(bike.pos);
    this.root.position.y += bike.wheelieLift ?? 0; // pivot a wheelie on the back wheel
    this.root.rotation.set(bike.pitch, bike.yaw, bike.lean);

    const cf = bike.suspension.front;
    const cr = bike.suspension.rear;
    this.body.position.y = -(cf + cr) / 2;
    this.lowers.position.y = cf / Math.cos(RAKE);
    this.swing.rotation.x = Math.asin(clamp(cr / SWING_LEN, -0.6, 0.6));

    const steerTarget = -bike.steer * lerp(0.3, 0.03, clamp(bike.speed / 25, 0, 1));
    this.steerVis = damp(this.steerVis, steerTarget, 12, dt);
    this.steer.rotation.y = this.steerVis;

    this.wheelAngle += (bike.speed / R) * dt;
    this.frontWheel.rotation.x = this.wheelAngle;
    this.rearWheel.rotation.x = this.wheelAngle;

    // Tucked in behind the screen at speed; sits up a little when braking or slow.
    const tuckTarget = bike.braking || bike.speed < 12 ? 0.35 : 1;
    this.tuck = damp(this.tuck, tuckTarget, 5, dt);
    // Hang off the inside of the corner.
    this.hang = damp(this.hang, -bike.lean * 0.3, 6, dt);

    // Hips on the seat: work out where the rider's pose puts them, then move
    // the rider so they land on the seat.
    const crouch = lerp(0.7, 1, this.tuck);
    const stretch = this.tuck * 0.45;
    const hipY = lerp(1.04, 0.8, crouch) + stretch * 0.1;
    const hipZ = lerp(-0.14, -0.27, crouch) - stretch * 0.22;
    this.rider.group.position.set(0, SEAT.y - hipY + 0.02, SEAT.z - hipZ);

    this.root.updateMatrixWorld(true);
    const [gl, gr, pl, pr] = this._p;
    this.toBody(this.grips[0], gl);
    this.toBody(this.grips[1], gr);
    this.toBody(this.pegs[0], pl);
    this.toBody(this.pegs[1], pr);
    // Inside knee out towards the tarmac.
    const inside = this.hang > 0 ? pl : pr;
    inside.x += this.hang * 0.25;
    this.rider.update({ crouch, grips: [gl, gr], pedals: [pl, pr], lookPitch: -0.05 - bike.pitch * 0.6, shift: this.hang, stretch });
  }

  toBody(obj, out) {
    out.setFromMatrixPosition(obj.matrixWorld);
    return this.body.worldToLocal(out).sub(this.rider.group.position);
  }

  dispose() {
    disposeModel(this.root);
  }
}
