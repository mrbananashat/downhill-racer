import * as THREE from 'three';
import { clamp, smoothstep, wrapAngle } from '../utils/math.js';

/**
 * The trail centre-line. It is sampled every ~1 m into "stations".
 * Each station stores position, direction, height and banking, so terrain,
 * the dirt surface, physics and the camera can all share the same data.
 *
 * Coordinate convention: the trail runs downhill towards -Z.
 */
export class Track {
  /**
   * Either generated (a meandering descent from rng/length/wander), or a
   * fixed `circuit` from circuitControlPoints(): { points (y = elevation), lap, before }.
   */
  constructor({ rng, length, halfWidth, wander: twist = 1, berm = 1, circuit = null }) {
    this.halfWidth = halfWidth;
    this.berm = berm;

    // 1. Control points: a meandering line heading down the mountain.
    let ctrl = [];
    if (circuit) {
      ctrl = circuit.points;
    } else {
      const spacing = 55;
      const count = Math.ceil(length / spacing) + 1;
      const phaseA = rng() * 10;
      const phaseB = rng() * 10;
      for (let k = 0; k < count; k++) {
        const ease = smoothstep(1.5, 4.5, k); // keep the start straight
        const wander =
          Math.sin(k * 0.62 + phaseA) * 34 +
          Math.sin(k * 0.27 + phaseB) * 46 +
          (rng() - 0.5) * 20;
        ctrl.push(new THREE.Vector3(wander * ease * twist, 0, -k * spacing));
      }
    }

    // 2. Smooth curve through them, sampled at even ~1 m spacing.
    const curve = new THREE.CatmullRomCurve3(ctrl, false, 'centripetal');
    curve.arcLengthDivisions = 4000;
    const total = curve.getLength();
    const divisions = Math.round(total);
    const pts = curve.getSpacedPoints(divisions);
    const n = pts.length;

    this.count = n;
    this.ds = total / divisions; // metres between stations
    this.length = total;
    this.px = new Float32Array(n);
    this.pz = new Float32Array(n);
    this.tx = new Float32Array(n); // unit tangent (direction of travel)
    this.tz = new Float32Array(n);
    this.yaw = new Float32Array(n); // heading angle of the tangent
    this.curv = new Float32Array(n); // signed curvature (rad per metre)
    this.height = new Float32Array(n);
    this.bank = new Float32Array(n); // cross-slope used for bermed corners

    for (let i = 0; i < n; i++) {
      this.px[i] = pts[i].x;
      this.pz[i] = pts[i].z;
    }
    if (circuit) {
      // Elevation comes with the circuit; the start/finish line is `before` metres in.
      this.circuitHeight = Float32Array.from(pts, (p) => p.y);
      this.startLine = Math.round(circuit.before / this.ds);
      this.lapEnd = this.startLine + Math.round(circuit.lap / this.ds);
    }
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1);
      const b = Math.min(n - 1, i + 1);
      let dx = this.px[b] - this.px[a];
      let dz = this.pz[b] - this.pz[a];
      const len = Math.hypot(dx, dz) || 1;
      dx /= len; dz /= len;
      this.tx[i] = dx;
      this.tz[i] = dz;
      this.yaw[i] = Math.atan2(dx, dz);
    }
    const rawCurv = new Float32Array(n);
    for (let i = 1; i < n - 1; i++) {
      rawCurv[i] = wrapAngle(this.yaw[i + 1] - this.yaw[i - 1]) / (2 * this.ds);
    }
    this.curv = smooth(rawCurv, 8);

    // 3. A 2D grid of bins for fast "nearest station" lookups (works for
    //    trails running any direction, including circuits).
    this.binSize = 16;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
      minX = Math.min(minX, this.px[i]); maxX = Math.max(maxX, this.px[i]);
      minZ = Math.min(minZ, this.pz[i]); maxZ = Math.max(maxZ, this.pz[i]);
    }
    this.binX0 = minX;
    this.binZ0 = minZ;
    this.binNx = Math.ceil((maxX - minX) / this.binSize) + 1;
    this.binNz = Math.ceil((maxZ - minZ) / this.binSize) + 1;
    this.bins = Array.from({ length: this.binNx * this.binNz }, () => []);
    for (let i = 0; i < n; i++) {
      const bx = Math.floor((this.px[i] - minX) / this.binSize);
      const bz = Math.floor((this.pz[i] - minZ) / this.binSize);
      this.bins[bz * this.binNx + bx].push(i);
    }
  }

  /**
   * Builds the trail's height profile so it follows the natural terrain,
   * but smoothed and always rideable (never climbs much, never a cliff).
   */
  computeProfile(naturalHeight) {
    const n = this.count;
    const ds = this.ds;
    if (this.circuitHeight) {
      // Circuits: the surveyed hills, and only a gentle camber in the corners.
      this.height = smooth(this.circuitHeight, 4);
      const b = this.berm;
      for (let i = 0; i < n; i++) this.bank[i] = clamp(this.curv[i] * 4 * b, -0.06 * b, 0.06 * b);
      return;
    }
    let h = new Float32Array(n);
    for (let i = 0; i < n; i++) h[i] = naturalHeight(this.px[i], this.pz[i]);
    h = smooth(smooth(h, 30), 30);

    // Limit gradients: at most ~34% down, ~1% up.
    for (let i = 1; i < n; i++) {
      h[i] = clamp(h[i], h[i - 1] - 0.34 * ds, h[i - 1] + 0.01 * ds);
    }
    h = smooth(h, 5);

    // Gentle rollers in some sections so the suspension has work to do.
    for (let i = 0; i < n; i++) {
      const s = i * ds;
      const mask = smoothstep(0.3, 0.75, Math.sin(s / 90 + 1.7)) * smoothstep(40, 90, s);
      h[i] += Math.sin((s * Math.PI * 2) / 14) * 0.15 * mask;
    }
    this.height = h;

    // Bermed corners: the outside of a bend is raised (motocross tracks more).
    const b = this.berm;
    for (let i = 0; i < n; i++) this.bank[i] = clamp(this.curv[i] * 12 * b, -0.22 * b, 0.22 * b);
  }

  /** Trail surface height at a station `i`, `lat` metres right of centre. */
  surfaceHeight(i, lat) {
    return this.height[i] + this.bank[i] * lat;
  }

  /** Right-hand direction at station i (x, z). */
  rightX(i) { return -this.tz[i]; }
  rightZ(i) { return this.tx[i]; }

  /**
   * Nearest station to (x, z) within `radius` metres, using the Z bins.
   * Fills `out` with { i, dist, lat } and returns true, or false if none.
   */
  nearest(x, z, radius, out) {
    const S = this.binSize;
    const bx0 = Math.max(0, Math.floor((x - radius - this.binX0) / S));
    const bx1 = Math.min(this.binNx - 1, Math.floor((x + radius - this.binX0) / S));
    const bz0 = Math.max(0, Math.floor((z - radius - this.binZ0) / S));
    const bz1 = Math.min(this.binNz - 1, Math.floor((z + radius - this.binZ0) / S));
    let best = -1;
    let bestD2 = radius * radius;
    for (let bz = bz0; bz <= bz1; bz++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        const bin = this.bins[bz * this.binNx + bx];
        for (let k = 0; k < bin.length; k++) {
          const i = bin[k];
          const dx = x - this.px[i];
          const dz = z - this.pz[i];
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD2) { bestD2 = d2; best = i; }
        }
      }
    }
    if (best < 0) return false;
    this.fill(best, x, z, out);
    return true;
  }

  /** Nearest station searching only around a previous index (cheap, for the rider). */
  nearestLocal(x, z, hint, window, out) {
    const a = Math.max(0, hint - window);
    const b = Math.min(this.count - 1, hint + window);
    let best = a;
    let bestD2 = Infinity;
    for (let i = a; i <= b; i++) {
      const dx = x - this.px[i];
      const dz = z - this.pz[i];
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; best = i; }
    }
    this.fill(best, x, z, out);
    return out;
  }

  fill(i, x, z, out) {
    const dx = x - this.px[i];
    const dz = z - this.pz[i];
    out.i = i;
    out.dist = Math.hypot(dx, dz);
    out.lat = dx * this.rightX(i) + dz * this.rightZ(i);
  }
}

/** Box-filter smoothing of a Float32Array (radius in samples). */
function smooth(arr, r) {
  const n = arr.length;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + arr[i];
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - r);
    const b = Math.min(n - 1, i + r);
    out[i] = (prefix[b + 1] - prefix[a]) / (b - a + 1);
  }
  return out;
}
