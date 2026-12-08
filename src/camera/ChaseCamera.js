import * as THREE from 'three';
import { clamp, damp, lerpAngle } from '../utils/math.js';

/**
 * Camera views you can cycle through while riding (C key / camera button).
 *   chase   – behind and above (the default)
 *   far     – high chase: further back and up, shows more of the trail
 *   helmet  – first person, from the rider's (or driver's) eyes
 *   bar     – low on the handlebars / bonnet, looking ahead
 *   side    – tracks alongside the rider
 *   tv      – fixed trackside cameras that cut as you pass, like a broadcast
 */
export const CAMERA_MODES = [
  { id: 'chase', name: 'Chase cam' },
  { id: 'far', name: 'High chase' },
  { id: 'helmet', name: 'Helmet cam' },
  { id: 'bar', name: 'Bar cam' },
  { id: 'side', name: 'Side cam' },
  { id: 'tv', name: 'TV cam' },
];

const _v = new THREE.Vector3();
const _up = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Follow camera.
 *  - Chase views sit behind and above the rider, smoothly following.
 *  - Leans its heading towards the trail ahead so you never lose the line.
 *  - Pulls back and widens FOV with speed; rises during jumps.
 *  - Shakes on landings and crashes ("trauma" model).
 */
export class ChaseCamera {
  constructor(camera, world) {
    this.camera = camera;
    this.world = world;
    this.pos = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.heading = 0;
    this.air = 0;
    this.fov = camera.fov;
    this.trauma = 0;
    this.time = 0;
    this.orbitAngle = 0;
    this.orbitRadius = 6.2;
    this.orbitTarget = 6.2; // the garage moves in closer to show off the bike
    this.shakeScale = 1; // 0 turns camera shake off (Settings)
    this.fovBoost = 0; // extra degrees for the "wide" field of view setting
    this._target = new THREE.Vector3();
    this.mode = 'chase';
    // Set each frame by the game from the 3D model (for on-board views).
    this.view = { eye: new THREE.Vector3(), quat: new THREE.Quaternion() };
    this.smoothQuat = new THREE.Quaternion();
    this.tv = { i: -1, side: 1, pos: new THREE.Vector3() };
  }

  setMode(id) {
    this.mode = CAMERA_MODES.some((m) => m.id === id) ? id : 'chase';
    this.tv.i = -1; // pick a fresh trackside camera
    this.cut = true; // jump straight to the new view
  }

  /** Copies the rider's eye position and the vehicle's orientation from its model. */
  setView(model) {
    model.rider.head.getWorldPosition(this.view.eye);
    model.root.getWorldQuaternion(this.view.quat);
    // Don't see the inside of your own helmet.
    model.rider.head.visible = this.mode !== 'helmet';
  }

  /** Track heading a little way ahead of the rider. */
  trailHeading(bike, ahead) {
    const T = this.world.track;
    const i = Math.min(T.count - 1, bike.trackIndex + ahead);
    return T.yaw[i];
  }

  snap(bike) {
    this.heading = lerpAngle(bike.moveYaw, this.trailHeading(bike, 10), 0.3);
    this.update(0, bike, true);
  }

  /**
   * Starts following from wherever the camera is now (e.g. the menu orbit),
   * so the view glides smoothly into place instead of cutting.
   */
  takeOver(bike) {
    this.heading = lerpAngle(bike.moveYaw, this.trailHeading(bike, 10), 0.3);
    this.pos.copy(this.camera.position);
    this.look.set(bike.pos.x, bike.pos.y + 1.0, bike.pos.z);
    this.fov = this.camera.fov;
    this.air = 0;
    this.trauma = 0;
  }

  addShake(amount) {
    this.trauma = clamp(this.trauma + amount * this.shakeScale, 0, 1);
  }

  update(dt, bike, instant = false) {
    this.time += dt;
    if (this.cut) {
      instant = true;
      this.cut = false;
    }
    this.camera.up.copy(UP);
    switch (this.mode) {
      case 'helmet':
      case 'bar':
        return this.updateOnboard(dt, bike, instant);
      case 'side':
        return this.updateSide(dt, bike, instant);
      case 'tv':
        return this.updateTV(dt, bike, instant);
      default:
        return this.updateChase(dt, bike, instant, this.mode === 'far');
    }
  }

  updateChase(dt, bike, instant, far) {
    const speed = bike.speed;

    // Heading: mostly the bike's travel direction, nudged towards the trail ahead.
    const want = lerpAngle(bike.moveYaw, this.trailHeading(bike, 14), bike.crashed ? 0.6 : 0.3);
    this.heading = instant ? want : lerpAngle(this.heading, want, 1 - Math.exp(-3.5 * dt));
    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);

    this.air = instant ? 0 : damp(this.air, bike.airborne ? 1 : 0, bike.airborne ? 2.5 : 4, dt);
    const k = bike.vehicle?.camera ?? 1; // bigger vehicles: camera further back
    const dist = (4.4 + speed * 0.07 + this.air * 1.4) * k * (far ? 1.9 : 1);
    const height = (1.85 + speed * 0.018 + this.air * 1.1) * Math.sqrt(k) * (far ? 2.6 : 1);

    const t = this._target.set(bike.pos.x - fx * dist, bike.pos.y + height, bike.pos.z - fz * dist);
    if (instant) {
      this.pos.copy(t);
    } else {
      this.pos.x = damp(this.pos.x, t.x, 7, dt);
      this.pos.z = damp(this.pos.z, t.z, 7, dt);
      this.pos.y = damp(this.pos.y, t.y, bike.airborne ? 3 : 5, dt);
    }
    // Never dip into the hillside.
    const ground = this.world.groundHeight(this.pos.x, this.pos.z) + 0.9;
    if (this.pos.y < ground) this.pos.y = ground;

    // Look slightly ahead of the rider.
    const lookAhead = 5 + speed * 0.12;
    t.set(bike.pos.x + fx * lookAhead, bike.pos.y + 0.9 - this.air * 0.4, bike.pos.z + fz * lookAhead);
    if (instant) this.look.copy(t);
    else this.look.lerp(t, 1 - Math.exp(-10 * dt));

    // Shake.
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    const s = this.trauma * this.trauma * 0.28;
    const n = this.time * 37;
    this.camera.position.set(
      this.pos.x + Math.sin(n * 1.3) * s,
      this.pos.y + Math.sin(n * 1.7 + 1) * s,
      this.pos.z + Math.sin(n * 1.1 + 2) * s
    );
    this.camera.lookAt(this.look);
    this.camera.rotateZ(-bike.lean * 0.12);

    // Speed sensation through field of view.
    this.setFov(clamp(62 + speed * 0.5 + this.air * 5, 60, 84) + this.fovBoost, dt, instant);
  }

  setFov(target, dt, instant, rate = 3) {
    this.fov = instant ? target : damp(this.fov, target, rate, dt);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Small shake offset, scaled down for on-board views. */
  shakeOffset(scale, dt) {
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    const s = this.trauma * this.trauma * 0.28 * scale;
    const n = this.time * 37;
    return _v.set(Math.sin(n * 1.3) * s, Math.sin(n * 1.7 + 1) * s, Math.sin(n * 1.1 + 2) * s);
  }

  /**
   * Helmet and bar cams ride along with the vehicle: they turn, flip and
   * lean with it (smoothed a little so suspension chatter isn't sickening).
   */
  updateOnboard(dt, bike, instant) {
    const v = this.view;
    const sq = this.smoothQuat;
    if (instant) sq.copy(v.quat);
    else sq.slerp(v.quat, 1 - Math.exp(-18 * dt));
    const fwd = this._target.set(0, 0, 1).applyQuaternion(sq);
    const camUp = _up.set(0, 1, 0).applyQuaternion(sq);
    const cam = this.camera;
    if (this.mode === 'helmet') {
      cam.position.copy(v.eye).addScaledVector(fwd, 0.16).addScaledVector(camUp, 0.04);
    } else {
      const o = bike.vehicle.barCam;
      cam.position.set(o[0], o[1], o[2]).applyQuaternion(sq).add(bike.pos);
    }
    cam.position.add(this.shakeOffset(0.35, dt));
    cam.up.copy(camUp);
    // Look ahead and slightly down at the trail.
    const look = this.look.copy(cam.position).addScaledVector(fwd, 10).addScaledVector(camUp, this.mode === 'helmet' ? -1.6 : -1.0);
    cam.lookAt(look);
    this.pos.copy(cam.position);
    this.setFov(clamp(74 + bike.speed * 0.35, 74, 90) + this.fovBoost, dt, instant);
  }

  /** Tracks alongside the rider, a little ahead, from the right of the trail. */
  updateSide(dt, bike, instant) {
    const T = this.world.track;
    const i = Math.min(T.count - 1, bike.trackIndex + 2);
    const k = bike.vehicle?.camera ?? 1;
    const t = this._target.set(
      bike.pos.x + T.rightX(i) * 6.5 * k + T.tx[i] * 2.5,
      0,
      bike.pos.z + T.rightZ(i) * 6.5 * k + T.tz[i] * 2.5
    );
    t.y = Math.max(bike.pos.y + 1.6, this.world.groundHeight(t.x, t.z) + 1.2);
    if (instant) this.pos.copy(t);
    else this.pos.lerp(t, 1 - Math.exp(-8 * dt));
    const ground = this.world.groundHeight(this.pos.x, this.pos.z) + 0.9;
    if (this.pos.y < ground) this.pos.y = ground;
    this.camera.position.copy(this.pos).add(this.shakeOffset(0.6, dt));
    this.look.set(bike.pos.x, bike.pos.y + 0.9, bike.pos.z);
    this.camera.lookAt(this.look);
    this.setFov(55 + this.fovBoost, dt, instant);
  }

  /**
   * Broadcast-style trackside cameras: one stands beside the trail ahead of
   * the rider, follows them past, then the view cuts to the next one.
   */
  updateTV(dt, bike, instant) {
    const T = this.world.track;
    const tv = this.tv;
    const per = (m) => Math.round(m / T.ds);
    const passed = bike.trackIndex - tv.i > per(28);
    const tooFar = tv.i - bike.trackIndex > per(130);
    if (tv.i < 0 || passed || tooFar || bike.trackIndex < tv.i - per(200)) {
      // Try a few spots and keep the first one with no trees in the way.
      let tries = 0;
      do {
        const ahead = tries < 6 ? 50 + Math.random() * 25 : 35;
        tv.i = Math.min(T.count - 1, bike.trackIndex + per(ahead));
        tv.side = -tv.side;
        const lat = tries < 6 ? T.halfWidth + 3 + Math.random() * (9 - tries) : T.halfWidth + 1.5;
        const x = T.px[tv.i] + T.rightX(tv.i) * lat * tv.side;
        const z = T.pz[tv.i] + T.rightZ(tv.i) * lat * tv.side;
        tv.pos.set(x, this.world.groundHeight(x, z) + 2.4 + Math.random() * 2.5, z);
      } while (++tries < 8 && !this.clearView(tv.pos, tv.i, per));
      instant = true;
    }
    this.camera.position.copy(tv.pos).add(this.shakeOffset(0.3, dt));
    const target = this._target.set(bike.pos.x, bike.pos.y + 0.8, bike.pos.z);
    if (instant) this.look.copy(target);
    else this.look.lerp(target, 1 - Math.exp(-6 * dt));
    this.camera.lookAt(this.look);
    // Zoom in on far-away riders so they stay a good size on screen.
    const d = tv.pos.distanceTo(target);
    this.setFov(clamp(1700 / Math.max(d, 1), 14, 55), dt, instant, 4);
    this.pos.copy(tv.pos);
  }

  /**
   * True if no tree blocks the view from `from` to the trail around station i
   * (where the rider will be while this camera is on).
   */
  clearView(from, i, per) {
    const T = this.world.track;
    for (const off of [-per(40), -per(20), 0, per(12)]) {
      const k = clamp(i + off, 0, T.count - 1);
      const tx = T.px[k];
      const tz = T.pz[k];
      const ty = this.world.groundHeight(tx, tz) + 1;
      for (let u = 0.08; u < 0.95; u += 0.06) {
        const x = from.x + (tx - from.x) * u;
        const z = from.z + (tz - from.z) * u;
        const y = from.y + (ty - from.y) * u;
        if (this.world.hitObstacle(x, z, 1.6, y)) return false;
      }
    }
    return true;
  }

  /** True if no tree is in the way between two points. */
  clearLine(a, b) {
    for (let u = 0.05; u < 0.92; u += 0.05) {
      const x = a.x + (b.x - a.x) * u;
      const z = a.z + (b.z - a.z) * u;
      const y = a.y + (b.y - a.y) * u;
      if (this.world.hitObstacle(x, z, 1.4, y)) return false;
    }
    return true;
  }

  /**
   * Replay: a spot beside the trail with a clear view of `pos` (where the
   * highlight happens), a little ahead so the rider comes towards the camera.
   */
  replaySpot(pos, yaw) {
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const target = this._target.set(pos.x, pos.y + 0.8, pos.z);
    const spot = new THREE.Vector3();
    const side0 = Math.random() < 0.5 ? 1 : -1;
    for (const d of [9, 12, 7, 15, 5]) {
      for (const side of [side0, -side0]) {
        for (const ahead of [5, 0, 10]) {
          const x = pos.x + fz * d * side + fx * ahead;
          const z = pos.z - fx * d * side + fz * ahead;
          const y = Math.max(this.world.groundHeight(x, z) + 1.4, pos.y + 0.6);
          spot.set(x, y, z);
          if (this.clearLine(spot, target)) return spot;
        }
      }
    }
    return spot.set(pos.x - fx * 8, pos.y + 3, pos.z - fz * 8); // behind, from above
  }

  /** Replay: camera stands at `spot` and watches `target`, zooming to keep it big. */
  replayShot(dt, spot, target, instant) {
    this.camera.position.copy(spot);
    if (instant) this.look.copy(target);
    else this.look.lerp(target, 1 - Math.exp(-8 * dt));
    this.camera.lookAt(this.look);
    const d = spot.distanceTo(target);
    this.setFov(clamp(THREE.MathUtils.radToDeg(2 * Math.atan(3.2 / Math.max(d, 1))), 14, 62), dt, instant, 5);
  }

  /**
   * Replay "Rider" view: a camera that flies along with the rider, a few
   * metres behind and to the side, wherever they go (even off the bike).
   */
  replayFollow(dt, target, yaw, instant) {
    const want = this._target.set(target.x - Math.sin(yaw) * 4.2 + Math.cos(yaw) * 2.2, target.y + 1.6, target.z - Math.cos(yaw) * 4.2 - Math.sin(yaw) * 2.2);
    want.y = Math.max(want.y, this.world.groundHeight(want.x, want.z) + 0.8);
    if (instant) this.followPos = want.clone();
    else this.followPos.lerp(want, 1 - Math.exp(-5 * dt));
    this.camera.position.copy(this.followPos);
    if (instant) this.look.copy(target);
    else this.look.lerp(target, 1 - Math.exp(-10 * dt));
    this.camera.lookAt(this.look);
    this.setFov(55, dt, instant, 4);
  }

  /** Slow cinematic orbit used behind the main menu. */
  orbit(dt, bike) {
    this.orbitAngle += dt * 0.12;
    // The garage (smaller radius) swings round to a side-on view of the bike.
    const garage = this.orbitTarget < 5;
    this.orbitBase = damp(this.orbitBase ?? Math.PI * 0.75, garage ? Math.PI * 0.5 : Math.PI * 0.75, 2, dt);
    this.orbitSwing = damp(this.orbitSwing ?? 0.9, garage ? 0.45 : 0.9, 2, dt);
    const a = bike.yaw + this.orbitBase + Math.sin(this.orbitAngle) * this.orbitSwing;
    this.orbitRadius = damp(this.orbitRadius, this.orbitTarget, 3, dt);
    const r = this.orbitRadius * (bike.vehicle?.camera ?? 1);
    const y = this.world.groundHeight(bike.pos.x + Math.sin(a) * r, bike.pos.z + Math.cos(a) * r);
    this.camera.position.set(bike.pos.x + Math.sin(a) * r, Math.max(y, bike.pos.y) + 1.6, bike.pos.z + Math.cos(a) * r);
    // On portrait screens the garage panel fills the bottom half, so aim
    // lower to lift the bike into the clear top half of the screen.
    this.orbitDrop = damp(this.orbitDrop ?? 0, garage && this.camera.aspect < 1 ? 1.25 : 0, 3, dt);
    this.camera.lookAt(bike.pos.x, bike.pos.y + 1.0 - this.orbitDrop, bike.pos.z);
    this.camera.fov = 50;
    this.camera.updateProjectionMatrix();
    this.fov = 50;
  }
}
