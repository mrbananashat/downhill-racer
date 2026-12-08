import * as THREE from 'three';
import { mulberry32, tileableFbm } from '../utils/noise.js';
import { clamp, lerp } from '../utils/math.js';

/**
 * Procedurally painted, seamlessly tiling textures (colour + normal maps).
 * Generated at load time, so the game ships no third-party image assets.
 */
export function createTextures(seed, size = 512, surface = 'dirt') {
  const rng = mulberry32(seed);
  const dirtBase = paintDirtBase(rng, size, SURFACES[surface] ?? SURFACES.dirt);
  // Tarmac is only for the track itself; bare ground round it is sandy soil.
  const groundBase = surface === 'asphalt' ? paintDirtBase(rng, size, SURFACES.sandgravel) : dirtBase;
  return {
    grass: paintGrass(rng, size),
    rock: paintRock(rng, size),
    dirt: finish(cloneLayer(groundBase), size, 3.5),
    trail: finish(addRuts(cloneLayer(dirtBase), rng, size), size, 4.5),
    macro: paintMacro(rng, 256),
  };
}

// ---------------------------------------------------------------------------
// Helpers: a "layer" is { col: Float32Array (rgb 0..1), h: Float32Array height }

function makeLayer(size) {
  return { col: new Float32Array(size * size * 3), h: new Float32Array(size * size) };
}

function cloneLayer(layer) {
  return { col: layer.col.slice(), h: layer.h.slice() };
}

const rgb = (r, g, b) => [r / 255, g / 255, b / 255];

function toDataTexture(bytes, size, srgb) {
  const tex = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Converts a layer into { map, normalMap } textures. */
function finish(layer, size, normalStrength) {
  const colBytes = new Uint8Array(size * size * 4);
  for (let k = 0; k < size * size; k++) {
    colBytes[k * 4] = clamp(layer.col[k * 3] * 255, 0, 255);
    colBytes[k * 4 + 1] = clamp(layer.col[k * 3 + 1] * 255, 0, 255);
    colBytes[k * 4 + 2] = clamp(layer.col[k * 3 + 2] * 255, 0, 255);
    colBytes[k * 4 + 3] = 255;
  }
  const nBytes = new Uint8Array(size * size * 4);
  const h = layer.h;
  for (let y = 0; y < size; y++) {
    const yu = ((y + 1) % size) * size;
    const yd = ((y - 1 + size) % size) * size;
    for (let x = 0; x < size; x++) {
      const xl = (x - 1 + size) % size;
      const xr = (x + 1) % size;
      const dx = (h[y * size + xr] - h[y * size + xl]) * normalStrength;
      const dy = (h[yu + x] - h[yd + x]) * normalStrength;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const k = (y * size + x) * 4;
      nBytes[k] = (-dx * inv * 0.5 + 0.5) * 255;
      nBytes[k + 1] = (-dy * inv * 0.5 + 0.5) * 255;
      nBytes[k + 2] = (inv * 0.5 + 0.5) * 255;
      nBytes[k + 3] = 255;
    }
  }
  return { map: toDataTexture(colBytes, size, true), normalMap: toDataTexture(nBytes, size, false) };
}

/** Stamps a small rounded stone into a layer (wrapping at the edges). */
function stampPebble(layer, size, cx, cy, r, color, heightScale) {
  const ri = Math.ceil(r);
  for (let dy = -ri; dy <= ri; dy++) {
    for (let dx = -ri; dx <= ri; dx++) {
      const d = Math.sqrt(dx * dx + dy * dy) / r;
      if (d > 1) continue;
      const x = (((cx + dx) % size) + size) % size;
      const y = (((cy + dy) % size) + size) % size;
      const k = y * size + x;
      const dome = Math.sqrt(1 - d * d);
      const light = 0.75 + 0.35 * dome + (dx + dy < 0 ? 0.08 : -0.06);
      const edge = clamp((1 - d) * 3, 0, 1);
      for (let c = 0; c < 3; c++) {
        layer.col[k * 3 + c] = lerp(layer.col[k * 3 + c], color[c] * light, edge);
      }
      layer.h[k] += dome * heightScale;
    }
  }
}

// ---------------------------------------------------------------------------

/**
 * Trail surfaces. Loamy dirt has a few pebbles; gravel is mostly stones,
 * packed into a finer base.
 *   pebbles – how many stones (per 512² texture)
 *   size    – [min, random extra] stone radius in pixels
 *   stones  – stone colours (RGB 0..255), picked at random
 */
const SURFACES = {
  dirt: {
    dark: [78, 56, 38],
    light: [146, 112, 80],
    pebbles: 520,
    size: [1.3, 5],
    stones: [[128, 118, 104], [150, 120, 90]],
  },
  gravel: {
    // Grey alpine scree.
    dark: [92, 88, 82],
    light: [150, 144, 134],
    pebbles: 3400,
    size: [1.0, 3.6],
    stones: [[168, 164, 156], [122, 118, 112], [182, 176, 162], [140, 126, 112], [98, 96, 94]],
  },
  sandgravel: {
    // Warm, sandy river gravel.
    dark: [120, 96, 70],
    light: [190, 160, 120],
    pebbles: 2600,
    size: [1.0, 3.2],
    stones: [[206, 186, 152], [168, 140, 108], [150, 132, 118], [214, 204, 186], [176, 120, 84]],
  },
  redclay: {
    // Baked desert clay with sandstone chips.
    dark: [128, 62, 40],
    light: [198, 118, 80],
    pebbles: 900,
    size: [1.2, 4.2],
    stones: [[190, 120, 90], [214, 160, 120], [150, 84, 60], [226, 196, 160]],
  },
  darkloam: {
    // Wet, dark forest loam with roots and few stones.
    dark: [44, 32, 24],
    light: [104, 78, 56],
    pebbles: 260,
    size: [1.3, 4],
    stones: [[96, 90, 82], [120, 100, 80]],
  },
  asphalt: {
    // Race-track tarmac: dark, fine, with tiny pale aggregate.
    dark: [40, 41, 44],
    light: [72, 73, 77],
    pebbles: 9000,
    size: [0.5, 1],
    stones: [[120, 120, 122], [92, 92, 96], [150, 148, 144]],
  },
  mxdirt: {
    // Groomed motocross dirt: smooth, rich brown, almost no stones.
    dark: [92, 64, 42],
    light: [160, 122, 86],
    pebbles: 140,
    size: [1, 3],
    stones: [[140, 120, 100]],
  },
};

function paintDirtBase(rng, size, look) {
  const layer = makeLayer(size);
  const big = tileableFbm(rng, size, 4, 7, 0.55);
  const clumps = tileableFbm(rng, size, 16, 4, 0.5);
  const dark = rgb(...look.dark);
  const light = rgb(...look.light);
  for (let k = 0; k < size * size; k++) {
    const grain = rng();
    const t = clamp(big[k] * 0.75 + clumps[k] * 0.35 - 0.05, 0, 1);
    const shade = 0.9 + grain * 0.18;
    for (let c = 0; c < 3; c++) layer.col[k * 3 + c] = lerp(dark[c], light[c], t) * shade;
    layer.h[k] = big[k] * 0.5 + clumps[k] * 0.35 + grain * 0.06;
  }
  const scale = size / 512;
  for (let p = 0; p < look.pebbles * scale * scale; p++) {
    const tone = 0.55 + rng() * 0.55;
    const base = look.stones[Math.floor(rng() * look.stones.length)];
    const stone = rgb(base[0] * tone, base[1] * tone, base[2] * tone);
    const r = (look.size[0] + rng() ** 2 * look.size[1]) * scale;
    stampPebble(layer, size, Math.floor(rng() * size), Math.floor(rng() * size), r, stone, 0.12 * r);
  }
  return layer;
}

/** Adds two compacted tyre lines down the middle of the trail texture. */
function addRuts(layer, rng, size) {
  const wobble = tileableFbm(rng, size, 4, 3, 0.5);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = y * size + x;
      const u = x / size + (wobble[k] - 0.5) * 0.05;
      const rut = Math.exp(-((u - 0.4) ** 2) / 0.0012) + Math.exp(-((u - 0.6) ** 2) / 0.0012);
      const packed = Math.exp(-((u - 0.5) ** 2) / 0.02);
      const darken = 1 - rut * 0.22 + packed * 0.05;
      for (let c = 0; c < 3; c++) layer.col[k * 3 + c] *= darken;
      layer.h[k] -= rut * 0.35;
    }
  }
  return layer;
}

function paintGrass(rng, size) {
  const layer = makeLayer(size);
  const base = tileableFbm(rng, size, 6, 5, 0.5);
  const dry = tileableFbm(rng, size, 3, 4, 0.5);
  const dark = rgb(38, 58, 22);
  const mid = rgb(74, 100, 38);
  const straw = rgb(120, 118, 58);
  for (let k = 0; k < size * size; k++) {
    const t = base[k];
    const drift = clamp((dry[k] - 0.6) * 2.5, 0, 0.6);
    for (let c = 0; c < 3; c++) {
      layer.col[k * 3 + c] = lerp(lerp(dark[c], mid[c], t), straw[c], drift) * (0.85 + rng() * 0.2);
    }
    layer.h[k] = t * 0.3;
  }
  // Thousands of short blades for a fibrous look up close.
  const bladeCount = Math.floor(16000 * (size / 512) ** 2);
  const light = rgb(118, 146, 58);
  for (let b = 0; b < bladeCount; b++) {
    const x0 = rng() * size;
    const y0 = rng() * size;
    const ang = -Math.PI / 2 + (rng() - 0.5) * 1.3;
    const len = (4 + rng() * 9) * (size / 512);
    const tone = rng();
    const colr = tone < 0.08 ? straw : tone < 0.55 ? light : mid;
    const steps = Math.ceil(len * 1.5);
    for (let s = 0; s <= steps; s++) {
      const f = s / steps;
      const x = ((Math.floor(x0 + Math.cos(ang) * len * f) % size) + size) % size;
      const y = ((Math.floor(y0 + Math.sin(ang) * len * f) % size) + size) % size;
      const k = y * size + x;
      const a = 0.55 * (0.4 + f * 0.6);
      for (let c = 0; c < 3; c++) layer.col[k * 3 + c] = lerp(layer.col[k * 3 + c], colr[c] * (0.7 + f * 0.4), a);
      layer.h[k] += 0.08 * f;
    }
  }
  return finish(layer, size, 3);
}

function paintRock(rng, size) {
  const layer = makeLayer(size);
  const base = tileableFbm(rng, size, 3, 7, 0.58);
  const crackN = tileableFbm(rng, size, 6, 4, 0.5);
  const lichen = tileableFbm(rng, size, 8, 3, 0.5);
  const dark = rgb(84, 82, 78);
  const light = rgb(160, 156, 147);
  const moss = rgb(104, 118, 62);
  for (let k = 0; k < size * size; k++) {
    const ridge = 1 - Math.abs(crackN[k] * 2 - 1);
    const crack = clamp((ridge - 0.9) * 12, 0, 1);
    const l = clamp((lichen[k] - 0.66) * 4, 0, 0.7);
    const warm = (crackN[k] - 0.5) * 0.06;
    const shade = (1 - crack * 0.55) * (0.92 + rng() * 0.12);
    const c0 = lerp(dark[0], light[0], base[k]) + warm;
    const c1 = lerp(dark[1], light[1], base[k]);
    const c2 = lerp(dark[2], light[2], base[k]) - warm;
    layer.col[k * 3] = lerp(c0, moss[0], l) * shade;
    layer.col[k * 3 + 1] = lerp(c1, moss[1], l) * shade;
    layer.col[k * 3 + 2] = lerp(c2, moss[2], l) * shade;
    layer.h[k] = base[k] - crack * 0.25;
  }
  return finish(layer, size, 5);
}

/** Large-scale greyscale variation used to break up tiling on the terrain. */
function paintMacro(rng, size) {
  const n = tileableFbm(rng, size, 3, 5, 0.55);
  const bytes = new Uint8Array(size * size * 4);
  for (let k = 0; k < size * size; k++) {
    const v = n[k] * 255;
    bytes[k * 4] = v; bytes[k * 4 + 1] = v; bytes[k * 4 + 2] = v; bytes[k * 4 + 3] = 255;
  }
  return toDataTexture(bytes, size, false);
}
