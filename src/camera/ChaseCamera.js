import * as THREE from 'three';
import { clamp, damp, lerpAngle } from '../utils/math.js';

/**
 * Third-person follow camera.
 *  - Sits behind and above the rider, smoothly following.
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
    this._target = new THREE.Vector3();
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

  addShake(amount) {
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  update(dt, bike, instant = false) {
    this.time += dt;
    const speed = bike.speed;

    // Heading: mostly the bike's travel direction, nudged towards the trail ahead.
    const want = lerpAngle(bike.moveYaw, this.trailHeading(bike, 14), bike.crashed ? 0.6 : 0.3);
    this.heading = instant ? want : lerpAngle(this.heading, want, 1 - Math.exp(-3.5 * dt));
    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);

    this.air = instant ? 0 : damp(this.air, bike.airborne ? 1 : 0, bike.airborne ? 2.5 : 4, dt);
    const dist = 4.4 + speed * 0.07 + this.air * 1.4;
    const height = 1.85 + speed * 0.018 + this.air * 1.1;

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
    const fovTarget = clamp(62 + speed * 0.5 + this.air * 5, 60, 84);
    this.fov = instant ? fovTarget : damp(this.fov, fovTarget, 3, dt);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Slow cinematic orbit used behind the main menu. */
  orbit(dt, bike) {
    this.orbitAngle += dt * 0.12;
    const a = bike.yaw + Math.PI * 0.75 + Math.sin(this.orbitAngle) * 0.9;
    const r = 6.2;
    const y = this.world.groundHeight(bike.pos.x + Math.sin(a) * r, bike.pos.z + Math.cos(a) * r);
    this.camera.position.set(bike.pos.x + Math.sin(a) * r, Math.max(y, bike.pos.y) + 1.6, bike.pos.z + Math.cos(a) * r);
    this.camera.lookAt(bike.pos.x, bike.pos.y + 1.0, bike.pos.z);
    this.camera.fov = 50;
    this.camera.updateProjectionMatrix();
    this.fov = 50;
  }
}
