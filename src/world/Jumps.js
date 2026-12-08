import * as THREE from 'three';
import { smoothstep } from '../utils/math.js';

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

/**
 * Dirt kickers placed on straighter parts of the trail, in mixed sizes.
 * Physics uses heightAt(), which matches the generated mesh exactly.
 */
export class Jumps {
  constructor({ track, terrain, rng, material, gap = [150, 90], scale = 1, straightness = 0.012 }) {
    this.halfWidth = track.halfWidth;
    this.list = [];
    this.group = new THREE.Group();
    this.group.name = 'jumps';

    const nextSize = sizeBag(rng);
    let s = Math.min(150, gap[0] + 40);
    while (s < track.length - 140) {
      const i = Math.round(s / track.ds);
      let maxCurv = 0;
      for (let k = i - 15; k < i + 35 && k < track.count; k++) maxCurv = Math.max(maxCurv, Math.abs(track.curv[k]));
      if (maxCurv < straightness) {
        const size = nextSize();
        this.list.push({
          i,
          x: track.px[i],
          z: track.pz[i],
          dx: track.tx[i],
          dz: track.tz[i],
          rx: track.rightX(i),
          rz: track.rightZ(i),
          size,
          len: size.length * Math.sqrt(scale),
          h: size.height * scale,
          w: size.width,
        });
        s += gap[0] + size.gap + rng() * gap[1];
      } else {
        s += 12;
      }
    }

    for (const j of this.list) {
      this.group.add(this.buildMesh(j, terrain, material));
      this.group.add(this.buildMarkers(j, terrain));
    }
  }

  /** Extra height the kickers add above the terrain at (x, z). */
  heightAt(x, z) {
    for (let n = 0; n < this.list.length; n++) {
      const j = this.list[n];
      const dx = x - j.x;
      const dz = z - j.z;
      if (dx * dx + dz * dz > 130) continue;
      const along = dx * j.dx + dz * j.dz;
      const lat = dx * j.rx + dz * j.rz;
      if (along < 0 || along > j.len || Math.abs(lat) > j.w / 2) continue;
      return profile(along / j.len, j.h) * smoothstep(j.w / 2, j.w / 2 - EDGE, Math.abs(lat));
    }
    return 0;
  }

  buildMesh(j, terrain, material) {
    const A = 22; // segments along
    const W = 12; // segments across
    const pos = [];
    const uv = [];
    const index = [];
    const point = (along, lat, top) => {
      const x = j.x + j.dx * along + j.rx * lat;
      const z = j.z + j.dz * along + j.rz * lat;
      const g = terrain.heightAt(x, z);
      const y = top ? g + profile(along / j.len, j.h) * smoothstep(j.w / 2, j.w / 2 - EDGE, Math.abs(lat)) + 0.01 : g - 0.3;
      return [x, y, z];
    };

    // Top surface.
    for (let a = 0; a <= A; a++) {
      for (let w = 0; w <= W; w++) {
        const along = (a / A) * j.len;
        const lat = -j.w / 2 + (w / W) * j.w;
        pos.push(...point(along, lat, true));
        uv.push(w / W, along / 3);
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

    // Back wall at the lip (faces down the trail).
    const base = pos.length / 3;
    for (let w = 0; w <= W; w++) {
      const lat = -j.w / 2 + (w / W) * j.w;
      pos.push(...point(j.len, lat, true));
      uv.push(w / W, 0);
      pos.push(...point(j.len, lat, false));
      uv.push(w / W, 0.5);
    }
    for (let w = 0; w < W; w++) {
      const t0 = base + w * 2;
      const b0 = t0 + 1;
      const t1 = t0 + 2;
      const b1 = t0 + 3;
      index.push(t0, t1, b0, t1, b1, b0);
    }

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
      const p = at(j.len - 0.3, side * (j.w / 2 + 0.6));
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
  g.font = 'italic 900 40px system-ui, sans-serif';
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
