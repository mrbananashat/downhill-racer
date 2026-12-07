/**
 * Original background music, sequenced and synthesised in real time.
 *
 * A 16-bar loop in A minor at 126 BPM:
 *   section A: Am F C G | Am F C E   (groove + arpeggio)
 *   section B: F G Am Am | F G C E   (adds the lead hook)
 *
 * Arrangements ("modes"):
 *   menu    – pads, soft arpeggio and hats
 *   ride    – full band: four-on-the-floor kick, snare, bass, arpeggio, lead
 *   results – pads only
 * "Energy" (from riding speed) opens up the master filter.
 *
 * Notes are scheduled slightly ahead of time with a look-ahead timer, the
 * standard way to get rock-steady timing from Web Audio.
 */

const BPM = 126;
const STEP = 60 / BPM / 4; // one 16th note in seconds
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);

// Chords as MIDI triads, plus the bass root.
const CH = {
  Am: { notes: [57, 60, 64], bass: 45 },
  F: { notes: [53, 57, 60], bass: 41 },
  C: { notes: [55, 60, 64], bass: 48 },
  G: { notes: [55, 59, 62], bass: 43 },
  E: { notes: [56, 59, 64], bass: 40 },
};
const SONG = ['Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'E', 'F', 'G', 'Am', 'Am', 'F', 'G', 'C', 'E'];

// Lead hook for section B: [16th step, midi note, length in 16ths] per bar.
const M1 = [[0, 76, 3], [3, 74, 3], [6, 72, 2], [8, 74, 4], [12, 69, 4]];
const M2 = [[0, 76, 3], [3, 79, 3], [6, 76, 2], [8, 74, 6], [14, 72, 2]];
const LEAD = [
  M1, M2, M1, [[0, 72, 4], [4, 74, 4], [8, 76, 8]],
  M1, M2, [[0, 79, 4], [4, 76, 4], [8, 74, 4], [12, 72, 4]], [[0, 71, 8], [8, 68, 8]],
];

// Drum patterns (16 steps per bar).
const KICK = [0, 4, 8, 12];
const SNARE = [4, 12];
const HAT = [2, 6, 10, 14];
const ARP = [0, 1, 2, 3, 2, 1, 0, 2]; // indices into chord tones (+octave)
const BASS = [[0, 0], [3, 0], [6, 12], [8, 0], [10, 7], [11, 0], [14, 12]]; // [step, semitones above root]

export class Music {
  constructor(ctx, out) {
    this.ctx = ctx;
    this.mode = 'menu';
    this.energy = 0.4;

    // Bus: everything → filter (energy) → output.
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 3000;
    this.filter.Q.value = 0.5;
    this.filter.connect(out);

    // Echo for the arpeggio and lead.
    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = STEP * 3;
    const fb = ctx.createGain();
    fb.gain.value = 0.32;
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    this.delay.connect(fb).connect(this.delay);
    this.delay.connect(wet).connect(this.filter);

    // Noise for drums.
    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    this.step = 0;
    this.nextTime = ctx.currentTime + 0.1;
    this.timer = setInterval(() => this.schedule(), 25);
  }

  setMode(mode) {
    this.mode = mode;
  }

  setEnergy(e) {
    this.energy = e;
    this.filter.frequency.setTargetAtTime(900 + e * 6500, this.ctx.currentTime, 0.5);
  }

  schedule() {
    const ctx = this.ctx;
    if (ctx.state !== 'running') {
      this.nextTime = ctx.currentTime + 0.1;
      return;
    }
    while (this.nextTime < ctx.currentTime + 0.12) {
      this.play(this.step, this.nextTime);
      this.nextTime += STEP;
      this.step = (this.step + 1) % (SONG.length * 16);
    }
  }

  play(step, t) {
    const bar = Math.floor(step / 16);
    const s = step % 16;
    const chord = CH[SONG[bar]];
    const ride = this.mode === 'ride';
    const menu = this.mode === 'menu';

    if (s === 0) this.pad(chord.notes, t, STEP * 16, ride ? 0.035 : 0.05);
    if (this.mode === 'results') return;

    // Drums.
    if (ride && KICK.includes(s)) this.kick(t);
    if (ride && bar % 2 === 1 && s === 14) this.kick(t, 0.6);
    if (ride && SNARE.includes(s)) this.snare(t);
    if (HAT.includes(s)) this.hat(t, ride ? 0.09 : 0.04, 0.04);
    else if (ride && s % 2 === 1) this.hat(t, 0.03, 0.02);
    if (ride && s === 14 && bar % 4 === 3) this.hat(t, 0.06, 0.25);

    // Bass.
    if (ride) {
      for (const [bs, semi] of BASS) if (bs === s) this.bass(mtof(chord.bass + semi), t, STEP * 1.6);
    }

    // Arpeggio: every 16th in ride, every 8th in the menu.
    if (ride || (menu && s % 2 === 0)) {
      const tones = [...chord.notes, chord.notes[0] + 12];
      const note = tones[ARP[s % ARP.length]] + 12;
      this.pluck(mtof(note), t, menu ? 0.035 : 0.045);
    }

    // Lead hook in section B.
    if (ride && bar >= 8) {
      for (const [ls, m, l] of LEAD[bar - 8]) if (ls === s) this.lead(mtof(m), t, l * STEP);
    }
  }

  // ---------------------------------------------------------------- instruments

  voice(type, freq, t, dur, peak, attack, release, filterFreq, dest = this.filter, detune = 0) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.detune.value = detune;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = filterFreq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + Math.max(attack, dur - release));
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(f).connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.05);
    return { o, f, g };
  }

  pad(notes, t, dur, peak) {
    for (const n of notes) {
      this.voice('sawtooth', mtof(n), t, dur, peak, 0.5, 0.6, 1100, this.filter, -8);
      this.voice('sawtooth', mtof(n), t, dur, peak, 0.5, 0.6, 1100, this.filter, 8);
    }
  }

  pluck(freq, t, peak) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = freq;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(3200, t);
    f.frequency.exponentialRampToValueAtTime(500, t + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    o.connect(f).connect(g);
    g.connect(this.filter);
    g.connect(this.delay);
    o.start(t);
    o.stop(t + 0.25);
  }

  lead(freq, t, dur) {
    const a = this.voice('square', freq, t, dur, 0.045, 0.01, 0.06, 2600, this.filter, -6);
    const b = this.voice('triangle', freq, t, dur, 0.06, 0.01, 0.06, 4000, this.filter, 6);
    a.g.connect(this.delay);
    b.g.connect(this.delay);
  }

  bass(freq, t, dur) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = freq;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 6;
    f.frequency.setValueAtTime(300 + this.energy * 1400, t);
    f.frequency.exponentialRampToValueAtTime(180, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f).connect(g).connect(this.filter);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  kick(t, level = 1) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.13);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.55 * level, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    o.connect(g).connect(this.filter);
    o.start(t);
    o.stop(t + 0.35);
  }

  noiseHit(t, type, freq, peak, decay) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    src.connect(f).connect(g).connect(this.filter);
    src.start(t, Math.random() * 0.5);
    src.stop(t + decay + 0.02);
  }

  snare(t) {
    this.noiseHit(t, 'highpass', 1400, 0.22, 0.16);
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(160, t + 0.08);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.14, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    o.connect(g).connect(this.filter);
    o.start(t);
    o.stop(t + 0.12);
  }

  hat(t, peak, decay) {
    this.noiseHit(t, 'highpass', 7500, peak, decay);
  }
}
