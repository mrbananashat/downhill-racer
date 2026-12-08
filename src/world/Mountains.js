import * as THREE from 'three';
import { SKY } from './Sky.js';
import { clamp, smoothstep } from '../utils/math.js';

/**
 * A ring of distant snow-capped peaks around the whole valley.
 * Atmospheric haze is applied per vertex (after lighting) so they fade into
 * the sky colour with distance.
 */
export function buildMountains({ noise, center, baseY, ground, snowLine = 480, forestColor = '#2c4128' }) {
  const seg = 520; // detailed enough for crisp ridgelines
  const rings = 46;
  const r0 = 1900;
  const r1 = 4300;
  const verts = (seg + 1) * (rings + 1);
  const pos = new Float32Array(verts * 3);
  const haze = new Float32Array(verts);

  const ridged = (x, z, f) => {
    const v = 1 - Math.abs(noise(x * f, z * f));
    return v * v;
  };

  for (let ri = 0; ri <= rings; ri++) {
    const t = ri / rings;
    const r = r0 + (r1 - r0) * t ** 1.15;
    for (let si = 0; si <= seg; si++) {
      const a = (si / seg) * Math.PI * 2;
      const x = center.x + Math.cos(a) * r;
      const z = center.z + Math.sin(a) * r;
      // Broad massifs, sharp ridgelines along them, then gullies and crags.
      // (Squared ridged noise alone made a row of needles.)
      const mass = THREE.MathUtils.clamp(0.55 + 0.6 * noise(x / 1500 + 7, z / 1500), 0, 1);
      const ridge = ridged(x, z, 1 / 620);
      const peaks =
        mass * mass * 520 +
        ridge * 380 * (0.35 + mass) +
        ridged(x + 500, z, 1 / 230) * 110 * (0.3 + mass) +
        ridged(x - 900, z + 300, 1 / 90) * 28 * (0.3 + mass) +
        noise(x / 45, z / 45) * 8;
      let h = baseY + peaks * smoothstep(0, 0.22, t) + t * 280 - (1 - smoothstep(0, 0.1, t)) * 60;
      // The inner rim follows the ground, so there is never a gap between the
      // valley (which falls away down the trail) and the foot of the peaks.
      if (ground) h = THREE.MathUtils.lerp(ground(x, z) - 6, h, smoothstep(0, 0.16, t));
      const v = ri * (seg + 1) + si;
      pos[v * 3] = x;
      pos[v * 3 + 1] = h;
      pos[v * 3 + 2] = z;
      // Feet of the range melt into the valley haze; summits stay crisper.
      const foot = 1 - smoothstep(0, 0.28, t);
      const lowness = smoothstep(260, 0, h - baseY); // low slopes sit in the haze too
      haze[v] = clamp(Math.max(0.42 + t * 0.42, 0.9 * Math.max(foot, lowness * 0.85)), 0, 0.92);
    }
  }

  const index = [];
  for (let ri = 0; ri < rings; ri++) {
    for (let si = 0; si < seg; si++) {
      const a = ri * (seg + 1) + si;
      const b = a + seg + 1;
      index.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aHaze', new THREE.BufferAttribute(haze, 1));
  geo.setIndex(index);
  geo.computeVertexNormals();

  // Colour by altitude and slope: forest, rock, snow.
  const n = geo.attributes.normal;
  const col = new Float32Array(verts * 3);
  const forest = new THREE.Color(forestColor);
  const rock = new THREE.Color('#77777a');
  const rockDark = new THREE.Color('#4a4a50');
  const snow = new THREE.Color('#f4f7fb');
  const c = new THREE.Color();
  for (let v = 0; v < verts; v++) {
    const y = pos[v * 3 + 1] - baseY;
    const up = n.getY(v);
    const jitter = noise(pos[v * 3] / 90, pos[v * 3 + 2] / 90) * 70;
    const streak = noise(pos[v * 3] / 25, pos[v * 3 + 2] / 25); // rock bands
    c.copy(forest).lerp(rock, clamp(smoothstep(180, 330, y + jitter) * 0.9 + (1 - up) * 0.4, 0, 1));
    c.lerp(rockDark, clamp((1 - up) * 0.9 + streak * 0.25, 0, 0.7) * smoothstep(150, 260, y));
    // Snow settles on gentle slopes and in gullies, and is blown off steep faces.
    const snowAmt = smoothstep(snowLine, snowLine + 80, y + jitter) * smoothstep(0.42 + streak * 0.08, 0.66, up);
    c.lerp(snow, snowAmt);
    col[v * 3] = c.r; col[v * 3 + 1] = c.g; col[v * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));

  const hazeColor = {};
  new THREE.Color(SKY.horizon).getRGB(hazeColor, THREE.SRGBColorSpace);
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, fog: false });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHaze = { value: new THREE.Vector3(hazeColor.r, hazeColor.g, hazeColor.b) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aHaze;\nvarying float vHaze;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHaze = aHaze;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uHaze;\nvarying float vHaze;')
      .replace('#include <fog_fragment>', 'gl_FragColor.rgb = mix(gl_FragColor.rgb, uHaze, vHaze);');
  };

  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'mountains';
  return mesh;
}
