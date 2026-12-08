import * as THREE from 'three';

/**
 * Instant replay.
 *
 * While you ride, the recorder stores a snapshot of every rider (you and any
 * rivals) each frame: position, angles, suspension, trick poses… everything
 * the 3D models need. It also remembers the run's highlights: your best
 * trick (from take-off to landing) and your biggest wipeout.
 *
 * To play back, a "proxy" object with the same fields as a BikeController is
 * filled in from the snapshots (blending between frames, so slow motion is
 * smooth) and handed to the models and the camera as if it were the real bike.
 */

// The bike fields copied into each snapshot, in order.
const FIELDS = [
  'yaw', 'moveYaw', 'pitch', 'lean', 'roll', 'barrel', 'whip', 'superman', 'noHander', 'canCan',
  'steer', 'slip', 'speed', 'vy', 'landingCrouch', 'trackIndex', 'airTime', 'wheelieLift',
];
const FLAGS = ['airborne', 'braking', 'pedalling', 'drifting', 'crashed'];
// pos (3) + suspension (2) + fields + flags
export const SIZE = 5 + FIELDS.length + FLAGS.length;
// Angles must be blended the short way round.
const ANGLES = new Set(['yaw', 'moveYaw']);

const MAX_SECONDS = 600; // stop recording after 10 minutes (memory)

/** Writes bike b's state into f starting at offset o (SIZE numbers). */
export function writeBike(f, o, b) {
  f[o++] = b.pos.x;
  f[o++] = b.pos.y;
  f[o++] = b.pos.z;
  f[o++] = b.suspension.front;
  f[o++] = b.suspension.rear;
  for (const key of FIELDS) f[o++] = b[key];
  for (const key of FLAGS) f[o++] = b[key] ? 1 : 0;
}

/** Fills proxy p with the state blended between fa and fb (u = 0…1) at offset o. */
export function readBike(fa, fb, u, o, p) {
  const lerp = () => {
    const v = fa[o] + (fb[o] - fa[o]) * u;
    o++;
    return v;
  };
  p.pos.set(lerp(), lerp(), lerp());
  p.suspension.front = lerp();
  p.suspension.rear = lerp();
  for (const key of FIELDS) {
    if (ANGLES.has(key)) {
      let d = fb[o] - fa[o];
      d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
      p[key] = fa[o] + d * u;
      o++;
    } else p[key] = lerp();
  }
  p.trackIndex = Math.round(p.trackIndex);
  for (const key of FLAGS) p[key] = (u < 0.5 ? fa[o++] : fb[o++]) > 0.5;
}

export class Recorder {
  constructor() {
    this.reset([]);
  }

  /** Starts a new recording of these bikes (BikeControllers). */
  reset(bikes) {
    this.bikes = bikes;
    this.times = [];
    this.frames = [];
    this.time = 0;
    this.bestTrick = null; // { name, points, t0, t1 }
    this.wipeout = null; // { kind: 'crash' | 'fans', name, t, size }
    this.takeoff = null;
    this.finishAt = null;
    this.takedownAt = null;
  }

  /** Stores one frame. */
  record(dt) {
    this.time += dt;
    if (this.time > MAX_SECONDS) return;
    const f = new Float32Array(SIZE * this.bikes.length);
    this.bikes.forEach((b, k) => writeBike(f, k * SIZE, b));
    this.times.push(this.time);
    this.frames.push(f);
  }

  // --- Highlights -----------------------------------------------------------------

  takeOff() {
    this.takeoff = this.time;
  }

  /** A trick was scored: keep it if it's the best so far. */
  trick(result) {
    if (this.takeoff == null) return;
    if (!this.bestTrick || result.points > this.bestTrick.points) {
      this.bestTrick = { name: result.name, points: result.points, t0: this.takeoff, t1: this.time };
    }
  }

  /** A crash ends with a bang; knocking over fans scores by how many went down. */
  crash(reason) {
    if (!this.wipeout || this.wipeout.size < 10) this.wipeout = { kind: 'crash', name: reason, t: this.time, size: 10 };
  }

  /** You knocked another rider off. */
  takedown(name) {
    this.takedownAt = { t: this.time, name };
  }

  finish() {
    this.finishAt = this.time;
  }

  fans(count) {
    if (!this.wipeout || count > this.wipeout.size) this.wipeout = { kind: 'fans', name: count > 1 ? `${count} fans down` : 'Fan down', t: this.time, size: count };
  }

  /**
   * Which clips this run has. Each: { id, label, start, end, slow: [from, to], title }.
   */
  clips() {
    const out = [];
    const end = this.time;
    // Short lead-in, then the moment in slow motion (at most ~1.2 s of run time,
    // so even big jumps don't drag on), then a quick follow-through.
    const clip = (id, label, title, t0, t1, before, after) => {
      const mid = (t0 + t1) / 2;
      const half = Math.min(0.6, (t1 - t0) / 2 + 0.15);
      out.push({ id, label, title, start: Math.max(0, t0 - before), end: Math.min(end, t1 + after), slow: [mid - half, mid + half] });
    };
    if (this.bestTrick) {
      const t = this.bestTrick;
      clip('trick', 'Best trick', t.name, t.t0, t.t1, 0.7, 0.8);
    }
    if (this.wipeout) {
      const w = this.wipeout;
      clip('wipeout', 'Wipeout', w.name, w.t, w.t + 0.6, 1.0, 1.4);
    }
    if (this.takedownAt) {
      const { t, name } = this.takedownAt;
      clip('takedown', 'Takedown', `${name} is off!`, t, t + 0.4, 1.0, 1.4);
    }
    if (this.finishAt != null) {
      const t = this.finishAt;
      clip('finish', 'Finish', 'Across the line', t - 0.3, t + 0.3, 1.5, 1.0);
    }
    return out;
  }

  /**
   * Fills `proxies` (one per recorded bike) with the state at time t,
   * blending between the two nearest frames.
   */
  sample(t, proxies) {
    const times = this.times;
    if (!times.length) return;
    // Binary search for the frame at or after t.
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    const b = lo;
    const a = Math.max(0, b - 1);
    const span = times[b] - times[a];
    const u = span > 0 ? THREE.MathUtils.clamp((t - times[a]) / span, 0, 1) : 1;
    const fa = this.frames[a];
    const fb = this.frames[b];
    proxies.forEach((p, k) => readBike(fa, fb, u, k * SIZE, p));
  }
}

/** An object that looks enough like a BikeController for models and cameras. */
export function makeProxy(bike) {
  return {
    pos: new THREE.Vector3(),
    suspension: { front: 0, rear: 0 },
    vehicle: bike.vehicle,
    grip: bike.grip,
  };
}
