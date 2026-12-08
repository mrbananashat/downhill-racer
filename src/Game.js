import * as THREE from 'three';
import { CONFIG, TRAILS, SURFACES, trailById, detectQuality, graphicsPreset } from './config.js';
import { SEASONS, seasonById } from './world/Seasons.js';
import { AudioEngine } from './audio/AudioEngine.js';
import { createRenderer, ResolutionScaler } from './core/Renderer.js';
import { Input } from './core/Input.js';
import { World } from './world/World.js';
import { createVehicleModel } from './vehicles/index.js';
import { CAMERA_MODES } from './camera/ChaseCamera.js';
import { BikeController } from './bike/BikeController.js';
import { ChaseCamera } from './camera/ChaseCamera.js';
import { Dust } from './effects/Dust.js';
import { UI } from './ui/UI.js';
import { Score, FINISH_BONUS } from './gameplay/Score.js';
import { scoreLanding } from './gameplay/Tricks.js';
import { NearMiss } from './gameplay/NearMiss.js';
import { Save } from './gameplay/Save.js';
import { BIKES, computeStats, outfitById, vehicleType, typeId } from './gameplay/Catalog.js';
import { Garage } from './ui/Garage.js';
import { Settings } from './ui/Settings.js';
import { clamp, wrapAngle } from './utils/math.js';

const PHYSICS_STEP = 1 / 120;
// Coins (earned at the end of every run, even a crash – no pickups on the trail).
const POINTS_PER_COIN = 25; // score → coins
const METRES_PER_COIN = 10; // distance ridden → coins
const FINISH_COINS = 150; // for reaching the finish line
const BEST_COINS = 100; // for beating your best score on this trail
const VOLUME = { off: 0, low: 0.3, med: 0.6, high: 1 };

/**
 * Top-level game: owns the renderer, world, bike and UI, and runs the
 * state machine: loading → menu → countdown → playing → finished.
 */
export class Game {
  constructor() {
    this.quality = detectQuality();
    this.ui = new UI();
    this.input = new Input();
    this.save = new Save();
    this.audio = new AudioEngine();
    this.score = new Score((n) => {
      this.ui.notify(n);
      this.scoreSound(n);
    });
    this.renderer = createRenderer(document.getElementById('canvas-root'));
    this.scaler = new ResolutionScaler(this.renderer);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.25, 7000);
    this.state = 'loading';
    this.timer = new THREE.Timer();
    this.tmp = new THREE.Vector3();
    this.tmp2 = new THREE.Vector3();
    window.addEventListener('resize', () => this.onResize());
  }

  async init() {
    // Browsers only start audio after a user gesture.
    const unlock = () => this.audio.unlock();
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    // Every enabled button clicks; "back"-style buttons sound different.
    document.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      const back = b.dataset.act === 'back' || b.classList.contains('ghost');
      this.audio.ui(back ? 'back' : b.closest('.swatches, .seg, .season-row') ? 'select' : 'click');
    });

    await this.loadWorld(this.save.data.trail, this.save.data.season);

    this.input.bindTouch(document.getElementById('touch'));
    this.input.on('pause', () => {
      // Esc backs out of the garage/settings first.
      if (this.overlay === 'garage') this.closeGarage();
      else if (this.overlay === 'settings') this.closeSettings();
      else this.togglePause();
    });
    this.input.on('camera', () => this.nextCamera());
    this.input.on('restart', () => {
      if (this.state === 'playing' || this.state === 'paused' || this.state === 'finished' || this.state === 'countdown') this.startRun();
    });
    this.ui.bind({
      ride: () => this.startRun(),
      resume: () => this.togglePause(),
      restart: () => this.startRun(),
      menu: () => this.toMenu(),
      pause: () => this.togglePause(),
      camera: () => this.nextCamera(),
      garage: () => this.openGarage(),
      settings: () => this.openSettings(),
      trail: (dir) => this.changeTrail(dir),
      season: (id) => this.changeSeason(id),
    });
    this.garage = new Garage(document.getElementById('garage'), this.save, {
      preview: (bikeId, outfitId) => this.buildBikeModel(bikeId, outfitId),
      changed: () => this.ui.setRecords(this.records()),
      purchased: () => this.audio.ui('buy'),
      close: () => this.closeGarage(),
    });
    this.settings = new Settings(document.getElementById('settings'), this.save, {
      changed: () => this.applySettings(),
      close: () => this.closeSettings(),
    });

    this.toMenu();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  // ---------------------------------------------------------------- trails & seasons

  /**
   * Builds (or rebuilds) the world for a trail and season. The bike, camera
   * and effects carry over into the new scene; the old scene is freed.
   */
  async loadWorld(trailId, seasonId) {
    if (this.loading) {
      this.pendingWorld = [trailId, seasonId]; // load the latest pick when done
      return;
    }
    this.loading = true;
    const prevState = this.state;
    this.state = 'loading';
    this.ui.setBusy(true);
    const trail = trailById(trailId);
    const season = seasonById(seasonId);

    const keep = [this.bikeModel?.root, this.dust?.points].filter(Boolean);
    this.world?.dispose(keep);
    const scene = new THREE.Scene();
    const world = new World(scene, this.renderer, this.quality, trail, season);
    await world.build((p, label) => this.ui.setLoading(p, label));
    this.scene = scene;
    this.world = world;
    this.trail = trail;
    this.season = season;

    if (!this.bike) {
      this.bike = new BikeController(world);
      this.chase = new ChaseCamera(this.camera, world);
      this.dust = new Dust(scene);
      this.nearMiss = new NearMiss(world);
    } else {
      this.bike.world = this.chase.world = this.nearMiss.world = world;
      scene.add(this.dust.points);
    }
    const surface = SURFACES[trail.surface] ?? SURFACES.dirt;
    this.bike.grip = season.grip * surface.grip; // snow and loose gravel both slide
    this.bike.trailDrag = trail.drag ?? 1;
    this.dust.material.uniforms.uColor.value.set(season.snow > 0.5 ? '#eef2f7' : surface.dust);
    if (this.bikeModel) scene.add(this.bikeModel.root);
    this.applyLoadout();
    this.applySettings();
    this.resetBike();
    this.bikeModel.update(0, this.bike);
    this.chase.orbit(0, this.bike);
    this.renderer.compile(scene, this.camera);

    this.ui.ready({
      trail,
      index: TRAILS.indexOf(trail),
      season,
      length: this.raceLength(),
      jumps: world.jumps.list.length,
    });
    this.ui.setRide(this.rideBike());
    this.ui.setRecords(this.records());
    this.ui.setBusy(false);
    this.state = prevState === 'loading' ? 'menu' : prevState;
    this.loading = false;

    if (this.pendingWorld) {
      const [t, s] = this.pendingWorld;
      this.pendingWorld = null;
      if (t !== trail.id || s !== season.id) await this.loadWorld(t, s);
    }
  }

  changeTrail(dir) {
    if (this.state !== 'menu' && this.state !== 'loading') return;
    const ids = TRAILS.map((t) => t.id);
    const cur = this.pendingWorld?.[0] ?? this.save.data.trail ?? ids[0];
    const next = ids[(ids.indexOf(cur) + dir + ids.length) % ids.length];
    this.save.setChoice('trail', next);
    this.ui.previewTrail(trailById(next), ids.indexOf(next));
    this.loadWorld(next, this.save.data.season);
  }

  changeSeason(id) {
    if ((this.state !== 'menu' && this.state !== 'loading') || id === this.save.data.season) return;
    this.save.setChoice('season', id);
    this.ui.previewSeason(id);
    this.loadWorld(this.save.data.trail, id);
  }

  // ---------------------------------------------------------------- sound hooks

  scoreSound(n) {
    const a = this.audio;
    if (n.type === 'action') {
      if (n.name === 'Near Miss' || n.name === 'Razor Close') a.nearMiss();
      if (n.kind === 'good' || /flip|360|720|Superman|No Hander|Nothing|Whip|Barrel|Can Can|Air/.test(n.name)) a.trick(n.points, n.kind === 'good');
      a.combo(n.multiplier);
    } else if (n.type === 'bank') a.bank();
    else if (n.type === 'lost') a.comboLost();
  }

  /** What the tyres are rolling on, for the tyre sound. */
  surface() {
    if (this.season.snow > 0.5) return 'snow';
    if (this.bike.offTrack) return 'grass';
    return /gravel/.test(this.trail.surface) ? 'gravel' : 'dirt';
  }

  raceLength() {
    return (this.world.finishIndex - CONFIG.startIndex) * this.world.track.ds;
  }

  resetBike() {
    this.bike.reset(CONFIG.startIndex, 0);
    this.bike.events.length = 0;
  }

  // ---------------------------------------------------------------- states

  toMenu() {
    this.state = 'menu';
    this.audio.setMusicMode('menu');
    this.overlay = null;
    this.ui.inRun = false;
    this.resetBike();
    this.ui.clearToasts();
    this.ui.countdown('');
    this.ui.setRecords(this.records());
    this.world.crowd.reset();
    this.ui.screen('menu');
  }

  // ---------------------------------------------------------------- garage & settings

  /**
   * (Re)builds the 3D bike + rider with a bike's paint and a rider kit.
   * Used for the equipped loadout and for previews in the garage.
   */
  buildBikeModel(bikeId, outfitId) {
    const key = JSON.stringify([bikeId, outfitId, this.save.paint(bikeId)]);
    if (key === this.modelKey) return;
    this.modelKey = key;
    const o = outfitById(outfitId);
    this.bikeModel?.dispose();
    this.bikeModel = createVehicleModel(bikeId, {
      ...this.save.paint(bikeId),
      jersey: o.jersey,
      jerseyAccent: o.jerseyAccent,
      pants: o.pants,
      helmet: o.helmet,
    });
    this.bike.setVehicle(vehicleType(bikeId)); // camera framing for previews too
    this.scene.add(this.bikeModel.root);
    this.bikeModel.update(0, this.bike);
  }

  /**
   * The bike you actually ride. Some trails (the motocross track) only allow
   * certain vehicles: then it's your best one of that kind, or a loaner.
   */
  rideBike() {
    const d = this.save.data;
    const allowed = this.trail?.vehicles;
    if (!allowed || allowed.includes(typeId(d.bike))) return { id: d.bike };
    const fits = BIKES.filter((b) => allowed.includes(b.type ?? 'mtb'));
    const own = fits.filter((b) => d.ownedBikes.includes(b.id)).sort((a, b) => b.price - a.price)[0];
    if (own) return { id: own.id, name: own.name, swapped: true };
    const loan = [...fits].sort((a, b) => a.price - b.price)[0];
    return { id: loan.id, name: loan.name, loaner: true };
  }

  /** Equipped bike, paint, kit and upgrades → model and physics stats. */
  applyLoadout() {
    const d = this.save.data;
    const ride = this.rideBike();
    this.buildBikeModel(ride.id, d.outfit);
    this.bike.setStats(computeStats(ride.id, d.upgrades));
    this.bike.setVehicle(vehicleType(ride.id));
    this.audio?.setVehicle(typeId(ride.id));
    this.ui.setTrickButtons(typeId(ride.id));
    this.ui.setRide(ride);
  }

  applySettings() {
    const s = this.save.settings;
    const preset = graphicsPreset(s.quality, this.quality.mobile);
    this.scaler.configure({ maxRatio: preset.maxRatio, auto: s.resolution === 'auto' });
    this.world.lighting.setShadowSize(preset.shadowMapSize);
    this.chase.shakeScale = s.shake ? 1 : 0;
    this.chase.fovBoost = s.fov === 'wide' ? 8 : 0;
    if (this.chase.mode !== s.camera) this.chase.setMode(s.camera);
    this.ui.setUnits(s.units);
    this.audio.setLevels({ master: VOLUME[s.master] ?? 1, music: VOLUME[s.music] ?? 0.6, sfx: VOLUME[s.sfx] ?? 1 });
  }

  /** Switches to the next camera view (while riding) and remembers it. */
  nextCamera() {
    if (!['playing', 'countdown', 'finished'].includes(this.state)) return;
    const i = CAMERA_MODES.findIndex((m) => m.id === this.chase.mode);
    const next = CAMERA_MODES[(i + 1) % CAMERA_MODES.length];
    this.save.setSetting('camera', next.id);
    this.chase.setMode(next.id);
    this.ui.cameraName(next.name);
    this.audio.ui('select');
  }

  openGarage() {
    if (this.state !== 'menu') return;
    this.overlay = 'garage';
    this.garage.open();
    this.ui.screen('garage');
    this.chase.orbitTarget = this.camera.aspect < 1 ? 4.9 : 4.3; // a bit further back on phones
  }

  closeGarage() {
    this.overlay = null;
    this.applyLoadout(); // drop any preview, use what's equipped
    this.chase.orbitTarget = 6.2;
    this.ui.setRecords(this.records());
    this.ui.screen('menu');
  }

  openSettings() {
    this.settingsReturn = this.state === 'paused' ? 'pause' : 'menu';
    this.ui.inRun = this.state === 'paused';
    this.overlay = 'settings';
    this.settings.render();
    this.ui.screen('settings');
  }

  closeSettings() {
    this.overlay = null;
    this.ui.screen(this.settingsReturn);
  }

  startRun() {
    const fromMenu = this.state === 'menu';
    this.overlay = null;
    this.applyLoadout();
    this.resetBike();
    this.stats = { time: 0, topSpeed: 0, maxAir: 0 };
    this.score.reset();
    this.nearMiss.reset();
    this.world.crowd.reset(); // knocked-over fans get back up
    this.countdownTime = 3;
    this.lastCount = null;
    this.finishTimer = 0;
    this.state = 'countdown';
    this.audio.setMusicMode('ride');
    this.ui.clearToasts();
    this.ui.screen(null);
    // From the menu, glide from the orbiting camera into the chase view
    // instead of cutting (the cut read as a flash). Restarts snap.
    if (fromMenu) this.chase.takeOver(this.bike);
    else this.chase.snap(this.bike);
  }

  togglePause() {
    if (this.state === 'playing' || this.state === 'countdown') {
      this.pausedFrom = this.state;
      this.state = 'paused';
      this.ui.screen('pause');
    } else if (this.state === 'paused') {
      this.state = this.pausedFrom;
      this.ui.screen(null);
      this.timer.update(); // don't simulate the paused time
    }
  }

  /** Crossed the finish line: bank the combo and add the finish bonus. */
  finish() {
    this.score.bank();
    this.score.addBonus(FINISH_BONUS);
    this.ui.toast('Finish!', 'big', `+${FINISH_BONUS.toLocaleString()} finish bonus`, 1.6);
    this.world.crowd.cheer();
    this.audio.cheer(1);
    this.endRun(true);
  }

  /** Crashed: the run is over and the pending combo is lost. */
  wipeout(reason) {
    this.score.lose();
    this.ui.toast(reason, 'big', 'Run over', 1.6);
    this.endRun(false);
  }

  /** Saves records and coins, and prepares the results screen. */
  endRun(finished) {
    this.state = 'finished';
    this.finishTimer = 0;
    const score = this.score.total;
    const prevBest = this.save.bestScore(this.trail.id);
    const rec = this.save.recordRun(this.trail.id, { score, time: this.stats.time, finished });
    const earned = {
      score: Math.floor(score / POINTS_PER_COIN),
      distance: Math.floor(this.progress() / METRES_PER_COIN),
      finish: finished ? FINISH_COINS : 0,
      best: rec.newScore && prevBest != null && score > 0 ? BEST_COINS : 0,
    };
    const coins = earned.score + earned.distance + earned.finish + earned.best;
    this.save.addCoins(coins);
    this.finalStats = {
      finished,
      score,
      coins,
      earned,
      totalCoins: this.save.coins,
      distance: this.progress(),
      time: this.stats.time,
      topSpeed: this.stats.topSpeed,
      maxAir: this.stats.maxAir,
      bestTrick: this.score.bestTrick,
      maxMultiplier: this.score.maxMultiplier,
      bestScore: this.save.bestScore(this.trail.id),
      newBest: rec.newScore,
      newBestTime: rec.newTime,
    };
  }

  records() {
    return { bestScore: this.save.bestScore(this.trail.id), bestTime: this.save.bestTime(this.trail.id), coins: this.save.coins };
  }

  /** Metres of trail covered this run. */
  progress() {
    return clamp((this.bike.trackIndex - CONFIG.startIndex) * this.world.track.ds, 0, this.raceLength());
  }

  // ---------------------------------------------------------------- loop

  frame() {
    this.timer.update();
    const dt = Math.min(this.timer.getDelta(), 0.05);
    const bike = this.bike;
    // While a new trail/season is generating, keep showing the last frame.
    if (this.state === 'loading') {
      this.audio.update(dt, null, { active: false, surface: 'dirt' });
      return;
    }

    switch (this.state) {
      case 'menu':
        this.bikeModel.update(dt, bike);
        this.bikeModel.rider.head.visible = true; // (hidden in helmet cam)
        this.chase.orbit(dt, bike);
        break;

      case 'countdown': {
        this.countdownTime -= dt;
        const n = Math.ceil(this.countdownTime);
        if (n !== this.lastCount) {
          this.lastCount = n;
          this.ui.countdown(n > 0 ? String(n) : 'GO!');
          this.audio.countdown(n);
          if (n <= 0) setTimeout(() => this.state === 'playing' && this.ui.countdown(''), 700);
        }
        if (this.countdownTime <= 0) this.state = 'playing';
        this.input.controls(); // discard input during the countdown
        this.bikeModel.update(dt, bike);
        this.chase.setView(this.bikeModel);
        this.chase.update(dt, bike);
        break;
      }

      case 'playing':
      case 'finished':
        this.simulate(dt);
        this.bikeModel.update(dt, bike);
        this.chase.setView(this.bikeModel);
        this.chase.update(dt, bike);
        break;

      case 'paused':
      default:
        break;
    }

    if (this.state !== 'paused') {
      this.world.update(dt, this.camera, this.tmp.copy(bike.pos).addScaledVector(this.forward(), 12));
      this.dust.update(dt, this.renderer, this.camera);
    }
    if (this.state === 'playing' || this.state === 'finished' || this.state === 'countdown' || this.state === 'paused') {
      const sc = this.score;
      this.ui.updateHUD({
        speed: bike.speed,
        distance: this.progress(),
        total: this.raceLength(),
        time: this.stats?.time ?? 0,
        score: sc.total,
        combo: { multiplier: sc.multiplier, pending: Math.round(sc.pending), chain: sc.chain, timer: sc.timer },
      });
    }
    const live = this.state === 'playing' || this.state === 'finished' || this.state === 'countdown';
    this.audio.update(dt, bike, { active: live, surface: this.surface(), crowd: live ? this.world.crowd.nearness(bike.pos) : 0 });

    // Resolution changes must happen before rendering, or a blank frame flashes.
    this.scaler.update(dt);
    this.renderer.render(this.scene, this.camera);
  }

  forward() {
    return this.tmp2.set(Math.sin(this.bike.moveYaw), 0, Math.cos(this.bike.moveYaw));
  }

  /** Runs fixed-size physics steps and reacts to bike events. */
  simulate(dt) {
    const bike = this.bike;
    const playing = this.state === 'playing';
    let controls = this.input.controls();

    if (!playing) {
      // After the finish line: coast to a stop, steering along the trail.
      const T = this.world.track;
      const want = T.yaw[Math.min(T.count - 1, bike.trackIndex + 6)];
      controls = { steer: clamp(wrapAngle(bike.moveYaw - want) * 2, -1, 1), pedal: false, brake: true, drift: false, jump: false, trickA: false, trickB: false };
      this.finishTimer += dt;
      if (this.finishTimer > 2.2 && this.ui.el.results.classList.contains('hidden')) {
        this.ui.showResults(this.finalStats);
        this.audio.setMusicMode('results');
      }
    }

    const steps = Math.ceil(dt / PHYSICS_STEP);
    const h = dt / steps;
    for (let s = 0; s < steps; s++) {
      bike.update(h, controls);
      controls.jump = false;
    }

    // Events first: a crash this frame must end the run before more scoring.
    for (const e of bike.events) this.handleEvent(e);
    bike.events.length = 0;

    if (this.state === 'playing') {
      this.stats.time += dt;
      this.stats.topSpeed = Math.max(this.stats.topSpeed, bike.speed);
      this.score.update(dt, bike, this.progress());
      this.nearMiss.update(bike, (gap) => this.score.nearMiss(gap));
      if (bike.trackIndex >= this.world.finishIndex) this.finish();
    }
    this.emitDust(dt);
  }

  handleEvent(e) {
    if (e.type === 'takeoff') {
      if (this.bike.speed > 8) this.audio.takeoff();
    } else if (e.type === 'land') {
      this.audio.land(e.impact, this.surface());
      this.chase.addShake(clamp(e.impact * 0.07, 0, 0.6));
      if (this.state === 'playing') {
        this.stats.maxAir = Math.max(this.stats.maxAir, e.airTime);
        const trick = scoreLanding(e);
        if (trick) this.score.trick(trick);
        // Spectators nearby go wild for a trick or big air.
        const fans = this.world.crowd.nearness(this.bike.pos);
        if ((trick || e.airTime > 1.1) && fans > 0.1) {
          this.world.crowd.cheer();
          this.audio.cheer(fans * (e.quality === 'clean' ? 1 : 0.6));
        }
      }
      const p = this.bike.pos;
      this.dust.emit(p, this.tmp.set(0, 0.6, 0), Math.min(40, 8 + e.impact * 4), 1.4, 0.9, 1.4);
    } else if (e.type === 'knock') {
      // Ploughed into the crowd: they go flying, your combo doesn't survive it.
      this.audio.land(6 + e.count * 2, 'dirt');
      this.audio.cheer(0.8);
      this.chase.addShake(0.35);
      if (this.state === 'playing') {
        this.score.lose();
        this.ui.toast(e.count > 1 ? `${e.count} fans down!` : 'Fan down!', 'bad', 'Combo lost · watch the crowd', 1.2);
      }
    } else if (e.type === 'crash') {
      this.audio.crash();
      if (this.state === 'playing') this.wipeout(e.reason);
      this.chase.addShake(0.85);
      this.dust.emit(this.bike.pos, this.tmp.set(0, 1, 0), 45, 1.5, 1.1, 1.6);
    }
  }

  /** Dust from the rear tyre – more when braking or drifting. */
  emitDust(dt) {
    const bike = this.bike;
    if (bike.airborne || bike.offTrack || bike.speed < 4) return;
    let rate = bike.speed * 0.9;
    if (bike.braking) rate *= 2.5;
    if (bike.drifting) rate *= 4;
    if (bike.vehicle.engine && bike.pedalling) rate *= 1.8; // engines throw roost
    this.dustAcc = (this.dustAcc || 0) + rate * dt;
    const count = Math.floor(this.dustAcc);
    if (count <= 0) return;
    this.dustAcc -= count;
    const fx = Math.sin(bike.yaw);
    const fz = Math.cos(bike.yaw);
    const hw = bike.vehicle.halfWheelbase;
    const side = bike.drifting ? -bike.steer * 3 : 0;
    const vel = new THREE.Vector3(-fx * bike.speed * 0.15 - fz * side, 0.5, -fz * bike.speed * 0.15 + fx * side);
    // One rear tyre on a bike, two on a 4x4.
    const tyres = bike.vehicle.halfTrack ? [-bike.vehicle.halfTrack, bike.vehicle.halfTrack] : [0];
    for (const t of tyres) {
      const origin = this.tmp.set(bike.pos.x - fx * hw + fz * t, bike.pos.y + 0.05, bike.pos.z - fz * hw - fx * t);
      this.dust.emit(origin, vel, Math.ceil(count / tyres.length), 0.3, bike.drifting ? 0.9 : 0.55, 1.1);
    }
  }

  onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }
}
