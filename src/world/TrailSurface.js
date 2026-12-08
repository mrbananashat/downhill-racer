import * as THREE from 'three';
import { smoothstep } from '../utils/math.js';
import { addSnow } from './materials.js';

/**
 * The packed-dirt trail: a ribbon mesh draped over the terrain, textured with
 * tyre ruts and faded out at its edges (per-vertex alpha) so it blends into
 * the grass. Split into chunks for frustum culling.
 */
export function buildTrailSurface({ track, terrain, textures, noise, clean = false }) {
  const group = new THREE.Group();
  group.name = 'trail-surface';

  const material = new THREE.MeshStandardMaterial({
    map: textures.trail.map,
    normalMap: textures.trail.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughness: 0.93,
    metalness: 0,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  addSnow(material, 0.55, 0.3); // winter: packed snow over the dirt

  const hw = track.halfWidth;
  const outer = hw + 1.5;
  const K = clean ? 30 : 14; // vertices across
  const chunk = 120; // stations per chunk
  const lift = 0.03;

  for (let a = 0; a < track.count - 1; a += chunk) {
    const b = Math.min(a + chunk, track.count - 1);
    const rows = b - a + 1;
    const pos = new Float32Array(rows * (K + 1) * 3);
    const uv = new Float32Array(rows * (K + 1) * 2);
    const col = new Float32Array(rows * (K + 1) * 4);

    for (let i = a; i <= b; i++) {
      const r = i - a;
      const rx = track.rightX(i);
      const rz = track.rightZ(i);
      // Ragged, natural-looking edges.
      // (Tarmac has a clean straight edge.)
      const edgeL = clean ? hw + 0.25 : hw + 0.35 + noise(i * 0.09, 3.1) * 0.55;
      const edgeR = clean ? hw + 0.25 : hw + 0.35 + noise(i * 0.09, 9.7) * 0.55;
      for (let k = 0; k <= K; k++) {
        const lat = -outer + (2 * outer * k) / K;
        const x = track.px[i] + rx * lat;
        const z = track.pz[i] + rz * lat;
        const v = r * (K + 1) + k;
        pos[v * 3] = x;
        pos[v * 3 + 1] = terrain.heightAt(x, z) + lift;
        pos[v * 3 + 2] = z;
        uv[v * 2] = k / K;
        uv[v * 2 + 1] = (i * track.ds) / 7;
        const edge = lat < 0 ? edgeL : edgeR;
        const alpha = clean ? 1 - smoothstep(edge - 0.1, edge + 0.1, Math.abs(lat)) : 1 - smoothstep(edge - 0.9, edge + 0.4, Math.abs(lat));
        col[v * 4] = 1; col[v * 4 + 1] = 1; col[v * 4 + 2] = 1; col[v * 4 + 3] = alpha;
      }
    }

    const index = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let k = 0; k < K; k++) {
        const v0 = r * (K + 1) + k; // this row, k
        const v1 = v0 + 1; // this row, k+1 (to the right)
        const v2 = v0 + K + 1; // next row, k
        const v3 = v2 + 1;
        index.push(v0, v1, v2, v1, v3, v2);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
    geo.setIndex(index);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    group.add(mesh);
  }
  return group;
}
