import * as THREE from 'three';

/**
 * Road-circuit paint: white edge lines all the way round, red-and-white
 * kerbs on both edges through the corners, and a chequered start/finish
 * line. Everything is one mesh of thin coloured strips laid on the asphalt.
 */
const RED = new THREE.Color('#d91e24');
const WHITE = new THREE.Color('#f3f3ef');
const BLACK = new THREE.Color('#141414');

export function buildKerbs({ track, terrain, startLine }) {
  const pos = [];
  const col = [];
  const hw = track.halfWidth;
  const h = (x, z, lift) => terrain.heightAt(x, z) + lift;

  /** A strip from lat a to lat b between stations i and i+1 (colour per quad). */
  const quad = (i, a, b, color, lift, raise = 0) => {
    const j = i + 1;
    const corners = [
      [i, a, 0],
      [i, b, raise],
      [j, b, raise],
      [j, a, 0],
    ].map(([k, lat, up]) => {
      const x = track.px[k] + track.rightX(k) * lat;
      const z = track.pz[k] + track.rightZ(k) * lat;
      return [x, h(x, z, lift + up), z];
    });
    for (const t of [0, 1, 2, 0, 2, 3]) {
      pos.push(...corners[t]);
      col.push(color.r, color.g, color.b);
    }
  };

  // Where are the corners? (with a little lead-in and run-out)
  const n = track.count - 1;
  const corner = new Uint8Array(n);
  const reach = Math.round(14 / track.ds);
  for (let i = 0; i < n; i++) {
    if (Math.abs(track.curv[i]) < 0.006) continue;
    for (let k = Math.max(0, i - reach); k <= Math.min(n - 1, i + reach); k++) corner[k] = 1;
  }

  for (let i = 0; i < n; i++) {
    // White lines just inside each edge.
    quad(i, -hw + 0.25, -hw + 0.45, WHITE, 0.045);
    quad(i, hw - 0.45, hw - 0.25, WHITE, 0.045);
    if (corner[i]) {
      // Kerbs: 2.5 m stripes, a little raised towards the track.
      const stripe = Math.floor((i * track.ds) / 2.5) % 2 ? RED : WHITE;
      quad(i, hw - 0.2, hw + 1.1, stripe, 0.05, -0.03);
      quad(i, -hw - 1.1, -hw + 0.2, stripe, 0.05, 0.03);
    }
  }

  // Chequered start/finish line: 8 squares deep, the full width across.
  const squares = 16;
  const deep = 3;
  for (let r = 0; r < deep; r++) {
    const i = startLine + r;
    for (let q = 0; q < squares; q++) {
      const a = -hw + (2 * hw * q) / squares;
      const b = -hw + (2 * hw * (q + 1)) / squares;
      quad(i, a, b, (q + r) % 2 ? BLACK : WHITE, 0.05);
    }
  }
  // Grid boxes: a short white bar in front of each starting slot.
  for (const [ahead, lat] of [[-1, 1.3], [-1, -1.3], [-5, 1.3], [-5, -1.3], [-9, 0]]) {
    const i = startLine + ahead;
    quad(i, lat - 0.8, lat + 0.8, WHITE, 0.05);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.6,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  mesh.name = 'kerbs';
  return mesh;
}
