import * as THREE from 'three';
import { Rider } from '../bike/Rider.js';
import { tube, plateTexture } from '../bike/BikeModel.js';
import { paintMaterials, knobbyWheel, disposeModel, pod, box, resetTailwhip, applyTailwhip } from './parts.js';
import { clamp, damp, lerp } from '../utils/math.js';

// Geometry (metres). Local axes: x = rider's left, y = up, z = forward.
// Axles sit at z = ±0.74 so the model matches VEHICLE_TYPES.moto.halfWheelbase.
const R = 0.36; // wheel radius
const HEAD = new THREE.Vector3(0, 1.06, 0.4); // top of the steering head
const RAKE = -0.45; // steering axis tilt (~26°)
const FORK = (HEAD.y - R) / Math.cos(RAKE); // head to front axle along the axis
const PIVOT = new THREE.Vector3(0, 0.5, -0.1); // swing-arm pivot
const REAR_REL = new THREE.Vector3(0, R - PIVOT.y, -0.74 - PIVOT.z);
const SWING_LEN = REAR_REL.length();
const SHOCK_TOP = new THREE.Vector3(0, 0.95, -0.12);
const SHOCK_LOW_REL = new THREE.Vector3(0, 0.06, -0.2);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/**
 * A motocross dirt bike with the same rider as the mountain bike. Like
 * BikeModel it does no physics: update() copies the BikeController's state
 * and animates suspension, wheels, steering and the rider.
 */
export class DirtBikeModel {
  constructor(col) {
    const m = paintMaterials(col);
    this.root = new THREE.Group();
    this.root.name = 'dirtbike';
    this.root.rotation.order = 'YXZ';
    this.body = new THREE.Group();
    this.root.add(this.body);
    const b = this.body;

    // --- Frame and engine ---------------------------------------------------
    const headLow = HEAD.clone().add(V(0, -0.18 * Math.cos(RAKE), 0.18 * Math.sin(-RAKE)));
    for (const side of [-1, 1]) {
      // Twin spars from the head down round the engine to the pivot.
      b.add(tube(HEAD.clone().add(V(side * 0.05, -0.04, -0.02)), V(side * 0.12, 0.86, -0.05), 0.026, m.chrome, 8));
      b.add(tube(V(side * 0.12, 0.86, -0.05), V(side * 0.1, 0.5, -0.12), 0.026, m.chrome, 8));
      b.add(tube(V(side * 0.12, 0.86, -0.05), V(side * 0.08, 0.92, -0.72), 0.016, m.chrome, 8)); // subframe
    }
    b.add(tube(headLow, V(0, 0.3, 0.18), 0.03, m.chrome, 8)); // down tube / cradle
    b.add(tube(V(0, 0.3, 0.18), V(0, 0.3, -0.08), 0.026, m.chrome, 8));
    b.add(box(0.26, 0.3, 0.38, m.engine, 0, 0.47, 0.02)); // crankcase
    const cyl = box(0.2, 0.26, 0.2, m.engine, 0, 0.72, 0.14);
    cyl.rotation.x = -0.35;
    b.add(cyl);
    for (let i = 0; i < 4; i++) b.add(box(0.24, 0.012, 0.22, m.black, 0, 0.66 + i * 0.045, 0.16)); // cooling fins
    const clutch = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.04, 18), m.chrome);
    clutch.rotation.z = Math.PI / 2;
    clutch.position.set(-0.14, 0.46, 0.05);
    b.add(clutch);
    // Exhaust: header curling round the right side into a silencer.
    const pipe = new THREE.CatmullRomCurve3([V(-0.02, 0.74, 0.26), V(-0.12, 0.6, 0.34), V(-0.17, 0.42, 0.14), V(-0.18, 0.55, -0.22), V(-0.17, 0.78, -0.42)]);
    const header = new THREE.Mesh(new THREE.TubeGeometry(pipe, 30, 0.032, 8), m.chrome);
    header.castShadow = true;
    b.add(header);
    const silencer = tube(V(-0.17, 0.76, -0.38), V(-0.16, 0.9, -0.82), 0.055, m.plastic, 12);
    b.add(silencer);

    // --- Bodywork ----------------------------------------------------------------
    const tank = pod(0.3, 0.2, 0.46, m.paint);
    tank.position.set(0, 0.98, 0.18);
    tank.rotation.x = Math.PI / 2 - 0.25;
    b.add(tank);
    for (const side of [-1, 1]) {
      const shroud = box(0.04, 0.3, 0.34, m.paint, side * 0.17, 0.9, 0.3);
      shroud.rotation.set(0.25, side * 0.18, 0);
      b.add(shroud);
      const rad = box(0.03, 0.24, 0.2, m.black, side * 0.14, 0.82, 0.32);
      b.add(rad);
    }
    const seat = box(0.22, 0.08, 0.86, m.black, 0, 1.0, -0.3);
    seat.rotation.x = 0.06;
    b.add(seat);
    const fender = box(0.2, 0.03, 0.62, m.paint, 0, 1.0, -0.84);
    fender.rotation.x = 0.28;
    b.add(fender);
    // Side number boards.
    const num = String(col.number);
    const plateMat = new THREE.MeshStandardMaterial({ map: plateTexture(num, '#' + new THREE.Color(col.frame).getHexString()), roughness: 0.5, side: THREE.DoubleSide });
    for (const side of [-1, 1]) {
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.22), plateMat);
      plate.position.set(side * 0.14, 0.88, -0.52);
      plate.rotation.set(-0.06, side * Math.PI / 2, 0);
      b.add(plate);
    }

    // --- Rear suspension ---------------------------------------------------------------
    this.swing = new THREE.Group();
    this.swing.position.copy(PIVOT);
    b.add(this.swing);
    for (const side of [-1, 1]) {
      const arm = tube(V(side * 0.09, 0, 0), REAR_REL.clone().add(V(side * 0.1, 0, 0)), 0.03, m.chrome, 8);
      arm.scale.set(1, 1, 1.6);
      this.swing.add(arm);
    }
    this.rearWheel = knobbyWheel({ radius: R, tyre: 0.07, width: 1.25, m });
    this.rearWheel.position.copy(REAR_REL);
    this.swing.add(this.rearWheel);
    const sprocket = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.01, 24), m.black);
    sprocket.rotation.z = Math.PI / 2;
    sprocket.position.copy(REAR_REL).add(V(0.09, 0, 0));
    this.swing.add(sprocket);

    this.shock = new THREE.Group();
    const shockLen = SHOCK_LOW_REL.clone().add(PIVOT).distanceTo(SHOCK_TOP);
    this.shockRestLen = shockLen;
    const damper = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, shockLen, 10), m.engine);
    damper.position.y = shockLen / 2;
    this.shock.add(damper);
    const coil = [];
    for (let i = 0; i <= 90; i++) {
      const t = i / 90;
      const a = t * Math.PI * 2 * 7;
      coil.push(V(Math.cos(a) * 0.045, shockLen * (0.12 + t * 0.7), Math.sin(a) * 0.045));
    }
    this.shock.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coil), 180, 0.009, 6), m.spring));
    b.add(this.shock);

    // --- Front end ------------------------------------------------------------------
    const steerPivot = new THREE.Group();
    steerPivot.position.copy(HEAD);
    steerPivot.rotation.x = RAKE;
    b.add(steerPivot);
    this.steer = new THREE.Group();
    steerPivot.add(this.steer);
    const s = this.steer;
    s.add(box(0.26, 0.04, 0.08, m.chrome, 0, 0.03, 0)); // top clamp
    s.add(box(0.26, 0.04, 0.08, m.chrome, 0, -0.2, 0)); // bottom clamp
    for (const side of [-1, 1]) s.add(tube(V(side * 0.1, 0.05, 0), V(side * 0.1, -0.5, 0), 0.03, m.stanchion, 12));
    this.lowers = new THREE.Group();
    s.add(this.lowers);
    for (const side of [-1, 1]) this.lowers.add(tube(V(side * 0.1, -0.42, 0), V(side * 0.1, -FORK + 0.02, 0), 0.04, m.black, 12));
    this.frontWheel = knobbyWheel({ radius: R, tyre: 0.058, width: 1.05, m });
    this.frontWheel.position.set(0, -FORK, 0);
    this.lowers.add(this.frontWheel);
    const ff = box(0.16, 0.025, 0.6, m.paint, 0, -0.26, 0.12); // front fender on the clamp
    ff.rotation.x = 0.12;
    s.add(ff);
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.24), plateMat);
    plate.position.set(0, -0.06, 0.09);
    plate.rotation.x = -0.15;
    s.add(plate);
    // Tapered fat bar with cross brace and grips.
    const barY = 0.12;
    s.add(tube(V(0, 0.04, 0), V(0, barY, 0), 0.02, m.black));
    s.add(tube(V(-0.4, barY + 0.02, -0.02), V(0.4, barY + 0.02, -0.02), 0.014, m.black, 8));
    s.add(tube(V(-0.12, barY + 0.06, -0.01), V(0.12, barY + 0.06, -0.01), 0.01, m.black, 6));
    this.grips = [];
    for (const side of [1, -1]) {
      s.add(tube(V(side * 0.3, barY + 0.02, -0.02), V(side * 0.42, barY + 0.02, -0.02), 0.02, m.rubber, 10));
      const lever = box(0.14, 0.012, 0.02, m.chrome, side * 0.3, barY + 0.03, 0.06);
      s.add(lever);
      const anchor = new THREE.Object3D();
      anchor.position.set(side * 0.36, barY + 0.02, -0.02);
      s.add(anchor);
      this.grips.push(anchor);
    }

    // --- Foot pegs ----------------------------------------------------------------------
    this.pegs = [];
    for (const side of [1, -1]) {
      const peg = box(0.1, 0.025, 0.05, m.chrome, side * 0.18, 0.4, -0.1);
      b.add(peg);
      this.pegs.push(peg);
    }

    this.rider = new Rider(col);
    this.rider.group.position.set(0, 0.05, 0.04); // pegs sit higher than pedals
    b.add(this.rider.group);

    this.wheelAngle = 0;
    this.steerVis = 0;
    this.crouch = 0.35;
    this._a = V(0, 0, 0);
    this._b = V(0, 0, 0);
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
    resetTailwhip(this);
    this.body.position.y = -(cf + cr) / 2;
    this.lowers.position.y = cf / Math.cos(RAKE);
    this.swing.rotation.x = Math.asin(clamp(cr / SWING_LEN, -0.6, 0.6));
    const t = this._b.copy(SHOCK_LOW_REL).applyAxisAngle(V(1, 0, 0), this.swing.rotation.x).add(PIVOT);
    const d = this._a.copy(t).sub(SHOCK_TOP);
    this.shock.position.copy(SHOCK_TOP);
    this.shock.quaternion.setFromUnitVectors(V(0, 1, 0), d.clone().normalize());
    this.shock.scale.set(1, d.length() / this.shockRestLen, 1);

    const steerTarget = -bike.steer * lerp(0.4, 0.08, clamp(bike.speed / 18, 0, 1)) - bike.slip * 0.5;
    this.steerVis = damp(this.steerVis, steerTarget, 12, dt);
    this.steer.rotation.y = this.steerVis;

    // Rear wheel spins up on the throttle in the air.
    this.wheelAngle += (bike.speed / R) * dt;
    this.frontWheel.rotation.x = this.wheelAngle;
    this.rearWheel.rotation.x = this.wheelAngle * (bike.drifting || (bike.airborne && bike.pedalling) ? 1.25 : 1);

    // Motocross stance: standing on the pegs, deeper with speed.
    let crouchTarget = 0.35 + clamp(bike.speed / 35, 0, 1) * 0.25 + bike.landingCrouch;
    if (bike.airborne) crouchTarget = 0.2;
    this.crouch = damp(this.crouch, clamp(crouchTarget, 0, 1), 8, dt);

    this.root.updateMatrixWorld(true);
    const [gl, gr, pl, pr] = this._p;
    this.toBody(this.grips[0], gl);
    this.toBody(this.grips[1], gr);
    this.toBody(this.pegs[0], pl);
    this.toBody(this.pegs[1], pr);
    const nh = bike.noHander;
    const sm = bike.superman;
    if (nh > 0.01) {
      gl.lerp(this._a.set(0.72, 1.55, 0.2), nh);
      gr.lerp(this._a.set(-0.72, 1.55, 0.2), nh);
    }
    if (sm > 0.01) {
      pl.lerp(this._a.set(0.15, 1.18, -1.1), sm);
      pr.lerp(this._a.set(-0.15, 1.26, -1.05), sm);
    }
    if (bike.canCan > 0.01) pl.lerp(this._a.set(-0.58, 1.02, 0.36), bike.canCan); // leg over the tank
    this.rider.update({ crouch: this.crouch, grips: [gl, gr], pedals: [pl, pr], lookPitch: 0.2 - bike.pitch * 0.6, shift: -bike.lean * 0.06, stretch: sm });
    applyTailwhip(this, bike.whip);
  }

  toBody(obj, out) {
    out.setFromMatrixPosition(obj.matrixWorld);
    return this.body.worldToLocal(out).sub(this.rider.group.position);
  }

  dispose() {
    disposeModel(this.root);
  }
}
