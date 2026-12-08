import * as THREE from 'three';
import { clamp, smoothstep } from '../utils/math.js';

/**
 * Mountain streams.
 *
 * Every trail gets a few creeks winding down the hillside into the lake.
 * Some cross the trail – fords you have to ride through (the trail dips into
 * the water) – and others run alongside it. Circuits get a creek running
 * past outside the track.
 *
 * A stream is a line of points with, at each point, a bed height and a
 * half-width. Its bed always runs downhill (it is cut into the ground where
 * needed, making a little gully), and `carve()` digs the channel into the
 * terrain. The water is a ribbon at bed + DEPTH.
 */
const STEP = 3; // metres between stream points
const DEPTH = 0.5; // water depth in the channel
const CHANNEL = 0.9; // channel cut below the surrounding ground
const FORD_DEPTH = 0.3; // water over the trail at a ford
const BIN = 16;

export class Streams {
  /**
   * @param {object} o
   *   track, ground (x, z) → natural height before streams, rng, lake (lakeShape),
   *   circuit (bool), frozen (winter), finishIndex
   */
  constructor({ track, ground, rng, lake, circuit, frozen, finishIndex }) {
    this.track = track;
    this.frozen = frozen;
    // The ground as the terrain will have it: blended into the trail's height
    // near the trail (just like Terrain does).
    const near = { i: 0, dist: 0, lat: 0 };
    const reach = track.halfWidth + 16;
    this.ground = (x, z) => {
      const h = ground(x, z);
      if (!track.nearest(x, z, reach, near)) return h;
      const th = track.height[near.i];
      return th + (h - th) * smoothstep(track.halfWidth + 0.4, reach, near.dist);
    };
    this.list = [];
    this.fords = []; // { i: station, level }
    this.lakeLevel = ground(lake.x, lake.z) + 10;

    if (circuit) this.planCircuit(track, rng);
    else this.planTrail(track, rng, lake, finishIndex);

    // Fords first lower the trail, then every stream gets its bed.
    for (const s of this.list) this.buildBed(s, this.ground);
    this.buildHash();
  }

  // ------------------------------------------------------------------ planning
  //
  // Streams follow the lie of the land: from a starting point they run
  // downhill (gradient descent, with a little meander) until they reach the
  // lake or the edge of the world, and uphill back to a spring. Ford streams
  // are grown from a chosen spot on the trail; side streams from a spot
  // beside it. A stream is cut short wherever it would come near the trail
  // again, so the only places it meets the trail are its fords.

  planTrail(track, rng, lake, finishIndex) {
    const hw = track.halfWidth;
    const wantFords = track.length > 1600 ? 3 : 2;
    const fordStations = [];
    const lo = Math.round(120 / track.ds);
    const hi = finishIndex - Math.round(130 / track.ds);
    for (let tries = 0; tries < 360 && fordStations.length < wantFords && hi > lo; tries++) {
      // Be pickier at first; relax if this hillside has few good spots.
      const tol = tries < 160 ? 0 : tries < 260 ? 0.6 : 1.2;
      const i = lo + Math.floor(rng() * (hi - lo));
      if (!fordStations.every((f) => Math.abs(f - i) * track.ds > 180)) continue;
      if (Math.abs(track.curv[i]) > 0.02 || !this.levelGround(track, i, tol)) continue;
      // Leave the trail sideways, on the side where the ground falls away.
      const rx = track.rightX(i);
      const rz = track.rightZ(i);
      const side = this.ground(track.px[i] + rx * 15, track.pz[i] + rz * 15) < this.ground(track.px[i] - rx * 15, track.pz[i] - rz * 15) ? 1 : -1;
      const x0 = track.px[i];
      const z0 = track.pz[i];
      const down = this.flow(x0, z0, rx * side, rz * side, -1, 900, rng, track, hw + 7, [x0, z0]);
      const up = this.flow(x0, z0, -rx * side, -rz * side, 1, 380, rng, track, hw + 7, [x0, z0], down.pts);
      if (down.pts.length * STEP < 45 || up.pts.length * STEP < 45) continue;
      const line = [...up.pts.reverse(), [x0, z0], ...down.pts];
      this.list.push({ line, w: 1.2 + rng() * 0.5, fords: [{ i }], mouth: down.lake, join: down.join });
      fordStations.push(i);
    }
    // Streams beside the trail (never touching it).
    let side = 0;
    for (let tries = 0; tries < 60 && side < 2; tries++) {
      const i = Math.floor(rng() * track.count);
      const lat = (rng() < 0.5 ? -1 : 1) * (hw + 30 + rng() * 60);
      const x0 = track.px[i] + track.rightX(i) * lat;
      const z0 = track.pz[i] + track.rightZ(i) * lat;
      if (this.meets(x0, z0, 60)) continue;
      const down = this.flow(x0, z0, 0, 0, -1, 900, rng, track, hw + 14, null);
      const up = this.flow(x0, z0, 0, 0, 1, 400, rng, track, hw + 14, null, down.pts);
      if ((down.pts.length + up.pts.length) * STEP < 200) continue;
      this.list.push({ line: [...up.pts.reverse(), [x0, z0], ...down.pts], w: 1 + rng() * 0.6, fords: [], mouth: down.lake, join: down.join });
      side++;
    }
  }

  planCircuit(track, rng) {
    for (let tries = 0; tries < 40 && this.list.length < 2; tries++) {
      const i = Math.floor(rng() * track.count);
      const lat = (rng() < 0.5 ? -1 : 1) * (track.halfWidth + 45 + rng() * 50);
      const x0 = track.px[i] + track.rightX(i) * lat;
      const z0 = track.pz[i] + track.rightZ(i) * lat;
      const down = this.flow(x0, z0, 0, 0, -1, 900, rng, track, 40, null);
      const up = this.flow(x0, z0, 0, 0, 1, 400, rng, track, 40, null, down.pts);
      if ((down.pts.length + up.pts.length) * STEP < 200) continue;
      this.list.push({ line: [...up.pts.reverse(), [x0, z0], ...down.pts], w: 1.8, fords: [], mouth: down.lake, join: down.join });
    }
  }

  /**
   * Walks downhill (dir -1) or uphill (dir +1) from (x, z), starting off along
   * (ix, iz) if given. Stops at the lake, the edge of the world, a flat spot,
   * or within `clear` of the trail (except near `ford`).
   */
  flow(x, z, ix, iz, dir, maxLen, rng, track, clear, ford, mine = []) {
    const pts = [];
    const near = { i: 0, dist: 0, lat: 0 };
    const phase = rng() * 10;
    const lambda = 60 + rng() * 60;
    let hx = ix;
    let hz = iz;
    let lake = false;
    let join = null;
    let flat = 0;
    for (let s = STEP; s < maxLen; s += STEP) {
      const e = 2;
      const gx = (this.ground(x + e, z) - this.ground(x - e, z)) / (2 * e);
      const gz = (this.ground(x, z + e) - this.ground(x, z - e)) / (2 * e);
      const g = Math.hypot(gx, gz);
      if (g < 0.01) {
        if (++flat > 6) break;
      } else flat = 0;
      // Follow the slope, keeping some momentum, with a gentle meander.
      let dx = dir * gx / (g || 1);
      let dz = dir * gz / (g || 1);
      const hold = s < 24 && (ix || iz) ? 0.9 : 0.6;
      dx = hx * hold + dx * (1 - hold);
      dz = hz * hold + dz * (1 - hold);
      const wob = Math.sin(s / lambda + phase) * 0.35;
      const c = Math.cos(wob);
      const sn = Math.sin(wob);
      [dx, dz] = [dx * c - dz * sn, dx * sn + dz * c];
      const l = Math.hypot(dx, dz) || 1;
      hx = dx / l;
      hz = dz / l;
      x += hx * STEP;
      z += hz * STEP;
      // Inside the world (the detailed terrain reaches ~120 m from the trail).
      if (!track.nearest(x, z, 105, near)) break;
      if (near.dist < clear && !(ford && (x - ford[0]) ** 2 + (z - ford[1]) ** 2 < 16 * 16)) {
        // Back off so the stream ends well clear of the trail.
        pts.splice(Math.max(0, pts.length - 4));
        break;
      }
      // Never loop back across itself.
      const loops = (L, from, to) => {
        for (let q = from; q < to; q++) if ((L[q][0] - x) ** 2 + (L[q][1] - z) ** 2 < 64) return true;
        return false;
      };
      if (loops(pts, 0, pts.length - 6) || (pts.length > 4 && loops(mine, 6, mine.length))) break;
      // Running into another stream: downhill it joins it, uphill it stops short.
      const other = this.meets(x, z, 7);
      if (other) {
        if (dir < 0) {
          pts.push(other.line[other.k]);
          join = other;
        } else pts.splice(Math.max(0, pts.length - 3));
        break;
      }
      pts.push([x, z]);
      if (dir < 0 && this.ground(x, z) < this.lakeLevel + 0.3) {
        lake = true;
        break;
      }
    }
    return { pts, lake: lake || !!join, join };
  }

  /** An existing stream within r of (x, z): { s, line, k } or null. */
  meets(x, z, r) {
    for (const s of this.list) {
      const L = s.line;
      for (let k = 0; k < L.length; k++) {
        if ((L[k][0] - x) ** 2 + (L[k][1] - z) ** 2 < r * r) return { s, line: L, k };
      }
    }
    return null;
  }

  /** Is the trail at ground level around station i (not in a cutting or on a bank)? */
  levelGround(track, i, tol = 0) {
    // The ground must fall across the trail – higher on one side, lower on
    // the other – so water can run over it, and not be in a deep cutting.
    const r = Math.round(12 / track.ds);
    for (let j = i - r; j <= i + r; j += Math.max(1, Math.round(r / 2))) {
      const at = (lat) => this.ground(track.px[j] + track.rightX(j) * lat, track.pz[j] + track.rightZ(j) * lat) - track.height[j];
      const a = at(-14);
      const b = at(14);
      const hi = Math.max(a, b);
      const lo = Math.min(a, b);
      if (hi < -0.2 - tol || lo > 0.2 + tol || hi > 3 + tol || lo < -3 - tol) return false;
    }
    return true;
  }

  // ------------------------------------------------------------------ beds and fords

  buildBed(s, ground) {
    const n = s.line.length;
    const T = this.track;
    s.x = new Float32Array(n);
    s.z = new Float32Array(n);
    s.half = new Float32Array(n);
    s.bed = new Float32Array(n);
    const near = { i: 0, dist: 0, lat: 0 };
    // Ford points: the stream point closest to each crossing.
    const fordAt = new Map();
    for (const f of s.fords) {
      let best = 0;
      let bd = Infinity;
      for (let k = 0; k < n; k++) {
        const d = (s.line[k][0] - T.px[f.i]) ** 2 + (s.line[k][1] - T.pz[f.i]) ** 2;
        if (d < bd) {
          bd = d;
          best = k;
        }
      }
      f.k = best;
      fordAt.set(best, f);
    }
    let bed = Infinity;
    for (let k = 0; k < n; k++) {
      const [x, z] = s.line[k];
      s.x[k] = x;
      s.z[k] = z;
      // Wider and shallower at fords, so the water spreads across the trail.
      let wide = 0;
      let fordHalf = s.w;
      for (const f of s.fords) {
        const u = 1 - smoothstep(1, 5, Math.abs(k - f.k));
        if (u > wide) {
          wide = u;
          fordHalf = 3.6; // a shallow splash across the trail
        }
      }
      // A trickle at the spring (and where it soaks away), full width between.
      const taper = Math.max(0.3, smoothstep(0, 10, k) * (s.mouth ? 1 : smoothstep(0, 10, n - 1 - k)));
      s.half[k] = s.w * taper + wide * (fordHalf - s.w * taper);
      let ground0 = ground(x, z);
      if (T.nearest(x, z, T.halfWidth + 2, near)) ground0 = Math.min(ground0, T.height[near.i]);
      // Run smoothly down into a ford rather than dropping in at the last moment.
      for (const f of s.fords) {
        const gap = Math.abs(k - f.k) * STEP;
        if (gap < 30) ground0 = Math.min(ground0, T.height[f.i] + 0.25 + gap * 0.12);
      }
      bed = Math.min(bed - 0.004 * STEP, ground0 - CHANNEL);
      // At a ford the trail dips into the water (the bed may not sit far below it).
      const f = fordAt.get(k);
      if (f) bed = Math.max(bed, ground0 - CHANNEL - 0.3);
      s.bed[k] = bed;
      if (f) this.dipTrail(f.i, bed + DEPTH - FORD_DEPTH);
    }
    // The water lies level across each ford.
    for (const f of s.fords) {
      const b = s.bed[f.k];
      for (let k = Math.max(0, f.k - 3); k <= Math.min(n - 1, f.k + 3); k++) s.bed[k] = b;
    }
    // A tributary runs down to meet the stream it joins.
    if (s.join) {
      const jb = s.join.s.bed[s.join.k];
      for (let k = Math.max(0, n - 8); k < n; k++) s.bed[k] = Math.min(s.bed[k], jb + (n - 1 - k) * 0.12);
    }
    s.n = n;
  }

  /** Lowers the trail around station i so its centre is at `level`. */
  dipTrail(i, level) {
    const T = this.track;
    // A flat-bottomed dip: level through the water, easing in and out.
    const flat = Math.round(5 / T.ds);
    const ease = Math.round((10 + clamp(T.height[i] - level, 0, 2) * 5) / T.ds);
    const reach = flat + ease;
    const lo = Math.max(0, i - reach);
    const hi = Math.min(T.count - 1, i + reach);
    const before = Array.from({ length: hi - lo + 1 }, (_, n) => T.height[lo + n]);
    for (let k = lo; k <= hi; k++) {
      const u = clamp((Math.abs(k - i) - flat) / ease, 0, 1);
      const w = 0.5 + 0.5 * Math.cos(Math.PI * u);
      const h = before[k - lo];
      T.height[k] = Math.min(h, h + (level - h) * w);
    }
    this.fords.push({ i, level: level + FORD_DEPTH });
  }

  buildHash() {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const s of this.list) {
      for (let k = 0; k < s.n; k++) {
        minX = Math.min(minX, s.x[k]); maxX = Math.max(maxX, s.x[k]);
        minZ = Math.min(minZ, s.z[k]); maxZ = Math.max(maxZ, s.z[k]);
      }
    }
    this.hx0 = minX - 40;
    this.hz0 = minZ - 40;
    this.hnx = Math.max(1, Math.ceil((maxX - minX + 80) / BIN) + 1);
    this.hnz = Math.max(1, Math.ceil((maxZ - minZ + 80) / BIN) + 1);
    this.bins = new Map();
    this.list.forEach((s, si) => {
      for (let k = 0; k < s.n; k++) {
        const key = Math.floor((s.x[k] - this.hx0) / BIN) + Math.floor((s.z[k] - this.hz0) / BIN) * this.hnx;
        let b = this.bins.get(key);
        if (!b) this.bins.set(key, (b = []));
        b.push(si, k);
      }
    });
  }

  /** Nearest stream point within `radius`: fills out { s, k, d } and returns true. */
  nearest(x, z, radius, out) {
    if (!this.list.length) return false;
    const bx0 = Math.floor((x - radius - this.hx0) / BIN);
    const bx1 = Math.floor((x + radius - this.hx0) / BIN);
    const bz0 = Math.floor((z - radius - this.hz0) / BIN);
    const bz1 = Math.floor((z + radius - this.hz0) / BIN);
    let best = radius * radius;
    let found = false;
    for (let bz = bz0; bz <= bz1; bz++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        if (bx < 0 || bz < 0 || bx >= this.hnx) continue;
        const b = this.bins.get(bx + bz * this.hnx);
        if (!b) continue;
        for (let q = 0; q < b.length; q += 2) {
          const s = this.list[b[q]];
          const k = b[q + 1];
          const d2 = (x - s.x[k]) ** 2 + (z - s.z[k]) ** 2;
          if (d2 < best) {
            best = d2;
            out.s = s;
            out.k = k;
            found = true;
          }
        }
      }
    }
    if (found) out.d = Math.sqrt(best);
    return found;
  }

  /** Terrain height `h` at (x, z) with the stream channels dug in. */
  carve(h, x, z) {
    const q = this._q ?? (this._q = { s: null, k: 0, d: 0 });
    if (!this.nearest(x, z, 26, q)) return h;
    const w = q.s.half[q.k];
    const bank = q.s.bed[q.k] + (DEPTH + 0.9) * smoothstep(w * 0.45, w + 1.4, q.d) + Math.max(0, q.d - w - 1.4) * 0.7;
    return Math.min(h, bank);
  }

  /** Water surface height at (x, z), or null if not in a stream. */
  waterAt(x, z) {
    const q = this._w ?? (this._w = { s: null, k: 0, d: 0 });
    if (!this.nearest(x, z, 12, q)) return null;
    if (q.d > q.s.half[q.k] + 0.3) return null;
    return q.s.bed[q.k] + DEPTH;
  }

  /** True if (x, z) is in or right beside a stream (no trees or rocks there). */
  wet(x, z, margin = 1.5) {
    const q = this._v ?? (this._v = { s: null, k: 0, d: 0 });
    return this.nearest(x, z, 14, q) && q.d < q.s.half[q.k] + margin;
  }

  // ------------------------------------------------------------------ water meshes

  buildMesh(terrain) {
    const group = new THREE.Group();
    group.name = 'streams';
    this.texture = rippleTexture();
    const mat = new THREE.MeshStandardMaterial({
      color: this.frozen ? '#e4f1f8' : '#2b88b8',
      emissive: this.frozen ? '#000000' : '#0d3a52',
      emissiveIntensity: 0.6,
      map: this.texture,
      roughness: this.frozen ? 0.35 : 0.06,
      metalness: 0.05,
      transparent: true,
      opacity: this.frozen ? 0.97 : 0.9,
      vertexColors: true,
      depthWrite: true,
    });
    this.material = mat;
    const K = 6;
    for (const s of this.list) {
      for (let a = 0; a < s.n - 1; a += 60) {
        const b = Math.min(s.n - 1, a + 60);
        const pos = [];
        const uv = [];
        const col = [];
        const idx = [];
        for (let k = a; k <= b; k++) {
          const k0 = Math.max(0, k - 1);
          const k1 = Math.min(s.n - 1, k + 1);
          let dx = s.x[k1] - s.x[k0];
          let dz = s.z[k1] - s.z[k0];
          const l = Math.hypot(dx, dz) || 1;
          dx /= l;
          dz /= l;
          const level = s.bed[k] + DEPTH;
          for (let j = 0; j <= K; j++) {
            const lat = (j / K - 0.5) * 2 * (s.half[k] + 0.4);
            const x = s.x[k] - dz * lat;
            const z = s.z[k] + dx * lat;
            pos.push(x, level, z);
            uv.push(j / K, (k * STEP) / 6);
            // Foamy, paler edges.
            const e = Math.abs(j / K - 0.5) * 2;
            const foam = smoothstep(0.55, 1, e) * 0.35;
            col.push(1 + foam, 1 + foam, 1 + foam);
          }
        }
        for (let r = 0; r < b - a; r++) {
          for (let j = 0; j < K; j++) {
            const v0 = r * (K + 1) + j;
            idx.push(v0, v0 + 1, v0 + K + 1, v0 + 1, v0 + K + 2, v0 + K + 1); // facing up
          }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, mat);
        mesh.renderOrder = 10; // after the (transparent-edged) trail surface
        mesh.receiveShadow = true;
        group.add(mesh);
      }
    }
    this.group = group;
    return group;
  }

  /** The water flows (the ripple texture scrolls downstream). */
  update(dt) {
    if (this.texture && !this.frozen) this.texture.offset.y -= dt * 0.35;
  }
}

/** Evenly spaced points (STEP metres) along a polyline. */
function resample(pts) {
  const out = [pts[0]];
  let carry = 0;
  for (let k = 1; k < pts.length; k++) {
    const [ax, az] = pts[k - 1];
    const [bx, bz] = pts[k];
    const len = Math.hypot(bx - ax, bz - az);
    let t = STEP - carry;
    while (t <= len) {
      out.push([ax + ((bx - ax) * t) / len, az + ((bz - az) * t) / len]);
      t += STEP;
    }
    carry = len - (t - STEP);
  }
  return out;
}


/** Soft light/dark streaks for flowing water. */
function rippleTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#e6f2f6';
  g.fillRect(0, 0, 128, 128);
  for (let n = 0; n < 220; n++) {
    const x = Math.random() * 128;
    const y = Math.random() * 128;
    const l = 6 + Math.random() * 18;
    g.strokeStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.9)' : 'rgba(40,90,120,0.45)';
    g.lineWidth = 1 + Math.random() * 1.5;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + (Math.random() - 0.5) * 6, y + l / 2, x + (Math.random() - 0.5) * 4, y + l);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
