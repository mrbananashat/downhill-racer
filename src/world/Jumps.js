import * as THREE from 'three';
import { smoothstep } from '../utils/math.js';

const BASE_LENGTH = 6.5; // metres from take-off start to lip
const BASE_HEIGHT = 1.45; // lip height
const WIDTH = 4.0;
const EDGE = 0.7; // rounded side shoulders

// Set per trail by the Jumps constructor (trails have bigger or smaller kickers).
let LENGTH = BASE_LENGTH;
let HEIGHT = BASE_HEIGHT;

/** Kicker profile: a smooth curved transition ending at the lip. */
function profile(u) {
  return HEIGHT * (1 - Math.cos((u * Math.PI) / 2));
}

/**
 * Dirt kickers placed on straighter parts of the trail. Physics uses
 * heightAt(), which matches the generated mesh exactly.
 */
export class Jumps {
  constructor({ track, terrain, rng, material, gap = [150, 90], scale = 1, straightness = 0.012 }) {
    LENGTH = BASE_LENGTH * Math.sqrt(scale);
    HEIGHT = BASE_HEIGHT * scale;
    this.list = [];
    this.group = new THREE.Group();
    this.group.name = 'jumps';

    let s = Math.min(150, gap[0] + 40);
    while (s < track.length - 140) {
      const i = Math.round(s / track.ds);
      let maxCurv = 0;
      for (let k = i - 15; k < i + 35 && k < track.count; k++) maxCurv = Math.max(maxCurv, Math.abs(track.curv[k]));
      if (maxCurv < straightness) {
        this.list.push({
          i,
          x: track.px[i],
          z: track.pz[i],
          dx: track.tx[i],
          dz: track.tz[i],
          rx: track.rightX(i),
          rz: track.rightZ(i),
        });
        s += gap[0] + rng() * gap[1];
      } else {
        s += 12;
      }
    }

    for (const j of this.list) this.group.add(this.buildMesh(j, terrain, material));
  }

  /** Extra height the kickers add above the terrain at (x, z). */
  heightAt(x, z) {
    for (let n = 0; n < this.list.length; n++) {
      const j = this.list[n];
      const dx = x - j.x;
      const dz = z - j.z;
      if (dx * dx + dz * dz > 60) continue;
      const along = dx * j.dx + dz * j.dz;
      const lat = dx * j.rx + dz * j.rz;
      if (along < 0 || along > LENGTH || Math.abs(lat) > WIDTH / 2) continue;
      return profile(along / LENGTH) * smoothstep(WIDTH / 2, WIDTH / 2 - EDGE, Math.abs(lat));
    }
    return 0;
  }

  buildMesh(j, terrain, material) {
    const A = 18; // segments along
    const W = 12; // segments across
    const pos = [];
    const uv = [];
    const index = [];
    const point = (along, lat, top) => {
      const x = j.x + j.dx * along + j.rx * lat;
      const z = j.z + j.dz * along + j.rz * lat;
      const g = terrain.heightAt(x, z);
      const y = top
        ? g + profile(along / LENGTH) * smoothstep(WIDTH / 2, WIDTH / 2 - EDGE, Math.abs(lat)) + 0.01
        : g - 0.3;
      return [x, y, z];
    };

    // Top surface.
    for (let a = 0; a <= A; a++) {
      for (let w = 0; w <= W; w++) {
        const along = (a / A) * LENGTH;
        const lat = -WIDTH / 2 + (w / W) * WIDTH;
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
      const lat = -WIDTH / 2 + (w / W) * WIDTH;
      pos.push(...point(LENGTH, lat, true));
      uv.push(w / W, 0);
      pos.push(...point(LENGTH, lat, false));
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
}
