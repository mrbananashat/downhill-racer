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
import { Rivals, GRID } from './gameplay/Rivals.js';
import { Recorder, makeProxy } from './gameplay/Replay.js';
import { dailyChallenge, DAILY_REWARD } from './gameplay/Daily.js';
import { Achievements, ACHIEVEMENTS } from './gameplay/Achievements.js';
import { Falls, bump } from './gameplay/Falls.js';
import { Net } from './net/Net.js';
import { RemoteRiders, packState } from './net/RemoteRiders.js';
import { PadNav } from './ui/PadNav.js';
import { applyTime, timeById } from './world/TimeOfDay.js';

const PHYSICS_STEP = 1 / 120;
// Coins (earned at the end of every run, even a crash – no pickups on the trail).
const POINTS_PER_COIN = 25; // score → coins
const METRES_PER_COIN = 10; // distance ridden → coins
const FINISH_COINS = 150; // for reaching the finish line
const BEST_COINS = 100; // for beating your best score on this trail
const PLACE_COINS = [400, 250, 150, 75, 25]; // race finishing positions
const RESPAWN_DELAY = 1.5; // race mode: seconds before you're back on the bike
const TAKEDOWN_POINTS = 600; // knocking another rider off
const NET_RATE = 1 / 15; // online: rider updates per second
const VOLUME = { off: 0, low: 0.3, med: 0.6, high: 1 };

/**
 * Top-level game: owns the renderer, world, bike and UI, and runs the
 * state machine: loading → menu → countdown → playing → finished (→ replay).
 *
 * Three modes: a solo score run (a crash ends it), a race against computer
 * riders, and an online race against friends (in races a crash costs time,
 * then you're back on the bike).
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
    this.recorder = new Recorder();
    this.net = new Net(
      (msg) => this.onNetMessage(msg),
      (ev, info) => this.onNetEvent(ev, info)
    );
    this.achievements = new Achievements(this.save, (a) => {
      this.ui.toast(`🏆 ${a.name}`, 'ach', `Achievement unlocked · +${a.coins} coins`, 2.4);
      this.audio.ui('buy');
      this.ui.setAchievementCount(this.achievements.count, ACHIEVEMENTS.length);
    });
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
      this.audio.ui(back ? 'back' : b.closest('.swatches, .seg, .season-row, .mode-row') ? 'select' : 'click');
    });

    await this.loadWorld(this.save.data.trail, this.save.data.season);

    this.input.bindTouch(document.getElementById('touch'));
    this.input.on('pause', () => {
      // Esc backs out of the garage/settings/achievements (or a replay) first.
      if (this.overlay === 'garage') this.closeGarage();
      else if (this.overlay === 'settings') this.closeSettings();
      else if (this.overlay === 'achievements') this.closeAchievements();
      else if (this.overlay === 'lobby') this.leaveRoom();
      else if (this.state === 'replay') this.endReplay();
      else this.togglePause();
    });
    this.input.on('camera', () => this.nextCamera());
    // Controllers: move around the menus, Start rides / pauses.
    this.padNav = new PadNav();
    this.input.on('nav', (dir) => {
      if (this.padNav.move(dir) !== false) this.audio.ui('select');
    });
    this.input.on('confirm', () => this.padNav.press());
    this.input.on('back', () => {
      if (this.overlay || this.state === 'replay') this.input.emit('pause');
      else if (this.state === 'paused') this.togglePause();
    });
    this.input.on('start', () => {
      if ((this.state === 'menu' && !this.overlay) || this.state === 'finished') {
        this.padNav.clear();
        this.padNav.press(); // the screen's main button: Ride / Ride again
      } else this.input.emit('pause');
    });
    this.input.on('padconnect', (name) => {
      document.body.classList.add('pad');
      this.ui.toast(`🎮 ${name} connected`, 'good', 'Press the bottom button or Start to ride', 2.2);
    });
    this.input.on('paddisconnect', (name) => {
      if (!this.input.gamepad()) document.body.classList.remove('pad');
      this.ui.toast(`${name} disconnected`, '', '', 1.6);
    });
    this.input.on('restart', () => {
      if (this.runMode === 'online' && this.state !== 'menu') return; // no restarts mid online race
      if (['playing', 'paused', 'finished', 'countdown', 'replay'].includes(this.state)) this.startRun();
    });
    this.ui.bind({
      ride: () => (this.runMode === 'online' && this.state !== 'menu' ? this.backToLobby() : this.startRun()),
      resume: () => this.togglePause(),
      restart: () => (this.runMode === 'online' ? this.backToLobby() : this.startRun()),
      menu: () => (this.runMode === 'online' ? this.backToLobby() : this.toMenu()),
      pause: () => this.togglePause(),
      camera: () => this.nextCamera(),
      garage: () => this.openGarage(),
      settings: () => this.openSettings(),
      trail: (dir) => this.changeTrail(dir),
      pickTrail: (id) => this.changeTrail(0, id),
      season: (id) => this.changeSeason(id),
      time: (id) => this.changeTime(id),
      mode: (m) => this.setMode(m),
      daily: () => this.playDaily(),
      achievements: () => this.openAchievements(),
      achievementsBack: () => this.closeAchievements(),
      replay: (id) => this.startReplay(id),
      replaySkip: () => this.endReplay(),
      replayView: (v) => this.setReplayView(v),
      name: (n) => this.setName(n),
      online: () => this.openLobby(),
      host: () => this.hostRoom(),
      join: (code) => this.joinRoom(code),
      roomTrail: (dir) => this.changeTrail(dir),
      roomStart: () => this.startOnline(),
      lobbyBack: () => this.leaveRoom(),
    });
    this.ui.setName(this.save.data.name);
    this.ui.setMode(this.save.data.mode);
    this.ui.setTrailList(TRAILS, this.save.data.trail);
    // On the menu, ← and → switch trails.
    window.addEventListener('keydown', (e) => {
      if (this.state !== 'menu' || this.overlay || e.target.closest?.('input')) return;
      if (e.code === 'ArrowLeft') this.changeTrail(-1);
      if (e.code === 'ArrowRight') this.changeTrail(1);
    });
    this.ui.setAchievementCount(this.achievements.count, ACHIEVEMENTS.length);
    this.garage = new Garage(document.getElementById('garage'), this.save, {
      preview: (bikeId, outfitId) => this.buildBikeModel(bikeId, outfitId),
      changed: () => this.ui.setRecords(this.records()),
      purchased: () => {
        this.audio.ui('buy');
        this.achievements.check({ event: 'garage' });
      },
      close: () => this.closeGarage(),
    });
    this.settings = new Settings(document.getElementById('settings'), this.save, {
      changed: () => this.applySettings(),
      close: () => this.closeSettings(),
    });

    this.toMenu();
    this.achievements.check({ event: 'coins' });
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
    const time = timeById(this.save.data.time);
    const season = applyTime(seasonById(seasonId), time);
    this.ui.previewTime(time.id);

    this.endReplay(true);
    this.rivals?.dispose();
    this.rivals = null;
    this.falls?.clear();
    this.remote?.dispose();
    this.remote = null;
    const keep = [this.bikeModel?.root, this.dust?.points, this.headlight, this.headlight?.target].filter(Boolean);
    this.world?.dispose(keep);
    const scene = new THREE.Scene();
    const world = new World(scene, this.renderer, this.quality, trail, season);
    await world.build((p, label) => this.ui.setLoading(p, label));
    this.scene = scene;
    this.world = world;
    this.trail = trail;
    this.season = season;
    this.falls = new Falls(scene, world.crowd.ground);

    if (!this.bike) {
      this.bike = new BikeController(world);
      this.chase = new ChaseCamera(this.camera, world);
      this.dust = new Dust(scene);
      this.nearMiss = new NearMiss(world);
    } else {
      this.bike.world = this.chase.world = this.nearMiss.world = world;
      scene.add(this.dust.points);
    }
    // Your headlight (always in the scene so lights never change count; off by day).
    if (!this.headlight) {
      this.headlight = new THREE.SpotLight('#fff1d6', 0, 80, 0.6, 0.55, 1.1);
      this.headlight.name = 'headlight';
    }
    this.headlight.intensity = season.headlight ? 260 : 0;
    scene.add(this.headlight, this.headlight.target);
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
      jumps: trail.circuit ? 15 : world.jumps.list.length,
    });
    this.ui.setRide(this.rideBike());
    this.ui.setRecords(this.records());
    this.ui.setBusy(false);
    this.state = prevState === 'loading' ? 'menu' : prevState;
    this.loading = false;

    if (this.pendingWorld) {
      const [t, s] = this.pendingWorld;
      this.pendingWorld = null;
      if (t !== trail.id || s !== season.id || this.save.data.time !== time.id) await this.loadWorld(t, s);
    }
  }

  /** Next/previous trail (dir ±1), or straight to trail `id`. */
  changeTrail(dir, id = null) {
    if (this.overlay === 'lobby' && !this.net.isHost) return;
    if (this.state !== 'menu' && this.state !== 'loading') return;
    const ids = TRAILS.map((t) => t.id);
    const cur = this.pendingWorld?.[0] ?? this.save.data.trail ?? ids[0];
    const next = id ?? ids[(ids.indexOf(cur) + dir + ids.length) % ids.length];
    if (next === cur && id) return;
    this.save.setChoice('trail', next);
    this.ui.previewTrail(trailById(next), ids.indexOf(next));
    this.loadWorld(next, this.save.data.season);
    if (this.net.isHost) {
      this.net.sendRoster({ trail: next, season: this.save.data.season });
      this.renderLobby();
    }
  }

  changeTime(id) {
    if ((this.state !== 'menu' && this.state !== 'loading') || id === this.save.data.time) return;
    this.save.setChoice('time', id);
    this.ui.previewTime(id);
    this.loadWorld(this.save.data.trail, this.save.data.season);
  }

  /** The headlight shines where the bike points. */
  aimHeadlight() {
    const h = this.headlight;
    if (!h || !h.intensity) return;
    const b = this.state === 'replay' && this.replay ? this.replay.proxies[0] : this.bike;
    const fx = Math.sin(b.yaw);
    const fz = Math.cos(b.yaw);
    h.position.set(b.pos.x + fx * 0.7, b.pos.y + 1.15, b.pos.z + fz * 0.7);
    h.target.position.set(b.pos.x + fx * 20, b.pos.y - 1.5 - b.pitch * 12, b.pos.z + fz * 20);
    h.target.updateMatrixWorld();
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
    this.endReplay(true);
    this.rivals?.dispose();
    this.rivals = null;
    this.remote?.dispose();
    this.remote = null;
    this.falls?.clear();
    this.runMode = null;
    this.ui.setPosition(null);
    this.ui.setDailyHUD(null);
    this.refreshDaily();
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
    this.bikeModel = createVehicleModel(bikeId, this.riderColors(bikeId, outfitId));
    this.bikeModel.colors = this.riderColors(bikeId, outfitId);
    this.bike.setVehicle(vehicleType(bikeId)); // camera framing for previews too
    this.scene.add(this.bikeModel.root);
    this.bikeModel.update(0, this.bike);
  }

  /**
   * The bike you actually ride. Some trails (the motocross track) only allow
   * certain vehicles: then it's your best one of that kind, or a loaner.
   */
  /** Paint and kit colours for a bike + outfit (also sent to online players). */
  riderColors(bikeId, outfitId = this.save.data.outfit) {
    const o = outfitById(outfitId);
    return { ...this.save.paint(bikeId), jersey: o.jersey, jerseyAccent: o.jerseyAccent, pants: o.pants, helmet: o.helmet };
  }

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
    if (this.loading) return;
    this.endReplay(true);
    const fromMenu = this.state === 'menu';
    this.overlay = null;
    this.applyLoadout();
    this.resetBike();
    this.stats = { time: 0, topSpeed: 0, maxAir: 0, knocks: 0, crashes: 0, tricks: [] };
    this.score.reset();
    this.nearMiss.reset();
    this.world.crowd.reset(); // knocked-over fans get back up
    this.falls.clear();
    this.takedowns = 0;

    // Race mode: computer riders on a start grid around you.
    // Online: friends on the grid instead (slot order set by the host).
    this.runMode = this.onlineRace ? 'online' : this.save.data.mode;
    this.rivals?.dispose();
    this.rivals = null;
    this.raceClock = 0;
    this.respawnTimer = 0;
    this.finishedAt = null;
    this.netTimer = 0;
    if (this.runMode === 'online') {
      const slot = Math.max(0, this.onlineRace.slots.indexOf(this.net.id));
      const ahead = 6 - Math.floor(slot / 2) * 4;
      this.bike.reset(Math.max(0, CONFIG.startIndex + ahead), 0, slot % 2 ? -1.3 : 1.3);
      this.remote?.dispose();
      this.remote = new RemoteRiders(this.scene, (r) => this.falls.fall(r.bike, r.model));
      for (const p of this.net.players) if (p.id !== this.net.id) this.remote.add(p);
    } else {
      this.remote?.dispose();
      this.remote = null;
    }
    if (this.runMode === 'race') {
      const [ahead, lat] = GRID[0];
      this.bike.reset(CONFIG.startIndex + ahead, 0, lat);
      this.rivals = new Rivals(this.world, this.scene, {
        count: this.quality.mobile ? 3 : 4,
        type: typeId(this.rideBike().id),
        stats: this.bike.stats,
        startIndex: CONFIG.startIndex,
        grip: this.bike.grip,
        trailDrag: this.bike.trailDrag,
      });
      this.rivals.onCrash = (r) => this.falls.fall(r.bike, r.model);
    }
    this.ui.setPosition(this.racePlace(), this.opponents().length + 1);
    this.recorder.reset([this.bike, ...this.opponents().map((r) => r.bike)]);

    // Daily challenge: counts if you're on today's trail, season and mode.
    const d = dailyChallenge();
    this.dailyActive = d.trail.id === this.trail.id && d.season.id === this.season.id && d.mode === this.runMode ? d : null;
    this.ui.setDailyHUD(this.dailyActive ? d.goal.text : null, this.save.data.daily === d.key);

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

  /** Everyone you're racing: computer rivals or online players ({ name, bike, finished, time }). */
  opponents() {
    return [...(this.rivals?.list ?? []), ...(this.remote?.list ?? [])];
  }

  /** Your place in the race right now (1 = leading). */
  racePlace() {
    if (this.runMode === 'score' || (!this.rivals && !this.remote)) return null;
    const me = this.bike.trackIndex;
    let place = 1;
    for (const r of this.opponents()) {
      if (r.finished) {
        if (this.finishedAt == null || r.time < this.finishedAt) place++;
      } else if (this.finishedAt == null && r.bike.trackIndex > me) place++;
    }
    return place;
  }

  /** Final race order. Rivals still riding get a time estimated from their pace. */
  standings() {
    const total = this.raceLength();
    const ds = this.world.track.ds;
    const rows = this.opponents().map((r) => {
      let time = r.time;
      if (time == null && r.bike.remote) return { name: r.name, time: null, riding: true }; // still racing
      if (time == null) {
        const left = Math.max(0, (this.world.finishIndex - r.bike.trackIndex) * ds);
        const pace = Math.max(8, (total - left) / Math.max(1, this.raceClock));
        time = this.raceClock + left / pace;
      }
      return { name: r.name, time };
    });
    rows.push({ name: this.save.data.name || 'You', time: this.finishedAt, you: true });
    return rows.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
  }

  /** Crossed the finish line: bank the combo and add the finish bonus. */
  finish() {
    this.finishedAt = this.raceClock;
    this.recorder.finish();
    if (this.runMode === 'online') this.net.send({ type: 'finish', time: this.raceClock });
    this.score.bank();
    this.score.addBonus(FINISH_BONUS);
    const place = this.racePlace();
    const title = place == null ? 'Finish!' : place === 1 ? 'You win!' : `Finished ${place}${['th', 'st', 'nd', 'rd'][place] ?? 'th'}`;
    this.ui.toast(title, 'big', `+${FINISH_BONUS.toLocaleString()} finish bonus`, 1.6);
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
    const place = finished ? this.racePlace() : null;
    // Everything the daily challenge and achievements look at.
    const run = {
      finished,
      score,
      time: this.stats.time,
      maxAir: this.stats.maxAir,
      maxMultiplier: this.score.maxMultiplier,
      tricks: this.stats.tricks,
      nearMisses: this.score.counts.nearMisses,
      knocks: this.stats.knocks,
      crashes: this.stats.crashes,
      takedowns: this.takedowns,
      place,
      trail: this.trail.id,
      season: this.season.id,
      mode: this.runMode,
    };
    if (finished) this.save.markFinished(this.trail.id, this.season.id);
    const prevBest = this.save.bestScore(this.trail.id);
    const rec = this.save.recordRun(this.trail.id, { score, time: this.stats.time, finished });
    const earned = {
      score: Math.floor(score / POINTS_PER_COIN),
      distance: Math.floor(this.progress() / METRES_PER_COIN),
      finish: finished ? FINISH_COINS : 0,
      best: rec.newScore && prevBest != null && score > 0 ? BEST_COINS : 0,
      place: place != null ? PLACE_COINS[place - 1] ?? 0 : 0,
      daily: 0,
    };
    // Daily challenge (once a day).
    const extra = [];
    const d = this.dailyActive;
    if (d && d.goal.check(run)) {
      if (this.save.data.daily !== d.key) {
        earned.daily = DAILY_REWARD;
        this.save.setChoice('daily', d.key);
        this.ui.toast('Daily challenge complete!', 'ach', `+${DAILY_REWARD} coins`, 2.2);
        this.achievements.check({ event: 'daily' });
        extra.push('Daily challenge complete!');
      } else extra.push('Daily challenge done again ✓');
      this.ui.setDailyHUD(d.goal.text, true);
    }
    const coins = Object.values(earned).reduce((a, b) => a + b, 0);
    this.save.addCoins(coins);
    this.achievements.check({ event: 'run', run });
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
      place,
      extra,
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
    this.input.poll(dt, this.state !== 'playing' && this.state !== 'countdown');
    if (this.state === 'playing' || this.state === 'countdown') this.padNav.current && this.padNav.clear();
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
        this.rivals?.update(dt, 0, bike.trackIndex, this.camera);
        this.remote?.update(dt, this.camera);
        this.sendState(dt);
        this.bikeModel.update(dt, bike);
        this.chase.setView(this.bikeModel);
        this.chase.update(dt, bike);
        break;
      }

      case 'playing':
      case 'finished':
        this.simulate(dt);
        if (this.state === 'replay') break; // (a replay can't start mid-step, but be safe)
        this.raceClock += dt;
        this.rivals?.update(dt, this.raceClock, bike.trackIndex, this.camera);
        this.remote?.update(dt, this.camera);
        this.sendState(dt);
        this.bumpRiders();
        this.falls.update(dt);
        if (this.state === 'playing' && this.racePlace() != null) this.ui.setPosition(this.racePlace(), this.opponents().length + 1);
        this.recorder.record(dt);
        this.world.crowd.clock = this.recorder.time;
        this.falls.clock = this.recorder.time;
        this.bikeModel.update(dt, bike);
        this.chase.setView(this.bikeModel);
        this.chase.update(dt, bike);
        break;

      case 'replay':
        this.updateReplay(dt);
        break;

      case 'paused':
      default:
        // Online: other riders keep moving while you're paused.
        if (this.state === 'paused') {
          this.remote?.update(dt, this.camera);
          this.sendState(dt);
        }
        break;
    }

    if (this.state !== 'paused') {
      const focus = this.state === 'replay' ? this.replay.proxies[0].pos : bike.pos;
      this.world.update(dt, this.camera, this.tmp.copy(focus).addScaledVector(this.forward(), 12));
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
    const live = ['playing', 'finished', 'countdown', 'replay'].includes(this.state);
    const heard = this.state === 'replay' ? this.replay.proxies[0] : bike;
    this.audio.update(dt, heard, { active: live, surface: this.surface(), crowd: live ? this.world.crowd.nearness(heard.pos) : 0 });

    // Resolution changes must happen before rendering, or a blank frame flashes.
    this.aimHeadlight();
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
      if (this.finishTimer > 1.4 && this.ui.el.results.classList.contains('hidden')) {
        // Race order and replay clips are filled in when the results appear.
        if (this.opponents().length) this.finalStats.standings = this.standings();
        this.finalStats.online = this.runMode === 'online';
        this.finalStats.clips = this.recorder.clips();
        this.ui.showResults(this.finalStats);
        this.audio.setMusicMode('results');
      }
    }

    const steps = Math.ceil(dt / PHYSICS_STEP);
    const h = dt / steps;
    for (let s = 0; s < steps; s++) {
      bike.update(h, controls);
      this.rivals?.step(h, true);
      controls.jump = false;
    }

    // Races: after a crash you're put back on the trail.
    if (this.runMode !== 'score' && bike.crashed && this.state === 'playing' && this.respawnTimer > 0) {
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) {
        bike.reset(Math.min(this.world.finishIndex - 1, bike.trackIndex + 1), 6);
        bike.events.length = 0;
      }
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
    // Feel it through the controller.
    if (e.type === 'crash') this.input.rumble(1, 0.8, 420);
    else if (e.type === 'land' && e.impact > 3) this.input.rumble(clamp(e.impact / 16, 0, 0.8), clamp(e.impact / 10, 0, 1), 140);
    if (e.type === 'wheelie') {
      if (this.state === 'playing') {
        const pts = Math.round(90 * e.time ** 1.35);
        this.score.action('Wheelie', pts, `${e.time.toFixed(1)}s on one wheel`, 'good');
        this.achievements.check({ event: 'wheelie', time: e.time });
      }
    } else if (e.type === 'takeoff') {
      this.recorder.takeOff();
      if (this.bike.speed > 8) this.audio.takeoff();
    } else if (e.type === 'land') {
      this.audio.land(e.impact, this.surface());
      this.chase.addShake(clamp(e.impact * 0.07, 0, 0.6));
      if (this.state === 'playing') {
        this.stats.maxAir = Math.max(this.stats.maxAir, e.airTime);
        const trick = scoreLanding(e);
        if (trick) {
          this.score.trick(trick);
          this.recorder.trick(trick);
          this.stats.tricks.push(trick.name);
          this.achievements.check({ event: 'trick', trick: { ...trick, airTime: e.airTime } });
        }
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
      this.recorder.fans(e.count);
      if (this.state === 'playing') {
        this.stats.knocks += e.count;
        this.score.lose();
        this.ui.toast(e.count > 1 ? `${e.count} fans down!` : 'Fan down!', 'bad', 'Combo lost · watch the crowd', 1.2);
      }
    } else if (e.type === 'crash') {
      this.audio.crash();
      this.recorder.crash(e.reason);
      if (this.state === 'playing') {
        this.stats.crashes++;
        this.falls.fall(this.bike, this.bikeModel);
        if (this.runMode !== 'score') {
          // Racing: lose the combo and some time, then carry on.
          this.score.lose();
          this.ui.toast(e.reason, 'bad', 'Back on the bike…', 1.4);
          this.respawnTimer = RESPAWN_DELAY;
        } else this.wipeout(e.reason);
      }
      this.chase.addShake(0.85);
      this.dust.emit(this.bike.pos, this.tmp.set(0, 1, 0), 45, 1.5, 1.1, 1.6);
    }
  }

  /** Dust from the rear tyre – more when braking or drifting. */
  emitDust(dt) {
    const bike = this.bike;
    if (bike.airborne || bike.offTrack || bike.speed < 4) return;
    // Tarmac: no dust, just tyre smoke when you slide it.
    if (this.trail.surface === 'asphalt' && !bike.drifting) return;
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

  // ---------------------------------------------------------------- riders bumping

  /** Riders touching: push apart; a hard hit knocks the other rider off. */
  bumpRiders() {
    if (this.state !== 'playing') return;
    const riders = [{ bike: this.bike, you: true }, ...(this.rivals?.list.map((r) => ({ bike: r.bike, ai: r })) ?? []), ...(this.remote?.list.map((r) => ({ bike: r.bike, remote: r })) ?? [])];
    if (riders.length < 2) return;
    bump(riders, (victim, rammer, speed) => {
      const name = (x) => (x.you ? this.save.data.name || 'You' : (x.ai ?? x.remote).name);
      if (victim.you) {
        // You don't come off – just a big wobble and lost speed.
        this.bike.speed *= 0.8;
        this.bike.lean += (Math.random() - 0.5) * 0.4;
        this.chase.addShake(0.3);
        this.audio.land(8, 'dirt');
        this.ui.toast(`Bumped by ${name(rammer)}!`, 'bad', '', 1);
        return;
      }
      if (victim.remote) {
        // Their screen makes them fall; until we hear back, don't count it again.
        const now = performance.now();
        if (!rammer.you || now < (victim.remote.bumpedAt ?? 0) + 2000) return;
        victim.remote.bumpedAt = now;
        this.net.send({ type: 'bump', to: victim.remote.id, speed });
      } else victim.bike.crash(`Knocked off by ${name(rammer)}`);
      if (rammer.you) {
        this.takedowns++;
        this.recorder.takedown(name(victim));
        this.score.action(`Takedown`, TAKEDOWN_POINTS, `${name(victim)} is off!`, 'good');
        this.chase.addShake(0.35);
        this.audio.land(10, 'dirt');
        this.achievements.check({ event: 'takedown', count: this.takedowns });
      }
    });
  }

  // ---------------------------------------------------------------- online

  /** What other players need to draw you. */
  me() {
    const ride = this.rideBike();
    return { name: this.save.data.name || 'Rider', bike: ride.id, colors: this.riderColors(ride.id) };
  }

  setName(name) {
    name = name.replace(/\s+/g, ' ').trim().slice(0, 14);
    this.save.setChoice('name', name || 'Rider');
    this.ui.setName(this.save.data.name);
    this.net.updateMe(this.me());
  }

  openLobby() {
    if (this.state !== 'menu') return;
    this.overlay = 'lobby';
    this.ui.screen('lobby');
    this.renderLobby();
  }

  renderLobby(status) {
    const n = this.net;
    this.ui.renderLobby({
      connected: n.active,
      host: n.isHost,
      code: n.code,
      players: n.players.map((p, k) => ({ name: p.name, me: p.id === n.id, host: k === 0 })),
      trail: trailById(n.room?.trail ?? this.save.data.trail).name,
      season: seasonById(n.room?.season ?? this.save.data.season).name,
      status,
    });
  }

  async hostRoom() {
    this.renderLobby('Opening a room…');
    try {
      await this.net.host(this.me());
      this.net.sendRoster({ trail: this.trail.id, season: this.season.id });
      this.renderLobby('Share the code with your friends.');
    } catch (e) {
      this.renderLobby(`Couldn't open a room: ${e.message ?? e.type ?? 'network error'}`);
    }
  }

  async joinRoom(code) {
    if (!/^[A-Z0-9]{5}$/i.test(code.trim())) return this.renderLobby('Room codes have 5 letters/numbers.');
    this.renderLobby('Joining…');
    try {
      await this.net.join(code, this.me());
      this.renderLobby('Joined! Waiting for the host to start.');
    } catch (e) {
      this.net.close();
      this.renderLobby(e.message || "Couldn't join that room.");
    }
  }

  leaveRoom() {
    this.net.close();
    this.onlineRace = null;
    this.closeLobbyScreen();
  }

  closeLobbyScreen() {
    this.overlay = null;
    if (this.state !== 'menu') this.toMenu();
    else this.ui.screen('menu');
  }

  /** Host: everyone to the start line. */
  startOnline() {
    if (!this.net.isHost || this.net.players.length < 2) return this.renderLobby('Wait for at least one friend to join.');
    const msg = { type: 'start', trail: this.trail.id, season: this.season.id, slots: this.net.players.map((p) => p.id) };
    this.net.send(msg);
    this.prepareOnline(msg);
  }

  /** Load the race trail, then tell the host we're ready. */
  async prepareOnline(msg) {
    this.onlineRace = { slots: msg.slots, ready: new Set(), waiting: true };
    if (this.state !== 'menu') this.toMenu();
    this.overlay = 'lobby';
    this.ui.screen('lobby');
    this.renderLobby('Loading the trail…');
    if (this.trail.id !== msg.trail || this.season.id !== msg.season) {
      this.ui.previewTrail(trailById(msg.trail), TRAILS.findIndex((t) => t.id === msg.trail));
      this.ui.previewSeason(msg.season);
      await this.loadWorld(msg.trail, msg.season);
      while (this.loading) await new Promise((r) => setTimeout(r, 100));
    }
    this.net.updateMe(this.me()); // the trail may change which bike you ride (MX)
    if (this.net.isHost) this.playerReady(this.net.id);
    else this.net.send({ type: 'ready' });
    this.renderLobby('Waiting for everyone to load…');
    // Don't wait forever for a slow friend.
    if (this.net.isHost) setTimeout(() => this.onlineRace?.waiting && this.goOnline(), 15000);
  }

  playerReady(id) {
    const R = this.onlineRace;
    if (!R || !this.net.isHost) return;
    R.ready.add(id);
    if (this.net.players.every((p) => R.ready.has(p.id))) this.goOnline();
  }

  goOnline() {
    if (!this.onlineRace?.waiting) return;
    if (this.net.isHost) this.net.send({ type: 'go' });
    this.onlineRace.waiting = false;
    this.overlay = null;
    this.startRun();
  }

  /** After an online race: back to the room screen. */
  backToLobby() {
    this.endReplay(true);
    this.onlineRace = null;
    this.runMode = null;
    this.toMenu();
    if (this.net.active) {
      this.overlay = 'lobby';
      this.ui.screen('lobby');
      this.renderLobby(this.net.isHost ? 'Pick a trail and start the next race.' : 'Waiting for the host to start.');
    }
  }

  /** Online: send my rider ~15 times a second. */
  sendState(dt) {
    if (this.runMode !== 'online' || !this.net.active) return;
    this.netTimer -= dt;
    if (this.netTimer > 0) return;
    this.netTimer = NET_RATE;
    this.net.send({ type: 'state', s: packState(this.bike) });
  }

  onNetMessage(msg) {
    switch (msg.type) {
      case 'start':
        if (!this.net.isHost) this.prepareOnline(msg);
        break;
      case 'ready':
        this.playerReady(msg.from);
        break;
      case 'go':
        this.goOnline();
        break;
      case 'state':
        this.remote?.state(msg.from, msg.s);
        break;
      case 'finish':
        this.remote?.finish(msg.from, msg.time);
        if (this.state === 'finished' && this.finalStats?.standings) {
          this.finalStats.standings = this.standings();
          this.ui.updateStandings?.(this.finalStats);
        }
        break;
      case 'bump':
        if (msg.to === this.net.id && this.state === 'playing' && !this.bike.crashed) {
          const by = this.net.players.find((p) => p.id === msg.from)?.name ?? 'someone';
          this.bike.crash(`Knocked off by ${by}`);
        }
        break;
    }
  }

  onNetEvent(ev, info) {
    if (ev === 'roster') {
      // A guest sees the trail the host picked.
      if (this.overlay === 'lobby') this.renderLobby();
      for (const p of this.net.players) if (p.id !== this.net.id) this.remote?.add(p);
    } else if (ev === 'player-left') {
      this.remote?.remove(info.id);
      this.ui.toast(`${info.name} left`, 'bad', '', 1.4);
      if (this.overlay === 'lobby') this.renderLobby();
      this.playerReady(null); // they might be the one we were waiting for
    } else if (ev === 'left') {
      this.ui.toast(info, 'bad', '', 2);
      this.onlineRace = null;
      if (this.state === 'menu' || this.overlay === 'lobby') this.renderLobby(info);
    } else if (ev === 'error') {
      if (this.overlay === 'lobby') this.renderLobby(`Network: ${info?.message ?? info?.type ?? 'error'}`);
    }
  }

  // ---------------------------------------------------------------- modes, daily, achievements

  setMode(mode) {
    if (this.state !== 'menu' && this.state !== 'loading') return;
    this.save.setChoice('mode', mode);
    this.ui.setMode(mode);
  }

  refreshDaily() {
    const d = dailyChallenge();
    this.ui.setDaily({
      goal: d.goal.text,
      where: `${d.trail.name} · ${d.season.name}${d.mode === 'race' ? ' · Race' : ''}`,
      done: this.save.data.daily === d.key,
      reward: DAILY_REWARD,
    });
    document.getElementById('btn-daily').disabled = false;
  }

  /** Switches to today's trail, season and mode, then starts the run. */
  async playDaily() {
    if (this.state !== 'menu') return;
    const d = dailyChallenge();
    this.setMode(d.mode);
    this.save.setChoice('trail', d.trail.id);
    this.save.setChoice('season', d.season.id);
    if (this.trail.id !== d.trail.id || this.season.id !== d.season.id) {
      this.ui.previewTrail(d.trail, TRAILS.indexOf(d.trail));
      this.ui.previewSeason(d.season.id);
      await this.loadWorld(d.trail.id, d.season.id);
    }
    if (this.state === 'menu') this.startRun();
  }

  openAchievements() {
    if (this.state !== 'menu') return;
    this.overlay = 'achievements';
    this.ui.renderAchievements((id) => this.achievements.has(id), this.save.data);
    this.ui.screen('achievements');
  }

  closeAchievements() {
    this.overlay = null;
    this.ui.screen('menu');
  }

  // ---------------------------------------------------------------- instant replay

  /** Plays back a highlight of the last run (from the results screen). */
  startReplay(id) {
    if (this.state !== 'finished') return;
    const clip = this.recorder.clips().find((c) => c.id === id);
    if (!clip) return;
    const bikes = this.recorder.bikes;
    this.replay = {
      clip,
      t: clip.start,
      proxies: bikes.map(makeProxy),
      models: [this.bikeModel, ...this.opponents().map((r) => r.model)],
      camera: this.chase.mode,
      instant: true,
      view: this.replayViewPref ?? 'bike',
      followYaw: 0,
    };
    this.ui.setReplayView(this.replay.view);
    // A camera beside the trail where the moment happens.
    const key = clip.id === 'trick' ? (clip.slow[0] + clip.slow[1]) / 2 : clip.slow[0] + 0.5;
    this.recorder.sample(key, this.replay.proxies);
    const p = this.replay.proxies[0];
    this.replay.spot = this.chase.replaySpot(p.pos, p.moveYaw);
    this.replay.followYaw = p.moveYaw;
    this.state = 'replay';
    this.world.crowd.replaying = true;
    this.falls.replaying = true;
    for (const r of this.opponents()) r.tag.visible = false;
    this.ui.screen('replay');
    this.ui.replayBar(clip.title);
    this.audio.setMusicMode('ride');
  }

  updateReplay(dt) {
    const R = this.replay;
    const [s0, s1] = R.clip.slow;
    const rate = R.t > s0 && R.t < s1 ? 0.4 : 1; // slow motion for the key moment
    const step = dt * rate;
    R.t += step;
    this.recorder.sample(R.t, R.proxies);
    R.proxies.forEach((p, k) => R.models[k]?.update(step, p));
    this.world.crowd.replayAt(R.t);
    this.falls.replayAt(R.t);
    // Where's the rider? On the bike, or flying through the air after a crash.
    const p = R.proxies[0];
    const fall = this.falls.list.find((f) => f.bike === this.bike && f.ragdoll.group.visible);
    const rider = fall ? fall.ragdoll.pos[2] : this.tmp2.set(p.pos.x, p.pos.y + 1.1, p.pos.z);
    if (R.view === 'rider') {
      this.chase.replayFollow(dt, rider, R.followYaw, R.instant);
      if (!fall) R.followYaw = p.moveYaw; // keep the angle while they tumble
    } else {
      this.chase.replayShot(dt, R.spot, this.tmp.set(p.pos.x, p.pos.y + 0.8, p.pos.z), R.instant);
    }
    R.instant = false;
    if (R.t >= R.clip.end) this.endReplay();
  }

  /** Replay camera: 'bike' (trackside) or 'rider' (flies along with you). */
  setReplayView(view) {
    this.replayViewPref = view;
    if (!this.replay) return;
    this.replay.view = view;
    this.replay.instant = true;
    this.replay.followYaw = this.replay.proxies[0].moveYaw;
    this.ui.setReplayView(view);
  }

  /** Back to the results (or `quiet`: just tidy up, e.g. when restarting). */
  endReplay(quiet = false) {
    if (!this.replay) return;
    const R = this.replay;
    this.replay = null;
    this.world.crowd.replaying = false;
    this.world.crowd.replayAt(Infinity);
    this.falls.replaying = false;
    this.falls.replayAt(Infinity);
    this.chase.setMode(R.camera);
    this.ui.replayBar(null);
    if (quiet) return;
    this.state = 'finished';
    // Put the models back where the riders really are.
    this.bikeModel.update(0, this.bike);
    for (const r of this.rivals?.list ?? []) r.model.update(0, r.bike);
    this.chase.snap(this.bike);
    this.audio.setMusicMode('results');
    this.ui.screen('results');
  }

  onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }
}
