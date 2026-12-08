import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { createNoise2D, mulberry32 } from '../utils/noise.js';
import { nextFrame } from '../utils/math.js';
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
    this.natural = (x, z) => {
      const L = lake ? lakeInfluence(lake, trail.grade, x, z) : NO_LAKE;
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
    this.track = new Track({ rng, length: trail.length, halfWidth: trail.halfWidth, wander: trail.wander, berm: trail.berm });
    lake = this.lakeShape = lakeShape(this.track);
    this.track.computeProfile(this.natural);

    onProgress(0.3, 'Sculpting the mountain');
    await nextFrame();
    const terrainMat = createTerrainMaterial(this.textures);
    this.terrain = new Terrain({
      track: this.track,
      natural: this.natural,
      material: terrainMat,
      ...CONFIG.terrain,
    });
    scene.add(this.terrain.group);
    const far = buildFarTerrain({ natural: this.natural, inner: this.terrain, material: terrainMat });
    scene.add(far.mesh);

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
      // Twistier trails accept slightly gentler bends, but never real corners.
      straightness: 0.012 * Math.min(1.2, Math.max(1, trail.wander) ** 2),
    });
    scene.add(this.jumps.group);
    scene.add(buildTrailSurface({ track: this.track, terrain: this.terrain, textures: this.textures, noise }));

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
        snowLine: season.mountainSnow,
        forestColor: season.mountainForest,
      })
    );

    this.lighting = new Lighting(scene);
    this.lighting.setSeason(season);
    this.weather = new Weather(scene, season.weather);

    // Start and finish arches.
    this.startGateIndex = CONFIG.startIndex + 7;
    this.finishIndex = this.track.count - 40;
    scene.add(buildGate({ track: this.track, terrain: this.terrain, i: this.startGateIndex, text: trail.gate ?? 'RIDGELINE', style: 'start' }));
    scene.add(buildGate({ track: this.track, terrain: this.terrain, i: this.finishIndex, text: 'FINISH', style: 'finish' }));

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
