import * as THREE from 'three';
import { clamp, smoothstep } from '../utils/math.js';

/**
 * Detailed heightfield terrain around the trail.
 *
 * Heights are stored in one grid that is used both for rendering (split into
 * chunks so the GPU can skip what's off-screen) and for physics (heightAt),
 * so the bike always sits exactly on what you see.
 */
export class Terrain {
  constructor({ track, natural, cell, margin, chunkRows, material, carve = null }) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < track.count; i++) {
      minX = Math.min(minX, track.px[i]); maxX = Math.max(maxX, track.px[i]);
      minZ = Math.min(minZ, track.pz[i]); maxZ = Math.max(maxZ, track.pz[i]);
    }
    this.cell = cell;
    this.minX = minX - margin;
    this.minZ = minZ - margin;
    this.nx = Math.ceil((maxX - minX + margin * 2) / cell) + 1;
    this.nz = Math.ceil((maxZ - minZ + margin * 2) / cell) + 1;
    this.maxX = this.minX + (this.nx - 1) * cell;
    this.maxZ = this.minZ + (this.nz - 1) * cell;

    const { nx, nz } = this;
    const heights = new Float32Array(nx * nz);
    const trail = new Float32Array(nx * nz); // 1 = dirt near the trail, 0 = natural ground
    const hw = track.halfWidth;
    const near = { i: 0, dist: 0, lat: 0 };

    for (let j = 0; j < nz; j++) {
      const z = this.minZ + j * cell;
      for (let i = 0; i < nx; i++) {
        const x = this.minX + i * cell;
        let h = natural(x, z);
        let t = 0;
        if (track.nearest(x, z, 40, near)) {
          const d = near.dist;
          const th = track.surfaceHeight(near.i, clamp(near.lat, -hw, hw));
          // Blend from the flat trail bed into the natural hillside.
          const blend = smoothstep(hw + 0.4, hw + 16, d);
          // A small raised shoulder just outside the trail edge.
          const lip = Math.exp(-((d - hw - 1.3) ** 2) / 0.8) * 0.18;
          h = th + (h - th) * blend + lip * (1 - blend * 0.5);
          t = 1 - smoothstep(hw + 0.5, hw + 3.5, d);
          // Stream channels are dug in right up to the trail edge.
          if (carve && d > hw + 0.3) h = carve(h, x, z);
        }
        heights[j * nx + i] = h;
        trail[j * nx + i] = t;
      }
    }
    this.heights = heights;

    // Vertex normals from the full grid (so chunk seams light identically).
    const normals = new Float32Array(nx * nz * 3);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const hl = heights[j * nx + Math.max(0, i - 1)];
        const hr = heights[j * nx + Math.min(nx - 1, i + 1)];
        const hb = heights[Math.max(0, j - 1) * nx + i];
        const hf = heights[Math.min(nz - 1, j + 1) * nx + i];
        const ddx = (hr - hl) / (2 * cell);
        const ddz = (hf - hb) / (2 * cell);
        const inv = 1 / Math.sqrt(ddx * ddx + 1 + ddz * ddz);
        const k = (j * nx + i) * 3;
        normals[k] = -ddx * inv;
        normals[k + 1] = inv;
        normals[k + 2] = -ddz * inv;
      }
    }

    // Build the chunk meshes.
    this.group = new THREE.Group();
    this.group.name = 'terrain';
    for (let j0 = 0; j0 < nz - 1; j0 += chunkRows) {
      const j1 = Math.min(j0 + chunkRows, nz - 1);
      const rows = j1 - j0 + 1;
      const pos = new Float32Array(rows * nx * 3);
      const nrm = new Float32Array(rows * nx * 3);
      const tr = new Float32Array(rows * nx);
      for (let j = j0; j <= j1; j++) {
        for (let i = 0; i < nx; i++) {
          const src = j * nx + i;
          const dst = (j - j0) * nx + i;
          pos[dst * 3] = this.minX + i * cell;
          pos[dst * 3 + 1] = heights[src];
          pos[dst * 3 + 2] = this.minZ + j * cell;
          nrm[dst * 3] = normals[src * 3];
          nrm[dst * 3 + 1] = normals[src * 3 + 1];
          nrm[dst * 3 + 2] = normals[src * 3 + 2];
          tr[dst] = trail[src];
        }
      }
      const index = new Uint32Array((rows - 1) * (nx - 1) * 6);
      let p = 0;
      for (let j = 0; j < rows - 1; j++) {
        for (let i = 0; i < nx - 1; i++) {
          const v00 = j * nx + i;
          const v10 = v00 + 1;
          const v01 = v00 + nx;
          const v11 = v01 + 1;
          // Diagonal v00-v11 – must match heightAt() below.
          index[p++] = v00; index[p++] = v01; index[p++] = v11;
          index[p++] = v00; index[p++] = v11; index[p++] = v10;
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      geo.setAttribute('aTrail', new THREE.BufferAttribute(tr, 1));
      geo.setIndex(new THREE.BufferAttribute(index, 1));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, material);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  /** Exact height of the rendered terrain surface at (x, z). */
  heightAt(x, z) {
    const { nx, nz, cell, heights } = this;
    const fx = clamp((x - this.minX) / cell, 0, nx - 1.0001);
    const fz = clamp((z - this.minZ) / cell, 0, nz - 1.0001);
    const i = fx | 0;
    const j = fz | 0;
    const u = fx - i;
    const v = fz - j;
    const k = j * nx + i;
    const h00 = heights[k];
    const h10 = heights[k + 1];
    const h01 = heights[k + nx];
    const h11 = heights[k + nx + 1];
    if (v >= u) return h00 + u * (h11 - h01) + v * (h01 - h00);
    return h00 + u * (h10 - h00) + v * (h11 - h10);
  }

  /** Up-facing surface normal at (x, z), written into `out`. */
  normalAt(x, z, out = new THREE.Vector3()) {
    const e = 0.75;
    const ddx = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e);
    const ddz = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    return out.set(-ddx, 1, -ddz).normalize();
  }

  contains(x, z) {
    return x > this.minX && x < this.maxX && z > this.minZ && z < this.maxZ;
  }
}

/**
 * Low-detail terrain that surrounds the detailed area out to the horizon,
 * so the valley never ends in a visible edge. It sits slightly lower and has a
 * hole where the detailed terrain is.
 */
export function buildFarTerrain({ natural, inner, material, extent = 1500, cell = 25 }) {
  const cx = (inner.minX + inner.maxX) / 2;
  const minX = cx - extent;
  const minZ = inner.minZ - 1100; // reaches past the lake's far shore
  const maxZ = inner.maxZ + 700;
  const nx = Math.ceil((extent * 2) / cell) + 1;
  const nz = Math.ceil((maxZ - minZ) / cell) + 1;
  const pos = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = minX + i * cell;
      const z = minZ + j * cell;
      const k = (j * nx + i) * 3;
      pos[k] = x;
      pos[k + 1] = natural(x, z) - 2.5;
      pos[k + 2] = z;
    }
  }
  const shrink = 30;
  const inside = (x, z) =>
    x > inner.minX + shrink && x < inner.maxX - shrink &&
    z > inner.minZ + shrink && z < inner.maxZ - shrink;

  const index = [];
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const x0 = minX + i * cell, x1 = x0 + cell;
      const z0 = minZ + j * cell, z1 = z0 + cell;
      if (inside(x0, z0) && inside(x1, z0) && inside(x0, z1) && inside(x1, z1)) continue;
      const v00 = j * nx + i, v10 = v00 + 1, v01 = v00 + nx, v11 = v01 + 1;
      index.push(v00, v01, v11, v00, v11, v10);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aTrail', new THREE.BufferAttribute(new Float32Array(nx * nz), 1));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'far-terrain';

  // Same triangle interpolation as the mesh, so far trees sit on the ground.
  const heightAt = (x, z) => {
    const fx = clamp((x - minX) / cell, 0, nx - 1.0001);
    const fz = clamp((z - minZ) / cell, 0, nz - 1.0001);
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j;
    const k = j * nx + i;
    const h00 = pos[k * 3 + 1], h10 = pos[(k + 1) * 3 + 1];
    const h01 = pos[(k + nx) * 3 + 1], h11 = pos[(k + nx + 1) * 3 + 1];
    if (v >= u) return h00 + u * (h11 - h01) + v * (h01 - h00);
    return h00 + u * (h10 - h00) + v * (h11 - h10);
  };
  return { mesh, bounds: { minX, maxX: minX + (nx - 1) * cell, minZ, maxZ: minZ + (nz - 1) * cell, heightAt } };
}
