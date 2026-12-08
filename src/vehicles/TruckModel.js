import * as THREE from 'three';
import { Rider } from '../bike/Rider.js';
import { tube, plateTexture } from '../bike/BikeModel.js';
import { paintMaterials, knobbyWheel, disposeModel, box } from './parts.js';
import { clamp, damp, lerp } from '../utils/math.js';

// Local axes: x = driver's left, y = up, z = forward. Axles at z = ±1.35 and
// wheels at x = ±0.86 to match VEHICLE_TYPES.truck.
const AXLE = 1.35;
const TRACK = 0.86;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/**
 * Two 4x4 styles from one set of parts:
 *   'jeep'   – open-top trail 4x4 with a roll bar and a spare wheel on the back
 *   'trophy' – long-travel trophy truck with a full cage, roof and light bar
 * The driver is the same rider model, sitting with hands on the wheel.
 */
export class TruckModel {
  constructor(col, style = 'jeep') {
    const m = paintMaterials(col);
    const trophy = style === 'trophy';
    const R = trophy ? 0.5 : 0.46;
    this.R = R;
    this.root = new THREE.Group();
    this.root.name = 'truck';
    this.root.rotation.order = 'YXZ';
    this.body = new THREE.Group(); // sprung: dips, pitches and rolls on the suspension
    this.root.add(this.body);
    const b = this.body;
    const cage = m.stanchion; // the paint shop's "fork" colour paints the cage
    const floor = trophy ? 0.72 : 0.62;

    // --- Body ---------------------------------------------------------------
    b.add(box(1.46, 0.5, trophy ? 3.2 : 2.6, m.paint, 0, floor + 0.25, trophy ? -0.25 : -0.12)); // tub
    const hood = box(1.4, 0.3, trophy ? 1.3 : 1.0, m.paint, 0, floor + 0.45, trophy ? 1.2 : 0.98);
    hood.rotation.x = trophy ? 0.08 : 0.02;
    b.add(hood);
    b.add(box(1.25, 0.42, 0.06, m.black, 0, floor + 0.32, trophy ? 1.82 : 1.5)); // grille
    for (const side of [-1, 1]) {
      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 14), m.light);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(side * 0.45, floor + 0.4, trophy ? 1.85 : 1.53);
      b.add(lamp);
      b.add(box(0.14, 0.08, 0.04, m.tail, side * 0.6, floor + 0.35, trophy ? -1.88 : -1.44));
      // Wheel-arch flares over each wheel.
      for (const end of [-1, 1]) {
        const flare = box(0.36, 0.08, 1.15, trophy ? m.black : m.paint, side * (TRACK + 0.02), 2 * R + 0.06 - 0.02, end * AXLE);
        b.add(flare);
      }
    }
    // Bumpers.
    b.add(box(1.7, 0.16, 0.16, m.black, 0, floor + 0.12, trophy ? 1.95 : 1.62));
    b.add(box(1.6, 0.16, 0.16, m.black, 0, floor + 0.12, trophy ? -1.92 : -1.5));
    // Door number boards.
    const plateMat = new THREE.MeshStandardMaterial({ map: plateTexture(String(col.number), '#' + new THREE.Color(col.frame).getHexString()), roughness: 0.5 });
    for (const side of [-1, 1]) {
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.42), plateMat);
      plate.position.set(side * 0.735, floor + 0.3, -0.25);
      plate.rotation.y = (side * Math.PI) / 2;
      b.add(plate);
    }

    // Seats, dash and steering wheel.
    const seatY = floor + 0.42;
    for (const side of [-1, 1]) {
      b.add(box(0.44, 0.1, 0.45, m.black, side * 0.36, seatY, -0.3));
      const back = box(0.44, 0.62, 0.1, m.black, side * 0.36, seatY + 0.32, -0.55);
      back.rotation.x = -0.15;
      b.add(back);
    }
    b.add(box(1.36, 0.18, 0.22, m.black, 0, floor + 0.72, 0.42)); // dash
    const wheelPos = V(0.36, floor + 0.84, 0.26);
    const sw = new THREE.Group();
    sw.position.copy(wheelPos);
    sw.rotation.x = -0.6;
    sw.add(new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.02, 8, 24), m.black));
    b.add(sw);
    b.add(tube(wheelPos, V(0.36, floor + 0.7, 0.42), 0.02, m.black));
    this.steeringWheel = sw;
    this.grips = [];
    for (const side of [1, -1]) {
      const a = new THREE.Object3D();
      a.position.set(side * 0.16, 0, 0.02);
      sw.add(a);
      this.grips.push(a);
    }

    // Windscreen frame (+ glass on the trophy truck).
    const top = trophy ? floor + 1.45 : floor + 1.2;
    const wsZ = trophy ? 0.55 : 0.52;
    for (const side of [-1, 1]) b.add(tube(V(side * 0.68, floor + 0.55, wsZ + 0.05), V(side * 0.66, top, wsZ - 0.18), 0.025, cage));
    b.add(tube(V(-0.66, top, wsZ - 0.18), V(0.66, top, wsZ - 0.18), 0.025, cage));
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.3, top - floor - 0.6), m.glass);
    glass.position.set(0, (top + floor + 0.55) / 2, wsZ - 0.07);
    glass.rotation.x = -0.25;
    b.add(glass);

    // Roll bar / cage.
    const hoopZ = -0.72;
    const hoopTop = trophy ? floor + 1.5 : floor + 1.38;
    for (const side of [-1, 1]) {
      b.add(tube(V(side * 0.7, floor + 0.5, hoopZ), V(side * 0.62, hoopTop, hoopZ), 0.035, cage));
      b.add(tube(V(side * 0.62, hoopTop, hoopZ), V(side * 0.66, top, wsZ - 0.18), 0.03, cage)); // roof rail
      b.add(tube(V(side * 0.62, hoopTop, hoopZ), V(side * 0.6, floor + 0.55, hoopZ - 0.75), 0.03, cage)); // back stay
    }
    b.add(tube(V(-0.62, hoopTop, hoopZ), V(0.62, hoopTop, hoopZ), 0.035, cage));
    b.add(tube(V(-0.62, hoopTop, hoopZ), V(0.68, floor + 0.55, hoopZ), 0.025, cage)); // diagonal

    if (trophy) {
      // Roof panel, light bar, long bed with two spares.
      const roof = box(1.3, 0.04, 1.3, m.paint, 0, hoopTop + 0.02, (hoopZ + wsZ - 0.18) / 2);
      b.add(roof);
      b.add(box(1.2, 0.1, 0.12, m.black, 0, hoopTop + 0.1, wsZ - 0.2));
      for (let i = 0; i < 6; i++) b.add(box(0.14, 0.07, 0.03, m.light, -0.5 + i * 0.2, hoopTop + 0.1, wsZ - 0.13));
      for (const z of [-1.25, -1.6]) {
        const spare = knobbyWheel({ radius: 0.42, tyre: 0.13, width: 1.6, disc: false, solidRim: true, m });
        spare.rotation.z = Math.PI / 2;
        spare.position.set(0, floor + 0.62, z);
        b.add(spare);
      }
    } else {
      const spare = knobbyWheel({ radius: 0.42, tyre: 0.12, width: 1.5, disc: false, solidRim: true, m });
      spare.position.set(0, floor + 0.55, -1.62);
      spare.rotation.y = Math.PI / 2;
      b.add(spare);
    }

    // --- Wheels and coil-overs ------------------------------------------------------
    // Wheels live on the root (they stay on the ground); the body moves above them.
    this.wheels = [];
    this.shocks = [];
    for (const end of [1, -1]) {
      for (const side of [1, -1]) {
        const steer = new THREE.Group();
        steer.position.set(side * TRACK, R, end * AXLE);
        this.root.add(steer);
        const spin = knobbyWheel({ radius: R, tyre: trophy ? 0.15 : 0.14, width: 1.7, disc: false, solidRim: true, m });
        steer.add(spin);
        this.wheels.push({ steer, spin, front: end > 0 });

        const shock = new THREE.Group();
        const mount = V(side * (TRACK - 0.2), 2 * R + 0.02, end * (AXLE - 0.12));
        shock.position.copy(mount);
        b.add(shock);
        const len = 0.5;
        const damper = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, len, 10), m.chrome);
        damper.position.y = -len / 2;
        shock.add(damper);
        const coil = [];
        for (let i = 0; i <= 60; i++) {
          const t = i / 60;
          const a = t * Math.PI * 2 * 6;
          coil.push(V(Math.cos(a) * 0.065, -len * (0.1 + t * 0.6), Math.sin(a) * 0.065));
        }
        shock.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coil), 120, 0.012, 6), m.spring));
        this.shocks.push({ shock, len, hub: steer, side });
      }
    }

    // --- Driver ------------------------------------------------------------------------
    this.rider = new Rider(col);
    b.add(this.rider.group);
    this.seat = V(0.36, seatY + 0.12, -0.32);
    this.feet = [V(0.48, floor + 0.12, 0.62), V(0.24, floor + 0.12, 0.62)];

    this.wheelAngle = 0;
    this.steerVis = 0;
    this._a = V(0, 0, 0);
    this._e = new THREE.Euler();
    this._g = [V(0, 0, 0), V(0, 0, 0)];
    this.root.traverse((o) => {
      if (o.isMesh && o.material !== m.glass) o.castShadow = true;
    });
  }

  update(dt, bike) {
    this.root.position.copy(bike.pos);
    // The chassis follows the ground; body roll is added on the sprung body.
    // When crashed the whole truck rolls over.
    const barrel = bike.barrel ?? 0;
    this.root.rotation.set(bike.pitch, bike.yaw, bike.roll + barrel + (bike.crashed ? bike.lean : 0));
    if (barrel) {
      // Barrel rolls turn round the middle of the truck, not its wheels.
      const c = 0.9;
      this._a.set(c * Math.sin(barrel), c * (1 - Math.cos(barrel)), 0);
      this._e.set(bike.pitch, bike.yaw, 0, 'YXZ');
      this.root.position.add(this._a.applyEuler(this._e));
    }
    const cf = bike.suspension.front;
    const cr = bike.suspension.rear;
    this.body.position.y = -(cf + cr) / 2;
    this.body.rotation.x = (cf - cr) / (2 * AXLE);
    this.body.rotation.z = bike.crashed ? 0 : bike.lean;

    const steerTarget = bike.steer * lerp(0.5, 0.12, clamp(bike.speed / 20, 0, 1)) + bike.slip * 0.6;
    this.steerVis = damp(this.steerVis, steerTarget, 10, dt);
    this.wheelAngle += (bike.speed / this.R) * dt * (bike.airborne && bike.pedalling ? 1.3 : 1);
    for (const w of this.wheels) {
      w.steer.rotation.y = w.front ? -this.steerVis : 0;
      w.spin.rotation.x = this.wheelAngle;
    }
    this.steeringWheel.rotation.z = this.steerVis * 2.5;

    // Coil-overs stretch from the body mount to each hub.
    this.root.updateMatrixWorld(true);
    for (const s of this.shocks) {
      const hub = this._a.setFromMatrixPosition(s.hub.matrixWorld);
      this.body.worldToLocal(hub);
      hub.x -= s.side * 0.2;
      const d = hub.sub(s.shock.position);
      s.shock.quaternion.setFromUnitVectors(V(0, -1, 0), d.clone().normalize());
      s.shock.scale.set(1, d.length() / s.len, 1);
    }

    const [gl, gr] = this._g;
    gl.setFromMatrixPosition(this.grips[0].matrixWorld);
    gr.setFromMatrixPosition(this.grips[1].matrixWorld);
    this.body.worldToLocal(gl);
    this.body.worldToLocal(gr);
    this.rider.update({
      crouch: 0,
      seat: this.seat,
      spineAngle: 0.12 + clamp(bike.speed / 40, 0, 1) * 0.12,
      grips: [gl, gr],
      pedals: this.feet,
      lookPitch: 0.05 - bike.pitch * 0.3,
    });
  }

  dispose() {
    disposeModel(this.root);
  }
}
