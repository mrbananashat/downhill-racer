import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { addTriplanar, addWind, addSnow } from './materials.js';
import { clamp, lerp } from '../utils/math.js';
import { mulberry32 } from '../utils/noise.js';

/** Grid-based lookup of round obstacles (tree trunks, boulders) for collisions. */
export class SpatialHash {
  constructor(cell = 6) {
    this.cell = cell;
    this.map = new Map();
  }
  key(ix, iz) {
    return (ix + 100000) * 200000 + (iz + 100000);
  }
  /** `top` is the obstacle's highest point (world y): you can fly over it. */
  insert(x, z, r, top = Infinity) {
    const k = this.key(Math.floor(x / this.cell), Math.floor(z / this.cell));
    let list = this.map.get(k);
    if (!list) this.map.set(k, (list = []));
    list.push({ x, z, r, top });
  }
  /** Calls fn(item) for every obstacle whose cell is near (x, z). */
  query(x, z, fn) {
    const ix = Math.floor(x / this.cell);
    const iz = Math.floor(z / this.cell);
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        const list = this.map.get(this.key(ix + a, iz + b));
        if (list) for (const item of list) if (fn(item)) return;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Geometry builders

function paint(geo, fn) {
  const p = geo.attributes.position;
  const col = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    fn(c, p.getX(i), p.getY(i), p.getZ(i));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** A stylised alpine spruce: trunk plus stacked, jittered cone tiers. */
function makePine(rng, tiers, radius, height) {
  const parts = [];
  const trunkH = height * 0.3;
  const trunk = new THREE.CylinderGeometry(0.09, 0.2, trunkH, 6, 1);
  trunk.translate(0, trunkH / 2, 0);
  const bark = new THREE.Color('#4a3527');
  parts.push(paint(trunk, (c) => c.copy(bark)));

  const dark = new THREE.Color('#183020');
  const light = new THREE.Color('#41683a');
  for (let t = 0; t < tiers; t++) {
    const k = t / (tiers - 1);
    const r = radius * (1 - k * 0.78);
    const h = height * 0.36 * (1 - k * 0.3);
    const y = height * 0.2 + k * height * 0.6;
    const cone = new THREE.ConeGeometry(r, h, 9, 2);
    const p = cone.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i);
      const py = p.getY(i);
      const pz = p.getZ(i);
      if (py < h / 2 - 0.01) {
        // Ragged branch tips that droop a little.
        const jitter = 0.82 + rng() * 0.36;
        const rr = Math.hypot(px, pz);
        p.setXYZ(i, px * jitter, py - (rr / r) * 0.25 * rng(), pz * jitter);
      }
    }
    cone.computeVertexNormals();
    cone.translate(0, y + h / 2, 0);
    parts.push(
      paint(cone, (c, px, py, pz) => {
        const local = clamp((py - y) / h, 0, 1);
        const rim = Math.hypot(px, pz) / r;
        c.copy(dark).lerp(light, clamp(local * 0.75 + rim * 0.25, 0, 1));
      })
    );
  }
  return mergeGeometries(parts);
}

/** A broadleaf tree (oak / beech): a tall trunk with a rounded, lumpy crown. */
function makeBroadleaf(rng, radius, height) {
  const parts = [];
  const trunkH = height * 0.55;
  const trunk = new THREE.CylinderGeometry(0.14, 0.3, trunkH, 7, 1);
  trunk.translate(0, trunkH / 2, 0);
  const bark = new THREE.Color('#54402f');
  parts.push(paint(trunk, (c) => c.copy(bark)));
  // Two short limbs reaching into the crown.
  for (const side of [-1, 1]) {
    const limb = new THREE.CylinderGeometry(0.06, 0.11, height * 0.25, 5, 1);
    limb.translate(0, height * 0.125, 0);
    limb.rotateZ(side * 0.6);
    limb.translate(0, trunkH * 0.75, 0);
    parts.push(paint(limb, (c) => c.copy(bark)));
  }

  const dark = new THREE.Color('#1f4220');
  const light = new THREE.Color('#5a8a3a');
  const blobs = 6;
  for (let b = 0; b < blobs; b++) {
    const a = (b / blobs) * Math.PI * 2 + rng();
    const r = radius * (0.45 + rng() * 0.25);
    const off = b === 0 ? 0 : radius * (0.35 + rng() * 0.3);
    const cy = height * (0.68 + rng() * 0.18) + (b === 0 ? height * 0.1 : 0);
    const blob = new THREE.IcosahedronGeometry(r, 1);
    const p = blob.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const j = 0.85 + rng() * 0.3; // lumpy leaves
      p.setXYZ(i, p.getX(i) * j, p.getY(i) * j * 0.85, p.getZ(i) * j);
    }
    blob.computeVertexNormals();
    const bx = Math.cos(a) * off;
    const bz = Math.sin(a) * off;
    blob.translate(bx, cy, bz);
    parts.push(
      paint(blob, (c, px, py) => {
        c.copy(dark).lerp(light, clamp((py - cy + r) / (2 * r), 0, 1) * 0.9);
      })
    );
  }
  // mergeGeometries needs matching attributes: drop index/uv differences.
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => {
    g.deleteAttribute('uv');
    return g;
  }));
}

/** A lumpy boulder made by displacing a sphere with noise. */
function makeRock(noise, seed) {
  let geo = new THREE.IcosahedronGeometry(1, 3);
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo = mergeVertices(geo);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n =
      noise(x * 1.1 + seed, y * 1.1 + z * 0.7) * 0.22 +
      noise(x * 2.7 - z + seed, y * 2.7) * 0.08;
    const s = 1 + n;
    x *= s * 1.15; y *= s * 0.72; z *= s;
    // Flatten facets for a chiselled look.
    y = Math.max(y, -0.35);
    p.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  // White base (the tri-planar rock texture supplies the colour) with moss
  // on upward-facing surfaces.
  const n = geo.attributes.normal;
  const moss = new THREE.Color('#8aa060');
  const col = new Float32Array(n.count * 3);
  for (let i = 0; i < n.count; i++) {
    const t = clamp((n.getY(i) - 0.55) * 1.8, 0, 0.6);
    col[i * 3] = lerp(1, moss.r, t);
    col[i * 3 + 1] = lerp(1, moss.g, t);
    col[i * 3 + 2] = lerp(1, moss.b, t);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** A tuft of grass: a few curved blade triangles, dark at the root. */
function makeTuft(rng) {
  const pos = [];
  const col = [];
  const nrm = [];
  const blades = 7;
  const root = [0.05, 0.08, 0.025];
  const tip = [0.25, 0.33, 0.09];
  for (let b = 0; b < blades; b++) {
    const a = rng() * Math.PI * 2;
    const h = 0.3 + rng() * 0.35;
    const lean = 0.08 + rng() * 0.18;
    const w = 0.035 + rng() * 0.025;
    const cx = Math.cos(a) * 0.08 * rng();
    const cz = Math.sin(a) * 0.08 * rng();
    const sx = -Math.sin(a) * w;
    const sz = Math.cos(a) * w;
    pos.push(cx - sx, 0, cz - sz, cx + sx, 0, cz + sz, cx + Math.cos(a) * lean, h, cz + Math.sin(a) * lean);
    col.push(...root, ...root, ...tip);
    nrm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return geo;
}

// Wildflower colours (spring): foxglove pink, buttercup, daisy white, violet.
const FLOWERS = [
  new THREE.Color('#ff6fb5'),
  new THREE.Color('#ffd23a'),
  new THREE.Color('#ffffff'),
  new THREE.Color('#a77bff'),
];

/**
 * A little clump of wildflowers: green stems with a blossom on each. The
 * blossoms are white in the geometry, so the instance colour sets their hue;
 * stems are dark enough that the tint barely shows on them.
 */
function makeFlowers(rng) {
  const pos = [];
  const col = [];
  const nrm = [];
  const stem = [0.09, 0.2, 0.05];
  const petal = [1, 1, 1];
  for (let k = 0; k < 4; k++) {
    const a = rng() * Math.PI * 2;
    const cx = Math.cos(a) * 0.12 * rng();
    const cz = Math.sin(a) * 0.12 * rng();
    const h = 0.32 + rng() * 0.25;
    const w = 0.018;
    pos.push(cx - w, 0, cz, cx + w, 0, cz, cx, h, cz);
    col.push(...stem, ...stem, ...stem);
    nrm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    // Blossom: a cup of five petals opening upwards, so it reads from the
    // rider's low viewpoint as well as from above.
    const r = 0.08 + rng() * 0.04;
    for (let p = 0; p < 5; p++) {
      const pa = (p / 5) * Math.PI * 2 + a;
      const pb = pa + (Math.PI * 2) / 5;
      const up = r * 0.9;
      pos.push(cx, h, cz, cx + Math.cos(pa) * r, h + up, cz + Math.sin(pa) * r, cx + Math.cos(pb) * r, h + up, cz + Math.sin(pb) * r);
      col.push(...petal, ...petal, ...petal);
      nrm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return geo;
}

// ---------------------------------------------------------------------------

/**
 * Forest, boulders and grass. Everything is drawn with InstancedMesh and
 * bucketed into chunks along the trail so off-screen chunks are culled.
 */
export class Vegetation {
  constructor({ track, terrain, jumps, rng, noise, textures, quality, farBounds, season, trail, waterLevel = -1e5 }) {
    const look = season.tree;
    this.group = new THREE.Group();
    this.group.name = 'vegetation';
    this.colliders = new SpatialHash(6);

    const hw = track.halfWidth;
    const near = { i: 0, dist: 0, lat: 0 };
    const chunkLen = 160;
    const chunkOf = (z) => clamp(Math.floor((terrain.maxZ - z) / chunkLen), 0, 99);
    const dummy = new THREE.Object3D();
    const nrm = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    // --- Trees -------------------------------------------------------------
    // Three spruces, then two broadleaf trees (only on trails with `broadleaf`).
    const treeHeights = [9, 11.5, 7.5, 10, 13];
    const treeGeos = treeHeights.slice(0, 3).map((h, k) => makePine(rng, [5, 6, 4][k], [2.1, 1.8, 2.3][k], h));
    const leafRng = mulberry32(trail.seed + 41); // separate, so other trails' forests don't move
    treeGeos.push(makeBroadleaf(leafRng, 3.2, treeHeights[3]), makeBroadleaf(leafRng, 3.8, treeHeights[4]));
    const broadleaf = trail.broadleaf ?? 0;
    const treeGap = trail.treeGap ?? 2.4; // clear ground between the trail edge and the trees
    const treeMat = addSnow(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 }), 1, 0.15);
    const trees = new Map(); // "chunk:variant" -> matrices/colours
    const tint = new THREE.Color();
    const pushTree = (bucketKey, x, y, z, s) => {
      dummy.position.set(x, y - 0.25, z);
      dummy.rotation.set((rng() - 0.5) * 0.06, rng() * Math.PI * 2, (rng() - 0.5) * 0.06);
      const sy = s * (0.9 + rng() * 0.25);
      dummy.scale.set(s, sy, s);
      dummy.updateMatrix();
      let b = trees.get(bucketKey);
      if (!b) trees.set(bucketKey, (b = { m: [], c: [] }));
      b.m.push(dummy.matrix.clone());
      tint.setHSL(look.hue + (rng() - 0.5) * 0.05, look.sat + rng() * 0.2, look.light + rng() * 0.14);
      // Autumn: larches among the spruce turn gold and orange.
      // (The pine's vertex colours are green, so the tint has to push red hard.)
      if (look.goldChance > 0 && rng() < look.goldChance) tint.setRGB(4.6 + rng() * 2, 1.25 + rng() * 0.7, 0.3);
      b.c.push(tint.clone().multiplyScalar(2.1));
      return sy;
    };

    const spanX = terrain.maxX - terrain.minX;
    const spanZ = terrain.maxZ - terrain.minZ;
    for (let n = 0; n < quality.treeAttempts * trail.trees; n++) {
      const x = terrain.minX + rng() * spanX;
      const z = terrain.minZ + rng() * spanZ;
      const d = track.nearest(x, z, 60, near) ? near.dist : 999;
      if (d < hw + treeGap) continue;
      // Thinner near the trail, plus some open meadows.
      const density = clamp((d - hw - treeGap) / 10, 0.22, 1);
      if (rng() > density) continue;
      if (noise(x / 70, z / 70) < -0.38) continue;
      terrain.normalAt(x, z, nrm);
      if (nrm.y < 0.72) continue; // too steep (rock)
      if (terrain.heightAt(x, z) < waterLevel + 1.5) continue; // not in the lake
      const s = 0.75 + rng() * 0.7;
      const v = broadleaf > 0 && rng() < broadleaf ? 3 + Math.floor(rng() * 2) : Math.floor(rng() * 3);
      const y = terrain.heightAt(x, z);
      const sy = pushTree(`${chunkOf(z)}:${v}`, x, y, z, s);
      if (d < 40) this.colliders.insert(x, z, 0.32 * s, y - 0.25 + treeHeights[v] * sy);
    }

    // Sparse trees on the distant hillsides (no collisions, no shadows).
    if (farBounds) {
      const fx = farBounds.maxX - farBounds.minX;
      const fz = farBounds.maxZ - farBounds.minZ;
      for (let n = 0; n < 9000; n++) {
        const x = farBounds.minX + rng() * fx;
        const z = farBounds.minZ + rng() * fz;
        if (terrain.contains(x, z)) continue;
        if (noise(x / 160, z / 160) < -0.1) continue;
        if (farBounds.heightAt(x, z) < waterLevel + 2) continue; // not in the lake
        const v = broadleaf > 0 && rng() < broadleaf ? 3 : Math.floor(rng() * 3);
        pushTree(`far:${v}`, x, farBounds.heightAt(x, z) - 0.6, z, 1.1 + rng() * 0.8);
      }
    }

    for (const [key, b] of trees) {
      const v = Number(key.split(':')[1]);
      const mesh = new THREE.InstancedMesh(treeGeos[v], treeMat, b.m.length);
      const far = key.startsWith('far');
      b.m.forEach((m, i) => {
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, b.c[i]);
      });
      mesh.castShadow = !far;
      mesh.receiveShadow = !far;
      mesh.userData.far = far;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }
    this.treeMeshes = this.group.children.slice();

    // --- Boulders ----------------------------------------------------------
    const rockGeos = [makeRock(noise, 1.3), makeRock(noise, 7.9), makeRock(noise, 15.2)];
    const rockMat = addTriplanar(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }),
      textures.rock.map,
      0.35
    );
    addSnow(rockMat, 1, 0.3);
    const rocks = new Map();
    const pushRock = (x, z, size, embed) => {
      terrain.normalAt(x, z, nrm);
      dummy.position.set(x, terrain.heightAt(x, z) - size * embed, z);
      dummy.quaternion.setFromUnitVectors(up, nrm);
      dummy.rotateY(rng() * Math.PI * 2);
      const sy = size * (0.7 + rng() * 0.5);
      dummy.scale.set(size * (0.8 + rng() * 0.5), sy, size * (0.8 + rng() * 0.5));
      dummy.updateMatrix();
      const key = `${chunkOf(z)}:${Math.floor(rng() * rockGeos.length)}`;
      let list = rocks.get(key);
      if (!list) rocks.set(key, (list = []));
      list.push(dummy.matrix.clone());
      if (size > 0.55) this.colliders.insert(x, z, size * 0.85, terrain.heightAt(x, z) - size * embed + sy);
    };
    // Along the trail edges.
    for (let i = 10; i < track.count; i += 3) {
      if (rng() > 0.32 * trail.rocks) continue;
      const side = rng() < 0.5 ? -1 : 1;
      const lat = side * (hw + 1.6 + rng() ** 1.5 * 9);
      const x = track.px[i] + track.rightX(i) * lat;
      const z = track.pz[i] + track.rightZ(i) * lat;
      if (jumps.heightAt(x, z) > 0) continue;
      const big = rng() < 0.25;
      pushRock(x, z, big ? 0.8 + rng() * 0.8 : 0.18 + rng() * 0.35, 0.3);
    }
    // Scattered across the hillsides, more on steep ground.
    for (let n = 0; n < 2600 * trail.rocks; n++) {
      const x = terrain.minX + rng() * spanX;
      const z = terrain.minZ + rng() * spanZ;
      if (track.nearest(x, z, 8, near) && near.dist < hw + 3) continue;
      terrain.normalAt(x, z, nrm);
      const steep = nrm.y < 0.8;
      if (!steep && rng() > 0.25) continue;
      pushRock(x, z, (steep ? 1 : 0.5) * (0.5 + rng() ** 2 * 2.6), 0.35);
    }
    for (const [key, list] of rocks) {
      const v = Number(key.split(':')[1]);
      const mesh = new THREE.InstancedMesh(rockGeos[v], rockMat, list.length);
      list.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }

    // --- Grass tufts ---------------------------------------------------------
    const tuftGeo = makeTuft(rng);
    const grassMat = addWind(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide }),
      0.22
    );
    const tufts = new Map();
    const flowers = new Map();
    const flowerGeo = makeFlowers(rng);
    const gc = new THREE.Color();
    for (let i = 0; i < track.count; i++) {
      for (let g = 0; g < Math.round(quality.grassPerMeter * season.tuft.density); g++) {
        const side = rng() < 0.5 ? -1 : 1;
        const lat = side * (hw + 0.5 + rng() ** 1.6 * 22);
        const along = (rng() - 0.5) * track.ds;
        const x = track.px[i] + track.rightX(i) * lat + track.tx[i] * along;
        const z = track.pz[i] + track.rightZ(i) * lat + track.tz[i] * along;
        if (jumps.heightAt(x, z) > 0) continue;
        terrain.normalAt(x, z, nrm);
        if (nrm.y < 0.8) continue;
        dummy.position.set(x, terrain.heightAt(x, z) - 0.02, z);
        dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        const s = 0.6 + rng() * 0.9;
        dummy.scale.set(s, s * (0.8 + rng() * 0.5), s);
        dummy.updateMatrix();
        const key = chunkOf(z);
        let b = tufts.get(key);
        if (!b) tufts.set(key, (b = { m: [], c: [] }));
        b.m.push(dummy.matrix.clone());
        const tt = season.tuft.tint;
        gc.setRGB((0.85 + rng() * 0.3) * tt[0], (0.85 + rng() * 0.3) * tt[1], (0.7 + rng() * 0.3) * tt[2]);
        // Spring wildflowers replace some tufts.
        if (season.tuft.flowers > 0 && rng() < season.tuft.flowers) {
          let f = flowers.get(key);
          if (!f) flowers.set(key, (f = { m: [], c: [] }));
          f.m.push(dummy.matrix.clone());
          f.c.push(FLOWERS[Math.floor(rng() * FLOWERS.length)]);
          b.m.pop();
          continue;
        }
        b.c.push(gc.clone());
      }
    }
    for (const f of flowers.values()) {
      const mesh = new THREE.InstancedMesh(flowerGeo, grassMat, f.m.length);
      f.m.forEach((m, i) => {
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, f.c[i]);
      });
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }
    for (const b of tufts.values()) {
      if (b.m.length === 0) continue;
      const mesh = new THREE.InstancedMesh(tuftGeo, grassMat, b.m.length);
      b.m.forEach((m, i) => {
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, b.c[i]);
      });
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }
  }
}
