import * as THREE from 'three';
import { smoothstep, wrapAngle } from '../utils/math.js';

/**
 * Kicker sizes. Each jump on a trail gets one of these (then the trail's
 * jumpScale on top). Bigger kickers are longer, taller and steeper at the lip,
 * so they throw you higher and give more time for tricks.
 *   weight – share of kickers with this size
 *   gap    – extra run-out (metres) left after this size before the next kicker
 *   color  – flag colour, like ski-run grades
 */
export const JUMP_SIZES = [
  { id: 'S', name: 'Small', length: 5.0, height: 0.9, width: 3.8, weight: 0.3, gap: 0, color: '#36c46b' },
  { id: 'M', name: 'Medium', length: 6.5, height: 1.45, width: 4.0, weight: 0.34, gap: 10, color: '#2f86ff' },
  { id: 'L', name: 'Large', length: 8.0, height: 2.1, width: 4.3, weight: 0.24, gap: 25, color: '#ff8a1f' },
  { id: 'XL', name: 'Mega', length: 10.5, height: 2.9, width: 4.7, weight: 0.12, gap: 45, color: '#e5243b' },
];
const EDGE = 0.7; // rounded side shoulders

/**
 * Sizes come out of a shuffled "bag" (like drawing tiles), so every trail
 * gets a real mix instead of, say, seven mediums in a row. The bag is
 * refilled when empty. The first kicker is never a Mega one.
 */
function sizeBag(rng) {
  let bag = [];
  let first = true;
  return () => {
    if (!bag.length) {
      for (const s of JUMP_SIZES) for (let n = 0; n < Math.round(s.weight * 8); n++) bag.push(s);
      for (let i = bag.length - 1; i > 0; i--) {
        const k = Math.floor(rng() * (i + 1));
        [bag[i], bag[k]] = [bag[k], bag[i]];
      }
    }
    let idx = 0;
    if (first) idx = Math.max(0, bag.findIndex((s) => s.id !== 'XL'));
    first = false;
    return bag.splice(idx, 1)[0];
  };
}

/** Kicker profile: a smooth curved transition ending at the lip. */
const profile = (u, height) => height * (1 - Math.cos((u * Math.PI) / 2));

// --- Motocross features ------------------------------------------------------------
// Each feature is one or more "pieces" laid end to end along the trail. A piece is a
// height function f(a) (a = metres from the piece's start); walls close off a piece
// where it ends abruptly (a kicker's lip, the face of a landing).

const kickerPiece = (len, h) => ({ len, f: (a) => profile(a / len, h), wallEnd: true });
/** Landing: a short flat deck, then a slope that is steepest at the top. */
const landingPiece = (len, h, deck = 1.2) => ({
  len: len + deck,
  f: (a) => (a < deck ? h : h * (1 - Math.sin((Math.min(1, (a - deck) / len) * Math.PI) / 2))),
  wallStart: true,
});
const gap = (len) => ({ len, gap: true });

/**
 * MX feature types. `big` draws bigger crowds; `gap` is extra room after it.
 * `build(scale)` returns the feature's pieces.
 */
export const MX_FEATURES = [
  {
    id: 'table', name: 'Tabletop', sign: 'T', color: '#36c46b', weight: 3, gap: 10,
    build: (k) => {
      const h = 1.6 * k, up = 4.4 * h, top = 12, down = 10;
      return [{
        len: up + top + down,
        f: (a) => (a < up ? profile(a / up, h) : a < up + top ? h : h * (1 - Math.sin((Math.min(1, (a - up - top) / down) * Math.PI) / 2))),
      }];
    },
  },
  {
    // Clear it from about 60 km/h; the landing suits up to ~80 km/h.
    id: 'double', name: 'Double', sign: '2X', color: '#2f86ff', weight: 3, gap: 20, big: true,
    build: (k) => [kickerPiece(4.4 * 1.9 * k, 1.9 * k), gap(16 * k), landingPiece(15, 1.9 * k)],
  },
  {
    // Needs about 70 km/h or you land on the hump.
    id: 'triple', name: 'Triple', sign: '3X', color: '#e5243b', weight: 1.5, gap: 35, big: true,
    build: (k) => [
      kickerPiece(4.4 * 2.3 * k, 2.3 * k),
      gap(9 * k),
      { len: 6, f: (a) => 0.9 * Math.sin((a / 6) * Math.PI) }, // a hump in the middle
      gap(9 * k),
      landingPiece(17, 2.3 * k),
    ],
  },
  {
    id: 'whoops', name: 'Whoops', sign: 'W', color: '#ff8a1f', weight: 2, gap: 15,
    build: () => {
      const n = 7, w = 4.6, h = 0.42;
      return [{ len: n * w, f: (a) => h * (0.5 - 0.5 * Math.cos((a / w) * Math.PI * 2)) }];
    },
  },
];

/** Highest point of a feature (sampled). */
function peak(pieces) {
  let h = 0;
  for (const p of pieces) if (!p.gap) for (let k = 0; k <= 24; k++) h = Math.max(h, p.f((k / 24) * p.len));
  return h;
}

/** Weighted shuffled bag of MX features (the first one is never a triple). */
function featureBag(rng) {
  let bag = [];
  let first = true;
  return () => {
    if (!bag.length) {
      for (const f of MX_FEATURES) for (let n = 0; n < Math.round(f.weight * 2); n++) bag.push(f);
      for (let i = bag.length - 1; i > 0; i--) {
        const k = Math.floor(rng() * (i + 1));
        [bag[i], bag[k]] = [bag[k], bag[i]];
      }
    }
    let idx = 0;
    if (first) idx = Math.max(0, bag.findIndex((f) => f.id !== 'triple'));
    first = false;
    return bag.splice(idx, 1)[0];
  };
}

/**
 * Jump features placed on straighter parts of the trail:
 *   kind 'kickers' – dirt kickers in mixed sizes (downhill trails)
 *   kind 'mx'      – tabletops, doubles, triples and whoops (motocross)
 * Physics uses heightAt(), which matches the generated meshes exactly.
 */
export class Jumps {
  constructor({ track, terrain, rng, material, gap = [150, 90], scale = 1, straightness = 0.012, kind = 'kickers', avoid = [] }) {
    this.halfWidth = track.halfWidth;
    this.list = [];
    this.group = new THREE.Group();
    this.group.name = 'jumps';

    const mx = kind === 'mx';
    const nextSize = sizeBag(rng);
    const nextFeature = featureBag(rng);
    let s = Math.min(150, gap[0] + 40);
    let pick = mx ? nextFeature() : nextSize();
    while (kind !== 'none' && s < track.length - 140) {
      const i = Math.round(s / track.ds);
      // MX features: the whole thing must sit on a straight.
      const pieces = mx ? pick.build(scale) : [kickerPiece(pick.length * Math.sqrt(scale), pick.height * scale)];
      let at = 0;
      for (const p of pieces) {
        p.a0 = at;
        at += p.len;
      }
      // No jumps in or near corners: the run-up, the jump and the whole landing
      // zone (big air carries you a long way) must be on a straight.
      const before = Math.round(25 / track.ds);
      const reach = Math.round((at + (mx ? 50 : 40)) / track.ds);
      let maxCurv = 0;
      const k0 = Math.max(0, i - before);
      const k1 = Math.min(track.count - 1, i + reach);
      for (let k = k0; k <= k1; k++) maxCurv = Math.max(maxCurv, Math.abs(track.curv[k]));
      const turn = Math.abs(wrapAngle(track.yaw[k1] - track.yaw[k0])); // total change of direction
      // …and well clear of stream fords.
      const wet = avoid.some((f) => f > k0 - 40 / track.ds && f < k1 + 30 / track.ds);
      if (!wet && maxCurv < straightness && turn < 0.2) {
        const w = mx ? track.halfWidth * 2 + 1.2 : pick.width;
        this.list.push({
          i,
          x: track.px[i],
          z: track.pz[i],
          dx: track.tx[i],
          dz: track.tz[i],
          rx: track.rightX(i),
          rz: track.rightZ(i),
          // `size` is what the markers and crowd read: name, colour, sign text.
          size: mx ? { id: pick.sign, name: pick.name, color: pick.color, big: !!pick.big } : { ...pick, big: pick.id === 'L' || pick.id === 'XL' },
          pieces: pieces.filter((p) => !p.gap),
          len: at,
          lip: pieces[0].len, // where the flags go
          h: peak(pieces),
          w,
          reach2: (at + w) ** 2,
        });
        s += at + gap[0] + pick.gap + rng() * gap[1];
        pick = mx ? nextFeature() : nextSize();
      } else {
        s += 12;
      }
    }

    for (const j of this.list) {
      for (const p of j.pieces) this.group.add(this.buildMesh(j, p, terrain, material));
      this.group.add(this.buildMarkers(j, terrain));
    }
  }

  /** Extra height the jumps add above the terrain at (x, z). */
  heightAt(x, z) {
    for (let n = 0; n < this.list.length; n++) {
      const j = this.list[n];
      const dx = x - j.x;
      const dz = z - j.z;
      if (dx * dx + dz * dz > j.reach2) continue;
      const along = dx * j.dx + dz * j.dz;
      const lat = dx * j.rx + dz * j.rz;
      if (along < 0 || along > j.len || Math.abs(lat) > j.w / 2) continue;
      for (const p of j.pieces) {
        if (along >= p.a0 && along <= p.a0 + p.len) {
          return p.f(along - p.a0) * smoothstep(j.w / 2, j.w / 2 - EDGE, Math.abs(lat));
        }
      }
      return 0; // in a gap
    }
    return 0;
  }

  /** Mesh for one piece of a feature: the riding surface plus end walls. */
  buildMesh(j, p, terrain, material) {
    const A = Math.max(22, Math.ceil(p.len * 2.2)); // segments along
    const W = 12; // segments across
    const pos = [];
    const uv = [];
    const index = [];
    const point = (a, lat, top) => {
      const along = p.a0 + a;
      const x = j.x + j.dx * along + j.rx * lat;
      const z = j.z + j.dz * along + j.rz * lat;
      const g = terrain.heightAt(x, z);
      const y = top ? g + p.f(a) * smoothstep(j.w / 2, j.w / 2 - EDGE, Math.abs(lat)) + 0.01 : g - 0.3;
      return [x, y, z];
    };

    // Top surface.
    for (let a = 0; a <= A; a++) {
      for (let w = 0; w <= W; w++) {
        const along = (a / A) * p.len;
        const lat = -j.w / 2 + (w / W) * j.w;
        pos.push(...point(along, lat, true));
        uv.push((w / W) * (j.w / 4), along / 3);
      }
    }
    for (let a = 0; a < A; a++) {
      for (let w = 0; w < W; w++) {
        const v0 = a * (W + 1) + w;
        const v1 = v0 + 1;
        const v2 = v0 + W + 1;
        const v3 = v2 + 1;
        index.push(v0, v1, v2, v1, v3, v2);
      }
    }

    // Walls where the piece ends abruptly: the lip (faces down the trail)
    // and the face of a landing (faces up the trail).
    const wall = (a, facingDown) => {
      const base = pos.length / 3;
      for (let w = 0; w <= W; w++) {
        const lat = -j.w / 2 + (w / W) * j.w;
        pos.push(...point(a, lat, true));
        uv.push(w / W, 0);
        pos.push(...point(a, lat, false));
        uv.push(w / W, 0.5);
      }
      for (let w = 0; w < W; w++) {
        const t0 = base + w * 2;
        const b0 = t0 + 1;
        const t1 = t0 + 2;
        const b1 = t0 + 3;
        if (facingDown) index.push(t0, t1, b0, t1, b1, b0);
        else index.push(t0, b0, t1, t1, b0, b1);
      }
    };
    if (p.wallEnd) wall(p.len, true);
    if (p.wallStart) wall(0, false);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(index);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  /** Flags on both sides of the lip and a size sign before the take-off. */
  buildMarkers(j, terrain) {
    const group = new THREE.Group();
    const mats = markerMaterials(j.size);
    const at = (along, lat) => {
      const x = j.x + j.dx * along + j.rx * lat;
      const z = j.z + j.dz * along + j.rz * lat;
      return new THREE.Vector3(x, terrain.heightAt(x, z), z);
    };
    const yaw = Math.atan2(j.dx, j.dz);
    // Flags at the lip.
    for (const side of [-1, 1]) {
      const p = at(j.lip - 0.3, side * (j.w / 2 + 0.6));
      const pole = new THREE.Mesh(POLE, mats.pole);
      pole.position.copy(p).add(new THREE.Vector3(0, 1.1, 0));
      const flag = new THREE.Mesh(FLAG, mats.flag);
      flag.position.copy(p).add(new THREE.Vector3(0, 1.85, 0));
      flag.rotation.y = yaw + Math.PI / 2 + (side > 0 ? Math.PI : 0);
      pole.castShadow = flag.castShadow = true;
      group.add(pole, flag);
    }
    // Sign beside the trail, 14 m before the kicker, facing up the trail.
    const sp = at(-14, Math.max(j.w / 2, this.halfWidth) + 1.6);
    const post = new THREE.Mesh(POST, mats.pole);
    post.position.copy(sp).add(new THREE.Vector3(0, 0.7, 0));
    const sign = new THREE.Mesh(SIGN, mats.sign);
    sign.position.copy(sp).add(new THREE.Vector3(0, 1.45, 0));
    sign.rotation.y = yaw + Math.PI; // face riders coming down
    post.castShadow = sign.castShadow = true;
    group.add(post, sign);
    return group;
  }
}

// Shared marker geometry/materials (one set per size; rebuilt with each world).
const POLE = new THREE.CylinderGeometry(0.035, 0.035, 2.2, 6);
const POST = new THREE.CylinderGeometry(0.05, 0.05, 1.4, 6);
const FLAG = (() => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.35, 0, 0, -0.35, 0, 0.9, 0, 0], 3));
  g.computeVertexNormals();
  return g;
})();
const SIGN = new THREE.PlaneGeometry(0.9, 0.62);

function markerMaterials(size) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 88;
  const g = c.getContext('2d');
  g.fillStyle = '#f4f4f0';
  g.fillRect(0, 0, 128, 88);
  g.fillStyle = size.color;
  g.fillRect(6, 6, 116, 76);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `italic 900 ${size.id.length > 2 ? 26 : 40}px system-ui, sans-serif`;
  g.fillText(size.id, 64, 40);
  g.font = '800 13px system-ui, sans-serif';
  g.fillText(size.name.toUpperCase(), 64, 70);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return {
    pole: new THREE.MeshStandardMaterial({ color: '#e8e8e4', roughness: 0.6 }),
    flag: new THREE.MeshStandardMaterial({ color: size.color, roughness: 0.7, side: THREE.DoubleSide }),
    sign: new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, side: THREE.DoubleSide }),
  };
}
