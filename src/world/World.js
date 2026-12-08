import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { createNoise2D, mulberry32 } from '../utils/noise.js';
import { nextFrame, smoothstep } from '../utils/math.js';
import { Track } from './Track.js';
import { Terrain, buildFarTerrain } from './Terrain.js';
import { createTextures } from './Textures.js';
import { createTerrainMaterial, addTriplanar, addSnow, sharedUniforms } from './materials.js';
import { buildTrailSurface } from './TrailSurface.js';
import { Jumps } from './Jumps.js';
import { Vegetation } from './Vegetation.js';
import { createSkyDome, createEnvironment, setSky, SKY } from './Sky.js';
import { seasonSky } from './Seasons.js';
import { Weather } from '../effects/Weather.js';
import { buildMountains } from './Mountains.js';
import { Lighting } from './Lighting.js';
import { buildGate } from './Gates.js';
import { Lake, lakeShape, lakeInfluence } from './Lake.js';
import { Crowd } from './Crowd.js';
import { Birds } from './Birds.js';
import { CIRCUITS, circuitControlPoints } from './Circuits.js';
import { buildKerbs } from './Kerbs.js';
import { Streams } from './Streams.js';

const NO_LAKE = { valley: 1, noise: 1, extra: 0 };

/**
 * Builds and owns everything in the environment: trail, terrain, forest,
 * sky, lighting. Also answers physics questions (ground height, obstacles).
 */
export class World {
  /**
   * @param {object} trail  an entry from TRAILS (config.js)
   * @param {object} season an entry from SEASONS (Seasons.js)
   */
  constructor(scene, renderer, quality, trail, season) {
    this.scene = scene;
    this.renderer = renderer;
    this.quality = quality;
    this.trail = trail;
    this.season = season;
  }

  /** Generates the world step by step, reporting progress for the loading bar. */
  async build(onProgress) {
    const trail = this.trail;
    const season = this.season;
    const rng = mulberry32(trail.seed);
    const noise = createNoise2D(mulberry32(trail.seed + 1));
    const scene = this.scene;

    // Season look: sky palette, grass colour and snow cover (shared uniforms).
    setSky(seasonSky(season));
    sharedUniforms.uSnow.value = season.snow;
    sharedUniforms.uGrassTint.value.set(...season.grassTint);
    const relief = trail.relief;
    sharedUniforms.uWaterLevel.value = -1e5;
    let lake = null; // set once the trail is known (the basin lies past its end)

    // The natural mountainside: a long descent, a valley, and layered noise.
    // (Circuits: rolling hills shaped round the track instead – see below.)
    let circuitGround = null;
    let streams = null; // once planned, their channels are dug into the ground
    this.natural = (x, z) => {
      const h = baseGround(x, z);
      return streams ? streams.carve(h, x, z) : h;
    };
    const baseGround = (x, z) => {
      const L = lake ? lakeInfluence(lake, trail.grade, x, z) : NO_LAKE;
      if (circuitGround) return circuitGround(x, z) * L.noise + L.extra * 0.5;
      const valley = (0.0016 * x * x) / (1 + Math.abs(x) / 120);
      return (
        trail.grade * z +
        valley * L.valley +
        (noise(x / 260, z / 260) * 26 + noise(x / 95 + 13, z / 95) * 8 + noise(x / 32, z / 32 + 7) * 2) * relief * L.noise +
        L.extra
      );
    };

    onProgress(0.05, 'Mixing paints');
    await nextFrame();
    this.textures = createTextures(trail.seed + 2, this.quality.textureSize, trail.surface);

    onProgress(0.2, 'Surveying the trail');
    await nextFrame();
    const circuit = trail.circuit ? circuitControlPoints(CIRCUITS[trail.circuit], CONFIG.startIndex + 7) : null;
    this.track = new Track({ rng, length: trail.length, halfWidth: trail.halfWidth, wander: trail.wander, berm: trail.berm, circuit });
    lake = this.lakeShape = lakeShape(this.track);
    this.track.computeProfile(this.natural);
    if (circuit) circuitGround = makeCircuitGround(this.track, noise, relief);
    // Streams (their own random numbers, so jumps and trees stay where they were).
    this.streams = new Streams({
      track: this.track,
      ground: baseGround,
      rng: mulberry32(trail.seed + 77),
      lake: this.lakeShape,
      circuit: !!circuit,
      frozen: season.snow > 0.5,
      finishIndex: circuit ? this.track.lapEnd : this.track.count - 40,
    });
    streams = this.streams;

    onProgress(0.3, 'Sculpting the mountain');
    await nextFrame();
    const terrainMat = createTerrainMaterial(this.textures);
    this.terrain = new Terrain({
      track: this.track,
      natural: this.natural,
      material: terrainMat,
      carve: (h, x, z) => this.streams.carve(h, x, z),
      ...CONFIG.terrain,
    });
    scene.add(this.terrain.group);
    const far = buildFarTerrain({ natural: this.natural, inner: this.terrain, material: terrainMat });
    scene.add(far.mesh);
    scene.add(this.streams.buildMesh(this.terrain));

    // The lake in the basin below the finish.
    this.lake = new Lake({
      shape: this.lakeShape,
      natural: this.natural,
      color: trail.lakeColor,
      frozen: season.snow > 0.5,
      seed: trail.seed,
    });
    scene.add(this.lake.group);


    onProgress(0.5, 'Digging the trail');
    await nextFrame();
    const jumpMat = addTriplanar(
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }),
      this.textures.dirt.map,
      0.3
    );
    addSnow(jumpMat, 0.7, 0.4);
    this.jumps = new Jumps({
      track: this.track,
      terrain: this.terrain,
      rng,
      material: jumpMat,
      gap: trail.jumpGap,
      scale: trail.jumpScale,
      kind: trail.features,
      avoid: this.streams.fords.map((f) => f.i),
      // Twistier trails accept slightly gentler bends, but never real corners.
      straightness: 0.012 * Math.min(1.2, Math.max(1, trail.wander) ** 2),
    });
    scene.add(this.jumps.group);
    scene.add(buildTrailSurface({ track: this.track, terrain: this.terrain, textures: this.textures, noise, clean: !!circuit }));
    if (circuit) scene.add(buildKerbs({ track: this.track, terrain: this.terrain, startLine: this.track.startLine }));

    onProgress(0.6, 'Planting the forest');
    await nextFrame();
    this.vegetation = new Vegetation({
      track: this.track,
      terrain: this.terrain,
      jumps: this.jumps,
      rng,
      noise,
      textures: this.textures,
      quality: this.quality,
      farBounds: far.bounds,
      season,
      trail,
      waterLevel: this.lake.level,
      wet: (x, z, m) => this.streams.wet(x, z, m),
    });
    scene.add(this.vegetation.group);

    onProgress(0.85, 'Raising the peaks');
    await nextFrame();
    this.sky = createSkyDome();
    scene.add(this.sky);
    scene.environment = createEnvironment(this.renderer, this.sky);
    scene.environmentIntensity = 0.55;
    scene.fog = new THREE.FogExp2(SKY.horizon, season.fog);

    const mid = Math.floor(this.track.count / 2);
    scene.add(
      buildMountains({
        noise,
        center: new THREE.Vector3(this.track.px[mid], 0, this.track.pz[mid]),
        baseY: this.track.height[mid] - 40,
        ground: this.natural,
        snowLine: circuit ? 1e4 : season.mountainSnow, // no snowy alps in the Algarve
        forestColor: season.mountainForest,
      })
    );

    this.lighting = new Lighting(scene);
    this.lighting.setSeason(season);
    this.weather = new Weather(scene, season.weather);

    // Start and finish arches.
    // (A circuit has one gantry: the lap ends where it started.)
    this.startGateIndex = circuit ? this.track.startLine : CONFIG.startIndex + 7;
    this.finishIndex = circuit ? this.track.lapEnd : this.track.count - 40;
    scene.add(buildGate({ track: this.track, terrain: this.terrain, i: this.startGateIndex, text: trail.gate ?? 'RIDGELINE', style: 'start' }));
    if (!circuit) scene.add(buildGate({ track: this.track, terrain: this.terrain, i: this.finishIndex, text: 'FINISH', style: 'finish' }));

    // Spectators at the kickers and the finish, and birds in the sky.
    this.crowd = new Crowd({
      track: this.track,
      terrain: this.terrain,
      jumps: this.jumps,
      colliders: this.vegetation.colliders,
      waterLevel: this.lake.level,
      startIndex: this.startGateIndex,
      finishIndex: this.finishIndex,
      seed: trail.seed,
      winter: season.snow > 0.5,
      wet: (x, z) => this.streams.wet(x, z, 2.5),
      ...(circuit ? circuitCrowds(this.track) : {}),
    });
    scene.add(this.crowd.group);
    this.birds = new Birds({ track: this.track, ground: this.natural, lake: this.lake, seed: trail.seed, winter: season.snow > 0.5 });
    scene.add(this.birds.group);

    onProgress(1, 'Ready');
  }

  /** Height of everything you can ride on (terrain + jumps) at (x, z). */
  groundHeight(x, z) {
    return this.terrain.heightAt(x, z) + this.jumps.heightAt(x, z);
  }

  /**
   * Returns the first obstacle within `radius` of (x, z), or null.
   * `y` is the bottom of the bike: anything lower than that is flown over.
   */
  hitObstacle(x, z, radius, y = -Infinity) {
    let hit = null;
    this.vegetation.colliders.query(x, z, (o) => {
      if (y > o.top) return false; // clear over the top
      const dx = x - o.x;
      const dz = z - o.z;
      const r = o.r + radius;
      if (dx * dx + dz * dz < r * r) {
        hit = o;
        return true;
      }
      return false;
    });
    return hit ?? this.crowd.hit(x, z, radius, y);
  }

  /** Per-frame updates: wind, sky, and the sun's shadow box. */
  update(dt, camera, focus) {
    sharedUniforms.uTime.value += dt;
    this.sky.material.uniforms.uTime.value = sharedUniforms.uTime.value;
    this.sky.position.copy(camera.position);
    this.lighting.update(focus);
    this.weather.update(dt, camera);
    this.vegetation.update(camera.position);
    this.lake.update(dt);
    this.streams.update(dt);
    this.crowd.update(dt, focus);
    this.birds.update(dt);
  }

  /** Frees GPU memory for everything in the scene except `keep` objects. */
  dispose(keep = []) {
    const keepSet = new Set();
    for (const k of keep) k.traverse((o) => keepSet.add(o));
    const textures = new Set();
    this.scene.traverse((o) => {
      if (keepSet.has(o)) return;
      o.geometry?.dispose();
      for (const m of [].concat(o.material ?? [])) {
        for (const v of Object.values(m)) if (v?.isTexture) textures.add(v);
        m.dispose();
      }
      if (o.isLight && o.shadow?.map) o.shadow.map.dispose();
    });
    for (const t of Object.values(this.textures)) {
      if (t.isTexture) textures.add(t);
      else for (const v of Object.values(t)) if (v?.isTexture) textures.add(v);
    }
    for (const t of textures) t.dispose();
    this.vegetation.dispose();
    this.scene.environment?.dispose();
  }
}

/**
 * Circuits: the land round the track. Near the tarmac the ground follows
 * the track's own hills (an average of nearby track heights); further out it
 * rolls into bigger hills, so the circuit sits in a valley.
 */
function makeCircuitGround(track, noise, relief) {
  const cell = 20;
  const pad = 900;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < track.count; i++) {
    minX = Math.min(minX, track.px[i]); maxX = Math.max(maxX, track.px[i]);
    minZ = Math.min(minZ, track.pz[i]); maxZ = Math.max(maxZ, track.pz[i]);
  }
  minX -= pad; minZ -= pad;
  const nx = Math.ceil((maxX + pad - minX) / cell) + 1;
  const nz = Math.ceil((maxZ + pad - minZ) / cell) + 1;
  const base = new Float32Array(nx * nz);
  const far = new Float32Array(nx * nz);
  const step = Math.max(1, Math.round(6 / track.ds));
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = minX + i * cell;
      const z = minZ + j * cell;
      let sw = 0, sh = 0, md = Infinity;
      for (let k = 0; k < track.count; k += step) {
        const d2 = (x - track.px[k]) ** 2 + (z - track.pz[k]) ** 2;
        const w = 1 / (d2 + 400) ** 2;
        sw += w;
        sh += w * track.height[k];
        if (d2 < md) md = d2;
      }
      base[j * nx + i] = sh / sw;
      far[j * nx + i] = Math.sqrt(md);
    }
  }
  const sample = (arr, x, z) => {
    const fx = Math.min(nx - 1.001, Math.max(0, (x - minX) / cell));
    const fz = Math.min(nz - 1.001, Math.max(0, (z - minZ) / cell));
    const i = Math.floor(fx), j = Math.floor(fz);
    const u = fx - i, v = fz - j;
    const a = arr[j * nx + i], b = arr[j * nx + i + 1], c = arr[(j + 1) * nx + i], d = arr[(j + 1) * nx + i + 1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  return (x, z) => {
    const d = sample(far, x, z);
    const near = smoothstep(15, 140, d);
    const hills = smoothstep(120, 700, d) * (45 + noise(x / 520, z / 520) * 40);
    return sample(base, x, z) + (noise(x / 180, z / 180) * 7 + noise(x / 60 + 5, z / 60) * 1.5) * relief * near + hills;
  };
}

/** Circuits: fans packed along the pit straight and at the tightest corners. */
function circuitCrowds(track) {
  const per = (m) => Math.round(m / track.ds);
  const lines = [];
  // Find the tightest corners (local peaks of curvature), keep the best few.
  const peaks = [];
  for (let i = per(60); i < track.lapEnd - per(60); i++) {
    const c = Math.abs(track.curv[i]);
    if (c < 0.012) continue;
    let peak = true;
    for (let k = i - per(40); k <= i + per(40) && peak; k++) if (Math.abs(track.curv[k]) > c) peak = false;
    if (peak) peaks.push({ i, c });
  }
  peaks.sort((a, b) => b.c - a.c);
  for (const p of peaks.slice(0, 6)) {
    const inside = track.curv[p.i] > 0 ? -1 : 1; // steering left (+curv) → inside is the left
    lines.push({ i0: p.i - per(40), i1: p.i + per(40), side: -inside, rows: 3, every: 1.8, back: 26 });
    lines.push({ i0: p.i - per(20), i1: p.i + per(20), side: inside, rows: 2, every: 2.2, back: 9 });
  }
  return { standBack: 6, extraLines: lines, startIndex: -1000 };
}
