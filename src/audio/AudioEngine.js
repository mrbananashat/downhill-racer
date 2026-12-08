import { Music } from './Music.js';

/**
 * All game sound, synthesised live with the Web Audio API (no audio files).
 *
 * Continuous layers follow the bike every frame:
 *   tyres   – filtered noise whose pitch and loudness follow speed, and whose
 *             character changes with the surface (dirt, grass, snow)
 *   gravel  – crackle on dirt, crunch on snow
 *   wind    – rises with speed, louder in the air
 *   hub     – freewheel ticking when coasting, chain whirr when pedalling
 *   brakes  – squeal when braking hard; skid noise when drifting
 * One-shots: suspension thumps, take-off, landings, crashes, tricks, combos,
 * near misses, countdown beeps and UI clicks.
 *
 * Browsers only allow audio after a user gesture, so unlock() is called on
 * the first click/key press.
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.levels = { master: 0.8, music: 0.6, sfx: 0.9 };
    this.prevSusp = 0;
    this.lastThump = 0;
  }

  /** Creates/resumes the audio context. Safe to call repeatedly. */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.build();
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this.ctx.suspend();
        else this.ctx.resume();
      });
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  get ready() {
    return !!this.ctx;
  }

  /** Volume levels 0..1 from Settings. */
  setLevels({ master, music, sfx }) {
    this.levels = { master, music, sfx };
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(master, t, 0.05);
    this.musicBus.gain.setTargetAtTime(music * 0.55, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(sfx, t, 0.05);
  }

  // ------------------------------------------------------------------ graph

  build() {
    const ctx = this.ctx;
    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    const makeup = ctx.createGain(); // bring the compressed mix up to a healthy level
    makeup.gain.value = 1.8;
    this.master.connect(comp).connect(makeup).connect(ctx.destination);
    this.musicBus = ctx.createGain();
    this.sfxBus = ctx.createGain();
    this.musicBus.connect(this.master);
    this.sfxBus.connect(this.master);

    this.white = this.noiseBuffer(2, 'white');
    this.brown = this.noiseBuffer(3, 'brown');

    // Continuous layers: source → filter → gain (gain starts silent).
    this.tyre = this.loop(this.white, 'bandpass', 600, 0.8);
    this.rumble = this.loop(this.brown, 'lowpass', 160, 0.7);
    this.gravel = this.loop(this.white, 'highpass', 2500, 0.7);
    this.wind = this.loop(this.white, 'bandpass', 500, 0.6);
    this.skid = this.loop(this.white, 'bandpass', 1100, 3);
    this.chain = this.loop(this.white, 'bandpass', 3800, 4);

    // Freewheel hub: a low-frequency sawtooth through a high-pass = clicks.
    this.hubOsc = ctx.createOscillator();
    this.hubOsc.type = 'sawtooth';
    this.hubOsc.frequency.value = 20;
    const hubF = ctx.createBiquadFilter();
    hubF.type = 'highpass';
    hubF.frequency.value = 3200;
    this.hubGain = ctx.createGain();
    this.hubGain.gain.value = 0;
    this.hubOsc.connect(hubF).connect(this.hubGain).connect(this.sfxBus);
    this.hubOsc.start();

    // Brake squeal: a wobbling sawtooth through a narrow band-pass.
    this.squealOsc = ctx.createOscillator();
    this.squealOsc.type = 'sawtooth';
    this.squealOsc.frequency.value = 1850;
    const vib = ctx.createOscillator();
    vib.frequency.value = 7;
    const vibAmt = ctx.createGain();
    vibAmt.gain.value = 40;
    vib.connect(vibAmt).connect(this.squealOsc.frequency);
    vib.start();
    const sqF = ctx.createBiquadFilter();
    sqF.type = 'bandpass';
    sqF.frequency.value = 1900;
    sqF.Q.value = 12;
    this.squealGain = ctx.createGain();
    this.squealGain.gain.value = 0;
    this.squealOsc.connect(sqF).connect(this.squealGain).connect(this.sfxBus);
    this.squealOsc.start();

    this.buildEngine();
    // Crowd: a murmur that swells as you pass spectators.
    this.crowd = this.loop(this.white, 'bandpass', 900, 0.7);
    this.crowd2 = this.loop(this.brown, 'bandpass', 420, 0.9);

    this.music = new Music(ctx, this.musicBus);
    this.setLevels(this.levels);
  }

  /**
   * Engine for dirt bikes and 4x4s: a sawtooth and a sub-octave square,
   * pulsed by a "firing" oscillator for a chugging feel, through a low-pass.
   */
  buildEngine() {
    const ctx = this.ctx;
    this.engOsc = ctx.createOscillator();
    this.engOsc.type = 'sawtooth';
    this.engSub = ctx.createOscillator();
    this.engSub.type = 'square';
    const subGain = ctx.createGain();
    subGain.gain.value = 0.6;
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.Q.value = 2.5;
    // Amplitude pulsing at the firing rate.
    this.engPulse = ctx.createGain();
    this.engPulse.gain.value = 0.6;
    this.engLfo = ctx.createOscillator();
    this.engLfo.type = 'square';
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.4;
    this.engLfo.connect(lfoDepth).connect(this.engPulse.gain);
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    this.engOsc.connect(this.engFilter);
    this.engSub.connect(subGain).connect(this.engFilter);
    this.engFilter.connect(this.engPulse).connect(this.engGain).connect(this.sfxBus);
    for (const o of [this.engOsc, this.engSub, this.engLfo]) {
      o.frequency.value = 30;
      o.start();
    }
    this.rpm = 0;
    this.setVehicle(this.vehicleKind ?? 'mtb');
  }

  /** 'mtb' (no engine), 'moto' (revvy single cylinder) or 'truck' (deep V8). */
  setVehicle(kind) {
    this.vehicleKind = kind;
    this.engineDef = {
      moto: { idle: 32, redline: 150, gears: 5, bright: 1.0, level: 0.16 },
      road: { idle: 48, redline: 290, gears: 6, bright: 1.35, level: 0.17 },
      truck: { idle: 24, redline: 95, gears: 4, bright: 0.6, level: 0.2 },
    }[kind] ?? null;
  }

  noiseBuffer(seconds, kind) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'brown') {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      } else d[i] = w;
    }
    return buf;
  }

  loop(buffer, type, freq, q) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = Math.random(); // decorrelate layers sharing a buffer
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(this.sfxBus);
    src.start(0, Math.random() * buffer.duration);
    return { src, filter, gain };
  }

  set(param, value, smooth = 0.06) {
    param.setTargetAtTime(value, this.ctx.currentTime, smooth);
  }

  // ------------------------------------------------------------------ per frame

  /**
   * @param {BikeController|null} bike  null (or inactive) silences the bike
   * @param {{ active: boolean, surface: 'dirt'|'gravel'|'grass'|'snow' }} env
   */
  update(dt, bike, env) {
    if (!this.ctx) return;
    const on = env.active && bike && !bike.crashed;
    const v = on ? bike.speed : 0;
    const sp = Math.min(v / 25, 1.3); // 0..~1.3
    const ground = on && !bike.airborne;
    const s = env.surface;

    // Tyres: pitch and level with speed; surface changes the colour.
    const tyreFreq = s === 'snow' ? 1400 + v * 60 : s === 'grass' ? 900 + v * 35 : s === 'gravel' ? 520 + v * 34 : 380 + v * 28;
    this.set(this.tyre.filter.frequency, tyreFreq);
    this.set(this.tyre.gain.gain, ground ? sp * (s === 'grass' ? 0.13 : s === 'snow' ? 0.16 : 0.2) : 0);
    this.set(this.rumble.gain.gain, ground ? sp * (s === 'snow' ? 0.25 : 0.5) : 0);

    // Gravel crackle / snow crunch: jittered every frame for a grainy texture.
    // Loose gravel crackles much more than packed loam.
    const grain = s === 'gravel' ? 0.17 : s === 'snow' ? 0.11 : s === 'dirt' ? 0.07 : 0.03;
    this.set(this.gravel.filter.frequency, s === 'snow' ? 3600 : s === 'gravel' ? 1900 : 2400, 0.1);
    this.set(this.gravel.gain.gain, ground ? sp * grain * (0.3 + Math.random() * 1.4) : 0, 0.01);

    // Wind: rises with speed squared, extra in the air.
    const windLevel = (on ? Math.min(1, (v / 30) ** 2) : 0) * (bike?.airborne ? 0.55 : 0.32) + (env.active ? 0.02 : 0.015);
    this.set(this.wind.gain.gain, windLevel, 0.15);
    this.set(this.wind.filter.frequency, 350 + v * 40, 0.2);

    // Hub: freewheel clicks when coasting, chain whirr when pedalling.
    const pedals = !this.engineDef;
    const coasting = pedals && ground && !bike.pedalling && v > 1;
    this.set(this.hubOsc.frequency, Math.max(6, Math.min(140, v * 6)), 0.05);
    this.set(this.hubGain.gain, coasting ? 0.035 + sp * 0.02 : 0, 0.05);
    this.set(this.chain.gain.gain, pedals && on && bike.pedalling ? 0.05 + sp * 0.03 : 0, 0.05);
    this.updateEngine(dt, on ? bike : null);

    // Crowd murmur (env.crowd: 0 = nobody about, 1 = right beside a crowd).
    const crowd = env.active ? env.crowd ?? 0 : 0;
    this.set(this.crowd.gain.gain, crowd * 0.09, 0.3);
    this.set(this.crowd2.gain.gain, crowd * 0.12, 0.3);
    this.set(this.crowd.filter.frequency, 800 + Math.random() * 300, 0.15);

    // Brakes and drifts.
    this.set(this.squealGain.gain, ground && bike.braking && v > 4 ? 0.025 + sp * 0.02 : 0, 0.04);
    const skid = ground && (bike.drifting || (bike.braking && v > 8));
    this.set(this.skid.gain.gain, skid ? (bike.drifting ? 0.16 : 0.07) * Math.min(1, v / 12) : 0, 0.05);
    this.set(this.skid.filter.frequency, s === 'snow' ? 2600 : 1100, 0.1);

    // Suspension: a thump when a wheel hits a sharp bump.
    if (on) {
      const susp = bike.suspension.vf + bike.suspension.vr;
      const kick = susp - this.prevSusp;
      this.prevSusp = susp;
      this.lastThump -= dt;
      if (ground && kick > 0.5 && this.lastThump <= 0) {
        this.thump(Math.min(1, kick / 2.5) * 0.5, 75);
        if (kick > 1.2) this.clank(0.06);
        this.lastThump = 0.09;
      }
    }

    this.music.setEnergy(env.active ? 0.6 + Math.min(0.4, v / 60) : 0.35);
  }

  /** Engine pitch follows speed through the gears; the throttle opens it up. */
  updateEngine(dt, bike) {
    const e = this.engineDef;
    if (!e) {
      this.set(this.engGain.gain, 0, 0.1);
      return;
    }
    let target = 0.05; // idle
    let throttle = 0;
    if (bike) {
      throttle = bike.pedalling ? 1 : 0;
      const gs = bike.stats.topSpeed / e.gears;
      const gear = Math.min(e.gears - 1, Math.floor(bike.speed / gs));
      const frac = (bike.speed - gear * gs) / gs;
      target = gear === 0 ? 0.1 + frac * 0.85 : 0.45 + frac * 0.55;
      if (bike.airborne) target = throttle ? 1 : 0.35; // free-revving in the air
    }
    // Revs rise fast, fall slower (and snap down on a gear change).
    this.rpm += (target - this.rpm) * (1 - Math.exp(-(target > this.rpm ? 9 : 5) * dt));
    const f = e.idle + (e.redline - e.idle) * this.rpm;
    this.set(this.engOsc.frequency, f, 0.03);
    this.set(this.engSub.frequency, f / 2, 0.03);
    this.set(this.engLfo.frequency, f / 2, 0.03);
    this.set(this.engFilter.frequency, (300 + this.rpm * 1500 + throttle * 600) * e.bright, 0.05);
    this.set(this.engGain.gain, bike ? e.level * (0.45 + throttle * 0.55) : 0, 0.08);
  }

  // ------------------------------------------------------------------ one-shots

  /** Spectators cheering: swelling crowd noise plus a couple of whistles. */
  cheer(level = 1) {
    if (!this.ctx) return;
    const L = Math.min(1, level);
    for (const [freq, q] of [[600, 1], [1300, 1.2], [2600, 1.5]]) {
      this.burst({ type: 'bandpass', freq, q, peak: 0.22 * L, attack: 0.18, decay: 1.6, buffer: this.white });
    }
    const whistles = 1 + Math.floor(Math.random() * 2 * L + 0.5);
    for (let i = 0; i < whistles; i++) {
      const f = 1900 + Math.random() * 700;
      this.tone({ freq: f, slideTo: f * 1.35, type: 'sine', peak: 0.05 * L, attack: 0.03, decay: 0.35, delay: 0.1 + i * 0.35 + Math.random() * 0.2 });
    }
  }

  env(gainNode, t, attack, peak, decay) {
    gainNode.gain.setValueAtTime(0.0001, t);
    gainNode.gain.exponentialRampToValueAtTime(peak, t + attack);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  /** Short filtered-noise burst. */
  burst({ type = 'lowpass', freq = 800, q = 0.7, peak = 0.4, decay = 0.2, attack = 0.005, sweepTo = null, buffer = this.white, delay = 0 }) {
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + attack + decay);
    f.Q.value = q;
    const g = ctx.createGain();
    this.env(g, t, attack, peak, decay);
    src.connect(f).connect(g).connect(this.sfxBus);
    src.start(t, Math.random() * (buffer.duration - 1));
    src.stop(t + attack + decay + 0.05);
  }

  /** Pitched blip (UI, chimes). */
  tone({ freq, type = 'sine', peak = 0.2, decay = 0.15, attack = 0.005, delay = 0, slideTo = null, bus = this.sfxBus }) {
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + attack + decay);
    const g = ctx.createGain();
    this.env(g, t, attack, peak, decay);
    o.connect(g).connect(bus);
    o.start(t);
    o.stop(t + attack + decay + 0.05);
  }

  thump(level, freq = 70) {
    if (!this.ctx) return;
    this.tone({ freq: freq * 1.6, slideTo: freq * 0.7, peak: level, decay: 0.16 });
  }

  /** Metallic chain slap / frame clank. */
  clank(level) {
    if (!this.ctx) return;
    for (const f of [2150, 3380, 4710]) this.tone({ freq: f * (0.95 + Math.random() * 0.1), type: 'square', peak: level * 0.4, decay: 0.07 });
  }

  takeoff() {
    if (!this.ctx) return;
    this.burst({ type: 'bandpass', freq: 500, sweepTo: 1600, q: 0.8, peak: 0.12, attack: 0.05, decay: 0.35 });
  }

  /** Landing: low thud + dirt/snow crunch, scaled by impact speed. */
  /** Riding into a stream: a watery whoosh (k = 0…1, how fast). */
  splash(k) {
    if (!this.ctx) return;
    this.burst({ type: 'bandpass', freq: 1400 + k * 900, q: 0.5, peak: 0.12 + k * 0.3, decay: 0.35 + k * 0.35 });
    this.burst({ type: 'lowpass', freq: 420, peak: 0.08 + k * 0.18, decay: 0.22, delay: 0.03 });
  }

  land(impact, surface) {
    if (!this.ctx) return;
    const k = Math.min(1, impact / 9);
    this.thump(0.25 + k * 0.6, 60);
    this.burst({ type: surface === 'snow' ? 'highpass' : 'lowpass', freq: surface === 'snow' ? 2500 : surface === 'gravel' ? 3200 : 1400, peak: 0.12 + k * 0.3, decay: 0.18 + k * 0.2, buffer: this.white });
    this.burst({ freq: 200, peak: 0.2 + k * 0.4, decay: 0.25, buffer: this.brown });
    if (k > 0.35) this.clank(0.08 + k * 0.08);
  }

  crash() {
    if (!this.ctx) return;
    this.thump(0.9, 55);
    this.burst({ freq: 900, sweepTo: 200, peak: 0.6, decay: 0.9, buffer: this.white });
    this.burst({ freq: 180, peak: 0.6, decay: 0.7, buffer: this.brown });
    for (let i = 0; i < 4; i++) {
      setTimeout(() => this.clank(0.18 - i * 0.03), 60 + i * 110 + Math.random() * 60);
    }
    setTimeout(() => this.thump(0.5, 50), 280);
  }

  /** Landed trick: a bright rising chord, bigger for more points. */
  trick(points, clean) {
    if (!this.ctx) return;
    const base = 523.25; // C5
    const notes = clean ? [1, 1.26, 1.5, 2] : [1, 1.19, 1.5];
    const n = points > 2500 ? notes.length : points > 800 ? 3 : 2;
    notes.slice(0, n).forEach((r, i) => this.tone({ freq: base * r, type: 'triangle', peak: 0.12, decay: 0.3, delay: i * 0.06 }));
  }

  /** Each combo step rings a little higher. */
  combo(multiplier) {
    if (!this.ctx) return;
    const f = 440 * 2 ** (Math.min(multiplier, 12) / 12 * 1.0);
    this.tone({ freq: f, type: 'square', peak: 0.05, decay: 0.09 });
    this.tone({ freq: f * 1.5, type: 'triangle', peak: 0.06, decay: 0.12, delay: 0.05 });
  }

  bank() {
    if (!this.ctx) return;
    [1318.5, 1568, 2093].forEach((f, i) => this.tone({ freq: f, type: 'triangle', peak: 0.09, decay: 0.22, delay: i * 0.07 }));
  }

  comboLost() {
    if (!this.ctx) return;
    this.tone({ freq: 330, slideTo: 140, type: 'sawtooth', peak: 0.07, decay: 0.4 });
  }

  nearMiss() {
    if (!this.ctx) return;
    this.burst({ type: 'bandpass', freq: 2400, sweepTo: 600, q: 1.5, peak: 0.22, attack: 0.02, decay: 0.28 });
  }

  countdown(n) {
    if (!this.ctx) return;
    if (n > 0) this.tone({ freq: 660, type: 'square', peak: 0.08, decay: 0.18 });
    else this.tone({ freq: 990, type: 'square', peak: 0.1, decay: 0.45 });
  }

  /** UI sounds: 'click', 'back', 'buy', 'deny', 'select'. */
  ui(kind) {
    if (!this.ctx) return;
    switch (kind) {
      case 'buy':
        this.tone({ freq: 1318.5, type: 'triangle', peak: 0.12, decay: 0.12 });
        this.tone({ freq: 1975.5, type: 'triangle', peak: 0.12, decay: 0.35, delay: 0.08 });
        break;
      case 'deny':
        this.tone({ freq: 220, type: 'square', peak: 0.05, decay: 0.15 });
        break;
      case 'back':
        this.tone({ freq: 700, slideTo: 450, type: 'triangle', peak: 0.07, decay: 0.08 });
        break;
      case 'select':
        this.tone({ freq: 900, type: 'triangle', peak: 0.06, decay: 0.06 });
        break;
      default:
        this.tone({ freq: 1200, type: 'triangle', peak: 0.06, decay: 0.05 });
    }
  }

  /** 'menu' | 'ride' | 'results' – changes the music arrangement. */
  setMusicMode(mode) {
    this.music?.setMode(mode);
  }
}
