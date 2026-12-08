import { formatTime } from '../utils/math.js';
import { COMBO_WINDOW } from '../gameplay/Score.js';
import { SURFACES } from '../config.js';

const fmt = (n) => Math.round(n).toLocaleString();

const $ = (id) => document.getElementById(id);

/**
 * All DOM-based interface: menu, HUD, pause and results screens.
 * The game calls these methods; buttons call the handlers passed to bind().
 */
export class UI {
  constructor() {
    this.el = {
      hud: $('hud'),
      touch: $('touch'),
      menu: $('menu'),
      pause: $('pause'),
      results: $('results'),
      fade: $('fade'),
      speed: $('hud-speed'),
      dist: $('hud-dist'),
      total: $('hud-total'),
      time: $('hud-time'),
      score: $('hud-score'),
      combo: $('combo'),
      comboMult: $('combo-mult'),
      comboPts: $('combo-pts'),
      comboFill: $('combo-fill'),
      progress: $('hud-progress'),
      countdown: $('countdown'),
      toasts: $('toasts'),
      loadingFill: $('loading-fill'),
      loadingLabel: $('loading-label'),
      loading: $('loading'),
      ride: $('btn-ride'),
    };
    this.isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (this.isTouch) document.body.classList.add('touch');
    this.last = {};
    this.units = 'kmh';
  }

  /** Converts m/s to the chosen display unit. */
  speedValue(ms) {
    return Math.round(ms * (this.units === 'mph' ? 2.23694 : 3.6));
  }

  setUnits(units) {
    this.units = units;
    $('hud-unit').textContent = units === 'mph' ? 'mph' : 'km/h';
    this.last.kmh = null;
  }

  /** Connects buttons to game actions. */
  bind(h) {
    const click = (id, fn) => $(id).addEventListener('click', fn);
    click('btn-ride', h.ride);
    click('btn-resume', h.resume);
    click('btn-restart', h.restart);
    click('btn-menu', h.menu);
    click('btn-again', h.restart);
    click('btn-results-menu', h.menu);
    click('btn-hud-pause', h.pause);
    click('btn-hud-camera', h.camera);
    click('btn-garage', h.garage);
    click('btn-settings', h.settings);
    click('btn-pause-settings', h.settings);
    click('trail-prev', () => h.trail(-1));
    click('trail-next', () => h.trail(1));
    for (const b of document.querySelectorAll('#season-row button')) b.addEventListener('click', () => h.season(b.dataset.season));
  }

  /** Briefly shows the name of the camera view you switched to. */
  cameraName(name) {
    const el = $('hud-camera-name');
    el.textContent = name;
    el.classList.remove('show');
    void el.offsetWidth; // restart the fade animation
    el.classList.add('show');
  }

  setLoading(progress, label) {
    this.el.loadingFill.style.width = `${Math.round(progress * 100)}%`;
    this.el.loadingLabel.textContent = label;
  }

  /** While a trail is generating: show the loading bar and lock the buttons that need the world. */
  setBusy(busy) {
    this.el.loading.classList.toggle('hidden', !busy);
    for (const id of ['btn-ride', 'btn-garage', 'btn-settings']) $(id).disabled = busy;
    if (busy) this.setLoading(0, 'Loading…');
  }

  /** Shows a trail's name and description straight away (before it has loaded). */
  previewTrail(trail, index) {
    $('menu-trail').textContent = trail.name;
    $('menu-trail-no').textContent = String(index + 1).padStart(2, '0');
    $('menu-region').textContent = `${trail.region} · ${SURFACES[trail.surface]?.name ?? 'Loam'}`;
    $('menu-blurb').textContent = trail.blurb;
    $('menu-jumps-label').textContent = trail.features === 'mx' ? 'jumps & whoops' : 'kickers';
    $('menu-tag').textContent = trail.tag ?? '';
    $('menu-note').classList.toggle('hidden', !trail.tag);
    $('menu-ride').textContent = '';
    $('menu-length').textContent = '–';
    $('menu-jumps').textContent = '–';
  }

  previewSeason(id) {
    for (const b of document.querySelectorAll('#season-row button')) b.classList.toggle('on', b.dataset.season === id);
  }

  ready({ trail, index, season, length, jumps }) {
    $('trail-prev').disabled = false;
    $('trail-next').disabled = false;
    this.previewTrail(trail, index);
    this.previewSeason(season.id);
    $('hud-trail').textContent = `${trail.name} · ${season.name}`;
    $('menu-length').textContent = Math.round(length).toLocaleString();
    $('menu-jumps').textContent = jumps;
    this.el.total.textContent = Math.round(length).toLocaleString();
  }

  /**
   * Under the trail badge: which bike you'll ride when the trail only allows
   * some vehicles (your own, or a loaner if you haven't bought one).
   */
  setRide({ name, loaner, swapped }) {
    let text = '';
    if (loaner) text = `You'll ride a loaner ${name}. Buy a dirt bike in the Garage to ride your own.`;
    else if (swapped) text = `You'll ride your ${name}.`;
    $('menu-ride').textContent = text;
    if (text) $('menu-note').classList.remove('hidden');
  }

  /** Touch trick buttons: tailwhip / can can on bikes, barrel rolls in a 4x4. */
  setTrickButtons(type) {
    const truck = type === 'truck';
    $('touch-trick-a').textContent = truck ? 'ROLL ◀' : 'WHIP';
    $('touch-trick-b').textContent = truck ? 'ROLL ▶' : 'CAN CAN';
  }

  /** Personal bests and coin balance on the main menu. */
  setRecords({ bestScore, bestTime, coins }) {
    $('menu-best-score').textContent = bestScore != null ? fmt(bestScore) : '—';
    $('menu-best-time').textContent = bestTime != null ? formatTime(bestTime) : '—';
    $('menu-coins').textContent = fmt(coins);
  }

  /** Shows exactly one screen: 'menu', 'pause', 'results', or null for gameplay. */
  screen(name) {
    for (const s of ['menu', 'pause', 'results', 'garage', 'settings']) $(s).classList.toggle('hidden', s !== name);
    const inGame = name === null || name === 'pause' || (name === 'settings' && this.inRun);
    this.el.hud.classList.toggle('hidden', !inGame);
    this.el.touch.classList.toggle('hidden', !(this.isTouch && name === null));
  }

  updateHUD({ speed, distance, total, time, score, combo }) {
    const kmh = this.speedValue(speed);
    if (kmh !== this.last.kmh) this.el.speed.textContent = this.last.kmh = kmh;
    const d = Math.round(distance);
    if (d !== this.last.d) {
      this.el.dist.textContent = (this.last.d = d).toLocaleString();
      this.el.progress.style.width = `${Math.min(100, (distance / total) * 100).toFixed(1)}%`;
    }
    const t = formatTime(time);
    if (t !== this.last.t) this.el.time.textContent = this.last.t = t;
    if (score !== this.last.score) this.el.score.textContent = fmt((this.last.score = score));

    // Combo meter: hidden when there is no combo running.
    const active = combo.chain > 0;
    if (active !== this.last.comboActive) this.el.combo.classList.toggle('idle', !(this.last.comboActive = active));
    if (active) {
      if (combo.multiplier !== this.last.mult) {
        this.el.comboMult.textContent = this.last.mult = combo.multiplier;
        this.bump(this.el.combo);
      }
      if (combo.pending !== this.last.pending) this.el.comboPts.textContent = fmt((this.last.pending = combo.pending));
      this.el.comboFill.style.transform = `scaleX(${Math.max(0, combo.timer / COMBO_WINDOW).toFixed(3)})`;
    } else {
      this.last.mult = null;
    }
  }

  bump(el) {
    el.classList.remove('bump');
    void el.offsetWidth; // restart the CSS animation
    el.classList.add('bump');
  }

  /** Score notifications from the Score system. */
  notify(n) {
    if (n.type === 'action') {
      this.toast(n.name, n.kind, `+${fmt(n.points)}${n.sub ? ` · ${n.sub}` : ''}`);
    } else if (n.type === 'bank') {
      this.toast(`+${fmt(n.total)}`, 'bank', `${n.chain}-move combo ×${n.multiplier}`, 1.0);
    } else if (n.type === 'lost') {
      this.toast('Combo lost', 'bad', `−${fmt(n.total)}`, 1.2);
    }
  }

  countdown(text) {
    const c = this.el.countdown;
    c.textContent = text;
    c.classList.remove('pop');
    void c.offsetWidth; // restart the CSS animation
    if (text) c.classList.add('pop');
  }

  /** Floating notification, e.g. "AIR 1.2s" or "BAILED!". */
  toast(text, kind = '', sub = '', life = 1.2) {
    const t = document.createElement('div');
    t.className = `toast ${kind}`;
    t.style.setProperty('--life', `${life}s`);
    t.textContent = text;
    if (sub) {
      const s = document.createElement('small');
      s.textContent = sub;
      t.appendChild(s);
    }
    this.el.toasts.appendChild(t);
    setTimeout(() => t.remove(), (life + 0.5) * 1000);
    while (this.el.toasts.children.length > 3) this.el.toasts.firstChild.remove();
  }

  clearToasts() {
    this.el.toasts.innerHTML = '';
  }

  showResults(r) {
    const kicker = $('res-kicker');
    kicker.textContent = r.finished ? 'Run complete' : 'Wiped out';
    kicker.classList.toggle('bad', !r.finished);
    $('res-score').textContent = fmt(r.score);
    $('res-trick').textContent = r.bestTrick ? `${r.bestTrick.name} · ${fmt(r.bestTrick.points)}` : '—';
    $('res-dist').textContent = `${fmt(r.distance)} m`;
    $('res-time').textContent = r.finished ? formatTime(r.time) : 'DNF';
    $('res-speed').textContent = `${this.speedValue(r.topSpeed)} ${this.units === 'mph' ? 'mph' : 'km/h'}`;
    $('res-combo').textContent = `×${r.maxMultiplier}`;
    $('res-air').textContent = `${(r.maxAir ?? 0).toFixed(1)} s`;
    $('res-coins').textContent = `+${fmt(r.coins)}`;
    // Where the coins came from.
    const e = r.earned ?? {};
    const parts = [
      e.score && `${fmt(e.score)} score`,
      e.distance && `${fmt(e.distance)} distance`,
      e.finish && `${fmt(e.finish)} finish`,
      e.best && `${fmt(e.best)} new best`,
    ].filter(Boolean);
    $('res-coin-detail').textContent = parts.join(' · ');
    $('res-best').textContent = r.bestScore != null ? fmt(r.bestScore) : '—';
    const notes = [];
    if (r.newBest) notes.push('New best score!');
    if (r.newBestTime) notes.push('New best time!');
    $('res-pb').textContent = notes.join(' · ');
    this.screen('results');
  }

  fade(on) {
    this.el.fade.classList.toggle('on', on);
  }
}
