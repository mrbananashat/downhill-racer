import * as THREE from 'three';
import { mulberry32 } from '../utils/noise.js';
import { smoothstep } from '../utils/math.js';
import { sharedUniforms } from './materials.js';

/**
 * A mountain lake at the bottom of the valley, beyond the finish line, with
 * sailing boats and rowing boats drifting on it.
 *
 * The lake basin itself is carved into the natural terrain by World (using
 * lakeShape below); this file builds the water surface and the boats.
 * In winter the lake is frozen and the boats are ashore for the season.
 */

/** Where the lake sits, relative to the bottom of the trail. */
export function lakeShape(track) {
  let zEnd = Infinity;
  for (let i = 0; i < track.count; i++) zEnd = Math.min(zEnd, track.pz[i]);
  return {
    x: 0, // the valley floor runs along x = 0
    z: zEnd - 330,
    zFloor: zEnd - 60, // below here the mountainside levels out into the basin
    bowl: 270, // metres from zFloor to the deepest point
    rx: 420, // basin radii
    rz: 280,
    depth: 12,
  };
}

/**
 * How the lake reshapes the natural terrain at (x, z).
 * Returns weights for the valley and noise terms plus an extra height.
 */
export function lakeInfluence(lake, grade, x, z) {
  const e = Math.hypot((x - lake.x) / lake.rx, (z - lake.z) / lake.rz);
  const m = smoothstep(1.3, 0.5, e);
  let extra = -lake.depth * smoothstep(1, 0.2, e);
  const u = lake.zFloor - z;
  // The slope levels off and rises again on the far shore: a parabola whose
  // lowest point is `bowl` metres past zFloor (it joins the slope smoothly).
  if (u > 0) extra += (grade / (2 * lake.bowl)) * u * u;
  return { valley: 1 - 0.7 * m, noise: 1 - 0.85 * m, extra };
}

/**
 * Makes a material fade into fog more gently than the rest of the scene, so
 * the lake and boats stay visible from far up the mountain.
 */
function gentleFog(material, factor = 0.4) {
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, r) => {
    prev.call(material, shader, r);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <fog_fragment>',
      `#ifdef USE_FOG
        float gfd = vFogDepth * fogDensity * ${factor.toFixed(2)};
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, 1.0 - exp(-gfd * gfd));
      #endif`
    );
  };
  material.customProgramCacheKey = () => `gentleFog${factor}`;
  return material;
}

/** Tileable ripple normal map built from a few crossing sine waves. */
function rippleNormals(size = 256) {
  const waves = [
    [3, 1, 0.0], [-2, 4, 1.3], [5, -3, 2.1], [1, 7, 0.4], [-7, -2, 2.9], [9, 4, 1.7],
  ];
  const bytes = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let dx = 0;
      let dy = 0;
      for (const [kx, ky, ph] of waves) {
        const a = (Math.PI * 2 * (kx * x + ky * y)) / size + ph;
        const amp = 1 / Math.hypot(kx, ky);
        dx += Math.cos(a) * kx * amp;
        dy += Math.cos(a) * ky * amp;
      }
      const s = 0.09;
      const nx = -dx * s;
      const ny = -dy * s;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      const k = (y * size + x) * 4;
      bytes[k] = (nx * inv * 0.5 + 0.5) * 255;
      bytes[k + 1] = (ny * inv * 0.5 + 0.5) * 255;
      bytes[k + 2] = (inv * 0.5 + 0.5) * 255;
      bytes[k + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Boats (simple low-poly models, sized to read from far up the hill)

function hull(length, width, height, color) {
  // A tapered box: pointed bow, flat transom.
  const g = new THREE.CylinderGeometry(width / 2, width * 0.3, height, 4, 1);
  g.rotateY(Math.PI / 4);
  g.scale(1, 1, length / width);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getZ(i) > length * 0.3) pos.setX(i, pos.getX(i) * 0.25); // bow
  }
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 0.5 }));
}

function makeSailboat(rng) {
  const group = new THREE.Group();
  const hullColors = ['#f4f4f0', '#1c2d4a', '#b8302a', '#f4f4f0'];
  const sailColors = ['#fbfbf7', '#fbfbf7', '#ffd23a', '#ff6a3d', '#7fd3ff'];
  const h = hull(9, 3, 1.4, hullColors[Math.floor(rng() * hullColors.length)]);
  h.position.y = 0.3;
  group.add(h);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 12, 6), new THREE.MeshStandardMaterial({ color: '#d8d8d8', metalness: 0.6, roughness: 0.4 }));
  mast.position.set(0, 6.8, 0.8);
  group.add(mast);
  // Mainsail and jib: flat triangles, double-sided.
  const sailMat = new THREE.MeshStandardMaterial({ color: sailColors[Math.floor(rng() * sailColors.length)], roughness: 0.8, side: THREE.DoubleSide });
  const tri = (pts) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.computeVertexNormals();
    return new THREE.Mesh(g, sailMat);
  };
  group.add(tri([0, 1.4, 0.7, 0, 12.4, 0.75, 0.25, 1.5, -3.6])); // main
  group.add(tri([0, 1.3, 1.0, 0, 10.5, 0.9, 0.1, 1.2, 4.2])); // jib
  group.userData.kind = 'sail';
  return group;
}

function makeRowboat(rng) {
  const group = new THREE.Group();
  const colors = ['#c9562f', '#3d7a5a', '#e8e1cf', '#2f5e8c'];
  const h = hull(4.2, 1.5, 0.7, colors[Math.floor(rng() * colors.length)]);
  h.position.y = 0.15;
  group.add(h);
  // A tiny rower so it reads as a rowing boat.
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.25, 0.5, 3, 6), new THREE.MeshStandardMaterial({ color: '#ffb21a', roughness: 0.8 }));
  body.position.set(0, 0.9, -0.2);
  group.add(body);
  const oarMat = new THREE.MeshStandardMaterial({ color: '#8a6a44', roughness: 0.8 });
  for (const side of [-1, 1]) {
    const oar = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 3.2, 4), oarMat);
    oar.rotation.z = (side * Math.PI) / 2.6;
    oar.position.set(side * 1.1, 0.6, -0.1);
    group.add(oar);
  }
  group.userData.kind = 'row';
  return group;
}

// ---------------------------------------------------------------------------

export class Lake {
  /**
   * @param {object} opts
   *   shape    from lakeShape()
   *   natural  terrain height function (already including the basin)
   *   color    water colour for this trail
   *   frozen   winter ice instead of water
   *   seed     for boat placement
   */
  constructor({ shape, natural, color, frozen, seed }) {
    this.group = new THREE.Group();
    this.group.name = 'lake';
    this.shape = shape;
    this.level = natural(shape.x, shape.z) + 10;
    this.frozen = frozen;
    sharedUniforms.uWaterLevel.value = this.level;

    this.normals = rippleNormals();
    this.normals.repeat.set(60, 60);
    const radius = Math.max(shape.rx, shape.rz) * 1.6;
    const material = gentleFog(
      new THREE.MeshStandardMaterial({
        color: frozen ? '#dbe7f1' : color,
        roughness: frozen ? 0.28 : 0.12,
        metalness: 0,
        normalMap: this.normals,
        normalScale: frozen ? new THREE.Vector2(0.15, 0.15) : new THREE.Vector2(0.7, 0.7),
        envMapIntensity: frozen ? 0.9 : 0.75,
      })
    );
    const water = new THREE.Mesh(new THREE.CircleGeometry(radius, 96), material);
    water.rotation.x = -Math.PI / 2;
    water.position.set(shape.x, this.level, shape.z);
    water.receiveShadow = true;
    this.group.add(water);

    // Boats: placed where the water is deep enough, away from the shore.
    this.boats = [];
    if (!frozen) {
      const rng = mulberry32(seed + 7);
      for (let tries = 0; tries < 400 && this.boats.length < 9; tries++) {
        const a = rng() * Math.PI * 2;
        const r = Math.sqrt(rng()) * 0.85;
        const x = shape.x + Math.cos(a) * shape.rx * r;
        const z = shape.z + Math.sin(a) * shape.rz * r;
        if (natural(x, z) > this.level - 3) continue;
        if (this.boats.some((b) => Math.hypot(b.cx - x, b.cz - z) < 60)) continue;
        const boat = this.boats.length % 3 === 2 ? makeRowboat(rng) : makeSailboat(rng);
        boat.traverse((o) => {
          if (o.isMesh) {
            gentleFog(o.material);
            o.castShadow = true;
          }
        });
        this.group.add(boat);
        this.boats.push({
          mesh: boat,
          cx: x,
          cz: z,
          // Each boat sails slowly around its own loop.
          orbit: 12 + rng() * 30,
          speed: (boat.userData.kind === 'sail' ? 0.05 : 0.03) * (rng() < 0.5 ? 1 : -1),
          phase: rng() * Math.PI * 2,
          bob: rng() * Math.PI * 2,
        });
      }
    }
    this.time = 0;
  }

  update(dt) {
    this.time += dt;
    // Drift the ripples (ice stays still).
    if (!this.frozen) this.normals.offset.set(this.time * 0.004, this.time * 0.0025);
    for (const b of this.boats) {
      const a = b.phase + this.time * b.speed;
      const m = b.mesh;
      m.position.set(b.cx + Math.cos(a) * b.orbit, this.level + Math.sin(this.time * 1.3 + b.bob) * 0.08, b.cz + Math.sin(a) * b.orbit);
      // Face along the loop, heeling over a little with the wind.
      m.rotation.y = -a + (b.speed > 0 ? 0 : Math.PI);
      m.rotation.z = (m.userData.kind === 'sail' ? 0.12 : 0) + Math.sin(this.time * 0.9 + b.bob) * 0.03;
    }
  }
}
